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

test('readAlertSettings reads pace and quiet hours with safe defaults', () => {
  const defaults = alerts.readAlertSettings({});
  assert.equal(defaults.pace, 'fast');
  assert.deepEqual(defaults.quietHours, { enabled: false, from: '23:00', to: '07:00' });

  const custom = alerts.readAlertSettings({
    auctionPace: 'careful',
    auctionQuietHours: { enabled: true, from: '22:30', to: '06:15' },
  });
  assert.equal(custom.pace, 'careful');
  assert.deepEqual(custom.quietHours, { enabled: true, from: '22:30', to: '06:15' });

  const broken = alerts.readAlertSettings({ auctionPace: 'turbo', auctionQuietHours: { enabled: true, from: '25:99', to: 'abc' } });
  assert.equal(broken.pace, 'fast');
  assert.deepEqual(broken.quietHours, { enabled: true, from: '23:00', to: '07:00' });
});

test('isQuietNow handles overnight ranges, same-day ranges and the disabled case', () => {
  const at = (hour, minute = 0) => new Date(2024, 9, 31, hour, minute).getTime();
  const overnight = { enabled: true, from: '23:00', to: '07:00' };
  const daytime = { enabled: true, from: '13:00', to: '15:00' };

  assert.equal(alerts.isQuietNow(overnight, at(23, 30)), true);
  assert.equal(alerts.isQuietNow(overnight, at(2)), true);
  assert.equal(alerts.isQuietNow(overnight, at(7)), false);
  assert.equal(alerts.isQuietNow(overnight, at(12)), false);
  assert.equal(alerts.isQuietNow(daytime, at(14)), true);
  assert.equal(alerts.isQuietNow(daytime, at(15)), false);
  assert.equal(alerts.isQuietNow({ ...overnight, enabled: false }, at(2)), false);
  assert.equal(alerts.isQuietNow({ enabled: true, from: '08:00', to: '08:00' }, at(8)), false);
  assert.equal(alerts.isQuietNow(undefined, at(2)), false);
});

test('nextAutoSweep stays silent in quiet hours and after too many automatic sweeps in an hour', () => {
  const near = record('1', { deadlineAt: NOW + 10 * MIN });
  const base = { mode: 'watched', records: [near], watch: { 1: {} }, lastFinishedAt: NOW - 5 * MIN, isRunning: false, now: NOW };
  const quiet = { enabled: true, from: '19:00', to: '21:00' };

  assert.equal(alerts.nextAutoSweep(base), 'watched');
  assert.equal(alerts.nextAutoSweep({ ...base, quiet }), null);

  const recent = (count) => Array.from({ length: count }, (_, index) => NOW - (index + 1) * MIN);
  assert.equal(alerts.nextAutoSweep({ ...base, pace: 'careful', recentAutoSweeps: recent(7) }), 'watched');
  assert.equal(alerts.nextAutoSweep({ ...base, pace: 'careful', recentAutoSweeps: recent(8) }), null);
  assert.equal(alerts.nextAutoSweep({ ...base, pace: 'normal', recentAutoSweeps: recent(8) }), 'watched');
  // Lượt quét cũ hơn 1 giờ không tính.
  assert.equal(alerts.nextAutoSweep({ ...base, pace: 'careful', recentAutoSweeps: Array(20).fill(NOW - 2 * 60 * MIN) }), 'watched');
});

test('stepDelayMs picks a random delay inside the range of the chosen pace', () => {
  assert.equal(alerts.stepDelayMs('fast', () => 0.5), 0);
  assert.equal(alerts.stepDelayMs('normal', () => 0), 2000);
  assert.equal(alerts.stepDelayMs('normal', () => 1), 6000);
  assert.equal(alerts.stepDelayMs('careful', () => 0.5), 10500);
  assert.equal(alerts.stepDelayMs('unknown', () => 0.5), 0);
});

test('outbidAlerts warns once per new higher price and distinguishes passing the limit', () => {
  const myBids = { 1: { amount: 100000, limit: 150000 } };
  const live = (price) => [record('1', { highestBid: price })];

  assert.equal(alerts.outbidAlerts({ records: live(100000), myBids, now: NOW }).alerts.length, 0);

  const outbid = alerts.outbidAlerts({ records: live(120000), myBids, now: NOW });
  assert.equal(outbid.alerts.length, 1);
  assert.match(outbid.alerts[0].title, /vượt giá/);
  assert.equal(outbid.myBids['1'].lastAlertPrice, 120000);
  assert.equal(myBids['1'].lastAlertPrice, undefined);

  assert.equal(alerts.outbidAlerts({ records: live(120000), myBids: outbid.myBids, now: NOW }).alerts.length, 0);

  const beyond = alerts.outbidAlerts({ records: live(160000), myBids: outbid.myBids, now: NOW });
  assert.equal(beyond.alerts.length, 1);
  assert.match(beyond.alerts[0].title, /giới hạn/);
});

