'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const saleAi = require('../auction-sale-ai.js');

const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;
const SETTINGS = { enabled: true, provider: 'gemini', apiKey: 'KEY', model: 'gemini-flash-lite-latest' };
const TYPE = 'DX Gao King';

const listing = (key, extra = {}) => ({
  key,
  textKey: key,
  bodyKey: key,
  authorName: 'Tên Người Bán',
  title: 'DX Gao King',
  text: 'Pass DX Gao King like new 500k',
  price: 500000,
  imageUrls: [],
  firstSeenAt: NOW,
  updatedAt: NOW,
  ...extra,
});

const history = Object.fromEntries(
  [800000, 900000, 1000000, 1100000, 1200000].map((price, index) => [
    `h${index}`,
    { key: `h${index}`, product: 'DX Gao King', group: TYPE, model: TYPE, price, final: true, endedAt: NOW - index * DAY },
  ])
);

const answerOf = (extra) => ({
  id: 0,
  isSale: true,
  multiple: false,
  product: 'DX Gao King',
  type: TYPE,
  price: 500000,
  condition: 'like-new',
  conditionNote: 'ít dùng',
  marketEstimate: 900000,
  verdict: 'fair',
  reason: 'rẻ hơn mặt bằng',
  ...extra,
});

const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const gemini = (answers) => response(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(answers) }] } }] });

function run(extra = {}, reply = gemini([answerOf()])) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, body: options && options.body });
    return reply;
  };
  const args = { listings: [listing('1:1')], analyses: {}, history, usage: {}, now: NOW, settings: SETTINGS, fetchImpl, ...extra };
  return saleAi.runPass(args).then((pass) => ({ pass, requests }));
}

test('history decides the verdict when the type has enough sales', async () => {
  const { pass } = await run();
  const analysis = pass.analyses['1:1'];

  assert.equal(analysis.verdict, 'good');
  assert.equal(analysis.confidence, 'history');
  assert.equal(analysis.reference, 1000000);
  assert.equal(analysis.stats.count, 5);
  assert.equal(analysis.condition, 'like-new');
  assert.equal(analysis.listedPrice, 500000);
});

test('judge compares the price with the usual range', () => {
  const stats = { basisCount: 5, median: 1000000, low: 900000, high: 1100000 };
  const verdict = (price, extra) => saleAi.judge({ price, stats, ...extra }).verdict;

  assert.equal(verdict(800000), 'good');
  assert.equal(verdict(900000), 'good');
  assert.equal(verdict(1000000), 'fair');
  assert.equal(verdict(1300000), 'high');
  assert.equal(verdict(500000, { condition: 'damaged' }), 'fair');
  assert.equal(saleAi.judge({ price: 1000000, stats: { basisCount: 5, median: 1000000, low: 1000000, high: 1000000 } }).verdict, 'fair');
});

test('without enough history the AI verdict is used and marked as an estimate', () => {
  const result = saleAi.judge({ price: 500000, stats: { basisCount: 2, median: 1000000 }, aiVerdict: 'good', marketEstimate: 800000 });

  assert.deepEqual(result, { verdict: 'good', confidence: 'ai', reference: 800000 });
});

test('a post selling several items gets no verdict', async () => {
  const { pass } = await run({}, gemini([answerOf({ multiple: true, verdict: 'good' })]));

  assert.equal(pass.analyses['1:1'].verdict, 'unknown');
});

test('the seller name is never sent', async () => {
  const { requests } = await run();

  assert.equal(requests.length, 1);
  assert.ok(!requests[0].body.includes('Tên Người Bán'));
  assert.ok(requests[0].body.includes('DX Gao King'));
});

test('analysed posts are not asked again until the price changes', async () => {
  const analyses = { '1:1': { listedPrice: 500000 } };

  const same = await run({ analyses });
  const cheaper = await run({ analyses, listings: [listing('1:1', { price: 400000 })] });

  assert.deepEqual(same.pass, { called: false, reason: 'done' });
  assert.equal(cheaper.pass.called, true);
});

test('a post the reply leaves out is recorded as unknown so it is not asked every minute', async () => {
  const { pass } = await run({ listings: [listing('1:1'), listing('1:2', { title: 'Đai Decade', text: 'Pass đai Decade 500k', firstSeenAt: NOW - 1 })] });

  assert.equal(pass.analyses['1:2'].verdict, 'unknown');
});

test('a rate limit pauses the next calls and keeps the posts waiting', async () => {
  const { pass } = await run({}, response(429, {}));

  assert.equal(pass.status.ok, false);
  assert.deepEqual(pass.analyses, {});
  assert.ok(pass.usage.blockedUntil > NOW);
});

test('an unreadable reply is an error', async () => {
  const { pass } = await run({}, response(200, { candidates: [{ content: { parts: [{ text: 'xin chào' }] } }] }));

  assert.equal(pass.status.ok, false);
});

test('nothing is asked without a key, when switched off or during the gap', async () => {
  const noKey = await run({ settings: { ...SETTINGS, apiKey: '' } });
  const busy = await run({ usage: { lastAt: NOW } });
  const forced = await run({ usage: { lastAt: NOW }, ignoreGap: true });

  assert.equal(noKey.pass.reason, 'no-key');
  assert.equal(busy.pass.reason, 'limit');
  assert.equal(forced.pass.called, true);
});

