'use strict';

// Chế độ Yahoo Auction: phân loại robo theo tiêu đề, giải thích tiếng Việt, tính phí về VN, đọc trang
// Yahoo (__NEXT_DATA__) và bộ quét (mạng giả, storage giả).
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyTitle, conditionOf, notesOf, sellerOf, assess, listingNotes } = require('../desktop/yahoo/yahoo-assess.js');
const { searchQueries, SERIES } = require('../desktop/yahoo/yahoo-catalog.js');
const { readFees, estimate, DEFAULT_FEES } = require('../desktop/yahoo/yahoo-fees.js');
const { parseSearch, parseItem, stripHtml, searchUrl } = require('../desktop/lib/yahoo-parse.js');
const { createYahooScanner, ITEMS_KEY, STATUS_KEY } = require('../desktop/lib/yahoo-scanner.js');

const NOW = Date.parse('2026-12-03T12:00:00+09:00');
const HOUR = 60 * 60 * 1000;

function nextDataPage(initialState) {
  // Next.js thoát dấu < trong JSON nhúng nên mô tả có thẻ HTML không cắt ngang thẻ <script>.
  const json = JSON.stringify({ props: { pageProps: { initialState } } }).replace(/</g, '\\u003c');
  return `<html><body><script id="__NEXT_DATA__" type="application/json">${json}</script></body></html>`;
}

function searchPage(items) {
  return nextDataPage({ search: { items: { listing: { items } } } });
}

function rawSearchItem(overrides = {}) {
  return {
    auctionId: 'h1244812435',
    title: '美品 バンダイ 百獣戦隊ガオレンジャー DX 百獣合体 ガオキング ガオマッスル セット',
    imageUrl: 'https://auc-pctr.c.yimg.jp/i/x.jpg',
    price: 61000,
    buyNowPrice: 0,
    bidCount: 14,
    watchCount: 34,
    endTime: '2026-12-03T23:11:52+09:00',
    itemCondition: 'USED40',
    hasShippingFee: true,
    isFreeShipping: false,
    currentPriceShippingFee: 1200,
    currentPriceShippingFeeType: 'AMOUNT',
    prefectureCode: '8',
    seller: { displayName: 'fhd****', goodRating: '97.8%', isStore: false },
    ...overrides,
  };
}

function itemPage(overrides = {}) {
  return nextDataPage({
    item: {
      detail: {
        item: {
          auctionId: 'h1244812435',
          title: '美品 バンダイ 百獣戦隊ガオレンジャー DX 百獣合体 ガオキング ガオマッスル セット',
          price: 62000,
          bids: 15,
          watchListNum: 35,
          endTime: '2026-12-03T23:11:52+09:00',
          status: 'open',
          conditionName: 'やや傷や汚れあり',
          chargeForShipping: 'winner',
          shipping: { methods: [{ name: '宅急便', shippingFee: 1200 }, { name: 'ゆうパック', shippingFee: 1000 }] },
          shipScheduleName: '支払い手続きから1～2日で発送',
          itemReturnable: { allowed: false },
          isBidderRestrictions: true,
          descriptionHtml: '<p>状態 小傷、ガオゴリラ関節硬い<br>箱に痛み、破れ</p><script>alert(1)</script>',
          seller: {
            displayName: 'fhd****',
            isStore: false,
            rating: { goodRating: '97.8%', summary: 4109, ult: { goodPoint: 4203, badPoint: 94 } },
            location: { prefecture: '茨城県', prefCode: '8' },
            sellerPerformance: { isSpeedShipping: true },
            listUrl: 'https://auctions.yahoo.co.jp/seller/abc?user_type=c',
          },
          ...overrides,
        },
      },
    },
  });
}

// --- Phân loại ---

