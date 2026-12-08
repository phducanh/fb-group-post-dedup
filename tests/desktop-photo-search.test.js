'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStorage } = require('../desktop/lib/storage.js');
const { createThumbStore } = require('../desktop/lib/thumb-store.js');
const { createPhotoSearch, rankCandidates, parseMatches, mergeEntries, MAX_CANDIDATES } = require('../desktop/lib/photo-search.js');

const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const IMAGE = { mimeType: 'image/jpeg', data: Buffer.from('anh').toString('base64') };

const entry = (key, overrides = {}) => ({ key, product: `Món ${key}`, price: 100000, endedAt: NOW - 1000, url: 'https://www.facebook.com/x', ...overrides });
const byKey = (entries) => Object.fromEntries(entries.map((item) => [item.key, item]));
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dedup-photo-'));

const imageResponse = { ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => Buffer.from('anh') };
const { DEFAULT_RULES } = require('../auction-ai-rules.js');
const geminiResponse = (answer) => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) });

function setup({ entries, auctions = {}, answer = [], apiKey = 'K', fetchImpl }) {
  const dir = tempDir();
  const storage = createStorage({ file: path.join(dir, 'data.json'), schedule: () => null });
  storage.area('local').set({ auctionHistory: byKey(entries), auctions, auctionAiKey: apiKey });
  const thumbs = createThumbStore({ dir: path.join(dir, 'thumbs') });
  const calls = [];
  const search = createPhotoSearch({
    storage,
    thumbs,
    exclusive: async (task) => task(),
    now: () => NOW,
    shrinkTarget: (image) => image,
    shrinkThumb: (image) => image,
    fetchImpl: fetchImpl || (async (url, options) => {
      calls.push({ url, options });
      return url.includes('generativelanguage') ? geminiResponse(answer) : imageResponse;
    }),
  });
  return { storage, thumbs, search, calls, dir };
}

