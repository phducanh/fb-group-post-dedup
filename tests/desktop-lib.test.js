'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStorage } = require('../desktop/lib/storage.js');
const { createAlarms } = require('../desktop/lib/alarms.js');
const { createChrome } = require('../desktop/lib/chrome-shim.js');
const { startBackground } = require('../desktop/lib/background-host.js');
const { blockAutoSweep } = require('../desktop/lib/dev-mode.js');

const EXT_ROOT = path.join(__dirname, '..');
const plain = (value) => JSON.parse(JSON.stringify(value));

function tempFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dedup-desktop-')), 'data.json');
}

function manualTimers() {
  const tasks = new Map();
  let nextId = 1;
  return {
    schedule: (fn, ms) => {
      tasks.set(nextId, { fn, ms });
      return nextId++;
    },
    cancel: (id) => tasks.delete(id),
    pending: () => [...tasks.values()],
    runAll() {
      const due = [...tasks.entries()];
      due.forEach(([id, task]) => {
        tasks.delete(id);
        task.fn();
      });
    },
  };
}

test('storage keeps areas separate, copies values and reports changes', () => {
  const changes = [];
  const storage = createStorage({ file: tempFile(), onChanged: (change, area) => changes.push([area, plain(change)]) });
  const local = storage.area('local');
  const original = { list: [1] };
  local.set({ a: original });
  original.list.push(2);

  assert.deepEqual(local.get('a'), { a: { list: [1] } });
  assert.deepEqual(local.get(['a', 'missing']), { a: { list: [1] } });
  assert.deepEqual(local.get({ a: 0, b: 5 }), { a: { list: [1] }, b: 5 });
  assert.deepEqual(storage.area('sync').get(null), {});
  assert.deepEqual(changes[0], ['local', { a: { newValue: { list: [1] } } }]);

  local.remove('a');
  assert.deepEqual(local.get(null), {});
  assert.equal(changes[1][1].a.oldValue.list[0], 1);
});

test('storage persists local and sync to disk but not session, and flush writes immediately', () => {
  const file = tempFile();
  const timers = manualTimers();
  const storage = createStorage({ file, schedule: timers.schedule, cancel: timers.cancel });
  storage.area('local').set({ auctions: { x: 1 } });
  storage.area('sync').set({ auctionGroups: ['1'] });
  storage.area('session').set({ temp: true });
  assert.equal(fs.existsSync(file), false);
  assert.equal(timers.pending().length, 1);

  storage.flush();
  const reopened = createStorage({ file });
  assert.deepEqual(reopened.area('local').get(null), { auctions: { x: 1 } });
  assert.deepEqual(reopened.area('sync').get(null), { auctionGroups: ['1'] });
  assert.deepEqual(reopened.area('session').get(null), {});
});

test('a corrupt data file is set aside, not overwritten silently', () => {
  const file = tempFile();
  fs.writeFileSync(file, '{broken');
  const storage = createStorage({ file });

  assert.deepEqual(storage.area('local').get(null), {});
  const siblings = fs.readdirSync(path.dirname(file));
  assert.ok(siblings.some((name) => name.startsWith('data.json.corrupt-')));
});

test('alarms fire once, repeat when periodic, and can be cleared', () => {
  const timers = manualTimers();
  const alarms = createAlarms({ schedule: timers.schedule, cancel: timers.cancel, now: () => 1000 });
  const fired = [];
  alarms.onAlarm.addListener((alarm) => fired.push(alarm.name));

  alarms.create('once', { delayInMinutes: 4 });
  alarms.create('every', { periodInMinutes: 1 });
  assert.deepEqual(alarms.get('every'), { name: 'every', scheduledTime: 61000, periodInMinutes: 1 });
  assert.deepEqual(timers.pending().map((task) => task.ms).sort((a, b) => a - b), [60000, 240000]);

  timers.runAll();
  assert.deepEqual(fired.sort(), ['every', 'once']);
  assert.equal(alarms.get('once'), undefined);
  assert.ok(alarms.get('every'));

  assert.equal(alarms.clear('every'), true);
  assert.equal(alarms.get('every'), undefined);
  assert.equal(alarms.clear('every'), false);
});

function buildHost() {
  const calls = { windows: [], navigated: [], sent: [], notified: [], opened: [], errors: [], removedWindows: [] };
  const host = {
    createWindow: (options) => {
      calls.windows.push(options);
      return { id: 500, tabs: [{ id: 501 }] };
    },
    removeWindow: (id) => calls.removedWindows.push(id),
    navigateTab: (tabId, url) => calls.navigated.push([tabId, url]),
    sendToTab: async (tabId, message) => {
      calls.sent.push([tabId, message]);
      return { ok: true };
    },
    notify: (id, options) => calls.notified.push({ id, ...options }),
    clearNotification: () => {},
    openUrl: (url) => calls.opened.push(url),
    getURL: (file) => `app://${file}`,
    onError: (error) => calls.errors.push(error),
  };
  return { host, calls };
}

