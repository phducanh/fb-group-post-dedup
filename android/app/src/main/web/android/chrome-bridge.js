'use strict';

// Đầu Android của kênh IPC: dựng đối tượng giống `ipcRenderer` của Electron (invoke / send / on) trên
// `nativeBridge` do WebViewCompat.addWebMessageListener đưa vào trang. Nhờ vậy dùng nguyên
// desktop/lib/renderer-chrome.js (cùng tên kênh, cùng ngữ nghĩa) cho giao diện và trang quét Facebook.
//
// Trang -> native: { id?, channel, args }   (có id thì native trả { id, ok, result | error })
// Native -> trang: { event, args }          (listener nhận (event, ...args) như ipcRenderer.on)
function createIpc(port) {
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  port.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.event !== undefined) {
      (listeners.get(message.event) || []).forEach((listener) => listener({}, ...(message.args || [])));
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.ok) entry.resolve(message.result);
    else entry.reject(new Error(message.error));
  };

  const post = (payload) => port.postMessage(JSON.stringify(payload));

  const ipc = {
    invoke(channel, ...args) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        post({ id, channel, args });
      });
    },
    send: (channel, ...args) => post({ channel, args }),
    on(channel, listener) {
      listeners.set(channel, [...(listeners.get(channel) || []), listener]);
    },
  };

  // Báo cho native biết trang đã sẵn sàng nhận sự kiện (native giữ kênh trả lời từ lời gọi đầu tiên).
  ipc.send('bridge:hello');
  return ipc;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createIpc };
