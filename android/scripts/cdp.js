'use strict';

// Chạy JS trong một trang WebView của app qua Chrome DevTools (adb forward). Dùng cho smoke test (Node 22+).
const { execFileSync } = require('node:child_process');

const PORT = 9222;
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();

function forwardDevtools(packageName) {
  const pid = adb('shell', 'pidof', packageName);
  if (!pid) throw new Error('App chưa chạy');
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid.split(' ')[0]}`);
}

async function pages() {
  return (await fetch(`http://localhost:${PORT}/json`)).json();
}

// userGesture: coi như người dùng vừa bấm (cần để mở trình chọn file, bật thông báo…).
async function evaluate(urlPart, expression, { userGesture = false } = {}) {
  const page = (await pages()).find((item) => item.url.includes(urlPart));
  if (!page) throw new Error(`Không có trang chứa "${urlPart}"`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  return new Promise((resolve, reject) => {
    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.id !== 1) return;
      socket.close();
      if (data.result.exceptionDetails) reject(new Error(JSON.stringify(data.result.exceptionDetails)));
      else resolve(data.result.result.value);
    };
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture } }));
  });
}

module.exports = { adb, forwardDevtools, pages, evaluate };
