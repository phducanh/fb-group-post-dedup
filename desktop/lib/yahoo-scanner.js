'use strict';

// Quét Yahoo Auction (chạy trong tiến trình chính): tìm theo danh sách từ khoá của 5 series
// (yahoo-catalog.js), giữ các món là robo hợp thể / mảnh lẻ / linh kiện, rồi mở trang từng món còn hạn
// để lấy thêm thông tin người bán, ship, mô tả. Kết quả ghi vào storage local (khoá `yahooAuctions`)
// nên giao diện tự cập nhật; tiến độ ở `yahooScanStatus`. Chỉ đọc trang công khai, không đăng nhập.
const { parseSearch, parseItem, searchUrl, closedSearchUrl } = require('./yahoo-parse.js');
const { searchQueries } = require('../yahoo/yahoo-catalog.js');
const { classifyListing } = require('../yahoo/yahoo-assess.js');
const { sampleOf } = require('../yahoo/yahoo-market.js');
const { createShopSources } = require('./shop-sources.js');

const ITEMS_KEY = 'yahooAuctions';
const STATUS_KEY = 'yahooScanStatus';
const MARKET_KEY = 'yahooMarket';
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// Đọc lại trang món sau chừng này; món sắp hết hạn thì đọc lại sớm hơn để giá mới.
const DETAIL_FRESH_MS = 6 * HOUR_MS;
const DETAIL_FRESH_SOON_MS = 10 * MINUTE_MS;
const SOON_MS = 2 * HOUR_MS;
const MAX_DETAILS_PER_SCAN = 60;
// Món đã kết thúc giữ thêm chừng này rồi bỏ.
const KEEP_ENDED_MS = 24 * HOUR_MS;
// Giá đã bán của một từ khoá dùng lại chừng này rồi mới lấy lại; mẫu giá giữ tối đa chừng này.
const MARKET_FRESH_MS = 24 * HOUR_MS;
const KEEP_SAMPLES_MS = 180 * 24 * HOUR_MS;
// Nghỉ giữa hai lần tải trang để không dồn dập Yahoo.
const PAUSE_MS = 1200;
const PAUSE_JITTER_MS = 800;
const REQUEST_TIMEOUT_MS = 20 * 1000;
const MAX_FAILURES_IN_ROW = 3;
const SAVE_EVERY = 5;

