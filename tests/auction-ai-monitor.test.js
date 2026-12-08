'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SCRIPTS = ['core.js', 'auction-core.js', 'auction-records.js', 'auction-alerts.js', 'auction-ai-match.js', 'auction-history.js', 'auction-ai-rules.js', 'auction-ai-group.js', 'auction-sale.js', 'auction-sale-ai.js', 'auction-monitor.js'];
const NOW = new Date(2024, 9, 31, 20, 0).getTime();
const MIN = 60 * 1000;
const DEAL = { keyword: 'gạo gấu', maxPrice: 300000, aliases: [] };

function post(key, product, currentPrice) {
  return {
    key,
    postId: key,
    url: `https://www.facebook.com/groups/1/posts/${key}/`,
    product,
    currentPrice,
    deadlineAt: NOW + 60 * MIN,
    firstSeenAt: NOW - MIN,
    updatedAt: NOW,
  };
}

function setup({ ai, replies }) {
  const local = { auctions: { 1: post('1', 'Gạo ú đặc sản', 200000), 2: post('2', 'Gạo ST25', 200000) } };
  const sync = { auctionDeals: [DEAL], auctionReminders: 'off', auctionAi: ai, auctionAiKey: 'KEY' };
  const notifications = [];
  const requests = [];
  const area = (bucket) => ({
    get: async (keys) => Object.fromEntries([].concat(keys).filter((key) => key in bucket).map((key) => [key, structuredClone(bucket[key])])),
    set: async (values) => Object.assign(bucket, structuredClone(values)),
    remove: async (keys) => [].concat(keys).forEach((key) => delete bucket[key]),
  });
  const chrome = {
    storage: { local: area(local), sync: area(sync) },
    notifications: { create: async (id, options) => notifications.push({ id, ...options }) },
  };
  const fetchImpl = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return replies.shift();
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout, clearTimeout, fetch: fetchImpl, AbortSignal });
  SCRIPTS.forEach((file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file }));
  return { context, local, sync, notifications, requests };
}

const answer = (text) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });

test('a check asks Gemini about posts the keywords miss and announces the ones it confirms', async () => {
  const env = setup({ ai: { enabled: true }, replies: [answer('[{"id":0,"matches":[0]},{"id":1,"matches":[]}]')] });

  await env.context.AuctionMonitor.check(NOW);

  assert.equal(env.requests.length, 1);
  assert.equal(env.notifications.length, 1);
  assert.match(env.notifications[0].title, /gạo gấu/);
  assert.equal(env.local.auctionAiCache['1']['gao gau'], true);
  assert.equal(env.local.auctionAiUsage.count, 1);
  assert.equal(env.local.auctionAiStatus.ok, true);
  assert.ok(!JSON.stringify(env.requests[0].body).includes('KEY'));
});

test('the deal question carries the default rules, or the edited ones when saved', async () => {
  const replies = () => [answer('[{"id":0,"matches":[]},{"id":1,"matches":[]}]')];
  const fresh = setup({ ai: { enabled: true }, replies: replies() });
  const edited = setup({ ai: { enabled: true }, replies: replies() });
  edited.local.auctionAiRules = 'quy tắc riêng của tôi';

  await fresh.context.AuctionMonitor.check(NOW);
  await edited.context.AuctionMonitor.check(NOW);

  const promptOf = (env) => env.requests[0].body.contents[0].parts[0].text;
  assert.ok(promptOf(fresh).includes(fresh.context.AuctionAiRules.DEFAULT_RULES));
  assert.ok(promptOf(edited).includes('quy tắc riêng của tôi'));
  assert.ok(!promptOf(edited).includes(edited.context.AuctionAiRules.DEFAULT_RULES));
});

test('a second check does not ask again for the same post', async () => {
  const env = setup({ ai: { enabled: true }, replies: [answer('[{"id":0,"matches":[]},{"id":1,"matches":[]}]')] });

  await env.context.AuctionMonitor.check(NOW);
  await env.context.AuctionMonitor.check(NOW + 5 * MIN);

  assert.equal(env.requests.length, 1);
  assert.equal(env.notifications.length, 0);
  assert.equal(env.local.auctionAiCache['1']['gao gau'], false);
});

test('with AI switched off nothing is sent anywhere', async () => {
  const env = setup({ ai: { enabled: false }, replies: [] });

  await env.context.AuctionMonitor.check(NOW);

  assert.equal(env.requests.length, 0);
  assert.equal(env.notifications.length, 0);
});

test('a rejected key is reported in the status and pauses further calls', async () => {
  const env = setup({ ai: { enabled: true }, replies: [{ ok: false, status: 403, json: async () => ({}) }] });

  await env.context.AuctionMonitor.check(NOW);
  await env.context.AuctionMonitor.check(NOW + 5 * MIN);

  assert.equal(env.requests.length, 1);
  assert.equal(env.local.auctionAiStatus.ok, false);
  assert.match(env.local.auctionAiStatus.error, /403/);
});

