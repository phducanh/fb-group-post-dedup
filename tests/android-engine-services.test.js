'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  createModuleLoader,
  createCachedStorage,
  createNativeFetch,
  createYahooService,
  createBackupService,
  YAHOO_MODULES,
} = require('../android/app/src/main/web/android/engine-services.js');

const ROOT = path.join(__dirname, '..');
const ENGINE_URL = 'https://appassets.androidplatform.net/assets/web/android/engine.html';

// Bố cục assets/web/ do build.gradle.kts gom: web/lib/* ← desktop/lib, web/yahoo/* ← desktop/yahoo.
function assetSource(url) {
  const { pathname } = new URL(url);
  const match = pathname.match(/^\/assets\/web\/(lib|yahoo)\/([^/]+)$/);
  if (!match) throw new Error(`Không có asset ${pathname}`);
  return fs.readFileSync(path.join(ROOT, 'desktop', match[1], match[2]), 'utf8');
}

test('module loader runs the real Yahoo scanner from the staged asset layout', async () => {
  const loader = createModuleLoader({ base: ENGINE_URL, fetchSource: async (url) => assetSource(url) });
  await loader.preload(YAHOO_MODULES);
  // Mọi require của yahoo-scanner.js phải nằm trong YAHOO_MODULES, nếu không require ném lỗi ở đây.
  const { createYahooScanner, ITEMS_KEY } = loader.require('../lib/yahoo-scanner.js');
  assert.equal(typeof createYahooScanner, 'function');
  assert.equal(ITEMS_KEY, 'yahooAuctions');
});

test('module loader shares one instance per file and resolves paths relative to the caller', async () => {
  const sources = {
    'https://x.test/web/lib/a.js': "module.exports = { b: require('../yahoo/b.js'), again: require('../yahoo/b.js') };",
    'https://x.test/web/yahoo/b.js': 'module.exports = { id: Math.random() };',
  };
  const loader = createModuleLoader({ base: 'https://x.test/web/android/engine.html', fetchSource: async (url) => sources[url] });
  await loader.preload(['../lib/a.js', '../yahoo/b.js']);
  const a = loader.require('../lib/a.js');
  assert.equal(a.b, a.again);
  assert.equal(loader.require('../yahoo/b.js'), a.b);
});

test('module loader fails loudly for a module that was not preloaded', async () => {
  const loader = createModuleLoader({ base: 'https://x.test/a/engine.html', fetchSource: async () => "require('./missing.js')" });
  await loader.preload(['./a.js']);
  assert.throws(() => loader.require('./a.js'), /Chưa nạp module/);
});

test('every Yahoo module the engine loads is staged by build.gradle.kts', () => {
  const gradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle.kts'), 'utf8');
  const libIncludes = gradle.match(/include\(([^)]+)\)/)[1].match(/"([^"]+)"/g).map((item) => item.slice(1, -1));
  assert.match(gradle, /desktop\/yahoo"\)\) \{ into\("web\/yahoo"\) \}/);
  YAHOO_MODULES.filter((spec) => spec.startsWith('../lib/')).forEach((spec) => {
    assert.ok(libIncludes.includes(spec.slice('../lib/'.length)), `${spec} chưa được chép vào web/lib`);
  });
});

test('engine page loads the services after background.js and before announcing ready', () => {
  const engine = fs.readFileSync(path.join(ROOT, 'android/app/src/main/web/android/engine.html'), 'utf8');
  const order = [...engine.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(order.indexOf('../ext/background.js') < order.indexOf('engine-services.js'));
  assert.ok(order.indexOf('engine-services.js') < order.indexOf('engine-ready.js'));
  assert.ok(order.indexOf('../ext/auction-backup.js') < order.indexOf('engine-services.js'), 'cần AuctionBackup');
});

function fakeArea(initial = {}) {
  const data = { ...initial };
  const writes = [];
  return {
    data,
    writes,
    get: async (keys) => Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]])),
    set: async (values) => {
      writes.push(values);
      Object.assign(data, values);
    },
    remove: async (keys) => [].concat(keys).forEach((key) => delete data[key]),
  };
}

