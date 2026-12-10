'use strict';

// Mất mạng giữa lượt quét: tạm dừng ở bước đang dở, có mạng lại thì quét lại đúng bước đó.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, plain } = require('./helpers/load-background');

const SWEEP_TAB = 501;
const GROUP_A = '316605308060947';
const GROUP_B = '426208205081';
const OFFLINE_ALARM = 'auctionSweepOffline';
const WATCHDOG_ALARM = 'auctionSweepWatchdog';

// net.online: trạng thái mạng; net.plan: kết quả cho các lần thử mạng kế tiếp (dùng trước net.online).
function loadWithNetwork(options = {}) {
  const net = { online: true, plan: [] };
  const fetch = async () => {
    const isUp = net.plan.length > 0 ? net.plan.shift() : net.online;
    if (!isUp) throw new TypeError('fetch failed');
    return {};
  };
  return { ...loadBackground({ ...options, fetch }), net };
}

function post(postId) {
  return {
    key: `${GROUP_A}:${postId}`,
    groupKey: GROUP_A,
    postId,
    url: `https://www.facebook.com/groups/${GROUP_A}/posts/${postId}/`,
    updatedAt: Date.now(),
    deadlineAt: Date.now() + 60 * 60 * 1000,
  };
}

const pageLoaded = (env, info = {}) => env.state.onUpdated(SWEEP_TAB, { status: 'complete', ...info });
const stepDone = (env, message = {}) => env.send({ type: 'auctionSweepStepDone', ...message }, SWEEP_TAB);
const lastUrl = (env) => env.state.updated.at(-1)[1].url;
const groupUrl = (group) => new RegExp(`/groups/${group}/`);

async function pausedMidStep() {
  const env = loadWithNetwork();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  env.net.online = false;
  await stepDone(env);
  return env;
}

test('losing the network mid-step pauses the sweep instead of skipping the step', async () => {
  const env = await pausedMidStep();

  const status = env.state.local.auctionSweepStatus;
  assert.equal(status.running, true);
  assert.equal(status.offline, true);
  assert.match(status.phase, /Mất mạng/);
  assert.match(status.log.at(-1).reason, /mất mạng/);
  assert.equal(env.state.updated.length, 0, 'không sang bước sau');
  assert.deepEqual(plain(env.state.alarms.at(-1)), [OFFLINE_ALARM, { delayInMinutes: 0.5 }]);
});

test('when the network comes back the same step is reopened and run again', async () => {
  const env = await pausedMidStep();

  // Vẫn mất mạng: hẹn kiểm tra tiếp, chưa mở lại trang.
  await env.state.onAlarm({ name: OFFLINE_ALARM });
  assert.equal(env.state.updated.length, 0);
  assert.equal(env.state.alarms.filter(([name]) => name === OFFLINE_ALARM).length, 2);

  env.net.online = true;
  await env.state.onAlarm({ name: OFFLINE_ALARM });
  assert.match(lastUrl(env), groupUrl(GROUP_A));
  assert.equal(env.state.local.auctionSweepStatus.offline, undefined);

  const sentBefore = env.state.sent.length;
  await pageLoaded(env);
  assert.equal(env.state.sent.length, sentBefore + 1);
  assert.equal(env.state.sent.at(-1)[1].group, GROUP_A);
  await stepDone(env);
  assert.match(lastUrl(env), groupUrl(GROUP_B));
});

test('a late step report or page load while waiting for the network is ignored', async () => {
  const env = await pausedMidStep();
  const logLength = env.state.local.auctionSweepStatus.log.length;
  const sentBefore = env.state.sent.length;

  env.net.online = true;
  await stepDone(env);
  await pageLoaded(env);

  assert.equal(env.state.updated.length, 0);
  assert.equal(env.state.sent.length, sentBefore);
  assert.equal(env.state.local.auctionSweepStatus.log.length, logLength);
  assert.equal(env.state.store.auctionSweep.paused, true);
});

test('a post step that fails offline is not marked unavailable', async () => {
  const env = loadWithNetwork({ local: { auctions: { [post('1').key]: post('1') } } });
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  env.net.online = false;
  await stepDone(env, { unavailable: true });

  assert.equal(env.state.local.auctions[post('1').key].unavailable, undefined);
  assert.equal(env.state.local.auctionSweepStatus.offline, true);
});

test('the network dropping between steps waits before opening the next page', async () => {
  const env = loadWithNetwork();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  // Còn mạng lúc báo xong bước, mất ngay trước khi mở trang kế tiếp.
  env.net.plan = [true, false];
  await stepDone(env);

  assert.equal(env.state.updated.length, 0);
  assert.equal(env.state.store.auctionSweep.index, 1);
  assert.equal(env.state.local.auctionSweepStatus.offline, true);

  env.net.online = true;
  await env.state.onAlarm({ name: OFFLINE_ALARM });
  assert.match(lastUrl(env), groupUrl(GROUP_B));
});

test('the watchdog does not skip a stuck step while offline', async () => {
  const env = loadWithNetwork();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  env.net.online = false;
  await env.state.onAlarm({ name: WATCHDOG_ALARM });

  assert.equal(env.state.updated.length, 0);
  assert.equal(env.state.local.auctionSweepStatus.offline, true);
});

