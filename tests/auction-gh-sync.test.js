'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SCRIPTS = ['auction-backup.js', 'auction-sync-merge.js', 'auction-gh-sync.js'];
const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const TOKEN = 'github_pat_SECRET';
const URL_BASE = 'https://www.facebook.com/groups/1/posts/';

const post = (key, price = 100) => ({ key, postId: key, url: `${URL_BASE}${key}/`, product: `Máy ảnh ${key}`, currentPrice: price });

/** GitHub giả: một repo me/data với API contents + git blobs đủ cho client đồng bộ. */
function createGitHub() {
  const state = { file: null, blobs: new Map(), requests: [], beforePut: null, hideContent: false };
  const sha = (text) => crypto.createHash('sha1').update(text).digest('hex');
  const reply = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const store = (text) => {
    state.file = { text, sha: sha(text) };
    state.blobs.set(state.file.sha, text);
    return state.file.sha;
  };

  async function fetchImpl(url, options = {}) {
    const { pathname } = new URL(url);
    const method = options.method || 'GET';
    const headers = options.headers || {};
    state.requests.push({ method, pathname, url, headers, body: options.body });
    if (headers.Authorization !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    if (pathname === '/repos/me/data') return reply(200, { full_name: 'me/data' });
    const blob = pathname.match(/^\/repos\/me\/data\/git\/blobs\/(\w+)$/);
    if (blob) return state.blobs.has(blob[1]) ? reply(200, state.blobs.get(blob[1])) : reply(404, { message: 'Not Found' });
    if (pathname !== '/repos/me/data/contents/dau-gia-sync.json') return reply(404, { message: 'Not Found' });
    if (method === 'GET') {
      if (!state.file) return reply(404, { message: 'Not Found' });
      const base64 = Buffer.from(state.file.text, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');
      return reply(200, { sha: state.file.sha, content: state.hideContent ? '' : base64, encoding: state.hideContent ? 'none' : 'base64' });
    }
    const body = JSON.parse(options.body);
    if (state.beforePut) {
      const hook = state.beforePut;
      state.beforePut = null;
      hook();
    }
    if (state.file && body.sha !== state.file.sha) return reply(409, { message: 'does not match' });
    if (!state.file && body.sha) return reply(422, { message: 'sha was supplied but file does not exist' });
    return reply(200, { content: { sha: store(Buffer.from(body.content, 'base64').toString('utf8')) } });
  }

  return { state, fetchImpl, store, puts: () => state.requests.filter((request) => request.method === 'PUT') };
}

function createDevice(github, { local = {}, sync = {}, config = { enabled: true, repo: 'me/data' }, token = TOKEN } = {}) {
  const buckets = { local: structuredClone(local), sync: { auctionGhSync: config, auctionGhToken: token, ...structuredClone(sync) } };
  const area = (bucket) => ({
    get: async (keys) => Object.fromEntries([].concat(keys).filter((key) => key in bucket).map((key) => [key, structuredClone(bucket[key])])),
    set: async (values) => Object.assign(bucket, structuredClone(values)),
    remove: async (keys) => [].concat(keys).forEach((key) => delete bucket[key]),
  });
  const alarms = [];
  const chrome = {
    storage: { local: area(buckets.local), sync: area(buckets.sync) },
    alarms: { create: async (name, info) => alarms.push([name, info]), get: async (name) => (alarms.find(([existing]) => existing === name) || [])[1] },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout, clearTimeout, AbortSignal, TextEncoder, TextDecoder, atob, btoa, fetch: github.fetchImpl });
  SCRIPTS.forEach((file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file }));
  return { buckets, alarms, sync: () => context.AuctionGhSync.runSync({ now: NOW }), api: context.AuctionGhSync, status: () => buckets.local.auctionGhSyncStatus };
}