test('cached storage reads synchronously after refresh and writes through', async () => {
  const area = fakeArea({ yahooAuctions: { a: 1 }, other: 'x' });
  const cached = createCachedStorage({ area, keys: ['yahooAuctions', 'yahooScanStatus'] });
  const local = cached.storage.area('local');
  assert.deepEqual(local.get('yahooAuctions'), {});
  await cached.refresh();
  assert.deepEqual(local.get('yahooAuctions'), { yahooAuctions: { a: 1 } });
  assert.deepEqual(local.get('other'), {}, 'chỉ nạp các khoá đã khai');
  local.set({ yahooScanStatus: { running: true } });
  assert.deepEqual(local.get('yahooScanStatus'), { yahooScanStatus: { running: true } });
  await Promise.resolve();
  assert.deepEqual(area.data.yahooScanStatus, { running: true });
});

test('cached storage refresh drops keys removed elsewhere (restore, sync)', async () => {
  const area = fakeArea({ yahooAuctions: { a: 1 } });
  const cached = createCachedStorage({ area, keys: ['yahooAuctions'] });
  await cached.refresh();
  delete area.data.yahooAuctions;
  await cached.refresh();
  assert.deepEqual(cached.storage.area('local').get('yahooAuctions'), {});
});

test('native fetch exposes ok/status/text like fetch()', async () => {
  const calls = [];
  const fetchImpl = createNativeFetch(async (...args) => {
    calls.push(args);
    return { status: 404, text: 'nope' };
  });
  const response = await fetchImpl('https://auctions.yahoo.co.jp/x', { headers: { 'Accept-Language': 'ja' } });
  assert.deepEqual(calls, [['engine:fetch-text', 'https://auctions.yahoo.co.jp/x', { 'Accept-Language': 'ja' }]]);
  assert.equal(response.ok, false);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), 'nope');
  const ok = await createNativeFetch(async () => ({ status: 200, text: '<html>' }))('https://a');
  assert.equal(ok.ok, true);
});

function fakeScannerLoader(scanner) {
  return { preload: async () => {}, require: () => ({ createYahooScanner: (options) => Object.assign(scanner, { options }) }) };
}

test('yahoo service refreshes saved data before each scan and runs without a browser window', async () => {
  let running = false;
  const scanner = { isRunning: () => running, start: () => ((running = true), { ok: true, done: Promise.resolve() }), stop: () => ({ ok: true }) };
  const area = fakeArea({ yahooAuctions: { a: 1 } });
  const cached = createCachedStorage({ area, keys: ['yahooAuctions', 'yahooScanStatus'] });
  const service = createYahooService({ loader: fakeScannerLoader(scanner), cached, fetchImpl: async () => {}, userAgent: '' });
  assert.deepEqual(await service.scan(), { ok: true, reason: undefined });
  assert.equal(scanner.options.browser, null);
  assert.deepEqual(scanner.options.storage.area('local').get('yahooAuctions'), { yahooAuctions: { a: 1 } });
  assert.deepEqual(await service.scan(), { ok: false, reason: 'busy' });
});

test('yahoo service recover only loads the scanner when a stale running status is saved', async () => {
  let recovered = 0;
  let created = 0;
  const loader = { preload: async () => {}, require: () => ({ createYahooScanner: () => ((created += 1), { recover: () => (recovered += 1) }) }) };
  const idle = createYahooService({ loader, cached: createCachedStorage({ area: fakeArea({}), keys: ['yahooScanStatus'] }), fetchImpl: null });
  await idle.recover();
  assert.equal(created, 0);
  const stale = createYahooService({ loader, cached: createCachedStorage({ area: fakeArea({ yahooScanStatus: { running: true } }), keys: ['yahooScanStatus'] }), fetchImpl: null });
  await stale.recover();
  assert.equal(recovered, 1);
});

test('backup service writes a restorable backup only when native says one is due', async () => {
  const backup = require('../auction-backup.js');
  const written = [];
  let due = false;
  const call = async (channel, text) => {
    if (channel === 'engine:backup-due') return due;
    written.push(JSON.parse(text));
    return 'dau-gia-2026-12-05.json';
  };
  const chromeStorage = { local: fakeArea({ auctions: [] }), sync: fakeArea({ auctionGroups: ['123'] }) };
  const service = createBackupService({ call, chromeStorage, backup, now: () => 1_700_000_000_000 });
  assert.deepEqual(await service.runDaily(), { wrote: false });
  due = true;
  assert.deepEqual(await service.runDaily(), { wrote: true, name: 'dau-gia-2026-12-05.json' });
  const parsed = backup.parseBackup(JSON.stringify(written[0]));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.sync.auctionGroups, ['123']);
});
