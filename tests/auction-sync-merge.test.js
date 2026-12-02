'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeBackups, sameData } = require('../auction-sync-merge.js');

const side = (local = {}, sync = {}) => ({ local, sync });
const rec = (key, price) => ({ key, currentPrice: price });

test('a record added on one side only shows up in the merge', () => {
  const base = side({ auctions: { 1: rec('1', 10) } });
  const local = side({ auctions: { 1: rec('1', 10), 2: rec('2', 20) } });
  const remote = side({ auctions: { 1: rec('1', 10), 3: rec('3', 30) } });

  const merged = mergeBackups(base, local, remote);

  assert.deepEqual(Object.keys(merged.local.auctions).sort(), ['1', '2', '3']);
});

test('a record changed on one side wins over the untouched side', () => {
  const base = side({ auctions: { 1: rec('1', 10) } });
  const local = side({ auctions: { 1: rec('1', 10) } });
  const remote = side({ auctions: { 1: rec('1', 99) } });

  assert.equal(mergeBackups(base, local, remote).local.auctions['1'].currentPrice, 99);
  assert.equal(mergeBackups(base, remote, local).local.auctions['1'].currentPrice, 99);
});

test('a deletion on one side propagates when the other side left the record alone', () => {
  const base = side({ auctionWatch: { 1: { key: '1' }, 2: { key: '2' } } });
  const local = side({ auctionWatch: { 2: { key: '2' } } });
  const remote = side({ auctionWatch: { 1: { key: '1' }, 2: { key: '2' } } });

  assert.deepEqual(Object.keys(mergeBackups(base, local, remote).local.auctionWatch), ['2']);
  assert.deepEqual(Object.keys(mergeBackups(base, remote, local).local.auctionWatch), ['2']);
});

test('a record deleted on one side but edited on the other is kept', () => {
  const base = side({ auctions: { 1: rec('1', 10) } });
  const local = side({ auctions: {} });
  const remote = side({ auctions: { 1: rec('1', 50) } });

  assert.equal(mergeBackups(base, local, remote).local.auctions['1'].currentPrice, 50);
});

test('when both sides change the same record the local copy wins', () => {
  const base = side({ auctions: { 1: rec('1', 10) } });
  const local = side({ auctions: { 1: rec('1', 20) } });
  const remote = side({ auctions: { 1: rec('1', 30) } });

  assert.equal(mergeBackups(base, local, remote).local.auctions['1'].currentPrice, 20);
});

test('string lists apply the additions and removals of both sides', () => {
  const base = side({ auctionHiddenAuthors: ['a', 'b'] }, { auctionKeywords: ['x', 'y'] });
  const local = side({ auctionHiddenAuthors: ['a', 'b', 'c'] }, { auctionKeywords: ['y'] });
  const remote = side({ auctionHiddenAuthors: ['b', 'd'] }, { auctionKeywords: ['x', 'y', 'z'] });

  const merged = mergeBackups(base, local, remote);

  assert.deepEqual(merged.local.auctionHiddenAuthors, ['b', 'c', 'd']);
  assert.deepEqual(merged.sync.auctionKeywords, ['y', 'z']);
});

test('deal lists compare whole deals, so editing a max price replaces the old deal', () => {
  const old = { keyword: 'a7', maxPrice: 100 };
  const base = side({}, { auctionDeals: [old] });
  const local = side({}, { auctionDeals: [{ keyword: 'a7', maxPrice: 150 }] });
  const remote = side({}, { auctionDeals: [old, { keyword: 'lens', maxPrice: 50 }] });

  const merged = mergeBackups(base, local, remote);

  assert.deepEqual(merged.sync.auctionDeals, [{ keyword: 'a7', maxPrice: 150 }, { keyword: 'lens', maxPrice: 50 }]);
});

test('price logs of both sides are united, ordered by time, without duplicate points', () => {
  const base = side({ auctionPriceLog: { 1: [[1, 10]] } });
  const local = side({ auctionPriceLog: { 1: [[1, 10], [2, 20]] } });
  const remote = side({ auctionPriceLog: { 1: [[1, 10], [3, 30]] } });

  assert.deepEqual(mergeBackups(base, local, remote).local.auctionPriceLog['1'], [[1, 10], [2, 20], [3, 30]]);
});

test('a setting changed on one side only is taken, and local wins when both changed', () => {
  const base = side({}, { auctionPace: 'fast', auctionReminders: 'watched', auctionMaxAgeDays: 7 });
  const local = side({}, { auctionPace: 'fast', auctionReminders: 'all', auctionMaxAgeDays: 14 });
  const remote = side({}, { auctionPace: 'careful', auctionReminders: 'watched', auctionMaxAgeDays: 30 });

  const merged = mergeBackups(base, local, remote);

  assert.equal(merged.sync.auctionPace, 'careful');
  assert.equal(merged.sync.auctionReminders, 'all');
  assert.equal(merged.sync.auctionMaxAgeDays, 14);
});

test('without a base (first sync on this device) both sides are united and local wins conflicts', () => {
  const local = side({ auctions: { 1: rec('1', 20) }, auctionHiddenAuthors: ['a'] }, { auctionPace: 'fast' });
  const remote = side({ auctions: { 1: rec('1', 30), 2: rec('2', 5) }, auctionHiddenAuthors: ['b'] }, { auctionPace: 'careful', auctionMaxAgeDays: 9 });

  const merged = mergeBackups(null, local, remote);

  assert.equal(merged.local.auctions['1'].currentPrice, 20);
  assert.equal(merged.local.auctions['2'].currentPrice, 5);
  assert.deepEqual(merged.local.auctionHiddenAuthors, ['a', 'b']);
  assert.equal(merged.sync.auctionPace, 'fast');
  assert.equal(merged.sync.auctionMaxAgeDays, 9);
});

test('merging never mutates its inputs', () => {
  const base = side({ auctions: { 1: rec('1', 10) } });
  const local = side({ auctions: { 2: rec('2', 20) } });
  const remote = side({ auctions: { 3: rec('3', 30) } });
  const snapshot = structuredClone([base, local, remote]);

  mergeBackups(base, local, remote);

  assert.deepEqual([base, local, remote], snapshot);
});

test('sameData ignores key order but tells a missing section from an empty one', () => {
  assert.equal(sameData(side({ auctions: { 1: { a: 1, b: 2 } } }), side({ auctions: { 1: { b: 2, a: 1 } } })), true);
  assert.equal(sameData(side({ auctions: {} }), side({})), false);
  assert.equal(sameData(side({ auctions: { 1: rec('1', 1) } }), side({ auctions: { 1: rec('1', 2) } })), false);
});
