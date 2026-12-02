'use strict';

// Chạy trong trang giao diện, sau khi PageScripts dựng sẵn `ipc` (chrome-bridge.js) và
// `createRendererChrome` (desktop/lib/renderer-chrome.js). Đưa `chrome` và `desktopApp` vào trang giống
// preload-dashboard.js của app macOS.
window.chrome = createRendererChrome(ipc);

const call = (channel, ...args) => ipc.invoke(channel, ...args);

window.desktopApp = {
  platform: 'android',
  getState: () => call('app:get-state'),
  openLogin: () => call('app:open-login'),
  setPref: (name, value) => call('app:set-pref', name, value),
  openExternal: (url) => call('chrome:openUrl', url),
  postComment: (request) => call('app:post-comment', request),
  showContextMenu: (items) => call('app:context-menu', items),
  saveFile: (filename, text) => call('app:save-file', filename, text),
  backupBeforeRestore: () => call('app:backup-before-restore'),
  openBackups: () => call('app:open-backups'),
  testNotification: () => call('app:test-notification'),
  openAlarmSettings: () => call('app:open-alarm-settings'),
  openNotificationSettings: () => call('app:open-notification-settings'),
  onStateChanged: (listener) => ipc.on('app:state-changed', () => listener()),
};
