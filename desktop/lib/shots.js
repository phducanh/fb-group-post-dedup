'use strict';

// Chụp ảnh giao diện với dữ liệu mẫu (DEDUP_SHOTS_DIR=<thư mục> npm run shots) để xem và so sánh
// bằng mắt khi chỉnh giao diện. Không truy cập Facebook.
const fs = require('node:fs');
const path = require('node:path');

const SETTLE_MS = 900;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Ảnh giả (SVG nhúng) cho bài demo: ảnh thật của Facebook không tải được khi chụp màn hình.
function demoPhoto(hue, label) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="hsl(${hue},45%,55%)"/><text x="400" y="320" font-size="64" text-anchor="middle" fill="white" font-family="sans-serif">${label}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function demoData(now) {
  const make = (id, overrides) => {
    const key = `316605308060947:${id}`;
    return [key, { key, imageUrl: demoPhoto((id * 47) % 360, `Ảnh ${id}`), groupKey: '316605308060947', groupName: 'Hội máy ảnh cũ', postId: String(id), url: `https://www.facebook.com/groups/316605308060947/posts/${id}/`, authorName: 'Nguyễn Văn An', firstSeenAt: now - 2 * HOUR, updatedAt: now, deepScannedAt: now - 4 * MIN, ...overrides }];
  };
  const records = Object.fromEntries([
    make(101, { imageUrls: [demoPhoto(210, 'Ảnh 1'), demoPhoto(150, 'Ảnh 2'), demoPhoto(20, 'Ảnh 3')], moreImageCount: 4, product: 'Sony A7 III body', condition: '99%, full box', deadlineAt: now + 12 * MIN, highestBid: 21000000, bidCount: 6, startPrice: 15000000, buyNowPrice: 26000000, stepPrice: 200000, highestBidder: { name: 'Lê Hoàng Nam', profileUrl: 'https://www.facebook.com/profile.php?id=111', amount: 21000000 }, postedAt: now - 6 * HOUR, text: 'Bid Sony A7 III body\nTình trạng: 99%, full box\nGiá khởi điểm 15tr, bước 200k\nKết thúc 21h30 tối nay' }),
    make(102, { product: 'Tai nghe Sony WH-1000XM4', deadlineAt: now + 45 * MIN, highestBid: 3100000, bidCount: 8, authorName: 'Trần Bình' }),
    make(103, { product: 'Canon EOS R5', deadlineAt: now + 2 * HOUR + 10 * MIN, startPrice: 5000000, authorName: 'Trần Bình' }),
    make(104, { product: 'Loa JBL Charge 5', deadlineAt: now + 5 * HOUR, highestBid: 1200000, bidCount: 3, authorName: 'Lê Cường' }),
    make(105, { product: 'Leica M6 film body', deadlineAt: now + 2 * DAY + 3 * HOUR, highestBid: 30000000, bidCount: 4, groupKey: '426208205081', groupName: 'Đồ sưu tầm', authorName: 'Phạm Dũng' }),
    make(106, { product: 'Sách cũ (3 suất)', deadlineAt: now + 9 * HOUR, lots: { 1: { title: 'Đắc nhân tâm', highestBid: 40000, bidCount: 2 }, 2: { title: 'Nhà giả kim', highestBid: 55000, bidCount: 3 }, 3: { title: 'Tuổi trẻ đáng giá bao nhiêu' } }, groupKey: '426208205081', groupName: 'Đồ sưu tầm' }),
    make(107, { product: 'Đồng hồ Casio G-Shock GA-2100', deadlineAt: null, startPrice: 800000, truncated: true, groupKey: '426208205081', groupName: 'Đồ sưu tầm' }),
    make(108, { product: 'Giày Nike Air Force 1', deadlineAt: now - 3 * HOUR, highestBid: 800000, bidCount: 5, deepScannedAt: now - 2 * HOUR }),
    make(110, { product: 'Máy ảnh mirrorless Sony Alpha A7 IV kèm ống kính 24-70mm f/2.8 GM II đầy đủ phụ kiện', authorName: 'Nguyễn Thị Thanh Hương Trần Văn Bảo Châu Lê Hoàng Minh Quân', groupName: 'Hội mua bán trao đổi máy ảnh ống kính phụ kiện nhiếp ảnh cũ mới toàn quốc chính chủ uy tín', deadlineAt: now + 80 * MIN, highestBid: 42000000, bidCount: 3, condition: 'Còn bảo hành chính hãng 11 tháng, đầy đủ hộp, sạc, dây đeo' }),
    make(109, { product: 'Kính Ray-Ban Wayfarer', deadlineAt: now - 20 * HOUR, highestBid: 1500000, boughtOut: true, buyNowPrice: 1500000, deepScannedAt: now - 19 * HOUR }),
  ]);
  const hist = (id, product, price, ago) => [`h${id}`, { key: `h${id}`, product, price, endedAt: now - ago, groupName: 'Hội máy ảnh cũ', url: `https://www.facebook.com/groups/1/posts/${id}/` }];
  const history = Object.fromEntries([
    hist(1, 'Sony A7 III body máy ảnh', 20000000, 10 * DAY), hist(2, 'Sony A7 III', 22500000, 3 * DAY), hist(3, 'Fuji X100V', 25000000, 1 * DAY),
    hist(4, 'Tai nghe Sony WH-1000XM4', 2800000, 6 * DAY), hist(5, 'Canon EOS R6', 32000000, 12 * DAY), hist(6, 'Loa Marshall Emberton', 2100000, 2 * DAY),
  ]);
  const note = (id, ago, kind, title, message, postId) => ({ id: `n${id}`, at: now - ago, kind, title, message, ...(postId ? { key: `316605308060947:${postId}`, url: `https://www.facebook.com/groups/316605308060947/posts/${postId}/` } : {}) });
  const notifications = [
    note(1, 2 * MIN, 'outbid', 'Bạn bị vượt giá', 'Sony A7 III body · hiện 21.000.000 ₫ (bạn trả 20.000.000 ₫)', 101),
    note(2, 18 * MIN, 'reminder', 'Còn 30 phút nữa kết thúc', 'Sony A7 III body', 101),
    note(3, 50 * MIN, 'price', 'Có người trả giá cao hơn', 'Tai nghe Sony WH-1000XM4 · 3.100.000 ₫', 102),
    note(4, 3 * HOUR, 'deal', 'Kèo rẻ: jbl', 'Loa JBL Charge 5 · giá hiện 1.200.000 ₫ (trần 1.500.000 ₫)', 104),
    note(5, 26 * HOUR, 'keyword', 'Bài mới khớp "leica"', 'Leica M6 film body', 105),
    note(6, 3 * DAY, 'health', 'Bộ đọc bài đấu giá có thể đã hỏng', 'Lượt quét gần nhất thấy 24 bài trên trang nhưng không nhận được bài đấu giá nào (thường 9). Facebook có thể đã đổi giao diện.'),
  ];
  return {
    local: {
      auctions: records,
      auctionNotifications: notifications,
      auctionWatch: { '316605308060947:101': { addedAt: now, lastPrice: 20000000 }, '316605308060947:102': { addedAt: now, lastPrice: 3100000 } },
      auctionMyBids: {
        '316605308060947:101': { amount: 20000000, limit: 24000000, startedAt: now - 3 * HOUR, lastAlertPrice: 21000000 },
        '316605308060947:102': { amount: 3100000, startedAt: now - 2 * HOUR, lastAlertPrice: 3100000 },
      },
      auctionPriceLog: {
        '316605308060947:101': [[now - 5 * HOUR, 15000000], [now - 4 * HOUR, 16500000], [now - 3 * HOUR - 20 * MIN, 18000000], [now - 2 * HOUR, 19000000], [now - 40 * MIN, 20000000], [now - 9 * MIN, 21000000]],
        '316605308060947:102': [[now - 3 * HOUR, 2500000], [now - 90 * MIN, 2800000], [now - 20 * MIN, 3100000]],
      },
      auctionHistory: history,
      ...demoSales(now),
      auctionHiddenAuthors: ['Spam Shop'],
      auctionSweepStatus: { running: false, result: 'done', finishedAt: now - 5 * MIN },
    },
    sync: {
      auctionKeywords: ['leica', 'sony a7'],
      auctionDeals: [
        { keyword: 'sony a7', maxPrice: 25000000, aliases: ['a7iii'] },
        { keyword: 'jbl', maxPrice: 1500000, aliases: [] },
      ], auctionGroups: ['316605308060947', '426208205081'],
    },
  };
}

