'use strict';

// Ứng dụng macOS quét và quản lý bài đấu giá. Dùng lại nguyên bộ đọc và logic nền của extension
// (background.js chạy trong tiến trình chính qua lớp tương thích chrome.*), cửa sổ quét Facebook
// là cửa sổ ẩn của app nên không phụ thuộc Chrome và không bị ngừng vẽ khi bị che.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');
const { createStorage } = require('./lib/storage.js');
const { createSecrets } = require('./lib/secrets.js');
const { createAlarms } = require('./lib/alarms.js');
const { createChrome } = require('./lib/chrome-shim.js');
const { startBackground } = require('./lib/background-host.js');
const { createImageShrinker } = require('./lib/image-shrink.js');
const { createThumbStore } = require('./lib/thumb-store.js');
const { createPhotoSearch } = require('./lib/photo-search.js');
const { createHost } = require('./lib/host-electron.js');
const { createTray } = require('./lib/tray.js');
const { APP_ID, useWindowIcon, repairShortcuts } = require('./lib/win-icon.js');
const { createBackups } = require('./lib/backups.js');
const { createBrowsers } = require('./lib/browsers.js');
const { createCommentPoster } = require('./lib/comment-poster.js');
const { sessionProblem, MESSAGES } = require('./lib/facebook-session.js');
const { trayInfo, deriveRecords, monitorStatus } = require('./lib/tray-info.js');
const { DEV_DATA_DIR, seedDevData, blockAutoSweep } = require('./lib/dev-mode.js');
const { createYahooScanner } = require('./lib/yahoo-scanner.js');
const { createShopBrowser } = require('./lib/shop-browser.js');
const { createItemReader } = require('./lib/item-reader.js');
const { createWatchService } = require('./lib/watch-service.js');
const { createWatchAnalyzer } = require('./lib/watch-ai.js');
const { requireExt } = require('./lib/ext.js');

const { app, BrowserWindow, ipcMain, Menu, shell, webContents } = electron;
const MAX_MENU_ITEMS = 16;
const IS_SMOKE = process.env.DEDUP_SMOKE === '1';
const IS_SHOTS = Boolean(process.env.DEDUP_SHOTS_DIR);
// Chạy từ mã nguồn (npm start / debug VS Code): thư mục dữ liệu riêng, không tự quét nền (xem lib/dev-mode.js).
const IS_DEV = !app.isPackaged && !IS_SMOKE && !IS_SHOTS;
const APP_TITLE = IS_DEV ? 'BidWatch (Dev)' : 'BidWatch';
// Tên thư mục dữ liệu từ trước khi app đổi tên thành BidWatch (xem app.setPath('userData') bên dưới).
const LEGACY_DATA_DIR = 'Dau Gia Tracker';
const PREFS_KEY = 'desktopPrefs';
const DATA_FILE_NAME = 'data.json';
const SETTABLE_PREFS = ['openAtLogin', 'showSweepWindow', 'browserPath'];
const DASHBOARD_SIZE = { width: 1180, height: 780, minWidth: 900, minHeight: 540 };
const LOGIN_SIZE = { width: 520, height: 780 };
const LOGIN_URL = 'https://www.facebook.com/login';
const SESSION_KEY = 'desktopSession';
const SESSION_NOTIFY_GAP_MS = 6 * 60 * 60 * 1000;
const BACKUP_CHECK_MS = 60 * 60 * 1000;
const BACKUP_FIRST_DELAY_MS = 5000;
const TRAY_REFRESH_MS = 30 * 1000;
const THUMB_SAVE_MS = 60 * 1000;
const WATCH_TICK_MS = 60 * 1000;
// Ảnh gửi AI xem tình trạng cần rõ hơn ảnh dùng để so giống.
const WATCH_PHOTO_SIZE = { maxEdge: 768 };
// Ảnh lưu để so sau này: đủ nhận ra món mà một yêu cầu chứa được vài chục ảnh.
const THUMB_SIZE = { maxEdge: 320, quality: 70 };
const TRAY_KEYS = ['auctions', 'auctionWatch', 'auctionMyBids', SESSION_KEY, 'auctionAccountLock'];
const TRAY_SYNC_KEYS = ['auctionQuietHours', 'auctionBackgroundSweep'];
const NOTIFICATION_SETTINGS_URL = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension';
const ICON_PNG = path.join(__dirname, 'assets', 'icon.png');
const ICON_ICO = path.join(__dirname, 'assets', 'icon.ico');

