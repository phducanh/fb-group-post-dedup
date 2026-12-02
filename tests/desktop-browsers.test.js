'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowsers, WEB_SCHEMES } = require('../desktop/lib/browsers.js');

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
