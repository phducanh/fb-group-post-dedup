'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { APP_ID, repairShortcuts } = require('../desktop/lib/win-icon.js');

const EXE = 'C:\\Apps\\BidWatch\\BidWatch.exe';
const ICON = 'C:\\Apps\\BidWatch\\resources\\app\\assets\\icon.ico';

function repair(link) {
  const writes = [];
  const shell = {
    readShortcutLink: () => link,
    writeShortcutLink: (...args) => writes.push(args) > 0,
  };
  repairShortcuts({ shell, folders: ['menu'], exePath: EXE, iconPath: ICON, log: () => {}, exists: () => Boolean(link) });
  return writes;
}

test('lối tắt trỏ icon đã mất được sửa về icon đóng gói kèm app', () => {
  const writes = repair({ target: EXE.toLowerCase(), icon: 'C:\\Apps\\BidWatch\\BidWatch.ico' });
  assert.deepStrictEqual(writes, [
    [path.join('menu', 'BidWatch.lnk'), 'update', { target: EXE, icon: ICON, iconIndex: 0, appUserModelId: APP_ID }],
  ]);
});

test('không ghi lối tắt đã đúng, của bản khác, hoặc không tồn tại', () => {
  assert.strictEqual(repair({ target: EXE, icon: ICON, appUserModelId: APP_ID }).length, 0);
  assert.strictEqual(repair({ target: 'D:\\Khac\\BidWatch.exe', icon: '' }).length, 0);
  assert.strictEqual(repair(null).length, 0);
});

test('icon.ico có đủ cỡ cho taskbar và Explorer', () => {
  const ico = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'assets', 'icon.ico'));
  assert.strictEqual(ico.readUInt16LE(2), 1);
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256);
  [16, 24, 32, 48, 256].forEach((size) => assert.ok(sizes.includes(size), `thiếu cỡ ${size}`));
});