// Bài đăng bán mẫu cho trang Kèo giá hời (không ảnh để không tải mạng).
function demoSales(now) {
  const make = (id, title, price, analysis) => {
    const key = `316605308060947:${id}`;
    const listing = { key, groupName: 'Hội máy ảnh cũ', url: `https://www.facebook.com/groups/316605308060947/posts/${id}/`, authorName: `Người bán ${id}`, title, text: `Pass ${title}\nHàng dùng giữ gìn, đủ phụ kiện. Giá ${price / 1000}k, có fix nhẹ.`, textKey: key, bodyKey: key, price, imageUrls: [], firstSeenAt: now - 20 * MIN, updatedAt: now };
    return { listing, analysis: analysis && { isSale: true, product: title, price, listedPrice: price, analyzedAt: now - MIN, ...analysis } };
  };
  const rows = [
    make(201, 'Sony A7 III body', 16500000, { condition: 'like-new', conditionNote: 'Shutter 8k, còn hộp', verdict: 'good', confidence: 'history', reference: 21250000, type: 'Sony A7 III', stats: { count: 4, median: 21250000, low: 20500000, high: 22000000 }, reason: 'Rẻ hơn rõ so với các phiên cùng loại, tình trạng tốt.' }),
    make(202, 'Loa Marshall Emberton', 2100000, { condition: 'used', verdict: 'fair', confidence: 'ai', reference: 2200000, reason: 'Ngang mặt bằng đồ đã dùng.' }),
    make(203, 'Fuji X100V', 31000000, { condition: 'new', verdict: 'high', confidence: 'ai', reference: 26000000, reason: 'Cao hơn mặt bằng.' }),
    make(204, 'Ống kính Sigma 56mm f1.4 ngàm E', 6200000, null),
    make(205, 'Thanh lý phụ kiện máy ảnh', 900000, {
      product: 'Chân máy Benro', price: 900000, multiple: true, condition: 'used', verdict: 'good', confidence: 'history', reference: 1500000, type: 'Chân máy Benro', stats: { count: 3, median: 1500000, low: 1300000, high: 1700000 }, reason: 'Chân máy đang rẻ, đèn flash ngang giá.',
      items: [
        { product: 'Chân máy Benro', price: 900000, condition: 'used', verdict: 'good', confidence: 'history', reference: 1500000 },
        { product: 'Đèn flash Godox V860', price: 2500000, condition: 'like-new', verdict: 'fair', confidence: 'ai', reference: 2600000 },
        { product: 'Túi máy ảnh', price: 200000, condition: 'unknown', verdict: 'unknown', confidence: 'ai', reference: null },
      ],
    }),
  ];
  return {
    saleListings: Object.fromEntries(rows.map(({ listing }) => [listing.key, listing])),
    saleAnalyses: Object.fromEntries(rows.filter((row) => row.analysis).map(({ listing, analysis }) => [listing.key, analysis])),
  };
}

