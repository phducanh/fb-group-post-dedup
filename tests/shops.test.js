'use strict';

// Chợ ngoài Yahoo: bộ đọc từng trang (HTML / JSON giả theo cấu trúc trang thật), tên robo tiếng Hàn / Trung,
// phí theo tiền từng nước, và pha quét chợ khác trong bộ quét (nguồn giả, storage giả).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../desktop/lib/shop-parse.js');
const { isAllowed } = require('../desktop/lib/shop-browser.js');
const { classifyTitle, notesOf } = require('../desktop/yahoo/yahoo-assess.js');
const { regionQueries } = require('../desktop/yahoo/yahoo-catalog.js');
const { readFees, estimate, priceInJpy } = require('../desktop/yahoo/yahoo-fees.js');
const { createYahooScanner, ITEMS_KEY, MARKET_KEY } = require('../desktop/lib/yahoo-scanner.js');

const NOW = Date.parse('2026-12-03T12:00:00+09:00');

function mercariCell(id, title, currency, value, path = 'item') {
  return `<li data-testid="item-cell"><div><a href="/${path}/${id}" data-testid="thumbnail-link"><picture><img alt="${title}のサムネイル" src="https://static.mercdn.net/thumb/item/webp/${id}_1.jpg"></picture><span data-testid="item-tile-price" id="x"><span class="a"><span class="b">${currency}</span><span class="c">${value}</span></span></span><p data-testid="thumbnail-item-name" class="n">${title}</p></a></div></li>`;
}

test('Mercari tiles in local currency are converted with the rate read from an item page', () => {
  const cells = P.parseMercariSearch(mercariCell('m111', '百獣戦隊ガオレンジャー DXガオキング', 'VND', '3,626,711') + mercariCell('xyz9', 'ショップ ガオキング', '¥', '5,000', 'shops/product'));
  assert.equal(cells.length, 2);
  assert.deepEqual([cells[0].priceCurrency, cells[0].priceValue], ['VND', 3626711]);
  assert.equal(cells[1].isShop, true);
  const jpy = P.parseMercariItemPrice('<div data-testid="price" class="p"><span>¥</span><span>10,000</span></div>');
  assert.equal(jpy, 10000);
  const items = P.mercariItems(cells, 172.7);
  assert.equal(items[0].id, 'mercari:m111');
  assert.equal(items[0].price, 21000);
  assert.equal(items[0].buyeeUrl, 'https://buyee.jp/mercari/item/m111');
  assert.equal(items[1].price, 5000, 'yen tiles kept as is');
  assert.equal(items[1].url, 'https://jp.mercari.com/shops/product/xyz9');
  assert.equal(P.mercariItems(cells, null).length, 1, 'no rate: local-currency tiles dropped');
});

test('Surugaya keeps in-stock items and reads used / new prices', () => {
  const card = (id, title, price) => `<div class="item"><a href="https://www.suruga-ya.jp/product/detail/${id}"><h3 class="product-name">${title}</h3></a><div class="item_price padT12">${price}</div></div>`;
  const html = card('601', 'DX超合金 百獣合体 ガオキング', '<p class="price_teika"> 中古：<span class="text-red"><strong>￥93,000 </strong></span></p>') +
    card('602', 'DX アバレンオー', '<p>新品：<strong>￥12,000</strong></p>') +
    card('603', 'DX ダイボウケン', '<p>品切れ</p>');
  const items = P.parseSurugaya(html);
  assert.deepEqual(items.map((item) => [item.id, item.price, item.conditionName]), [['surugaya:601', 93000, '中古'], ['surugaya:602', 12000, '新品']]);
  assert.equal(items[1].condition, 'NEW');
});

test('Off-Mall reads Hard Off rank and marks sold-out cards', () => {
  const card = (cls, id, rank, price) => `<div class="itemcolmn_item ${cls}"><a href="https://netmall.hardoff.co.jp/product/${id}/"><img src="https://p1.imageflux.jp/x.jpg"/><div class="item-brand-name">BANDAI</div><div class="item-name">DX超合金 百獣合体ガオキング</div><div class="item-code">百獣戦隊ガオレンジャー</div><span class="item-price-icon"><img src="/assets/images/common/rank/icon-rank-s-${rank}.svg" alt="${rank}"/></span><span class="font-en item-price-en">${price}<span class="item-price-jp">円</span></span></a></div>`;
  const items = P.parseOffMall(card('', '6703509', 'c', '33,000') + card('itemcolmn_item--soldout', '6130258', 'b', '28,000'));
  assert.deepEqual(items.map((item) => [item.id, item.price, item.condition, item.soldOut]), [['offmall:6703509', 33000, 'USED40', false], ['offmall:6130258', 28000, 'USED20', true]]);
});

