'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../auction-records.js');
const history = require('../auction-history.js');
const aiGroup = require('../auction-ai-group.js');
const { buildHistoryCsv } = require('../desktop/ui/exports.js');

const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const ENDED = NOW - DAY;

const record = (key, overrides = {}) => ({
  key,
  postId: key,
  url: `https://www.facebook.com/groups/1/posts/${key}/`,
  product: 'Figure Luffy Gear 5',
  highestBid: 300000,
  deadlineAt: ENDED,
  deepScannedAt: ENDED - 10 * MIN,
  updatedAt: ENDED,
  ...overrides,
});

const entry = (key, price, overrides = {}) => ({ key, product: `Món ${key}`, price, endedAt: ENDED, final: true, url: 'https://www.facebook.com/x', ...overrides });

test('a post read only before its deadline needs one final scan', () => {
  assert.equal(core.needsFinalScan(record('1'), NOW), true);
  assert.equal(core.needsFinalScan(record('1', { deepScannedAt: null }), NOW), true);
  assert.equal(core.needsFinalScan(record('1', { deepScannedAt: ENDED + 45 * MIN }), NOW), false);
  assert.equal(core.needsFinalScan(record('1', { deadlineAt: NOW - 5 * MIN }), NOW), false);
  assert.equal(core.needsFinalScan(record('1', { boughtOut: true }), NOW), false);
  assert.equal(core.needsFinalScan(record('1', { unavailable: true }), NOW), false);
  assert.equal(core.needsFinalScan(record('1', { postId: '' }), NOW), false);
});

test('a final scan raises the stored price, marks it confirmed and keeps the group', () => {
  const before = history.mergeHistory({}, [record('1')], NOW);
  assert.equal(before['1'].final, false);

  const grouped = { 1: { ...before['1'], group: 'Luffy G5', category: 'Figure' } };
  const after = history.mergeHistory(grouped, [record('1', { highestBid: 420000, deepScannedAt: NOW })], NOW);

  assert.equal(after['1'].price, 420000);
  assert.equal(after['1'].final, true);
  assert.equal(after['1'].group, 'Luffy G5');
});

test('a renamed product loses its group so it is classified again', () => {
  const before = { 1: { ...history.mergeHistory({}, [record('1')], NOW)['1'], group: 'Luffy G5' } };

  const after = history.mergeHistory(before, [record('1', { product: 'Figure Zoro' })], NOW);

  assert.equal(after['1'].group, undefined);
});

test('a post with several lots records each lot on its own and drops the post-level entry', () => {
  const lots = { 1: { title: 'Zoro', highestBid: 150000, bidCount: 2 }, 2: { title: '', highestBid: 90000, bidCount: 1 }, 3: { title: 'Nami', highestBid: null } };

  const after = history.mergeHistory({ 1: entry('1', 150000) }, [record('1', { lots })], NOW);

  assert.deepEqual(Object.keys(after).sort(), ['1#1', '1#2']);
  assert.equal(after['1#1'].product, 'Zoro');
  assert.equal(after['1#2'].product, 'Figure Luffy Gear 5');
  assert.equal(history.findSimilar(after, record('1')), null);
});

test('group statistics use confirmed prices and report the usual range', () => {
  const entries = [
    entry('a', 100000, { group: 'G' }),
    entry('b', 200000, { group: 'G' }),
    entry('c', 300000, { group: 'G' }),
    entry('d', 10000, { group: 'G', final: false }),
    entry('e', 999000, { group: '' }),
  ];

  const [stats] = history.groupStats(entries, NOW);

  assert.equal(history.groupStats(entries, NOW).length, 1);
  assert.deepEqual(
    [stats.count, stats.basisCount, stats.median, stats.low, stats.high, stats.min, stats.max],
    [4, 3, 200000, 150000, 250000, 100000, 300000]
  );
});

const reply = (text) => async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });
const pass = (overrides) => aiGroup.runPass({ records: [], usage: {}, now: NOW, settings: { apiKey: 'K', model: 'm' }, ...overrides });

const answerFor = (id, product, extra = {}) => ({ id, product, part: 'nguyên', edition: 'không rõ', authenticity: 'không rõ', category: 'x', ...extra });

