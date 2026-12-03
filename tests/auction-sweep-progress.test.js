'use strict';

// Trạng thái quét kèm tiến độ chi tiết (bước nào, nhóm/bài nào, mỗi loại đã xong bao nhiêu) để
// trang danh sách hiện popup chi tiết khi bấm vào dòng "đang quét".
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers/load-background');

const SWEEP_TAB = 501;
const GROUP_A = '316605308060947';
const GROUP_B = '426208205081';

const pageLoaded = (env) => env.state.onUpdated(SWEEP_TAB, { status: 'complete' });
const stepDone = (env, message = {}) => env.send({ type: 'auctionSweepStepDone', ...message }, SWEEP_TAB);
const statusOf = (env) => env.state.local.auctionSweepStatus;

test('a running sweep reports the current step and per-kind progress', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);

  const { progress } = statusOf(env);
  assert.equal(progress.index, 0);
  assert.equal(progress.total, 2);
  assert.equal(progress.current.mode, 'group');
  assert.equal(progress.current.group, GROUP_A);
  assert.match(progress.current.url, new RegExp(`/groups/${GROUP_A}/`));
  assert.deepEqual(JSON.parse(JSON.stringify(progress.byKind)), [{ kind: 'group', label: 'Tìm bài mới trong nhóm', done: 0, total: 2 }]);
});

test('progress advances with each finished step', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  await stepDone(env);
  await pageLoaded(env);

  const { progress } = statusOf(env);
  assert.equal(progress.index, 1);
  assert.equal(progress.current.group, GROUP_B);
  assert.equal(progress.byKind[0].done, 1);
});

test('a finished sweep keeps how many steps ran', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  await stepDone(env);
  await pageLoaded(env);
  await stepDone(env);

  const status = statusOf(env);
  assert.equal(status.running, false);
  assert.equal(status.progress.index, 2);
  assert.equal(status.progress.total, 2);
  assert.equal(status.progress.current, null);
  assert.equal(status.progress.byKind[0].done, 2);
});
