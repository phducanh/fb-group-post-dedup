'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const history = require('../auction-history.js');

const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

function finished(key, product, price, overrides = {}) {
  return {
    key,
    url: `https://x/${key}`,
    product,
    highestBid: price,
    deadlineAt: NOW - 2 * DAY,
    deepScannedAt: NOW - DAY,
    groupName: 'Nhóm A',
    updatedAt: NOW - DAY,
    ...overrides,
  };
}

test('only finished sessions that have both a price and a product are recorded', () => {
  assert.equal(history.entriesOf(finished('1', 'Sony A7', 5000000), NOW)[0].price, 5000000);
  assert.deepEqual(history.entriesOf(finished('1', 'Sony A7', 5000000, { deadlineAt: NOW + DAY, deepScannedAt: null }), NOW), []);
  assert.deepEqual(history.entriesOf(finished('1', 'Sony A7', null), NOW), []);
  assert.deepEqual(history.entriesOf(finished('1', '', 5000000), NOW), []);
  assert.deepEqual(history.entriesOf(finished('1', 'Sony A7', 5000000, { unavailable: true }), NOW), []);
});

test('mergeHistory adds finished sessions, keeps the higher price, and does not mutate', () => {
  const before = { 1: { key: '1', product: 'Sony A7', price: 4000000, endedAt: NOW - DAY } };
  const after = history.mergeHistory(before, [finished('1', 'Sony A7', 5000000), finished('2', 'Canon R5', 9000000)], NOW);

  assert.equal(after['1'].price, 5000000);
  assert.equal(after['2'].price, 9000000);
  assert.equal(before['1'].price, 4000000);
});

test('mergeHistory drops entries older than a year', () => {
  const old = finished('1', 'Sony A7', 5000000, { deadlineAt: NOW - 400 * DAY });
  assert.deepEqual(history.mergeHistory({}, [old], NOW), {});
});

test('findSimilar matches the same product regardless of auction boilerplate and accents', () => {
  const store = history.mergeHistory(
    {},
    [
      finished('1', 'Máy ảnh Sony A7 III', 20000000, { deadlineAt: NOW - 10 * DAY }),
      finished('2', 'Sony A7 III máy ảnh', 22000000, { deadlineAt: NOW - 3 * DAY }),
      finished('3', 'Canon R5', 40000000),
    ],
    NOW
  );
  const result = history.findSimilar(store, { key: '9', product: 'May anh Sony A7 III' });

  assert.equal(result.count, 2);
  assert.equal(result.last.key, '2');
  assert.equal(result.median, 21000000);
  assert.equal(result.min, 20000000);
  assert.equal(result.max, 22000000);
});

test('findSimilar excludes the record itself, unrelated items and too-vague single words', () => {
  const store = history.mergeHistory({}, [finished('1', 'Sony A7 III', 20000000), finished('2', 'Sony Bravia TV', 9000000)], NOW);

  assert.equal(history.findSimilar(store, { key: '1', product: 'Sony A7 III' }), null);
  assert.equal(history.findSimilar(store, { key: '9', product: 'Sony' }), null);
  assert.equal(history.findSimilar(store, { key: '9', product: '' }), null);
});

test('appendPricePoints records a point only when the price changes and keeps the log bounded', () => {
  const live = (price) => ({ key: 'a', highestBid: price, deadlineAt: NOW + DAY });
  const first = history.appendPricePoints({}, [live(100000)], NOW);
  assert.deepEqual(first, { a: [[NOW, 100000]] });

  const same = history.appendPricePoints(first, [live(100000)], NOW + 1000);
  assert.deepEqual(same, first);

  const higher = history.appendPricePoints(first, [live(150000)], NOW + 5000);
  assert.deepEqual(higher.a, [[NOW, 100000], [NOW + 5000, 150000]]);
  assert.deepEqual(first, { a: [[NOW, 100000]] });

  let log = {};
  for (let index = 1; index <= 120; index += 1) log = history.appendPricePoints(log, [live(index * 1000)], NOW + index);
  assert.equal(log.a.length, 80);
  assert.equal(log.a[0][1], 41000);
  assert.equal(log.a[79][1], 120000);
});

test('appendPricePoints skips posts without a price and drops logs of posts that left the list', () => {
  const log = { gone: [[NOW, 5]], a: [[NOW, 100000]] };
  const next = history.appendPricePoints(log, [{ key: 'a', highestBid: 100000 }, { key: 'b' }], NOW + 1);

  assert.deepEqual(Object.keys(next), ['a']);
});