test('Daangn reads the JSON-LD item list in KRW', () => {
  const list = { '@type': 'ItemList', itemListElement: [{ item: { name: 'dx 가오킹 미품', description: '초미품입니다', image: 'https://img.kr/x.webp', url: 'https://www.daangn.com/kr/buy-sell/dx-가오킹-jfmnfk29y9b7/', offers: { price: '723000', priceCurrency: 'KRW', itemCondition: 'https://schema.org/UsedCondition' } } }] };
  const items = P.parseDaangn(`<script type="application/ld+json">${JSON.stringify(list)}</script>`);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].id, items[0].price, items[0].currency, items[0].conditionName], ['daangn:jfmnfk29y9b7', 723000, 'KRW', '중고']);
});

test('Carousell reads listing cards from the state script before initialState', () => {
  const card = { listingCard: { id: '1477', status: 'L', seller: { username: 'abc' }, photoUrls: ['https://media.karousell.com/p.jpg'], belowFold: [{ component: 'header_1', stringContent: 'Bandai SMP 百獸戰隊 牙吠王' }, { component: 'header_2', stringContent: 'HK$1,250' }, { component: 'paragraph', stringContent: '一套兩盒' }, { component: 'paragraph', stringContent: '全新' }] } };
  const html = `<script type="application/json">${JSON.stringify({ search: { results: [card, card] } })}</script><script>window.initialState = JSON.parse(document.currentScript.previousSibling.textContent);</script>`;
  const items = P.parseCarousell(html);
  assert.equal(items.length, 1, 'duplicates removed');
  assert.deepEqual([items[0].id, items[0].price, items[0].currency, items[0].condition, items[0].description], ['carousell:1477', 1250, 'HKD', 'NEW', '一套兩盒']);
});

test('Ruten reads ids from search and items from the details call', () => {
  assert.deepEqual(P.parseRutenSearch(JSON.stringify({ Rows: [{ Id: '226' }, { Id: 'bad' }] })), ['226']);
  const details = [
    { ProdId: '226', ProdName: '萬代 百獸戰隊DX 牙吠王', Currency: 'TWD', PriceRange: [5250, 5250], Image: '/c1/x.jpg', ShippingCost: 60, StockStatus: 1, SellerId: '9' },
    { ProdId: '227', ProdName: '已售出', Currency: 'TWD', PriceRange: [999999, 999999], StockStatus: 1 },
  ];
  const items = P.parseRutenDetails(JSON.stringify(details));
  assert.deepEqual(items.map((item) => [item.id, item.price, item.localShipping, item.image]), [['ruten:226', 5250, 60, 'https://a.rimg.com.tw/c1/x.jpg']]);
});

test('Ruten images use the host that serves their folder (gcs for /g…/, a.rimg otherwise)', () => {
  const row = (Image) => ({ ProdId: '1', ProdName: 'x', Currency: 'TWD', PriceRange: [100, 100], StockStatus: 1, Image });
  const images = P.parseRutenDetails(JSON.stringify([row('/c1/a/1_m.jpg'), row('/g4/b/2_m.jpg'), row('/g1/c/3_m.jpg'), row(''), row(null)])).map((item) => item.image);
  assert.deepEqual(images, ['https://a.rimg.com.tw/c1/a/1_m.jpg', 'https://gcs.rimg.com.tw/g4/b/2_m.jpg', 'https://gcs.rimg.com.tw/g1/c/3_m.jpg', '', '']);
});

test('Korean and Chinese titles map to the same robo names as Japanese', () => {
  const cases = [
    ['dx 가오킹 미품 (파워레인저 정글포스 백수전대 가오렌쟈)', 'gaoranger', 'robo', 'ガオキング'],
    ['[인풍전대 허리켄쟈]DX초합금 선풍신을 판매합니다.', 'hurricaneger', 'robo', '旋風神'],
    ['반다이 DX 폭룡합체 아바렌오', 'abaranger', 'robo', 'アバレンオー'],
    ['[반다이] DX 다이보우켄 판매합니다.', 'boukenger', 'robo', 'ダイボウケン'],
    ['萬代 百獸戰隊DX 牙吠王', 'gaoranger', 'robo', 'ガオキング'],
    ['Bandai 忍風戰隊DX系列轟雷旋風神', 'hurricaneger', 'robo', '轟雷旋風神'],
    ['Action Toys 百獸戰隊 GAOKING', 'gaoranger', 'mini', 'ガオキング'],
  ];
  cases.forEach(([title, series, kind, jp]) => {
    const info = classifyTitle(title);
    assert.equal(info.series, series, title);
    assert.equal(info.kind, kind, title);
    assert.ok(info.names.some((name) => name.jp === jp), title);
  });
  ['特搜戰隊刑事連者 cos鞋 cosplay鞋', '【百獸王戰神金剛】MC肌熊 模型公仔', 'RS-151[SR]：ガオキング', '百獣戦隊ガオレンジャー 6 かんせい!ガオキングストライカー!!のまき'].forEach((title) => assert.equal(classifyTitle(title).kind, 'excluded', title));
  assert.equal(classifyTitle('【DXガオキング武器】フィンブレード').kind, 'part');
  assert.ok(notesOf('祖國版DX 牙吠王').some((note) => note.level === 'bad'));
  assert.ok(notesOf('일판 가오킹 미개봉').some((note) => note.label === 'Bản Nhật'));
});

