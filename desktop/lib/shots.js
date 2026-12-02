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

function demoData(now) {
  const make = (id, overrides) => {
    const key = `316605308060947:${id}`;
    return [key, { key, groupKey: '316605308060947', groupName: 'Hội máy ảnh cũ', postId: String(id), url: `https://www.facebook.com/groups/316605308060947/posts/${id}/`, authorName: 'Nguyễn Văn An', firstSeenAt: now - 2 * HOUR, updatedAt: now, deepScannedAt: now - 4 * MIN, ...overrides }];
  };
  const records = Object.fromEntries([
    make(101, { product: 'Sony A7 III body', condition: '99%, full box', deadlineAt: now + 12 * MIN, highestBid: 21000000, bidCount: 6, startPrice: 15000000, buyNowPrice: 26000000, postedAt: now - 6 * HOUR, text: 'Bid Sony A7 III body\nTình trạng: 99%, full box\nGiá khởi điểm 15tr, bước 200k\nKết thúc 21h30 tối nay' }),
    make(102, { product: 'Tai nghe Sony WH-1000XM4', deadlineAt: now + 45 * MIN, highestBid: 3100000, bidCount: 8, authorName: 'Trần Bình' }),
    make(103, { product: 'Canon EOS R5', deadlineAt: now + 2 * HOUR + 10 * MIN, startPrice: 5000000, authorName: 'Trần Bình' }),
    make(104, { product: 'Loa JBL Charge 5', deadlineAt: now + 5 * HOUR, highestBid: 1200000, bidCount: 3, authorName: 'Lê Cường' }),
    make(105, { product: 'Leica M6 film body', deadlineAt: now + 2 * DAY + 3 * HOUR, highestBid: 30000000, bidCount: 4, groupKey: '426208205081', groupName: 'Đồ sưu tầm', authorName: 'Phạm Dũng' }),
    make(106, { product: 'Sách cũ (3 suất)', deadlineAt: now + 9 * HOUR, lots: { 1: { title: 'Đắc nhân tâm', highestBid: 40000, bidCount: 2 }, 2: { title: 'Nhà giả kim', highestBid: 55000, bidCount: 3 }, 3: { title: 'Tuổi trẻ đáng giá bao nhiêu' } }, groupKey: '426208205081', groupName: 'Đồ sưu tầm' }),
    make(107, { product: 'Đồng hồ Casio G-Shock GA-2100', deadlineAt: null, startPrice: 800000, truncated: true, groupKey: '426208205081', groupName: 'Đồ sưu tầm' }),
    make(108, { product: 'Giày Nike Air Force 1', deadlineAt: now - 3 * HOUR, highestBid: 800000, bidCount: 5, deepScannedAt: now - 2 * HOUR }),
    make(109, { product: 'Kính Ray-Ban Wayfarer', deadlineAt: now - 20 * HOUR, highestBid: 1500000, boughtOut: true, buyNowPrice: 1500000, deepScannedAt: now - 19 * HOUR }),
  ]);
  const hist = (id, product, price, ago) => [`h${id}`, { key: `h${id}`, product, price, endedAt: now - ago, groupName: 'Hội máy ảnh cũ', url: `https://www.facebook.com/groups/1/posts/${id}/` }];
  const history = Object.fromEntries([
    hist(1, 'Sony A7 III body máy ảnh', 20000000, 10 * DAY), hist(2, 'Sony A7 III', 22500000, 3 * DAY), hist(3, 'Fuji X100V', 25000000, 1 * DAY),
    hist(4, 'Tai nghe Sony WH-1000XM4', 2800000, 6 * DAY), hist(5, 'Canon EOS R6', 32000000, 12 * DAY), hist(6, 'Loa Marshall Emberton', 2100000, 2 * DAY),
  ]);
  return {
    local: {
      auctions: records,
      auctionWatch: { '316605308060947:101': { addedAt: now, lastPrice: 20000000 }, '316605308060947:102': { addedAt: now, lastPrice: 3100000 } },
      auctionHistory: history,
      auctionHiddenAuthors: ['Spam Shop'],
      auctionSweepStatus: { running: false, result: 'done', finishedAt: now - 5 * MIN },
    },
    sync: { auctionKeywords: ['leica', 'sony a7'], auctionGroups: ['316605308060947', '426208205081'] },
  };
}

async function run({ storage, createDashboard, nativeTheme, dir, log }) {
  fs.mkdirSync(dir, { recursive: true });
  const data = demoData(Date.now());
  storage.area('local').set(data.local);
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
  await shot('2-list-detail');
  await click('.detail-actions .btn:nth-child(3)');
  await shot('2b-edit-sheet');
  await page("document.getElementById('sheet').close()");
  await click('[popovertarget=filterPopover]');
  await shot('2c-filter-popover');
  await page("document.getElementById('filterPopover').hidePopover()");
  await click('[popovertarget=morePopover]');
  await shot('2d-more-menu');
  await page("document.getElementById('morePopover').hidePopover()");
  await click('[data-focus-id="view-all"]');
  await page("document.querySelector('.search-input').value = 'sony'; document.querySelector('.search-input').dispatchEvent(new Event('input'))");
  await shot('3-search');
  await click('[data-focus-id="page-history"]');
  await shot('4-history');
  await click('[data-focus-id="page-settings"]');
  await shot('5-settings');
  nativeTheme.themeSource = 'dark';
  await click('[data-focus-id="view-running"]');
  await click('.row');
  await shot('6-dark-detail');
  await click('[data-focus-id="page-settings"]');
  await shot('7-dark-settings');

  // Chưa có dữ liệu: màn hình chào mừng.
  storage.area('local').remove(['auctions', 'auctionWatch', 'auctionHistory']);
  await click('[data-focus-id="view-running"]');
  await shot('8-dark-empty');
  win.destroy();
  return 0;
}

module.exports = { run };