// Món mẫu cho trang Yahoo Auction (không ảnh để không tải mạng).
function demoYahoo(now) {
  const { classifyTitle } = require('../yahoo/yahoo-assess.js');
  const seller = (overrides) => ({ name: 'fhd****', isStore: false, goodRate: '99.4%', total: 1830, bad: 6, prefecture: '東京都', prefCode: '13', ...overrides });
  const make = (id, title, overrides) => [id, { id, url: `https://auctions.yahoo.co.jp/jp/auction/${id}`, title, image: '', firstSeenAt: now - HOUR, seenAt: now, ...classifyTitle(title), ...overrides }];
  return Object.fromEntries([
    make('h1244812435', '美品 バンダイ 百獣戦隊ガオレンジャー DX 百獣合体 ガオキング ガオマッスル セット', { price: 61000, bids: 14, endTime: now + 25 * MIN, condition: 'USED40', shippingJpy: 1200, detailAt: now - 5 * MIN, bidderRestricted: true, returnable: false, shipScheduleName: '支払い手続きから1～2日で発送', description: '状態 小傷、ガオゴリラ関節硬いですが全体的にきれいだと思います。箱に痛み、破れ、テープ修正がございます。', seller: seller({ goodRate: '97.8%', total: 4109, bad: 94, prefecture: '茨城県', prefCode: '8', isSpeedShipping: true, listUrl: 'https://auctions.yahoo.co.jp/seller/abc' }) }),
    make('x1252229465', '轟轟戦隊ボウケンジャー DX ダイボウケン 箱付き 説明書付 動作確認済', { price: 8800, bids: 3, endTime: now + 5 * HOUR, condition: 'USED20', shippingJpy: null, seller: seller({ isStore: true }) }),
    make('j458421564', '戦隊ガオレンジャー DXガオキング 分売 ガオバイソン 右半身 同梱可', { price: 555, bids: 0, endTime: now + 2 * DAY, condition: 'USED40', shippingJpy: 260, detailAt: now - HOUR, seller: seller({ goodRate: '100%', total: 12 }) }),
    make('q1251941903', 'ジャンク 現状品 爆竜戦隊アバレンジャー DX アバレンオー 欠品あり', { price: 2580, bids: 1, endTime: now + 9 * HOUR, condition: 'USED80', shippingJpy: 1000, seller: seller({ goodRate: '96.1%', total: 230 }) }),
    // Chợ khác (giá cố định, tiền của từng nước).
    make('mercari:m27165747023', '百獣戦隊ガオレンジャー DX超合金 百獣合体ガオキング 箱付き', { source: 'mercari', currency: 'JPY', price: 21000, isFixedPrice: true, endTime: null, shippingJpy: 0, shippingGuess: true, url: 'https://jp.mercari.com/item/m27165747023', buyeeUrl: 'https://buyee.jp/mercari/item/m27165747023', seller: {} }),
    make('offmall:6703509', 'DX超合金 百獣合体ガオキング 百獣戦隊ガオレンジャー BANDAI', { source: 'offmall', currency: 'JPY', price: 33000, isFixedPrice: true, endTime: null, condition: 'USED40', conditionName: 'Hạng C (Hard Off)', url: 'https://netmall.hardoff.co.jp/product/6703509/', seller: { name: 'Hard Off', isStore: true } }),
    make('daangn:z2bd3uzp9rw4', '일판 가오킹 판매합니다 (백수전대 가오렌쟈)', { source: 'daangn', currency: 'KRW', price: 550000, isFixedPrice: true, endTime: null, conditionName: '중고', description: '메루카리에서 구매한 제품입니다. 상태는 B급, 박스상태 나쁨.', url: 'https://www.daangn.com/kr/buy-sell/z2bd3uzp9rw4/', seller: {} }),
    make('ruten:22649313111508', '萬代 爆龍戰隊 DX 爆連王 日版 盒說完整', { source: 'ruten', currency: 'TWD', price: 1800, localShipping: 60, isFixedPrice: true, endTime: null, url: 'https://www.ruten.com.tw/item/show?22649313111508', seller: { name: '24935189' } }),
    make('carousell:1477047956', 'Bandai 忍風戰隊DX系列轟雷旋風神', { source: 'carousell', currency: 'HKD', price: 1000, isFixedPrice: true, endTime: null, condition: 'USED10', url: 'https://www.carousell.com.hk/p/1477047956/', seller: { name: 'glaxochau' } }),
  ]);
}

