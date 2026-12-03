'use strict';

// Lượt quét nhanh hơn: Yahoo và các chợ chạy song song, từ khoá tin đang bán rút gọn, chỉ đọc chi tiết món
// đáng xem, Mercari đọc trang "đã bán" mỗi ngày một lần, trang kết quả đầy thì đọc thêm trang sau.
const test = require('node:test');
const assert = require('node:assert/strict');
const { searchQueries, liveQueries, regionQueries } = require('../desktop/yahoo/yahoo-catalog.js');
const { searchUrl, SEARCH_PAGE_SIZE } = require('../desktop/lib/yahoo-parse.js');
const { createYahooScanner, ITEMS_KEY, MARKET_KEY } = require('../desktop/lib/yahoo-scanner.js');
const { createShopSources } = require('../desktop/lib/shop-sources.js');
const { sampleOf } = require('../desktop/yahoo/yahoo-market.js');
const { classifyListing } = require('../desktop/yahoo/yahoo-assess.js');

const NOW = Date.parse('2026-12-03T12:00:00+09:00');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GAOKING = 'バンダイ DX超合金 百獣戦隊ガオレンジャー 百獣合体 ガオキング';

function memoryStorage(initial = {}) {
  let data = { ...initial };
  return {
    area: () => ({ get: (key) => (key in data ? { [key]: data[key] } : {}), set: (values) => { data = { ...data, ...values }; } }),
    read: (key) => data[key],
  };
}

function searchPage(items) {
  const json = JSON.stringify({ props: { pageProps: { initialState: { search: { items: { listing: { items } } } } } } });
  return `<script id="__NEXT_DATA__" type="application/json">${json}</script>`;
}

function raw(id, price, overrides = {}) {
  return { auctionId: id, title: GAOKING, price, buyNowPrice: 0, bidCount: 3, endTime: '2026-12-03T23:00:00+09:00', itemCondition: 'USED40', seller: {}, ...overrides };
}

const scannerWith = (options) => createYahooScanner({ userAgent: 'test', sleep: async () => {}, now: () => NOW, log: () => {}, ...options });

test('live search uses fewer queries than the sold-price search, without 分売 and without covered robos', () => {
  const live = liveQueries().map((item) => item.query);
  const all = searchQueries().map((item) => item.query);
  assert.ok(live.length < all.length * 0.6, `${live.length} of ${all.length}`);
  assert.ok(live.every((query) => all.includes(query)));
  assert.ok(!live.some((query) => query.endsWith('分売')));
  assert.ok(live.includes('ガオレンジャー DX'));
  assert.ok(live.includes('ガオキング'));
  assert.ok(!live.includes('アバレンオー'), 'covered by "アバレンジャー DX"');
  assert.ok(all.includes('アバレンオー'), 'still searched for sold prices');
});

test('Daangn uses one Korean series name per series plus the main robo', () => {
  const queries = regionQueries('kr').map((item) => item.query);
  assert.equal(queries.length, 10);
  assert.ok(queries.includes('가오렌쟈') && queries.includes('가오킹'));
});

test('a full Yahoo results page also reads the next page', async () => {
  const full = Array.from({ length: SEARCH_PAGE_SIZE }, (_, index) => raw(`a${String(index).padStart(9, '0')}`, 30000));
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === searchUrl('ガオレンジャー DX')) return { ok: true, text: async () => searchPage(full) };
    if (url === searchUrl('ガオレンジャー DX', SEARCH_PAGE_SIZE + 1)) return { ok: true, text: async () => searchPage([raw('b000000001', 30000)]) };
    return { ok: true, text: async () => searchPage([]) };
  };
  const storage = memoryStorage();
  await scannerWith({ storage, fetchImpl, makeSources: () => [] }).start().done;
  assert.ok(calls.includes(searchUrl('ガオレンジャー DX', SEARCH_PAGE_SIZE + 1)));
  assert.ok(storage.read(ITEMS_KEY).b000000001, 'listing from page 2 is kept');
  assert.equal(calls.filter((url) => url.includes('b=')).length, 1, 'only the full page reads a next page');
});

test('item pages are read only for listings worth a look: not when priced well above the market', async () => {
  const samples = [30000, 32000, 34000, 36000].map((price, index) =>
    sampleOf({ id: `s${index}`, title: GAOKING, price, bids: 5, endTime: NOW - DAY, condition: 'USED40' }, classifyListing(GAOKING))
  );
  const market = { samples: Object.fromEntries(samples.map((sample) => [sample.id, sample])), fetchedAt: Object.fromEntries(searchQueries().map(({ query }) => [query, NOW])) };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === searchUrl('ガオキング')) return { ok: true, text: async () => searchPage([raw('c000000001', 25000), raw('c000000002', 90000)]) };
    return { ok: true, text: async () => searchPage([]) };
  };
  await scannerWith({ storage: memoryStorage({ [MARKET_KEY]: market }), fetchImpl, makeSources: () => [] }).start().done;
  const pages = calls.filter((url) => url.includes('/jp/auction/'));
  assert.equal(pages.length, 1);
  assert.match(pages[0], /c000000001/, 'the cheap one is read, the one at 2.7× the market is skipped');
});