test('classifyTitle: full DX robo of each series is a robo with Vietnamese names', () => {
  const cases = [
    ['DX超合金 百獣合体 ガオキング 百獣戦隊ガオレンジャー', 'gaoranger', 'Gao King'],
    ['特捜戦隊デカレンジャー DX スーパーデカレンジャーロボ', 'dekaranger', 'Super Dekaranger Robo'],
    ['爆竜戦隊アバレンジャー 爆竜合体 DXアバレンオー', 'abaranger', 'Abarenoh'],
    ['忍風戦隊ハリケンジャー DX轟雷旋風神 箱付き', 'hurricaneger', 'Gourai Senpuujin'],
    ['轟轟戦隊ボウケンジャー DXダイボウケン', 'boukenger', 'Dai Bouken'],
  ];
  cases.forEach(([title, series, name]) => {
    const result = classifyTitle(title);
    assert.equal(result.series, series, title);
    assert.equal(result.kind, 'robo', title);
    assert.deepEqual(result.names.map((item) => item.vi), [name], title);
  });
});

test('classifyTitle: sub-combinations, single mecha and split parts are kept with their own kind', () => {
  assert.equal(classifyTitle('ハリケンジャー DX 轟雷神 ゴウライビートル').kind, 'robo');
  assert.equal(classifyTitle('百獣戦隊ガオレンジャー DX ガオライオン 単体').kind, 'mecha');
  assert.equal(classifyTitle('戦隊ガオレンジャー DXガオキング 分売 ガオバイソン 右半身').kind, 'part');
  assert.equal(classifyTitle('★パーツ：ガオキングの足にあるメッキパーツ').kind, 'part');
});

test('classifyTitle: books, charms, cards and other series are excluded; mini kits are mini', () => {
  assert.equal(classifyTitle('小学館のテレビ絵本 百獣戦隊ガオレンジャー ガオキングしゅつげき').kind, 'excluded');
  assert.equal(classifyTitle('スーパー戦隊 DXロボチャーム 未開封 ガオキング').kind, 'excluded');
  assert.equal(classifyTitle('海賊戦隊ゴーカイジャー レンジャーキー').kind, 'excluded');
  assert.equal(classifyTitle('恐竜 フィギュア ティラノサウルス').kind, 'excluded');
  assert.equal(classifyTitle('DXROBO UNIVERSE ガオキング 百獣戦隊ガオレンジャー').kind, 'mini');
  assert.equal(classifyTitle('百獣戦隊ガオレンジャー ミニプラ ガオキング 全5種').kind, 'mini');
  assert.equal(classifyTitle('中古レンジャーズストライク RS-095[N]：旋風神').kind, 'excluded');
  assert.equal(classifyTitle('スーパー戦隊コンプリートマニュアル 爆竜戦隊アバレンジャー').kind, 'excluded');
  assert.equal(classifyTitle('HGハリケンジャー３ 轟雷旋風神').kind, 'mini');
  assert.equal(classifyTitle('MEGA BLOKS 忍風戦隊ハリケンジャー 旋風神').kind, 'mini');
});

test('classifyTitle: generic mecha names count only next to the series name; longest robo name wins', () => {
  assert.equal(classifyTitle('爆竜戦隊アバレンジャー DX ティラノサウルス').kind, 'mecha');
  const result = classifyTitle('忍風戦隊ハリケンジャー 天空轟雷旋風神 DX');
  assert.deepEqual(result.names.map((item) => item.jp), ['天空轟雷旋風神']);
});

test('searchQueries covers every series and every robo name once', () => {
  const queries = searchQueries();
  SERIES.forEach((series) => {
    series.robos.forEach(([jp]) => assert.ok(queries.some((item) => item.query === jp), jp));
    assert.ok(queries.some((item) => item.query === `${series.terms[0]} DX`));
  });
  assert.equal(new Set(queries.map((item) => item.query)).size, queries.length);
});

// --- Giải thích tiếng Việt ---