test('regional queries use local series and robo names', () => {
  assert.ok(regionQueries('kr').some(({ query }) => query === '가오킹'));
  assert.ok(regionQueries('zh').some(({ query }) => query === '百獸戰隊 DX'));
  assert.ok(regionQueries('jp').some(({ query }) => query === 'ガオレンジャー'));
});

test('foreign listings are costed in their own currency and compared in yen', () => {
  const fees = readFees({});
  const cost = estimate({ currency: 'TWD', price: 5250, kind: 'robo', localShipping: 60 }, fees);
  assert.equal(cost.currency, 'TWD');
  assert.deepEqual(cost.lines.map((line) => line.group), ['local', 'local', 'local', 'intl']);
  // (5250 + 60) × 820 + 5% phí mua hộ + 2,4 kg × 200k.
  assert.equal(cost.totalVnd, Math.round(((5310 * 820 * 1.05) + 2.4 * 200000) / 1000) * 1000);
  assert.equal(priceInJpy({ currency: 'KRW', price: 723000 }, fees), Math.round((723000 * 18.5) / 175));
  assert.equal(priceInJpy({ currency: 'JPY', price: 30000 }, fees), 30000);
  const shop = estimate({ source: 'offmall', currency: 'JPY', price: 33000, kind: 'robo', shippingJpy: null }, fees);
  assert.match(shop.lines[1].label, /kho mua hộ/);
});

test('shop browser only opens the allowed shops over https', () => {
  assert.ok(isAllowed('https://jp.mercari.com/search?keyword=x'));
  assert.ok(isAllowed('https://www.suruga-ya.jp/search?search_word=x'));
  assert.equal(isAllowed('http://jp.mercari.com/'), false);
  assert.equal(isAllowed('https://evil.example.com/mercari.com'), false);
});

function memoryStorage(initial = {}) {
  let data = { ...initial };
  return {
    area: () => ({ get: (key) => (key in data ? { [key]: data[key] } : {}), set: (values) => { data = { ...data, ...values }; } }),
    read: (key) => data[key],
  };
}

test('scanner merges shop listings, records sold ones as market samples and ends vanished listings', async () => {
  const listing = { id: 'offmall:1', source: 'offmall', title: 'DX超合金 百獣合体ガオキング 百獣戦隊ガオレンジャー', price: 33000, currency: 'JPY', isFixedPrice: true };
  const sold = { ...listing, id: 'offmall:2', price: 28000, soldOut: true };
  const vanished = { ...listing, id: 'offmall:3', seenAt: NOW - 1000, kind: 'robo', series: 'gaoranger', names: [] };
  const storage = memoryStorage({ [ITEMS_KEY]: { [vanished.id]: vanished } });
  const makeSources = () => [{ id: 'offmall', label: 'Off-Mall', run: async () => ({ items: [listing], sold: [sold], failed: 0 }) }];
  const fetchImpl = async () => ({ ok: true, text: async () => '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"initialState":{"search":{"items":{"listing":{"items":[]}}}}}}}</script>' });
  const scanner = createYahooScanner({ storage, fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW, makeSources });
  await scanner.start().done;
  const items = storage.read(ITEMS_KEY);
  assert.equal(items['offmall:1'].kind, 'robo');
  assert.equal(items['offmall:1'].firstSeenAt, NOW);
  assert.equal(items['offmall:3'].ended, true);
  assert.equal(storage.read(MARKET_KEY).samples['offmall:2'].price, 28000);
});

