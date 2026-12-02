'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../auction-ai-match.js');
const alerts = require('../auction-alerts.js');

const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const MIN = 60 * 1000;
const DEAL = { keyword: 'gạo gấu', maxPrice: 300000, aliases: ['gao au'] };

function record(key, overrides = {}) {
  return {
    key,
    postId: key,
    url: `https://www.facebook.com/groups/1/posts/${key}/`,
    product: `Gạo thơm ${key}`,
    author: 'Người bán bí mật',
    deadlineAt: NOW + 60 * MIN,
    firstSeenAt: NOW - MIN,
    currentPrice: 200000,
    ...overrides,
  };
}

const FRESH_USAGE = { day: '2024-10-31', count: 0, lastAt: 0, blockedUntil: 0 };

test('selectCandidates picks cheap live posts the keyword rules do not already match', () => {
  const rulesMatch = record('1', { product: 'Gao gau 5kg' });
  const unknownName = record('2', { product: 'Gạo ú đặc sản' });
  const tooExpensive = record('3', { product: 'Gạo lạ', currentPrice: 900000 });
  const ended = record('4', { product: 'Gạo lạ', deadlineAt: NOW - MIN });
  const noPrice = record('5', { product: 'Gạo lạ', currentPrice: undefined });

  const picked = ai.selectCandidates({
    records: [rulesMatch, unknownName, tooExpensive, ended, noPrice],
    deals: [DEAL],
    cache: {},
    sent: {},
    now: NOW,
  });

  assert.deepEqual(picked.map((item) => item.record.key), ['2']);
  assert.deepEqual(picked[0].deals, [DEAL]);
});

test('selectCandidates skips posts already judged or already announced, and caps the batch', () => {
  const judged = record('1');
  const announced = record('2');
  const fresh = Array.from({ length: 12 }, (_, index) => record(`f${index}`));
  const cache = { 1: { [alerts.normalizeName(DEAL.keyword)]: false } };

  const picked = ai.selectCandidates({
    records: [judged, announced, ...fresh],
    deals: [DEAL],
    cache,
    sent: { 2: NOW },
    now: NOW,
  });

  assert.equal(picked.length, ai.MAX_POSTS_PER_CALL);
  assert.ok(picked.every((item) => !['1', '2'].includes(item.record.key)));
});

test('buildPrompt sends only the product text, never the seller, and numbers wanted items and posts', () => {
  const post = record('9', { product: 'Gạo ấu', text: 'x'.repeat(2000) });
  const prompt = ai.buildPrompt([{ record: post, deals: [DEAL] }]);

  assert.match(prompt, /gạo gấu/);
  assert.match(prompt, /gao au/);
  assert.doesNotMatch(prompt, /Người bán bí mật/);
  assert.ok(prompt.length < 2000, 'post text is truncated');
});

test('parseVerdicts keeps only known post ids and item indexes', () => {
  const batch = [
    { record: record('a'), deals: [DEAL] },
    { record: record('b'), deals: [DEAL] },
  ];
  const text = JSON.stringify([
    { id: 0, matches: [0] },
    { id: 1, matches: [] },
    { id: 7, matches: [0] },
    { id: 0, matches: [5] },
  ]);

  const verdicts = ai.parseVerdicts(text, batch);

  assert.deepEqual(verdicts, { a: { [alerts.normalizeName(DEAL.keyword)]: true }, b: { [alerts.normalizeName(DEAL.keyword)]: false } });
});

test('parseVerdicts returns null for text that is not the expected JSON', () => {
  const batch = [{ record: record('a'), deals: [DEAL] }];
  assert.equal(ai.parseVerdicts('không phải json', batch), null);
  assert.equal(ai.parseVerdicts('{"id":0}', batch), null);
});

test('mergeVerdicts adds to the cache and drops posts that left the list', () => {
  const key = alerts.normalizeName(DEAL.keyword);
  const next = ai.mergeVerdicts({ gone: { [key]: true }, a: { other: false } }, { a: { [key]: true } }, [record('a')]);

  assert.deepEqual(next, { a: { other: false, [key]: true } });
});

test('canCall enforces the daily budget, the gap between calls and the cool-down after errors', () => {
  const usage = { ...FRESH_USAGE, day: ai.dayOf(NOW) };
  assert.equal(ai.canCall(usage, NOW), true);
  assert.equal(ai.canCall({ ...usage, count: ai.DAILY_LIMIT }, NOW), false);
  assert.equal(ai.canCall({ ...usage, lastAt: NOW - 1000 }, NOW), false);
  assert.equal(ai.canCall({ ...usage, blockedUntil: NOW + MIN }, NOW), false);
  assert.equal(ai.canCall({ ...usage, day: '2000-01-01', count: ai.DAILY_LIMIT }, NOW), true);
});