test('the first sync creates the file on GitHub as a valid backup, authorised with the token', async () => {
  const github = createGitHub();
  const device = createDevice(github, { local: { auctions: { 1: post('1') } }, sync: { auctionKeywords: ['sony a7'] } });

  const result = await device.sync();

  assert.equal(result.ok, true);
  assert.equal(github.puts().length, 1);
  const pushed = JSON.parse(github.state.file.text);
  assert.equal(pushed.app, 'group-post-dedup');
  assert.deepEqual(Object.keys(pushed.local.auctions), ['1']);
  assert.deepEqual(pushed.sync.auctionKeywords, ['sony a7']);
  assert.equal(device.status().lastBlobSha, github.state.file.sha);
  assert.equal(device.status().lastSyncAt, NOW);
  assert.equal(device.status().lastError, '');
});

test('the token and the sync settings never end up in the pushed file', async () => {
  const github = createGitHub();
  const device = createDevice(github, { local: { auctions: { 1: post('1') } }, sync: { auctionAiKey: 'GEMINI_SECRET' } });

  await device.sync();

  assert.ok(!github.state.file.text.includes(TOKEN));
  assert.ok(!github.state.file.text.includes('GEMINI_SECRET'));
  assert.ok(!github.state.file.text.includes('auctionGhSync'));
});

test('a second sync with nothing new does not write a commit', async () => {
  const github = createGitHub();
  const device = createDevice(github, { local: { auctions: { 1: post('1') } } });
  await device.sync();

  await device.sync();

  assert.equal(github.puts().length, 1);
});

test('a local change is pushed on top of the file it last saw', async () => {
  const github = createGitHub();
  const device = createDevice(github, { local: { auctions: { 1: post('1') } } });
  await device.sync();
  const firstSha = github.state.file.sha;
  device.buckets.local.auctions = { 1: post('1', 500) };

  await device.sync();

  assert.equal(github.puts().length, 2);
  assert.equal(JSON.parse(github.puts()[1].body).sha, firstSha);
  assert.equal(JSON.parse(github.state.file.text).local.auctions['1'].currentPrice, 500);
});

test('a second device pulls what the first pushed, including Vietnamese text', async () => {
  const github = createGitHub();
  const phone = createDevice(github);
  const desktop = createDevice(github, { local: { auctions: { 1: { ...post('1'), product: 'Gạo ST25 đặc sản' } } }, sync: { auctionKeywords: ['gạo'] } });
  await desktop.sync();

  await phone.sync();

  assert.equal(phone.buckets.local.auctions['1'].product, 'Gạo ST25 đặc sản');
  assert.deepEqual(phone.buckets.sync.auctionKeywords, ['gạo']);
  assert.equal(github.puts().length, 1);
});

test('changes made on both devices meet in the middle', async () => {
  const github = createGitHub();
  const desktop = createDevice(github, { local: { auctions: { 1: post('1') } } });
  const phone = createDevice(github);
  await desktop.sync();
  await phone.sync();
  desktop.buckets.local.auctions = { ...desktop.buckets.local.auctions, 2: post('2') };
  phone.buckets.local.auctionWatch = { 1: { key: '1', url: `${URL_BASE}1/` } };

  await desktop.sync();
  await phone.sync();
  await desktop.sync();

  assert.deepEqual(Object.keys(phone.buckets.local.auctions).sort(), ['1', '2']);
  assert.deepEqual(Object.keys(desktop.buckets.local.auctionWatch), ['1']);
});

test('removing a watched post on one device removes it on the other', async () => {
  const github = createGitHub();
  const watch = { 1: { key: '1', url: `${URL_BASE}1/` }, 2: { key: '2', url: `${URL_BASE}2/` } };
  const desktop = createDevice(github, { local: { auctionWatch: watch } });
  const phone = createDevice(github);
  await desktop.sync();
  await phone.sync();
  phone.buckets.local.auctionWatch = { 2: watch['2'] };

  await phone.sync();
  await desktop.sync();

  assert.deepEqual(Object.keys(desktop.buckets.local.auctionWatch), ['2']);
});

