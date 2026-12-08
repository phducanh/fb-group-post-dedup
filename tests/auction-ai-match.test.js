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

test('canCall has no daily budget but keeps the gap between calls and the cool-down after errors', () => {
  const usage = { ...FRESH_USAGE, day: ai.dayOf(NOW) };
  assert.equal(ai.canCall(usage, NOW), true);
  assert.equal(ai.canCall({ ...usage, count: 100000 }, NOW), true);
  assert.equal(ai.canCall({ ...usage, lastAt: NOW - 1000 }, NOW), false);
  assert.equal(ai.canCall({ ...usage, blockedUntil: NOW + MIN }, NOW), false);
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
  assert.deepEqual(off.ai, { enabled: false, provider: 'gemini', apiKey: '', model: ai.DEFAULT_MODEL, sales: true });

  const on = alerts.readAlertSettings({ auctionAi: { enabled: true, model: ' my-model ' }, auctionAiKey: ' abc ' });
  assert.deepEqual(on.ai, { enabled: true, provider: 'gemini', apiKey: 'abc', model: 'my-model', sales: true });
});

test('choosing vilao uses its own key and model and keeps the Gemini ones apart', () => {
  const stored = { auctionAi: { enabled: true, provider: 'vilao', model: 'gemini-x' }, auctionAiKey: 'G', auctionVilaoKey: ' V ' };

  const settings = alerts.readAlertSettings(stored).ai;

  assert.deepEqual(settings, { enabled: true, provider: 'vilao', apiKey: 'V', model: 'bfly/minimax-m3.1-flash', sales: true });
});

test('vilao requests use the OpenAI chat format and strip reasoning and fences from the answer', async () => {
  const calls = [];
  const content = '<think>maybe [9]</think>\n```json\n[{"id":0}]\n```';
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  const parts = [{ text: 'look' }, { inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } }];

  const reply = await ai.generateJson({ provider: 'vilao', apiKey: 'V', model: 'a/b', parts, schema: { type: 'ARRAY', items: { type: 'OBJECT' } }, fetchImpl });

  assert.deepEqual(reply, { ok: true, text: '[{"id":0}]' });
  assert.equal(calls[0].url, 'https://api.vilao.ai/v1/chat/completions');
  assert.equal(calls[0].options.headers.authorization, 'Bearer V');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, 'a/b');
  assert.equal(body.messages[0].content[1].image_url.url, 'data:image/jpeg;base64,QUJD');
  assert.match(body.messages[0].content[2].text, /"type":"array"/);
});

test('a vilao HTTP error names the provider', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401 });

  const reply = await ai.generateJson({ provider: 'vilao', apiKey: 'V', model: 'a/b', prompt: 'p', schema: { type: 'ARRAY' }, fetchImpl });

  assert.deepEqual(reply, { ok: false, status: 401, error: 'vilao.ai báo lỗi HTTP 401' });
});

test('listing vilao models returns usable names with price and image support, skipping inactive ones', async () => {
  const data = [
    { id: 'minimax', provider_prefix: 'acx', active: true, model_options: null, price_per_input_token: 80.0000001, price_per_output_token: 160 },
    { id: 'text-only', provider_prefix: 'abl', active: true, model_options: { supports_vision: false } },
    { id: 'off', provider_prefix: 'abl', active: false },
    { id: 'bad name', provider_prefix: 'abl', active: true },
  ];
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ data }) };
  };

  const result = await ai.listModels({ apiKey: 'V', fetchImpl });

  assert.equal(calls[0].url, 'https://api.vilao.ai/v1/models');
  assert.equal(calls[0].options.headers.authorization, 'Bearer V');
  assert.deepEqual(result, {
    ok: true,
    models: [
      { id: 'abl/text-only', hasVision: false, inputPrice: null, outputPrice: null },
      { id: 'acx/minimax', hasVision: null, inputPrice: 80, outputPrice: 160 },
    ],
  });
});

test('listing vilao models reports a missing key or an HTTP error', async () => {
  const noKey = await ai.listModels({ apiKey: '', fetchImpl: async () => assert.fail('no call expected') });
  const rejected = await ai.listModels({ apiKey: 'V', fetchImpl: async () => ({ ok: false, status: 401 }) });

  assert.deepEqual(noKey, { ok: false, error: 'Chưa có khoá vilao.ai' });
  assert.deepEqual(rejected, { ok: false, error: 'vilao.ai báo lỗi HTTP 401' });
});

