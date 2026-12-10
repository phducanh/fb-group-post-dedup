'use strict';

// Theo dõi kèo: đọc trang một món ở từng chợ, đấu giá Yahoo Đài Loan, lịch sử giá / nhắc giờ và AI phân tích.
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../desktop/lib/item-parse.js');
const { parseYahooTwSearch } = require('../desktop/lib/shop-parse.js');
const { createItemReader } = require('../desktop/lib/item-reader.js');
const W = require('../desktop/lib/watch.js');
const { createWatchService, WATCH_KEY } = require('../desktop/lib/watch-service.js');
const { createWatchAnalyzer, parseAnalysis, photosOf } = require('../desktop/lib/watch-ai.js');

const NOW = Date.parse('2026-12-10T12:00:00+09:00');
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const isoredux = (data) => `<script id="isoredux-data" type="mime/invalid">${JSON.stringify(data)}</script>`;
const twHit = (overrides = {}) => ({ ec_productid: '101', ec_title: '超合金 合體', ec_price: '999.0', ec_numbids: '2', ec_endtime: String((NOW + DAY) / 1000), ec_image: 'https://img.yec.tw/a.jpg', ...overrides });

test('Taiwan Yahoo search keeps running auctions and drops fixed-price listings', () => {
  const html = isoredux({ search: { ecsearch: { hits: [twHit(), twHit({ ec_productid: '102', ec_endtime: '2145916800' }), twHit({ ec_productid: '103', ec_endtime: String(NOW / 1000 - 5) })] } } });
  const items = parseYahooTwSearch(html, NOW);
  assert.deepEqual(items.map((item) => [item.id, item.price, item.bids, item.isFixedPrice, item.currency]), [['ytw:101', 999, 2, false, 'TWD']]);
  assert.equal(items[0].endTime, NOW + DAY);
});

test('item pages give every photo of that item only', () => {
  const off = (size, name) => `https://p1-ab12.imageflux.jp/c!/w=${size},h=${size},a=0,u=1,q=75/1/${name}.jpg`;
  assert.deepEqual(I.parseOffMallItem(`<img src="${off(1280, 'a')}"><img src="${off(1280, 'a')}"><img src="${off(1280, 'b')}"><img src="${off(332, 'ad')}">`).images, [off(1280, 'a'), off(1280, 'b')]);
  const photo = (id, n) => `https://static.mercdn.net/item/detail/orig/photos/${id}_${n}.jpg`;
  assert.deepEqual(I.parseMercariItem(`${photo('m1', 1)} ${photo('m1', 2)} ${photo('m2', 1)}`, 'm1').images, [photo('m1', 1), photo('m1', 2)]);
  const daangn = `<script>window.__remixContext = ${JSON.stringify({ state: { loaderData: { route: { product: { images: ['https://img.kr.gcp-karroter.net/1.webp'], price: '5000.0', status: 'Closed' } } } } })};</script>`;
  assert.deepEqual(I.parseDaangnItem(daangn), { images: ['https://img.kr.gcp-karroter.net/1.webp'], price: 5000, ended: true });
  const tw = isoredux({ item: { id: '101', price: 1, images: [{ md: { src: 'https://img.yec.tw/1.jpg' } }, { md: { src: 'https://evil.example/2.jpg' } }], bidInfo: { currentPrice: 40, totalBids: 3, endTime: (NOW + DAY) / 1000 } } });
  const parsed = I.parseYahooTwItem(tw, NOW);
  assert.deepEqual([parsed.images, parsed.price, parsed.bids, parsed.endTime, parsed.ended], [['https://img.yec.tw/1.jpg'], 40, 3, NOW + DAY, false]);
});

test('item pages that cannot be read fail instead of wiping data', () => {
  assert.throws(() => I.parseOffMallItem('<html></html>'), /Off-Mall/);
  assert.throws(() => I.parseMercariItem('<html></html>', 'm1'), /Mercari/);
  assert.throws(() => I.parseDaangnItem('<html></html>'), /Daangn/);
  assert.throws(() => I.parseYahooTwItem('<html></html>', NOW), /Đài Loan/);
});

test('item reader refuses sites that block item pages and marks sold Ruten items', async () => {
  const reader = createItemReader({ fetchText: async () => '[]', now: () => NOW });
  await assert.rejects(reader.read({ id: 'carousell:1', source: 'carousell' }), { code: 'UNSUPPORTED' });
  await assert.rejects(reader.read({ id: 'mercari:m1', source: 'mercari' }), { code: 'UNSUPPORTED' });
  const apply = await reader.read({ id: 'ruten:123', source: 'ruten' });
  assert.deepEqual([apply({ price: 10 }).ended, apply({ price: 10 }).price], [true, 10]);
});

const auction = (overrides = {}) => ({ id: 'a1', title: 'DX ガオキング', price: 1000, bids: 1, endTime: NOW + DAY, isFixedPrice: false, ...overrides });