test('outbidAlerts ignores ended posts and posts without a bid of mine', () => {
  const myBids = { 1: { amount: 100000 } };
  const ended = record('1', { highestBid: 200000, deadlineAt: NOW - MIN });
  const stranger = record('2', { highestBid: 200000 });

  assert.equal(alerts.outbidAlerts({ records: [ended, stranger], myBids, now: NOW }).alerts.length, 0);
});

test('cleanDeals keeps valid entries, dedupes by keyword and drops bad prices', () => {
  const deals = alerts.cleanDeals([
    { keyword: ' Iphone  13 ', maxPrice: 8000000, aliases: ['ip13', 'IP13', 'iphone 13', ''] },
    { keyword: 'iphone 13', maxPrice: 5000000 },
    { keyword: 'lego', maxPrice: 0 },
    { keyword: 'sony', maxPrice: 'abc' },
    { keyword: '', maxPrice: 1000 },
    null,
    'text',
  ]);

  assert.deepEqual(deals, [{ keyword: 'Iphone 13', maxPrice: 8000000, aliases: ['ip13'] }]);
  assert.deepEqual(alerts.cleanDeals(undefined), []);
});

test('buildDeal reads Vietnamese prices and comma separated aliases, rejects invalid input', () => {
  assert.deepEqual(alerts.buildDeal({ keyword: 'gạo gấu', price: '8,5tr', aliases: 'gao au, ấu 5kg ,' }), {
    keyword: 'gạo gấu',
    maxPrice: 8500000,
    aliases: ['gao au', 'ấu 5kg'],
  });
  assert.equal(alerts.buildDeal({ keyword: '  ', price: '8tr' }), null);
  assert.equal(alerts.buildDeal({ keyword: 'sony', price: 'abc' }), null);
  assert.deepEqual(alerts.buildDeal({ keyword: 'sony', price: '800k' }).aliases, []);
});

test('readAlertSettings exposes cleaned deals and defaults to none', () => {
  assert.deepEqual(alerts.readAlertSettings({}).deals, []);
  const stored = { auctionDeals: [{ keyword: 'sony', maxPrice: 1000000 }] };
  assert.deepEqual(alerts.readAlertSettings(stored).deals, [{ keyword: 'sony', maxPrice: 1000000, aliases: [] }]);
});

test('matchesDeal matches the keyword or any alias, ignoring case and accents', () => {
  const deal = { keyword: 'gạo gấu', maxPrice: 300000, aliases: ['gao au'] };

  assert.equal(alerts.matchesDeal(record('1', { product: 'GAO GAU 5kg' }), deal), true);
  assert.equal(alerts.matchesDeal(record('1', { product: 'Gạo ấu loại 1' }), deal), true);
  assert.equal(alerts.matchesDeal(record('1', { product: 'Gạo ST25' }), deal), false);
});

test('dealAlerts reports live posts priced at or under the ceiling, once each', () => {
  const deals = [{ keyword: 'sony', maxPrice: 5000000, aliases: [] }];
  const cheap = record('1', { product: 'Sony A7', currentPrice: 4000000 });
  const pricey = record('2', { product: 'Sony A7 II', currentPrice: 6000000 });
  const other = record('3', { product: 'Canon R5', currentPrice: 1000000 });

  const first = alerts.dealAlerts({ records: [cheap, pricey, other], deals, sent: {}, now: NOW });
  assert.equal(first.alerts.length, 1);
  assert.equal(first.alerts[0].key, '1');
  assert.match(first.alerts[0].title, /sony/i);
  assert.match(first.alerts[0].message, /4\.000\.000/);
  assert.match(first.alerts[0].message, /5\.000\.000/);

  const second = alerts.dealAlerts({ records: [cheap], deals, sent: first.sent, now: NOW });
  assert.equal(second.alerts.length, 0);
});

test('dealAlerts falls back to start price, accepts a cheap buy-now, and ignores unknown prices', () => {
  const deals = [{ keyword: 'sony', maxPrice: 5000000, aliases: [] }];
  const startOnly = record('1', { product: 'Sony', startPrice: 3000000 });
  const buyNow = record('2', { product: 'Sony', currentPrice: 9000000, buyNowPrice: 4500000 });
  const noPrice = record('3', { product: 'Sony' });

  const keys = alerts.dealAlerts({ records: [startOnly, buyNow, noPrice], deals, sent: {}, now: NOW }).alerts.map((item) => item.key);
  assert.deepEqual(keys.sort(), ['1', '2']);
});

