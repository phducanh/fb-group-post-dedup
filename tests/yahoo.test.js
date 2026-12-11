'use strict';

// Chế độ Yahoo Auction: phân loại robo theo tiêu đề, giải thích tiếng Việt, tính phí về VN, đọc trang
// Yahoo (__NEXT_DATA__) và bộ quét (mạng giả, storage giả).
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyTitle, classifyListing, conditionOf, notesOf, sellerOf, assess, listingNotes } = require('../desktop/yahoo/yahoo-assess.js');
const { searchQueries, SERIES } = require('../desktop/yahoo/yahoo-catalog.js');
const { readFees, estimate, akShipping, DEFAULT_FEES } = require('../desktop/yahoo/yahoo-fees.js');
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

test('classifyTitle: 天空神 cards, stickers and books are not the Hurricaneger robo', () => {
  [
    '遊戯王 天空神騎士ロードパーシアス スーパーレア LVP2-JP016',
    'Furuta ドキドキ学園 天空神 スーパードラゴン 柄違い',
    '元祖SDガンダム 0009 天空神ホルスガンダム',
    'ピンバッジ ホルスの目 古代エジプト天空神のシンボル ピンズ 合金製',
    'モンスターストライク リアルディスクバトル S-001 天空神ゼウス BANDAI',
  ].forEach((title) => assert.equal(classifyTitle(title).kind, 'excluded', title));
  assert.equal(classifyTitle('美品 忍風戦隊ハリケンジャー 飛翔変形 天空神').kind, 'robo');
  assert.equal(classifyTitle('BANDAI 飛翔変形 DX天空神 本体').kind, 'robo');
  assert.equal(classifyTitle('食玩 ミニプラ テンクウジン 天空神').kind, 'mini');
});

test('classifyListing keeps only Bandai DX toys, their parts and loose DX mechas', () => {
  [
    ['DX超合金 百獣合体ガオキング 百獣戦隊ガオレンジャー', 'robo'],
    ['百獣合体 ガオキング 百獣戦隊 ガオレンジャー 現状品', 'robo'],
    ['美品 忍風戦隊ハリケンジャー 飛翔変形 天空神', 'robo'],
    ['戦隊ガオレンジャー DXガオキング 分売 ガオバイソン 左半身', 'part'],
    ['百獣戦隊ガオレンジャー DX超合金 ガオファルコン 弓型ブラスター', 'mecha'],
    ['반다이 dx 가오킹 정글킹 (백수전대 가오렌쟈)', 'robo'],
    ['萬代 DX 忍風戰隊破裡劍者 轟雷神', 'robo'],
  ].forEach(([title, kind]) => assert.equal(classifyListing(title).kind, kind, title));
  [
    'HGハリケンジャー３ 轟雷旋風神',
    'DXROBO UNIVERSE ガオキング 百獣戦隊ガオレンジャー',
    '超造形魂 スーパー戦隊ロボアーカイブ1 アバレンオー(爆竜戦隊アバレンジャー) 単品',
    '【中古】スーパーロボット超合金 デカレンジャーロボ',
    '超合金魂 GX-99 ガオキング 百獣戦隊ガオレンジャー',
    '【中古】忍風戦隊ハリケンジャー アクションプラデラ シューティング旋風神',
    '特捜戦隊デカレンジャー デカレンジャーロボ（USED）',
  ].forEach((title) => assert.equal(classifyListing(title).kind, 'excluded', title));
});

test('searchQueries searches ambiguous robo names together with the series name', () => {
  const queries = searchQueries().map((item) => item.query);
  assert.ok(queries.includes('ハリケンジャー 天空神'));
  assert.ok(!queries.includes('天空神'));
});

