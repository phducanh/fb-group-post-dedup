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
    record(8, { deadlineAt: NOW - 10 * MIN }),
    record(6, { commentsLocked: true }),
    record(7, { authorName: 'Bị ẩn' }),
  ];
  const counts = views.viewCounts(records, ctx({ watch: { 'g:3': {} }, myBids: { 'g:1': { amount: 1 } }, hiddenAuthors: ['bi an'] }));

  assert.deepEqual(counts, { running: 4, soon: 3, watched: 1, mine: 1, unknown: 1, recent: 1, ended: 1, all: 6 });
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

test('anime figure group posts live only in their own tab, not in the main screens or group list', () => {
  const ANIME = '260430875710824';
  const records = [
    record(1, { product: 'Sony A7', deadlineAt: NOW + 5 * HOUR }),
    record(2, { product: 'Figure Miku', deadlineAt: NOW + 1 * HOUR, groupKey: ANIME, groupName: 'Đấu giá mô hình' }),
    record(3, { product: 'Figure Rem', deadlineAt: NOW - 3 * HOUR, groupKey: ANIME, groupName: 'Đấu giá mô hình' }),
  ];
  const keys = (options) => views.selectRecords(records, ctx(), { view: 'all', sort: 'deadline', ...options }).map((item) => item.postId);

  assert.deepEqual(keys({}), ['1']);
  assert.deepEqual(keys({ category: 'anime' }).sort(), ['2', '3']);
  assert.deepEqual(keys({ category: 'anime', view: 'running' }), ['2']);
  assert.equal(views.viewCounts(records, ctx()).all, 1);
  assert.deepEqual({ running: views.viewCounts(records, ctx(), 'anime').running, ended: views.viewCounts(records, ctx(), 'anime').ended }, { running: 1, ended: 1 });
  assert.equal(views.groupCounts(records, ctx()).some((group) => group.key === ANIME), false);
});

test('recent view lists only posts whose deadline passed under 30 minutes ago (may still get extra time)', () => {
  const records = [
    record(1, { deadlineAt: NOW + 10 * MIN }),
    record(2, { deadlineAt: NOW - 5 * MIN }),
    record(3, { deadlineAt: NOW - 29 * MIN }),
    record(4, { deadlineAt: NOW - 31 * MIN }),
    record(5, { deadlineAt: NOW - 5 * MIN, done: true }),
  ];
  const keys = views.selectRecords(records, ctx(), { view: 'recent', sort: 'deadline' }).map((item) => item.postId);

  assert.deepEqual(keys.sort(), ['2', '3']);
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

test('the "mine" screen lists only posts I am bidding on', () => {
  const records = [record(1), record(2), record(3, { deadlineAt: NOW - 3 * HOUR })];
  const mine = views.selectRecords(records, ctx({ myBids: { 'g:1': { amount: 1 }, 'g:3': { amount: 1 } } }), { view: 'mine', sort: 'deadline' });

  assert.deepEqual(mine.map((item) => item.postId), ['1', '3']);
});

test('myBidStatus says leading until someone bids above my amount', () => {
  const bid = { amount: 100000, limit: 150000 };

  assert.equal(views.myBidStatus(record(1, { highestBid: 100000 }), bid), 'leading');
  assert.equal(views.myBidStatus(record(1, { highestBid: 80000 }), bid), 'leading');
  assert.equal(views.myBidStatus(record(1, { highestBid: 120000 }), bid), 'outbid');
  assert.equal(views.myBidStatus(record(1, { highestBid: 160000 }), bid), 'over-limit');
  assert.equal(views.myBidStatus(record(1, { highestBid: 120000 }), undefined), null);
});

test('setMyBid stores my amount and limit without alerting on the price already there, and clearMyBid removes it', () => {
  const item = record(1, { highestBid: 90000 });
  const bids = actions.setMyBid({}, item, { amount: 100000, limit: 150000 }, NOW);

  assert.deepEqual(bids['g:1'], { amount: 100000, limit: 150000, startedAt: NOW, lastAlertPrice: 90000 });
  assert.deepEqual(actions.setMyBid(bids, item, { amount: 110000 }, NOW + 1)['g:1'], { amount: 110000, startedAt: NOW, lastAlertPrice: 90000 });
  assert.deepEqual(actions.clearMyBid(bids, 'g:1'), {});
  assert.deepEqual(Object.keys(bids), ['g:1']);
});

test('sparkline helper input: pricePoints turns a log into plottable, ordered points', () => {
  const log = [[NOW + 2000, 300], [NOW, 100], [NOW + 1000, 200]];
  const result = views.pricePoints(log);

  assert.deepEqual(result.points, [[NOW, 100], [NOW + 1000, 200], [NOW + 2000, 300]]);
  assert.deepEqual([result.min, result.max, result.count], [100, 300, 3]);
  assert.equal(views.pricePoints([[NOW, 100]]), null);
  assert.equal(views.pricePoints(undefined), null);
});

test('formatBidComment writes amounts the way bidders do, and the app reads them back identically', () => {
  const { parseAmount } = require('../auction-records.js');
  const cases = [[250000, '250k'], [1200000, '1tr2'], [21000000, '21tr'], [1250000, '1250k'], [20000, '20k'], [1000000, '1tr']];

  cases.forEach(([amount, text]) => {
    assert.equal(actions.formatBidComment(amount), text);
    assert.equal(parseAmount(text), amount);
  });
});

test('suggestBids offers the next bid steps from the current price, and nothing when it cannot be sure', () => {
  const withStep = record(1, { highestBid: 21000000, stepPrice: 200000 });
  assert.deepEqual(actions.suggestBids(withStep, NOW), { step: 200000, options: [21200000, 21400000, 21600000] });

  const noBids = record(2, { startPrice: 5000000, stepPrice: 100000 });
  assert.deepEqual(actions.suggestBids(noBids, NOW).options, [5000000, 5100000, 5200000]);

  assert.deepEqual(actions.suggestBids(record(3, { highestBid: 1000000 }), NOW), { step: null, options: [] });
  assert.equal(actions.suggestBids(record(4, { stepPrice: 20000, lots: { 1: { title: 'a' } } }), NOW), null);
  assert.equal(actions.suggestBids(record(5, { stepPrice: 20000, deadlineAt: NOW - HOUR }), NOW), null);
  assert.equal(actions.suggestBids(record(6, { stepPrice: 20000, postId: '' }), NOW), null);
});

test('a bid comment is limited to a sane length and normalised', () => {
  assert.equal(actions.cleanBidComment('  250k   nhé '), '250k nhé');
  assert.equal(actions.cleanBidComment('a'.repeat(300)).length, 100);
  assert.equal(actions.cleanBidComment('   '), '');
});
