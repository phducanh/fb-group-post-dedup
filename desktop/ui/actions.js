'use strict';

// Các thao tác sửa dữ liệu (nhập tay, theo dõi, ẩn người bán...) dưới dạng hàm thuần:
// nhận dữ liệu hiện có, trả về bản mới, không sửa bản cũ. Việc đọc/ghi storage nằm ở store.js.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('../../auction-records.js') : root.AuctionCore;
  const filter = isNode ? require('../../auction-filter.js') : root.AuctionFilter;
  const { dedupeRecords, highestPrice } = core;

  /**
   * Ghi thông tin nhập tay vào bản ghi `key` (trường manual). Có postId (dán link) thì chuyển bản ghi
   * sang khoá theo id bài và đổi link. Bài đánh dấu xong vào danh sách đã xong để lượt quét sau bỏ qua;
   * bỏ đánh dấu thì gỡ ra. Trả về null nếu không có bản ghi.
   */
  function applyManualEdit({ auctions, samples, finished }, key, manual, postId, now) {
    const all = { ...dedupeRecords(auctions || {}) };
    const nextSamples = { ...(samples || {}) };
    const nextFinished = { ...(finished || {}) };
    const record = all[key];
    if (!record) return null;

    let nextKey = key;
    let next = { ...record, updatedAt: now };
    if (postId) {
      nextKey = `${record.groupKey}:${postId}`;
      delete all[key];
      next = {
        ...(all[nextKey] || next),
        key: nextKey,
        postId,
        url: `https://www.facebook.com/groups/${record.groupKey}/posts/${postId}/`,
      };
      if (nextSamples[key]) {
        nextSamples[nextKey] = { ...nextSamples[key], key: nextKey, url: next.url };
        delete nextSamples[key];
      }
    }
    if (Object.keys(manual).length > 0) next.manual = manual;
    else delete next.manual;
    all[nextKey] = next;

    if (manual.done) nextFinished[nextKey] = now;
    else {
      delete nextFinished[key];
      delete nextFinished[nextKey];
    }
    return { auctions: all, samples: nextSamples, finished: nextFinished };
  }

  /** Bật/tắt theo dõi; lúc bắt đầu ghi giá hiện tại để chỉ báo khi có người trả cao hơn. */
  function toggleWatch(watch, record, now) {
    const next = { ...(watch || {}) };
    if (next[record.key]) delete next[record.key];
    else next[record.key] = { addedAt: now, lastPrice: highestPrice(record) || 0 };
    return next;
  }

  function hideAuthor(list, name) {
    const id = filter.authorId(name);
    if (!id || (list || []).some((item) => filter.authorId(item) === id)) return [...(list || [])];
    return [...(list || []), name];
  }

  function showAuthor(list, name) {
    const id = filter.authorId(name);
    return (list || []).filter((item) => filter.authorId(item) !== id);
  }

  /** Thêm một nhóm: nhận cả link nhóm lẫn id/tên trần; trả về danh sách mới không trùng. */
  function addGroup(groups, text) {
    const match = String(text || '').match(/\/groups\/([^/?#\s]+)/);
    const value = (match ? match[1] : String(text || '')).trim();
    if (!value || (groups || []).includes(value)) return [...(groups || [])];
    return [...(groups || []), value];
  }

  const api = { applyManualEdit, toggleWatch, hideAuthor, showAuthor, addGroup };

  if (isNode) module.exports = api;
  else root.AppActions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
