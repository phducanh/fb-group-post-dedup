'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const alerts = require('../auction-alerts.js');

const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const MIN = 60 * 1000;

function record(key, overrides = {}) {
  return {
    key,
    postId: key,
    url: `https://www.facebook.com/groups/1/posts/${key}/`,
    product: `Máy ảnh ${key}`,
    deadlineAt: NOW + 60 * MIN,
    firstSeenAt: NOW - MIN,
    updatedAt: NOW,
    ...overrides,
  };
}

test('readAlertSettings falls back to safe defaults and cleans keywords', () => {
  const settings = alerts.readAlertSettings({
    auctionReminders: 'weird',
    auctionBackgroundSweep: 'all',
    auctionKeywords: [' Sony  A7 ', 'sony a7', '', 5],
  });

  assert.equal(settings.reminders, 'watched');
  assert.equal(settings.backgroundSweep, 'all');
  assert.deepEqual(settings.keywords, ['Sony A7', '5']);
});

test('matchesKeyword needs every word, ignores case and accents', () => {
  const item = record('1', { product: 'Máy ảnh Sony A7 III', text: 'Tình trạng 99%' });

  assert.equal(alerts.matchesKeyword(item, 'may anh SONY'), true);
  assert.equal(alerts.matchesKeyword(item, 'sony a7'), true);
  assert.equal(alerts.matchesKeyword(item, 'canon'), false);
  assert.equal(alerts.matchesKeyword(item, '  '), false);
});

test('dueReminders reminds a watched post once per lead and only the nearest lead', () => {
  const watch = { 1: {} };
  const records = [record('1', { deadlineAt: NOW + 9 * MIN })];

  const first = alerts.dueReminders({ records, watch, mode: 'watched', sent: {}, now: NOW });
  assert.equal(first.due.length, 1);
  assert.equal(first.due[0].lead, 10);
  assert.match(first.due[0].title, /Còn 9 phút/);
  assert.deepEqual([...first.sent['1']].sort((a, b) => a - b), [10, 30]);

  const again = alerts.dueReminders({ records, watch, mode: 'watched', sent: first.sent, now: NOW + MIN });
  assert.equal(again.due.length, 0);

  const closer = alerts.dueReminders({ records, watch, mode: 'watched', sent: first.sent, now: NOW + 8 * MIN });
  assert.equal(closer.due.length, 1);
  assert.equal(closer.due[0].lead, 2);
});

test('dueReminders ignores unwatched posts unless mode is all, and ended posts always', () => {
  const near = record('1', { deadlineAt: NOW + 5 * MIN });
  const ended = record('2', { deadlineAt: NOW - 5 * MIN });
  const bought = record('3', { deadlineAt: NOW + 5 * MIN, boughtOut: true });
  const remind = (records, watch, mode) => alerts.dueReminders({ records, watch, mode, sent: {}, now: NOW }).due.length;

  assert.equal(remind([near], {}, 'watched'), 0);
  assert.equal(remind([near], {}, 'all'), 1);
  assert.equal(remind([near], { 1: {} }, 'off'), 0);
  assert.equal(remind([ended, bought], { 2: {}, 3: {} }, 'all'), 0);
});

test('dueReminders does not mutate its input', () => {
  const sent = { 1: [30] };
  const records = [record('1', { deadlineAt: NOW + 5 * MIN })];
  alerts.dueReminders({ records, watch: { 1: {} }, mode: 'watched', sent, now: NOW });

  assert.deepEqual(sent, { 1: [30] });
});

test('priceAlerts stays silent on the first price and alerts when it rises', () => {
  const watch = { 1: { addedAt: 1 } };
  const first = alerts.priceAlerts({ records: [record('1', { highestBid: 100000 })], watch, now: NOW });
  assert.equal(first.alerts.length, 0);
  assert.equal(first.watch['1'].lastPrice, 100000);

  const same = alerts.priceAlerts({ records: [record('1', { highestBid: 100000 })], watch: first.watch, now: NOW });
  assert.equal(same.alerts.length, 0);

  const higher = alerts.priceAlerts({ records: [record('1', { highestBid: 150000 })], watch: first.watch, now: NOW });
  assert.equal(higher.alerts.length, 1);
  assert.equal(higher.alerts[0].previous, 100000);
  assert.equal(higher.watch['1'].lastPrice, 150000);
  assert.equal(watch['1'].lastPrice, undefined);
});

