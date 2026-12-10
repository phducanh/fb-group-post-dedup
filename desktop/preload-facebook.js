'use strict';

// Chạy trong cửa sổ quét Facebook: dựng `chrome`, rồi nạp bộ đọc của extension (auction.js)
// y như content script. Preload chạy trong "isolated world" nên mã của Facebook không thấy
// được `chrome`, dữ liệu hay hàm nào ở đây.
const path = require('node:path');
const { ipcRenderer } = require('electron');
const { createRendererChrome } = require('./lib/renderer-chrome.js');

const FACEBOOK_HOST = /(^|\.)facebook\.com$/;

function argument(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((item) => item.startsWith(prefix));
  return found ? found.slice(prefix.length) : '';
}

const extRoot = argument('ext-root');
const allowLocal = process.argv.includes('--allow-local');

// mode: 'sweep' = bộ đọc bài đấu giá; 'block' = tự chặn qua trang cá nhân (profile-block.js); 'comment' = không nạp gì.
const mode = argument('mode') || 'sweep';

function loadContentScripts() {
  globalThis.DedupCore = require(path.join(extRoot, 'core.js'));
  if (mode === 'block') {
    require(path.join(extRoot, 'profile-block.js'));
    return;
  }
  globalThis.AuctionCore = require(path.join(extRoot, 'auction-records.js'));
  globalThis.AuctionWait = require(path.join(extRoot, 'auction-wait.js'));
  globalThis.AuctionSale = require(path.join(extRoot, 'auction-sale.js'));
  if (process.argv.includes('--anonymous')) {
    globalThis.AuctionAnonymousPage = true;
    globalThis.AuctionAnon = require(path.join(extRoot, 'auction-anon.js'));
  }
  globalThis.AuctionGuard = require(path.join(extRoot, 'auction-guard.js'));
  require(path.join(extRoot, 'auction.js'));
}

// Chỉ nạp trên Facebook (hoặc trang thử cục bộ khi chạy smoke test).
const isTarget = FACEBOOK_HOST.test(location.hostname) || (allowLocal && location.protocol === 'file:');
if (extRoot && isTarget && mode !== 'comment') {
  globalThis.chrome = createRendererChrome(ipcRenderer);
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', loadContentScripts, { once: true });
  else loadContentScripts();
}
