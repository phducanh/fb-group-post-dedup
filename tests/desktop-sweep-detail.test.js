'use strict';

// Nội dung popup chi tiết khi bấm vào ô trạng thái quét ở thanh bên.
const test = require('node:test');
const assert = require('node:assert/strict');
const { describeSweep, logText, formatElapsed } = require('../desktop/ui/sweep-detail.js');

const SEC = 1000;
const MIN = 60 * SEC;
const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const GROUP = '316605308060947';
const names = { [GROUP]: 'Đồ cổ Hà Nội' };
const groupName = (key) => names[key] || '';

function runningSweep(overrides = {}) {
  return {
    running: true,
    phase: 'Đang cuộn nhóm tìm bài mới 1/2',
    startedAt: NOW - 3 * MIN - 5 * SEC,
    updatedAt: NOW - 10 * SEC,
    progress: {
      index: 2,
      total: 5,
      current: { mode: 'group', kind: 'group', group: GROUP, postId: null, url: `https://www.facebook.com/groups/${GROUP}/` },
      byKind: [
        { kind: 'known', label: 'Làm mới bài cũ', done: 2, total: 3 },
        { kind: 'group', label: 'Cuộn nhóm tìm bài mới', done: 0, total: 2 },
      ],
    },
    log: [{ mode: 'post', group: GROUP, postId: '111', reason: 'không mở được bài' }],
    ...overrides,
  };
}

test('formatElapsed shows minutes and seconds, and hours when long', () => {
  assert.equal(formatElapsed(5 * SEC), '5 giây');
  assert.equal(formatElapsed(3 * MIN + 5 * SEC), '3 phút 5 giây');
  assert.equal(formatElapsed(65 * MIN), '1 giờ 5 phút');
  assert.equal(formatElapsed(-1), '0 giây');
});

test('a running sweep shows the phase, overall step, what is open now and per-kind progress', () => {
  const detail = describeSweep(runningSweep(), { now: NOW, groupName });

  assert.equal(detail.title, 'Đang quét');
  assert.equal(detail.phase, 'Đang cuộn nhóm tìm bài mới 1/2');
  assert.equal(detail.isRunning, true);
  const facts = Object.fromEntries(detail.facts);
  assert.equal(facts['Bước'], '3/5');
  assert.equal(facts['Đã chạy'], '3 phút 5 giây');
  assert.equal(facts['Đang mở'], 'Nhóm Đồ cổ Hà Nội');
  assert.equal(facts['Cập nhật'], 'vừa xong');
  assert.equal(detail.currentUrl, `https://www.facebook.com/groups/${GROUP}/`);
  assert.deepEqual(
    detail.kinds.map(({ label, done, total }) => [label, done, total]),
    [
      ['Làm mới bài cũ', 2, 3],
      ['Cuộn nhóm tìm bài mới', 0, 2],
    ]
  );
});

test('the log lists the newest entry first with the group name and reason', () => {
  const sweep = runningSweep({
    log: [
      { mode: 'group', group: GROUP, postRoots: 12, seen: 3, detectedGroup: GROUP },
      { mode: 'post', group: GROUP, postId: '111', reason: 'không mở được bài' },
    ],
  });
  const detail = describeSweep(sweep, { now: NOW, groupName });

  assert.equal(detail.log.length, 2);
  assert.equal(detail.log[0], 'Bài 111 (Đồ cổ Hà Nội): không mở được bài');
  assert.equal(detail.log[1], 'Nhóm Đồ cổ Hà Nội: xong — trang có 12 bài, nhận 3 bài đấu giá');
});

test('a post step names the post and falls back to the group id without a name', () => {
  const sweep = runningSweep({
    progress: { index: 0, total: 1, current: { mode: 'post', kind: 'known', group: '999', postId: '222', url: 'https://x/' }, byKind: [] },
  });
  const facts = Object.fromEntries(describeSweep(sweep, { now: NOW, groupName }).facts);
  assert.equal(facts['Đang mở'], 'Bài 222 (999)');
});

test('an offline sweep says since when it has been waiting', () => {
  const sweep = runningSweep({ offline: true, offlineSince: NOW - 2 * MIN });
  const detail = describeSweep(sweep, { now: NOW, groupName });
  assert.equal(detail.isOffline, true);
  assert.equal(Object.fromEntries(detail.facts)['Mất mạng'], '2 phút 0 giây');
});

test('a finished sweep shows the outcome, total duration and steps run', () => {
  const sweep = {
    running: false,
    result: 'stopped',
    startedAt: NOW - 10 * MIN,
    finishedAt: NOW - 4 * MIN,
    progress: { index: 3, total: 5, current: null, byKind: [] },
    log: [],
  };
  const detail = describeSweep(sweep, { now: NOW, groupName });
  assert.equal(detail.title, 'Đã dừng quét');
  assert.equal(detail.isRunning, false);
  const facts = Object.fromEntries(detail.facts);
  assert.equal(facts['Đã chạy'], '6 phút 0 giây');
  assert.equal(facts['Bước'], '3/5');
  assert.equal(facts['Đang mở'], undefined);
  assert.equal(detail.currentUrl, null);
});

test('an old status without progress still renders', () => {
  const detail = describeSweep({ running: true, phase: 'Đang mở Facebook…', startedAt: NOW }, { now: NOW, groupName });
  assert.equal(detail.phase, 'Đang mở Facebook…');
  assert.deepEqual(detail.kinds, []);
  assert.deepEqual(detail.log, []);
  assert.equal(Object.fromEntries(detail.facts)['Bước'], undefined);
});

test('logText marks a step without reason as done', () => {
  assert.equal(logText({ mode: 'search', group: GROUP }, groupName), 'Bổ sung link Đồ cổ Hà Nội: xong');
});

test('a log line for a post shows how long it took and how many comments were read', () => {
  const entry = { mode: 'post', group: GROUP, postId: '111', reason: 'đã mở hết bình luận', ms: 8400, comments: 23, postRoots: 1, seen: 1 };

  const text = logText(entry, groupName);

  assert.match(text, /· 8 giây, 23 bình luận$/);
});

test('only a finished sweep with unfinished steps offers to resume', () => {
  const options = { now: NOW, groupName };

  assert.equal(describeSweep({ running: false, result: 'offline', canResume: true }, options).canResume, true);
  assert.equal(describeSweep({ running: false, result: 'done' }, options).canResume, false);
  assert.equal(describeSweep(runningSweep({ canResume: true }), options).canResume, false);
});