test('priceAlerts skips ended posts and posts that are not watched', () => {
  const watch = { 1: { lastPrice: 100000 } };
  const ended = record('1', { highestBid: 200000, deadlineAt: NOW - MIN });
  const stranger = record('2', { highestBid: 200000 });

  assert.equal(alerts.priceAlerts({ records: [ended, stranger], watch, now: NOW }).alerts.length, 0);
});

test('keywordAlerts reports fresh matches once and caps the burst', () => {
  const records = [record('1', { product: 'Sony A7' }), record('2', { product: 'Canon R5' })];
  const first = alerts.keywordAlerts({ records, keywords: ['sony'], sent: {}, now: NOW });
  assert.equal(first.alerts.length, 1);
  assert.match(first.alerts[0].title, /sony/);

  const second = alerts.keywordAlerts({ records, keywords: ['sony'], sent: first.sent, now: NOW });
  assert.equal(second.alerts.length, 0);

  const many = Array.from({ length: 9 }, (_, index) => record(String(index + 10), { product: 'Sony' }));
  assert.equal(alerts.keywordAlerts({ records: many, keywords: ['sony'], sent: {}, now: NOW }).alerts.length, 5);
});

test('keywordAlerts ignores old posts so a new keyword does not flood', () => {
  const old = record('1', { product: 'Sony', firstSeenAt: NOW - 24 * 60 * MIN });

  assert.equal(alerts.keywordAlerts({ records: [old], keywords: ['sony'], sent: {}, now: NOW }).alerts.length, 0);
  assert.equal(alerts.keywordAlerts({ records: [record('1')], keywords: [], sent: {}, now: NOW }).alerts.length, 0);
});

test('pruneByKeys drops state of posts no longer in the list', () => {
  assert.deepEqual(alerts.pruneByKeys({ 1: [30], 2: [10] }, [record('1')]), { 1: [30] });
});

test('nextAutoSweep: off never sweeps, watched sweeps near-deadline watched posts, all adds an hourly full sweep', () => {
  const near = record('1', { deadlineAt: NOW + 10 * MIN });
  const far = record('2', { deadlineAt: NOW + 5 * 60 * MIN });
  const base = { records: [near, far], watch: { 1: {}, 2: {} }, lastFinishedAt: NOW - 5 * MIN, isRunning: false, now: NOW };
  const decide = (overrides) => alerts.nextAutoSweep({ ...base, ...overrides });

  assert.equal(decide({ mode: 'off' }), null);
  assert.equal(decide({ mode: 'watched' }), 'watched');
  assert.equal(decide({ mode: 'watched', isRunning: true }), null);
  assert.equal(decide({ mode: 'watched', lastFinishedAt: NOW - MIN }), null);
  assert.equal(decide({ mode: 'watched', records: [far] }), null);
  assert.equal(decide({ mode: 'all', records: [far], lastFinishedAt: NOW - 30 * MIN }), null);
  assert.equal(decide({ mode: 'all', records: [far], lastFinishedAt: NOW - 61 * MIN }), 'full');
});

test('healthVerdict warns when the parser suddenly finds nothing or far less than usual', () => {
  const usual = [8, 9, 10, 8].map((seen, index) => ({ roots: 30, seen, at: index }));
  assert.equal(alerts.healthVerdict(usual), null);

  assert.match(alerts.healthVerdict([...usual, { roots: 30, seen: 0, at: 9 }]), /không nhận được bài đấu giá nào/);
  assert.match(alerts.healthVerdict([...usual, { roots: 30, seen: 1, at: 9 }]), /tụt còn 1/);
});

test('healthVerdict stays quiet without enough history or on legitimately quiet groups', () => {
  assert.equal(alerts.healthVerdict([]), null);
  assert.equal(alerts.healthVerdict([{ roots: 30, seen: 0, at: 1 }]), null);
  const quiet = [1, 0, 1, 0, 0].map((seen, index) => ({ roots: 30, seen, at: index }));
  assert.equal(alerts.healthVerdict(quiet), null);
});

test('recordSweepHealth keeps only the latest entries', () => {
  let history = [];
  for (let index = 0; index < 30; index += 1) {
    history = alerts.recordSweepHealth(history, { roots: 1, seen: 1, at: index });
  }
  assert.equal(history.length, 20);
  assert.equal(history[19].at, 29);
});
