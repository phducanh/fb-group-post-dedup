'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sale = require('../auction-sale.js');

const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

const listing = (key, extra = {}) => ({
  key,
  groupKey: '1',
  textKey: key,
  bodyKey: key,
  authorName: 'A',
  url: `https://www.facebook.com/groups/1/posts/${key}/`,
  title: `Món ${key}`,
  price: 300000,
  firstSeenAt: NOW - 1000,
  updatedAt: NOW - 1000,
  ...extra,
});

test('posts offering something at a price are sale posts', () => {
  [
    'Pass lại mô hình Luffy gear 5, giá 350k',
    'Thanh lý DX Gaoranger like new\n1tr2 bao ship',
    'Mình cần bán bộ Kamen Rider Zero One. Fix 800k',
    'Bán đai Decade 450k',
    'De lai robot Megazord, gia: 2tr5',
  ].forEach((text) => assert.equal(sale.isSalePost(text), true, text));
});

test('auctions, wanted posts, sold posts and posts without a price are not sale posts', () => {
  [
    'ĐẤU GIÁ mô hình Luffy\nKhởi điểm 100k, bước giá 10k',
    'Cần mua đai Decade tầm 450k',
    'Thu mua đồ chơi cũ giá cao, từ 100k',
    'ĐÃ BÁN - pass mô hình Luffy 350k',
    'Pass mô hình Luffy, ib giá',
    'Bạn nào biết con này của hãng nào không, mình mua hồi 2020',
    '',
  ].forEach((text) => assert.equal(sale.isSalePost(text), false, text));
});

test('the asking price is the one after a price word, not the shipping fee', () => {
  assert.equal(sale.parseSalePrice('pass 350k'), 350000);
  assert.equal(sale.parseSalePrice('Ship 30k nhé. Giá 1tr2 fix nhẹ'), 1200000);
  assert.equal(sale.parseSalePrice('DX Gao 1/6 size 40, 700k'), 700000);
  assert.equal(sale.parseSalePrice('Giá: 1.200.000đ'), 1200000);
  assert.equal(sale.parseSalePrice('Liên hệ 0912345678'), null);
});

test('a listing is built without touching its input', () => {
  const input = Object.freeze({
    group: '1',
    groupName: 'Chợ đồ chơi',
    postId: '99',
    text: 'Pass mô hình Luffy gear 5\nGiá 350k',
    authorName: 'Người bán',
    imageUrls: ['https://scontent.xx.fbcdn.net/a.jpg'],
    postedAt: NOW - DAY,
  });

  const built = sale.buildListing(input, NOW);

  assert.equal(built.key, '1:99');
  assert.equal(built.url, 'https://www.facebook.com/groups/1/posts/99/');
  assert.equal(built.price, 350000);
  assert.match(built.title, /Luffy/);
  assert.equal(built.imageUrl, 'https://scontent.xx.fbcdn.net/a.jpg');
  assert.equal(built.firstSeenAt, NOW);
});

test('merging keeps the first sighting, drops the temporary copy and forgets old listings', () => {
  const temp = listing('1:tabc', { textKey: 'abc', firstSeenAt: NOW - DAY });
  const stored = Object.freeze({ '1:tabc': temp, '1:old': listing('1:old', { firstSeenAt: NOW - 15 * DAY }) });
  const next = listing('1:99', { textKey: 'abc', postId: '99', firstSeenAt: NOW });

  const merged = sale.mergeListings(stored, [next], NOW);

  assert.deepEqual(Object.keys(merged), ['1:99']);
  assert.equal(merged['1:99'].firstSeenAt, NOW - DAY);
});

test('merging keeps only the newest listings', () => {
  const batch = Array.from({ length: sale.MAX_LISTINGS + 5 }, (_unused, index) =>
    listing(`1:${index}`, { firstSeenAt: NOW - index })
  );

  const merged = sale.mergeListings({}, batch, NOW);

  assert.equal(Object.keys(merged).length, sale.MAX_LISTINGS);
  assert.ok(merged['1:0']);
});