function createYahooScanner({ storage, fetchImpl = globalThis.fetch, userAgent, log = () => {}, sleep, now = Date.now, random = Math.random, browser = null, makeSources = createShopSources }) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const local = () => storage.area('local');
  let running = false;
  let stopRequested = false;

  const readItems = () => local().get(ITEMS_KEY)[ITEMS_KEY] || {};
  const saveItems = (items) => local().set({ [ITEMS_KEY]: items });
  const readMarket = () => {
    const saved = local().get(MARKET_KEY)[MARKET_KEY] || {};
    return { samples: saved.samples || {}, fetchedAt: saved.fetchedAt || {} };
  };
  const saveMarket = (market) => local().set({ [MARKET_KEY]: market });
  const setStatus = (status) => local().set({ [STATUS_KEY]: { ...status, updatedAt: now() } });

  async function fetchText(url) {
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': userAgent, 'Accept-Language': 'ja,en;q=0.8' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Yahoo trả về lỗi ${response.status}`);
    return response.text();
  }

  const pause = () => wait(PAUSE_MS + Math.round(random() * PAUSE_JITTER_MS));

  function mergeSearch(previous, found, { series, kind, names }, query, at) {
    const old = previous || {};
    return {
      ...old,
      ...found,
      // Ship và người bán đọc từ trang món đầy đủ hơn trang tìm kiếm: giữ bản cũ nếu có.
      shippingJpy: old.detailAt && Number.isFinite(old.shippingJpy) ? old.shippingJpy : found.shippingJpy,
      seller: old.detailAt ? { ...found.seller, ...old.seller } : found.seller,
      series,
      kind,
      names,
      queries: [...new Set([...(old.queries || []), query])],
      firstSeenAt: old.firstSeenAt || at,
      seenAt: at,
    };
  }

  function mergeDetail(previous, detail, at) {
    const { shippingJpy, seller, ...rest } = detail;
    return {
      ...previous,
      ...rest,
      shippingJpy: Number.isFinite(shippingJpy) ? shippingJpy : previous.shippingJpy,
      seller: { ...previous.seller, ...seller },
      ended: rest.status !== '' && rest.status !== 'open',
      detailAt: at,
    };
  }

  function needsDetail(item, at) {
    if (item.ended || !item.endTime || item.endTime <= at) return false;
    if (!item.detailAt) return true;
    const freshFor = item.endTime - at < SOON_MS ? DETAIL_FRESH_SOON_MS : DETAIL_FRESH_MS;
    return at - item.detailAt > freshFor;
  }

  // Bộ lọc tên có thể chặt hơn sau mỗi bản sửa: bỏ luôn tin cũ giờ không còn là robo (vd. thẻ bài "天空神").
  const stillWanted = (item) => classifyListing(item.title).kind !== 'excluded';

  function prune(items, at) {
    return Object.fromEntries(
      Object.entries(items).filter(([, item]) => (!item.endTime || item.endTime > at - KEEP_ENDED_MS) && stillWanted(item))
    );
  }

  async function searchPhase(items, status) {
    const queries = searchQueries();
    let next = { ...items };
    let failuresInRow = 0;
    let failed = 0;
    for (let index = 0; index < queries.length && !stopRequested; index += 1) {
      const { query } = queries[index];
      setStatus({ ...status, phase: `Tìm "${query}" (${index + 1}/${queries.length})` });
      try {
        const found = parseSearch(await fetchText(searchUrl(query)));
        const at = now();
        found.forEach((item) => {
          const kind = classifyListing(item.title);
          if (kind.kind !== 'excluded') next = { ...next, [item.id]: mergeSearch(next[item.id], item, kind, query, at) };
        });
        failuresInRow = 0;
      } catch (error) {
        failed += 1;
        failuresInRow += 1;
        log(`Yahoo: tìm "${query}" lỗi: ${error.message}`);
        if (failuresInRow >= MAX_FAILURES_IN_ROW) throw new Error(`Không tải được Yahoo Auction (${error.message})`);
      }
      if ((index + 1) % SAVE_EVERY === 0) saveItems(next);
      await pause();
    }
    return { items: next, failed };
  }

  async function detailPhase(items, status) {
    const at = now();
    const ids = Object.values(items)
      .filter((item) => needsDetail(item, at))
      .sort((a, b) => a.endTime - b.endTime)
      .slice(0, MAX_DETAILS_PER_SCAN)
      .map((item) => item.id);
    let next = { ...items };
    let failed = 0;
    for (let index = 0; index < ids.length && !stopRequested; index += 1) {
      const id = ids[index];
      setStatus({ ...status, phase: `Đọc chi tiết món ${index + 1}/${ids.length}` });
      try {
        const detail = parseItem(await fetchText(next[id].url));
        next = { ...next, [id]: mergeDetail(next[id], detail, now()) };
      } catch (error) {
        failed += 1;
        log(`Yahoo: đọc món ${id} lỗi: ${error.message}`);
      }
      if ((index + 1) % SAVE_EVERY === 0) saveItems(next);
      await pause();
    }
    return { items: next, failed };
  }

  function pruneMarket(market, at) {
    const samples = Object.fromEntries(
      Object.entries(market.samples).filter(([, sample]) => (!sample.endTime || sample.endTime > at - KEEP_SAMPLES_MS) && stillWanted(sample))
    );
    return { ...market, samples };
  }

  /** Giá chốt các món đã bán (closedsearch) cho từng từ khoá chưa lấy trong 24 giờ qua. */
  async function marketPhase(status) {
    const at = now();
    const start = readMarket();
    const queries = searchQueries().filter(({ query }) => !(at - (start.fetchedAt[query] || 0) < MARKET_FRESH_MS));
    let market = start;
    let failed = 0;
    let failuresInRow = 0;
    for (let index = 0; index < queries.length && !stopRequested; index += 1) {
      const { query } = queries[index];
      setStatus({ ...status, phase: `Giá đã bán "${query}" (${index + 1}/${queries.length})` });
      try {
        const sold = parseSearch(await fetchText(closedSearchUrl(query)));
        const samples = sold.map((item) => sampleOf(item, classifyListing(item.title))).filter(Boolean);
        market = {
          samples: { ...market.samples, ...Object.fromEntries(samples.map((sample) => [sample.id, sample])) },
          fetchedAt: { ...market.fetchedAt, [query]: now() },
        };
        failuresInRow = 0;
      } catch (error) {
        failed += 1;
        failuresInRow += 1;
        log(`Yahoo: giá đã bán "${query}" lỗi: ${error.message}`);
        if (failuresInRow >= MAX_FAILURES_IN_ROW) break;
      }
      if ((index + 1) % SAVE_EVERY === 0) saveMarket(market);
      await pause();
    }
    saveMarket(pruneMarket(market, now()));
    return { failed };
  }

  /** Món của chợ khác: giữ thông tin cũ, cập nhật giá; nguồn quét xong không lỗi mà món không còn thì coi là đã bán. */
  function mergeShop(items, source, found, runStartedAt, complete) {
    const at = now();
    let next = { ...items };
    found.forEach((item) => {
      const kind = classifyListing(item.title);
      if (kind.kind === 'excluded') return;
      const old = next[item.id] || {};
      next = { ...next, [item.id]: { ...old, ...item, series: kind.series, kind: kind.kind, names: kind.names, ended: false, endTime: null, firstSeenAt: old.firstSeenAt || at, seenAt: at } };
    });
    if (!complete) return next;
    return Object.fromEntries(
      Object.entries(next).map(([id, item]) =>
        item.source === source && !item.ended && (item.seenAt || 0) < runStartedAt ? [id, { ...item, ended: true, endTime: at }] : [id, item]
      )
    );
  }

  function addSamples(sold) {
    if (sold.length === 0) return;
    const market = readMarket();
    const samples = sold
      .map((item) => sampleOf({ ...item, bids: 0, isFixedPrice: true, endTime: item.endTime || now() }, classifyListing(item.title)))
      .filter(Boolean)
      .map((sample) => [sample.id, { ...sample, endTime: (market.samples[sample.id] || sample).endTime }]);
    saveMarket({ ...market, samples: { ...market.samples, ...Object.fromEntries(samples) } });
  }

  /** Mercari, Surugaya, Off-Mall, Daangn, Ruten, Carousell. */
  async function shopsPhase(items, status) {
    const step = async (phase) => {
      if (stopRequested) return false;
      setStatus({ ...status, phase });
      await pause();
      return !stopRequested;
    };
    const fetchJson = (url) => fetchText(url);
    const sources = makeSources({ fetchText: fetchJson, browser, step, log });
    let next = items;
    let failed = 0;
    for (const source of sources) {
      if (stopRequested) break;
      const startedAt = now();
      try {
        const result = await source.run();
        if (result.skipped) continue;
        next = mergeShop(next, source.id, result.items, startedAt, !result.stopped && result.failed === 0);
        addSamples(result.sold);
        failed += result.failed;
        saveItems(next);
      } catch (error) {
        failed += 1;
        log(`${source.label}: lỗi: ${error.message}`);
      }
    }
    if (browser && browser.close) browser.close();
    return { items: next, failed };
  }

  async function run() {
    const startedAt = now();
    const status = { running: true, startedAt };
    try {
      const searched = await searchPhase(readItems(), status);
      const priced = stopRequested ? { failed: 0 } : await marketPhase(status);
      const detailed = stopRequested ? { items: searched.items, failed: 0 } : await detailPhase(searched.items, status);
      const shops = stopRequested ? { items: detailed.items, failed: 0 } : await shopsPhase(detailed.items, status);
      const items = prune(shops.items, now());
      saveItems(items);
      const failed = searched.failed + priced.failed + detailed.failed + shops.failed;
      setStatus({
        running: false,
        startedAt,
        finishedAt: now(),
        outcome: stopRequested ? 'stopped' : 'done',
        count: Object.keys(items).length,
        failed,
      });
    } catch (error) {
      log(`Yahoo: lượt quét dừng vì lỗi: ${error.message}`);
      setStatus({ running: false, startedAt, finishedAt: now(), outcome: 'error', error: error.message });
    } finally {
      running = false;
      stopRequested = false;
    }
  }

  /** Bắt đầu quét ở nền. Trả về { ok, reason? } ngay, không chờ quét xong. */
  function start() {
    if (running) return { ok: false, reason: 'busy' };
    running = true;
    stopRequested = false;
    setStatus({ running: true, startedAt: now(), phase: 'Bắt đầu quét Yahoo Auction…' });
    const done = run();
    return { ok: true, done };
  }

  function stop() {
    if (running) stopRequested = true;
    return { ok: true };
  }

  // App bị tắt giữa lượt quét: trạng thái "đang quét" còn lưu lại thì gỡ khi khởi động.
  function recover() {
    const saved = local().get(STATUS_KEY)[STATUS_KEY];
    if (saved && saved.running) setStatus({ ...saved, running: false, outcome: 'stopped', finishedAt: now() });
  }

  return { start, stop, recover, isRunning: () => running };
}

module.exports = { createYahooScanner, ITEMS_KEY, STATUS_KEY, MARKET_KEY, MAX_DETAILS_PER_SCAN };
