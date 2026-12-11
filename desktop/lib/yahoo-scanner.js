'use strict';

// Quét Yahoo Auction (chạy trong tiến trình chính): tìm theo danh sách từ khoá của 5 series
// (yahoo-catalog.js), giữ các món là robo hợp thể / mảnh lẻ / linh kiện, rồi mở trang từng món còn bán
// để lấy đủ ảnh, thông tin người bán, ship, mô tả. Kết quả ghi vào storage local (khoá `yahooAuctions`)
// nên giao diện tự cập nhật; tiến độ ở `yahooScanStatus`. Chỉ đọc trang công khai, không đăng nhập.
// Yahoo và từng chợ khác (shop-sources.js) chạy song song, mỗi làn tự nghỉ giữa hai trang. Chỉ chạy khi người dùng bấm Quét.
const { parseSearch, parseItem, searchUrl, closedSearchUrl, SEARCH_PAGE_SIZE } = require('./yahoo-parse.js');
const { searchQueries, liveQueries } = require('../yahoo/yahoo-catalog.js');
const { classifyListing } = require('../yahoo/yahoo-assess.js');
const { sampleOf, buildIndex, marketFor, dealOf } = require('../yahoo/yahoo-market.js');
const { createShopSources } = require('./shop-sources.js');
const { createItemReader, mergeDetail } = require('./item-reader.js');