// Cửa sổ quét ẩn vẫn phải chạy timer và vẽ như bình thường.
['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows', 'disable-background-timer-throttling'].forEach(
  (name) => app.commandLine.appendSwitch(name)
);

// Windows tắt "Animation effects" (rất hay gặp: Performance Options, máy ảo, Remote Desktop) thì Chromium báo
// prefers-reduced-motion: reduce và mọi hiệu ứng của giao diện bị tắt. Trên Windows đó là tuỳ chọn hiệu năng chứ
// không phải lựa chọn trợ năng như "Reduce motion" của macOS, nên chỉ trên Windows ta bỏ qua nó.
if (process.platform === 'win32') app.commandLine.appendSwitch('force-prefers-no-reduced-motion');

// Scrollbar của Windows luôn hiện và chiếm chỗ (macOS thì tự ẩn): ẩn ở mọi cửa sổ, vẫn cuộn được bằng chuột/phím.
if (process.platform === 'win32') app.commandLine.appendSwitch('hide-scrollbars');

if (process.platform === 'win32') {
  useWindowIcon({ app, iconPath: ICON_ICO });
  if (app.isPackaged) app.setAppUserModelId(APP_ID);
}

// desktop/ext do `npm run stage` (tự chạy trước start/smoke/package) chép từ extension.
const extRoot = path.join(__dirname, 'ext');
const log = (message) => console.error(`[app] ${message}`);

let storage = null;
let dispatch = null;
let dashboard = null;
let loginWindow = null;
let isQuitting = false;
let hostApi = null;
const browsers = createBrowsers();
let backups = null;
let commentPoster = null;
let yahooScanner = null;
let watchService = null;
let photoSearch = null;
let tray = null;
let trayTimer = null;

function getPrefs() {
  const stored = storage.area('local').get(PREFS_KEY)[PREFS_KEY] || {};
  return { showSweepWindow: Boolean(stored.showSweepWindow), browserPath: typeof stored.browserPath === 'string' ? stored.browserPath : '' };
}

// Link ra ngoài mở bằng trình duyệt đã chọn trong Cài đặt; chưa chọn hoặc mở lỗi thì dùng trình duyệt mặc định.
async function openInBrowser(url) {
  const { browserPath } = getPrefs();
  if (!browserPath) return shell.openExternal(url);
  try {
    return await browsers.open(browserPath, url);
  } catch (error) {
    log(`Không mở được bằng ${browserPath}, dùng trình duyệt mặc định: ${error.message}`);
    return shell.openExternal(url);
  }
}

async function setPref(name, value) {
  if (!SETTABLE_PREFS.includes(name)) throw new Error(`Không có tuỳ chọn ${name}`);
  if (name === 'openAtLogin') app.setLoginItemSettings({ openAtLogin: Boolean(value) });
  else if (name === 'browserPath') {
    if (!(await browsers.isKnown(value))) throw new Error('Trình duyệt không có trong danh sách');
    storage.area('local').set({ [PREFS_KEY]: { ...getPrefs(), browserPath: value } });
  } else storage.area('local').set({ [PREFS_KEY]: { ...getPrefs(), [name]: Boolean(value) } });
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
    lastBackupAt: backups ? backups.latestAt() : null,
    backupDir: backups ? backups.dir : '',
    openAtLogin: app.getLoginItemSettings().openAtLogin,
    showSweepWindow: getPrefs().showSweepWindow,
    browserPath: getPrefs().browserPath,
    platform: process.platform,
    dataFile: path.join(app.getPath('userData'), DATA_FILE_NAME),
  };
}