test('dealAlerts skips ended posts and does nothing without deals', () => {
  const deals = [{ keyword: 'sony', maxPrice: 5000000, aliases: [] }];
  const ended = record('1', { product: 'Sony', currentPrice: 1000000, deadlineAt: NOW - MIN });
  const bought = record('2', { product: 'Sony', currentPrice: 1000000, boughtOut: true });

  assert.equal(alerts.dealAlerts({ records: [ended, bought], deals, sent: {}, now: NOW }).alerts.length, 0);
  assert.equal(alerts.dealAlerts({ records: [record('3', { product: 'Sony', currentPrice: 1 })], deals: [], sent: {}, now: NOW }).alerts.length, 0);
});

test('dealAlerts sends the biggest discounts first and leaves the rest for the next check', () => {
  const deals = [{ keyword: 'sony', maxPrice: 1000000, aliases: [] }];
  const records = Array.from({ length: 7 }, (_, index) => record(String(index + 1), { product: 'Sony', currentPrice: 900000 - index * 100000 }));

  const first = alerts.dealAlerts({ records, deals, sent: {}, now: NOW });
  assert.equal(first.alerts.length, 5);
  assert.equal(first.alerts[0].key, '7');
  const second = alerts.dealAlerts({ records, deals, sent: first.sent, now: NOW });
  assert.deepEqual(second.alerts.map((item) => item.key).sort(), ['1', '2']);
});

// --- Nhật ký thông báo (xem lại trong app) ---

const DAY = 24 * 60 * MIN;
const sentItem = (overrides = {}) => ({ kind: 'reminder', key: 'g:1', url: 'https://www.facebook.com/groups/1/posts/1/', title: 'Còn 10 phút nữa kết thúc', message: 'Máy ảnh Sony', ...overrides });

test('appendNotificationLog puts new notifications first and keeps only the fields worth showing', () => {
  const old = [{ id: 'old', at: NOW - MIN, kind: 'price', title: 'Giá tăng', message: 'Lens' }];
  const log = alerts.appendNotificationLog(old, [sentItem({ extra: 'bỏ' }), sentItem({ kind: 'outbid', title: 'Bạn bị vượt giá' })], NOW);

  assert.deepEqual(log.map((entry) => entry.title), ['Còn 10 phút nữa kết thúc', 'Bạn bị vượt giá', 'Giá tăng']);
  assert.deepEqual(log[0], { id: `${NOW}:0`, at: NOW, kind: 'reminder', title: 'Còn 10 phút nữa kết thúc', message: 'Máy ảnh Sony', url: sentItem().url, key: 'g:1' });
  assert.notEqual(log[0].id, log[1].id);
});

test('appendNotificationLog drops entries older than 30 days, caps the size and never mutates', () => {
  const stale = { id: 'stale', at: NOW - 31 * DAY, kind: 'price', title: 'cũ', message: '' };
  const many = Array.from({ length: 250 }, (_, index) => ({ id: `e${index}`, at: NOW - index * MIN, kind: 'price', title: `t${index}`, message: '' }));
  const input = [...many, stale];
  const frozen = JSON.stringify(input);

  const log = alerts.appendNotificationLog(input, [sentItem()], NOW);

  assert.equal(log.length, 200);
  assert.ok(!log.some((entry) => entry.id === 'stale'));
  assert.equal(JSON.stringify(input), frozen);
});

test('appendNotificationLog tolerates a missing or corrupt log and items without a link', () => {
  const log = alerts.appendNotificationLog('rác', [{ title: 'Bộ đọc có thể đã hỏng', message: 'Facebook đổi giao diện' }], NOW);
  assert.deepEqual(log, [{ id: `${NOW}:0`, at: NOW, kind: 'other', title: 'Bộ đọc có thể đã hỏng', message: 'Facebook đổi giao diện' }]);
  assert.deepEqual(alerts.appendNotificationLog(undefined, [], NOW), []);
});

test('unreadNotifications counts entries newer than the last visit', () => {
  const log = [{ at: NOW }, { at: NOW - MIN }, { at: NOW - 2 * MIN }];
  assert.equal(alerts.unreadNotifications(log, NOW - MIN), 1);
  assert.equal(alerts.unreadNotifications(log, 0), 3);
  assert.equal(alerts.unreadNotifications(undefined, 0), 0);
});

test('searchNotifications matches every word in the title or message, ignoring accents', () => {
  const log = [
    { id: 'a', title: 'Bạn bị vượt giá', message: 'Máy ảnh Sony A7' },
    { id: 'b', title: 'Kèo rẻ: lens', message: 'Lens Canon 50mm' },
  ];
  assert.deepEqual(alerts.searchNotifications(log, 'sony vuot').map((entry) => entry.id), ['a']);
  assert.deepEqual(alerts.searchNotifications(log, 'LENS').map((entry) => entry.id), ['b']);
  assert.deepEqual(alerts.searchNotifications(log, '  ').map((entry) => entry.id), ['a', 'b']);
});
