'use strict';

// Quét chỉ các bước người dùng chọn.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, plain } = require('./helpers/load-background');

const GROUP_A = '316605308060947';
const GROUP_B = '426208205081';
const DAY_MS = 24 * 60 * 60 * 1000;

const record = (postId, extra = {}) => ({
  key: `${GROUP_A}:${postId}`,
  groupKey: GROUP_A,
  postId,
  url: `https://www.facebook.com/groups/${GROUP_A}/posts/${postId}/`,
  updatedAt: Date.now(),
  ...extra,
});
const READ = record('1', { deadlineAt: Date.now() + DAY_MS, deepScannedAt: Date.now() - DAY_MS });
const UNREAD = record('2', { deadlineAt: Date.now() + DAY_MS });

const load = (...records) => loadBackground({ local: { auctions: Object.fromEntries(records.map((item) => [item.key, item])) } });
const start = (env, kinds) => env.send({ type: 'startAuctionSweep', force: true, kinds });
const state = (env) => env.state.store.auctionSweep;
const summary = (env) => plain(state(env).steps).map((step) => (step.mode === 'group' ? `group:${step.group}` : `${step.kind}:${step.postId}`));
const stepDone = (env) => env.send({ type: 'auctionSweepStepDone' }, 501);

test('choosing only the update step opens known posts and visits no group', async () => {
  const env = load(READ);

  await start(env, ['known']);
  const steps = summary(env);
  await stepDone(env);

  assert.deepEqual(steps, ['known:1']);
  assert.equal(env.state.local.auctionSweepStatus.result, 'done');
});

test('choosing only the group step does not read posts afterwards', async () => {
  const env = load(UNREAD);

  await start(env, ['group']);
  const steps = summary(env);
  await stepDone(env);
  await stepDone(env);

  assert.deepEqual(steps, [`group:${GROUP_A}`, `group:${GROUP_B}`]);
  assert.equal(env.state.local.auctionSweepStatus.result, 'done');
});

test('choosing only the new-post step reads posts that were never opened', async () => {
  const env = load(READ, UNREAD);

  await start(env, ['new']);

  assert.deepEqual(summary(env), ['new:2']);
});

test('new posts are read after the group step without reopening older posts', async () => {
  const env = load(READ, UNREAD);

  await start(env, ['group', 'new']);
  await stepDone(env);
  await stepDone(env);

  assert.deepEqual(summary(env), [`group:${GROUP_A}`, `group:${GROUP_B}`, 'new:2']);
});

test('chosen steps can be limited to chosen groups', async () => {
  const env = load(READ);

  await env.send({ type: 'startAuctionSweep', force: true, kinds: ['group'], groups: [GROUP_B] });

  assert.deepEqual(summary(env), [`group:${GROUP_B}`]);
});

test('a sweep with chosen steps is not counted as a full sweep', async () => {
  const env = load(READ);

  await start(env, ['known']);

  assert.equal(state(env).partial, true);
});

test('choosing every step is an ordinary full sweep', async () => {
  const env = load(READ);

  await start(env, ['new', 'group', 'search', 'final', 'known']);

  assert.equal(state(env).partial, false);
});

test('choosing no known step is rejected without opening a window', async () => {
  const env = load(READ);

  const reply = await start(env, ['bogus']);

  assert.deepEqual(plain(reply), { ok: false, reason: 'no-step' });
  assert.equal(env.state.windows.length, 0);
});

test('chosen steps with nothing to do are reported as skipped', async () => {
  const env = load();

  const reply = await start(env, ['final']);

  assert.deepEqual(plain(reply), { ok: true, skipped: true });
  assert.equal(env.state.windows.length, 0);
});

test('asking for chosen steps while a sweep is running reports busy', async () => {
  const env = load(READ);
  await start(env, ['known']);

  const reply = await start(env, ['group']);

  assert.deepEqual(plain(reply), { ok: false, reason: 'busy' });
});
