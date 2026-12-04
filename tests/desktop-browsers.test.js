'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowsers, WEB_SCHEMES, exeOf } = require('../desktop/lib/browsers.js');

const APPS = {
  '/Applications': ['Safari.app', 'Notes.app', 'Chat.app', 'Google Chrome.app', 'Readme.txt'],
  '/Users/me/Applications': ['Firefox.app'],
};

const PLISTS = {
  '/Applications/Safari.app': { CFBundleName: 'Safari', CFBundleURLTypes: [{ CFBundleURLSchemes: ['http', 'https'] }], CFBundleDocumentTypes: [{ CFBundleTypeExtensions: ['html', 'htm'] }] },
  '/Applications/Notes.app': { CFBundleName: 'Notes', CFBundleURLTypes: [{ CFBundleURLSchemes: ['notes'] }] },
  '/Applications/Google Chrome.app': { CFBundleDisplayName: 'Google Chrome', CFBundleName: 'Chrome', CFBundleURLTypes: [{ CFBundleURLSchemes: ['HTTPS', 'ftp'] }], CFBundleDocumentTypes: [{ LSItemContentTypes: ['public.html'] }] },
  '/Users/me/Applications/Firefox.app': { CFBundleURLTypes: [{ CFBundleURLSchemes: ['http'] }], CFBundleDocumentTypes: [{ LSItemContentTypes: ['public.html'] }] },
  '/Applications/Chat.app': { CFBundleName: 'Chat', CFBundleURLTypes: [{ CFBundleURLSchemes: ['https'] }] },
};

function make(overrides = {}) {
  const calls = { run: [] };
  const browsers = createBrowsers({
    platform: 'darwin',
    dirs: ['/Applications', '/Users/me/Applications', '/missing'],
    readdir: async (dir) => {
      if (!APPS[dir]) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return APPS[dir];
    },
    readInfo: async (appPath) => {
      if (!PLISTS[appPath]) throw new Error('no plist');
      return PLISTS[appPath];
    },
    run: async (command, args) => {
      calls.run.push([command, ...args]);
    },
    ...overrides,
  });
  return { browsers, calls };
}

test('lists only apps that open web links and HTML files (not apps that just handle a https link), sorted by name', async () => {
  const { browsers } = make();
  assert.deepEqual(await browsers.list(), [
    { name: 'Firefox', path: '/Users/me/Applications/Firefox.app' },
    { name: 'Google Chrome', path: '/Applications/Google Chrome.app' },
    { name: 'Safari', path: '/Applications/Safari.app' },
  ]);
  assert.ok(WEB_SCHEMES.includes('https'));
});

test('skips a folder or an app it cannot read instead of failing the whole list', async () => {
  const { browsers } = make({
    readInfo: async (appPath) => {
      if (appPath.includes('Safari')) throw new Error('broken');
      return PLISTS[appPath];
    },
  });
  assert.deepEqual((await browsers.list()).map((item) => item.name), ['Firefox', 'Google Chrome']);
});

test('the list is read once and reused until refreshed', async () => {
  let reads = 0;
  const { browsers } = make({
    readdir: async (dir) => {
      reads += 1;
      return APPS[dir] || [];
    },
  });
  await browsers.list();
  await browsers.list();
  assert.equal(reads, 3);
  await browsers.list({ refresh: true });
  assert.equal(reads, 6);
});

test('opens a link with `open -a <app> <url>` for a listed browser only', async () => {
  const { browsers, calls } = make();
  await browsers.open('/Applications/Safari.app', 'https://www.facebook.com/groups/1/posts/2/');
  assert.deepEqual(calls.run, [['open', '-a', '/Applications/Safari.app', 'https://www.facebook.com/groups/1/posts/2/']]);
  await assert.rejects(() => browsers.open('/Applications/Notes.app', 'https://www.facebook.com/'), /không có trong danh sách/);
  await assert.rejects(() => browsers.open('/bin/sh', 'https://www.facebook.com/'), /không có trong danh sách/);
  assert.equal(calls.run.length, 1);
});

