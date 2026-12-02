'use strict';

// Các thao tác sửa dữ liệu (nhập tay, theo dõi, ẩn người bán...) dưới dạng hàm thuần:
// nhận dữ liệu hiện có, trả về bản mới, không sửa bản cũ. Việc đọc/ghi storage nằm ở store.js.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('../../auction-records.js') : root.AuctionCore;
  const filter = isNode ? require('../../auction-filter.js') : root.AuctionFilter;
  const views = isNode ? require('./views.js') : root.AppViews;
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

  /**
   * Đặt giá mình đang đấu cho bài: { amount, limit? }. Ghi giá hiện tại làm mốc đã báo để không báo
   * "bị vượt giá" ngay cho mức giá đã có sẵn lúc đặt.
   */
  function setMyBid(myBids, record, { amount, limit }, now) {
    const previous = (myBids || {})[record.key];
    const entry = { amount, startedAt: previous ? previous.startedAt : now, lastAlertPrice: highestPrice(record) || 0 };
    if (limit > 0) entry.limit = limit;
    return { ...(myBids || {}), [record.key]: entry };
  }

  function clearMyBid(myBids, key) {
    const { [key]: _removed, ...rest } = myBids || {};
    return rest;
  }

  const MILLION = 1000000;
  const HUNDRED_THOUSAND = 100000;
  const SUGGESTED_BIDS = 3;
  const MAX_COMMENT_LENGTH = 100;

  /** Số tiền viết như người đấu giá hay viết: 250k, 1tr2, 21tr, 1250k (bộ đọc của app đọc lại đúng). */
  function formatBidComment(amount) {
    if (amount >= MILLION && amount % MILLION === 0) return `${amount / MILLION}tr`;
    if (amount >= MILLION && amount % HUNDRED_THOUSAND === 0) return `${Math.floor(amount / MILLION)}tr${(amount % MILLION) / HUNDRED_THOUSAND}`;
    if (amount % 1000 === 0) return `${amount / 1000}k`;
    return String(amount);
  }

  function cleanBidComment(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_COMMENT_LENGTH);
  }

  /**
   * Gợi ý các mức trả kế tiếp theo bước giá của bài: { step, options }. Chưa biết bước giá thì không đoán
   * (options rỗng, người dùng tự nhập). null nếu không nên trả giá nhanh: bài nhiều suất (cần ghi suất),
   * bài đã kết thúc, hoặc chưa có link bài.
   */
  function suggestBids(record, now = Date.now()) {
    const status = views.statusOf(record, now);
    if (status.kind === 'ended' || !record.postId || Object.keys(record.lots || {}).length > 0) return null;
    const step = record.stepPrice > 0 ? record.stepPrice : null;
    if (!step) return { step: null, options: [] };
    const price = highestPrice(record) || 0;
    const first = price > 0 ? price + step : Math.max(record.startPrice || 0, step);
    return { step, options: Array.from({ length: SUGGESTED_BIDS }, (_, index) => first + index * step) };
  }

  const api = { applyManualEdit, toggleWatch, hideAuthor, showAuthor, addGroup, setMyBid, clearMyBid, formatBidComment, cleanBidComment, suggestBids };

  if (isNode) module.exports = api;
  else root.AppActions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
