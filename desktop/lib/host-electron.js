'use strict';

// Phần phụ thuộc hệ điều hành của app: cửa sổ quét Facebook (ẩn, không bị Chrome ngừng vẽ),
// thông báo macOS, mở link. Gắn vào chrome-shim.js qua giao diện `host`.
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const FACEBOOK_PARTITION = 'persist:facebook';
const FACEBOOK_URL = /^https:\/\/(?:www|web|m)\.facebook\.com\//;
const REPLY_TIMEOUT_MS = 5000;
const NO_RECEIVER = '__noReceiver';

function createHost({ electron, extRoot, getPrefs, getDispatch, showDashboard, log, allowLocalPages = false }) {
  const { BrowserWindow, Notification, shell, session, ipcMain } = electron;
  const windows = new Map();
  const notifications = new Map();
  const pendingReplies = new Map();

  // Facebook phục vụ trang khác (hoặc chặn) khi UA có chữ "Electron"; dùng UA của Chrome cùng bản.
  const userAgent = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

  function facebookSession() {
    const partition = session.fromPartition(FACEBOOK_PARTITION);
    partition.setUserAgent(userAgent);
    // Trang Facebook không cần camera, micro, vị trí... nên từ chối mọi yêu cầu quyền.
    partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    return partition;
  }

  ipcMain.on('chrome:reply', (_event, requestId, response) => {
    const pending = pendingReplies.get(requestId);
    if (!pending) return;
    pendingReplies.delete(requestId);
    clearTimeout(pending.timer);
    if (response && response[NO_RECEIVER]) pending.reject(new Error('Trang chưa sẵn sàng nhận lệnh'));
    else pending.resolve(response);
  });

  function createWindow(options) {
    const prefs = getPrefs();
    const win = new BrowserWindow({
      show: prefs.showSweepWindow,
      width: options.width || 520,
      height: options.height || 820,
      paintWhenInitiallyHidden: true,
      webPreferences: {
        partition: FACEBOOK_PARTITION,
        preload: path.join(__dirname, '..', 'preload-facebook.js'),
        contextIsolation: true,
        sandbox: false,
        nodeIntegration: false,
        // Cửa sổ ẩn vẫn phải tải bài và chạy timer như cửa sổ đang hiện.
        backgroundThrottling: false,
        additionalArguments: [`--ext-root=${extRoot}`, ...(allowLocalPages ? ['--allow-local'] : [])],
      },
    });
    const contents = win.webContents;
    const id = contents.id;
    windows.set(id, win);
    contents.setUserAgent(userAgent);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('did-finish-load', () => getDispatch().tabUpdated(id, { status: 'complete' }));
    win.on('closed', () => {
      windows.delete(id);
      getDispatch().windowRemoved(id);
    });
    load(win, options.url);
    return { id: id, tabs: [{ id }] };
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

  function sendToTab(tabId, message) {
    const win = windows.get(tabId);
    if (!win || win.isDestroyed()) return Promise.reject(new Error(`Không còn cửa sổ ${tabId}`));
    return new Promise((resolve, reject) => {
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        pendingReplies.delete(requestId);
        reject(new Error('Hết giờ chờ phản hồi từ trang'));
      }, REPLY_TIMEOUT_MS);
      pendingReplies.set(requestId, { resolve, reject, timer });
      win.webContents.send('chrome:message', requestId, message);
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

  // app://… = trang của app (bảng điều khiển); link Facebook mở bằng trình duyệt mặc định.
  function openUrl(url) {
    const target = String(url || '');
    if (target.startsWith('app://')) showDashboard();
    else if (FACEBOOK_URL.test(target)) shell.openExternal(target);
    else log(`Bỏ qua link không hợp lệ: ${target}`);
  }

  return {
    host: {
      createWindow,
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
    isFacebookUrl: (url) => FACEBOOK_URL.test(String(url || '')),
    FACEBOOK_PARTITION,
    userAgent,
  };
}

module.exports = { createHost };
