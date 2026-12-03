'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEV_DATA_DIR, devSafeData, seedDevData, blockAutoSweep } = require('../desktop/lib/dev-mode.js');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dedup-dev-'));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

const RELEASE_DATA = {
  local: { auctions: { 'g:1': { postId: '1' } } },
  sync: { auctionBackgroundSweep: 'all', auctionGhSync: { enabled: true, repo: 'me/data' }, auctionPace: 'normal' },
};

test('the dev build uses its own data folder, separate from the release build', () => {
  assert.equal(DEV_DATA_DIR, 'Dau Gia Tracker (Dev)');
});

test('devSafeData turns off background sweep and GitHub sync but keeps everything else, without mutating input', () => {
  const input = structuredClone(RELEASE_DATA);

  const safe = devSafeData(input);

  assert.equal(safe.sync.auctionBackgroundSweep, 'off');
  assert.deepEqual(safe.sync.auctionGhSync, { enabled: false, repo: 'me/data' });
  assert.equal(safe.sync.auctionPace, 'normal');
  assert.deepEqual(safe.local, RELEASE_DATA.local);
  assert.deepEqual(input, RELEASE_DATA);
});

test('devSafeData leaves GitHub sync absent when it was never set up', () => {
  const safe = devSafeData({ local: {}, sync: {} });

  assert.equal('auctionGhSync' in safe.sync, false);
  assert.equal(safe.sync.auctionBackgroundSweep, 'off');
});

test('seedDevData copies release data on the first dev run with background work turned off', () => {
  const dir = tempDir();
  const from = path.join(dir, 'release', 'data.json');
  const to = path.join(dir, 'dev', 'data.json');
  writeJson(from, RELEASE_DATA);

  const result = seedDevData({ from, to });

  assert.equal(result, 'seeded');
  const copied = JSON.parse(fs.readFileSync(to, 'utf8'));
  assert.deepEqual(copied.local, RELEASE_DATA.local);
  assert.equal(copied.sync.auctionBackgroundSweep, 'off');
  assert.equal(copied.sync.auctionGhSync.enabled, false);
});

test('seedDevData never overwrites existing dev data', () => {
  const dir = tempDir();
  const from = path.join(dir, 'release', 'data.json');
  const to = path.join(dir, 'dev', 'data.json');
  writeJson(from, RELEASE_DATA);
  writeJson(to, { local: { mine: true }, sync: {} });

  assert.equal(seedDevData({ from, to }), 'exists');
  assert.deepEqual(JSON.parse(fs.readFileSync(to, 'utf8')).local, { mine: true });
});

test('seedDevData does nothing when there is no release data yet', () => {
  const dir = tempDir();
  const to = path.join(dir, 'dev', 'data.json');

  assert.equal(seedDevData({ from: path.join(dir, 'missing.json'), to }), 'no-source');
  assert.equal(fs.existsSync(to), false);
});

test('seedDevData skips an unreadable release file instead of crashing the app', () => {
  const dir = tempDir();
  const from = path.join(dir, 'release', 'data.json');
  const to = path.join(dir, 'dev', 'data.json');
  fs.mkdirSync(path.dirname(from), { recursive: true });
  fs.writeFileSync(from, '{not json');

  assert.equal(seedDevData({ from, to }), 'unreadable');
  assert.equal(fs.existsSync(to), false);
});

test('blockAutoSweep refuses automatic sweeps but still lets manual sweeps through', async () => {
  const calls = [];
  const context = { AuctionSweep: { start: async (options) => { calls.push(options); return { ok: true, running: true }; }, stop: () => 'stop' } };

  blockAutoSweep(context);
  const auto = await context.AuctionSweep.start({ force: true, auto: true });
  const manual = await context.AuctionSweep.start({ force: true });

  assert.deepEqual(auto, { ok: true, skipped: true, reason: 'dev' });
  assert.equal(manual.running, true);
  assert.deepEqual(calls, [{ force: true }]);
  assert.equal(context.AuctionSweep.stop(), 'stop');
});
