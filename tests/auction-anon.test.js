'use strict';

// Đọc bài ẩn danh: bài mở trong cửa sổ không đăng nhập; đọc không được thì mở lại bằng tài khoản.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, plain } = require('./helpers/load-background');
const { canTry, noteOutcome, readProblem, notePrivacy, dueGroups, accessOf } = require('../auction-anon.js');

const GROUP = '316605308060947';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const OTHER = '426208205081';

const complete = {
  isAuction: true,
  truncated: false,
  commentCount: 3,
  hasMoreButton: false,
  authorName: 'Người bán',
  bids: [100000, 200000],
  topAmount: 200000,
  bidderAmount: 200000,
  expect: { bidCount: 2, highestBid: 200000 },
};

test('readProblem accepts a full read', () => {
  assert.equal(readProblem(complete), '');
});

test('readProblem rejects anything that could hide a bid or the bidder', () => {
  const broken = [
    { isAuction: false },
    { truncated: true },
    { commentCount: 0 },
    { hasMoreButton: true },
    { authorName: '' },
    { bids: [200000] },
    { expect: { bidCount: 2, highestBid: 300000 } },
    { bidderAmount: 100000 },
  ];
  broken.forEach((change) => assert.notEqual(readProblem({ ...complete, ...change }), '', JSON.stringify(change)));
});

test('a group is skipped for a day after two blocked reads in a row, and a good read clears it', () => {
  const step = { mode: 'post', group: GROUP };
  const once = noteOutcome({}, GROUP, 'blocked', 1000);
  assert.equal(canTry(step, once, 0, 1000), true);

  const twice = noteOutcome(once, GROUP, 'blocked', 1000);
  assert.equal(canTry(step, twice, 0, 1000), false);
  assert.equal(canTry(step, twice, 0, 1000 + 25 * HOUR), true);
  assert.deepEqual(noteOutcome(once, GROUP, 'ok', 1000), {});
  assert.equal(noteOutcome(once, GROUP, 'incomplete', 1000), once, 'đọc thiếu một bài không tính cho cả nhóm');
});

test('only post pages are read anonymously, and not after repeated failures in one sweep', () => {
  assert.equal(canTry({ mode: 'group', group: GROUP }, {}, 0, 1), false);
  assert.equal(canTry({ mode: 'search', group: GROUP }, {}, 0, 1), false);
  assert.equal(canTry({ mode: 'post', group: GROUP }, {}, 4, 1), false);
});

function record(postId) {
  return {
    key: `${GROUP}:${postId}`,
    groupKey: GROUP,
    postId,
    url: `https://www.facebook.com/groups/${GROUP}/posts/${postId}/`,
    updatedAt: Date.now(),
    deadlineAt: Date.now() + HOUR,
    highestBid: 200000,
    bidCount: 2,
  };
}

async function startReload(options = { anonymous: true }, local = {}) {
  const env = loadBackground({ local: { auctions: { [`${GROUP}:1`]: record('1') }, ...local }, ...options });
  await env.send({ type: 'reloadAuctionPost', key: `${GROUP}:1` });
  return env;
}

const loaded = (env, tabId, info = {}) => env.state.onUpdated(tabId, { status: 'complete', ...info });
const done = (env, tabId, message = {}) => env.send({ type: 'auctionSweepStepDone', ...message }, tabId);

test('a post is opened in an anonymous window with what the last read saw', async () => {
  const env = await startReload();
  assert.equal(env.state.windows[0].incognito, true);

  await loaded(env, 501);
  const step = env.state.sent[0][1];
  assert.equal(step.anonymous, true);
  assert.deepEqual(plain(step.expect), { bidCount: 2, highestBid: 200000 });

  await done(env, 501);
  assert.equal(env.state.windows.length, 1);
  assert.equal(env.state.local.auctionSweepStatus.result, 'done');
});

test('the Chrome extension has no anonymous window and keeps using the signed-in tab', async () => {
  const env = await startReload({});
  assert.equal('incognito' in env.state.windows[0], false);
});