// Giá đã bán mẫu để trang Yahoo chấm được kèo.
/** Một kèo đang theo dõi đã có lịch sử giá và AI phân tích (món đầu của demoYahoo). */
function demoWatch(now) {
  const item = demoYahoo(now).h1244812435;
  const ai = { at: now - 10 * MIN, photos: 6, verdict: 'cân nhắc', conditionScore: 3, summary: 'Đủ thân chính, hộp rách góc, khớp Gaorilla cứng.', observed: ['Xước nhẹ ở ngực', 'Sticker vai bong mép'], missing: ['Chưa thấy kiếm'], risks: ['Người bán không nhận trả hàng'], advice: 'Đáng mua nếu giá dưới mức app đề nghị.', questions: ['Có đủ kiếm không?'] };
  return { [item.id]: { item, addedAt: now - HOUR, history: [{ at: now - HOUR, price: 52000, bids: 9 }, { at: now - 5 * MIN, price: item.price, bids: item.bids }], ai } };
}

function demoYahooMarket(now) {
  const { classifyTitle } = require('../yahoo/yahoo-assess.js');
  const { sampleOf } = require('../yahoo/yahoo-market.js');
  const sold = [
    ['DX 百獣合体 ガオキング ガオマッスル セット 百獣戦隊ガオレンジャー', [78000, 82000, 86000, 91000]],
    ['ボウケンジャー DX ダイボウケン 箱付き', [14500, 16000, 17200, 19800]],
    ['ジャンク アバレンジャー DX アバレンオー 欠品', [2200, 2900, 3400]],
    ['爆竜戦隊アバレンジャー DX アバレンオー', [9000, 11000, 12500]],
    ['百獣戦隊ガオレンジャー DX超合金 百獣合体 ガオキング', [34000, 37000, 39000, 42000]],
    ['忍風戦隊ハリケンジャー DX 轟雷旋風神', [15000, 17000, 19000]],
  ];
  const samples = sold.flatMap(([title, prices], group) =>
    prices.map((price, index) => sampleOf({ id: `s${group}${index}0000000`, title, price, bids: 8, endTime: now - (index * 9 + 2) * DAY, condition: 'USED40' }, classifyTitle(title)))
  );
  return { samples: Object.fromEntries(samples.filter(Boolean).map((sample) => [sample.id, sample])), fetchedAt: {} };
}

