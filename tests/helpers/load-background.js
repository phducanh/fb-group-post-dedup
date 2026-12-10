'use strict';

// Chạy background.js thật trong vm context với đối tượng `chrome` giả, ghi lại mọi lệnh gọi vào `state`.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');

// Object tạo trong vm có prototype khác realm; so sánh qua JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));

// fetch: giả lập mạng cho phần kiểm tra mất mạng của lượt quét (không truyền = không có fetch, coi như có mạng).
// unreachableTabs: tab mà tabs.sendMessage báo lỗi (vd. trang của extension); runtimeMessages: có thì giả lập
// chrome.runtime.sendMessage (extension thật có, app macOS/Android không có) và ghi lại tin đã gửi.
// zoom: có thì giả lập chrome.tabs.setZoom/setZoomSettings (chỉ Chrome thật có) và ghi vào state.zooms.
function loadBackground({ local = {}, fetch, unreachableTabs = [], runtimeMessages, zoom = false, anonymous = false, groupPrivacy } = {}) {
  const state = {
    store: {},
    created: [],
    removed: [],
    updated: [],
    sent: [],
    zooms: [],
    onMessage: null,
    onRemoved: null,
    onUpdated: null,
    onWindowRemoved: null,
    onAlarm: null,
    onStorageChanged: null,
    onNotificationClicked: null,
    notifications: [],
    clearedNotifications: [],
    local: { ...local },
    // auctionGroupsOffered: nhóm mặc định mới đã được bổ sung rồi, để lúc khởi động không thêm nhóm vào danh sách.
    sync: { auctionGroups: ['316605308060947', '426208205081'], auctionGroupsOffered: ['260430875710824'] },
    windows: [],
    accessReads: [],
    removedWindows: [],
    alarms: [],
  };
  const area = (bucket) => ({
    get: async (keys) =>
      Object.fromEntries([].concat(keys).map((key) => [key, bucket[key]])),
    set: async (values) => Object.assign(bucket, values),
    remove: async (key) => {
      delete bucket[key];
    },
  });
  const storageListeners = [];
  const chrome = {
    // groupPrivacy: giả lập app desktop tự đọc được nhóm công khai hay riêng tư (theo bảng này).
    ...(groupPrivacy
      ? { groupAccess: { read: async (group) => { state.accessReads.push(group); return groupPrivacy[group] || ''; } } }
      : {}),
    storage: {
      session: area(state.store),
      local: area(state.local),
      sync: area(state.sync),
      onChanged: {
        addListener: (fn) => {
          storageListeners.push(fn);
          state.onStorageChanged = (...args) => storageListeners.forEach((listener) => listener(...args));
        },
      },
    },
    notifications: {
      create: async (id, options) => state.notifications.push({ id, ...options }),
      clear: async (id) => state.clearedNotifications.push(id),
      onClicked: { addListener: (fn) => { state.onNotificationClicked = fn; } },
    },
    windows: {
      // anonymous: giả lập app desktop (mở được cửa sổ ẩn danh); mỗi cửa sổ sau có id riêng.
      ...(anonymous ? { supportsAnonymous: true } : {}),
      create: async (options) => {
        state.windows.push(options);
        const offset = anonymous ? (state.windows.length - 1) * 10 : 0;
        return { id: 500 + offset, tabs: [{ id: 501 + offset }] };
      },
      remove: async (id) => state.removedWindows.push(id),
      onRemoved: { addListener: (fn) => { state.onWindowRemoved = fn; } },
    },
    alarms: {
      create: async (name, info) => state.alarms.push([name, info]),
      get: async (name) => (state.alarms.find(([existing]) => existing === name) || [])[1],
      clear: async () => true,
      onAlarm: { addListener: (fn) => { state.onAlarm = fn; } },
    },
    tabs: {
      create: async (options) => {
        state.created.push(options);
        return { id: 100 + state.created.length };
      },
      remove: async (id) => state.removed.push(id),
      update: async (id, props) => state.updated.push([id, props]),
      sendMessage: async (id, message) => {
        if (unreachableTabs.includes(id)) throw new Error('Could not establish connection. Receiving end does not exist.');
        state.sent.push([id, message]);
      },
      onRemoved: { addListener: (fn) => { state.onRemoved = fn; } },
      onUpdated: { addListener: (fn) => { state.onUpdated = fn; } },
      ...(zoom
        ? {
            setZoomSettings: async (id, settings) => state.zooms.push([id, 'settings', settings.scope]),
            setZoom: async (id, factor) => state.zooms.push([id, 'zoom', factor]),
          }
        : {}),
    },
    runtime: {
      onMessage: { addListener: (fn) => { state.onMessage = fn; } },
      getURL: (file) => `chrome-extension://id/${file}`,
      ...(runtimeMessages ? { sendMessage: async (message) => runtimeMessages.push(message) } : {}),
    },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout, ...(fetch ? { fetch } : {}) });
  context.importScripts = (...files) =>
    files.forEach((file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context));
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), context);

  const send = (message, tabId) =>
    new Promise((resolve) => {
      state.onMessage(message, { tab: tabId === undefined ? undefined : { id: tabId } }, resolve);
    });
  return { state, send, context };
}

module.exports = { loadBackground, plain };
