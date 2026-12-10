'use strict';

// Đối tượng `chrome` tối thiểu đủ để chạy nguyên background.js của extension (service worker)
// trong tiến trình chính của app. Mọi thứ phụ thuộc hệ điều hành (cửa sổ, thông báo, mở link)
// đi qua `host`, nên phần này kiểm thử được mà không cần Electron.
//
// host: {
//   createWindow(options) -> { id, tabs: [{ id }] }   removeWindow(id)
//   navigateTab(tabId, url)                          sendToTab(tabId, message) -> Promise<response>
//   notify(id, options)  clearNotification(id)       openUrl(url)    getURL(file)
//   onError(error)
//   readGroupPrivacy(group) -> Promise<'public'|'private'|''>  (tuỳ chọn)
// }

function createChrome({ storage, alarms, host }) {
  const listeners = {
    message: [],
    tabUpdated: [],
    tabRemoved: [],
    windowRemoved: [],
    notificationClicked: [],
    storageChanged: [],
  };
  const addTo = (name) => ({ addListener: (listener) => listeners[name].push(listener) });

  // Gọi một listener; lỗi của nó không làm hỏng các listener khác nhưng vẫn được báo lại.
  function call(listener, ...args) {
    try {
      return listener(...args);
    } catch (error) {
      host.onError(error);
      return undefined;
    }
  }

  // API của Chrome trả Promise khi không truyền callback, gọi callback khi có.
  function dual(fn) {
    return (...args) => {
      const callback = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      const result = Promise.resolve().then(() => fn(...args));
      if (!callback) return result;
      result.then(callback, (error) => host.onError(error));
      return undefined;
    };
  }

  function storageArea(name) {
    const area = storage.area(name);
    return {
      get: dual((keys) => area.get(keys ?? null)),
      set: dual((values) => area.set(values)),
      remove: dual((keys) => area.remove(keys)),
    };
  }

  const chrome = {
    storage: {
      local: storageArea('local'),
      sync: storageArea('sync'),
      session: storageArea('session'),
      onChanged: addTo('storageChanged'),
    },
    alarms: {
      create: dual((name, info) => alarms.create(name, info)),
      get: dual((name) => alarms.get(name)),
      clear: dual((name) => alarms.clear(name)),
      onAlarm: alarms.onAlarm,
    },
    windows: {
      // Riêng app desktop (không có trong Chrome): windows.create nhận incognito = phiên trống, không đăng nhập.
      supportsAnonymous: Boolean(host.supportsAnonymous),
      create: dual((options) => host.createWindow(options)),
      remove: dual((id) => host.removeWindow(id)),
      onRemoved: addTo('windowRemoved'),
    },
    tabs: {
      // #dedup-block = tab nền để chặn qua trang cá nhân: mở trong cửa sổ ẩn của app; link khác mở bằng trình duyệt.
      create: dual((options) => (String(options.url).includes('#dedup-block') ? host.createBlockWindow(options.url) : host.openUrl(options.url))),
      update: dual((tabId, props) => (props.url ? host.navigateTab(tabId, props.url) : props.active ? host.showTab(tabId) : undefined)),
      remove: dual((tabId) => host.closeTab(tabId)),
      sendMessage: dual((tabId, message) => host.sendToTab(tabId, message)),
      onUpdated: addTo('tabUpdated'),
      onRemoved: addTo('tabRemoved'),
    },
    // Riêng app desktop: đọc nhóm công khai hay riêng tư mà không dùng tài khoản.
    ...(host.readGroupPrivacy ? { groupAccess: { read: dual((group) => host.readGroupPrivacy(group)) } } : {}),
    notifications: {
      create: dual((id, options) => host.notify(id, options)),
      clear: dual((id) => host.clearNotification(id)),
      onClicked: addTo('notificationClicked'),
    },
    runtime: {
      onMessage: addTo('message'),
      getURL: (file) => host.getURL(file),
    },
  };

  const dispatch = {
    // Tin nhắn từ trang (content script hoặc bảng điều khiển) tới background.js.
    message(message, sender) {
      return new Promise((resolve) => {
        let willRespondLater = false;
        const respond = (value) => resolve(value);
        listeners.message.forEach((listener) => {
          if (call(listener, message, sender, respond) === true) willRespondLater = true;
        });
        if (!willRespondLater) resolve(undefined);
      });
    },
    // Các sự kiện còn lại trả Promise để chờ listener bất đồng bộ (ví dụ AuctionSweep.onTabUpdated).
    tabUpdated: (tabId, info) => Promise.all(listeners.tabUpdated.map((listener) => call(listener, tabId, info))),
    tabRemoved: (tabId) => Promise.all(listeners.tabRemoved.map((listener) => call(listener, tabId))),
    windowRemoved: (id) => Promise.all(listeners.windowRemoved.map((listener) => call(listener, id))),
    notificationClicked: (id) => Promise.all(listeners.notificationClicked.map((listener) => call(listener, id))),
    storageChanged: (changes, area) => listeners.storageChanged.forEach((listener) => call(listener, changes, area)),
  };

  return { chrome, dispatch };
}

module.exports = { createChrome };
