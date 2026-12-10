'use strict';

// Bảng điều khiển (desktop/ui): đưa `chrome` (lưu trữ + nhắn tin tới background.js) và `desktopApp`
// (đăng nhập, tuỳ chọn của app, mở link) vào trang qua contextBridge.
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const { createRendererChrome } = require('./lib/renderer-chrome.js');

// window.chrome đã có sẵn trong Chromium nên contextBridge không ghi đè được: expose dưới tên khác
// rồi gán lại trước khi script của trang chạy (webFrame.executeJavaScript chạy sớm hơn script trang).
contextBridge.exposeInMainWorld('appChrome', createRendererChrome(ipcRenderer));
webFrame.executeJavaScript('window.chrome = window.appChrome;');

contextBridge.exposeInMainWorld('desktopApp', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  openLogin: () => ipcRenderer.invoke('app:open-login'),
  setPref: (name, value) => ipcRenderer.invoke('app:set-pref', name, value),
  listBrowsers: (options) => ipcRenderer.invoke('app:list-browsers', options),
  openExternal: (url) => ipcRenderer.invoke('chrome:openUrl', url),
  postComment: (request) => ipcRenderer.invoke('app:post-comment', request),
  showContextMenu: (items) => ipcRenderer.invoke('app:context-menu', items),
  backupBeforeRestore: () => ipcRenderer.invoke('app:backup-before-restore'),
  openBackups: () => ipcRenderer.invoke('app:open-backups'),
  testNotification: () => ipcRenderer.invoke('app:test-notification'),
  openNotificationSettings: () => ipcRenderer.invoke('app:open-notification-settings'),
  yahooScan: () => ipcRenderer.invoke('app:yahoo-scan'),
  yahooStop: () => ipcRenderer.invoke('app:yahoo-stop'),
  watchToggle: (id) => ipcRenderer.invoke('app:watch-toggle', id),
  watchRefresh: () => ipcRenderer.invoke('app:watch-refresh'),
  watchAnalyze: (request) => ipcRenderer.invoke('app:watch-analyze', request),
  itemLoad: (id) => ipcRenderer.invoke('app:item-load', id),
  // "Tìm theo ảnh": { key, seen } -> { ok, matches, compared, remaining, reason?, error? }; gộp { keys, from?, name? }.
  photoFind: (request) => ipcRenderer.invoke('app:photo-find', request),
  photoMerge: (request) => ipcRenderer.invoke('app:photo-merge', request),
  // Ảnh minh hoạ từng loại hàng ở Lịch sử giá: [{ id, keys }] -> { [id]: data URL }.
  groupThumbs: (groups) => ipcRenderer.invoke('app:group-thumbs', groups),
  onStateChanged: (listener) => ipcRenderer.on('app:state-changed', () => listener()),
});
