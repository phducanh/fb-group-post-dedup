'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { THEMES } = require('../desktop/ui/themes/theme-model.js');
const { PRESETS, presetFor, navSignature, detailKey } = require('../desktop/ui/themes/theme-motion.js');

const SMOOTH_PROPERTIES = ['transform', 'opacity', 'clipPath', 'filter', 'offset'];
const ui = { page: 'list', view: 'running', theme: '', query: '', yahooKinds: ['robo'] };

test('every theme has its own motion for rows, panels and detail', () => {
  const looks = THEMES.map(([id]) => {
    const preset = presetFor(id);
    ['row', 'block', 'detail'].forEach((part) => assert.ok(preset[part].from, `${id || 'default'}.${part}`));
    return JSON.stringify(preset.row);
  });

  assert.equal(new Set(looks).size, THEMES.length);
});

test('motion only animates compositor friendly properties', () => {
  Object.values(PRESETS).forEach((preset) => {
    ['row', 'block', 'detail'].forEach((part) => Object.keys(preset[part].from).forEach((name) => assert.ok(SMOOTH_PROPERTIES.includes(name), name)));
  });
});

test('motion never uses steps easing, which looks like dropped frames', () => {
  Object.values(PRESETS).forEach((preset) => ['row', 'block', 'detail'].forEach((part) => assert.doesNotMatch(preset[part].easing, /steps/)));
});

test('presetFor falls back to the default look', () => {
  assert.equal(presetFor('nope'), PRESETS['']);
});

test('navSignature changes on navigation, filters and theme but not while typing', () => {
  const base = navSignature(ui);

  [{ page: 'sales' }, { view: 'ended' }, { salesCategory: 'One Piece' }, { yahooKinds: ['robo', 'part'] }, { theme: 'pixel' }].forEach((change) =>
    assert.notEqual(navSignature({ ...ui, ...change }), base, JSON.stringify(change))
  );
  assert.equal(navSignature({ ...ui, query: 'gao', salesQuery: 'gao', selectedKey: 'a' }), base);
});

test('detailKey follows the post shown on the current page', () => {
  assert.equal(detailKey({ page: 'list', selectedKey: 'a' }), 'a');
  assert.equal(detailKey({ page: 'list', selectedKey: 'a', peekKey: 'h' }), 'h');
  assert.equal(detailKey({ page: 'sales', saleKey: 's', selectedKey: 'a' }), 's');
  assert.equal(detailKey({ page: 'yahoo', yahooSelectedId: 'y' }), 'y');
  assert.equal(detailKey({ page: 'settings', selectedKey: 'a' }), '');
});
