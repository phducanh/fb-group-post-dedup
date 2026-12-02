'use strict';

// Ứng dụng macOS quét và quản lý bài đấu giá. Dùng lại nguyên bộ đọc và logic nền của extension
// (background.js chạy trong tiến trình chính qua lớp tương thích chrome.*), cửa sổ quét Facebook
// là cửa sổ ẩn của app nên không phụ thuộc Chrome và không bị ngừng vẽ khi bị che.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');
const { createStorage } = require('./lib/storage.js');
const { createAlarms } = require('./lib/alarms.js');
const { createChrome } = require('./lib/chrome-shim.js');
const { startBackground } = require('./lib/background-host.js');
const { createHost } = require('./lib/host-electron.js');
const { createTray } = require('./lib/tray.js');

const { app, BrowserWindow, ipcMain, shell, webContents } = electron;
const IS_SMOKE = process.env.DEDUP_SMOKE === '1';
const IS_SHOTS = Boolean(process.env.DEDUP_SHOTS_DIR);
const PREFS_KEY = 'desktopPrefs';
const DATA_FILE_NAME = 'data.json';
const SETTABLE_PREFS = ['openAtLogin', 'showSweepWindow'];
const DASHBOARD_SIZE = { width: 1180, height: 780, minWidth: 900, minHeight: 540 };
const LOGIN_SIZE = { width: 520, height: 780 };
const LOGIN_URL = 'https://www.facebook.com/login';

// Cửa sổ quét ẩn vẫn phải chạy timer và vẽ như bình thường.
['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows', 'disable-background-timer-throttling'].forEach(
  (name) => app.commandLine.appendSwitch(name)
);

// desktop/ext do `npm run stage` (tự chạy trước start/smoke/package) chép từ extension.
const extRoot = path.join(__dirname, 'ext');
const log = (message) => console.error(`[app] ${message}`);

let storage = null;
let dispatch = null;
let dashboard = null;
let loginWindow = null;
let isQuitting = false;
let hostApi = null;

function getPrefs() {
  const stored = storage.area('local').get(PREFS_KEY)[PREFS_KEY] || {};
  return { showSweepWindow: Boolean(stored.showSweepWindow) };
}

function setPref(name, value) {
  if (!SETTABLE_PREFS.includes(name)) throw new Error(`Không có tuỳ chọn ${name}`);
  if (name === 'openAtLogin') app.setLoginItemSettings({ openAtLogin: Boolean(value) });
  else storage.area('local').set({ [PREFS_KEY]: { ...getPrefs(), [name]: Boolean(value) } });
  broadcast('app:state-changed');
}

function broadcast(channel, ...args) {
  webContents.getAllWebContents().forEach((contents) => {
    if (!contents.isDestroyed()) contents.send(channel, ...args);
  });
}

async function isLoggedIn() {
  const cookies = await hostApi.facebookSession().cookies.get({ name: 'c_user', url: 'https://www.facebook.com' });
  return cookies.length > 0;
}

// Màu nhấn của macOS (Cài đặt hệ thống > Màu nhấn) dạng #rrggbb; rỗng nếu không lấy được.
function systemAccent() {
  try {
    const hex = electron.systemPreferences.getAccentColor();
    return /^[0-9a-f]{6}/i.test(hex) ? `#${hex.slice(0, 6)}` : '';
  } catch (_error) {
    return '';
  }
}

async function getAppState() {
  return {
    loggedIn: IS_SHOTS ? true : await isLoggedIn(),
    accent: systemAccent(),
    openAtLogin: app.getLoginItemSettings().openAtLogin,
    showSweepWindow: getPrefs().showSweepWindow,
    dataFile: path.join(app.getPath('userData'), DATA_FILE_NAME),
  };
}

// Link ra ngoài (target=_blank) mở bằng trình duyệt mặc định, chỉ nhận link Facebook.
function openLinksExternally(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (hostApi.isFacebookUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// Bảng điều khiển chỉ được ở trang của app, không điều hướng ra ngoài.
function lockToLocalFiles(contents) {
  openLinksExternally(contents);
  contents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });
}

function createDashboard({ show = true, plain = false } = {}) {
  const win = new BrowserWindow({
    ...DASHBOARD_SIZE,
    show: false,
    title: 'Đấu giá',
    // Giao diện kiểu macOS: thanh tiêu đề ẩn (giữ nút đóng/thu nhỏ), thanh bên mờ theo hình nền.
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: plain ? undefined : 'sidebar',
    visualEffectState: 'followWindow',
    backgroundColor: plain ? '#ffffff' : '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload-dashboard.js'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
    },
  });
  lockToLocalFiles(win.webContents);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'), plain ? { query: { plain: '1' } } : undefined);
  win.once('ready-to-show', () => {
    if (show) win.show();
  });
  // Đóng cửa sổ chỉ ẩn đi: app vẫn quét và nhắc giờ ở thanh menu.
  win.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    win.hide();
    if (app.dock) app.dock.hide();
  });
  dashboard = win;
  return win;
}

