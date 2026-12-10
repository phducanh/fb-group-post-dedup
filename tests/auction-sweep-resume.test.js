'use strict';

// Thoát app giữa lượt quét: mở lại vẫn quét tiếp được từ bước đang dở.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers/load-background');
const { createHost } = require('../desktop/lib/host-electron.js');

const SWEEP_TAB = 501;
const GROUP_B = '426208205081';
const RESUME_KEY = 'auctionSweepResume';
const CHECKPOINT_KEY = 'auctionSweepCheckpoint';

const pageLoaded = (env) => env.state.onUpdated(SWEEP_TAB, { status: 'complete' });
const stepDone = (env) => env.send({ type: 'auctionSweepStepDone' }, SWEEP_TAB);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Mở lại app: bộ nhớ (storage.session) mất, dữ liệu trên đĩa (storage.local) còn.
async function restart(env) {
  const next = loadBackground({ local: structuredClone(env.state.local) });
  await settle();
  return next;
}

// Quét xong nhóm A, đang quét dở nhóm B.
async function midSweep(message = {}) {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep', ...message });
  await pageLoaded(env);
  await stepDone(env);
  return env;
}

test('a sweep cut off by quitting the app can be resumed after restart', async () => {
  const env = await restart(await midSweep());

  const status = env.state.local.auctionSweepStatus;
  assert.equal(status.running, false);
  assert.equal(status.canResume, true);

  assert.equal((await env.send({ type: 'resumeAuctionSweep' })).running, true);
  assert.match(env.state.windows.at(-1).url, new RegExp(`/groups/${GROUP_B}/`));
  assert.equal(env.state.store.auctionSweep.index, 1);
});

test('quitting again after resuming still keeps the unfinished step', async () => {
  const resumed = await restart(await midSweep());
  await resumed.send({ type: 'resumeAuctionSweep' });

  const env = await restart(resumed);

  assert.equal(env.state.local.auctionSweepStatus.canResume, true);
  assert.equal(env.state.local[RESUME_KEY].index, 1);
});

test('a sweep the user stopped can be resumed from the unfinished step', async () => {
  const env = await midSweep();
  await env.send({ type: 'stopAuctionSweep' });

  assert.equal(env.state.local.auctionSweepStatus.canResume, true);

  assert.equal((await env.send({ type: 'resumeAuctionSweep' })).running, true);
  assert.equal(env.state.store.auctionSweep.index, 1);
});

test('closing the sweep window leaves the sweep resumable', async () => {
  const env = await midSweep();
  await env.context.AuctionSweep.onWindowRemoved(env.state.store.auctionSweep.windowId);

  assert.equal(env.state.local.auctionSweepStatus.canResume, true);
  assert.equal(env.state.local[RESUME_KEY].index, 1);
});

test('a sweep that finished is not offered again', async () => {
  const finished = await midSweep();
  await pageLoaded(finished);
  await stepDone(finished);

  const env = await restart(finished);

  assert.equal(env.state.local[CHECKPOINT_KEY], undefined);
  assert.equal(env.state.local[RESUME_KEY], undefined);
  assert.equal(env.state.local.auctionSweepStatus.canResume, undefined);
});

test('a cut-off partial sweep does not replace an unfinished full one', async () => {
  const full = await restart(await midSweep());
  await full.send({ type: 'startAuctionSweep', force: true, groups: [GROUP_B] });

  const env = await restart(full);

  assert.equal(env.state.local[RESUME_KEY].partial, false);
  assert.equal(env.state.local[RESUME_KEY].index, 1);
});

// Electron giả đủ để mở một cửa sổ quét rồi đóng nó.
function openSweepWindow({ isQuitting }) {
  const removed = [];
  let close = null;
  class FakeWindow {
    constructor() {
      this.webContents = { id: 7, setUserAgent() {}, setWindowOpenHandler() {}, on() {} };
    }
    on(event, listener) {
      if (event === 'closed') close = listener;
    }
    loadURL() {
      return Promise.resolve();
    }
  }
  const electron = {
    BrowserWindow: FakeWindow,
    ipcMain: { on() {} },
    session: { fromPartition: () => ({ setUserAgent() {}, setPermissionRequestHandler() {} }) },
  };
  const { host } = createHost({
    electron,
    extRoot: '/tmp/ext',
    getPrefs: () => ({ showSweepWindow: false }),
    getDispatch: () => ({ windowRemoved: (id) => removed.push(id) }),
    log() {},
    isQuitting,
  });
  host.createWindow({ url: 'https://www.facebook.com/' });
  close();
  return removed;
}

test('closing windows while the app quits is not treated as the user stopping the sweep', () => {
  assert.deepEqual(openSweepWindow({ isQuitting: () => true }), []);
  assert.deepEqual(openSweepWindow({ isQuitting: () => false }), [7]);
});
