'use strict';

// Dựng `chrome` cho background.js: dùng nguyên createChrome của app macOS (chrome-shim.js), chỉ thay phần
// `host` (cửa sổ quét, thông báo, mở link) và `alarms` bằng lời gọi sang native qua kênh `engine:*`.
(function () {
  const ipc = createIpc(window.nativeBridge);
  const call = (channel, ...args) => ipc.invoke(channel, ...args);
  const alarmListeners = [];

  const storage = {
    area: (name) => ({
      get: (keys) => call('chrome:storage', name, 'get', keys ?? null),
      set: (values) => call('chrome:storage', name, 'set', values),
      remove: (keys) => call('chrome:storage', name, 'remove', keys),
    }),
  };

  const alarms = {
    create: (name, info) => call('engine:alarm-create', name, info || {}),
    // native trả null khi không có; chrome.alarms.get thật trả undefined.
    get: (name) => call('engine:alarm-get', name).then((alarm) => alarm || undefined),
    clear: (name) => call('engine:alarm-clear', name),
    onAlarm: { addListener: (listener) => alarmListeners.push(listener) },
  };

  const host = {
    createWindow: (options) => call('engine:window-create', options),
    createBlockWindow: () => Promise.reject(new Error('Chặn tự động chưa có trên Android')),
    showTab: () => undefined,
    closeTab: (id) => call('engine:window-remove', id),
    removeWindow: (id) => call('engine:window-remove', id),
    navigateTab: (id, url) => call('engine:tab-navigate', id, url),
    sendToTab: (id, message) => call('engine:tab-send', id, message),
    notify: (id, options) => call('engine:notify', id, { title: options.title || '', message: options.message || '' }),
    clearNotification: (id) => call('engine:notify-clear', id),
    openUrl: (url) => call('chrome:openUrl', url),
    getURL: (file) => `app://${file}`,
    onError: (error) => console.error(error && error.stack ? error.stack : String(error)),
  };

  const { chrome, dispatch } = createChrome({ storage, alarms, host });
  globalThis.chrome = chrome;
  // background.js nạp các file bằng importScripts; trang này đã nạp sẵn bằng thẻ script.
  globalThis.importScripts = () => undefined;

  ipc.on('chrome:storage-changed', (_event, changes, area) => dispatch.storageChanged(changes, area));
  ipc.on('engine:alarm', (_event, alarm) => alarmListeners.forEach((listener) => listener(alarm)));
  ipc.on('engine:message', async (_event, requestId, message, sender) => {
    const response = await dispatch.message(message, sender);
    ipc.send('engine:reply', requestId, response === undefined ? null : response);
  });
  ipc.on('engine:tab-updated', (_event, tabId, info) => dispatch.tabUpdated(tabId, info));
  ipc.on('engine:tab-removed', (_event, tabId) => dispatch.tabRemoved(tabId));
  ipc.on('engine:window-removed', (_event, id) => dispatch.windowRemoved(id));
  ipc.on('engine:notification-clicked', (_event, id) => dispatch.notificationClicked(id));

  // Khi app ở nền, Chromium coi trang quét là "hidden" (không vẽ khung hình), Facebook không tải thêm bài.
  // Lượt tự quét chỉ chạy lúc app đang hiện; trả `skipped` như khi kết quả còn mới nên monitor tự thử lại ở lần kiểm tra sau.
  const sweep = globalThis.AuctionSweep;
  const startSweep = sweep.start;
  sweep.start = async (options) => {
    if (options && options.auto && !(await call('engine:is-foreground'))) return { ok: true, skipped: true, reason: 'background' };
    return startSweep(options);
  };

  globalThis.__engineIpc = ipc;
})();
