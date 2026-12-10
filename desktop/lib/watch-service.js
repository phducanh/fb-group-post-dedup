'use strict';

// Theo dõi kèo (tiến trình chính). Chỉ gọi mạng khi người dùng bấm: đọc một món, "Cập nhật giá" hoặc "AI phân
// tích". Nhịp tick() chạy nền chỉ đọc dữ liệu đã lưu để chép giá mới của lượt quét và nhắc giờ.
const W = require('./watch.js');

const WATCH_KEY = 'robotWatch';
const PAUSE_MS = 1500;
const SYNCED = ['price', 'bids', 'endTime', 'ended', 'detailAt'];

function createWatchService({ storage, scanner, reader, analyze, notify, now = Date.now, wait, log = () => {} }) {
  const sleep = wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const local = () => storage.area('local');
  const readWatch = () => local().get(WATCH_KEY)[WATCH_KEY] || {};
  const saveWatch = (watch) => local().set({ [WATCH_KEY]: watch });
  let refreshing = false;

  /** Sửa một mục trên bản mới nhất (người dùng có thể vừa bỏ theo dõi trong lúc chờ mạng). */
  function updateEntry(id, change) {
    const watch = readWatch();
    if (watch[id]) saveWatch({ ...watch, [id]: change(watch[id]) });
  }

  const itemOf = (id) => scanner.getItem(id) || (readWatch()[id] || {}).item;

  function toggle(id) {
    const watch = readWatch();
    if (watch[id]) {
      saveWatch(W.removeWatch(watch, id));
      return { ok: true, watched: false };
    }
    const item = scanner.getItem(id);
    if (!item) return { ok: false, error: 'Không còn món này trong danh sách' };
    saveWatch(W.addWatch(watch, item, now()));
    return { ok: true, watched: true };
  }

  async function load(id) {
    const item = itemOf(id);
    if (!item) return { ok: false, error: 'Không còn món này trong danh sách' };
    try {
      const apply = await reader.read(item);
      scanner.patchItem(id, apply);
      updateEntry(id, (entry) => W.applyItem(entry, apply(entry.item), now()));
      return { ok: true };
    } catch (error) {
      log(`Đọc món ${id} lỗi: ${error.message}`);
      return { ok: false, unsupported: error.code === 'UNSUPPORTED', error: error.message };
    }
  }

  async function refresh() {
    if (refreshing) return { ok: false, error: 'Đang cập nhật' };
    refreshing = true;
    try {
      const ids = Object.entries(readWatch()).filter(([, entry]) => !W.isOver(entry.item, now())).map(([id]) => id);
      const results = [];
      for (const [position, id] of ids.entries()) {
        if (position > 0) await sleep(PAUSE_MS);
        results.push(await load(id));
      }
      return {
        ok: true,
        updated: results.filter((result) => result.ok).length,
        unsupported: results.filter((result) => result.unsupported).length,
        failed: results.filter((result) => !result.ok && !result.unsupported).length,
      };
    } finally {
      refreshing = false;
    }
  }

  /** AI chỉ phân tích món đang theo dõi. */
  async function analyzeWatched(id, context) {
    if (!readWatch()[id]) return { ok: false, error: 'Chỉ phân tích kèo đang theo dõi' };
    // Chưa đọc trang món thì đọc trước để AI thấy đủ ảnh; không đọc được vẫn phân tích ảnh đang có.
    if (!itemOf(id).detailAt) await load(id);
    const result = await analyze(itemOf(id), context);
    if (result.ok) updateEntry(id, (entry) => ({ ...entry, ai: { ...result.analysis, at: now() } }));
    return result.ok ? { ok: true } : result;
  }

  /** Chép giá mới từ lượt quét và nhắc món sắp kết thúc. Không gọi mạng. */
  function tick() {
    const at = now();
    const before = readWatch();
    const synced = Object.fromEntries(
      Object.entries(before).map(([id, entry]) => {
        const found = scanner.getItem(id);
        const stale = !found || SYNCED.every((key) => found[key] === entry.item[key]);
        return [id, stale ? entry : W.applyItem(entry, found, at)];
      })
    );
    const due = W.dueReminders(synced, at);
    due.forEach((entry) => notify(entry.item, entry.item.endTime - at));
    const reminded = Object.fromEntries(due.map((entry) => [entry.item.id, { ...entry, remindedFor: entry.item.endTime }]));
    const next = { ...synced, ...reminded };
    // Không đổi gì thì không ghi: mỗi lần ghi là giao diện vẽ lại.
    if (Object.keys(next).some((id) => next[id] !== before[id])) saveWatch(next);
  }

  return { toggle, load, refresh, analyze: analyzeWatched, tick };
}

module.exports = { createWatchService, WATCH_KEY };