test('a Gemini key left in storage.sync by an older version is moved to storage.local and still used', async () => {
  const env = setup({ ai: { enabled: true }, replies: [answer('[{"id":0,"matches":[0]},{"id":1,"matches":[]}]')] });

  await env.context.AuctionMonitor.check(NOW);

  assert.equal(env.local.auctionAiKey, 'KEY');
  assert.equal('auctionAiKey' in env.sync, false);
  assert.equal(env.requests.length, 1);
});

test('reclassifying one history entry stores the new group, and a failure keeps the old one', async () => {
  const product = { id: 0, product: 'B', part: 'nguyên', edition: 'không rõ', authenticity: 'không rõ', category: 'x' };
  const { context, local } = setup({ ai: { enabled: false }, replies: [answer(JSON.stringify([product])), { ok: false, status: 500 }] });
  local.auctionHistory = { a: { key: 'a', product: 'Món a', price: 1, endedAt: Date.now(), model: 'A', group: 'A', category: 'Đồ khác' } };

  const first = await context.AuctionMonitor.reclassifyEntry({ key: 'a' });
  const second = await context.AuctionMonitor.reclassifyEntry({ key: 'a' });

  assert.deepEqual({ ...first }, { ok: true, group: 'B' });
  assert.equal(second.ok, false);
  assert.equal(local.auctionHistory.a.group, 'B');
});

const SALE = { key: '1:9', groupKey: '1', url: 'https://www.facebook.com/groups/1/posts/9/', title: 'Đai Decade', text: 'Pass đai Decade 200k', textKey: 'a', bodyKey: 'a', authorName: 'S', price: 200000, imageUrls: [], firstSeenAt: NOW - MIN, updatedAt: NOW };
const SALE_ANSWER = '[{"id":0,"isSale":true,"multiple":false,"product":"Decadriver","type":"","price":200000,"condition":"used","marketEstimate":500000,"verdict":"good","reason":"rẻ"}]';

function saleSetup(ai) {
  const env = setup({ ai, replies: [answer(SALE_ANSWER)] });
  env.local.auctions = {};
  env.local.saleListings = { [SALE.key]: SALE };
  return env;
}

test('a tick analyses new sale posts and the next check announces a good deal once', async () => {
  const env = saleSetup({ enabled: true });
  env.context.AuctionSweep = { start: async () => ({}) };

  await env.context.AuctionMonitor.tick(NOW);
  await env.context.AuctionMonitor.check(NOW + MIN);
  await env.context.AuctionMonitor.check(NOW + 2 * MIN);

  assert.equal(env.requests.length, 1);
  assert.equal(env.local.saleAnalyses['1:9'].verdict, 'good');
  assert.equal(env.notifications.length, 1);
  assert.match(env.notifications[0].title, /Decadriver/);
  assert.equal(env.local.auctionNotifications[0].kind, 'sale-deal');
});

test('sale posts are not sent to the AI when AI or the sale switch is off', async () => {
  for (const ai of [{ enabled: false }, { enabled: true, sales: false }]) {
    const env = saleSetup(ai);
    await env.context.AuctionMonitor.tick(NOW);
    assert.equal(env.requests.length, 0);
  }
});

test('asking again about one sale post stores the new verdict', async () => {
  const env = saleSetup({ enabled: true });

  const result = await env.context.AuctionMonitor.analyzeSaleNow({ key: '1:9' });

  assert.deepEqual({ ...result }, { ok: true });
  assert.equal(env.local.saleAnalyses['1:9'].product, 'Decadriver');
});

test('new sale posts are analysed and announced without waiting for the next tick', async () => {
  const env = saleSetup({ enabled: true });
  env.local.saleListings = { [SALE.key]: { ...SALE, firstSeenAt: Date.now() } };

  await env.context.AuctionMonitor.onStorageChanged({ saleListings: {} }, 'local');
  await env.context.AuctionMonitor.onStorageChanged({ saleListings: {} }, 'local');

  assert.equal(env.requests.length, 1);
  assert.equal(env.notifications.length, 1);
});

test('a check saves the analysis of a post onto its copy so it survives the original', async () => {
  const env = saleSetup({ enabled: false });
  env.local.saleListings = { [SALE.key]: SALE, '2:8': { ...SALE, key: '2:8', groupKey: '2' } };
  env.local.saleAnalyses = { [SALE.key]: { isSale: true, verdict: 'fair', listedPrice: SALE.price } };

  await env.context.AuctionMonitor.check(NOW);

  assert.equal(env.local.saleAnalyses['2:8'].verdict, 'fair');
});
