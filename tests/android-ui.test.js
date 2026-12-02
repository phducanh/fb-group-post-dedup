'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('../desktop/ui/dom.js');
const extFiles = require('../desktop/ext-files.js');

const { activate } = globalThis.AppDom;
const ROOT = path.join(__dirname, '..');

function counter() {
  const calls = [];
  return { calls, handlers: activate(() => calls.push(1)) };
}

test('activate fires on mouse press and not again on the click that follows', () => {
  const { calls, handlers } = counter();
  handlers.onPointerdown({ button: 0, pointerType: 'mouse' });
  handlers.onClick({ detail: 1, pointerType: 'mouse' });
  assert.equal(calls.length, 1);
});

test('activate ignores a touch press so scrolling by touch does not select rows', () => {
  const { calls, handlers } = counter();
  handlers.onPointerdown({ button: 0, pointerType: 'touch' });
  assert.equal(calls.length, 0);
});

test('activate fires on the click of a touch tap', () => {
  const { calls, handlers } = counter();
  handlers.onPointerdown({ button: 0, pointerType: 'touch' });
  handlers.onClick({ detail: 1, pointerType: 'touch' });
  assert.equal(calls.length, 1);
});

test('activate still fires for keyboard activation (click without a pointer)', () => {
  const { calls, handlers } = counter();
  handlers.onClick({ detail: 0 });
  assert.equal(calls.length, 1);
});

test('activate ignores right and ctrl clicks', () => {
  const { calls, handlers } = counter();
  handlers.onPointerdown({ button: 2, pointerType: 'mouse' });
  handlers.onPointerdown({ button: 0, ctrlKey: true, pointerType: 'mouse' });
  assert.equal(calls.length, 0);
});

// Trang engine và content script của Android nạp file extension trực tiếp từ assets/web/ext:
// file nào không nằm trong ext-files.js sẽ không được chép vào APK và engine/quét im lặng hỏng.
test('every extension script the Android pages load is staged by ext-files.js', () => {
  const engine = fs.readFileSync(path.join(ROOT, 'android/app/src/main/web/android/engine.html'), 'utf8');
  const loaded = [...engine.matchAll(/src="\.\.\/ext\/([^"]+)"/g)].map((match) => match[1]);
  assert.ok(loaded.length > 0);
  loaded.forEach((file) => assert.ok(extFiles.includes(file), `${file} thiếu trong desktop/ext-files.js`));

  const pageScripts = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/vn/daugia/tracker/PageScripts.kt'), 'utf8');
  const content = pageScripts.match(/contentScripts = listOf\(([^)]+)\)/)[1].match(/"([^"]+)"/g).map((item) => item.slice(1, -1));
  assert.deepEqual(content.at(-1), 'auction.js');
  content.forEach((file) => assert.ok(extFiles.includes(file), `${file} thiếu trong desktop/ext-files.js`));
});

test('engine page loads background.js after the host that defines chrome', () => {
  const engine = fs.readFileSync(path.join(ROOT, 'android/app/src/main/web/android/engine.html'), 'utf8');
  const order = [...engine.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(order.indexOf('engine-host.js') < order.indexOf('../ext/background.js'));
  assert.ok(order.indexOf('../ext/background.js') < order.indexOf('engine-ready.js'));
  assert.ok(order.indexOf('../ext/auction-sweep.js') < order.indexOf('engine-host.js'), 'engine-host patches AuctionSweep.start');
});

test('index.html loads the mobile stylesheet and script that the desktop app ignores', () => {
  const html = fs.readFileSync(path.join(ROOT, 'desktop/ui/index.html'), 'utf8');
  assert.match(html, /href="mobile\.css"/);
  assert.match(html, /src="mobile\.js"/);
  const css = fs.readFileSync(path.join(ROOT, 'desktop/ui/mobile.css'), 'utf8');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map((rule) => rule.trim()).filter(Boolean);
  rules.forEach((rule) => assert.ok(rule.startsWith("html[data-platform=android]") || rule.startsWith('@'), `luật không giới hạn cho Android: ${rule.slice(0, 60)}`));
});