test('conditionOf maps Yahoo condition codes and names to Vietnamese', () => {
  assert.equal(conditionOf('NEW').label, 'Mới, chưa sử dụng');
  assert.equal(conditionOf('USED80').level, 'bad');
  assert.equal(conditionOf(null, 'やや傷や汚れあり').code, 'USED40');
  assert.equal(conditionOf(null, '').level, 'warn');
});

test('notesOf flags risks from title and description, praise only from the title', () => {
  const notes = notesOf('ジャンク 現状品 ガオキング', '新品 新品\nＢランク 小～中傷や使用感、汚れなどあります。\n電池 液漏れ跡あり');
  const labels = notes.map((note) => note.label);
  assert.ok(labels.includes('Hàng junk: có thể hỏng, người bán không bảo đảm'));
  assert.ok(labels.includes('Pin từng chảy nước (có thể hư mạch, đèn/âm thanh)'));
  assert.ok(labels.includes('Bán nguyên trạng, không bảo đảm'));
  assert.ok(!labels.includes('Hàng mới'), 'praise in the description is ignored');
  assert.ok(!labels.includes('Có vết bẩn'), 'store rank legend is not about this item');
});

test('notesOf reads "no missing parts" as good and "no box" as no box', () => {
  const labels = notesOf('DX ガオキング 欠品なし 箱なし 外箱').map((note) => note.label);
  assert.ok(!labels.includes('Thiếu đồ / thiếu phụ kiện'));
  assert.ok(labels.includes('Người bán ghi đủ phụ kiện'));
  assert.ok(labels.includes('Không có hộp (chỉ thân đồ chơi)'));
  assert.ok(!labels.includes('Có hộp'));
});

test('sellerOf rates sellers by good-rating share and rating count', () => {
  assert.equal(sellerOf({ goodRate: '99.6%', total: 2500 }).verdict, 'good');
  assert.equal(sellerOf({ goodRate: '97.8%', total: 4109, bad: 94 }).verdict, 'ok');
  assert.equal(sellerOf({ goodRate: '100%', total: 3 }).verdict, 'warn');
  assert.equal(sellerOf({}).verdict, 'warn');
  const lines = sellerOf({ goodRate: '97.8%', total: 4109, bad: 94, prefCode: '8', prefecture: '茨城県', isStore: true }).lines;
  assert.equal(lines[0], 'Cửa hàng (store) trên Yahoo');
  assert.ok(lines.includes('Gửi hàng từ: Ibaraki (茨城県)'));
});

test('listingNotes explains bidder restrictions, returns and shipping time in Vietnamese', () => {
  const labels = listingNotes({ bidderRestricted: true, returnable: false, shipScheduleName: '支払い手続きから1～2日で発送' }).map((note) => note.label);
  assert.equal(labels.length, 3);
  assert.ok(labels[2].includes('1–2 ngày'));
});

test('assess counts high-risk notes and builds a Vietnamese heading', () => {
  const info = assess({ title: 'ジャンク DX ガオキング ガオマッスル', ...classifyTitle('ジャンク 百獣戦隊ガオレンジャー DX ガオキング ガオマッスル'), condition: 'USED60', seller: {} });
  assert.equal(info.heading.name, 'Gao King + Gao Muscle');
  assert.equal(info.heading.kind, 'Robo hợp thể');
  assert.equal(info.risky, 1);
});

// --- Phí ---

test('readFees keeps defaults for missing or invalid values and clamps ranges', () => {
  const fees = readFees({ rateVndPerJpy: 'abc', serviceFeeJpy: 500, paymentFeePct: 999, weightKg: { robo: 2 }, savedAt: 1 });
  assert.equal(fees.rateVndPerJpy, DEFAULT_FEES.rateVndPerJpy);
  assert.equal(fees.serviceFeeJpy, 500);
  assert.equal(fees.paymentFeePct, 50);
  assert.equal(fees.weightKg.robo, 2);
  assert.equal(fees.weightKg.part, DEFAULT_FEES.weightKg.part);
  assert.equal(fees.isCustom, true);
  assert.equal(readFees(undefined).isCustom, false);
});