function bootBackground() {
  const timers = manualTimers();
  const storage = createStorage({ file: tempFile(), schedule: timers.schedule, cancel: timers.cancel });
  const alarms = createAlarms({ schedule: timers.schedule, cancel: timers.cancel });
  const { host, calls } = buildHost();
  const { chrome, dispatch } = createChrome({ storage, alarms, host });
  const context = startBackground({ extRoot: EXT_ROOT, chrome });
  return { storage, dispatch, calls, timers, context };
}

test('shim: callback and promise styles of storage both work', async () => {
  const { storage } = bootBackground();
  const { chrome } = createChrome({ storage, alarms: createAlarms(), host: buildHost().host });

  await chrome.storage.local.set({ a: 1 });
  assert.deepEqual(await chrome.storage.local.get('a'), { a: 1 });
  const viaCallback = await new Promise((resolve) => chrome.storage.local.get(['a'], resolve));
  assert.deepEqual(viaCallback, { a: 1 });
});

test('the real background.js can sync with GitHub: the globals it needs exist and a bad setup is reported', async () => {
  const { dispatch, storage, context } = bootBackground();
  ['TextEncoder', 'TextDecoder', 'atob', 'btoa', 'fetch'].forEach((name) => assert.equal(typeof context[name], 'function', name));

  const idle = await dispatch.message({ type: 'ghSyncNow' }, {});
  assert.equal(idle.ok, true);
  assert.equal(idle.skipped, true);

  storage.area('sync').set({ auctionGhSync: { enabled: true, repo: 'not a repo' }, auctionGhToken: 'x' });
  const reply = await dispatch.message({ type: 'ghSyncNow' }, {});
  assert.equal(reply.ok, false);
  assert.match(reply.error, /Repo/);
  assert.match(storage.area('local').get(['auctionGhSyncStatus']).auctionGhSyncStatus.lastError, /Repo/);
});

test('the real background.js runs: a sweep message opens a window and the page load triggers the first step', async () => {
  const { dispatch, calls, storage } = bootBackground();
  // Đợi bước khởi động (bổ sung nhóm mặc định mới) chạy xong rồi mới lưu danh sách một nhóm.
  await new Promise((resolve) => setImmediate(resolve));
  storage.area('sync').set({ auctionGroups: ['316605308060947'] });

  const reply = await dispatch.message({ type: 'startAuctionSweep', force: true }, {});
  assert.equal(reply.running, true);
  assert.equal(calls.windows.length, 1);
  assert.equal(calls.windows[0].url, 'https://www.facebook.com/groups/316605308060947/?sorting_setting=CHRONOLOGICAL');

  await dispatch.tabUpdated(501, { status: 'complete' });
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.sent[0][0], 501);
  assert.equal(calls.sent[0][1].type, 'auctionSweepRun');

  await dispatch.message({ type: 'auctionSweepStepDone', report: { postRoots: 3, seen: 1 } }, { tab: { id: 501 } });
  assert.deepEqual(calls.removedWindows, [500]);
  assert.equal(storage.area('local').get('auctionSweepStatus').auctionSweepStatus.result, 'done');
  assert.deepEqual(calls.errors, []);
});

test('the monitor alarm is registered on startup and a due reminder becomes a native notification', async () => {
  const { dispatch, calls, storage, timers } = bootBackground();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(timers.pending().some((task) => task.ms === 60000));

  const key = '316605308060947:1';
  storage.area('local').set({
    auctions: {
      [key]: {
        key,
        groupKey: '316605308060947',
        postId: '1',
        url: 'https://www.facebook.com/groups/316605308060947/posts/1/',
        product: 'Sony A7',
        deadlineAt: Date.now() + 5 * 60 * 1000,
        updatedAt: Date.now(),
      },
    },
    auctionWatch: { [key]: { addedAt: Date.now() } },
  });
  timers.runAll();
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.ok(calls.notified.some((item) => /Còn \d+ phút/.test(item.title) && item.message === 'Sony A7'));
  assert.ok(dispatch);
});

async function tickWithBackgroundSweepOn({ isDev }) {
  const { calls, storage, timers, context } = bootBackground();
  // Auto sweeps probe the network first: answer locally instead of touching the internet.
  context.fetch = async () => ({ ok: true });
  if (isDev) blockAutoSweep(context);
  storage.area('sync').set({ auctionGroups: ['316605308060947'], auctionBackgroundSweep: 'all', auctionQuietHours: { enabled: false } });
  await new Promise((resolve) => setImmediate(resolve));
  timers.pending().filter((task) => task.ms === 60000).forEach((task) => task.fn());
  await new Promise((resolve) => setTimeout(resolve, 50));
  return calls.windows.length;
}

test('background sweep opens a sweep window in release, but the dev build blocks it', async () => {
  assert.equal(await tickWithBackgroundSweepOn({ isDev: false }), 1);
  assert.equal(await tickWithBackgroundSweepOn({ isDev: true }), 0);
});