test('scanner drops stored listings and market samples that are no longer wanted (cards, non-DX minis)', async () => {
  const mini = { id: 'y3', title: 'HGハリケンジャー３ 轟雷旋風神', price: 300, kind: 'mini', series: 'hurricaneger', names: [], seenAt: NOW };
  const card = { id: 'y1', title: '遊戯王 天空神騎士ロードパーシアス スーパーレア', price: 30, kind: 'robo', series: 'hurricaneger', names: [], seenAt: NOW };
  const robo = { id: 'y2', title: '忍風戦隊ハリケンジャー 飛翔変形 DX天空神', price: 9000, kind: 'robo', series: 'hurricaneger', names: [], seenAt: NOW };
  const market = { fetchedAt: {}, samples: { y1: { ...card, endTime: NOW - 1000 }, y2: { ...robo, endTime: NOW - 1000 } } };
  const storage = memoryStorage({ [ITEMS_KEY]: { y1: card, y2: robo, y3: mini }, [MARKET_KEY]: market });
  const fetchImpl = async () => ({ ok: true, text: async () => '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"initialState":{"search":{"items":{"listing":{"items":[]}}}}}}}</script>' });
  const scanner = createYahooScanner({ storage, fetchImpl, userAgent: 'test', sleep: async () => {}, now: () => NOW, makeSources: () => [] });
  await scanner.start().done;
  assert.deepEqual(Object.keys(storage.read(ITEMS_KEY)), ['y2']);
  assert.deepEqual(Object.keys(storage.read(MARKET_KEY).samples), ['y2']);
});

test('a page that needs verification stops that source instead of waiting on every query', async () => {
  const { createShopSources } = require('../desktop/lib/shop-sources.js');
  let reads = 0;
  const browser = { read: async () => { reads += 1; throw Object.assign(new Error('verify'), { code: 'VERIFY' }); } };
  const sources = createShopSources({ fetchText: async () => '', browser, step: async () => true });
  assert.equal(sources.some((source) => source.id === 'surugaya'), false, 'Surugaya is switched off for now');
  const result = await sources.find((source) => source.id === 'mercari').run();
  assert.equal(reads, 1, 'stops the whole source after the first page asks for verification');
  assert.equal(result.items.length, 0);
});

test('Mercari item page price is read from the converted-currency note when shown in local currency', () => {
  const html = '<div data-testid="price"><span>VND</span><span>18,824,400</span></div><div data-testid="converted-currency-section" class="x"><span>(</span><span>¥</span><span>109,000</span><span> 為替レート更新日時 12月3日 02:10 UTC</span><span>)</span></div>';
  assert.equal(P.parseMercariItemPrice(html), 109000);
});

test('item, Buyee and seller links of every market can be opened; other sites cannot', () => {
  const { isOpenableUrl } = require('../desktop/lib/external-links.js');
  [
    'https://auctions.yahoo.co.jp/jp/auction/h1244812435',
    'https://auctions.yahoo.co.jp/seller/abc',
    'https://www.facebook.com/groups/1/posts/2/',
    'https://jp.mercari.com/item/m27165747023',
    'https://jp.mercari.com/shops/product/abc123',
    'https://buyee.jp/mercari/item/m27165747023',
    'https://netmall.hardoff.co.jp/product/5501234/',
    'https://www.daangn.com/kr/buy-sell/%EA%B0%80%EC%98%A4%ED%82%B9-apk8ra5hfy8j/',
    'https://www.ruten.com.tw/item/show?22436171532871',
    'https://www.carousell.com.hk/p/1234567/',
  ].forEach((url) => assert.equal(isOpenableUrl(url), true, url));
  [
    'http://jp.mercari.com/item/m1',
    'https://jp.mercari.com.evil.example/item/m1',
    'https://evil.example/?https://jp.mercari.com/item/m1',
    'javascript:alert(1)',
    'file:///etc/passwd',
    '',
  ].forEach((url) => assert.equal(isOpenableUrl(url), false, url));
});

test('every stored listing link from the parsers is openable', () => {
  const { isOpenableUrl } = require('../desktop/lib/external-links.js');
  const cells = [{ rawId: 'm1', title: 'x', priceValue: 1000, priceCurrency: 'JPY', isShop: false }, { rawId: 's1', title: 'x', priceValue: 1000, priceCurrency: 'JPY', isShop: true }];
  P.mercariItems(cells, 1).forEach((item) => {
    assert.ok(isOpenableUrl(item.url), item.url);
    if (item.buyeeUrl) assert.ok(isOpenableUrl(item.buyeeUrl), item.buyeeUrl);
  });
});

test('index.html CSP allows the image hosts of every shop source', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../desktop/ui/index.html'), 'utf8');
  const imgSrc = (html.match(/img-src([^;"]*)/) || [])[1] || '';
  const allowed = imgSrc.trim().split(/\s+/);
  const matches = (host) => allowed.some((rule) => rule === `https://${host}` || (rule.startsWith('https://*.') && host.endsWith(rule.slice('https://*'.length))));
  const shopImageHosts = ['static.mercdn.net', 'assets.mercari-shops-static.com', 'p1-d9ebd2ee.imageflux.jp', 'img.kr.gcp-karroter.net', 'gcs.rimg.com.tw', 'media.karousell.com'];
  shopImageHosts.forEach((host) => assert.ok(matches(host), `img-src thiếu ${host}`));
});
