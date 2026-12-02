'use strict';

// Kiểm tra nhanh app chạy được từ đầu đến cuối (DEDUP_SMOKE=1 npm start): bảng điều khiển
// hiện dữ liệu, IPC tới background.js hoạt động, và bộ đọc auction.js được nạp trong một cửa
// sổ quét ẩn và trả lời lệnh từ background. Không truy cập Facebook.
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SETTLE_MS = 1500;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run({ storage, host, createDashboard, log }) {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail });

  const now = Date.now();
  const key = '316605308060947:1';
  storage.area('local').set({
    auctions: {
      [key]: {
        key,
        groupKey: '316605308060947',
        groupName: 'Nhóm thử',
        postId: '1',
        url: 'https://www.facebook.com/groups/316605308060947/posts/1/',
        product: 'Sony A7 (smoke)',
        deadlineAt: now + 60 * 60 * 1000,
        firstSeenAt: now,
        updatedAt: now,
      },
    },
  });

  const dashboard = createDashboard({ show: false, plain: true });
  await new Promise((resolve) => dashboard.webContents.once('did-finish-load', resolve));
  await delay(SETTLE_MS);
  const page = (code) => dashboard.webContents.executeJavaScript(code);
  check('dashboard renders the stored auction as a row', (await page("document.querySelectorAll('.rows .row').length")) === 1);
  check('dashboard shows the sidebar views', (await page("document.querySelectorAll('.side-item').length")) >= 6);
  check('desktopApp bridge reports the app state', (await page('window.desktopApp.getState().then((s) => typeof s.loggedIn)')) === 'boolean');
  check(
    'chrome.storage round-trips through the main process',
    (await page("new Promise((r) => chrome.storage.local.get('auctions', (s) => r(Object.keys(s.auctions || {}).length)))")) === 1
  );
  const reply = await page("new Promise((r) => chrome.runtime.sendMessage({ type: 'checkAuctionNow' }, r))");
  check('background.js answers a message from the dashboard', reply && reply.ok === true, JSON.stringify(reply));
  dashboard.destroy();

  const win = host.createWindow({ url: pathToFileURL(path.join(__dirname, '..', 'smoke', 'page.html')).href });
  await delay(SETTLE_MS);
  const contents = require('electron').webContents.fromId(win.id);
  check('hidden sweep window reports itself as visible', (await contents.executeJavaScript('document.visibilityState')) === 'visible');
  try {
    const diagnose = await host.sendToTab(win.id, { type: 'diagnoseAuctions' });
    check('auction.js is loaded in the sweep window and answers background', diagnose && typeof diagnose === 'object', JSON.stringify(diagnose).slice(0, 120));
  } catch (error) {
    check('auction.js is loaded in the sweep window and answers background', false, error.message);
  }
  host.removeWindow(win.id);

  results.forEach((item) => log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.ok ? '' : ` — ${item.detail}`}`));
  return results.every((item) => item.ok) ? 0 : 1;
}

module.exports = { run };