async function run({ storage, createDashboard, nativeTheme, dir, log }) {
  fs.mkdirSync(dir, { recursive: true });
  const data = demoData(Date.now());
  storage.area('local').set({ ...data.local, yahooAuctions: demoYahoo(Date.now()), yahooMarket: demoYahooMarket(Date.now()), robotWatch: demoWatch(Date.now()), yahooScanStatus: { running: false, outcome: 'done', finishedAt: Date.now() - 3 * MIN, count: 4 } });
  storage.area('sync').set(data.sync);

  nativeTheme.themeSource = 'light';
  const win = createDashboard({ show: false, plain: true });
  await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  const page = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    await delay(SETTLE_MS);
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), image.toPNG());
    log(`đã chụp ${name}`);
  };
  const click = (selector) => page(`document.querySelector(${JSON.stringify(selector)}).click()`);

  await delay(SETTLE_MS);
  await shot('1-list-empty-selection');
  await click('.row');
  // Một khung hình ngay giữa lúc chuyển (ngăn chi tiết đang trượt ra, dòng đang mờ sang màu chọn).
  await delay(130);
  const mid = await win.webContents.capturePage();
  fs.writeFileSync(path.join(dir, '2a-mid-transition.png'), mid.toPNG());
  log('đã chụp 2a-mid-transition');
  await shot('2-list-detail');
  await page("document.querySelector('.detail-scroll').scrollTop = 330");
  await shot('2g-detail-scrolled');
  await page("[...document.querySelectorAll('.detail-actions .btn')].find((button) => button.textContent.includes('Nhập tay')).click()");
  await shot('2b-edit-sheet');
  // Bấm chuột thật ra nền mờ ngoài hộp thoại: hộp thoại phải tự đóng.
  const clickAt = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await delay(SETTLE_MS);
  };
  await clickAt(12, 300);
  log(`hộp thoại sau khi bấm ra ngoài: ${(await page("document.getElementById('sheet').open")) ? 'VẪN MỞ' : 'đã đóng'}`);
  await page("document.querySelector('.detail-scroll').scrollTop = 0");
  await click('.detail-thumb:nth-child(2)');
  await shot('2h-photo-viewer');
  await clickAt(30, 60);
  log(`xem ảnh sau khi bấm ra ngoài: ${(await page("document.getElementById('photoViewer').open")) ? 'VẪN MỞ' : 'đã đóng'}`);
  await click('[popovertarget=filterPopover]');
  await shot('2c-filter-popover');
  await page("document.getElementById('filterPopover').hidePopover()");
  await click('[popovertarget=morePopover]');
  await shot('2d-more-menu');
  await page("document.getElementById('morePopover').hidePopover()");
  await click('[popovertarget=groupScanPopover]');
  await page("document.querySelector('#groupScanPopover .group-scan-list input').click()");
  await shot('2d2-group-scan-menu');
  await page("document.getElementById('groupScanPopover').hidePopover()");
  await page("[...document.querySelectorAll('.row')].find((row) => row.textContent.includes('Máy ảnh mirrorless')).click()");
  await shot('2f-long-names');
  await click('[data-focus-id="view-mine"]');
  await shot('2e-mine');
  await click('[data-focus-id="view-all"]');
  await page("document.querySelector('.search-input').value = 'sony'; document.querySelector('.search-input').dispatchEvent(new Event('input'))");
  await shot('3-search');
  await click('[data-focus-id="page-history"]');
  await shot('4-history');
  await click('[data-focus-id="page-sales"]');
  await shot('4s-sales');
  await click('.rows .row');
  await shot('4t-sales-detail');
  await click('[data-focus-id="page-notifications"]');
  await shot('4b-notifications');
  await page("[...document.querySelectorAll('.notification-row')].find((row) => row.textContent.includes('Bạn bị vượt giá')).click()");
  await shot('4c-notification-opens-post');
  await click('[data-focus-id="page-settings"]');
  await shot('5-settings');
  await page("document.querySelector('.page-scroll').scrollTop = 520");
  await shot('5b-settings-notifications');
  await page("[...document.querySelectorAll('.btn')].find((button) => button.textContent === 'Chọn để xoá…').click()");
  await delay(SETTLE_MS);
  await page("document.querySelector('.cleanup-option:not(.is-empty) input').click()");
  await shot('5c-settings-cleanup-sheet');
  await page("document.getElementById('sheet').close()");
  await click('[data-focus-id="page-yahoo"]');
  await shot('10a-yahoo-list');
  await click('.rows .row');
  await shot('10b-yahoo-detail');
  await page("document.querySelectorAll('.detail-scroll .yh-breakdown').forEach((node) => { node.open = true; })");
  await page("document.querySelector('.detail-scroll').scrollTop = 200");
  await shot('10b2-yahoo-detail-costs');
  await page("document.querySelector('.yh-market').scrollIntoView({ block: 'start' })");
  await page("[...document.querySelectorAll('.yh-market .btn')].find((button) => button.textContent.includes('Thử giá này')).click()");
  await shot('10b3-yahoo-market');
  await click('[data-focus-id="page-yahoo"]');
  await page("[...document.querySelectorAll('.segment')].find((button) => button.textContent === 'Kèo ngon').click()");
  await shot('10b4-yahoo-sorted-deals');
  await click('[data-key="daangn:z2bd3uzp9rw4"]');
  await page("document.querySelectorAll('.detail-scroll .yh-breakdown').forEach((node) => { node.open = true; })");
  await shot('10b5-shop-korea-detail');
  await page("[...document.querySelectorAll('.yh-sources .filter-chip')].find((button) => button.textContent.startsWith('Carousell')).click()");
  await shot('10b6-shop-source-filter');
  await page("[...document.querySelectorAll('.yh-sources .filter-chip')].find((button) => button.textContent.startsWith('Mọi chợ')).click()");
  await page("[...document.querySelectorAll('.segment')].find((button) => button.textContent === 'Hết hạn').click()");
  await click('.rows .row');
  await page("[...document.querySelectorAll('.toolbar .btn')].find((button) => button.textContent.includes('Phí về VN')).click()");
  await shot('10c-yahoo-fees');
  await page("document.querySelector('.sheet-body').scrollTop = 600");
  await shot('10c2-yahoo-fees-scrolled');
  await page("document.getElementById('sheet').close()");
  nativeTheme.themeSource = 'dark';
  await click('[data-focus-id="view-running"]');
  await click('.row');
  await shot('6-dark-detail');
  await click('[data-focus-id="page-settings"]');
  await shot('7-dark-settings');
  await click('[data-focus-id="page-notifications"]');
  await shot('7b-dark-notifications');
  await click('[data-focus-id="page-yahoo"]');
  await click('.rows .row');
  await shot('10d-dark-yahoo');

  // Đang quét: bấm ô trạng thái ở thanh bên để xem chi tiết lượt quét.
  const now = Date.now();
  storage.area('local').set({
    auctionSweepStatus: {
      running: true,
      phase: 'Đang cuộn nhóm tìm bài mới 1/2',
      startedAt: now - 4 * MIN - 12000,
      updatedAt: now,
      progress: {
        index: 3,
        total: 6,
        current: { mode: 'group', kind: 'group', group: '316605308060947', postId: null, url: 'https://www.facebook.com/groups/316605308060947/' },
        byKind: [
          { kind: 'known', label: 'Làm mới bài cũ', done: 3, total: 3 },
          { kind: 'group', label: 'Cuộn nhóm tìm bài mới', done: 0, total: 2 },
          { kind: 'search', label: 'Bổ sung link thiếu', done: 0, total: 1 },
        ],
      },
      log: [
        { mode: 'post', group: '316605308060947', postId: '101' },
        { mode: 'post', group: '316605308060947', postId: '102', reason: 'bài đã bị xoá hoặc không xem được' },
        { mode: 'post', group: '316605308060947', postId: '103' },
      ],
    },
  });
  await click('.side-status');
  await shot('7c-dark-sweep-detail');
  await page("document.getElementById('sheet').close()");
  nativeTheme.themeSource = 'light';
  await click('.side-status');
  await shot('7d-sweep-detail');
  await page("document.getElementById('sheet').close()");
  nativeTheme.themeSource = 'dark';

  // Phiên Facebook hết hạn: cảnh báo ở thanh bên và trang cài đặt.
  storage.area('local').set({ desktopSession: { status: 'login', at: Date.now() } });
  await click('[data-focus-id="page-settings"]');
  await shot('9-session-warning');
  storage.area('local').remove('desktopSession');

  // Các giao diện thay thế: đổi ngay trong Cài đặt rồi chụp các màn hình chính.
  nativeTheme.themeSource = 'light';
  for (const theme of ['command', 'poster', 'cockpit', 'pixel', 'showcase', 'dxbox', 'cards']) {
    await click('[data-focus-id="page-settings"]');
    await page(`(() => { const select = document.querySelector('select[aria-label="Kiểu giao diện"]'); select.value = '${theme}'; select.dispatchEvent(new Event('change')); })()`);
    await shot(`11-${theme}-settings`);
    await click('[data-focus-id="view-running"]');
    await shot(`11-${theme}-list`);
    await click('.row');
    await shot(`11-${theme}-detail`);
    await click('[data-focus-id="page-yahoo"]');
    await shot(`11-${theme}-yahoo`);
    // Đổi trang phải thấy hiệu ứng đang chạy (0 là mất chuyển động).
    const moving = await page(`(() => { document.querySelector('[data-focus-id="page-sales"]').click(); return document.getAnimations().filter((animation) => animation.playState === 'running').length; })()`);
    log(`${theme}: ${moving} hiệu ứng khi mở Kèo giá hời`);
    await shot(`11-${theme}-sales`);
  }
  await click('[data-focus-id="page-settings"]');
  await page("(() => { const select = document.querySelector('select[aria-label=\"Kiểu giao diện\"]'); select.value = ''; select.dispatchEvent(new Event('change')); })()");
  log(`về mặc định: ${(await page("!document.documentElement.dataset.theme")) ? 'đã gỡ data-theme' : 'CÒN data-theme'}`);

  // Chưa có dữ liệu: màn hình chào mừng.
  storage.area('local').remove(['auctions', 'auctionWatch', 'auctionHistory']);
  await click('[data-focus-id="view-running"]');
  await shot('8-dark-empty');
  win.destroy();
  return 0;
}

module.exports = { run };
