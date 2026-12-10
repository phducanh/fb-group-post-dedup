'use strict';

// Phần phụ thuộc hệ điều hành của app: cửa sổ quét Facebook (ẩn, không bị Chrome ngừng vẽ),
// thông báo macOS, mở link. Gắn vào chrome-shim.js qua giao diện `host`.
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const FACEBOOK_PARTITION = 'persist:facebook';
// Không có "persist:": phiên trống, chỉ nằm trong bộ nhớ, không dùng chung cookie với tài khoản.
const ANONYMOUS_PARTITION = 'facebook-anonymous';
const { FACEBOOK_URL, isOpenableUrl } = require('./external-links.js');
const { classifyFacebookUrl } = require('./facebook-session.js');
const { createGroupAccess } = require('./group-access.js');
const REPLY_TIMEOUT_MS = 5000;
const NO_RECEIVER = '__noReceiver';
// Chuyển trang giữa chừng làm lần tải trước báo lỗi này: không phải lỗi thật.
const ERR_ABORTED_CODE = -3;

function createHost({ electron, extRoot, getPrefs, getDispatch, showDashboard, checkSession, onSessionProblem, onSessionOk, log, allowLocalPages = false, openExternal, detectGroupAccess = true, isQuitting = () => false }) {
  const { BrowserWindow, Notification, shell, session, ipcMain } = electron;
  // Smoke test truyền hàm giả để không mở link thật trong trình duyệt của người dùng.
  const openOutside = openExternal || ((url) => shell.openExternal(url));
  const windows = new Map();
  const notifications = new Map();
  const pendingReplies = new Map();

  // Facebook phục vụ trang khác (hoặc chặn) khi UA có chữ "Electron"; dùng UA của Chrome cùng bản.
  const userAgent = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

  const groupAccess = createGroupAccess({ electron, userAgent, log });

  function facebookSession() {
    const partition = session.fromPartition(FACEBOOK_PARTITION);
    partition.setUserAgent(userAgent);
    // Trang Facebook không cần camera, micro, vị trí... nên từ chối mọi yêu cầu quyền.
    partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    return partition;
  }

  // Xoá cookie cũ mỗi lần mở cửa sổ mới để Facebook không nhận ra và chặn phiên ẩn danh của lần trước.
  function freshAnonymousSession() {
    const partition = session.fromPartition(ANONYMOUS_PARTITION);
    partition.setUserAgent(userAgent, 'vi-VN,vi');
    partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    return partition.clearStorageData().catch((error) => log(`Không xoá được phiên ẩn danh: ${error.message}`));
  }

  ipcMain.on('chrome:reply', (_event, requestId, response) => {
    const pending = pendingReplies.get(requestId);
    if (!pending) return;
    pendingReplies.delete(requestId);
    clearTimeout(pending.timer);
    if (response && response[NO_RECEIVER]) pending.reject(new Error('Trang chưa sẵn sàng nhận lệnh'));
    else pending.resolve(response);
  });

  // Cửa sổ Facebook của app. mode: 'sweep' (nạp bộ đọc auction.js), 'block' (nạp profile-block.js để chặn qua
  // trang cá nhân), 'comment' (không nạp gì, main điều khiển bằng sự kiện phím/chữ thật).
  function buildWindow({ mode, width = 520, height = 820, anonymous = false }) {
    const prefs = getPrefs();
    const win = new BrowserWindow({
      show: prefs.showSweepWindow,
      width,
      height,
      paintWhenInitiallyHidden: true,
      webPreferences: {
        partition: anonymous ? ANONYMOUS_PARTITION : FACEBOOK_PARTITION,
        preload: path.join(__dirname, '..', 'preload-facebook.js'),
        contextIsolation: true,
        sandbox: false,
        nodeIntegration: false,
        // Cửa sổ ẩn vẫn phải tải bài và chạy timer như cửa sổ đang hiện.
        backgroundThrottling: false,
        additionalArguments: [`--ext-root=${extRoot}`, `--mode=${mode}`, ...(anonymous ? ['--anonymous'] : []), ...(allowLocalPages ? ['--allow-local'] : [])],
      },
    });
    const id = win.webContents.id;
    windows.set(id, win);
    win.webContents.setUserAgent(userAgent);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('closed', () => {
      windows.delete(id);
      // Thoát app đóng mọi cửa sổ: đó không phải người dùng dừng quét, để lượt dở còn quét tiếp được.
      if (!isQuitting()) getDispatch().windowRemoved(id);
    });
    return win;
  }

  // Phiên hết hạn / bị checkpoint thì không bắt đầu bước: báo ngay thay vì quét ra 0 bài.
  // Cửa sổ ẩn danh không có phiên để hết hạn: bị đưa về trang đăng nhập thì chỉ báo cho lượt quét đọc lại
  // bằng tài khoản, không đụng tới cảnh báo phiên.
  function watchLoad(win, { anonymous = false } = {}) {
    const contents = win.webContents;
    contents.on('did-finish-load', async () => {
      try {
        if (anonymous) {
          const loginWall = Boolean(classifyFacebookUrl(contents.getURL()));
          return getDispatch().tabUpdated(contents.id, { status: 'complete', loginWall });
        }
        const problem = await checkSession(contents.getURL());
        if (problem) return onSessionProblem(problem);
        onSessionOk();
        return getDispatch().tabUpdated(contents.id, { status: 'complete' });
      } catch (error) {
        return log(`Không kiểm tra được phiên Facebook: ${error.message}`);
      }
    });
    // Trang không tải được (thường do mất mạng): báo ngay để lượt quét chờ mạng thay vì đợi hết giờ chờ bước.
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === ERR_ABORTED_CODE) return undefined;
      log(`Không tải được ${url}: ${description}`);
      return getDispatch().tabUpdated(contents.id, { status: 'complete', loadFailed: true });
    });
  }

  function createWindow(options) {
    const anonymous = Boolean(options.incognito);
    const win = buildWindow({ mode: 'sweep', width: options.width, height: options.height, anonymous });
    watchLoad(win, { anonymous });
    if (anonymous) freshAnonymousSession().then(() => !win.isDestroyed() && load(win, options.url));
    else load(win, options.url);
    return { id: win.webContents.id, tabs: [{ id: win.webContents.id }] };
  }

  // Tab nền để chặn qua trang cá nhân (background.js gọi chrome.tabs.create với #dedup-block).
  function createBlockWindow(url) {
    const win = buildWindow({ mode: 'block' });
    watchLoad(win);
    load(win, url);
    return { id: win.webContents.id };
  }

  // Cửa sổ cho bộ gửi bình luận: không có logic nạp trang nào, bên gọi tự điều khiển.
  function openCommentPage(url) {
    const win = buildWindow({ mode: 'comment' });
    load(win, url);
    return win;
  }

  function showTab(tabId) {
    const win = windows.get(tabId);
    if (win && !win.isDestroyed()) win.show();
  }

  function load(win, url) {
    win.loadURL(url).catch((error) => {
      // Chuyển trang giữa chừng làm lần tải trước báo ERR_ABORTED: không phải lỗi thật.
      if (error.code !== 'ERR_ABORTED') log(`Không tải được ${url}: ${error.message}`);
    });
  }

  function removeWindow(id) {
    const win = windows.get(id);
    if (win && !win.isDestroyed()) win.destroy();
  }

  function navigateTab(tabId, url) {
    const win = windows.get(tabId);
    if (!win || win.isDestroyed()) throw new Error(`Không còn cửa sổ ${tabId}`);
    load(win, url);
  }

  // Đích có thể là cửa sổ Facebook của app hoặc bảng điều khiển (nhận kết quả chặn), nên tìm theo id webContents.
  function sendToTab(tabId, message) {
    const target = electron.webContents.fromId(tabId);
    if (!target || target.isDestroyed()) return Promise.reject(new Error(`Không còn cửa sổ ${tabId}`));
    return new Promise((resolve, reject) => {
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        pendingReplies.delete(requestId);
        reject(new Error('Hết giờ chờ phản hồi từ trang'));
      }, REPLY_TIMEOUT_MS);
      pendingReplies.set(requestId, { resolve, reject, timer });
      target.send('chrome:message', requestId, message);
    });
  }

  function notify(id, options) {
    const notification = new Notification({ title: options.title || '', body: options.message || '' });
    notifications.set(id, notification);
    notification.on('click', () => getDispatch().notificationClicked(id));
    notification.on('close', () => notifications.delete(id));
    notification.show();
  }

  function clearNotification(id) {
    const notification = notifications.get(id);
    if (notification) notification.close();
    notifications.delete(id);
  }

  // Thông báo của chính app (không phải của bài đấu giá), bấm vào thì chạy onClick.
  function showNotification({ title, body, onClick }) {
    const notification = new Notification({ title, body });
    const key = randomUUID();
    notifications.set(key, notification);
    notification.on('click', () => onClick && onClick());
    notification.on('close', () => notifications.delete(key));
    notification.show();
  }

  // app://… = trang của app (bảng điều khiển); link Facebook và trang món của các chợ mở bằng trình duyệt.
  function openUrl(url) {
    const target = String(url || '');
    if (target.startsWith('app://')) showDashboard();
    else if (isOpenableUrl(target)) openOutside(target);
    else log(`Bỏ qua link không hợp lệ: ${target}`);
  }

  return {
    host: {
      supportsAnonymous: true,
      ...(detectGroupAccess ? { readGroupPrivacy: groupAccess.read } : {}),
      createWindow,
      createBlockWindow,
      showTab,
      closeTab: (id) => removeWindow(id),
      removeWindow,
      navigateTab,
      sendToTab,
      notify,
      clearNotification,
      openUrl,
      getURL: (file) => `app://${file}`,
      onError: (error) => log(error && error.stack ? error.stack : String(error)),
    },
    facebookSession,
    openCommentPage,
    showNotification,
    isFacebookUrl: (url) => FACEBOOK_URL.test(String(url || '')),
    FACEBOOK_PARTITION,
    userAgent,
  };
}

module.exports = { createHost };
