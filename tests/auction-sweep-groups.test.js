'use strict';

// Quét riêng các nhóm người dùng chọn.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, plain } = require('./helpers/load-background');

const GROUP_A = '316605308060947';
const GROUP_B = '426208205081';

const start = (env, groups) => env.send({ type: 'startAuctionSweep', force: true, groups });
const steps = (env) => plain(env.state.store.auctionSweep.steps);

test('sweeping chosen groups visits only those groups', async () => {
  const env = loadBackground();

  const reply = await start(env, [GROUP_B]);

  assert.equal(reply.running, true);
  assert.deepEqual(steps(env).map((step) => step.group), [GROUP_B]);
});

test('new posts found in other groups are not read during a chosen-group sweep', async () => {
  const env = loadBackground();
  await start(env, [GROUP_B]);
  const record = (group, postId) => ({ key: `${group}:${postId}`, groupKey: group, postId, url: `https://www.facebook.com/groups/${group}/posts/${postId}/`, updatedAt: Date.now() });
  env.state.local.auctions = { [`${GROUP_A}:1`]: record(GROUP_A, '1'), [`${GROUP_B}:2`]: record(GROUP_B, '2') };

  await env.send({ type: 'auctionSweepStepDone' }, 501);

  assert.deepEqual(steps(env).filter((step) => step.mode === 'post').map((step) => step.postId), ['2']);
});

test('a chosen-group sweep is not counted as a full sweep or as reader health', async () => {
  const env = loadBackground();
  await start(env, [GROUP_B]);

  await env.send({ type: 'auctionSweepStepDone', report: { postRoots: 12, seen: 3 } }, 501);

  assert.equal(env.state.local.auctionSweepStatus.result, 'done');
  assert.equal(env.state.local.auctionHealth, undefined);
  assert.equal((await env.send({ type: 'startAuctionSweep' })).running, true);
});

test('choosing every tracked group is an ordinary full sweep', async () => {
  const env = loadBackground();

  await start(env, [GROUP_B, GROUP_A]);

  assert.equal(env.state.store.auctionSweep.partial, false);
});

test('groups that are not tracked are rejected without opening a window', async () => {
  const env = loadBackground();

  const reply = await start(env, ['999']);

  assert.deepEqual(plain(reply), { ok: false, reason: 'no-group' });
  assert.equal(env.state.windows.length, 0);
});

test('asking for chosen groups while a sweep is running reports busy', async () => {
  const env = loadBackground();
  await start(env, [GROUP_A]);

  const reply = await start(env, [GROUP_B]);

  assert.deepEqual(plain(reply), { ok: false, reason: 'busy' });
});