test('losing the race to another device retries on top of its commit instead of overwriting it', async () => {
  const github = createGitHub();
  const desktop = createDevice(github, { local: { auctions: { 1: post('1') } } });
  const phone = createDevice(github);
  await desktop.sync();
  await phone.sync();
  desktop.buckets.local.auctions = { ...desktop.buckets.local.auctions, 2: post('2') };
  phone.buckets.local.auctions = { ...phone.buckets.local.auctions, 3: post('3') };
  github.state.beforePut = () => {
    const pushed = JSON.parse(github.state.file.text);
    github.store(JSON.stringify({ ...pushed, local: { ...pushed.local, auctions: { ...pushed.local.auctions, 2: post('2') } } }));
  };

  const result = await phone.sync();

  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(JSON.parse(github.state.file.text).local.auctions).sort(), ['1', '2', '3']);
});

test('a big file whose content GitHub does not inline is read through the blob API', async () => {
  const github = createGitHub();
  const desktop = createDevice(github, { local: { auctions: { 1: post('1') } } });
  await desktop.sync();
  github.state.hideContent = true;
  const phone = createDevice(github);

  const result = await phone.sync();

  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(phone.buckets.local.auctions), ['1']);
});

test('a wrong token is reported in Vietnamese and leaves local data alone', async () => {
  const github = createGitHub();
  const device = createDevice(github, { local: { auctions: { 1: post('1') } }, token: 'wrong-token-VALUE' });

  const result = await device.sync();

  assert.equal(result.ok, false);
  assert.match(device.status().lastError, /Token GitHub/);
  assert.ok(!JSON.stringify(device.status()).includes('wrong-token-VALUE'));
  assert.deepEqual(Object.keys(device.buckets.local.auctions), ['1']);
});

test('a missing repo is told apart from a missing file', async () => {
  const github = createGitHub();
  const device = createDevice(github, { config: { enabled: true, repo: 'me/other' } });

  const result = await device.sync();

  assert.equal(result.ok, false);
  assert.match(device.status().lastError, /repo/i);
  assert.equal(github.puts().length, 0);
});

test('a file on GitHub that is not a backup is never overwritten', async () => {
  const github = createGitHub();
  github.store('not json at all');
  const device = createDevice(github, { local: { auctions: { 1: post('1') } } });

  const result = await device.sync();

  assert.equal(result.ok, false);
  assert.equal(github.puts().length, 0);
  assert.equal(github.state.file.text, 'not json at all');
});

test('a network failure is recorded, not thrown', async () => {
  const github = createGitHub();
  const device = createDevice({ ...github, fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  device.buckets.local.auctions = { 1: post('1') };

  const result = await device.sync();

  assert.equal(result.ok, false);
  assert.match(device.status().lastError, /kết nối/);
});

test('nothing happens while sync is off or half configured', async () => {
  for (const config of [{ enabled: false, repo: 'me/data' }, { enabled: true, repo: '' }, { enabled: true, repo: '../../etc/passwd' }]) {
    const github = createGitHub();
    const device = createDevice(github, { config });

    await device.sync();

    assert.equal(github.state.requests.length, 0);
  }
});

test('the periodic alarm is registered once', async () => {
  const device = createDevice(createGitHub());

  await device.api.ensureAlarm();
  await device.api.ensureAlarm();

  assert.equal(device.alarms.length, 1);
  assert.equal(device.alarms[0][0], device.api.ALARM);
});

test('a token saved by an older version in storage.sync (uploaded by Chrome Sync) is moved to storage.local', async () => {
  const github = createGitHub();
  const device = createDevice(github, { local: { auctions: { 1: post('1') } } });

  const result = await device.sync();

  assert.equal(result.ok, true);
  assert.equal(device.buckets.local.auctionGhToken, TOKEN);
  assert.equal('auctionGhToken' in device.buckets.sync, false);
  assert.ok(github.state.requests.every((request) => String(request.headers && request.headers.Authorization).includes(TOKEN)));
});

test('a token in storage.local alone is enough, and is kept when an old sync token is cleaned up', async () => {
  const github = createGitHub();
  const device = createDevice(github, { local: { auctionGhToken: 'NEW_TOKEN' }, token: 'OLD_TOKEN' });

  await device.sync();

  assert.equal(device.buckets.local.auctionGhToken, 'NEW_TOKEN');
  assert.equal('auctionGhToken' in device.buckets.sync, false);
});
