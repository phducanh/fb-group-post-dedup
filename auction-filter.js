'use strict';

// Lọc / tìm trong danh sách bài đấu giá: từ khoá, khoảng giá, nhóm, người bán bị ẩn,
// chỉ bài đang theo dõi. Logic thuần để kiểm thử được.
(function (root) {
  const core = typeof module !== 'undefined' && module.exports ? require('./auction-records.js') : root.AuctionCore;
  const { highestPrice, normalize } = core;

  function words(text) {
    return normalize(text)
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter(Boolean);
  }

  function authorId(name) {
    return words(name).join(' ');
  }

  function haystackOf(record) {
    return ` ${words(
      [record.product, record.title, record.condition, record.authorName, record.groupName].join(' ')
    ).join(' ')} `;
  }

  // Giá để so khoảng giá: giá cao nhất đang có, chưa ai trả thì giá khởi điểm.
  function priceOf(record) {
    const highest = highestPrice(record);
    if (highest) return highest;
    return record.startPrice > 0 ? record.startPrice : null;
  }

  function matchesQuery(record, tokens) {
    if (tokens.length === 0) return true;
    const haystack = haystackOf(record);
    return tokens.every((token) => haystack.includes(` ${token}`));
  }

  function matchesPrice(record, min, max) {
    if (min == null && max == null) return true;
    const price = priceOf(record);
    if (price == null) return false;
    return (min == null || price >= min) && (max == null || price <= max);
  }

  /**
   * filters: { query, minPrice, maxPrice, group, onlyWatched }
   * context: { watch, hiddenAuthors } (hiddenAuthors: danh sách tên người bán đã ẩn)
   */
  function filterRecords(records, filters = {}, context = {}) {
    const tokens = words(filters.query || '');
    const hidden = new Set((context.hiddenAuthors || []).map(authorId));
    const watch = context.watch || {};
    return records.filter((record) => {
      if (hidden.size > 0 && hidden.has(authorId(record.authorName))) return false;
      if (filters.group && record.groupKey !== filters.group) return false;
      if (filters.onlyWatched && !watch[record.key]) return false;
      return matchesQuery(record, tokens) && matchesPrice(record, filters.minPrice, filters.maxPrice);
    });
  }

  /** Các nhóm đang có trong danh sách, để đổ vào ô chọn nhóm: [{ key, name }]. */
  function groupOptions(records) {
    const byKey = new Map();
    records.forEach((record) => {
      if (!byKey.has(record.groupKey)) byKey.set(record.groupKey, record.groupName || record.groupKey);
    });
    return [...byKey].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }

  const api = { filterRecords, groupOptions, authorId };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionFilter = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