test('watch keeps a price history that only grows on changes', () => {
  const watch = W.addWatch({}, auction(), NOW);
  const same = W.applyItem(watch.a1, auction(), NOW + MINUTE);
  const raised = W.applyItem(same, auction({ price: 1500, bids: 2 }), NOW + 2 * MINUTE);
  assert.deepEqual(raised.history.map((point) => point.price), [1000, 1500]);
  assert.equal(watch.a1.history.length, 1, 'input untouched');
  assert.deepEqual(W.removeWatch(watch, 'a1'), {});
});

function fakeStorage() {
  const data = {};
  return { data, area: () => ({ get: (key) => ({ [key]: data[key] }), set: (values) => Object.assign(data, values) }) };
}

function setup({ items = { a1: auction() }, at = NOW, read, analyze } = {}) {
  const storage = fakeStorage();
  const store = { ...items };
  const scanner = { store, getItem: (id) => store[id], patchItem: (id, change) => { if (store[id]) store[id] = change(store[id]); } };
  const notices = [];
  const clock = { at };
  const service = createWatchService({
    storage,
    scanner,
    reader: { read: read || (async () => (previous) => ({ ...previous, price: previous.price + 100, detailAt: clock.at })) },
    analyze: analyze || (async () => ({ ok: true, analysis: { summary: 'ổn' } })),
    notify: (item) => notices.push(item.id),
    now: () => clock.at,
    wait: async () => {},
  });
  return { storage, scanner, service, notices, clock, watch: () => storage.data[WATCH_KEY] || {} };
}

test('watch service toggles, refreshes only watched items and records the new price', async () => {
  const { service, watch, scanner } = setup({ items: { a1: auction(), b2: auction({ id: 'b2' }) } });
  assert.deepEqual(service.toggle('a1'), { ok: true, watched: true });
  assert.deepEqual(await service.refresh(), { ok: true, updated: 1, unsupported: 0, failed: 0 });
  assert.deepEqual(watch().a1.history.map((point) => point.price), [1000, 1100]);
  assert.equal(scanner.store.b2.price, 1000);
  assert.deepEqual(service.toggle('a1'), { ok: true, watched: false });
  assert.equal(service.toggle('missing').ok, false);
});

test('AI analysis runs only for watched items and is stored with the entry', async () => {
  const { service, watch } = setup();
  assert.equal((await service.analyze('a1', '')).ok, false);
  service.toggle('a1');
  assert.deepEqual(await service.analyze('a1', ''), { ok: true });
  assert.equal(watch().a1.ai.summary, 'ổn');
});

test('tick copies scan prices and reminds once before the auction ends, without network', () => {
  const fail = async () => { throw new Error('no network'); };
  const { service, watch, notices, scanner, clock } = setup({ read: fail });
  service.toggle('a1');
  scanner.store.a1 = auction({ price: 2000 });
  service.tick();
  assert.equal(watch().a1.item.price, 2000);
  assert.deepEqual(notices, []);
  clock.at = NOW + DAY - 10 * MINUTE;
  service.tick();
  service.tick();
  assert.deepEqual(notices, ['a1']);
});

test('AI reads only marketplace photos and validates the reply', async () => {
  const item = { title: 't', images: ['https://img.yec.tw/1.jpg', 'http://img.yec.tw/2.jpg', 'https://127.0.0.1/3.jpg'] };
  assert.deepEqual(photosOf(item), ['https://img.yec.tw/1.jpg']);
  assert.equal(parseAnalysis('not json'), null);
  assert.deepEqual([parseAnalysis('{"summary":"x","verdict":"zzz","conditionScore":9}').verdict, parseAnalysis('{"summary":"x","conditionScore":9}').conditionScore], ['cân nhắc', null]);
  const sent = [];
  const analyze = createWatchAnalyzer({
    readSettings: () => ({ apiKey: 'k', provider: 'gemini', model: 'm' }),
    readUsage: () => ({}),
    saveUsage: () => {},
    aiMatch: { generateJson: async (request) => { sent.push(request); return { ok: true, text: '{"summary":"xước nhẹ","verdict":"mua","conditionScore":4}' }; }, recordCall: (usage) => usage, recordFailure: (usage) => usage },
    fetchImpl: async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new Uint8Array([1, 2]).buffer }),
  });
  const result = await analyze(item, 'giá 1000');
  assert.deepEqual([result.ok, result.analysis.verdict, result.analysis.photos], [true, 'mua', 1]);
  assert.equal(sent[0].parts.length, 2);
});

test('tick does not rewrite storage when nothing changed', () => {
  const { service, storage } = setup();
  service.toggle('a1');
  const saved = storage.data[WATCH_KEY];
  service.tick();
  assert.equal(storage.data[WATCH_KEY], saved);
});
