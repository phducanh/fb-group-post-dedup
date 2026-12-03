'use strict';

// Chạy background.js thật trong vm context với đối tượng `chrome` giả, ghi lại mọi lệnh gọi vào `state`.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');

// Object tạo trong vm có prototype khác realm; so sánh qua JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));

// fetch: giả lập mạng cho phần kiểm tra mất mạng của lượt quét (không truyền = không có fetch, coi như có mạng).
function loadBackground({ local = {}, fetch } = {}) {
  const state = {
    store: {},
    created: [],
    removed: [],
    updated: [],
    sent: [],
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
    sync: { auctionGroups: ['316605308060947', '426208205081'] },
    windows: [],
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
  const chrome = {
    storage: {
      session: area(state.store),
      local: area(state.local),
      sync: area(state.sync),
      onChanged: { addListener: (fn) => { state.onStorageChanged = fn; } },
    },
    notifications: {
      create: async (id, options) => state.notifications.push({ id, ...options }),
      clear: async (id) => state.clearedNotifications.push(id),
      onClicked: { addListener: (fn) => { state.onNotificationClicked = fn; } },
    },
    windows: {
      create: async (options) => {
        state.windows.push(options);
        return { id: 500, tabs: [{ id: 501 }] };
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
      sendMessage: async (id, message) => state.sent.push([id, message]),
      onRemoved: { addListener: (fn) => { state.onRemoved = fn; } },
      onUpdated: { addListener: (fn) => { state.onUpdated = fn; } },
    },
    runtime: {
      onMessage: { addListener: (fn) => { state.onMessage = fn; } },
      getURL: (file) => `chrome-extension://id/${file}`,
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