test('a page that fails to load while online is skipped with a reason', async () => {
  const env = loadWithNetwork();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env, { loadFailed: true });

  assert.equal(env.state.sent.length, 0);
  assert.equal(env.state.local.auctionSweepStatus.log[0].reason, 'trang không tải được');
  assert.match(lastUrl(env), groupUrl(GROUP_B));
});

test('a page that fails to load offline pauses the sweep', async () => {
  const env = loadWithNetwork();
  await env.send({ type: 'startAuctionSweep' });
  env.net.online = false;
  await pageLoaded(env, { loadFailed: true });
  // Trang lỗi tải xong trong lúc chờ mạng không làm bước chạy.
  await pageLoaded(env);

  assert.equal(env.state.sent.length, 0);
  assert.equal(env.state.local.auctionSweepStatus.offline, true);
});

test('a flaky network skips a step after repeated failures', async () => {
  const env = loadWithNetwork();
  await env.send({ type: 'startAuctionSweep' });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await pageLoaded(env);
    env.net.online = false;
    await stepDone(env);
    env.net.online = true;
    await env.state.onAlarm({ name: OFFLINE_ALARM });
  }
  await pageLoaded(env);
  // Lần thứ tư: mất mạng lúc báo xong, có mạng lại ngay trước khi mở bước sau.
  env.net.plan = [false];
  await stepDone(env);

  const log = env.state.local.auctionSweepStatus.log;
  assert.ok(log.some((entry) => entry.reason === 'mạng chập chờn, bỏ qua bước này'));
  assert.match(lastUrl(env), groupUrl(GROUP_B));
});

test('offline for too long ends the sweep as offline, and the next sweep is not blocked', async () => {
  const env = await pausedMidStep();
  env.state.store.auctionSweep.offlineSince = Date.now() - 16 * 60 * 1000;
  await env.state.onAlarm({ name: OFFLINE_ALARM });

  const status = env.state.local.auctionSweepStatus;
  assert.equal(status.running, false);
  assert.equal(status.result, 'offline');
  assert.match(status.log.at(-1).reason, /mất mạng quá lâu/);
  assert.deepEqual(plain(env.state.removedWindows), [500]);
  assert.equal(env.state.local.auctionHealth, undefined, 'lượt dở không được tính vào sức khoẻ bộ đọc');

  env.net.online = true;
  assert.equal((await env.send({ type: 'startAuctionSweep' })).running, true);
});

test('stopping while waiting for the network ends the sweep normally', async () => {
  const env = await pausedMidStep();
  await env.send({ type: 'stopAuctionSweep' });
  await env.state.onAlarm({ name: OFFLINE_ALARM });

  assert.equal(env.state.local.auctionSweepStatus.result, 'stopped');
  assert.equal(env.state.updated.length, 0);
});

test('a background sweep is not started while offline', async () => {
  const env = loadWithNetwork();
  env.net.online = false;

  const reply = await env.context.AuctionSweep.start({ force: true, auto: true });

  assert.equal(reply.skipped, true);
  assert.equal(reply.reason, 'offline');
  assert.equal(env.state.windows.length, 0);
});

const RESUME_KEY = 'auctionSweepResume';

// Quét xong nhóm A, mất mạng quá lâu ở nhóm B.
async function gaveUpOnSecondGroup() {
  const env = loadWithNetwork();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  await stepDone(env);
  await pageLoaded(env);
  env.net.online = false;
  await stepDone(env);
  env.state.store.auctionSweep.offlineSince = Date.now() - 16 * 60 * 1000;
  await env.state.onAlarm({ name: OFFLINE_ALARM });
  env.net.online = true;
  return env;
}

test('a sweep that gave up offline can be resumed from the unfinished step', async () => {
  const env = await gaveUpOnSecondGroup();
  assert.equal(env.state.local.auctionSweepStatus.canResume, true);

  const reply = await env.send({ type: 'resumeAuctionSweep' });

  assert.equal(reply.running, true);
  assert.match(env.state.windows.at(-1).url, groupUrl(GROUP_B));
  assert.equal(env.state.store.auctionSweep.index, 1);
  assert.equal(env.state.local.auctionSweepStatus.canResume, undefined);
  assert.equal(env.state.local[RESUME_KEY], undefined);
  assert.ok(env.state.local.auctionSweepStatus.log.some((entry) => /mất mạng quá lâu/.test(entry.reason)), 'giữ nhật ký cũ');
});

test('resuming while still offline is refused and can be tried again', async () => {
  const env = await gaveUpOnSecondGroup();
  env.net.online = false;

  const reply = await env.send({ type: 'resumeAuctionSweep' });

  assert.equal(reply.ok, false);
  assert.equal(reply.reason, 'offline');
  assert.ok(env.state.local[RESUME_KEY]);
});

test('starting a new full sweep discards the unfinished one', async () => {
  const env = await gaveUpOnSecondGroup();

  await env.send({ type: 'startAuctionSweep', force: true });
  await env.send({ type: 'stopAuctionSweep' });

  assert.equal(env.state.local[RESUME_KEY], undefined);
  assert.equal(env.state.local.auctionSweepStatus.canResume, undefined);
  assert.equal((await env.send({ type: 'resumeAuctionSweep' })).reason, 'no-resume');
});