test('a listing already read is read again only when it ends within a day', async () => {
  const at = (hoursLeft) => ({ id: `d${hoursLeft}`, url: `https://auctions.yahoo.co.jp/jp/auction/d${hoursLeft}`, title: GAOKING, price: 1000, endTime: NOW + hoursLeft * HOUR, detailAt: NOW - 7 * HOUR, kind: 'robo', series: 'gaoranger', names: [] });
  const items = { d48: at(48), d10: at(10) };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, text: async () => searchPage([]) };
  };
  await scannerWith({ storage: memoryStorage({ [ITEMS_KEY]: items }), fetchImpl, makeSources: () => [] }).start().done;
  const pages = calls.filter((url) => url.includes('/jp/auction/'));
  assert.deepEqual(pages, [items.d10.url]);
});

test('shops run alongside Yahoo and both results are kept', async () => {
  let yahooCalls = 0;
  let yahooCallsWhenShopStarted = null;
  const fetchImpl = async () => {
    yahooCalls += 1;
    return { ok: true, text: async () => searchPage(yahooCalls === 1 ? [raw('e000000001', 30000)] : []) };
  };
  const listing = { id: 'ruten:1', source: 'ruten', title: '萬代 DX 百獸戰隊 牙吠王', price: 3000, currency: 'TWD', isFixedPrice: true };
  const makeSources = ({ step }) => [{
    id: 'ruten',
    label: 'Ruten',
    via: 'fetch',
    run: async (sourceStep) => {
      yahooCallsWhenShopStarted = yahooCalls;
      assert.equal(typeof sourceStep, 'function');
      await (sourceStep || step)('Ruten "x" (1/1)');
      return { items: [listing], sold: [], failed: 0 };
    },
  }];
  const storage = memoryStorage();
  await scannerWith({ storage, fetchImpl, makeSources }).start().done;
  assert.ok(yahooCallsWhenShopStarted < 3, `shop started after ${yahooCallsWhenShopStarted} Yahoo pages, not after all of them`);
  const items = storage.read(ITEMS_KEY);
  assert.ok(items.e000000001, 'Yahoo listing kept');
  assert.ok(items['ruten:1'], 'shop listing kept');
});

test('Mercari reads its sold pages once a day and reports which ones it read', async () => {
  const reads = [];
  const browser = { read: async (url) => { reads.push(url); return ''; } };
  const fresh = new Set(['mercari-sold:ガオレンジャー']);
  const sources = createShopSources({ fetchText: async () => '', browser, step: async () => true, isFresh: (key) => fresh.has(key) });
  const result = await sources.find((source) => source.id === 'mercari').run();
  const soldReads = reads.filter((url) => url.includes('status=sold_out'));
  assert.equal(soldReads.length, 4, 'one of five series was read today');
  assert.equal(result.fetched.length, 4);
  assert.ok(!result.fetched.includes('mercari-sold:ガオレンジャー'));
});

test('sold pages a shop just read are remembered so the next scan skips them', async () => {
  const fetchImpl = async () => ({ ok: true, text: async () => searchPage([]) });
  const makeSources = ({ isFresh }) => [{
    id: 'mercari',
    label: 'Mercari',
    via: 'browser',
    run: async () => ({ items: [], sold: [], failed: 0, fetched: isFresh('mercari-sold:x') ? [] : ['mercari-sold:x'] }),
  }];
  const storage = memoryStorage();
  await scannerWith({ storage, fetchImpl, makeSources }).start().done;
  assert.equal(storage.read(MARKET_KEY).fetchedAt['mercari-sold:x'], NOW);
});

test('an item page that no longer exists marks the listing ended instead of counting an error', async () => {
  const item = { id: 'f000000001', url: 'https://auctions.yahoo.co.jp/jp/auction/f000000001', title: GAOKING, price: 1000, endTime: NOW + 300 * DAY, kind: 'robo', series: 'gaoranger', names: [] };
  const fetchImpl = async (url) => (url === item.url ? { ok: false, status: 404, text: async () => '' } : { ok: true, text: async () => searchPage([]) });
  const storage = memoryStorage({ [ITEMS_KEY]: { [item.id]: item } });
  await scannerWith({ storage, fetchImpl, makeSources: () => [] }).start().done;
  const saved = storage.read(ITEMS_KEY)[item.id];
  assert.equal(saved.ended, true);
  assert.equal(saved.endTime, NOW);
  assert.equal(storage.read('yahooScanStatus').failed, 0);
});