test('searchQueries covers every series and every robo name once', () => {
  const queries = searchQueries();
  SERIES.forEach((series) => {
    series.robos.forEach(([jp]) => assert.ok(queries.some((item) => item.query.endsWith(jp)), jp));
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

test('readFees keeps defaults for missing or invalid values, clamps ranges and reads packages', () => {
  const fees = readFees({ rateVndPerJpy: 'abc', buyeeServiceJpy: 500, paymentFeePct: 999, airService: 'express', packages: { robo: { kg: 2, l: 'x' } }, savedAt: 1 });
  assert.equal(fees.rateVndPerJpy, DEFAULT_FEES.rateVndPerJpy);
  assert.equal(fees.buyeeServiceJpy, 500);
  assert.equal(fees.paymentFeePct, 50);
  assert.equal(fees.airService, 'express');
  assert.equal(fees.packages.robo.kg, 2);
  assert.equal(fees.packages.robo.l, DEFAULT_FEES.packages.robo.l);
  assert.equal(fees.isCustom, true);
  assert.equal(readFees(undefined).isCustom, false);
  assert.equal(readFees({ airService: 'rocket' }).airService, 'economy');
});

test('akShipping reproduces AK Express quote: 1.3 kg real, 2.3 kg volume = 319.700 ₫', () => {
  const fees = readFees({});
  // 40 × 23 × 15 / 6000 = 2,3 kg thể tích
  const ship = akShipping({ kg: 1.3, l: 40, w: 23, h: 15 }, fees);
  assert.equal(ship.actualKg, 1.3);
  assert.equal(ship.volumeKg, 2.3);
  assert.equal(Math.round(ship.airVnd), 193700);
  assert.equal(Math.round(ship.bulkyVnd), 75000);
  assert.equal(ship.domesticVnd, 51000);
  assert.equal(Math.round(ship.airVnd + ship.bulkyVnd + ship.domesticVnd), 319700);
});

test('akShipping rounds small parcels up to 1 kg, adds 10k per kg past 5 kg and uses express rates', () => {
  const fees = readFees({});
  const small = akShipping({ kg: 0.2, l: 10, w: 10, h: 5 }, fees);
  assert.equal(small.actualKg, 1);
  assert.equal(small.bulky, false);
  assert.equal(small.airVnd, 149000);
  assert.equal(akShipping({ kg: 7.2, l: 10, w: 10, h: 10 }, fees).domesticVnd, 51000 + 3 * 10000);
  const express = readFees({ airService: 'express' });
  assert.equal(akShipping({ kg: 2, l: 10, w: 10, h: 10 }, express).airRate, 170000);
  assert.equal(akShipping({ kg: 21, l: 10, w: 10, h: 10 }, express).airRate, 165000);
});

test('estimate adds Buyee costs in yen and AK Express costs in dong', () => {
  const fees = readFees({ rateVndPerJpy: 170, buyeeServiceJpy: 300, buyeeToAkJpy: 1000, packages: { robo: { kg: 1.3, l: 40, w: 23, h: 15 } } });
  const cost = estimate({ price: 10000, shippingJpy: 1000, kind: 'robo' }, fees);
  // Buyee: (10000 + 1000 + 300 + 1000) × 170 = 2.091.000; AK: 319.700
  assert.equal(cost.jpyTotal, 12300);
  assert.equal(cost.akVnd, 319700);
  assert.equal(cost.totalVnd, Math.round((2091000 + 319700) / 1000) * 1000);
  assert.ok(cost.lines.some((line) => line.label.startsWith('Phụ trội kích thước')));
});

test('estimate marks guesses, applies payment fee and tax, and takes a bid and parcel override', () => {
  const fees = readFees({ rateVndPerJpy: 100, buyeeServiceJpy: 0, buyeeToAkJpy: 0, fallbackDomesticJpy: 1000, importTaxPct: 10, paymentFeePct: 3 });
  const cost = estimate({ price: 10000, shippingJpy: null, kind: 'part' }, fees);
  const shipping = cost.lines.find((line) => line.label.startsWith('Ship người bán'));
  assert.equal(shipping.estimated, true);
  // Buyee: (10000 + 1000) × 1,03 × 100 = 1.133.000; thuế 10% × 1.000.000 = 100.000; AK kiện linh kiện 1 kg: 149.000 + 51.000
  assert.equal(cost.totalVnd, 1133000 + 100000 + 200000);
  assert.equal(estimate({ price: 10000, kind: 'part' }, fees, 20000).price, 20000);
  const custom = estimate({ price: 10000, kind: 'part' }, fees, undefined, { kg: 3, l: 10, w: 10, h: 10 });
  assert.equal(custom.ship.actualKg, 3);
  assert.ok(custom.lines.every((line) => !line.estimated || line.group !== 'ak'));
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
  const fresh = { ...parseSearch(searchPage([rawSearchItem()]))[0], kind: 'robo', series: 'gaoranger', names: [], detailAt: NOW - HOUR, photosAt: NOW - HOUR, endTime: NOW + 10 * HOUR };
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
  assert.equal(failing.calls.filter((url) => url.includes('auctions.yahoo.co.jp')).length, 3, 'Yahoo stops after 3 failures in a row');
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

// --- Kiện theo thông tin người bán ---

const hintOf = (overrides) => parseItem(itemPage(overrides)).parcelHint;
const plain = (text) => ({ descriptionHtml: `<p>${text}</p>` });

test('parseItem reads the size and weight class Yahoo gives for the parcel', () => {
  const shipping = { methods: [], size: 'TO_100CM', weight: 'TO_5KG' };
  assert.deepEqual(hintOf({ shipping }), { sizeCm: 100, maxKg: 5, kg: null });
});

test('parseItem reads parcel size and weight written in the description', () => {
  assert.deepEqual(hintOf(plain('発送 ヤマト運輸 100サイズ')), { sizeCm: 100, maxKg: null, kg: null });
  assert.deepEqual(hintOf(plain('梱包サイズ：８０')), { sizeCm: 80, maxKg: null, kg: null });
  assert.deepEqual(hintOf(plain('重量 約1.2kg')), { sizeCm: null, maxKg: null, kg: 1.2 });
  assert.deepEqual(hintOf(plain('重さ：850g')), { sizeCm: null, maxKg: null, kg: 0.85 });
});

test('parseItem ignores sizes that are ambiguous or are not parcel classes', () => {
  assert.equal(hintOf(plain('60サイズ 800円、80サイズ 1000円')), null);
  assert.equal(hintOf(plain('靴のサイズ 26 全長約15.8cm')), null);
  assert.equal(hintOf(), null);
});

test('estimate sizes the parcel from the seller hint and reports the worst case', () => {
  const fees = readFees({});
  const item = { price: 10000, shippingJpy: 1000, kind: 'robo', parcelHint: { sizeCm: 100, maxKg: 5, kg: null } };
  const cost = estimate(item, fees);
  assert.deepEqual(cost.parcel, { kg: 1.5, l: 42, w: 32, h: 20 });
  assert.equal(cost.parcelFromSeller, true);
  assert.ok(cost.worstVnd > cost.totalVnd);
  assert.equal(cost.worstVnd, estimate(item, fees, undefined, { kg: 5, l: 33.4, w: 33.3, h: 33.3 }).totalVnd);
});

test('estimate caps the weight guess at the seller limit and keeps the user parcel first', () => {
  const fees = readFees({});
  const item = { price: 10000, kind: 'robo', parcelHint: { sizeCm: 60, maxKg: 1, kg: null } };
  assert.equal(estimate(item, fees).parcel.kg, 1);
  assert.equal(estimate({ ...item, parcelHint: { sizeCm: null, maxKg: null, kg: 2.4 } }, fees).parcel.kg, 2.4);
  const typed = estimate(item, fees, undefined, { kg: 3, l: 10, w: 10, h: 10 });
  assert.equal(typed.parcel.kg, 3);
  assert.equal(typed.parcelFromSeller, false);
  assert.equal(typed.worstVnd, null);
});
