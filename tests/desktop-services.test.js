'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { classifyFacebookUrl, sessionProblem } = require('../desktop/lib/facebook-session.js');
const { planBackup, createBackups } = require('../desktop/lib/backups.js');
const { trayInfo, compactRemaining } = require('../desktop/lib/tray-info.js');
const { createStorage } = require('../desktop/lib/storage.js');

const DAY = 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const NOW = new Date(2024, 9, 31, 20, 0).getTime();

test('classifyFacebookUrl spots login and checkpoint pages and ignores normal ones', () => {
  assert.equal(classifyFacebookUrl('https://www.facebook.com/login/?next=%2Fgroups%2F1'), 'login');
  assert.equal(classifyFacebookUrl('https://www.facebook.com/login.php'), 'login');
  assert.equal(classifyFacebookUrl('https://web.facebook.com/checkpoint/1501092823525282/'), 'checkpoint');
  assert.equal(classifyFacebookUrl('https://www.facebook.com/two_step_verification/authentication/'), 'checkpoint');
  assert.equal(classifyFacebookUrl('https://www.facebook.com/groups/316605308060947/'), null);
  assert.equal(classifyFacebookUrl('https://www.facebook.com/groups/login-tips/'), null);
  assert.equal(classifyFacebookUrl('https://example.com/login'), null);
  assert.equal(classifyFacebookUrl('not a url'), null);
});

test('sessionProblem treats a missing login cookie as an expired session', () => {
  assert.equal(sessionProblem({ url: 'https://www.facebook.com/groups/1/', hasLoginCookie: false }), 'login');
  assert.equal(sessionProblem({ url: 'https://www.facebook.com/groups/1/', hasLoginCookie: true }), null);
  assert.equal(sessionProblem({ url: 'https://www.facebook.com/checkpoint/1/', hasLoginCookie: true }), 'checkpoint');
});

test('planBackup writes when the last backup is a day old and keeps only the latest seven', () => {
  const day = (offset) => ({ name: `dau-gia-2024-10-${String(31 - offset).padStart(2, '0')}.json`, mtimeMs: NOW - offset * DAY });
  const files = Array.from({ length: 7 }, (_, index) => day(index + 1));

  const due = planBackup({ now: NOW, files });
  assert.equal(due.shouldWrite, true);
  assert.equal(due.name, 'dau-gia-2024-10-31.json');
  assert.deepEqual(due.remove, [files[6].name]);

  const fresh = planBackup({ now: NOW, files: [{ name: 'dau-gia-2024-10-31.json', mtimeMs: NOW - 2 * HOUR }] });
  assert.equal(fresh.shouldWrite, false);
  assert.deepEqual(fresh.remove, []);

  assert.equal(planBackup({ now: NOW, files: [] }).shouldWrite, true);
  assert.equal(planBackup({ now: NOW, files: [{ name: 'notes.txt', mtimeMs: NOW }] }).shouldWrite, true);
});

function tempStorage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dedup-backups-'));
  const storage = createStorage({ file: path.join(dir, 'data.json') });
  return { dir: path.join(dir, 'backups'), storage };
}

test('createBackups writes a restorable daily file once, and a safety copy before a restore', () => {
  const { dir, storage } = tempStorage();
  storage.area('local').set({ auctions: { 'a:1': { key: 'a:1', url: 'https://www.facebook.com/x' } }, auctionWatch: { 'a:1': {} } });
  storage.area('sync').set({ auctionGroups: ['1'] });
  const backups = createBackups({ dir, storage, now: () => NOW });

  assert.equal(backups.runDaily().wrote, true);
  assert.equal(backups.runDaily().wrote, false);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'dau-gia-2024-10-31.json'), 'utf8'));
  assert.equal(saved.app, 'group-post-dedup');
  assert.deepEqual(Object.keys(saved.local.auctions), ['a:1']);
  assert.deepEqual(saved.sync.auctionGroups, ['1']);
  assert.equal(backups.latestAt() > 0, true);

  const safety = backups.writeSafety();
  assert.match(safety, /^dau-gia-truoc-khoi-phuc-\d+\.json$/);
  assert.equal(backups.list().length, 2);
});

test('createBackups keeps only the three latest safety copies', () => {
  const { dir, storage } = tempStorage();
  storage.area('local').set({ auctions: {} });
  let clock = NOW;
  const backups = createBackups({ dir, storage, now: () => (clock += 1000) });
  for (let index = 0; index < 5; index += 1) backups.writeSafety();

  assert.equal(backups.list().filter((file) => file.name.includes('truoc-khoi-phuc')).length, 3);
});

function live(id, product, minutes, extra = {}) {
  return { key: `g:${id}`, groupKey: 'g', postId: String(id), product, deadlineAt: NOW + minutes * MIN, updatedAt: NOW, ...extra };
}

test('compactRemaining is short enough for the menu bar', () => {
  assert.equal(compactRemaining(12 * MIN), '12 phút');
  assert.equal(compactRemaining(30 * 1000), '1 phút');
  assert.equal(compactRemaining(2 * HOUR + 5 * MIN), '2h05');
});

test('trayInfo shows the nearest watched auction and counts watched ones ending within 3 hours', () => {
  const records = [live(1, 'Sony A7', 45), live(2, 'Canon R5', 20), live(3, 'Leica', 100), live(4, 'Xa', 600)];
  const info = trayInfo({ records, watch: { 'g:1': {}, 'g:3': {} }, myBids: {}, now: NOW });

  assert.equal(info.title, '45 phút');
  assert.equal(info.badge, '2');
  assert.match(info.tooltip, /Sony A7 · 45 phút/);
  assert.doesNotMatch(info.tooltip, /Canon/);
});

test('trayInfo falls back to the nearest auction overall, without a badge, and is empty when nothing is near', () => {
  const records = [live(1, 'Sony A7', 45), live(2, 'Canon R5', 20)];
  const fallback = trayInfo({ records, watch: {}, myBids: {}, now: NOW });
  assert.equal(fallback.title, '20 phút');
  assert.equal(fallback.badge, '');

  const far = trayInfo({ records: [live(3, 'Leica', 600)], watch: { 'g:3': {} }, myBids: {}, now: NOW });
  assert.deepEqual(far, { title: '', tooltip: 'BidWatch', badge: '' });

  const mine = trayInfo({ records, watch: {}, myBids: { 'g:1': { amount: 1 } }, now: NOW });
  assert.equal(mine.title, '45 phút');
  assert.equal(mine.badge, '1');
});

test('trayInfo ignores ended and bought-out auctions', () => {
  const records = [live(1, 'Đã hết', -10), live(2, 'Đã đứt', 20, { boughtOut: true })];
  assert.equal(trayInfo({ records, watch: {}, myBids: {}, now: NOW }).title, '');
});