test('merging follows the chosen post limit', () => {
  const batch = Array.from({ length: 8 }, (_unused, index) => listing(`1:${index}`, { firstSeenAt: NOW - index }));

  const merged = sale.mergeListings({}, batch, NOW, 3);

  assert.deepEqual(Object.keys(merged), ['1:0', '1:1', '1:2']);
});

test('the same seller posting the same text in two groups counts once', () => {
  const listings = [
    listing('2:7', { bodyKey: 'same', firstSeenAt: NOW }),
    listing('1:5', { bodyKey: 'same', firstSeenAt: NOW - DAY }),
    listing('1:6', { bodyKey: 'same', authorName: 'B' }),
  ];

  assert.deepEqual(sale.uniqueListings(listings).map((item) => item.key).sort(), ['1:6', '2:7']);
});

test('only fresh good deals are announced, once, cheapest first and five at a time', () => {
  const listings = Array.from({ length: 7 }, (_unused, index) => listing(`1:${index}`));
  const analyses = Object.fromEntries(
    listings.map((item, index) => [
      item.key,
      { isSale: true, verdict: 'good', product: `P${index}`, price: 100000 + index, reference: 400000, confidence: 'history' },
    ])
  );

  const first = sale.saleDealAlerts({ listings, analyses, sent: {}, now: NOW });
  const second = sale.saleDealAlerts({ listings, analyses, sent: first.sent, now: NOW });

  assert.equal(first.alerts.length, 5);
  assert.equal(first.alerts[0].key, '1:0');
  assert.match(first.alerts[0].title, /P0/);
  assert.equal(second.alerts.length, 2);
});

test('fair, old and non-sale listings are not announced', () => {
  const listings = [listing('1:1'), listing('1:2', { firstSeenAt: NOW - 2 * DAY }), listing('1:3')];
  const good = { isSale: true, verdict: 'good', product: 'P', price: 1, reference: 2 };
  const analyses = { '1:1': { ...good, verdict: 'fair' }, '1:2': good, '1:3': { ...good, isSale: false } };

  assert.deepEqual(sale.saleDealAlerts({ listings, analyses, sent: {}, now: NOW }).alerts, []);
});

test('rows hide non-sales and hidden sellers, sort newest first and filter by verdict and search', () => {
  const listings = [
    listing('1:high', { firstSeenAt: NOW - 500 }),
    listing('1:waiting', { firstSeenAt: NOW }),
    listing('1:good', { title: 'Đai Decade', firstSeenAt: NOW - 1000 }),
    listing('1:chat'),
    listing('1:hidden', { authorName: 'Ẩn' }),
  ];
  const analyses = {
    '1:high': { isSale: true, verdict: 'high', price: 300000, reference: 200000 },
    '1:good': { isSale: true, verdict: 'good', price: 100000, reference: 200000, product: 'Decadriver' },
    '1:chat': { isSale: false },
  };
  const keys = (extra) => sale.selectRows({ listings, analyses, hiddenAuthors: ['Ẩn'], ...extra }).map((row) => row.listing.key);

  assert.deepEqual(keys({ filter: 'all' }), ['1:waiting', '1:high', '1:good']);
  assert.deepEqual(keys({ filter: 'worth' }), ['1:waiting', '1:good']);
  assert.deepEqual(keys({ filter: 'all', sort: 'best' }), ['1:good', '1:waiting', '1:high']);
  assert.deepEqual(keys({ filter: 'good' }), ['1:good']);
  assert.deepEqual(keys({ filter: 'all', query: 'dai decade' }), ['1:good']);
});

const BASE = 'Pass đai Decadriver like new, đủ thẻ, giá 450k';
const posted = (postId, text, extra = {}) => ({
  ...sale.buildListing({ group: '1', postId, text, authorName: 'A' }, NOW),
  ...extra,
});
const keysOf = (items) => sale.uniqueListings(items).map((item) => item.key);

