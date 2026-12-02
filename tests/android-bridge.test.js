'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createIpc } = require('../android/app/src/main/web/android/chrome-bridge.js');
const { createRendererChrome } = require('../desktop/lib/renderer-chrome.js');

// Cổng giả của WebView: ghi lại tin trang gửi đi, và cho test đẩy tin từ native vào.
function fakePort() {
  const sent = [];
  const port = {
    sent,
    postMessage: (text) => sent.push(JSON.parse(text)),
    fromNative: (payload) => port.onmessage({ data: JSON.stringify(payload) }),
  };
  return port;
}

test('createIpc announces itself so native can keep the reply channel', () => {
  const port = fakePort();
  createIpc(port);
  assert.deepEqual(port.sent, [{ channel: 'bridge:hello', args: [] }]);
});

test('invoke resolves with the native result', async () => {
  const port = fakePort();
  const ipc = createIpc(port);
  const pending = ipc.invoke('chrome:storage', 'local', 'get', null);
  const request = port.sent.at(-1);
  assert.equal(request.channel, 'chrome:storage');
  assert.deepEqual(request.args, ['local', 'get', null]);
  port.fromNative({ id: request.id, ok: true, result: { a: 1 } });
  assert.deepEqual(await pending, { a: 1 });
});

test('invoke rejects with the native error message', async () => {
  const port = fakePort();
  const ipc = createIpc(port);
  const pending = ipc.invoke('chrome:storage', 'sync', 'get', 'x');
  port.fromNative({ id: port.sent.at(-1).id, ok: false, error: 'Không được dùng khoá x' });
  await assert.rejects(pending, /Không được dùng khoá x/);
});

test('concurrent invokes are matched to their own replies', async () => {
  const port = fakePort();
  const ipc = createIpc(port);
  const first = ipc.invoke('a');
  const second = ipc.invoke('b');
  const [firstRequest, secondRequest] = port.sent.slice(-2);
  port.fromNative({ id: secondRequest.id, ok: true, result: 'second' });
  port.fromNative({ id: firstRequest.id, ok: true, result: 'first' });
  assert.equal(await first, 'first');
  assert.equal(await second, 'second');
});

test('send posts without an id so native does not reply', () => {
  const port = fakePort();
  const ipc = createIpc(port);
  ipc.send('chrome:reply', 'r1', { ok: true });
  assert.deepEqual(port.sent.at(-1), { channel: 'chrome:reply', args: ['r1', { ok: true }] });
});

test('events from native reach every listener with ipcRenderer-style arguments', () => {
  const port = fakePort();
  const ipc = createIpc(port);
  const seen = [];
  ipc.on('app:state-changed', (event, ...args) => seen.push(['one', args]));
  ipc.on('app:state-changed', (event, ...args) => seen.push(['two', args]));
  port.fromNative({ event: 'app:state-changed', args: [1, 'x'] });
  assert.deepEqual(seen, [['one', [1, 'x']], ['two', [1, 'x']]]);
});

test('a reply with an unknown id is ignored', () => {
  const port = fakePort();
  createIpc(port);
  assert.doesNotThrow(() => port.fromNative({ id: 999, ok: true, result: null }));
});

test('desktop renderer-chrome works unchanged on top of the Android ipc', async () => {
  const port = fakePort();
  const chrome = createRendererChrome(createIpc(port));
  const stored = chrome.storage.local.get(['auctions']);
  const request = port.sent.at(-1);
  assert.deepEqual([request.channel, ...request.args], ['chrome:storage', 'local', 'get', ['auctions']]);
  port.fromNative({ id: request.id, ok: true, result: { auctions: [] } });
  assert.deepEqual(await stored, { auctions: [] });

  const changes = [];
  chrome.storage.onChanged.addListener((change, area) => changes.push([change, area]));
  port.fromNative({ event: 'chrome:storage-changed', args: [{ auctions: { newValue: [] } }, 'local'] });
  assert.deepEqual(changes, [[{ auctions: { newValue: [] } }, 'local']]);
});

test('background messages are answered through chrome:reply', () => {
  const port = fakePort();
  const chrome = createRendererChrome(createIpc(port));
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    respond({ ok: true, echo: message.type });
    return true;
  });
  port.fromNative({ event: 'chrome:message', args: ['req-1', { type: 'auctionSweepRun' }] });
  assert.deepEqual(port.sent.at(-1), { channel: 'chrome:reply', args: ['req-1', { ok: true, echo: 'auctionSweepRun' }] });
});