test('a vilao model that answers with a single or wrapped object still yields an array', async () => {
  const ask = (content) =>
    ai.generateJson({ provider: 'vilao', apiKey: 'V', model: 'a/b', prompt: 'p', schema: { type: 'ARRAY' }, fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) }) });

  assert.deepEqual(JSON.parse((await ask('{"id":0,"matches":[1]}')).text), [{ id: 0, matches: [1] }]);
  assert.deepEqual(JSON.parse((await ask('{"results":[{"id":0}]}')).text), [{ id: 0 }]);
});

test('vilao gets three times the usual time before a request is abandoned', async () => {
  const original = AbortSignal.timeout;
  const waits = [];
  AbortSignal.timeout = (ms) => (waits.push(ms), original.call(AbortSignal, ms));
  const base = { apiKey: 'K', model: 'm', prompt: 'p', schema: { type: 'ARRAY' }, timeoutMs: 60000, fetchImpl: async () => ({ ok: false, status: 500 }) };

  await ai.generateJson({ ...base, provider: 'vilao' });
  await ai.generateJson(base);
  AbortSignal.timeout = original;

  assert.deepEqual(waits, [180000, 60000]);
});

const BOTH_KEYS = { auctionAiKey: 'G', auctionVilaoKey: 'V' };
const fallbackOf = (auctionAi, keys = BOTH_KEYS) => alerts.readAlertSettings({ ...keys, auctionAi }).ai.fallback;

test('the fallback is read with its own provider, key and model', () => {
  const gemini = fallbackOf({ provider: 'vilao', vilaoModel: 'a/b', fallback: 'gemini' });
  const vilao = fallbackOf({ provider: 'vilao', vilaoModel: 'a/b', fallback: 'vilao:c/d:e' });

  assert.deepEqual(gemini, { provider: 'gemini', apiKey: 'G', model: ai.DEFAULT_MODEL });
  assert.deepEqual(vilao, { provider: 'vilao', apiKey: 'V', model: 'c/d:e' });
});

test('there is no fallback when unset, without its key, unknown or equal to the main model', () => {
  assert.equal(fallbackOf({ provider: 'vilao' }), undefined);
  assert.equal(fallbackOf({ provider: 'vilao', fallback: 'gemini' }, { auctionVilaoKey: 'V' }), undefined);
  assert.equal(fallbackOf({ provider: 'vilao', fallback: 'other:x' }), undefined);
  assert.equal(fallbackOf({ provider: 'vilao', vilaoModel: 'a/b', fallback: 'vilao:a/b' }), undefined);
});

const FALLBACK = { provider: 'gemini', apiKey: 'G', model: 'g-1' };
const geminiOk = { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '[1]' }] } }] }) };

function askWithFallback(replies) {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), replies.shift());
  const request = { provider: 'vilao', apiKey: 'V', model: 'a/b', prompt: 'p', schema: { type: 'ARRAY' }, fallback: FALLBACK, fetchImpl };
  return ai.generateJson(request).then((reply) => ({ reply, urls }));
}

test('a failing main model hands the request to the fallback and says so', async () => {
  const { reply, urls } = await askWithFallback([{ ok: false, status: 503 }, geminiOk]);

  assert.deepEqual(reply, { ok: true, text: '[1]', note: 'Model chính lỗi (vilao.ai báo lỗi HTTP 503), đã dùng dự phòng g-1' });
  assert.equal(urls.length, 2);
  assert.match(urls[1], /generativelanguage.*g-1/);
});

test('the fallback is not called when the main model answers', async () => {
  const mainOk = { ok: true, json: async () => ({ choices: [{ message: { content: '[2]' } }] }) };

  const { reply, urls } = await askWithFallback([mainOk]);

  assert.deepEqual(reply, { ok: true, text: '[2]' });
  assert.equal(urls.length, 1);
});

test('when both fail the error names both and keeps the fallback status', async () => {
  const { reply } = await askWithFallback([{ ok: false, status: 503 }, { ok: false, status: 429 }]);

  assert.deepEqual(reply, { ok: false, status: 429, error: 'vilao.ai báo lỗi HTTP 503; dự phòng: Gemini báo lỗi HTTP 429' });
});

test('a vilao notice sent with HTTP 200 is a failure that names it and reaches the fallback', async () => {
  const notice = { ok: true, json: async () => ({ choices: [{ message: { content: 'Upstream temporarily unavailable, please retry.' } }] }) };

  const alone = await ai.generateJson({ provider: 'vilao', apiKey: 'V', model: 'a/b', prompt: 'p', schema: { type: 'ARRAY' }, fetchImpl: async () => notice });
  const { reply } = await askWithFallback([notice, geminiOk]);

  assert.deepEqual(alone, { ok: false, error: 'vilao.ai trả lời không phải JSON: Upstream temporarily unavailable, please retry.' });
  assert.equal(reply.ok, true);
});
