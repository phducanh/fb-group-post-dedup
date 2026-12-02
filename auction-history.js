'use strict';

// Lịch sử giá các phiên đã xong (giữ lâu hơn danh sách bài, vốn bị dọn sau vài ngày) và tìm
// phiên tương tự để gợi ý "lần trước bán khoảng bao nhiêu". Logic thuần, không đụng chrome.*.
(function (root) {
  const core = typeof module !== 'undefined' && module.exports ? require('./auction-records.js') : root.AuctionCore;
  const { highestPrice, isFinished, normalize } = core;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const KEEP_MS = 365 * DAY_MS;
  const MAX_ENTRIES = 1500;
  const MIN_SIMILARITY = 0.6;
  const MIN_SHARED_TOKENS = 2;
  // Từ chung của bài đấu giá, không nói gì về món hàng.
  const STOP_WORDS = new Set([
    'bid', 'dau', 'gia', 'phien', 'ban', 'thanh', 'ly', 'tinh', 'trang', 'new', 'like', 'moi', 'cu',
    'sp', 'san', 'pham', 'item', 'auction', 'khoi', 'diem', 'va', 'cho', 'cua', 'la', 'co',
  ]);

  function tokensOf(text) {
    const tokens = normalize(text)
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
    return [...new Set(tokens)];
  }

  function similarity(tokensA, tokensB) {
    if (tokensA.length === 0 || tokensB.length === 0) return 0;
    const setB = new Set(tokensB);
    const shared = tokensA.filter((token) => setB.has(token)).length;
    const total = new Set([...tokensA, ...tokensB]).size;
    return { shared, ratio: shared / total };
  }

  function isSimilar(tokensA, tokensB) {
    const result = similarity(tokensA, tokensB);
    if (!result) return false;
    const exact = result.ratio === 1;
    return exact || (result.shared >= MIN_SHARED_TOKENS && result.ratio >= MIN_SIMILARITY);
  }

  /** Mục lịch sử của một phiên đã xong có giá và tên món; null nếu chưa đủ điều kiện. */
  function entryOf(record, now) {
    if (record.unavailable || !isFinished(record, now)) return null;
    const price = highestPrice(record);
    const product = String(record.product || '').trim();
    if (!price || !product) return null;
    return {
      key: record.key,
      product,
      price,
      endedAt: record.deadlineAt || record.updatedAt || now,
      groupName: record.groupName || '',
      url: record.url,
      boughtOut: Boolean(record.boughtOut),
    };
  }

  /** Thêm các phiên vừa xong vào lịch sử (bản mới, không sửa bản cũ); bỏ mục quá cũ / quá nhiều. */
  function mergeHistory(history, records, now) {
    const next = { ...(history || {}) };
    records.forEach((record) => {
      const entry = entryOf(record, now);
      if (!entry) return;
      const old = next[entry.key];
      if (!old || entry.price > old.price) next[entry.key] = entry;
    });
    const kept = Object.values(next)
      .filter((entry) => entry.endedAt >= now - KEEP_MS)
      .sort((a, b) => b.endedAt - a.endedAt)
      .slice(0, MAX_ENTRIES);
    return Object.fromEntries(kept.map((entry) => [entry.key, entry]));
  }

  const MAX_PRICE_POINTS = 80;

  /**
   * Nhật ký diễn biến giá { khoá: [[thời điểm, giá], ...] }: thêm một điểm khi giá cao nhất của bài đổi.
   * Giữ tối đa 80 điểm mỗi bài (bỏ điểm cũ nhất), bỏ nhật ký của bài không còn trong danh sách.
   */
  function appendPricePoints(log, records, now) {
    const next = {};
    records.forEach((record) => {
      const previous = (log || {})[record.key] || [];
      const price = highestPrice(record);
      if (!price) {
        if (previous.length > 0) next[record.key] = previous;
        return;
      }
      const last = previous[previous.length - 1];
      next[record.key] = last && last[1] === price ? previous : [...previous, [now, price]].slice(-MAX_PRICE_POINTS);
    });
    return next;
  }

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }

  /**
   * Các phiên đã xong có món tương tự bài này (không tính chính nó).
   * Trả về null nếu chưa có phiên nào; ngược lại { count, last, median, min, max }.
   */
  function findSimilar(history, record) {
    const tokens = tokensOf(record.product || '');
    if (tokens.length === 0) return null;
    const matches = Object.values(history || {})
      .filter((entry) => entry.key !== record.key && isSimilar(tokens, tokensOf(entry.product)))
      .sort((a, b) => b.endedAt - a.endedAt);
    if (matches.length === 0) return null;
    const prices = matches.map((entry) => entry.price);
    return {
      count: matches.length,
      last: matches[0],
      median: median(prices),
      min: Math.min(...prices),
      max: Math.max(...prices),
    };
  }

  const api = { tokensOf, isSimilar, entryOf, mergeHistory, findSimilar, appendPricePoints, MAX_ENTRIES };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionHistory = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
