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

  // id '' là giao diện gốc theo hệ thống.
  const THEMES = [
    ['', 'Mặc định'],
    ['command', 'Chỉ huy'],
    ['poster', 'Poster'],
    ['cockpit', 'Buồng lái'],
    ['pixel', 'Pixel'],
  ];

  const normalizeTheme = (id) => (THEMES.some(([known]) => known === id) ? id : '');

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

  const api = { THEMES, MAX_OTHER_TARGETS, normalizeTheme, energyLevel, formatClock, pickTargets };
  if (isNode) module.exports = api;
  else root.AppThemeModel = api;
})(globalThis);
