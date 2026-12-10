'use strict';

// Giữ an toàn cho tài khoản: Facebook cảnh báo thì dừng quét và khoá một thời gian; số trang mở bằng tài
// khoản mỗi giờ có giới hạn, kể cả quét tay.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, plain } = require('./helpers/load-background');
const { findWarning, hasRoom, LOADS_PER_HOUR } = require('../auction-guard.js');

const GROUP = '316605308060947';
const OTHER = '426208205081';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const LIMIT = LOADS_PER_HOUR.fast;

test('findWarning recognises Facebook rate-limit notices', () => {
  const notices = [
    'Bạn tạm thời bị chặn',
    'Bạn hiện không dùng được tính năng này',
    'Chúng tôi giới hạn tần suất bạn đăng bài, bình luận hoặc làm các việc khác',
    'Có vẻ như bạn đang dùng tính năng này quá nhanh',
    'Tài khoản của bạn đã bị hạn chế',
    'You’re Temporarily Blocked',
    "You can't use this feature right now",
    "It looks like you were misusing this feature by going too fast. You've been temporarily blocked from using it.",
  ];
  notices.forEach((notice) => assert.notEqual(findWarning([notice]), '', notice));
});

test('findWarning ignores ordinary dialogs and long page text', () => {
  const ordinary = [
    'Bạn hiện không xem được nội dung này',
    'Đăng nhập hoặc đăng ký Facebook',
    'Hàng hot, hết quá nhanh',
    `Bạn tạm thời bị chặn ${'x'.repeat(900)}`,
    '',
  ];
  assert.equal(findWarning(ordinary), '');
});

test('hasRoom keeps the slots reserved for the group feeds and forgets loads older than an hour', () => {
  const now = 100 * HOUR;
  const full = Array.from({ length: LIMIT - 2 }, () => now - MINUTE);
  assert.equal(hasRoom(full, 'fast', 0, now), true);
  assert.equal(hasRoom(full, 'fast', 2, now), false);
  assert.equal(hasRoom(full.map(() => now - 2 * HOUR), 'fast', 2, now), true);
  assert.equal(hasRoom(full, 'careful', 0, now), false);
});

function record(postId, group = GROUP) {
  return {
    key: `${group}:${postId}`,
    groupKey: group,
    postId,
    url: `https://www.facebook.com/groups/${group}/posts/${postId}/`,
    updatedAt: Date.now(),
    deadlineAt: Date.now() + HOUR,
    highestBid: 200000,
    bidCount: 2,
  };
}

const spent = (count) => Array.from({ length: count }, () => Date.now() - MINUTE);
const key = `${GROUP}:1`;
const loaded = (env, tabId) => env.state.onUpdated(tabId, { status: 'complete' });

function setup({ local = {}, ...options } = {}) {
  return loadBackground({ local: { auctions: { [key]: record('1') }, ...local }, ...options });
}

test('a warning from the sweep tab stops the sweep, locks scanning and notifies', async () => {
  const env = setup();
  await env.send({ type: 'reloadAuctionPost', key });
  await loaded(env, 501);

  await env.send({ type: 'auctionAccountWarning', text: 'Bạn tạm thời bị chặn' }, 501);

  assert.equal(env.state.local.auctionSweepStatus.running, false);
  assert.equal(env.state.local.auctionSweepStatus.result, 'blocked');
  assert.deepEqual(env.state.removedWindows, [500]);
  assert.match(env.state.local.auctionSweepStatus.log.at(-1).reason, /cảnh báo/);
  assert.ok(env.state.local.auctionAccountLock.until > Date.now() + 11 * HOUR);
  assert.equal(env.state.notifications.length, 1);

  for (const message of [{ type: 'startAuctionSweep', force: true }, { type: 'reloadAuctionPost', key }, { type: 'startFinalScan' }]) {
    const reply = await env.send(message);
    assert.equal(reply.reason, 'account-locked', message.type);
  }
  assert.equal(env.state.windows.length, 1);
});

test('a warning reported by another tab is ignored', async () => {
  const env = setup();
  await env.send({ type: 'reloadAuctionPost', key });
  await env.send({ type: 'auctionAccountWarning', text: 'Bạn tạm thời bị chặn' }, 999);

  assert.equal(env.state.local.auctionSweepStatus.running, true);
  assert.equal(env.state.local.auctionAccountLock, undefined);
});

test('the lock can be removed by hand and runs out by itself', async () => {
  const env = setup({ local: { auctionAccountLock: { until: Date.now() + HOUR } } });
  await env.send({ type: 'unlockAuctionAccount' });
  assert.equal((await env.send({ type: 'reloadAuctionPost', key })).ok, true);

  const later = setup({ local: { auctionAccountLock: { until: Date.now() - 1 } } });
  assert.equal((await later.send({ type: 'reloadAuctionPost', key })).ok, true);
});

test('every page opened with the account is counted', async () => {
  const env = setup();
  await env.send({ type: 'reloadAuctionPost', key });
  assert.equal(env.state.local.auctionAccountLoads.length, 1);
});

test('with the hourly limit used up a manual reload is refused without opening a window', async () => {
  const env = setup({ local: { auctionAccountLoads: spent(LIMIT) } });
  const reply = await env.send({ type: 'reloadAuctionPost', key });

  assert.equal(reply.reason, 'account-limit');
  assert.equal(env.state.windows.length, 0);
  assert.equal(env.state.local.auctionSweepStatus.result, 'limited');
});

test('an anonymous read still runs when the account limit is used up', async () => {
  const env = setup({ anonymous: true, local: { auctionAccountLoads: spent(LIMIT) } });

  assert.equal((await env.send({ type: 'reloadAuctionPost', key })).ok, true);
  assert.equal(env.state.windows[0].incognito, true);
  assert.equal(env.state.local.auctionAccountLoads.length, LIMIT);
});

test('post pages give way so the group feeds can still be scrolled', async () => {
  const env = setup({ local: { auctionAccountLoads: spent(LIMIT - 2) } });
  await env.send({ type: 'startAuctionSweep', force: true });

  assert.match(env.state.windows[0].url, new RegExp(`/groups/${GROUP}/\\?`), 'bỏ qua bài cũ, cuộn nhóm trước');
  assert.match(env.state.local.auctionSweepStatus.log[0].reason, /hết lượt/);

  await loaded(env, 501);
  await env.send({ type: 'auctionSweepStepDone' }, 501);
  await loaded(env, 501);
  await env.send({ type: 'auctionSweepStepDone' }, 501);

  assert.equal(env.state.local.auctionSweepStatus.result, 'limited');
  assert.deepEqual(plain(env.state.updated.map(([, props]) => props.url.includes(OTHER))), [true]);
});

test('a failed anonymous read is skipped when there is no account load left', async () => {
  const env = setup({ anonymous: true, local: { auctionAccountLoads: spent(LIMIT) } });
  await env.send({ type: 'reloadAuctionPost', key });
  await loaded(env, 501);
  await env.send({ type: 'auctionSweepStepDone', anonymousProblem: { kind: 'incomplete', reason: 'chưa mở hết bình luận' } }, 501);

  assert.equal(env.state.windows.length, 1);
  assert.equal(env.state.local.auctionSweepStatus.running, false);
  assert.equal(env.state.local.auctionSweepStatus.result, 'limited');
});
