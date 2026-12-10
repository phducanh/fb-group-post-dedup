'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BIG_GROUPS } = require('../auction-ai-group.js');
const { parseAnswers, buildPrompt } = require('../auction-sale-ai.js');
const { CATEGORIES, categoryOf } = require('../desktop/ui/sale-category.js');

const row = (title, analysis = null) => ({ listing: { title }, analysis });

test('categories match the fixed big groups of price history', () => {
  assert.deepEqual(CATEGORIES.map((entry) => entry.name), BIG_GROUPS);
});

test('categoryOf trusts the AI category when it is a known one', () => {
  assert.equal(categoryOf(row('thanh lý robo', { category: 'Dragon Ball', product: 'Gao King' })), 'Dragon Ball');
});

test('categoryOf guesses from the product name when AI gave none', () => {
  const cases = [
    ['pass bộ DX Gao King đủ box', 'Super Sentai'],
    ['Power Rangers megazord', 'Super Sentai'],
    ['thắt lưng Kamen Rider Build', 'Kamen Rider'],
    ['mô hình Gokuu ssj', 'Dragon Ball'],
    ['Luffy gear 5', 'One Piece'],
    ['nendoroid Hatsune Miku', 'Anime & game khác'],
    ['Iron Man mark 5', 'Marvel & DC'],
    ['Gundam RG', 'Gundam & mecha khác'],
    ['ly sứ cũ', 'Đồ khác'],
  ];
  cases.forEach(([title, expected]) => assert.equal(categoryOf(row(title)), expected, title));
});

test('categoryOf ignores an unknown AI category', () => {
  assert.equal(categoryOf(row('Gundam HG', { category: 'xe cộ' })), 'Gundam & mecha khác');
});

test('sale AI answers keep only a known category', () => {
  const answers = parseAnswers(JSON.stringify([{ id: 0, category: 'One Piece' }, { id: 1, category: 'xe' }]), 2);

  assert.equal(answers.get(0).category, 'One Piece');
  assert.equal(answers.get(1).category, '');
  assert.match(buildPrompt([], [], [], ''), /"category"/);
});
