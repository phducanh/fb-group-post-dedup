'use strict';

// Thứ tự dòng ở màn Săn robo. yahoo-page.js chạy trong trình duyệt nên ở đây giả các mô-đun nó cần:
// phí về VN = giá món, không có dữ liệu giá thị trường.
const test = require('node:test');
const assert = require('node:assert/strict');

Object.assign(globalThis, {
  AppDom: {},
  AppFormat: {},
  YahooCatalog: { SERIES: [] },
  YahooAssess: { assess: () => ({}) },
  YahooFees: { estimate: (item) => ({ totalVnd: item.price }), priceInJpy: (item) => item.price },
  YahooMarket: { buildIndex: () => new Map(), marketFor: () => null, dealOf: () => ({ rank: 0 }), dealTag: () => null, isDeal: () => false },
});
require('../desktop/ui/yahoo-page.js');

const NOW = Date.UTC(2026, 0, 1);
const HOUR = 60 * 60 * 1000;
const item = (id, price, bids) => ({ id, price, bids, kind: 'robo', title: id, endTime: NOW + HOUR, firstSeenAt: NOW });
const ITEMS = [item('mid', 200, 3), item('cheap', 100, undefined), item('pricey', 300, 9)];

const idsSortedBy = (yahooSort) => {
  const state = { yahoo: { items: ITEMS, market: [], fees: {} } };
  return globalThis.AppYahoo.rowsFor(state, { yahooSort }, NOW).map((row) => row.item.id);
};

test('sorts by total cost, cheapest first', () => {
  assert.deepEqual(idsSortedBy('total'), ['cheap', 'mid', 'pricey']);
});

test('sorts by total cost, most expensive first', () => {
  assert.deepEqual(idsSortedBy('expensive'), ['pricey', 'mid', 'cheap']);
});

test('sorts by bid count, treating a missing count as zero', () => {
  assert.deepEqual(idsSortedBy('bids'), ['pricey', 'mid', 'cheap']);
});
