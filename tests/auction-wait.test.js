'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { settle } = require('../auction-wait.js');

const ROOT = path.join(__dirname, '..');

// Đồng hồ giả: sleep chỉ cộng giờ, nên test chạy ngay và đo được đã chờ bao lâu.
function fakeClock() {
  let time = 0;
  return { now: () => time, sleep: async (ms) => { time += ms; } };
}

const options = (clock, patch) => ({ maxMs: 1500, quietMs: 500, signature: () => 'same', ...clock, ...patch });

test('settle moves on once the page has been quiet long enough', async () => {
  const clock = fakeClock();

  const settled = await settle(options(clock));

  assert.equal(settled, true);
  assert.equal(clock.now(), 500);
});

test('settle restarts the quiet period every time the page changes', async () => {
  const clock = fakeClock();

  await settle(options(clock, { signature: () => Math.min(clock.now(), 700) }));

  assert.equal(clock.now(), 1200);
});

test('settle keeps waiting while the page is still loading', async () => {
  const clock = fakeClock();

  await settle(options(clock, { isBusy: () => clock.now() < 800 }));

  assert.equal(clock.now(), 1200);
});

test('settle waits for the expected content even when the page is quiet', async () => {
  const clock = fakeClock();

  await settle(options(clock, { isReady: () => clock.now() >= 900 }));

  assert.equal(clock.now(), 900);
});

test('settle never waits longer than the maximum', async () => {
  const clock = fakeClock();

  const settled = await settle(options(clock, { isReady: () => false }));

  assert.equal(settled, false);
  assert.equal(clock.now(), 1500);
});

test('settle returns at once when there is something to act on', async () => {
  const clock = fakeClock();

  await settle(options(clock, { maxMs: 4500, quietMs: 2000, isDone: () => clock.now() >= 300 }));

  assert.equal(clock.now(), 300);
});

test('every place that loads the reader loads auction-wait.js before it', () => {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const manifest = JSON.parse(read('manifest.json')).content_scripts.flatMap((entry) => entry.js);
  const android = read('android/app/src/main/java/vn/daugia/tracker/PageScripts.kt').match(/contentScripts = listOf\(([^)]+)\)/)[1];
  const preload = read('desktop/preload-facebook.js');

  assert.ok(manifest.indexOf('auction-wait.js') >= 0 && manifest.indexOf('auction-wait.js') < manifest.indexOf('auction.js'));
  assert.ok(android.indexOf('"auction-wait.js"') >= 0 && android.indexOf('"auction-wait.js"') < android.indexOf('"auction.js"'));
  assert.ok(preload.indexOf("'auction-wait.js'") >= 0 && preload.indexOf("'auction-wait.js'") < preload.indexOf("'auction.js'"));
  assert.ok(require('../desktop/ext-files.js').includes('auction-wait.js'));
  assert.match(read('scripts/package.sh'), /^\s*auction-wait\.js$/m);
});
