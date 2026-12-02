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
  openExternal: (url) => ipcRenderer.invoke('chrome:openUrl', url),
  onStateChanged: (listener) => ipcRenderer.on('app:state-changed', () => listener()),
});
