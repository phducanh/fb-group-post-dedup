'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBackup, parseBackup } = require('../auction-backup.js');

const NOW = 1700000000000;
const local = {
  auctions: { 'a:1': { key: 'a:1', groupKey: 'a' } },
  auctionFinished: { 'a:2': NOW },
  auctionWatch: { 'a:1': { lastPrice: 5 } },
  auctionSamples: { huge: 'not exported' },
};
const sync = {
  auctionGroups: ['1', '2'],
  auctionKeywords: ['sony'],
  auctionDeals: [{ keyword: 'sony', maxPrice: 5000000, aliases: [] }],
  auctionMaxAgeDays: 7,
  unrelated: true,
};

test('buildBackup keeps only the known keys', () => {
  const backup = buildBackup(local, sync, NOW);

  assert.equal(backup.app, 'group-post-dedup');
  assert.equal(backup.exportedAt, NOW);
  assert.deepEqual(Object.keys(backup.local).sort(), ['auctionFinished', 'auctionWatch', 'auctions']);
  assert.deepEqual(Object.keys(backup.sync).sort(), ['auctionDeals', 'auctionGroups', 'auctionKeywords', 'auctionMaxAgeDays']);
});

test('a backup round-trips through JSON', () => {
  const result = parseBackup(JSON.stringify(buildBackup(local, sync, NOW)));

  assert.equal(result.ok, true);
  assert.deepEqual(result.local.auctions, local.auctions);
  assert.deepEqual(result.sync.auctionGroups, ['1', '2']);
  assert.deepEqual(result.problems, []);
});

test('parseBackup rejects empty, non-JSON, foreign and future-version files', () => {
  assert.equal(parseBackup('').ok, false);
  assert.match(parseBackup('{oops').error, /JSON/);
  assert.match(parseBackup('{"a":1}').error, /Không phải file sao lưu/);
  assert.match(parseBackup(JSON.stringify({ app: 'group-post-dedup', version: 99, local: {} })).error, /chưa được hỗ trợ/);
  assert.match(parseBackup(JSON.stringify({ app: 'group-post-dedup', version: 1 })).error, /không có dữ liệu/);
});

test('parseBackup drops invalid values and unknown keys but keeps the valid ones', () => {
  const text = JSON.stringify({
    app: 'group-post-dedup',
    version: 1,
    local: { auctions: 'broken', auctionFinished: { x: 1 }, evil: { a: 1 } },
    sync: { auctionGroups: [1, 2], auctionMaxAgeDays: -3, auctionReminders: 'all' },
  });
  const result = parseBackup(text);

  assert.equal(result.ok, true);
  assert.deepEqual(result.local, { auctionFinished: { x: 1 } });
  assert.deepEqual(result.sync, { auctionReminders: 'all' });
  assert.equal(result.problems.length, 3);
});

test('parseBackup refuses records and history whose link is not a Facebook link', () => {
  const text = JSON.stringify({
    app: 'group-post-dedup',
    version: 1,
    local: {
      auctions: { 'a:1': { key: 'a:1', url: 'javascript:alert(1)' } },
      auctionHistory: { 'a:1': { key: 'a:1', url: 'https://evil.example.com/x' } },
      auctionFinished: { 'a:1': 1 },
    },
  });
  const result = parseBackup(text);

  assert.deepEqual(result.local, { auctionFinished: { 'a:1': 1 } });
  assert.equal(result.problems.length, 2);
});

test('backup carries my bids, price logs, pace and quiet hours, and rejects malformed ones', () => {
  const good = {
    app: 'group-post-dedup',
    version: 1,
    local: { auctionMyBids: { 'a:1': { amount: 5 } }, auctionPriceLog: { 'a:1': [[1, 5]] } },
    sync: { auctionPace: 'normal', auctionQuietHours: { enabled: true, from: '23:00', to: '07:00' } },
  };
  const result = parseBackup(JSON.stringify(good));
  assert.deepEqual(result.local, good.local);
  assert.deepEqual(result.sync, good.sync);

  const bad = parseBackup(JSON.stringify({ ...good, local: { auctionPriceLog: { 'a:1': 'x' } }, sync: { auctionPace: 'turbo', auctionQuietHours: { enabled: true, from: '25:00', to: '07:00' } } }));
  assert.equal(bad.ok, false);
});