test('parts, editions and fakes get their own group even when the model names the same product', async () => {
  const stored = { a: entry('a', 1, { model: 'DX Gao Tiger', group: 'DX Gao Tiger', category: 'Super Sentai' }), b: entry('b', 2), c: entry('c', 3, { endedAt: ENDED - 1 }), d: entry('d', 4, { endedAt: ENDED - 2 }) };
  const answers = [answerFor(0, 'dx gao tiger'), answerFor(1, 'DX Gao Tiger', { part: 'đuôi', edition: 'Nhật' }), answerFor(2, '')];

  const result = await pass({ history: stored, fetchImpl: reply(JSON.stringify(answers)) });
  const after = aiGroup.applyGroups(stored, result.assigned);

  assert.equal(after.b.group, 'DX Gao Tiger');
  assert.equal(after.b.category, 'Super Sentai');
  assert.equal(after.c.group, 'DX Gao Tiger – đuôi · bản Nhật');
  assert.equal(after.d.model, '');
  assert.equal(stored.b.group, undefined);
  assert.equal(aiGroup.pendingEntries(after).length, 0);
  assert.equal(aiGroup.groupName({ product: 'Vegeta', part: 'nguyên', edition: 'không rõ', authenticity: 'fake' }), 'Vegeta · fake');
});

test('entries grouped the old way are classified again', () => {
  assert.equal(aiGroup.pendingEntries({ a: entry('a', 1, { group: 'Cũ (Mô hình robot)' }) }).length, 1);
});

test('the post excerpt skips the group rules and stops before the prices', () => {
  const text = 'VUI LÒNG ĐỌC KĨ LUẬT\nTên sản phẩm: DX Ưu Nhật\nTình trạng: Hàng Nhật. Tình trạng sơ bộ (có thể thiếu): \n- trầy mũ\nKhởi điểm: 0đ\nMua đứt: 900k';

  assert.equal(aiGroup.productDetails(text), 'Tên sản phẩm: DX Ưu Nhật Tình trạng: Hàng Nhật. - trầy mũ');
});

