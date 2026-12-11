'use strict';

// Lượt quét phải lấy đủ ảnh của mọi món còn bán, không chỉ ảnh đại diện ở trang tìm kiếm.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createYahooScanner, ITEMS_KEY, MAX_DETAILS_PER_SCAN } = require('../desktop/lib/yahoo-scanner.js');
const { parseItem } = require('../desktop/lib/yahoo-parse.js');

const NOW = Date.UTC(2026, 11, 1);
const HOUR = 60 * 60 * 1000;
const GAOKING = '美品 百獣戦隊ガオレンジャー DX 百獣合体 ガオキング';

const nextData = (initialState) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialState } } })}</script>`;
const emptySearch = nextData({ search: { items: { listing: { items: [] } } } });
const yahooPhotos = (count) => Array.from({ length: count }, (_, index) => ({ image: `https://img.yahoo.test/${index}.jpg` }));
const yahooPage = (id, count) => nextData({ item: { detail: { item: { auctionId: id, title: GAOKING, price: 1000, status: 'open', img: yahooPhotos(count), seller: {} } } } });
const offMallPhoto = (name) => `https://p1-a.imageflux.jp/c!/w=1280,h=1280,a=0/${name}.jpg`;

function memoryStorage(initial = {}) {
  let data = { ...initial };
  return {
    area: () => ({ get: (key) => (key in data ? { [key]: data[key] } : {}), set: (values) => { data = { ...data, ...values }; } }),
    read: (key) => data[key],
  };
}

async function scan({ items = {}, pages = {}, makeSources = () => [], storage = memoryStorage({ [ITEMS_KEY]: items }) }) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, text: async () => pages[url] || emptySearch };
  };
  await createYahooScanner({ storage, fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW, log: () => {}, makeSources }).start().done;
  return { storage, calls };
}

const yahooItem = (id, extra = {}) => ({ id, url: `https://auctions.yahoo.co.jp/jp/auction/${id}`, title: GAOKING, price: 1000, endTime: NOW + 100 * HOUR, kind: 'robo', series: 'gaoranger', names: [], ...extra });
const shopSource = (listing) => () => [{ id: listing.source, label: listing.source, via: 'fetch', run: async () => ({ items: [listing], sold: [], failed: 0 }) }];
const offMall = { id: 'offmall:1', source: 'offmall', url: 'https://netmall.hardoff.co.jp/product/1/', title: GAOKING, price: 33000, currency: 'JPY', isFixedPrice: true, image: offMallPhoto('thumb') };

test('a Yahoo item page keeps every photo, not just the first six', () => {
  assert.equal(parseItem(yahooPage('a000000001', 10)).images.length, 10);
});

test('one scan reads photos for every live Yahoo listing, past the refresh cap', async () => {
  const ids = Array.from({ length: MAX_DETAILS_PER_SCAN + 5 }, (_, index) => `a${String(index).padStart(9, '0')}`);
  const items = Object.fromEntries(ids.map((id) => [id, yahooItem(id)]));
  const pages = Object.fromEntries(Object.values(items).map((item) => [item.url, yahooPage(item.id, 2)]));
  const { calls } = await scan({ items, pages });
  assert.equal(calls.filter((url) => url.includes('/jp/auction/')).length, ids.length);
});

test('a Yahoo listing read before photos were kept in full is read again once', async () => {
  const item = yahooItem('a000000001', { detailAt: NOW - HOUR });
  const first = await scan({ items: { [item.id]: item }, pages: { [item.url]: yahooPage(item.id, 8) } });
  assert.equal(first.storage.read(ITEMS_KEY)[item.id].images.length, 8);
  const second = await scan({ storage: first.storage });
  assert.ok(!second.calls.includes(item.url));
});

test('a shop listing gets all its photos from its item page, only once', async () => {
  const pages = { [offMall.url]: `<img src="${offMallPhoto('a')}"><img src="${offMallPhoto('b')}">` };
  const first = await scan({ pages, makeSources: shopSource(offMall) });
  assert.deepEqual(first.storage.read(ITEMS_KEY)['offmall:1'].images, [offMallPhoto('a'), offMallPhoto('b')]);
  const second = await scan({ storage: first.storage, pages, makeSources: shopSource(offMall) });
  assert.ok(!second.calls.includes(offMall.url));
  assert.equal(second.storage.read(ITEMS_KEY)['offmall:1'].images.length, 2, 'search results do not wipe the photos');
});

test('a shop whose item pages cannot be read is not requested', async () => {
  const ruten = { ...offMall, id: 'ruten:1', source: 'ruten', url: 'https://www.ruten.com.tw/item/show?1', currency: 'TWD' };
  const { calls } = await scan({ makeSources: shopSource(ruten) });
  assert.ok(!calls.includes(ruten.url));
});
