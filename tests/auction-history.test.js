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

test('entryOf only records finished sessions that have both a price and a product', () => {
  assert.equal(history.entryOf(finished('1', 'Sony A7', 5000000), NOW).price, 5000000);
  assert.equal(history.entryOf(finished('1', 'Sony A7', 5000000, { deadlineAt: NOW + DAY, deepScannedAt: null }), NOW), null);
  assert.equal(history.entryOf(finished('1', 'Sony A7', null), NOW), null);
  assert.equal(history.entryOf(finished('1', '', 5000000), NOW), null);
  assert.equal(history.entryOf(finished('1', 'Sony A7', 5000000, { unavailable: true }), NOW), null);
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
