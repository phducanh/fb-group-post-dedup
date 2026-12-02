'use strict';

// Smoke test đầu-cuối trên emulator/máy thật đã bật USB debugging: cài APK debug, chạy với Facebook giả, quét một
// nhóm, kiểm tra bài vào kho dữ liệu và trang quét không đọc được khoá nhạy cảm. Không chạm Facebook thật.
//   node android/scripts/smoke.js
const path = require('node:path');
const { adb, forwardDevtools, pages, evaluate } = require('./cdp.js');

const PACKAGE = 'vn.daugia.tracker';
const APK = path.join(__dirname, '..', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const SWEEP_TIMEOUT_MS = 150000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];

function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${detail}`}`);
}

async function waitFor(fn, timeoutMs, stepMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (_error) {
      // trang chưa sẵn sàng: thử lại
    }
    if (Date.now() > deadline) return null;
    await sleep(stepMs);
  }
}

async function main() {
  adb('install', '-r', APK);
  adb('shell', 'pm', 'clear', PACKAGE);
  adb('shell', 'pm', 'grant', PACKAGE, 'android.permission.POST_NOTIFICATIONS');
  adb('shell', 'am', 'start', '-n', `${PACKAGE}/.MainActivity`, '--ez', 'mockFacebook', 'true');
  await sleep(3000);
  forwardDevtools(PACKAGE);

  const engine = await waitFor(() => evaluate('engine.html', "typeof AuctionMonitor === 'object' && typeof AuctionSweep === 'object'"), 30000);
  check('engine chạy background.js', engine === true);

  const fromUi = await waitFor(() => evaluate('ui/index.html', "chrome.runtime.sendMessage({ type: 'checkAuctionNow' })"), 20000);
  check('giao diện gọi được background.js qua cầu nối', fromUi && fromUi.ok === true, JSON.stringify(fromUi));

  // Chỉ theo dõi nhóm có trong trang giả (mọi nhóm đều nhận cùng một trang giả).
  await evaluate('ui/index.html', "chrome.storage.sync.set({ auctionGroups: ['316605308060947'] })");
  const started = await evaluate('ui/index.html', "chrome.runtime.sendMessage({ type: 'startAuctionSweep', force: true })");
  check('bắt đầu quét', started && started.ok === true && started.running === true, JSON.stringify(started));

  // Khi trang quét đang ở facebook.com: nó (và JS của Facebook) chỉ được dùng cầu nối hẹp.
  const scanner = await waitFor(async () => (await pages()).find((page) => page.url.includes('facebook.com')), 30000, 500);
  check('có trang quét ở địa chỉ facebook.com', Boolean(scanner), JSON.stringify((await pages()).map((page) => page.url)));
  if (scanner) {
    // Trang có thể còn đang nạp: chờ cầu nối được tiêm xong rồi mới dò.
    const bridgeReady = await waitFor(() => evaluate('facebook.com', "typeof nativeBridge !== 'undefined'"), 15000, 300);
    check('cầu nối hẹp có mặt trên trang quét', bridgeReady === true);
    // Không đụng vào onmessage của trang (ipc của nó đang dùng); id đủ lớn để không trùng id của trang.
    const probe = (channel, args) => `new Promise((resolve) => { const id = 9000001; const listener = (event) => { const data = JSON.parse(event.data); if (data.id !== id) return; nativeBridge.removeEventListener('message', listener); resolve(data); }; nativeBridge.addEventListener('message', listener); nativeBridge.postMessage(JSON.stringify({ id, channel: ${JSON.stringify(channel)}, args: ${JSON.stringify(args)} })); })`;
    const denied = await evaluate('facebook.com', probe('chrome:storage', ['sync', 'get', 'geminiApiKey']));
    check('trang quét không đọc được khoá Gemini', denied && denied.ok === false, JSON.stringify(denied));
    const everything = await evaluate('facebook.com', probe('chrome:storage', ['local', 'get', null]));
    check('trang quét không đọc được toàn bộ dữ liệu', everything && everything.ok === false, JSON.stringify(everything));
    const notUi = await evaluate('facebook.com', probe('app:get-state', []));
    check('trang quét không gọi được lệnh của giao diện', notUi && notUi.ok === false, JSON.stringify(notUi));
  }

  const finished = await waitFor(async () => {
    const status = await evaluate('ui/index.html', "chrome.storage.local.get('auctionSweepStatus').then((s) => s.auctionSweepStatus || null)");
    return status && !status.running && status.finishedAt ? status : null;
  }, SWEEP_TIMEOUT_MS, 2000);
  check('lượt quét kết thúc', Boolean(finished), 'hết giờ chờ');

  const records = await evaluate('ui/index.html', "chrome.storage.local.get('auctions').then((s) => Object.values(s.auctions || {}).map((r) => ({ product: r.product, postId: r.postId, deadlineAt: r.deadlineAt, startPrice: r.startPrice, stepPrice: r.stepPrice })))");
  check('đọc được 2 bài đấu giá (bỏ bài bán thường)', records && records.length === 2, JSON.stringify(records));
  check('đọc được hạn kết thúc và giá khởi điểm', records && records.every((r) => r.deadlineAt && r.startPrice), JSON.stringify(records));

  const failed = results.filter((ok) => !ok).length;
  console.log(failed === 0 ? `SMOKE OK (${results.length} kiểm tra)` : `SMOKE FAILED (${failed}/${results.length})`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('SMOKE FAILED', error.message);
  process.exit(1);
});
