'use strict';

// Đối tượng `chrome` cho trang (bảng điều khiển và cửa sổ quét Facebook): mọi lời gọi đi qua
// IPC tới tiến trình chính, nơi giữ kho dữ liệu và background.js. Dùng chung cho hai preload.
function createRendererChrome(ipcRenderer) {
  const messageListeners = [];
  const changeListeners = [];

  const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

  // Trả Promise nếu không có callback, gọi callback khi có (giống chrome.* thật).
  function dual(fn) {
    return (...args) => {
      const callback = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      const result = fn(...args);
      if (!callback) return result;
      result.then(callback, (error) => console.error('chrome shim', error));
      return undefined;
    };
  }

  const area = (name) => ({
    get: dual((keys) => invoke('chrome:storage', name, 'get', keys ?? null)),
    set: dual((values) => invoke('chrome:storage', name, 'set', values)),
    remove: dual((keys) => invoke('chrome:storage', name, 'remove', keys)),
  });

  ipcRenderer.on('chrome:storage-changed', (_event, changes, areaName) => {
    changeListeners.forEach((listener) => listener(changes, areaName));
  });

  // Lệnh từ background.js tới trang (vd. auctionSweepRun). Chưa có listener = content script
  // chưa nạp xong, báo lại để bên gửi thử lại.
  ipcRenderer.on('chrome:message', (_event, requestId, message) => {
    if (messageListeners.length === 0) {
      ipcRenderer.send('chrome:reply', requestId, { __noReceiver: true });
      return;
    }
    let answered = false;
    let willRespondLater = false;
    const respond = (value) => {
      if (answered) return;
      answered = true;
      ipcRenderer.send('chrome:reply', requestId, value === undefined ? null : value);
    };
    messageListeners.forEach((listener) => {
      if (listener(message, {}, respond) === true) willRespondLater = true;
    });
    if (!willRespondLater) respond(undefined);
  });

  return {
    storage: {
      local: area('local'),
      sync: area('sync'),
      onChanged: { addListener: (listener) => changeListeners.push(listener) },
    },
    runtime: {
      sendMessage: dual((message) => invoke('chrome:sendMessage', message)),
      onMessage: { addListener: (listener) => messageListeners.push(listener) },
      getURL: (file) => `app://${file}`,
      lastError: undefined,
    },
    tabs: { create: dual((options) => invoke('chrome:openUrl', options.url)) },
  };
}

module.exports = { createRendererChrome };