test('vilao replies are read too', async () => {
  const reply = response(200, { choices: [{ message: { content: `<think>x</think>\n\`\`\`json\n${JSON.stringify([answerOf()])}\n\`\`\`` } }] });

  const { pass } = await run({ settings: { ...SETTINGS, provider: 'vilao', model: 'some/model' } }, reply);

  assert.equal(pass.analyses['1:1'].product, 'DX Gao King');
});

test('one listing can be analysed again on request', async () => {
  const fetchImpl = async () => gemini([answerOf()]);
  const args = { listings: [listing('1:1')], history, usage: { lastAt: NOW }, now: NOW, settings: SETTINGS, fetchImpl };

  const found = await saleAi.runOne({ ...args, key: '1:1' });
  const missing = await saleAi.runOne({ ...args, key: 'nope' });

  assert.equal(found.analyses['1:1'].verdict, 'good');
  assert.equal(missing.reason, 'missing');
});

test('eight posts go in one call, wanted items first', async () => {
  const listings = Array.from({ length: 10 }, (_unused, index) =>
    listing(`1:${index}`, { title: `Món ${index}`, text: `Pass món số ${index} 500k`, firstSeenAt: NOW - index })
  );

  const waiting = saleAi.pendingListings(listings, {}, [{ keyword: 'số 9', maxPrice: 1, aliases: [] }]);
  const { pass } = await run({ listings });

  assert.equal(waiting[0].key, '1:9');
  assert.equal(waiting[1].key, '1:0');
  assert.equal(Object.keys(pass.analyses).length, 8);
});

test('automatic sale calls stay about a minute apart', async () => {
  const soon = await run({ usage: { saleAt: NOW - 30 * 1000 } });
  const later = await run({ usage: { saleAt: NOW - 60 * 1000 } });

  assert.equal(soon.pass.reason, 'limit');
  assert.equal(later.pass.called, true);
  assert.equal(later.pass.usage.saleAt, NOW);
});

const itemOf = (extra) => ({ product: 'DX Gao King', type: TYPE, price: 950000, condition: 'used', marketEstimate: 900000, verdict: 'fair', ...extra });
const multiAnswer = (items) => gemini([answerOf({ multiple: true, type: '', items })]);

test('each item of a multi-item post is judged and the best deal stands for the post', async () => {
  const items = [itemOf(), itemOf({ price: 600000 }), itemOf({ product: 'Gao Falcon', type: '', price: 100000, verdict: 'unknown' })];

  const { pass } = await run({}, multiAnswer(items));
  const analysis = pass.analyses['1:1'];

  assert.deepEqual(analysis.items.map((item) => item.verdict), ['fair', 'good', 'unknown']);
  assert.equal(analysis.verdict, 'good');
  assert.equal(analysis.price, 600000);
  assert.equal(analysis.reference, 1000000);
  assert.equal(analysis.confidence, 'history');
  assert.equal(analysis.stats.count, 5);
});

test('a deal backed by price history beats a cheaper looking AI guess', async () => {
  const guess = itemOf({ product: 'Gao Wolf', type: '', price: 100000, marketEstimate: 900000, verdict: 'good' });

  const { pass } = await run({}, multiAnswer([guess, itemOf({ price: 700000 })]));

  assert.equal(pass.analyses['1:1'].product, 'DX Gao King');
});

test('one overpriced item does not hide a post whose other items cannot be judged', async () => {
  const items = [itemOf({ price: 3000000 }), itemOf({ product: 'Gao Bear', type: '', verdict: 'unknown' })];

  const { pass } = await run({}, multiAnswer(items));

  assert.equal(pass.analyses['1:1'].verdict, 'unknown');
});

test('items without a name or a usable price are dropped', async () => {
  const items = [itemOf({ price: 0 }), itemOf({ product: '' }), null, itemOf({ price: 600000 })];

  const { pass } = await run({}, multiAnswer(items));

  assert.equal(pass.analyses['1:1'].items.length, 1);
});

test('a single item post keeps no item list', async () => {
  const { pass } = await run({}, gemini([answerOf({ items: [itemOf()] })]));

  assert.equal(pass.analyses['1:1'].items, undefined);
});

test('multi-item posts analysed before items existed are asked again, after the new posts', () => {
  const listings = [listing('1:old'), listing('1:done', { authorName: 'B' }), listing('1:new', { authorName: 'C', firstSeenAt: NOW - DAY })];
  const analyses = {
    '1:old': { listedPrice: 500000, multiple: true },
    '1:done': { listedPrice: 500000, multiple: true, items: [] },
  };

  const waiting = saleAi.pendingListings(listings, analyses);

  assert.deepEqual(waiting.map((item) => item.key), ['1:new', '1:old']);
});

test('the prompt asks for every item and carries the whole stored post', async () => {
  const text = `Pass ${'x'.repeat(1000)} Gao Tiger 200k`;

  const { requests } = await run({ listings: [listing('1:1', { text })] });
  const prompt = JSON.parse(requests[0].body).contents[0].parts[0].text;

  assert.match(prompt, /"items"/);
  assert.match(prompt, /Gao Tiger 200k/);
});
