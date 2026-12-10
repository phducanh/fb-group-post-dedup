const test = require('node:test');
const assert = require('node:assert/strict');

const theme = require('../desktop/ui/themes/theme-model.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const NOW = 1_800_000_000_000;
const record = (key, remainingMs, extra = {}) => ({ key, deadlineAt: remainingMs === null ? null : NOW + remainingMs, ...extra });

test('normalizeTheme keeps known themes and falls back to the default', () => {
  assert.equal(theme.normalizeTheme('poster'), 'poster');
  assert.equal(theme.normalizeTheme('cockpit'), 'cockpit');
  assert.equal(theme.normalizeTheme('pixel'), 'pixel');
  assert.equal(theme.normalizeTheme('neon'), '');
  assert.equal(theme.normalizeTheme(undefined), '');
});

test('energyLevel drops from 5 to 1 as the deadline approaches', () => {
  assert.equal(theme.energyLevel(29 * MIN), 1);
  assert.equal(theme.energyLevel(2 * HOUR), 2);
  assert.equal(theme.energyLevel(11 * HOUR), 3);
  assert.equal(theme.energyLevel(23 * HOUR), 4);
  assert.equal(theme.energyLevel(48 * HOUR), 5);
  assert.equal(theme.energyLevel(undefined), 0);
});

test('formatClock shows mm:ss, adds hours and days when needed, never negative', () => {
  assert.equal(theme.formatClock(754 * 1000), '12:34');
  assert.equal(theme.formatClock(HOUR + 19 * MIN), '1:19:00');
  assert.equal(theme.formatClock(50 * HOUR), '2n 02h');
  assert.equal(theme.formatClock(-5000), '00:00');
});

test('pickTargets locks the most urgent running auction and lists the next ones', () => {
  const items = [record('late', 5 * HOUR), record('soon', 10 * MIN), record('mid', HOUR), record('over', -3 * HOUR), record('unknown', null)];
  const { locked, others } = theme.pickTargets(items, null, NOW);
  assert.equal(locked.record.key, 'soon');
  assert.equal(locked.remainingMs, 10 * MIN);
  assert.deepEqual(others.map((target) => target.record.key), ['mid', 'late']);
});

test('pickTargets locks the selected auction when it is still running', () => {
  const items = [record('soon', 10 * MIN), record('mid', HOUR)];
  assert.equal(theme.pickTargets(items, 'mid', NOW).locked.record.key, 'mid');
});

test('pickTargets ignores finished auctions and caps the other targets', () => {
  assert.equal(theme.pickTargets([record('bought', HOUR, { boughtOut: true })], 'bought', NOW).locked, null);
  const many = Array.from({ length: 9 }, (_, index) => record(`r${index}`, (index + 1) * HOUR));
  assert.equal(theme.pickTargets(many, null, NOW).others.length, theme.MAX_OTHER_TARGETS);
});

test('every bundled font referenced by the theme fonts stylesheet exists', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', 'desktop', 'ui', 'themes');
  const urls = [...fs.readFileSync(path.join(dir, 'fonts.css'), 'utf8').matchAll(/url\('([^']+)'\)/g)].map((match) => match[1]);
  assert.ok(urls.length > 0);
  urls.forEach((url) => assert.ok(fs.existsSync(path.join(dir, url)), url));
});

test('every theme stylesheet only styles under html[data-theme]', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', 'desktop', 'ui', 'themes');
  ['base.css', 'command.css', 'poster.css', 'cockpit.css', 'pixel.css', 'sidebar.css', 'motion.css', 'gallery.css', 'showcase.css', 'dxbox.css', 'cards.css'].forEach((file) => {
    const css = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Bỏ nội dung @keyframes và vỏ @media rồi xét từng bộ chọn.
    const flat = css.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '').replace(/@media[^{]+\{/g, '');
    const selectors = [...flat.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((match) => match[1].split(/,(?![^()]*\))/)).map((value) => value.trim()).filter(Boolean);
    selectors.forEach((selector) => assert.match(selector, /^html\[data-theme/, `${file}: ${selector}`));
  });
});

test('the three gallery themes are selectable and use the grid layout', () => {
  ['showcase', 'dxbox', 'cards'].forEach((id) => {
    assert.equal(theme.normalizeTheme(id), id);
    assert.equal(theme.isGridTheme(id), true);
  });
  assert.equal(theme.isGridTheme('poster'), false);
  assert.equal(theme.isGridTheme(''), false);
});

test('rankOf grades a card by how soon it ends', () => {
  assert.equal(theme.rankOf(59 * MIN), 'SSR');
  assert.equal(theme.rankOf(2 * HOUR), 'SR');
  assert.equal(theme.rankOf(30 * HOUR), 'R');
  assert.equal(theme.rankOf(0), 'R');
  assert.equal(theme.rankOf(undefined), 'R');
});

test('shortLeft fits on a price sticker', () => {
  assert.equal(theme.shortLeft(25 * MIN), "25'");
  assert.equal(theme.shortLeft(20 * 1000), "1'");
  assert.equal(theme.shortLeft(5 * HOUR + 10 * MIN), '5h');
  assert.equal(theme.shortLeft(50 * HOUR), '2n');
  assert.equal(theme.shortLeft(-1), '');
  assert.equal(theme.shortLeft(undefined), '');
});

test('pickDuel lists running auctions I bid on first, then watched ones', () => {
  const items = [record('watched', 10 * MIN, { highestBid: 5 }), record('mine', 5 * HOUR, { highestBid: 100 }), record('other', MIN), record('done', -3 * HOUR)];
  const duel = theme.pickDuel(items, { mine: { amount: 50 }, done: { amount: 1 } }, { watched: {}, mine: {} }, NOW);

  assert.deepEqual(duel.map((entry) => [entry.record.key, entry.state]), [['mine', 'outbid'], ['watched', 'watching']]);
});

test('pickDuel keeps only a few cards', () => {
  const items = Array.from({ length: 8 }, (_, index) => record(`r${index}`, (index + 1) * HOUR));
  const watch = Object.fromEntries(items.map((item) => [item.key, {}]));

  assert.equal(theme.pickDuel(items, {}, watch, NOW).length, theme.MAX_DUEL);
});