test('stored photos survive a restart and are removed with their session', () => {
  const dir = tempDir();
  createThumbStore({ dir }).save('g:1#2', IMAGE);

  const reopened = createThumbStore({ dir });
  assert.deepEqual(reopened.read('g:1#2'), IMAGE);

  reopened.prune([]);
  assert.equal(reopened.has('g:1#2'), false);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('candidates with a matching name or category come first, and known or photo-less ones are left out', () => {
  const target = entry('t', { product: 'Robot cá mập', group: 'DX Gao Shark', category: 'Mô hình robot' });
  const entries = [
    target,
    entry('other', { product: 'Máy ảnh' }),
    entry('named', { product: 'cá mập xanh' }),
    entry('category', { product: 'Sư tử', group: 'Lion', category: 'Mô hình robot' }),
    entry('same-type', { product: 'cá mập', group: 'DX Gao Shark' }),
    entry('seen', { product: 'cá mập đỏ' }),
    entry('no-photo', { product: 'cá mập' }),
  ];

  const ranked = rankCandidates({ entries, target, hasThumb: (key) => key !== 'no-photo', seen: ['seen'] });

  assert.deepEqual(ranked.map((item) => item.key), ['named', 'category', 'other']);
});

test('only known ids with a valid verdict are matches, identical items first', () => {
  const candidates = [entry('a'), entry('b')];
  const reply = JSON.stringify([{ id: 0, verdict: 'similar' }, { id: 1, verdict: 'same' }, { id: 9, verdict: 'same' }, { id: 0, verdict: 'no' }]);

  assert.deepEqual(parseMatches(reply, candidates).map((match) => [match.entry.key, match.verdict]), [['b', 'same'], ['a', 'similar']]);
  assert.equal(parseMatches('không phải JSON', candidates), null);
});

test('confirmed matches take the type of the chosen session and are pinned, without touching others', () => {
  const entries = byKey([entry('a', { model: 'Shark', group: 'Shark', category: 'Robot' }), entry('b'), entry('c')]);

  const next = mergeEntries(entries, { keys: ['a', 'b'], from: 'a' });

  assert.deepEqual([next.b.group, next.b.category, next.b.pinned], ['Shark', 'Robot', true]);
  assert.equal(next.c, entries.c);
  assert.equal(entries.b.group, undefined);
  assert.equal(mergeEntries(entries, { keys: ['b'], name: 'Tên tự đặt' }).b.group, 'Tên tự đặt');
  assert.equal(mergeEntries(entries, { keys: ['b'], from: 'c' }), null);
});

const photoUrl = (name) => `https://scontent.fbcdn.net/${name}.jpg`;
const post = (key) => ({ key, postId: key, product: `Món ${key}`, imageUrl: photoUrl(key) });

test('photos of finished sessions are saved once, and a dead link is not retried', async () => {
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    return url.includes('dead') ? { ok: false } : imageResponse;
  };
  const { search, thumbs } = setup({ entries: [entry('live'), entry('dead')], auctions: { live: post('live'), dead: post('dead') }, fetchImpl });

  assert.equal(await search.saveThumbs(), 1);
  assert.equal(await search.saveThumbs(), 0);

  assert.equal(thumbs.has('live'), true);
  assert.equal(requested.length, 2);
});

test('searching sends the target and candidate photos to Gemini and counts the call', async () => {
  const entries = [entry('t'), ...Array.from({ length: MAX_CANDIDATES + 3 }, (_, index) => entry(`c${index}`))];
  const { search, thumbs, storage, calls } = setup({ entries, answer: [{ id: 0, verdict: 'same' }] });
  entries.forEach((item) => thumbs.save(item.key, IMAGE));

  const result = await search.find({ key: 't' });

  assert.equal(result.ok, true);
  assert.equal(result.matches.length, 1);
  assert.match(result.matches[0].thumb, /^data:image\/jpeg;base64,/);
  assert.equal(result.compared.length, MAX_CANDIDATES);
  assert.equal(result.remaining, 3);
  assert.equal(storage.area('local').get('auctionAiUsage').auctionAiUsage.count, 1);
  assert.equal(JSON.parse(calls[0].options.body).contents[0].parts.filter((part) => part.inlineData).length, MAX_CANDIDATES + 1);
});

test('a photo search sends the default rules when none were saved', async () => {
  const { search, thumbs, calls } = setup({ entries: [entry('t'), entry('c')] });
  thumbs.save('t', IMAGE);
  thumbs.save('c', IMAGE);

  await search.find({ key: 't' });

  const request = calls.find((call) => call.url.includes('generativelanguage'));
  assert.ok(JSON.parse(request.options.body).contents[0].parts[0].text.includes(DEFAULT_RULES));
});

test('searching explains why it cannot run without calling Gemini', async () => {
  const noKey = setup({ entries: [entry('t')], apiKey: '' });
  const noPhoto = setup({ entries: [entry('t')] });
  const alone = setup({ entries: [entry('t')] });
  alone.thumbs.save('t', IMAGE);

  assert.equal((await noKey.search.find({ key: 't' })).reason, 'no-key');
  assert.equal((await noPhoto.search.find({ key: 't' })).reason, 'no-photo');
  assert.equal((await alone.search.find({ key: 't' })).reason, 'no-candidates');
  assert.equal(alone.calls.length, 0);
});

test('each group gets the first stored photo among its sessions', () => {
  const { search, thumbs, calls } = setup({ entries: [entry('a'), entry('b'), entry('c')] });
  thumbs.save('b', IMAGE);
  thumbs.save('c', { ...IMAGE, data: 'AAAA' });

  const photos = search.groupThumbs([
    { id: 'Gao', keys: ['a', 'b', 'c'] },
    { id: 'Empty', keys: ['a'] },
    { id: 'Broken' },
  ]);

  assert.deepEqual(photos, { Gao: `data:${IMAGE.mimeType};base64,${IMAGE.data}` });
  assert.deepEqual(search.groupThumbs('nonsense'), {});
  assert.equal(calls.length, 0);
});