test('estimate adds price, Japan shipping, service fee, international shipping and local delivery', () => {
  const fees = readFees({ rateVndPerJpy: 170, serviceFeeJpy: 300, paymentFeePct: 0, intlPerKgVnd: 200000, minWeightKg: 0.5, importTaxPct: 0, localDeliveryVnd: 30000, weightKg: { robo: 1.5 } });
  const cost = estimate({ price: 10000, shippingJpy: 1000, kind: 'robo' }, fees);
  // (10000 + 1000 + 300) × 170 + 1.5 × 200000 + 30000 = 1.921.000 + 300.000 + 30.000
  assert.equal(cost.totalVnd, 2251000);
  assert.equal(cost.jpyTotal, 11300);
  assert.ok(cost.lines.every((line) => Number.isFinite(line.vnd)));
});

test('estimate uses the fallback Japan shipping (marked estimated) when the seller has none, and taxes', () => {
  const fees = readFees({ rateVndPerJpy: 100, serviceFeeJpy: 0, fallbackDomesticJpy: 1000, intlPerKgVnd: 0, importTaxPct: 10, paymentFeePct: 3, localDeliveryVnd: 0 });
  const cost = estimate({ price: 10000, shippingJpy: null, kind: 'part' }, fees);
  const shipping = cost.lines.find((line) => line.label.startsWith('Ship nội địa'));
  assert.equal(shipping.jpy, 1000);
  assert.equal(shipping.estimated, true);
  // (10000 + 1000) × 1.03 × 100 + 10% × 10000 × 100 = 1.133.000 + 100.000
  assert.equal(cost.totalVnd, 1233000);
  assert.equal(estimate({ price: 10000, shippingJpy: 0, kind: 'part' }, fees, 20000).price, 20000);
});

// --- Đọc trang ---

test('parseSearch normalizes items and keeps known Japan shipping', () => {
  const html = searchPage([rawSearchItem(), rawSearchItem({ auctionId: 'bad id' }), rawSearchItem({ auctionId: 'x123456789', isFreeShipping: true, hasShippingFee: false })]);
  const items = parseSearch(html);
  assert.equal(items.length, 2);
  assert.equal(items[0].url, 'https://auctions.yahoo.co.jp/jp/auction/h1244812435');
  assert.equal(items[0].shippingJpy, 1200);
  assert.equal(items[0].endTime, Date.parse('2026-12-03T23:11:52+09:00'));
  assert.equal(items[0].seller.goodRate, '97.8%');
  assert.equal(items[1].shippingJpy, 0);
});

test('parseSearch and parseItem fail loudly when Yahoo changes the page', () => {
  assert.throws(() => parseSearch('<html></html>'), /__NEXT_DATA__/);
  assert.throws(() => parseSearch(nextDataPage({})), /danh sách/);
  assert.throws(() => parseItem(nextDataPage({})), /chi tiết/);
});

test('parseItem reads seller rating counts, cheapest shipping and a plain-text description', () => {
  const item = parseItem(itemPage());
  assert.equal(item.seller.total, 4109);
  assert.equal(item.seller.bad, 94);
  assert.equal(item.seller.prefecture, '茨城県');
  assert.equal(item.shippingJpy, 1000);
  assert.equal(item.bidderRestricted, true);
  assert.equal(item.returnable, false);
  assert.ok(item.description.includes('関節硬い'));
  assert.ok(!item.description.includes('alert'), 'scripts are dropped');
  assert.equal(parseItem(itemPage({ chargeForShipping: 'seller' })).shippingJpy, 0);
});

test('stripHtml turns breaks into lines and decodes entities', () => {
  assert.equal(stripHtml('a<br>b &amp; c<div>d</div>'), 'a\nb & c d');
  assert.ok(searchUrl('ガオキング').includes('s1=end'));
});

// --- Bộ quét ---

