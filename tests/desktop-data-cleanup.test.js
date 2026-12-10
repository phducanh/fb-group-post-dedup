'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { listCategories, planCleanup } = require('../desktop/ui/data-cleanup.js');
const { mergeBackups } = require('../auction-sync-merge.js');

const HOUR = 60 * 60 * 1000;
const NOW = new Date(2024, 9, 31, 20, 0).getTime();

function record(id, overrides = {}) {
  return { key: `g:${id}`, groupKey: 'g', postId: String(id), url: `https://www.facebook.com/groups/g/posts/${id}/`, deadlineAt: NOW + HOUR, ...overrides };
}

function sampleLocal() {
  const live = record(1);
  const expired = record(2, { deadlineAt: NOW - 2 * HOUR, deepScannedAt: NOW - 3 * HOUR });
  const boughtOut = record(3, { boughtOut: true });
  const markedDone = record(4, { manual: { done: true } });
  return {
    auctions: { [live.key]: live, [expired.key]: expired, [boughtOut.key]: boughtOut, [markedDone.key]: markedDone },
    auctionSamples: { 'g:1': { text: 'a' }, 'g:2': { text: 'b' } },
    auctionFinished: { 'g:2': NOW - HOUR },
    auctionHistory: { h1: { url: 'https://www.facebook.com/x' } },
    auctionPriceLog: { 'g:1': [[NOW, 100]] },
    auctionWatch: { 'g:1': { at: NOW } },
    auctionMyBids: { 'g:1': { amount: 100 } },
    auctionNotifications: [{ id: 'n1' }, { id: 'n2' }],
    auctionHiddenAuthors: ['A'],
    auctionAiCache: { x: {} },
    yahooAuctions: { y1: {}, y2: {} },
    yahooMarket: { q: {} },
  };
}

test('listCategories counts each kind of data and hides Yahoo unless the platform has it', () => {
  // Arrange
  const local = sampleLocal();

  // Act
  const withoutYahoo = listCategories(local, NOW);
  const withYahoo = listCategories(local, NOW, { yahoo: true });

  // Assert
  const counts = Object.fromEntries(withYahoo.map((item) => [item.id, item.count]));
  assert.deepEqual(counts, { finished: 3, posts: 4, history: 1, watch: 1, notifications: 2, hidden: 1, ai: 1, sales: 0, yahoo: 2 });
  assert.equal(withoutYahoo.some((item) => item.id === 'yahoo'), false);
  assert.ok(withYahoo.every((item) => item.label && item.hint));
});

test('listCategories treats missing storage as zero items', () => {
  assert.ok(listCategories({}, NOW, { yahoo: true }).every((item) => item.count === 0));
  assert.ok(listCategories(undefined, NOW).every((item) => item.count === 0));
});

test('planCleanup for finished posts keeps live posts and the finished list', () => {
  const writes = planCleanup(sampleLocal(), ['finished'], NOW);

  assert.deepEqual(Object.keys(writes).sort(), ['auctionSamples', 'auctions']);
  assert.deepEqual(Object.keys(writes.auctions), ['g:1']);
  assert.deepEqual(writes.auctionSamples, { 'g:1': { text: 'a' } });
});

test('planCleanup empties keys instead of dropping them and uses lists where storage expects lists', () => {
  const writes = planCleanup(sampleLocal(), ['history', 'watch', 'notifications', 'hidden', 'ai', 'yahoo'], NOW);

  assert.deepEqual(writes, {
    auctionHistory: {},
    auctionLiveGroups: {},
    auctionPriceLog: {},
    auctionWatch: {},
    auctionMyBids: {},
    auctionNotifications: [],
    auctionHiddenAuthors: [],
    auctionAiCache: {},
    yahooAuctions: {},
    yahooMarket: {},
  });
});

test('planCleanup lets clearing every post win over clearing only finished posts', () => {
  const writes = planCleanup(sampleLocal(), ['posts', 'finished'], NOW);

  assert.deepEqual(writes, { auctions: {}, auctionSamples: {}, auctionSkipped: {}, auctionFinished: {}, auctionSweepStatus: {}, auctionSweepResume: {} });
});

test('planCleanup ignores unknown ids, empty selections and does not touch the input', () => {
  const local = sampleLocal();
  const before = JSON.stringify(local);

  assert.deepEqual(planCleanup(local, [], NOW), {});
  assert.deepEqual(planCleanup(local, ['nope'], NOW), {});
  planCleanup(local, ['finished', 'posts', 'history'], NOW);
  assert.equal(JSON.stringify(local), before);
});

test('cleared data stays deleted after a GitHub sync with an unchanged remote', () => {
  // Arrange: base and remote are the last synced copy; this machine then clears history and watch.
  const synced = { local: { auctionHistory: sampleLocal().auctionHistory, auctionWatch: sampleLocal().auctionWatch }, sync: {} };
  const cleared = { local: { ...synced.local, ...planCleanup(sampleLocal(), ['history', 'watch'], NOW) }, sync: {} };

  // Act
  const merged = mergeBackups(synced, cleared, synced);

  // Assert
  assert.deepEqual(merged.local.auctionHistory, {});
  assert.deepEqual(merged.local.auctionWatch, {});
});