for (const [name, trigger] of [
  ['an incomplete read', (env) => done(env, 501, { anonymousProblem: { kind: 'incomplete', reason: 'chưa mở hết bình luận' } })],
  ['a login wall', (env) => loaded(env, 501, { loginWall: true })],
  ['an unavailable post', (env) => done(env, 501, { unavailable: true })],
]) {
  test(`${name} reopens the same post with the account`, async () => {
    const env = await startReload();
    await loaded(env, 501);
    await trigger(env);

    assert.equal(env.state.windows.length, 2);
    assert.equal('incognito' in env.state.windows[1], false);
    assert.deepEqual(env.state.removedWindows, [500]);
    assert.equal(env.state.local.auctions[`${GROUP}:1`].unavailable, undefined, 'không đánh dấu bài bị xoá');
    assert.equal(env.state.local.auctionSweepStatus.running, true);

    await loaded(env, 511);
    assert.equal(env.state.sent.at(-1)[1].anonymous, false);
    await done(env, 511);
    assert.equal(env.state.local.auctionSweepStatus.result, 'done');
    assert.match(env.state.local.auctionSweepStatus.log[0].reason, /ẩn danh/);
  });
}

test('closing the replaced anonymous window does not stop the sweep', async () => {
  const env = await startReload();
  await loaded(env, 501);
  await loaded(env, 501, { loginWall: true });
  await env.state.onWindowRemoved(500);

  assert.equal(env.state.local.auctionSweepStatus.running, true);
});

test('a group blocked earlier is read with the account straight away', async () => {
  const auctionAnonGroups = { [GROUP]: { fails: 2, blockedUntil: Date.now() + HOUR } };
  const env = await startReload({ anonymous: true }, { auctionAnonGroups });

  assert.equal('incognito' in env.state.windows[0], false);
});

test('a private group is never read anonymously', () => {
  const memory = notePrivacy({}, GROUP, 'private', 1000);
  assert.equal(canTry({ mode: 'post', group: GROUP }, memory, 0, 1000), false);
  assert.equal(accessOf(memory[GROUP], 1000), 'private');
});

test('access shown for a group: public, temporarily blocked, or not checked yet', () => {
  const open = notePrivacy({}, GROUP, 'public', 1000);
  assert.equal(accessOf(open[GROUP], 1000), 'anonymous');
  const blocked = noteOutcome(noteOutcome(open, GROUP, 'blocked', 1000), GROUP, 'blocked', 1000);
  assert.equal(accessOf(blocked[GROUP], 1000), 'blocked');
  assert.equal(accessOf(undefined, 1000), 'unknown');
});

test('privacy is read again after a week, or after an hour if it could not be read', () => {
  const groups = [GROUP, OTHER];
  const now = 100 * DAY;
  const memory = notePrivacy(notePrivacy({}, GROUP, 'public', now), OTHER, '', now);
  assert.deepEqual(dueGroups(groups, {}, now), groups);
  assert.deepEqual(dueGroups(groups, memory, now), []);
  assert.deepEqual(dueGroups(groups, memory, now + HOUR), [OTHER]);
  assert.deepEqual(dueGroups(groups, memory, now + 7 * DAY), groups);
});

test('a failed privacy read keeps the previous answer, and a good post read keeps it too', () => {
  const memory = notePrivacy({}, GROUP, 'public', 1000);
  assert.equal(notePrivacy(memory, GROUP, '', 2000)[GROUP].privacy, 'public');
  const failed = noteOutcome(memory, GROUP, 'blocked', 1000);
  assert.equal(noteOutcome(failed, GROUP, 'ok', 1000)[GROUP].privacy, 'public');
});

test('a group that starts blocking is checked again', () => {
  const memory = notePrivacy({}, GROUP, 'public', 1000);
  const blocked = noteOutcome(noteOutcome(memory, GROUP, 'blocked', 2000), GROUP, 'blocked', 2000);
  assert.deepEqual(dueGroups([GROUP], blocked, 2000), [GROUP]);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('the app checks every group on start, then only the newly added one', async () => {
  const env = loadBackground({ anonymous: true, groupPrivacy: { [GROUP]: 'private', [OTHER]: 'public', 999: 'public' } });
  await settle();
  assert.deepEqual(env.state.accessReads, [GROUP, OTHER]);
  assert.equal(env.state.local.auctionAnonGroups[GROUP].privacy, 'private');

  env.state.sync.auctionGroups = [GROUP, OTHER, '999'];
  env.state.onStorageChanged({ auctionGroups: { newValue: env.state.sync.auctionGroups } }, 'sync');
  await settle();
  assert.deepEqual(env.state.accessReads, [GROUP, OTHER, '999']);
  assert.equal(env.state.local.auctionAnonGroups['999'].privacy, 'public');
});

test('a post of a private group opens with the account from the start', async () => {
  const env = await startReload({ anonymous: true, groupPrivacy: { [GROUP]: 'private' } });
  await settle();
  await env.send({ type: 'stopAuctionSweep' });
  await env.send({ type: 'reloadAuctionPost', key: `${GROUP}:1` });
  assert.equal('incognito' in env.state.windows.at(-1), false);
});