const ITEMS_KEY = 'yahooAuctions';
const STATUS_KEY = 'yahooScanStatus';
const MARKET_KEY = 'yahooMarket';
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// Đọc lại trang món sau chừng này; món sắp hết hạn thì đọc lại sớm hơn để giá mới.
const DETAIL_FRESH_MS = 6 * HOUR_MS;
const DETAIL_FRESH_SOON_MS = 10 * MINUTE_MS;
const SOON_MS = 2 * HOUR_MS;
// Món đã đọc chi tiết rồi chỉ đọc lại khi còn dưới chừng này.
const REFRESH_WITHIN_MS = 24 * HOUR_MS;
// Trần số trang món đọc LẠI để cập nhật giá; trang chưa lấy ảnh lần nào thì đọc hết.
const MAX_DETAILS_PER_SCAN = 30;
// Giá đã bán: mỗi lượt lấy lại tối đa chừng này từ khoá (cũ nhất trước) để lượt quét đầu ngày không quá lâu.
const MAX_MARKET_QUERIES = 15;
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
const NOT_FOUND = 404;
const SAVE_EVERY = 5;
// Chợ đọc được trang món để lấy đủ ảnh (Ruten chặn đọc, Carousell đã cho đủ ảnh ở trang tìm kiếm).
const PHOTO_PAGE_SOURCES = new Set(['mercari', 'offmall', 'daangn', 'ytw']);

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
    if (!response.ok) throw Object.assign(new Error(`Yahoo trả về lỗi ${response.status}`), { status: response.status });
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

  // --- Trạng thái của một lượt quét ---
  // Các làn (Yahoo và từng chợ) chạy song song nhưng cùng sửa một danh sách món và một kho giá: mọi thay đổi đi
  // qua updateItems / updateMarket (hàm thuần trên bản hiện tại) nên làn này không ghi đè kết quả của làn kia.
  let items = {};
  let market = { samples: {}, fetchedAt: {} };
  let itemChanges = 0;
  let lanes = {};
  let baseStatus = {};

  function updateItems(change, { save = false } = {}) {
    items = change(items);
    itemChanges += 1;
    if (save || itemChanges % SAVE_EVERY === 0) saveItems(items);
  }

  function updateMarket(change) {
    market = change(market);
    saveMarket(market);
  }

  // Tiến độ gộp các làn đang chạy cho gọn một dòng: tiến độ của làn Yahoo (hoặc làn đầu còn chạy), các làn khác
  // chỉ ghi tên, vd. "Yahoo: tìm "ダイボウケン" (12/24) · cùng lúc: Mercari, Daangn".
  function setLane(id, phase, label = id) {
    lanes = phase ? { ...lanes, [id]: { phase, label } } : Object.fromEntries(Object.entries(lanes).filter(([key]) => key !== id));
    const [main, ...others] = [...Object.keys(lanes).filter((key) => key === 'yahoo'), ...Object.keys(lanes).filter((key) => key !== 'yahoo')];
    const text = main ? [lanes[main].phase, others.length ? `cùng lúc: ${others.map((key) => lanes[key].label).join(', ')}` : ''].filter(Boolean).join(' · ') : '';
    setStatus({ ...baseStatus, phase: text || 'Đang quét…', lanes: Object.keys(lanes) });
  }

  // Bộ lọc tên có thể chặt hơn sau mỗi bản sửa: bỏ luôn tin cũ giờ không còn là robo (vd. thẻ bài "天空神").
  const stillWanted = (item) => classifyListing(item.title).kind !== 'excluded';

  function prune(list, at) {
    return Object.fromEntries(
      Object.entries(list).filter(([, item]) => (!item.endTime || item.endTime > at - KEEP_ENDED_MS) && stillWanted(item))
    );
  }

  function pruneMarket(current, at) {
    const samples = Object.fromEntries(
      Object.entries(current.samples).filter(([, sample]) => (!sample.endTime || sample.endTime > at - KEEP_SAMPLES_MS) && stillWanted(sample))
    );
    return { ...current, samples };
  }

  function addSamples(sold, fetched = []) {
    const at = now();
    const samples = sold
      .map((item) => sampleOf({ ...item, bids: 0, isFixedPrice: true, endTime: item.endTime || at }, classifyListing(item.title)))
      .filter(Boolean);
    if (samples.length === 0 && fetched.length === 0) return;
    updateMarket((current) => ({
      samples: {
        ...current.samples,
        // Món đã thấy bán từ lần trước giữ ngày bán cũ.
        ...Object.fromEntries(samples.map((sample) => [sample.id, { ...sample, endTime: (current.samples[sample.id] || sample).endTime }])),
      },
      fetchedAt: { ...current.fetchedAt, ...Object.fromEntries(fetched.map((key) => [key, at])) },
    }));
  }

  // --- Làn Yahoo: tìm tin đang bán → giá đã bán → trang chi tiết ---

  function addFound(found, query) {
    const at = now();
    updateItems((current) =>
      found.reduce((next, item) => {
        const kind = classifyListing(item.title);
        return kind.kind === 'excluded' ? next : { ...next, [item.id]: mergeSearch(next[item.id], item, kind, query, at) };
      }, current)
    );
  }

  async function searchPhase() {
    const queries = liveQueries();
    let failuresInRow = 0;
    let failed = 0;
    for (let index = 0; index < queries.length && !stopRequested; index += 1) {
      const { query } = queries[index];
      setLane('yahoo', `Yahoo: tìm "${query}" (${index + 1}/${queries.length})`);
      try {
        const found = parseSearch(await fetchText(searchUrl(query)));
        addFound(found, query);
        // Trang đầy thì còn tin ở trang sau (kết quả xếp theo giờ hết hạn): đọc thêm một trang.
        if (found.length >= SEARCH_PAGE_SIZE && !stopRequested) {
          await pause();
          addFound(parseSearch(await fetchText(searchUrl(query, SEARCH_PAGE_SIZE + 1))), query);
        }
        failuresInRow = 0;
      } catch (error) {
        failed += 1;
        failuresInRow += 1;
        log(`Yahoo: tìm "${query}" lỗi: ${error.message}`);
        if (failuresInRow >= MAX_FAILURES_IN_ROW) throw new Error(`Không tải được Yahoo Auction (${error.message})`);
      }
      await pause();
    }
    return { failed };
  }

  /** Giá chốt các món đã bán (closedsearch): mỗi lượt lấy lại tối đa MAX_MARKET_QUERIES từ khoá cũ nhất quá 24 giờ. */
  async function marketPhase() {
    const at = now();
    const queries = searchQueries()
      .filter(({ query }) => !(at - (market.fetchedAt[query] || 0) < MARKET_FRESH_MS))
      .sort((a, b) => (market.fetchedAt[a.query] || 0) - (market.fetchedAt[b.query] || 0))
      .slice(0, MAX_MARKET_QUERIES);
    let failed = 0;
    let failuresInRow = 0;
    for (let index = 0; index < queries.length && !stopRequested; index += 1) {
      const { query } = queries[index];
      setLane('yahoo', `Yahoo: giá đã bán "${query}" (${index + 1}/${queries.length})`);
      try {
        const sold = parseSearch(await fetchText(closedSearchUrl(query)));
        const samples = sold.map((item) => sampleOf(item, classifyListing(item.title))).filter(Boolean);
        updateMarket((current) => ({
          samples: { ...current.samples, ...Object.fromEntries(samples.map((sample) => [sample.id, sample])) },
          fetchedAt: { ...current.fetchedAt, [query]: now() },
        }));
        failuresInRow = 0;
      } catch (error) {
        failed += 1;
        failuresInRow += 1;
        log(`Yahoo: giá đã bán "${query}" lỗi: ${error.message}`);
        if (failuresInRow >= MAX_FAILURES_IN_ROW) break;
      }
      await pause();
    }
    return { failed };
  }

  const isGone = (item, at) => Boolean(item.ended || (item.endTime && item.endTime <= at));

  // Trang món không còn: người bán đã gỡ hoặc đã bán (hay gặp ở tin giá cố định hạn rất xa).
  const markGone = (id) =>
    updateItems((current) => (current[id] ? { ...current, [id]: { ...current[id], ended: true, endTime: now(), detailAt: now() } } : current));

  /**
   * Món chưa lấy đủ ảnh thì đọc trang món, bất kể giá. Đã đọc rồi chỉ đọc lại khi còn dưới 24 giờ (giá, lượt
   * đấu đổi nhanh lúc gần hết hạn) và không đắt hơn giá thị trường.
   */
  function needsDetail(item, at, index) {
    if (item.source || isGone(item, at)) return false;
    if (!item.photosAt) return true;
    if (!item.endTime || dealOf(item, marketFor(item, index), at).verdict === 'high') return false;
    const left = item.endTime - at;
    if (left > REFRESH_WITHIN_MS) return false;
    const freshFor = left < SOON_MS ? DETAIL_FRESH_SOON_MS : DETAIL_FRESH_MS;
    return at - item.detailAt > freshFor;
  }

  async function detailPhase() {
    const at = now();
    const index = buildIndex(market);
    const rankOf = (item) => dealOf(item, marketFor(item, index), at).rank;
    // Kèo ngon trước, rồi món sắp hết hạn.
    const wanted = Object.values(items)
      .filter((item) => needsDetail(item, at, index))
      .map((item) => ({ item, rank: rankOf(item) }))
      .sort((a, b) => a.rank - b.rank || a.item.endTime - b.item.endTime)
      .map(({ item }) => item);
    const refreshed = new Set(wanted.filter((item) => item.photosAt).slice(0, MAX_DETAILS_PER_SCAN));
    const ids = wanted.filter((item) => !item.photosAt || refreshed.has(item)).map((item) => item.id);
    let failed = 0;
    let failuresInRow = 0;
    for (let position = 0; position < ids.length && !stopRequested && failuresInRow < MAX_FAILURES_IN_ROW; position += 1) {
      const id = ids[position];
      setLane('yahoo', `Yahoo: đọc chi tiết ${position + 1}/${ids.length}`);
      try {
        const detail = parseItem(await fetchText(items[id].url));
        updateItems((current) => (current[id] ? { ...current, [id]: mergeDetail(current[id], detail, now()) } : current));
        failuresInRow = 0;
      } catch (error) {
        if (error.status === NOT_FOUND) {
          markGone(id);
        } else {
          failed += 1;
          failuresInRow += 1;
          log(`Yahoo: đọc món ${id} lỗi: ${error.message}`);
        }
      }
      await pause();
    }
    return { failed };
  }

  async function yahooLane() {
    try {
      const searched = await searchPhase();
      const priced = stopRequested ? { failed: 0 } : await marketPhase();
      const detailed = stopRequested ? { failed: 0 } : await detailPhase();
      return { failed: searched.failed + priced.failed + detailed.failed };
    } finally {
      setLane('yahoo', null);
    }
  }

  // --- Làn các chợ khác ---

  /** Món của chợ khác: giữ thông tin cũ, cập nhật giá; nguồn quét xong không lỗi mà món không còn thì coi là đã bán. */
  function mergeShop(current, source, found, runStartedAt, complete) {
    const at = now();
    let next = { ...current };
    found.forEach((item) => {
      const kind = classifyListing(item.title);
      if (kind.kind === 'excluded') return;
      const old = next[item.id] || {};
      next = { ...next, [item.id]: { ...old, ...item, series: kind.series, kind: kind.kind, names: kind.names, ended: false, endTime: item.endTime || null, firstSeenAt: old.firstSeenAt || at, seenAt: at } };
    });
    if (!complete) return next;
    return Object.fromEntries(
      Object.entries(next).map(([id, item]) =>
        item.source === source && !item.ended && !item.endTime && (item.seenAt || 0) < runStartedAt ? [id, { ...item, ended: true, endTime: at }] : [id, item]
      )
    );
  }

  const needsPhotos = (item, sourceId, at) =>
    item.source === sourceId && PHOTO_PAGE_SOURCES.has(sourceId) && !item.photosAt && !isGone(item, at)
    // Trang hàng của shop trên Mercari để ảnh ở chỗ khác, chưa đọc được.
    && !String(item.url || '').includes('/shops/');

  /** Trang tìm kiếm của các chợ chỉ cho một ảnh: mở trang món chưa có đủ ảnh. Trả về số trang lỗi. */
  async function photoPhase(source) {
    // Không đóng cửa sổ trình duyệt sau mỗi món: làn trình duyệt tự đóng khi đọc xong hết.
    const reader = createItemReader({ fetchText, browser: browser && { read: browser.read }, now });
    const ids = Object.values(items).filter((item) => needsPhotos(item, source.id, now())).map((item) => item.id);
    let failed = 0;
    let failuresInRow = 0;
    for (let position = 0; position < ids.length && !stopRequested && failuresInRow < MAX_FAILURES_IN_ROW; position += 1) {
      const id = ids[position];
      setLane(source.id, `${source.label}: đọc ảnh ${position + 1}/${ids.length}`, source.label);
      await pause();
      if (stopRequested) break;
      try {
        const apply = await reader.read(items[id]);
        updateItems((current) => (current[id] ? { ...current, [id]: apply(current[id]) } : current));
        failuresInRow = 0;
      } catch (error) {
        if (error.status === NOT_FOUND) {
          markGone(id);
        } else {
          failed += 1;
          failuresInRow += 1;
          log(`${source.label}: đọc ảnh món ${id} lỗi: ${error.message}`);
          // Trang đòi xác minh mà người dùng chưa làm: không chờ lại cho từng món.
          if (error.code === 'VERIFY') break;
        }
      }
    }
    return failed;
  }

  async function runSource(source) {
    const startedAt = now();
    const step = async (phase) => {
      if (stopRequested) return false;
      setLane(source.id, phase, source.label);
      await pause();
      return !stopRequested;
    };
    try {
      const result = await source.run(step);
      if (result.skipped) return { failed: 0 };
      updateItems((current) => mergeShop(current, source.id, result.items, startedAt, !result.stopped && result.failed === 0), { save: true });
      addSamples(result.sold, result.fetched || []);
      const photoFailed = result.stopped ? 0 : await photoPhase(source);
      return { failed: result.failed + photoFailed };
    } catch (error) {
      log(`${source.label}: lỗi: ${error.message}`);
      return { failed: 1 };
    } finally {
      setLane(source.id, null);
    }
  }

  /**
   * Mỗi chợ một làn, chạy song song với Yahoo (khác máy chủ nên không dồn tải lên chợ nào; mỗi làn vẫn nghỉ
   * giữa hai trang như cũ). Các chợ đọc qua cửa sổ trình duyệt dùng chung một cửa sổ nên xếp chung một làn.
   */
  async function shopLanes() {
    const isFresh = (key) => now() - (market.fetchedAt[key] || 0) < MARKET_FRESH_MS;
    const sources = makeSources({ fetchText, browser, step: async () => !stopRequested, isFresh, log });
    const viaBrowser = sources.filter((source) => source.via === 'browser');
    const browserLane = async () => {
      let failed = 0;
      for (const source of viaBrowser) if (!stopRequested) failed += (await runSource(source)).failed;
      if (browser && browser.close) browser.close();
      return { failed };
    };
    const others = sources.filter((source) => source.via !== 'browser').map((source) => runSource(source));
    const results = await Promise.all([browserLane(), ...others]);
    return { failed: results.reduce((sum, result) => sum + result.failed, 0) };
  }

  async function run() {
    const startedAt = now();
    baseStatus = { running: true, startedAt };
    lanes = {};
    items = readItems();
    market = readMarket();
    itemChanges = 0;
    try {
      // Yahoo lỗi hẳn (vd. mất mạng) thì các chợ khác vẫn chạy hết rồi mới báo lỗi.
      const [yahoo, shops] = await Promise.all([yahooLane().catch((error) => ({ failed: 1, error })), shopLanes()]);
      updateItems((current) => prune(current, now()), { save: true });
      updateMarket((current) => pruneMarket(current, now()));
      const finished = { running: false, startedAt, finishedAt: now(), count: Object.keys(items).length, failed: yahoo.failed + shops.failed };
      if (yahoo.error) {
        log(`Yahoo: lượt quét dừng vì lỗi: ${yahoo.error.message}`);
        setStatus({ ...finished, outcome: 'error', error: yahoo.error.message });
      } else {
        setStatus({ ...finished, outcome: stopRequested ? 'stopped' : 'done' });
      }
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
    setStatus({ running: true, startedAt: now(), phase: 'Bắt đầu quét…' });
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

  // Đọc / sửa một món ngoài lượt quét (theo dõi kèo). Đang quét thì sửa bản trong bộ nhớ để lượt quét không ghi đè.
  const getItem = (id) => (running ? items : readItems())[id];

  function patchItem(id, change) {
    const apply = (current) => (current[id] ? { ...current, [id]: change(current[id]) } : current);
    if (running) updateItems(apply, { save: true });
    else saveItems(apply(readItems()));
  }

  return { start, stop, recover, getItem, patchItem, isRunning: () => running };
}

module.exports = { createYahooScanner, ITEMS_KEY, STATUS_KEY, MARKET_KEY, MAX_DETAILS_PER_SCAN, MAX_MARKET_QUERIES };
