'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PRELOAD = path.join(__dirname, '..', 'desktop', 'preload-facebook.js');

// Chạy preload với trang giả; trả về tên các file bộ đọc đã được nạp.
function runPreload({ hostname, protocol, args = [] }) {
  const loaded = [];
  const fakeRequire = (id) => {
    if (id === 'node:path') return path;
    if (id === 'electron') return { ipcRenderer: {} };
    if (id === './lib/renderer-chrome.js') return { createRendererChrome: () => ({}) };
    loaded.push(path.basename(id));
    return {};
  };
  const context = {
    require: fakeRequire,
    process: { argv: ['--ext-root=/ext', ...args] },
    location: { hostname, protocol },
    document: { readyState: 'complete' },
  };
  vm.runInNewContext(fs.readFileSync(PRELOAD, 'utf8'), context);
  return loaded;
}

const READER = ['core.js', 'auction-records.js', 'auction-wait.js', 'auction-sale.js', 'auction-guard.js', 'auction.js'];

test('preload loads the reader on Facebook', () => {
  assert.deepEqual(runPreload({ hostname: 'www.facebook.com', protocol: 'https:' }), READER);
});

test('preload loads the reader on a local test page only when local pages are allowed', () => {
  assert.deepEqual(runPreload({ hostname: '', protocol: 'file:', args: ['--allow-local'] }), READER);
  assert.deepEqual(runPreload({ hostname: '', protocol: 'file:' }), []);
});

test('preload stays quiet on pages outside Facebook', () => {
  assert.deepEqual(runPreload({ hostname: 'example.com', protocol: 'https:' }), []);
});
