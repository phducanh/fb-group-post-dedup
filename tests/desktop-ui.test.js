'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const format = require('../desktop/ui/format.js');
const views = require('../desktop/ui/views.js');
const actions = require('../desktop/ui/actions.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const SETTINGS = { maxAgeDays: 30, skipLockedComments: true };

function record(id, overrides = {}) {
  return {
    key: `g:${id}`,
    groupKey: 'g',
    groupName: 'Nhóm G',
    postId: String(id),
    url: `https://www.facebook.com/groups/g/posts/${id}/`,
    product: `Món ${id}`,
    authorName: 'Người bán',
    firstSeenAt: NOW - HOUR,
    updatedAt: NOW,
    deadlineAt: NOW + 10 * HOUR,
    ...overrides,
  };
}

const ctx = (overrides = {}) => ({ now: NOW, settings: SETTINGS, watch: {}, hiddenAuthors: [], ...overrides });

test('formatRemaining speaks in the largest two units and drops zero parts', () => {
  assert.equal(format.formatRemaining(0), 'Đã kết thúc');
  assert.equal(format.formatRemaining(30 * 1000), '1 phút');
  assert.equal(format.formatRemaining(12 * MIN), '12 phút');
  assert.equal(format.formatRemaining(5 * HOUR + 20 * MIN), '5 giờ 20 phút');
  assert.equal(format.formatRemaining(5 * HOUR), '5 giờ');
  assert.equal(format.formatRemaining(2 * DAY + 3 * HOUR), '2 ngày 3 giờ');
  assert.equal(format.formatRemaining(2 * DAY), '2 ngày');
});

test('formatMoney and formatAgo', () => {
  assert.match(format.formatMoney(21000000), /^21\.000\.000\s₫$/);
  assert.equal(format.formatMoney(null), '');
  assert.equal(format.formatAgo(10 * 1000), 'vừa xong');
  assert.equal(format.formatAgo(5 * MIN), '5 phút trước');
  assert.equal(format.formatAgo(3 * HOUR), '3 giờ trước');
  assert.equal(format.formatAgo(2 * DAY), '2 ngày trước');
});

test('statusOf separates critical, soon, live, grace, unknown and the reasons a post ended', () => {
  const status = (overrides) => views.statusOf(record(1, overrides), NOW);

  assert.equal(status({ deadlineAt: NOW + 10 * MIN }).kind, 'critical');
  assert.equal(status({ deadlineAt: NOW + 2 * HOUR }).kind, 'soon');
  assert.equal(status({ deadlineAt: NOW + 5 * HOUR }).kind, 'live');
  assert.equal(status({ deadlineAt: NOW - 5 * MIN }).kind, 'grace');
  assert.equal(status({ deadlineAt: NOW - 2 * HOUR }).reason, 'Đã hết hạn');
  assert.equal(status({ deadlineAt: null }).kind, 'unknown');
  assert.equal(status({ boughtOut: true }).reason, 'Đã có người mua đứt');
  assert.equal(status({ unavailable: true }).reason, 'Bài đã bị xoá hoặc ẩn');
  assert.equal(status({ done: true }).reason, 'Đã đánh dấu xong');
});

test('viewCounts counts each screen; excluded and hidden-seller posts count nowhere', () => {
  const records = [
    record(1, { deadlineAt: NOW + 20 * MIN }),
    record(2, { deadlineAt: NOW + 2 * HOUR }),
    record(3, { deadlineAt: NOW + 2 * DAY }),
    record(4, { deadlineAt: null }),
    record(5, { deadlineAt: NOW - 3 * HOUR }),
    record(6, { commentsLocked: true }),
    record(7, { authorName: 'Bị ẩn' }),
  ];
  const counts = views.viewCounts(records, ctx({ watch: { 'g:3': {} }, hiddenAuthors: ['bi an'] }));

  assert.deepEqual(counts, { running: 3, soon: 2, watched: 1, unknown: 1, ended: 1, all: 5 });
});

test('selectRecords sorts by deadline, newest or price and applies group, query and price filters', () => {
  const records = [
    record(1, { product: 'Sony A7', deadlineAt: NOW + 5 * HOUR, highestBid: 20000000 }),
    record(2, { product: 'Canon R5', deadlineAt: NOW + 1 * HOUR, startPrice: 5000000 }),
    record(3, { product: 'Leica M6', deadlineAt: NOW + 9 * HOUR, highestBid: 30000000, groupKey: 'h', groupName: 'Nhóm H' }),
  ];
  const keys = (options) => views.selectRecords(records, ctx(), { view: 'running', sort: 'deadline', ...options }).map((item) => item.postId);

  assert.deepEqual(keys({}), ['2', '1', '3']);
  assert.deepEqual(keys({ sort: 'price' }), ['3', '1', '2']);
  assert.deepEqual(keys({ sort: 'newest' }), ['3', '2', '1']);
  assert.deepEqual(keys({ group: 'h' }), ['3']);
  assert.deepEqual(keys({ query: 'sony' }), ['1']);
  assert.deepEqual(keys({ minPrice: 10000000, maxPrice: 25000000 }), ['1']);
});

test('selectRecords does not mutate the input list', () => {
  const records = [record(1, { deadlineAt: NOW + 5 * HOUR }), record(2, { deadlineAt: NOW + 1 * HOUR })];
  views.selectRecords(records, ctx(), { view: 'all', sort: 'deadline' });

  assert.deepEqual(records.map((item) => item.postId), ['1', '2']);
});

test('groupCounts lists groups with the number of running posts', () => {
  const records = [record(1), record(2, { deadlineAt: NOW - 3 * HOUR }), record(3, { groupKey: 'h', groupName: 'Nhóm H' })];

  assert.deepEqual(views.groupCounts(records, ctx()), [
    { key: 'g', name: 'Nhóm G', count: 1 },
    { key: 'h', name: 'Nhóm H', count: 1 },
  ]);
});

test('applyManualEdit stores manual info, marks done in the finished list and un-marks it again', () => {
  const state = { auctions: { 'g:1': record(1) }, samples: {}, finished: {} };
  const edited = actions.applyManualEdit(state, 'g:1', { price: 250000, done: true }, '', NOW);

  assert.deepEqual(edited.auctions['g:1'].manual, { price: 250000, done: true });
  assert.equal(edited.finished['g:1'], NOW);
  assert.equal(state.auctions['g:1'].manual, undefined);

  const reset = actions.applyManualEdit({ ...state, auctions: edited.auctions, finished: edited.finished }, 'g:1', {}, '', NOW);
  assert.equal(reset.auctions['g:1'].manual, undefined);
  assert.deepEqual(reset.finished, {});
});

test('applyManualEdit with a pasted link moves the record and its sample to the real post id', () => {
  const draft = record('t1', { postId: '', key: 'g:tabc' });
  const state = { auctions: { 'g:tabc': draft }, samples: { 'g:tabc': { key: 'g:tabc', text: 'x' } }, finished: {} };
  const edited = actions.applyManualEdit(state, 'g:tabc', {}, '987', NOW);

  assert.ok(edited.auctions['g:987']);
  assert.equal(edited.auctions['g:987'].url, 'https://www.facebook.com/groups/g/posts/987/');
  assert.equal(edited.auctions['g:tabc'], undefined);
  assert.equal(edited.samples['g:987'].key, 'g:987');
  assert.equal(actions.applyManualEdit(state, 'missing', {}, '', NOW), null);
});

test('toggleWatch starts with the current price and removes on the second call', () => {
  const item = record(1, { highestBid: 150000 });
  const on = actions.toggleWatch({}, item, NOW);

  assert.deepEqual(on['g:1'], { addedAt: NOW, lastPrice: 150000 });
  assert.deepEqual(actions.toggleWatch(on, item, NOW), {});
});

test('hideAuthor and showAuthor compare names ignoring accents and never duplicate', () => {
  const hidden = actions.hideAuthor(['Nguyễn An'], 'nguyen an');

  assert.deepEqual(hidden, ['Nguyễn An']);
  assert.deepEqual(actions.hideAuthor(hidden, 'Trần Bình'), ['Nguyễn An', 'Trần Bình']);
  assert.deepEqual(actions.showAuthor(['Nguyễn An', 'Trần Bình'], 'NGUYEN AN'), ['Trần Bình']);
});

test('addGroup accepts ids and pasted links and ignores duplicates', () => {
  assert.deepEqual(actions.addGroup(['1'], ' 2 '), ['1', '2']);
  assert.deepEqual(actions.addGroup(['1'], 'https://www.facebook.com/groups/camera.cu/?ref=x'), ['1', 'camera.cu']);
  assert.deepEqual(actions.addGroup(['1'], '1'), ['1']);
  assert.deepEqual(actions.addGroup(['1'], '   '), ['1']);
});
