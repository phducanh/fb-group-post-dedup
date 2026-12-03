'use strict';

// Giá thị trường Yahoo: mẫu giá từ món đã bán, chọn mẫu giống món đang rao, chấm kèo, và pha lấy giá đã bán
// trong bộ quét (mạng giả, storage giả).
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyTitle } = require('../desktop/yahoo/yahoo-assess.js');
const { tierOf, sampleOf, buildIndex, marketFor, dealOf, dealTag, isDeal } = require('../desktop/yahoo/yahoo-market.js');
const { closedSearchUrl } = require('../desktop/lib/yahoo-parse.js');
const { createYahooScanner, MARKET_KEY, MAX_MARKET_QUERIES } = require('../desktop/lib/yahoo-scanner.js');
const { searchQueries } = require('../desktop/yahoo/yahoo-catalog.js');

const NOW = Date.parse('2026-12-03T12:00:00+09:00');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GAOKING = 'バンダイ DX超合金 百獣戦隊ガオレンジャー 百獣合体 ガオキング';

let nextId = 100000000;
function sold(title, price, overrides = {}) {
  nextId += 1;
  return { id: `x${nextId}`, title, price, bids: 10, isFixedPrice: false, endTime: NOW - 3 * DAY, condition: 'USED40', ...overrides };
}

function marketOf(raws) {
  const samples = raws.map((raw) => sampleOf(raw, classifyTitle(raw.title))).filter(Boolean);
  return { samples: Object.fromEntries(samples.map((sample) => [sample.id, sample])) };
}

function listing(overrides = {}) {
  const title = overrides.title || GAOKING;
  const info = classifyTitle(title);
  return { id: 'h1', title, price: 20000, buyNow: null, isFixedPrice: false, endTime: NOW + 2 * HOUR, condition: 'USED40', series: info.series, kind: info.kind, names: info.names, ...overrides };
}

const GAOKING_MARKET = marketOf([
  sold(GAOKING, 30000),
  sold(GAOKING, 34000),
  sold(GAOKING, 36000, { endTime: NOW - DAY }),
  sold(`${GAOKING} 美品`, 40000),
  sold(`ジャンク ${GAOKING}`, 4000),
  sold(`${GAOKING} 限定ブラックバージョン`, 120000),
  sold(GAOKING, 25000, { bids: 0 }),
]);

test('tierOf separates junk, sealed and used listings', () => {
  assert.equal(tierOf('1円～ ジャンク DX超合金 ガオキング', 'USED20'), 'junk');
  assert.equal(tierOf('DX ガオキング 新品未開封', 'USED10'), 'new');
  assert.equal(tierOf('DX ガオキング', 'NEW'), 'new');
  assert.equal(tierOf('DX ガオキング', 'USED40'), 'used');
  assert.equal(tierOf('DX ガオキング', 'USED80'), 'junk');
});

test('sampleOf keeps only sold, classified, non-variant listings', () => {
  assert.equal(sampleOf(sold(GAOKING, 25000, { bids: 0 }), classifyTitle(GAOKING)), null, 'unsold auction');
  assert.ok(sampleOf(sold(GAOKING, 25000, { bids: 0, isFixedPrice: true }), classifyTitle(GAOKING)), 'fixed-price sale counts');
  assert.equal(sampleOf(sold(`${GAOKING} 限定ブラック`, 120000), classifyTitle(`${GAOKING} 限定ブラック`)), null, 'variant');
  const book = 'テレビ絵本 百獣戦隊ガオレンジャー ガオキング';
  assert.equal(sampleOf(sold(book, 500), classifyTitle(book)), null, 'excluded kind');
});

test('marketFor uses same-name, same-condition sold prices and ignores variants', () => {
  const market = marketFor(listing(), buildIndex(GAOKING_MARKET));
  assert.equal(market.count, 4);
  assert.equal(market.match, 'exact');
  assert.equal(market.sameTier, true);
  assert.equal(market.median, 35000);
  assert.equal(market.low, 33000);
  assert.equal(market.high, 37000);
  assert.equal(market.recent[0].price, 36000, 'newest first');
});

test('marketFor falls back to similar items, then gives up when too few samples', () => {
  const pair = `${GAOKING} ガオマッスル セット`;
  const market = marketFor(listing({ title: pair, names: classifyTitle(pair).names }), buildIndex(GAOKING_MARKET));
  assert.equal(market.match, 'similar');
  assert.equal(marketFor(listing(), buildIndex(marketOf([sold(GAOKING, 30000)]))), null);
  assert.equal(marketFor(listing(), buildIndex({})), null);
});

test('dealOf scores against the market median depending on how the item can be bought', () => {
  const market = marketFor(listing(), buildIndex(GAOKING_MARKET));
  const closing = dealOf(listing({ price: 20000 }), market, NOW);
  assert.equal(closing.mode, 'closing');
  assert.equal(closing.verdict, 'great');
  assert.equal(closing.percent, -43);
  assert.equal(closing.targetBid, 31500);
  assert.equal(dealTag(closing).text, 'Đang rẻ −43%');
  assert.ok(isDeal(closing));

  const early = dealOf(listing({ price: 1, endTime: NOW + 5 * DAY }), market, NOW);
  assert.equal(early.verdict, 'early');
  assert.equal(dealTag(early), null);

  const buyNow = dealOf(listing({ price: 1, buyNow: 30000, endTime: NOW + 5 * DAY }), market, NOW);
  assert.equal(buyNow.mode, 'buynow');
  assert.equal(buyNow.verdict, 'good');
  assert.equal(dealTag(buyNow).text, 'Mua ngay rẻ −14%');

  const pricey = dealOf(listing({ price: 45000, isFixedPrice: true }), market, NOW);
  assert.equal(pricey.verdict, 'high');
  assert.equal(dealTag(pricey).text, 'Đắt +29%');
  assert.equal(dealOf(listing(), null, NOW).verdict, 'unknown');
});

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

test('scanner reads sold prices once a day per query, a few stale queries per scan', async () => {
  const soldRaw = { auctionId: 'k123456789', title: GAOKING, price: 33000, bidCount: 12, endTime: '2026-11-30T21:00:00+09:00', itemCondition: 'USED40', seller: {} };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, text: async () => searchPage(url.includes('closedsearch') ? [soldRaw] : []) };
  };
  const storage = memoryStorage();
  const scan = () => createYahooScanner({ storage, fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW }).start().done;
  await scan();
  const market = storage.read(MARKET_KEY);
  assert.equal(market.samples.k123456789.price, 33000);
  assert.equal(market.samples.k123456789.kind, 'robo');
  const closedCalls = () => calls.filter((url) => url.includes('closedsearch')).length;
  assert.equal(closedCalls(), MAX_MARKET_QUERIES, 'only a batch of queries per scan keeps the first scan of the day short');

  // Các lượt sau lấy nốt những từ khoá còn cũ cho tới khi đủ.
  for (let scans = 0; scans < 5; scans += 1) await scan();
  assert.ok(calls.includes(closedSearchUrl('ガオキング')));
  assert.equal(closedCalls(), searchQueries().length, 'every query read exactly once');

  calls.length = 0;
  await scan();
  assert.equal(closedCalls(), 0, 'fresh queries are not fetched again');
});
