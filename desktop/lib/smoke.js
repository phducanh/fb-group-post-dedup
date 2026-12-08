'use strict';

// Kiểm tra nhanh app chạy được từ đầu đến cuối (DEDUP_SMOKE=1 npm start): bảng điều khiển
// hiện dữ liệu, IPC tới background.js hoạt động, và bộ đọc auction.js được nạp trong một cửa
// sổ quét ẩn và trả lời lệnh từ background. Không truy cập Facebook.
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SETTLE_MS = 1500;
// Một bước quét tìm kiếm cuộn vài lần rồi mới ghi.
const SALE_WAIT_MS = 30000;
const HOLD_MS = 120;
const BLOCK_WAIT_MS = 20000;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run({ storage, host, createDashboard, log, tray, refreshTray, backups, hostApi, handleSessionProblem, handleSessionOk, dispatch, commentPoster, mockFacebook }) {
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
  check('desktopApp bridge exposes the native context menu', (await page('typeof window.desktopApp.showContextMenu')) === 'function');
  check('desktopApp bridge reports the app state', (await page('window.desktopApp.getState().then((s) => typeof s.loggedIn)')) === 'boolean');
  check(
    'chrome.storage round-trips through the main process',
    (await page("new Promise((r) => chrome.storage.local.get('auctions', (s) => r(Object.keys(s.auctions || {}).length)))")) === 1
  );
  const reply = await page("new Promise((r) => chrome.runtime.sendMessage({ type: 'checkAuctionNow' }, r))");
  check('background.js answers a message from the dashboard', reply && reply.ok === true, JSON.stringify(reply));
  // Cú nhấn chuột thật vào mục thanh bên. `interfere` mô phỏng dữ liệu đổi (lượt quét đang ghi storage) giữa lúc nhấn
  // và nhả: cú nhấn vẫn phải chuyển màn hình, không bị mất vì giao diện vẽ lại.
  const pressSidebar = async (selector, { interfere = false } = {}) => {
    const box = await page(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    dashboard.webContents.sendInputEvent({ type: 'mouseMove', ...box });
    dashboard.webContents.sendInputEvent({ type: 'mouseDown', ...box, button: 'left', clickCount: 1 });
    if (interfere) await page('chrome.storage.local.set({ auctionSweepStatus: { running: true, phase: `Đang quét ${Date.now()}` } })');
    await delay(HOLD_MS);
    dashboard.webContents.sendInputEvent({ type: 'mouseUp', ...box, button: 'left', clickCount: 1 });
    await delay(HOLD_MS);
  };
  const current = () => page("document.querySelector('.side-item[aria-current=\"page\"]').dataset.focusId");
  await pressSidebar('[data-focus-id="view-soon"]');
  check('a plain real click on a sidebar item switches the screen', (await current()) === 'view-soon', await current());
  await pressSidebar('[data-focus-id="view-all"]', { interfere: true });
  check('a click still works when data changes between press and release', (await current()) === 'view-all', await current());
  await pressSidebar('[data-focus-id="view-watched"]', { interfere: true });
  check('...also a second time in a row', (await current()) === 'view-watched', await current());
  await page("document.querySelector('[data-focus-id=\"view-ended\"]').click()");
  await delay(HOLD_MS);
  check('keyboard activation (click without a mouse) also switches the screen', (await current()) === 'view-ended', await current());
  await page("document.querySelector('[data-focus-id=\"view-all\"]').dataset.probe = '1'");
  await page('chrome.storage.local.set({ unrelatedSmokeKey: Date.now() })');
  await delay(HOLD_MS);
  check('the sidebar is not rebuilt when nothing visible changed', (await page("document.querySelector('[data-focus-id=\"view-all\"]').dataset.probe")) === '1');
  await page("chrome.storage.local.set({ auctionSweepStatus: { running: false, result: 'done', finishedAt: Date.now() } })");
  // Dòng trong danh sách: chọn được dù dữ liệu đổi giữa lúc nhấn và nhả, và không bị dựng lại khi không có gì đổi.
  await pressSidebar('[data-focus-id="view-all"]');
  await pressSidebar('.row', { interfere: true });
  check('a click on a list row selects it even when data changes meanwhile', (await page("document.querySelector('.row').getAttribute('aria-selected')")) === 'true');
  await page("document.querySelector('.row').dataset.probe = '1'");
  await page('chrome.storage.local.set({ unrelatedSmokeKey: Date.now() })');
  await delay(HOLD_MS);
  check('list rows are not rebuilt when nothing visible changed', (await page("document.querySelector('.row').dataset.probe")) === '1');
  // Thêm hai bài nữa để có nhiều dòng cho các kiểm tra chuyển động.
  const withMore = { ...storage.area('local').get('auctions').auctions };
  [2, 3].forEach((id) => {
    const extra = { ...withMore['316605308060947:1'], key: `316605308060947:${id}`, postId: String(id), product: `Món thử ${id}`, deadlineAt: now + (id + 1) * 60 * 60 * 1000 };
    withMore[extra.key] = extra;
  });
  // Bài có tên người bán, nhóm và sản phẩm rất dài để kiểm tra không có gì tràn khỏi ngăn chi tiết.
  const longName = 'Nguyễn Thị Thanh Hương Trần Văn Bảo Châu Lê Hoàng Minh Quân Phạm Gia Bảo';
  withMore['316605308060947:4'] = {
    ...withMore['316605308060947:1'],
    key: '316605308060947:4',
    postId: '4',
    product: `Máy ảnh mirrorless Sony Alpha A7 IV kèm ống kính 24-70mm f/2.8 GM II đầy đủ phụ kiện ${longName}`,
    authorName: longName,
    groupName: 'Hội mua bán trao đổi máy ảnh ống kính phụ kiện nhiếp ảnh cũ mới toàn quốc chính chủ uy tín',
    deadlineAt: now + 90 * 60 * 1000,
    highestBid: 21000000,
    stepPrice: 200000,
    highestBidder: { name: 'Người Trả Cao', profileUrl: 'https://www.facebook.com/profile.php?id=999', amount: 21000000 },
  };
  storage.area('local').set({ auctions: withMore });
  await delay(HOLD_MS);

  // Chuyển động: lấy mẫu mỗi khung hình trong lúc thao tác và kiểm tra có đi qua giá trị trung gian (không nhảy tức thì).
  const sampleWhile = (action, expression, durationMs = 560) =>
    page(`new Promise((resolve) => {
      const samples = [];
      const start = performance.now();
      ${action};
      (function frame() {
        samples.push(${expression});
        if (performance.now() - start < ${durationMs}) requestAnimationFrame(frame);
        else resolve(samples);
      })();
    })`);
  const detailWidth = "Math.round(document.querySelector('.detail-pane').getBoundingClientRect().width)";
  await page("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await delay(700);
  check('detail pane is collapsed after Esc', (await page(detailWidth)) <= 2, String(await page(detailWidth)));
  const opening = await sampleWhile("document.querySelectorAll('.row')[1].click()", detailWidth);
  check('detail pane slides open through intermediate widths', opening.some((w) => w > 20 && w < 340) && opening[opening.length - 1] === 360, JSON.stringify(opening.slice(0, 12)));
  const fade = await sampleWhile("document.querySelectorAll('.row')[2].click()", "getComputedStyle(document.querySelectorAll('.row')[2]).backgroundColor", 400);
  check('row selection fades in instead of jumping', new Set(fade).size >= 3, [...new Set(fade)].slice(0, 4).join(' | '));
  const sheetOpen = await sampleWhile("[...document.querySelectorAll('.detail-actions .btn')].find((button) => button.textContent.includes('Nhập tay')).click()", "Number(getComputedStyle(document.getElementById('sheet')).opacity)", 420);
  check('sheet fades in through intermediate opacity', sheetOpen.some((o) => o > 0.05 && o < 0.95) && sheetOpen[sheetOpen.length - 1] === 1, JSON.stringify(sheetOpen.slice(0, 10)));
  const sheetClose = await sampleWhile("document.getElementById('sheet').close()", "getComputedStyle(document.getElementById('sheet')).display + ':' + getComputedStyle(document.getElementById('sheet')).opacity", 480);
  check('sheet animates out before it is removed', sheetClose[0].startsWith('block') && sheetClose[sheetClose.length - 1].startsWith('none'), `${sheetClose[0]} -> ${sheetClose[sheetClose.length - 1]}`);
  // Tên dài không được làm nút hay nội dung tràn ra ngoài ngăn chi tiết.
  await page("[...document.querySelectorAll('.row')].find((row) => row.textContent.includes('Máy ảnh mirrorless')).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))");
  await delay(700);
  const overflow = await page(`(() => {
    const scroll = document.querySelector('.detail-scroll');
    const wide = [...document.querySelectorAll('.detail-actions .btn')].filter((button) => button.scrollWidth > button.clientWidth + 1).map((button) => button.textContent.slice(0, 30));
    return { pane: scroll.scrollWidth - scroll.clientWidth, buttons: wide };
  })()`);
  check('long names do not overflow the detail pane or its buttons', overflow.pane <= 1 && overflow.buttons.length === 0, JSON.stringify(overflow));
  // Trả giá nhanh và chặn người trả cao nhất, bấm thật qua giao diện (Facebook giả ở phía sau).
  check('detail shows the highest bidder and the bid step', (await page("document.querySelector('.bidder-name') && document.querySelector('.bidder-name').textContent")) === 'Người Trả Cao' && (await page("document.querySelector('.detail-scroll').textContent.includes('Bước giá')")) === true);
  const chips = await page("[...document.querySelectorAll('.bid-chip')].map((chip) => chip.textContent)");
  check('quick bid suggests the next three steps', chips.length === 3 && /21\.200\.000/.test(chips[0]) && /21\.600\.000/.test(chips[2]), JSON.stringify(chips));
  await page("document.querySelector('.bid-chip').click()");
  await delay(500);
  check('quick bid asks for confirmation with the comment prefilled', (await page("document.querySelector('#sheet input') && document.querySelector('#sheet input').value")) === '21tr2');
  await page("[...document.querySelectorAll('#sheet button')].find((button) => button.textContent === 'Gửi bình luận').click()");
  for (let waited = 0; waited < BLOCK_WAIT_MS && !mockFacebook.comments.includes('21tr2'); waited += HOLD_MS) await delay(HOLD_MS);
  await delay(1500);
  const myBids = storage.area('local').get('auctionMyBids').auctionMyBids || {};
  check('confirming sends the comment to Facebook and records it as my bid', mockFacebook.comments.includes('21tr2') && myBids['316605308060947:4'] && myBids['316605308060947:4'].amount === 21200000, JSON.stringify({ comments: mockFacebook.comments, myBids }));
  const blockedBefore = mockFacebook.blocked;
  await page("[...document.querySelectorAll('.detail-actions ~ *, .card button')].find((button) => button.textContent.includes('Chặn người này')).click()");
  await delay(500);
  check('blocking asks for confirmation first and has not blocked yet', (await page("document.getElementById('sheet').open")) === true && mockFacebook.blocked === blockedBefore);
  await page("[...document.querySelectorAll('#sheet button')].find((button) => button.textContent === 'Chặn').click()");
  for (let waited = 0; waited < BLOCK_WAIT_MS && mockFacebook.blocked === blockedBefore; waited += HOLD_MS) await delay(HOLD_MS);
  await delay(800);
  check('confirming blocks the highest bidder exactly once', mockFacebook.blocked === blockedBefore + 1, String(mockFacebook.blocked));
  const entering = await page("(() => { document.querySelector('[data-focus-id=\"page-settings\"]').click(); return document.getAnimations().length; })()");
  check('switching page starts an entrance animation', entering > 0, String(entering));
  // Chặn qua trang cá nhân: background.js mở tab nền (cửa sổ ẩn của app), profile-block.js tự bấm "…" > Chặn > Xác nhận,
  // rồi báo kết quả về bảng điều khiển. Dùng Facebook giả nên không chặn ai thật.
  await page('window.__blockResults = []; chrome.runtime.onMessage.addListener((message) => { window.__blockResults.push(message); });');
  const blockReply = await dispatch.message({ type: 'startProfileBlock', url: 'https://www.facebook.com/profile.php?id=999', requestId: 'smoke-block' }, { tab: { id: dashboard.webContents.id } });
  for (let waited = 0; waited < BLOCK_WAIT_MS && (await page('window.__blockResults.length')) === 0; waited += HOLD_MS) await delay(HOLD_MS);
  const blockResult = await page('window.__blockResults[0]');
  check('blocking through the profile page runs end to end and reports back', blockReply && blockReply.ok && blockResult && blockResult.ok === true && mockFacebook.blocked === blockedBefore + 2, JSON.stringify({ blockReply, blockResult, blocked: mockFacebook.blocked }));

  // Bình luận nhanh: gõ chữ thật, Enter một lần, rồi xác nhận bình luận đã lên; link/nội dung lạ bị từ chối.
  const posted = await commentPoster.post({ url: 'https://www.facebook.com/groups/316605308060947/posts/55/', text: '250k' });
  check('a quick comment is typed, sent once and confirmed', posted.ok === true && mockFacebook.comments.length === 2 && mockFacebook.comments[1] === '250k', JSON.stringify({ posted, comments: mockFacebook.comments }));
  const foreign = await commentPoster.post({ url: 'https://evil.example.com/x', text: '250k' });
  const empty = await commentPoster.post({ url: 'https://www.facebook.com/groups/1/posts/55/', text: '   ' });
  check('a quick comment refuses non-Facebook links and empty text', foreign.ok === false && foreign.reason === 'invalid' && empty.ok === false && empty.reason === 'invalid' && mockFacebook.comments.length === 2);
  const stuck = await commentPoster.post({ url: 'https://www.facebook.com/groups/316605308060947/posts/stuck/', text: '300k' });
  check('when the comment never appears it is reported as unconfirmed and Enter is not repeated', stuck.ok === false && stuck.reason === 'unconfirmed' && mockFacebook.enters === 1, JSON.stringify({ stuck, enters: mockFacebook.enters }));
  dashboard.destroy();

  // Menu bar: có bài theo dõi sắp hết hạn thì hiện đếm ngược.
  storage.area('local').set({ auctionWatch: { [key]: { addedAt: now, lastPrice: 0 } } });
  refreshTray();
  check('menu bar shows the countdown of the nearest watched auction', /phút|h\d\d/.test(tray.getTitle()), tray.getTitle());

  // Sao lưu tự động: ghi một file, lần gọi thứ hai không ghi thêm.
  check('daily backup writes one file and not a second one', backups.runDaily().wrote === true && backups.runDaily().wrote === false && backups.list().length === 1);

  // Phiên hết hạn: ghi trạng thái, báo một lần (thông báo giả), rồi tự xoá khi phiên ổn lại.
  const shown = [];
  hostApi.showNotification = (notification) => shown.push(notification.title);
  await handleSessionProblem('login');
  await handleSessionProblem('login');
  const flagged = storage.area('local').get('desktopSession').desktopSession;
  check('an expired Facebook session is recorded and announced only once', flagged && flagged.status === 'login' && shown.length === 1, JSON.stringify({ flagged, shown }));
  handleSessionOk();
  check('a healthy session clears the warning', storage.area('local').get('desktopSession').desktopSession === undefined);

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

  const group = host.createWindow({ url: 'https://www.facebook.com/groups/316605308060947/search/?q=pass' });
  await delay(SETTLE_MS);
  await host.sendToTab(group.id, { type: 'auctionSweepRun', mode: 'search' });
  const readSales = () => Object.values(storage.area('local').get('saleListings').saleListings || {});
  for (let waited = 0; waited < SALE_WAIT_MS && readSales().length === 0; waited += SETTLE_MS) await delay(SETTLE_MS);
  const sales = readSales();
  check('a sweep keeps the fixed-price sale post and its price', sales.length === 1 && sales[0].key === '316605308060947:555001' && sales[0].price === 450000, JSON.stringify(sales));
  host.removeWindow(group.id);

  results.forEach((item) => log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.ok ? '' : ` — ${item.detail}`}`));
  return results.every((item) => item.ok) ? 0 : 1;
}

module.exports = { run };
