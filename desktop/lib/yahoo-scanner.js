'use strict';

// Quét Yahoo Auction (chạy trong tiến trình chính): tìm theo danh sách từ khoá của 5 series
// (yahoo-catalog.js), giữ các món là robo hợp thể / mảnh lẻ / linh kiện, rồi mở trang từng món còn hạn
// để lấy thêm thông tin người bán, ship, mô tả. Kết quả ghi vào storage local (khoá `yahooAuctions`)
// nên giao diện tự cập nhật; tiến độ ở `yahooScanStatus`. Chỉ đọc trang công khai, không đăng nhập.
const { parseSearch, parseItem, searchUrl } = require('./yahoo-parse.js');
const { searchQueries } = require('../yahoo/yahoo-catalog.js');
const { classifyTitle } = require('../yahoo/yahoo-assess.js');

const ITEMS_KEY = 'yahooAuctions';
const STATUS_KEY = 'yahooScanStatus';
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// Đọc lại trang món sau chừng này; món sắp hết hạn thì đọc lại sớm hơn để giá mới.
const DETAIL_FRESH_MS = 6 * HOUR_MS;
const DETAIL_FRESH_SOON_MS = 10 * MINUTE_MS;
const SOON_MS = 2 * HOUR_MS;
const MAX_DETAILS_PER_SCAN = 60;
// Món đã kết thúc giữ thêm chừng này rồi bỏ.
const KEEP_ENDED_MS = 24 * HOUR_MS;
// Nghỉ giữa hai lần tải trang để không dồn dập Yahoo.
const PAUSE_MS = 1200;
const PAUSE_JITTER_MS = 800;
const REQUEST_TIMEOUT_MS = 20 * 1000;
const MAX_FAILURES_IN_ROW = 3;
const SAVE_EVERY = 5;

function createYahooScanner({ storage, fetchImpl = globalThis.fetch, userAgent, log = () => {}, sleep, now = Date.now, random = Math.random }) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const local = () => storage.area('local');
  let running = false;
  let stopRequested = false;

  const readItems = () => local().get(ITEMS_KEY)[ITEMS_KEY] || {};
  const saveItems = (items) => local().set({ [ITEMS_KEY]: items });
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

  function prune(items, at) {
    return Object.fromEntries(Object.entries(items).filter(([, item]) => !item.endTime || item.endTime > at - KEEP_ENDED_MS));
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
          const kind = classifyTitle(item.title);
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

  async function run() {
    const startedAt = now();
    const status = { running: true, startedAt };
    try {
      const searched = await searchPhase(readItems(), status);
      const detailed = stopRequested ? { items: searched.items, failed: 0 } : await detailPhase(searched.items, status);
      const items = prune(detailed.items, now());
      saveItems(items);
      const failed = searched.failed + detailed.failed;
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

module.exports = { createYahooScanner, ITEMS_KEY, STATUS_KEY, MAX_DETAILS_PER_SCAN };