test('recordCall counts per day and recordFailure blocks for longer when the key is rejected', () => {
  const after = ai.recordCall({ ...FRESH_USAGE, day: '2000-01-01', count: 99 }, NOW);
  assert.deepEqual({ day: after.day, count: after.count, lastAt: after.lastAt }, { day: ai.dayOf(NOW), count: 1, lastAt: NOW });

  const rate = ai.recordFailure(after, 429, NOW);
  const badKey = ai.recordFailure(after, 403, NOW);
  assert.ok(rate.blockedUntil > NOW);
  assert.ok(badKey.blockedUntil > rate.blockedUntil);
});

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('classify sends one authenticated request and returns the verdicts', async () => {
  const batch = [{ record: record('a'), deals: [DEAL] }];
  let seen;
  const fetchImpl = async (url, options) => {
    seen = { url, options };
    return response(200, { candidates: [{ content: { parts: [{ text: '[{"id":0,"matches":[0]}]' }] } }] });
  };

  const result = await ai.classify({ apiKey: 'KEY', model: 'm-1', batch, fetchImpl });

  assert.equal(result.ok, true);
  assert.deepEqual(result.verdicts, { a: { [alerts.normalizeName(DEAL.keyword)]: true } });
  assert.match(seen.url, /\/models\/m-1:generateContent$/);
  assert.equal(seen.options.headers['x-goog-api-key'], 'KEY');
  assert.ok(!seen.url.includes('KEY'), 'the key never goes in the URL');
});

test('classify reports HTTP failures and malformed answers without throwing', async () => {
  const batch = [{ record: record('a'), deals: [DEAL] }];
  const failing = await ai.classify({ apiKey: 'K', model: 'm', batch, fetchImpl: async () => response(429, {}) });
  assert.deepEqual({ ok: failing.ok, status: failing.status }, { ok: false, status: 429 });

  const garbled = await ai.classify({
    apiKey: 'K',
    model: 'm',
    batch,
    fetchImpl: async () => response(200, { candidates: [{ content: { parts: [{ text: 'xin chào' }] } }] }),
  });
  assert.equal(garbled.ok, false);

  const offline = await ai.classify({
    apiKey: 'K',
    model: 'm',
    batch,
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(offline.ok, false);
  assert.match(offline.error, /network down/);
});

test('runPass skips everything without a key, when disabled, or when over budget', async () => {
  const base = { records: [record('1')], deals: [DEAL], cache: {}, sent: {}, usage: FRESH_USAGE, now: NOW, fetchImpl: async () => assert.fail('must not call') };
  const settings = { enabled: true, apiKey: 'K', model: 'm' };

  assert.equal((await ai.runPass({ ...base, settings: { ...settings, enabled: false } })).called, false);
  assert.equal((await ai.runPass({ ...base, settings: { ...settings, apiKey: '' } })).called, false);
  assert.equal((await ai.runPass({ ...base, settings, usage: { ...FRESH_USAGE, day: ai.dayOf(NOW), count: ai.DAILY_LIMIT } })).called, false);
});

test('runPass records verdicts and usage on success, and a cool-down on failure', async () => {
  const key = alerts.normalizeName(DEAL.keyword);
  const settings = { enabled: true, apiKey: 'K', model: 'm' };
  const base = { records: [record('1')], deals: [DEAL], cache: {}, sent: {}, usage: FRESH_USAGE, now: NOW, settings };

  const ok = await ai.runPass({
    ...base,
    fetchImpl: async () => response(200, { candidates: [{ content: { parts: [{ text: '[{"id":0,"matches":[0]}]' }] } }] }),
  });
  assert.equal(ok.called, true);
  assert.deepEqual(ok.cache, { 1: { [key]: true } });
  assert.equal(ok.usage.count, 1);
  assert.equal(ok.status.ok, true);

  const bad = await ai.runPass({ ...base, fetchImpl: async () => response(403, {}) });
  assert.deepEqual(bad.cache, {});
  assert.ok(bad.usage.blockedUntil > NOW);
  assert.equal(bad.status.ok, false);
  assert.match(bad.status.error, /403/);
});

test('AI verdicts let findDeal and dealAlerts report a post the keyword rules missed', () => {
  const key = alerts.normalizeName(DEAL.keyword);
  const post = record('1', { product: 'Gạo ú đặc sản' });

  assert.equal(alerts.findDeal(post, [DEAL]), null);
  assert.ok(alerts.findDeal(post, [DEAL], { 1: { [key]: true } }));
  assert.equal(alerts.findDeal(post, [DEAL], { 1: { [key]: false } }), null);

  const result = alerts.dealAlerts({ records: [post], deals: [DEAL], sent: {}, now: NOW, aiMatches: { 1: { [key]: true } } });
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].key, '1');
});

test('readAlertSettings reads the AI settings with safe defaults', () => {
  const off = alerts.readAlertSettings({});
  assert.deepEqual(off.ai, { enabled: false, apiKey: '', model: ai.DEFAULT_MODEL });

  const on = alerts.readAlertSettings({ auctionAi: { enabled: true, model: ' my-model ' }, auctionAiKey: ' abc ' });
  assert.deepEqual(on.ai, { enabled: true, apiKey: 'abc', model: 'my-model' });
});
