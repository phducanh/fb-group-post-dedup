'use strict';

// Phần thuần của giao diện super sentai: danh sách kiểu, chọn phiên gấp nhất, đồng hồ, mức năng lượng.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const views = isNode ? require('../views.js') : root.AppViews;

  const MINUTE_MS = 60 * 1000;
  const HOUR_MS = 60 * MINUTE_MS;
  const DAY_MS = 24 * HOUR_MS;
  // Ngưỡng trên của từng nấc năng lượng 1..4; xa hơn nữa là đầy 5 nấc.
  const ENERGY_LIMITS_MS = [30 * MINUTE_MS, 3 * HOUR_MS, 12 * HOUR_MS, DAY_MS];
  const MAX_OTHER_TARGETS = 5;
  const MAX_DUEL = 4;

  // id '' là giao diện gốc theo hệ thống.
  const THEMES = [
    ['', 'Mặc định'],
    ['command', 'Chỉ huy'],
    ['poster', 'Poster'],
    ['cockpit', 'Buồng lái'],
    ['pixel', 'Pixel'],
    ['showcase', 'Tủ trưng bày'],
    ['dxbox', 'Hộp DX'],
    ['cards', 'Thẻ chiến'],
  ];
  // Ba giao diện này xếp danh sách thành lưới ảnh lớn (themes/gallery.css).
  const GRID_THEMES = ['showcase', 'dxbox', 'cards'];

  const normalizeTheme = (id) => (THEMES.some(([known]) => known === id) ? id : '');
  const isGridTheme = (id) => GRID_THEMES.includes(id);

  const isAhead = (remainingMs) => Number.isFinite(remainingMs) && remainingMs > 0;

  /** Hạng thẻ theo độ gấp: dưới 1 giờ SSR, trong ngày SR, còn lại R. */
  function rankOf(remainingMs) {
    if (!isAhead(remainingMs) || remainingMs >= DAY_MS) return 'R';
    return remainingMs < HOUR_MS ? 'SSR' : 'SR';
  }

  /** Thời gian còn lại rút gọn cho tem dán trên hộp: 25', 5h, 2n. */
  function shortLeft(remainingMs) {
    if (!isAhead(remainingMs)) return '';
    if (remainingMs >= DAY_MS) return `${Math.floor(remainingMs / DAY_MS)}n`;
    if (remainingMs >= HOUR_MS) return `${Math.floor(remainingMs / HOUR_MS)}h`;
    return `${Math.max(1, Math.floor(remainingMs / MINUTE_MS))}'`;
  }

  function energyLevel(remainingMs) {
    if (!Number.isFinite(remainingMs)) return 0;
    const index = ENERGY_LIMITS_MS.findIndex((limit) => remainingMs < limit);
    return index === -1 ? ENERGY_LIMITS_MS.length + 1 : index + 1;
  }

  const two = (value) => String(value).padStart(2, '0');

  function formatClock(remainingMs) {
    const left = Math.max(0, remainingMs);
    if (left >= DAY_MS) return `${Math.floor(left / DAY_MS)}n ${two(Math.floor((left % DAY_MS) / HOUR_MS))}h`;
    const hours = Math.floor(left / HOUR_MS);
    const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);
    const seconds = Math.floor((left % MINUTE_MS) / 1000);
    return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`;
  }

  /** Phiên được "khoá" (đang chọn nếu còn chạy, không thì gấp nhất) và vài phiên gấp tiếp theo. */
  function pickTargets(items, selectedKey, now) {
    const running = items
      .map((record) => ({ record, status: views.statusOf(record, now) }))
      .filter(({ status }) => Number.isFinite(status.remainingMs) && status.remainingMs > 0)
      .map(({ record, status }) => ({ record, kind: status.kind, remainingMs: status.remainingMs }))
      .sort((a, b) => a.remainingMs - b.remainingMs);
    const locked = running.find((target) => target.record.key === selectedKey) || running[0] || null;
    return { locked, others: running.filter((target) => target !== locked).slice(0, MAX_OTHER_TARGETS) };
  }

  /** Phiên còn chạy mà mình đang đấu (trước) hoặc đang theo dõi, gấp nhất trước. */
  function pickDuel(records, myBids, watch, now) {
    return records
      .filter((record) => myBids[record.key] || watch[record.key])
      .map((record) => {
        const status = views.statusOf(record, now);
        const mine = myBids[record.key];
        return { record, kind: status.kind, remainingMs: status.remainingMs, state: mine ? views.myBidStatus(record, mine) : 'watching', mine: Boolean(mine) };
      })
      .filter((entry) => isAhead(entry.remainingMs))
      .sort((a, b) => Number(b.mine) - Number(a.mine) || a.remainingMs - b.remainingMs)
      .slice(0, MAX_DUEL);
  }

  const api = { THEMES, GRID_THEMES, MAX_OTHER_TARGETS, MAX_DUEL, normalizeTheme, isGridTheme, rankOf, shortLeft, energyLevel, formatClock, pickTargets, pickDuel };
  if (isNode) module.exports = api;
  else root.AppThemeModel = api;
})(globalThis);