test('a slightly edited or repriced copy from the same seller is one offer, the newest post kept', () => {
  assert.deepEqual(keysOf([posted('100', BASE), posted('101', `${BASE}\nib em nhé`)]), ['1:101']);
  assert.deepEqual(keysOf([posted('101', BASE.replace('450k', '400k')), posted('100', BASE)]), ['1:101']);
});

test('another item from the same template or the same text from another seller stays separate', () => {
  const template = (name) => `Pass ${name}\nHàng nhà dùng giữ kỹ, bao check, ship toàn quốc, ai lấy ib em nhé cả nhà\nGiá 450k`;

  assert.equal(keysOf([posted('100', template('đai Decade')), posted('101', template('đai Zero One'))]).length, 2);
  assert.equal(keysOf([posted('100', BASE), posted('101', BASE, { authorName: 'B' })]).length, 2);
});

test('an analysis is shared with copies at the same price but not with a new price', () => {
  const listings = [posted('100', BASE), posted('101', `${BASE}\nib em nhé`)];
  const cheaper = [posted('100', BASE), posted('102', BASE.replace('450k', '400k'))];
  const analyses = { '1:100': { listedPrice: 450000, verdict: 'good' } };

  assert.equal(sale.carryAnalyses(listings, analyses)['1:101'].verdict, 'good');
  assert.equal(sale.carryAnalyses(cheaper, analyses)['1:102'], undefined);
  assert.deepEqual(Object.keys(analyses), ['1:100']);
});

test('an analysis follows a post from its temporary key to its real one', () => {
  const temp = posted('', BASE);
  const merged = sale.mergeListings({ [temp.key]: temp }, [posted('100', BASE)], NOW);

  const carried = sale.carryAnalyses(Object.values(merged), { [temp.key]: { listedPrice: 450000, verdict: 'good' } });

  assert.equal(carried['1:100'].verdict, 'good');
});

test('an edited price replaces the old one even when the text got shorter, a cut copy does not', () => {
  const before = posted('100', 'Pass đai Decadriver, giá 1200k\nĐủ thẻ, bao check');
  const edited = posted('100', 'Pass đai Decadriver, giá 900k\nĐủ thẻ, bao check');
  const cut = posted('100', 'Pass đai Decadriver, giá 900k… Xem thêm');

  const afterEdit = sale.mergeListings({ [before.key]: before }, [edited], NOW);
  const afterCut = sale.mergeListings(afterEdit, [cut], NOW);

  assert.equal(afterEdit['1:100'].price, 900000);
  assert.match(afterCut['1:100'].text, /bao check/);
});

test('a repost of an announced deal is announced again only when it got cheaper', () => {
  const good = (price) => ({ isSale: true, verdict: 'good', product: 'P', price, listedPrice: price });
  const first = posted('100', BASE);
  const sent = { '1:100': NOW };
  const alertsFor = (next) =>
    sale.saleDealAlerts({ listings: [first, next], analyses: { [next.key]: good(next.price) }, sent, now: NOW }).alerts.length;

  assert.equal(alertsFor(posted('101', BASE)), 0);
  assert.equal(alertsFor(posted('102', BASE.replace('450k', '400k'))), 1);
});

test('search finds an item listed inside a multi-item post and the alert names the cheap one', () => {
  const listings = [listing('1:1')];
  const items = [{ product: 'Gao Wolf' }, { product: 'Gao Bear' }];
  const analyses = { '1:1': { isSale: true, verdict: 'good', product: 'Gao Bear', price: 100000, reference: 400000, confidence: 'history', items } };

  const rows = sale.selectRows({ listings, analyses, query: 'wolf' });
  const { alerts } = sale.saleDealAlerts({ listings, analyses, sent: {}, now: NOW });

  assert.equal(rows.length, 1);
  assert.match(alerts[0].message, /trong bài 2 món/);
});
