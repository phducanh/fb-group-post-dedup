'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { filterRecords, groupOptions, authorId } = require('../auction-filter.js');

const records = [
  { key: 'a:1', groupKey: 'a', groupName: 'Máy ảnh cũ', product: 'Sony A7 III', authorName: 'Nguyễn Văn An', highestBid: 20000000 },
  { key: 'a:2', groupKey: 'a', groupName: 'Máy ảnh cũ', product: 'Canon R5', authorName: 'Trần Bình', startPrice: 5000000 },
  { key: 'b:3', groupKey: 'b', groupName: 'Đồ cũ', product: 'Giày Nike', authorName: 'Lê Cường' },
];
const keys = (list) => list.map((record) => record.key);

test('filterRecords with no filters returns everything', () => {
  assert.deepEqual(keys(filterRecords(records)), ['a:1', 'a:2', 'b:3']);
});

test('query needs every word and ignores accents and case', () => {
  assert.deepEqual(keys(filterRecords(records, { query: 'SONY a7' })), ['a:1']);
  assert.deepEqual(keys(filterRecords(records, { query: 'may anh' })), ['a:1', 'a:2']);
  assert.deepEqual(keys(filterRecords(records, { query: 'tran binh' })), ['a:2']);
  assert.deepEqual(keys(filterRecords(records, { query: 'xyz' })), []);
});

test('price range uses the highest bid, else the start price, and drops posts with no price', () => {
  assert.deepEqual(keys(filterRecords(records, { minPrice: 10000000 })), ['a:1']);
  assert.deepEqual(keys(filterRecords(records, { maxPrice: 6000000 })), ['a:2']);
  assert.deepEqual(keys(filterRecords(records, { minPrice: 1000000, maxPrice: 30000000 })), ['a:1', 'a:2']);
});

test('group, hidden sellers and watched-only combine', () => {
  assert.deepEqual(keys(filterRecords(records, { group: 'b' })), ['b:3']);
  assert.deepEqual(keys(filterRecords(records, {}, { hiddenAuthors: ['nguyen van an'] })), ['a:2', 'b:3']);
  assert.deepEqual(keys(filterRecords(records, { onlyWatched: true }, { watch: { 'a:2': {} } })), ['a:2']);
});

test('groupOptions lists each group once, sorted by name', () => {
  assert.deepEqual(groupOptions(records), [
    { key: 'b', name: 'Đồ cũ' },
    { key: 'a', name: 'Máy ảnh cũ' },
  ]);
});

test('authorId is stable across accents, case and spacing', () => {
  assert.equal(authorId('  Nguyễn  Văn An '), authorId('nguyen van an'));
});