function showDashboard() {
  if (!dashboard || dashboard.isDestroyed()) createDashboard();
  if (app.dock) app.dock.show();
  dashboard.show();
  dashboard.focus();
}

function openLogin() {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.show();
    loginWindow.focus();
    return;
  }
  hostApi.facebookSession();
  loginWindow = new BrowserWindow({
    ...LOGIN_SIZE,
    title: 'Đăng nhập Facebook',
    webPreferences: { partition: hostApi.FACEBOOK_PARTITION, contextIsolation: true, sandbox: true },
  });
  loginWindow.webContents.setUserAgent(hostApi.userAgent);
  openLinksExternally(loginWindow.webContents);
  loginWindow.loadURL(LOGIN_URL).catch((error) => log(`Không mở được trang đăng nhập: ${error.message}`));
}

function registerIpc() {
  ipcMain.handle('chrome:storage', (_event, areaName, operation, argument) => {
    if (!['local', 'sync'].includes(areaName) || !['get', 'set', 'remove'].includes(operation)) {
      throw new Error('Yêu cầu lưu trữ không hợp lệ');
    }
    return storage.area(areaName)[operation](argument);
  });
  ipcMain.handle('chrome:sendMessage', (event, message) => dispatch.message(message, { tab: { id: event.sender.id } }));
  ipcMain.handle('chrome:openUrl', (_event, url) => hostApi.host.openUrl(url));
  ipcMain.handle('app:get-state', getAppState);
  ipcMain.handle('app:open-login', openLogin);
  ipcMain.handle('app:set-pref', (_event, name, value) => setPref(name, value));
}

function boot() {
  const dataFile = path.join(app.getPath('userData'), DATA_FILE_NAME);
  storage = createStorage({
    file: dataFile,
    onChanged: (changes, areaName) => {
      if (dispatch) dispatch.storageChanged(changes, areaName);
      if (areaName !== 'session') broadcast('chrome:storage-changed', changes, areaName);
    },
  });
  hostApi = createHost({
    electron,
    extRoot,
    getPrefs,
    getDispatch: () => dispatch,
    showDashboard,
    log,
    allowLocalPages: IS_SMOKE,
  });
  const shim = createChrome({ storage, alarms: createAlarms(), host: hostApi.host });
  dispatch = shim.dispatch;
  registerIpc();
  startBackground({ extRoot, chrome: shim.chrome });

  electron.systemPreferences.on('accent-color-changed', () => broadcast('app:state-changed'));
  hostApi.facebookSession().cookies.on('changed', (_event, cookie) => {
    if (cookie.name === 'c_user') broadcast('app:state-changed');
  });

  if (IS_SHOTS) {
    require('./lib/shots.js')
      .run({ storage, createDashboard, nativeTheme: electron.nativeTheme, dir: path.resolve(process.env.DEDUP_SHOTS_DIR), log })
      .then((code) => app.exit(code))
      .catch((error) => {
        log(error.stack || error.message);
        app.exit(1);
      });
    return;
  }

  if (IS_SMOKE) {
    require('./lib/smoke.js')
      .run({ storage, host: hostApi.host, createDashboard, log })
      .then((code) => app.exit(code))
      .catch((error) => {
        log(error.stack || error.message);
        app.exit(1);
      });
    return;
  }

  createTray({
    electron,
    extRoot,
    actions: {
      showDashboard,
      sweep: (options) => dispatch.message({ type: 'startAuctionSweep', ...options }, {}),
      stopSweep: () => dispatch.message({ type: 'stopAuctionSweep' }, {}),
      openLogin,
      quit: () => app.quit(),
    },
  });
  // Mở cùng macOS thì chỉ chạy nền, không bật cửa sổ.
  if (!app.getLoginItemSettings().wasOpenedAtLogin) showDashboard();
}

// Smoke test và chụp ảnh dùng thư mục dữ liệu tạm: không ghi dữ liệu mẫu vào dữ liệu thật và không
// vướng khoá single-instance của bản đang chạy.
if (IS_SMOKE || IS_SHOTS) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'dedup-desktop-')));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showDashboard());
  app.on('activate', () => showDashboard());
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => {
    isQuitting = true;
    if (storage) storage.flush();
  });
  process.on('uncaughtException', (error) => log(error.stack || error.message));
  app.whenReady().then(boot).catch((error) => {
    log(`Không khởi động được: ${error.stack || error.message}`);
    app.exit(1);
  });
}