function memoryStorage(initial = {}) {
  let data = { ...initial };
  return {
    area: () => ({
      get: (key) => (key in data ? { [key]: data[key] } : {}),
      set: (values) => {
        data = { ...data, ...values };
      },
    }),
    read: (key) => data[key],
  };
}

function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const route = routes.find(([pattern]) => pattern.test(url));
    if (!route) return { ok: true, text: async () => searchPage([]) };
    const [, body, status = 200] = route;
    return { ok: status === 200, status, text: async () => body };
  };
  return { fetchImpl, calls };
}

test('scanner keeps robo listings, reads their item page and records a finished status', async () => {
  const storage = memoryStorage();
  const book = rawSearchItem({ auctionId: 'b111111111', title: '小学館のテレビ絵本 百獣戦隊ガオレンジャー ガオキング' });
  const { fetchImpl, calls } = fakeFetch([
    [/search.*%E3%82%AC%E3%82%AA%E3%82%AD%E3%83%B3%E3%82%B0(&|$)/, searchPage([rawSearchItem(), book])],
    [/jp\/auction\/h1244812435/, itemPage()],
  ]);
  const scanner = createYahooScanner({ storage, fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW });
  const { ok, done } = scanner.start();
  assert.equal(ok, true);
  assert.equal(scanner.start().reason, 'busy');
  await done;
  const items = storage.read(ITEMS_KEY);
  assert.deepEqual(Object.keys(items), ['h1244812435']);
  const item = items.h1244812435;
  assert.equal(item.kind, 'robo');
  assert.equal(item.series, 'gaoranger');
  assert.equal(item.price, 62000, 'item page price wins');
  assert.equal(item.seller.total, 4109);
  assert.equal(item.detailAt, NOW);
  assert.equal(calls.filter((url) => url.includes('/jp/auction/')).length, 1);
  const status = storage.read(STATUS_KEY);
  assert.equal(status.running, false);
  assert.equal(status.outcome, 'done');
  assert.equal(status.count, 1);
});

test('scanner skips fresh details, drops long-ended items and stops after repeated failures', async () => {
  const fresh = { ...parseSearch(searchPage([rawSearchItem()]))[0], kind: 'robo', series: 'gaoranger', names: [], detailAt: NOW - HOUR, endTime: NOW + 10 * HOUR };
  const old = { ...fresh, id: 'z999999999', endTime: NOW - 48 * HOUR };
  const storage = memoryStorage({ [ITEMS_KEY]: { [fresh.id]: fresh, [old.id]: old } });
  const { fetchImpl, calls } = fakeFetch([]);
  const scanner = createYahooScanner({ storage, fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW });
  await scanner.start().done;
  assert.deepEqual(Object.keys(storage.read(ITEMS_KEY)), [fresh.id]);
  assert.equal(calls.filter((url) => url.includes('/jp/auction/')).length, 0);

  const failing = fakeFetch([[/./, 'blocked', 403]]);
  const broken = createYahooScanner({ storage, fetchImpl: failing.fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW, log: () => {} });
  await broken.start().done;
  const status = storage.read(STATUS_KEY);
  assert.equal(status.outcome, 'error');
  assert.match(status.error, /403/);
  assert.equal(failing.calls.length, 3);
});

test('scanner stop() ends the scan early and recover() clears a stale running status', async () => {
  const storage = memoryStorage({ [STATUS_KEY]: { running: true, startedAt: NOW - HOUR } });
  createYahooScanner({ storage, fetchImpl: async () => ({ ok: true, text: async () => '' }), userAgent: 'test', now: () => NOW }).recover();
  assert.equal(storage.read(STATUS_KEY).running, false);

  let scanner;
  const fetchImpl = async () => {
    scanner.stop();
    return { ok: true, text: async () => searchPage([]) };
  };
  scanner = createYahooScanner({ storage, fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW });
  await scanner.start().done;
  assert.equal(storage.read(STATUS_KEY).outcome, 'stopped');
  assert.equal(scanner.isRunning(), false);
});