test('the photo and the rules are sent, and only Facebook image links are fetched', async () => {
  const requests = [];
  const image = { ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  const fetchImpl = async (url, options) => {
    requests.push({ url, body: options.body });
    return url.includes('fbcdn.net') ? image : reply('[]')();
  };
  const records = [
    { key: 'a', text: 'Sản phẩm: X', imageUrls: ['https://scontent.xx.fbcdn.net/a.jpg'] },
    { key: 'b', text: 'Sản phẩm: Y', imageUrl: 'https://evil.example/b.jpg' },
  ];

  const result = await pass({ history: { a: entry('a', 1), b: entry('b', 2, { endedAt: ENDED - 1 }) }, records, rules: 'QUY TẮC RIÊNG', fetchImpl });

  assert.equal(result.images, 1);
  assert.equal(requests.filter((request) => request.url.includes('evil')).length, 0);
  const { parts } = JSON.parse(requests.at(-1).body).contents[0];
  assert.match(parts[0].text, /QUY TẮC RIÊNG/);
  assert.deepEqual(parts.filter((part) => part.inlineData).map((part) => part.inlineData), [{ mimeType: 'image/jpeg', data: 'AQID' }]);
});

test('a Gemini failure leaves entries pending and pauses further calls', async () => {
  const result = await pass({ history: { b: entry('b', 2) }, fetchImpl: async () => ({ ok: false, status: 429 }) });

  assert.equal(result.status.ok, false);
  assert.deepEqual(result.assigned, {});
  assert.ok(result.usage.blockedUntil > NOW);
});

test('grouping does not call Gemini without a key or with nothing to do', async () => {
  const fetchImpl = async () => assert.fail('không được gọi');

  assert.equal((await pass({ history: {}, fetchImpl })).reason, 'done');
  assert.equal((await pass({ history: { b: entry('b', 2) }, fetchImpl, settings: { apiKey: '' } })).reason, 'no-key');
});

test('an answer for an entry that was renamed meanwhile is ignored', () => {
  const after = aiGroup.applyGroups({ b: entry('b', 2) }, { b: { model: 'G', group: 'G', category: '', product: 'Tên cũ' } });

  assert.equal(after.b.group, undefined);
});

test('the history CSV neutralises text that Excel would run as a formula', () => {
  const csv = buildHistoryCsv([entry('a', 5000, { product: '=HYPERLINK("x")', group: 'G' })]);

  assert.match(csv, /'=HYPERLINK/);
});

const one = (overrides) => aiGroup.runOne({ records: [], usage: {}, now: NOW, settings: { apiKey: 'K', model: 'm' }, ...overrides });

// Ghi lại phần chữ và ảnh gửi Gemini; ảnh Facebook luôn tải được.
function spy(answers) {
  const sent = { text: '', images: 0 };
  const image = { ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new Uint8Array([1]).buffer };
  const fetchImpl = async (url, options) => {
    if (url.includes('fbcdn.net')) return image;
    const { parts } = JSON.parse(options.body).contents[0];
    sent.text = parts.map((part) => part.text || '').join('\n');
    sent.images = parts.filter((part) => part.inlineData).length;
    return reply(JSON.stringify(answers))();
  };
  return { sent, fetchImpl };
}

test('reclassifying one entry rejects the old answer, sends more photos and pins a hinted correction', async () => {
  const history = { a: entry('a', 1, { model: 'DX Gao Shark', group: 'DX Gao Shark', category: 'x' }), b: entry('b', 2) };
  const records = [{ key: 'a', text: 'Sản phẩm: búa', imageUrls: [1, 2, 3, 4].map((n) => `https://scontent.xx.fbcdn.net/${n}.jpg`) }];
  const { sent, fetchImpl } = spy([answerFor(0, 'DX Gao Hammerhead')]);

  const result = await one({ history, records, key: 'a', hint: '  cá mập búa  ', fetchImpl });
  const after = aiGroup.applyGroups(history, result.assigned);

  assert.equal(after.a.group, 'DX Gao Hammerhead');
  assert.equal(after.a.pinned, true);
  assert.equal(after.b.group, undefined);
  assert.equal(sent.images, 3);
  assert.match(sent.text, /rejected[^\n]*"DX Gao Shark"/);
  assert.match(sent.text, /cá mập búa/);
  assert.doesNotMatch(sent.text, /^- DX Gao Shark$/m);
});

test('reclassifying without a hint unpins the entry', async () => {
  const history = { a: entry('a', 1, { model: 'A', group: 'A', category: '', pinned: true }) };

  const result = await one({ history, key: 'a', fetchImpl: spy([answerFor(0, 'B')]).fetchImpl });

  assert.equal(aiGroup.applyGroups(history, result.assigned).a.pinned, undefined);
});

test('reclassifying keeps the old group when Gemini does not answer for the item', async () => {
  const history = { a: entry('a', 1, { model: 'A', group: 'A', category: '' }) };

  const result = await one({ history, key: 'a', fetchImpl: spy([]).fetchImpl });

  assert.equal(result.status.ok, false);
  assert.deepEqual(result.assigned, {});
});

test('reclassifying a removed entry does not call Gemini', async () => {
  const result = await one({ history: {}, key: 'gone', fetchImpl: async () => assert.fail('không được gọi') });

  assert.equal(result.reason, 'missing');
});

test('hinted corrections survive a full regroup and are shown to Gemini as examples', async () => {
  const history = { a: entry('a', 1, { product: 'búa nhật', model: 'DX Gao Hammerhead', group: 'DX Gao Hammerhead', category: 'Super Sentai', pinned: true }), b: entry('b', 2, { model: 'Z', group: 'Z', category: 'Đồ khác' }) };
  const cleared = aiGroup.clearGroups(history);
  const { sent, fetchImpl } = spy([answerFor(0, 'Z')]);

  await pass({ history: cleared, fetchImpl });

  assert.equal(cleared.a.group, 'DX Gao Hammerhead');
  assert.equal(cleared.b.group, undefined);
  assert.match(sent.text, /"búa nhật" = DX Gao Hammerhead/);
});

test('heavy photos split a batch so one request stays small enough to upload', async () => {
  const photo = { ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new Uint8Array(300 * 1024).buffer };
  const fetchImpl = async (url) => (url.includes('fbcdn.net') ? photo : reply('[]')());
  const records = ['a', 'b', 'c'].map((key) => ({ key, imageUrl: `https://scontent.xx.fbcdn.net/${key}.jpg` }));
  const stored = Object.fromEntries(records.map(({ key }, index) => [key, entry(key, 1, { endedAt: ENDED - index })]));

  const result = await pass({ history: stored, records, fetchImpl });

  assert.equal(result.images, 1);
});

test('a network failure reports its cause and how heavy the request was', async () => {
  const fetchImpl = async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  };

  const result = await pass({ history: { b: entry('b', 2) }, fetchImpl });

  assert.equal(result.status.error, 'fetch failed: ECONNRESET (0 ảnh, 0 KB)');
});

test('photos are shrunk before sending when the host can do it', async () => {
  const requests = [];
  const photo = { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array(2 * 1024 * 1024).buffer };
  const fetchImpl = async (url, options) => {
    requests.push(options.body);
    return url.includes('fbcdn.net') ? photo : reply('[]')();
  };

  const result = await pass({
    history: { a: entry('a', 1) },
    records: [{ key: 'a', imageUrl: 'https://scontent.xx.fbcdn.net/a.png' }],
    shrinkImage: () => ({ mimeType: 'image/jpeg', data: 'small' }),
    fetchImpl,
  });

  assert.equal(result.images, 1);
  assert.match(requests.at(-1), /"data":"small"/);
});

test('the image shrinker resizes large photos and keeps what it cannot read', () => {
  const { createImageShrinker } = require('../desktop/lib/image-shrink.js');
  const resizes = [];
  const picture = {
    isEmpty: () => false,
    getSize: () => ({ width: 800, height: 1600 }),
    resize: (size) => {
      resizes.push(size);
      return picture;
    },
    toJPEG: () => Buffer.from('x'),
  };
  const original = { mimeType: 'image/png', data: Buffer.from('a long original').toString('base64') };

  const shrunk = createImageShrinker({ createFromBuffer: () => picture })(original);
  const untouched = createImageShrinker({ createFromBuffer: () => ({ isEmpty: () => true }) })(original);

  assert.deepEqual(resizes, [{ height: 512 }]);
  assert.equal(shrunk.mimeType, 'image/jpeg');
  assert.equal(untouched, original);
});

test('an item without a standard name is typed by the name written on the post', () => {
  assert.equal(history.typeNameOf(entry('a', 1, { model: 'DX Gao Shark', group: 'DX Gao Shark' })), 'DX Gao Shark');
  assert.equal(history.typeNameOf(entry('b', 1, { model: '', group: '', product: ' Robot  cá mập ' })), 'Robot cá mập');
  assert.equal(history.typeNameOf(entry('c', 1)), '');
});

test('price statistics include post-named types, ignoring letter case and accents', () => {
  const entries = [
    entry('a', 100, { model: '', group: '', product: 'Robot cá mập' }),
    entry('b', 300, { model: '', group: '', product: 'robot ca map' }),
    entry('c', 900),
  ];

  const stats = history.groupStats(entries, NOW);

  assert.deepEqual(stats.map((item) => [item.group, item.count]), [['Robot cá mập', 2]]);
});

test('the grouping prompt asks Gemini for the standard product name', () => {
  assert.match(aiGroup.buildPrompt([], ''), /official standard name/);
});

test('a manual run is not held back by the pause or the call count, an automatic one is', async () => {
  const usage = { day: '2000-01-01', count: 100000, blockedUntil: NOW + 60000 };
  const fetchImpl = async () => ({ ok: false, status: 429 });
  const history = { b: entry('b', 2) };

  assert.equal((await pass({ history, usage, fetchImpl })).reason, 'limit');
  assert.equal((await pass({ history, usage, fetchImpl, ignoreGap: true })).called, true);
  assert.equal((await one({ history, usage, fetchImpl, key: 'b' })).called, true);
});

test('there are eight fixed big groups and an answer outside them is not stored', async () => {
  const answers = [answerFor(0, 'DX Gao Lion', { category: 'super sentai' }), answerFor(1, 'Goku', { category: 'Figure' }), answerFor(2, '', { category: 'One Piece' })];
  const stored = { a: entry('a', 1), b: entry('b', 2, { endedAt: ENDED - 1 }), c: entry('c', 3, { endedAt: ENDED - 2 }) };

  const result = await pass({ history: stored, fetchImpl: reply(JSON.stringify(answers)) });
  const after = aiGroup.applyGroups(stored, result.assigned);

  assert.equal(aiGroup.BIG_GROUPS.length, 8);
  assert.deepEqual([after.a.category, after.b.category, after.c.category], ['Super Sentai', '', 'One Piece']);
});

test('entries named before big groups existed are sorted from their names only, keeping name and pin', async () => {
  const { sent, fetchImpl } = spy([{ id: 0, category: 'Dragon Ball' }, { id: 1, category: 'không biết' }]);
  const history = {
    a: entry('a', 1, { model: 'Goku', group: 'Goku · fake', category: 'Figure', pinned: true }),
    b: entry('b', 2, { model: '', group: '', category: '', endedAt: ENDED - 1 }),
    c: entry('c', 3),
  };
  const records = [{ key: 'a', imageUrl: 'https://scontent.xx.fbcdn.net/a.jpg' }];

  const result = await pass({ history, records, rules: 'QUY TẮC RIÊNG', fetchImpl });
  const after = aiGroup.applyGroups(history, result.assigned);

  assert.equal(sent.images, 0);
  assert.match(sent.text, /Goku · fake/);
  assert.match(sent.text, /QUY TẮC RIÊNG/);
  assert.deepEqual([after.a.group, after.a.category, after.a.pinned, after.b.category], ['Goku · fake', 'Dragon Ball', true, 'Đồ khác']);
  assert.deepEqual(aiGroup.waitingEntries(after).map((item) => item.key), ['c']);
});

test('a reply that sorts nothing counts as a failure', async () => {
  const history = { a: entry('a', 1, { model: 'A', group: 'A', category: '' }) };

  const result = await pass({ history, fetchImpl: reply('[]') });

  assert.equal(result.status.ok, false);
  assert.deepEqual(result.assigned, {});
});

const liveRecord = (key, overrides = {}) => record(key, { deadlineAt: NOW + DAY, deepScannedAt: NOW - MIN, ...overrides });

test('only unfinished posts with a product name are offered as live entries', () => {
  const records = [
    liveRecord('open'),
    liveRecord('bought', { boughtOut: true }),
    liveRecord('gone', { unavailable: true }),
    liveRecord('ended', { deadlineAt: ENDED }),
    liveRecord('nameless', { product: ' ' }),
    liveRecord('unknown-deadline', { deadlineAt: null, updatedAt: NOW - MIN }),
  ];

  const live = history.liveEntries(records, NOW);

  assert.deepEqual(live.map((entry) => entry.key), ['open', 'unknown-deadline']);
  assert.equal(live[0].endedAt, NOW + DAY);
});

test('live posts are classified after the history, reusing its type names, and stay out of the history', async () => {
  const stored = { a: entry('a', 1, { model: 'DX Gao Tiger', group: 'DX Gao Tiger', category: 'Super Sentai' }) };
  const live = history.liveEntries([liveRecord('x', { product: 'dx gao tiger' })], NOW);
  const fetchImpl = reply(JSON.stringify([answerFor(0, 'dx gao tiger')]));

  const result = await pass({ history: stored, live, liveGroups: {}, fetchImpl });
  const liveGroups = aiGroup.applyLive({}, result.assigned, ['x']);

  assert.equal(result.target, 'live');
  assert.deepEqual(liveGroups.x, { model: 'DX Gao Tiger', group: 'DX Gao Tiger', category: 'Super Sentai', product: 'dx gao tiger' });
  assert.equal(aiGroup.pendingLive(live, liveGroups).length, 0);
  assert.equal(aiGroup.waitingEntries(stored, aiGroup.pendingLive(live, liveGroups)).length, 0);
});

test('history entries are asked about before live posts, and a done pass reports nothing to do', async () => {
  const live = history.liveEntries([liveRecord('x')], NOW);

  const first = await pass({ history: { b: entry('b', 2) }, live, liveGroups: {}, fetchImpl: reply(JSON.stringify([answerFor(0, 'Luffy')])) });
  const done = await pass({ history: {}, live, liveGroups: { x: { model: 'Luffy', group: 'Luffy', category: 'One Piece', product: 'Figure Luffy Gear 5' } }, fetchImpl: reply('[]') });

  assert.equal(first.target, undefined);
  assert.deepEqual(Object.keys(first.assigned), ['b']);
  assert.deepEqual([done.called, done.reason], [false, 'done']);
});

test('a live post whose product changed is asked again, and finished posts are dropped from the live groups', () => {
  const live = history.liveEntries([liveRecord('x', { product: 'Mới' }), liveRecord('y')], NOW);
  const liveGroups = { x: { model: 'Cũ', group: 'Cũ', category: '', product: 'Cũ' }, z: { model: 'Z', group: 'Z', category: '', product: 'Z' } };

  assert.deepEqual(aiGroup.pendingLive(live, liveGroups).map((entry) => entry.key), ['x', 'y']);
  assert.deepEqual(Object.keys(aiGroup.applyLive(liveGroups, {}, ['x', 'y'])), ['x']);
});