test('isKnown accepts the empty default and listed browsers only', async () => {
  const { browsers } = make();
  assert.equal(await browsers.isKnown(''), true);
  assert.equal(await browsers.isKnown('/Applications/Safari.app'), true);
  assert.equal(await browsers.isKnown('/Applications/Notes.app'), false);
  assert.equal(await browsers.isKnown(42), false);
});

// --- Windows: đọc registry Clients\StartMenuInternet ---

// Viết đường dẫn bằng "/" cho dễ đọc, đổi sang "\" của Windows.
const win = (value) => value.replace(/\//g, '\\');
const COCCOC = win('C:/Program Files/CocCoc/Browser/Application/browser.exe');
const CHROME = win('C:/Program Files/Google/Chrome/Application/chrome.exe');
const EDGE = win('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');

const REGISTRY = [
  { key: 'CocCoc', label: 'Cốc Cốc', appName: 'Cốc Cốc', command: `"${COCCOC}"`, http: true },
  { key: 'Google Chrome', label: 'Google Chrome', appName: 'Google Chrome', command: `"${CHROME}"`, http: true },
  { key: 'Microsoft Edge', label: 'Microsoft Edge', appName: win('@C:/x/msedge.exe,-100'), command: `"${EDGE}" --single-argument`, http: true },
  { key: 'IEXPLORE.EXE', label: 'Internet Explorer', appName: null, command: null, http: false },
  { key: 'Mail', label: 'Mail', appName: 'Mail', command: win('C:/Mail/mail.exe'), http: false },
  { key: 'Gone', label: 'Gone', appName: 'Gone', command: win('C:/Gone/gone.exe'), http: true },
  { key: 'CocCoc', label: 'Cốc Cốc', appName: 'Cốc Cốc', command: `"${COCCOC.toLowerCase()}"`, http: true },
];

function makeWindows(overrides = {}) {
  const calls = { launch: [] };
  const browsers = createBrowsers({
    platform: 'win32',
    readRegistry: async () => REGISTRY,
    access: async (file) => {
      if (/gone/i.test(file)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    },
    launch: async (exe, args) => {
      calls.launch.push([exe, ...args]);
    },
    ...overrides,
  });
  return { browsers, calls };
}

test('Windows: lists registered browsers that handle http(s) and still exist, once each, with readable names', async () => {
  const { browsers } = makeWindows();
  assert.deepEqual(await browsers.list(), [
    { name: 'Cốc Cốc', path: COCCOC },
    { name: 'Google Chrome', path: CHROME },
    { name: 'Microsoft Edge', path: EDGE },
  ]);
});

test('Windows: opens a link by launching the browser exe, matching the path case-insensitively', async () => {
  const { browsers, calls } = makeWindows();
  const url = 'https://www.facebook.com/groups/1/posts/2/';
  await browsers.open(CHROME.toLowerCase(), url);
  assert.deepEqual(calls.launch, [[CHROME.toLowerCase(), url]]);
  await assert.rejects(() => browsers.open(win('C:/Windows/System32/cmd.exe'), url), /không có trong danh sách/);
  await assert.rejects(() => browsers.open(CHROME, '--remote-debugging-port=9222'), /http/);
  assert.equal(calls.launch.length, 1);
});

test('Windows: a registry read failure gives an error that is retried on the next list', async () => {
  let fail = true;
  const { browsers } = makeWindows({
    readRegistry: async () => {
      if (fail) throw new Error('powershell missing');
      return REGISTRY;
    },
  });
  await assert.rejects(() => browsers.list(), /powershell/);
  fail = false;
  assert.equal((await browsers.list()).length, 3);
  assert.equal(await browsers.isKnown(''), true);
});

test('exeOf reads the exe path from quoted and bare commands', () => {
  assert.equal(exeOf(`"${win('C:/A B/x.exe')}" --flag "%1"`), win('C:/A B/x.exe'));
  assert.equal(exeOf(win('C:/A/x.EXE -url')), win('C:/A/x.EXE'));
  assert.equal(exeOf(''), '');
  assert.equal(exeOf(null), '');
});