// Link ra ngoài (target=_blank) mở bằng trình duyệt mặc định, chỉ nhận link Facebook.
function openLinksExternally(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (hostApi.isFacebookUrl(url)) openInBrowser(url);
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
  // Vibrancy chỉ có trên macOS. Ở Windows/Linux, nền trong suốt khiến Chromium tắt ClearType
  // nên chữ bị nhoè/vỡ nét → dùng nền đặc.
  if (process.platform !== 'darwin') plain = true;
  const win = new BrowserWindow({
    ...DASHBOARD_SIZE,
    show: false,
    title: APP_TITLE,
    // Giao diện kiểu macOS: thanh tiêu đề ẩn (giữ nút đóng/thu nhỏ), thanh bên mờ theo hình nền.
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: plain ? undefined : 'sidebar',
    visualEffectState: 'followWindow',
    backgroundColor: plain ? (electron.nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff') : '#00000000',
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

async function hasLoginCookie() {
  return (await hostApi.facebookSession().cookies.get({ name: 'c_user', url: 'https://www.facebook.com' })).length > 0;
}

// Cửa sổ quét chỉ kiểm tra phiên với trang Facebook (trang thử cục bộ bỏ qua).
async function checkSession(url) {
  if (!hostApi.isFacebookUrl(url)) return null;
  return sessionProblem({ url, hasLoginCookie: await hasLoginCookie() });
}

// Phiên hết hạn / bị checkpoint: ghi lại để giao diện hiện cảnh báo, dừng quét, và báo (không quá 1 lần mỗi 6 giờ).
async function handleSessionProblem(kind) {
  const previous = storage.area('local').get(SESSION_KEY)[SESSION_KEY];
  const shouldNotify = !previous || previous.status !== kind || Date.now() - (previous.notifiedAt || 0) > SESSION_NOTIFY_GAP_MS;
  storage.area('local').set({ [SESSION_KEY]: { status: kind, at: Date.now(), notifiedAt: shouldNotify ? Date.now() : previous.notifiedAt } });
  await dispatch.message({ type: 'stopAuctionSweep' }, {});
  if (shouldNotify) hostApi.showNotification({ title: MESSAGES[kind].title, body: MESSAGES[kind].body, onClick: showDashboard });
}

function handleSessionOk() {
  if (storage.area('local').get(SESSION_KEY)[SESSION_KEY]) storage.area('local').remove(SESSION_KEY);
}

// Đếm ngược phiên sắp hết trên menu bar và badge Dock.
function refreshTray() {
  if (!tray) return;
  const local = storage.area('local').get(['auctions', 'auctionWatch', 'auctionMyBids', SESSION_KEY, 'auctionAccountLock']);
  const sync = storage.area('sync').get(TRAY_SYNC_KEYS);
  const info = trayInfo({ records: deriveRecords(local.auctions), watch: local.auctionWatch, myBids: local.auctionMyBids, now: Date.now() });
  const status = monitorStatus({
    session: local[SESSION_KEY],
    lock: local.auctionAccountLock,
    quiet: sync.auctionQuietHours,
    backgroundMode: sync.auctionBackgroundSweep,
    now: Date.now(),
  });
  const title = status.isPaused ? `⏸ ${info.title}`.trim() : info.title;
  const tooltip = `${status.text}\n${info.tooltip}`;
  tray.setTitle(IS_DEV ? `DEV ${title}`.trim() : title);
  tray.setToolTip(IS_DEV ? `${APP_TITLE}\n${tooltip}` : tooltip);
  if (app.dock) app.dock.setBadge(info.badge);
}

function scheduleTrayRefresh() {
  if (trayTimer === null) {
    trayTimer = setTimeout(() => {
      trayTimer = null;
      refreshTray();
    }, 500);
  }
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
  ipcMain.handle('app:list-browsers', (_event, options) => browsers.list({ refresh: Boolean(options && options.refresh) }));
  // Menu chuột phải native: items = [{ id, label, enabled? } | { separator: true }]; trả về id được chọn hoặc null.
  ipcMain.handle('app:context-menu', (event, items) => {
    if (!Array.isArray(items) || items.length > MAX_MENU_ITEMS) throw new Error('Menu không hợp lệ');
    return new Promise((resolve) => {
      const template = items.map((item) =>
        item && item.separator
          ? { type: 'separator' }
          : { label: String(item.label), enabled: item.enabled !== false, click: () => resolve(String(item.id)) }
      );
      Menu.buildFromTemplate(template).popup({ window: BrowserWindow.fromWebContents(event.sender), callback: () => resolve(null) });
    });
  });
  // Bình luận nhanh vào bài (UI đã hỏi xác nhận): xếp hàng, kiểm tra bình luận đã lên rồi mới báo thành công.
  ipcMain.handle('app:post-comment', (_event, request) => commentPoster.post({ url: request && request.url, text: request && request.text }));
  ipcMain.handle('app:backup-before-restore', () => backups.writeSafety());
  ipcMain.handle('app:open-backups', () => {
    fs.mkdirSync(backups.dir, { recursive: true });
    return shell.openPath(backups.dir);
  });
  ipcMain.handle('app:test-notification', () =>
    hostApi.showNotification({ title: 'Thông báo thử', body: 'Nếu bạn thấy thông báo này thì macOS đã cho phép app gửi thông báo.', onClick: showDashboard })
  );
  ipcMain.handle('app:open-notification-settings', () => shell.openExternal(NOTIFICATION_SETTINGS_URL));
  // Quét Yahoo Auction chạy ở nền; tiến độ và kết quả đi qua storage (yahooScanStatus / yahooAuctions).
  ipcMain.handle('app:yahoo-scan', () => {
    const { ok, reason } = yahooScanner.start();
    return { ok, reason };
  });
  ipcMain.handle('app:yahoo-stop', () => yahooScanner.stop());
  // Theo dõi kèo: mỗi lệnh đều do người dùng bấm trên giao diện.
  ipcMain.handle('app:watch-toggle', (_event, id) => watchService.toggle(String(id)));
  ipcMain.handle('app:watch-refresh', () => watchService.refresh());
  ipcMain.handle('app:watch-analyze', (_event, request) => watchService.analyze(String(request && request.id), String((request && request.context) || '')));
  ipcMain.handle('app:item-load', (_event, id) => watchService.load(String(id)));
  ipcMain.handle('app:photo-find', (_event, request) => photoSearch.find({ ...request }));
  ipcMain.handle('app:photo-merge', (_event, request) => photoSearch.merge({ ...request }));
  ipcMain.handle('app:group-thumbs', (_event, groups) => photoSearch.groupThumbs(groups));
}

/** Theo dõi kèo: đọc món theo yêu cầu, AI phân tích, nhắc giờ kết thúc. */
function createWatchFeature({ storage, shopBrowser }) {
  const { readAlertSettings } = requireExt('auction-alerts.js');
  const local = () => storage.area('local');
  const read = (key, fallback) => local().get(key)[key] || fallback;
  const fetchText = async (url) => {
    const response = await fetch(url, { headers: { 'User-Agent': hostApi.userAgent }, signal: AbortSignal.timeout(WATCH_TICK_MS) });
    if (!response.ok) throw new Error(`Trang trả về lỗi ${response.status}`);
    return response.text();
  };
  const analyze = createWatchAnalyzer({
    readSettings: () => readAlertSettings({ ...storage.area('sync').get(null), auctionAiKey: read('auctionAiKey', ''), auctionVilaoKey: read('auctionVilaoKey', '') }).ai,
    readUsage: () => read('auctionAiUsage', {}),
    saveUsage: (usage) => local().set({ auctionAiUsage: usage }),
    aiMatch: requireExt('auction-ai-match.js'),
    fetchImpl: fetch,
    shrink: createImageShrinker(electron.nativeImage, WATCH_PHOTO_SIZE),
  });
  return createWatchService({
    storage,
    scanner: yahooScanner,
    reader: createItemReader({ fetchText, browser: shopBrowser, isScanning: () => yahooScanner.isRunning() }),
    analyze,
    log,
    notify: (item, leftMs) =>
      hostApi.showNotification({ title: `Sắp kết thúc: còn ${Math.max(1, Math.round(leftMs / 60000))} phút`, body: item.title, onClick: showDashboard }),
  });
}

// Lưu dần ảnh các phiên đã xong, vòng sau chỉ hẹn khi vòng trước xong.
function keepThumbnails() {
  photoSearch
    .saveThumbs()
    .catch((error) => log(`Chưa lưu được ảnh phiên đã xong: ${error.message}`))
    .finally(() => setTimeout(keepThumbnails, THUMB_SAVE_MS));
}

async function boot() {
  const dataFile = path.join(app.getPath('userData'), DATA_FILE_NAME);
  if (IS_DEV) {
    const seeded = seedDevData({ from: path.join(app.getPath('appData'), LEGACY_DATA_DIR, DATA_FILE_NAME), to: dataFile });
    log(`Bản dev: dữ liệu ở ${app.getPath('userData')} (${seeded}), tự quét nền đã tắt`);
  }
  storage = createStorage({
    file: dataFile,
    secrets: createSecrets(electron.safeStorage),
    onChanged: (changes, areaName) => {
      if (dispatch) dispatch.storageChanged(changes, areaName);
      if (areaName !== 'session') broadcast('chrome:storage-changed', changes, areaName);
      if (areaName === 'local' && TRAY_KEYS.some((key) => changes[key])) scheduleTrayRefresh();
      if (areaName === 'sync' && TRAY_SYNC_KEYS.some((key) => changes[key])) scheduleTrayRefresh();
    },
  });
  hostApi = createHost({
    electron,
    extRoot,
    getPrefs,
    getDispatch: () => dispatch,
    showDashboard,
    checkSession,
    onSessionProblem: handleSessionProblem,
    onSessionOk: handleSessionOk,
    log,
    isQuitting: () => isQuitting,
    allowLocalPages: IS_SMOKE,
    // Smoke test và chụp ảnh không được mở Facebook thật.
    detectGroupAccess: !IS_SMOKE && !IS_SHOTS,
    openExternal: IS_SMOKE || IS_SHOTS ? () => {} : openInBrowser,
  });
  const shim = createChrome({ storage, alarms: createAlarms(), host: hostApi.host });
  dispatch = shim.dispatch;
  registerIpc();
  const background = startBackground({ extRoot, chrome: shim.chrome, shrinkImage: createImageShrinker(electron.nativeImage) });
  if (IS_DEV) blockAutoSweep(background);
  photoSearch = createPhotoSearch({
    storage,
    thumbs: createThumbStore({ dir: path.join(app.getPath('userData'), 'thumbs') }),
    exclusive: background.AuctionMonitor.exclusive,
    fetchImpl: fetch,
    shrinkTarget: createImageShrinker(electron.nativeImage),
    shrinkThumb: createImageShrinker(electron.nativeImage, THUMB_SIZE),
  });

  electron.systemPreferences.on('accent-color-changed', () => broadcast('app:state-changed'));
  hostApi.facebookSession().cookies.on('changed', (_event, cookie) => {
    if (cookie.name !== 'c_user') return;
    // Đăng nhập lại thành công thì bỏ cảnh báo phiên.
    if (!cookie.removed) handleSessionOk();
    broadcast('app:state-changed');
  });

  // App mặc định quét ở tốc độ "bình thường" (nghỉ ngẫu nhiên giữa các bước) để không dồn dập tài khoản.
  if (storage.area('sync').get('auctionPace').auctionPace === undefined) storage.area('sync').set({ auctionPace: 'normal' });

  backups = createBackups({ dir: path.join(app.getPath('userData'), 'backups'), storage });
  commentPoster = createCommentPoster({ openCommentPage: hostApi.openCommentPage, checkSession, log });
  const shopBrowser = createShopBrowser({ BrowserWindow, session: electron.session, userAgent: hostApi.userAgent, log });
  yahooScanner = createYahooScanner({ storage, userAgent: hostApi.userAgent, log, browser: shopBrowser });
  yahooScanner.recover();
  watchService = createWatchFeature({ storage, shopBrowser });
  if (!IS_SMOKE && !IS_SHOTS) setInterval(() => watchService.tick(), WATCH_TICK_MS);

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

  tray = createTray({
    electron,
    iconPath: ICON_PNG,
    actions: {
      showDashboard,
      sweep: (options) => dispatch.message({ type: 'startAuctionSweep', ...options }, {}),
      stopSweep: () => dispatch.message({ type: 'stopAuctionSweep' }, {}),
      openLogin,
      quit: () => app.quit(),
    },
  });

  if (IS_SMOKE) {
    // Smoke test chạy cả menu bar, sao lưu và xử lý phiên hết hạn (thông báo thật được thay bằng bản giả).
    // Facebook giả + cookie đăng nhập giả: kiểm tra luồng chặn / bình luận mà không chạm Facebook thật.
    const mockFacebook = require('./lib/mock-facebook.js').installMockFacebook(hostApi.facebookSession());
    await hostApi.facebookSession().cookies.set({ url: 'https://www.facebook.com', name: 'c_user', value: '100000000000001' });
    require('./lib/smoke.js')
      .run({ storage, host: hostApi.host, createDashboard, log, tray, refreshTray, backups, hostApi, handleSessionProblem, handleSessionOk, dispatch, commentPoster, mockFacebook })
      .then((code) => app.exit(code))
      .catch((error) => {
        log(error.stack || error.message);
        app.exit(1);
      });
    return;
  }

  setTimeout(() => backups.runDaily(), BACKUP_FIRST_DELAY_MS);
  setInterval(() => backups.runDaily(), BACKUP_CHECK_MS);
  setInterval(refreshTray, TRAY_REFRESH_MS);
  refreshTray();
  if (!IS_DEV) keepThumbnails();
  if (app.dock && fs.existsSync(ICON_PNG)) app.dock.setIcon(ICON_PNG);
  if (process.platform === 'win32' && app.isPackaged) {
    const startMenu = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    repairShortcuts({ shell, folders: [startMenu, app.getPath('desktop')], exePath: process.execPath, iconPath: ICON_ICO, log });
  }
  // Mở cùng macOS thì chỉ chạy nền, không bật cửa sổ.
  if (!app.getLoginItemSettings().wasOpenedAtLogin) showDashboard();
}

// Smoke test và chụp ảnh dùng thư mục dữ liệu tạm: không ghi dữ liệu mẫu vào dữ liệu thật và không
// vướng khoá single-instance của bản đang chạy.
if (IS_SMOKE || IS_SHOTS) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'dedup-desktop-')));
// App đã đổi tên (Dau Gia Tracker → BidWatch) nhưng vẫn dùng thư mục dữ liệu cũ, để giữ data.json,
// bản sao lưu và phiên đăng nhập Facebook của người dùng.
// Bản dev dùng thư mục riêng nên chạy song song được với bản .app (khoá single-instance gắn với thư mục này).
else app.setPath('userData', path.join(app.getPath('appData'), IS_DEV ? DEV_DATA_DIR : LEGACY_DATA_DIR));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // `BidWatch --quit` chạy lần hai để thoát êm bản đang chạy (script cài trên Windows dùng, vì đóng cửa sổ chỉ ẩn app).
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--quit')) app.quit();
    else showDashboard();
  });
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
