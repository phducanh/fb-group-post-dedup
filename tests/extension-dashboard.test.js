'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildDashboard, assetsOf, SOURCE, TARGET } = require('../scripts/build-dashboard.js');
const links = require('../desktop/lib/external-links.js');
const { buildCsv, sampleReport, sortSamples, csvField } = require('../desktop/ui/exports.js');

const ROOT = path.join(__dirname, '..');
const plain = (value) => JSON.parse(JSON.stringify(value));

test('dashboard.html is regenerated from desktop/ui/index.html', () => {
  const expected = buildDashboard(fs.readFileSync(SOURCE, 'utf8'));
  assert.equal(fs.readFileSync(TARGET, 'utf8'), expected, 'chạy: node scripts/build-dashboard.js');
});

test('every file the extension dashboard loads exists, with desktopApp defined before the UI scripts', () => {
  const html = fs.readFileSync(TARGET, 'utf8');
  const assets = assetsOf(html);
  assets.forEach((file) => assert.ok(fs.existsSync(path.join(ROOT, file)), `thiếu ${file}`));
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(scripts.slice(0, 2), ['desktop/lib/external-links.js', 'extension-app.js']);
  assert.ok(scripts.indexOf('extension-app.js') < scripts.indexOf('desktop/ui/store.js'));
  assert.ok(assets.includes('extension-app.css'));
});

test('popup and background open the shared dashboard instead of the old list page', () => {
  ['popup.js', 'background.js'].forEach((file) => {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(source, /getURL\('dashboard\.html'\)/, file);
    assert.doesNotMatch(source, /auctions\.html/, file);
  });
});

function loadExtensionApp() {
  const opened = [];
  const notifications = [];
  const classes = new Set();
  const document = {
    documentElement: { dataset: {} },
    body: { classList: { add: (name) => classes.add(name) } },
    addEventListener: () => {},
  };
  const chrome = {
    tabs: { create: async (options) => opened.push(options) },
    notifications: { create: async (id, options) => notifications.push({ id, ...options }) },
    runtime: { getURL: (file) => `chrome-extension://id/${file}` },
  };
  const context = vm.createContext({ document, chrome, window: {}, console, setTimeout, ExternalLinks: links });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'extension-app.js'), 'utf8'), context);
  return { app: context.desktopApp, opened, notifications, document, classes };
}

test('extension desktopApp hides app-only features through capabilities', async () => {
  const { app, document, classes } = loadExtensionApp();
  const state = plain(await app.getState());
  assert.equal(state.platform, 'extension');
  assert.equal(state.loggedIn, true, 'dùng phiên Facebook của Chrome');
  ['facebookLogin', 'comment', 'autoBackup', 'backupFolder', 'browserShops', 'sweepWindow'].forEach((name) => assert.equal(state.capabilities[name], false, name));
  assert.equal(state.capabilities.block, undefined, 'chặn người trả cao nhất vẫn dùng được');
  assert.equal(app.yahooScan, undefined, 'Săn robo không có trong extension');
  assert.equal(app.listBrowsers, undefined);
  assert.equal(document.documentElement.dataset.platform, 'extension');
  assert.ok(classes.has('no-vibrancy'));
  await assert.rejects(app.setPref('openAtLogin', true));
});

test('extension desktopApp only opens Facebook and marketplace links in a new tab', async () => {
  const { app, opened } = loadExtensionApp();
  await app.openExternal('https://www.facebook.com/groups/1/posts/2/');
  await app.openExternal('https://page.auctions.yahoo.co.jp/jp/auction/x123');
  await assert.rejects(app.openExternal('https://evil.example/'));
  await assert.rejects(app.openExternal('javascript:alert(1)'));
  await app.openLogin();
  assert.deepEqual(plain(opened).map((item) => item.url), [
    'https://www.facebook.com/groups/1/posts/2/',
    'https://page.auctions.yahoo.co.jp/jp/auction/x123',
    'https://www.facebook.com/',
  ]);
});

test('extension test notification uses chrome.notifications with the extension icon', async () => {
  const { app, notifications } = loadExtensionApp();
  await app.testNotification();
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].iconUrl, 'chrome-extension://id/icons/icon128.png');
});

test('Android opens the same marketplace links as the desktop app', () => {
  const kotlin = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/vn/daugia/tracker/AppChannels.kt'), 'utf8');
  const block = kotlin.match(/SHOP_URLS = listOf\(([\s\S]*?)\n\)/)[1];
  // Chuỗi Kotlin "\\." = regex \. ; JS /\./ có source \. — so cùng dạng sau khi bỏ "^" , ".*" và dấu "/" thoát.
  const kotlinPatterns = [...block.matchAll(/Regex\("(.+?)"\)/g)].map((match) => match[1].replace(/\\\\/g, '\\').replace(/\.\*$/, ''));
  const jsPatterns = links.SHOP_URLS.map((pattern) => pattern.source.replace(/\\\//g, '/'));
  assert.deepEqual(kotlinPatterns, jsPatterns);
});

const NOW = new Date(2026, 11, 5, 20, 0).getTime();

test('buildCsv sorts by deadline, quotes fields and writes lots as S1 / S2', () => {
  const csv = buildCsv([
    { key: 'a', title: 'Không hạn', product: 'Món, có phẩy', url: 'u1', groupKey: 'g' },
    { key: 'b', title: 'Bài "hot"', deadlineAt: NOW + 1000, lots: { 2: { highestBid: 30000 }, 1: { highestBid: 50000 } }, groupName: 'Nhóm', url: 'u2' },
  ]);
  const [header, first, second] = csv.replace(/^\uFEFF/, '').split('\n');
  assert.ok(csv.startsWith('\uFEFF'), 'BOM cho Excel');
  assert.match(header, /^Kết thúc,Ước lượng,Giá cao nhất/);
  assert.match(first, /S1 50000; S2 30000/);
  assert.match(first, /"Bài ""hot"""/);
  assert.match(second, /"Món, có phẩy"/);
  assert.equal(csvField(null), '');
});

test('sampleReport lists newest samples first with what is missing and the raw text', () => {
  const samples = {
    old: { key: 'old', title: 'Cũ', url: 'https://x/1', text: 'nội dung cũ', capturedAt: 1, commentCount: 2, unreadComments: [] },
    new: { key: 'new', title: '', url: 'https://x/2', text: 'nội dung mới', capturedAt: 2, commentCount: 0, unreadComments: ['ai 2 củ'] },
  };
  assert.deepEqual(sortSamples(samples).map((sample) => sample.key), ['new', 'old']);
  const report = sampleReport(sortSamples(samples), {});
  assert.ok(report.indexOf('nội dung mới') < report.indexOf('nội dung cũ'));
  assert.match(report, /=== \(không có tiêu đề\)/);
  assert.match(report, /Thiếu: .*1 comment chưa đọc được/);
  assert.match(report, /--- Comment có số chưa đọc được:\n- ai 2 củ/);
});
