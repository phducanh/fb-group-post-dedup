'use strict';

// Các màn hình của danh sách (Đang diễn ra, Sắp kết thúc, Đang theo dõi...), đếm số bài và chọn
// + sắp xếp bài hiển thị. Thuần, kiểm thử được bằng node; dùng lại bộ lọc của extension.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('../../auction-records.js') : root.AuctionCore;
  const filter = isNode ? require('../../auction-filter.js') : root.AuctionFilter;
  const { highestPrice, isEnded, isInGracePeriod, isExcluded, compareByDeadline, compareNewest, isAnimeGroup } = core;

  const MINUTE_MS = 60 * 1000;
  const SOON_MS = 3 * 60 * MINUTE_MS;
  const CRITICAL_MS = 30 * MINUTE_MS;

  const VIEWS = [
    { id: 'running', label: 'Đang diễn ra' },
    { id: 'soon', label: 'Sắp kết thúc' },
    { id: 'watched', label: 'Đang theo dõi' },
    { id: 'mine', label: 'Tôi đang đấu' },
    { id: 'unknown', label: 'Chưa rõ hạn' },
    { id: 'recent', label: 'Vừa kết thúc' },
    { id: 'ended', label: 'Đã kết thúc' },
    { id: 'all', label: 'Tất cả' },
  ];
  const SORTS = ['deadline', 'newest', 'price'];
  // Tab riêng: '' = các nhóm thường, 'anime' = nhóm đấu giá mô hình anime. Bài mỗi tab không lẫn sang tab kia.
  const CATEGORIES = ['', 'anime'];
  // Màn hình hiện ở thanh bên của tab mô hình anime.
  const ANIME_VIEWS = ['running', 'soon', 'watched', 'ended', 'all'];

  function inCategory(record, category) {
    return category === 'anime' ? isAnimeGroup(record.groupKey) : !isAnimeGroup(record.groupKey);
  }

  /**
   * Tình trạng một bài: kind = 'critical' (<30 phút) | 'soon' (<3 giờ) | 'live' | 'grace' (vừa quá
   * hạn, còn giờ tỉa) | 'unknown' (chưa đọc được hạn) | 'ended'; reason cho bài đã kết thúc.
   */
  function statusOf(record, now) {
    if (record.boughtOut) return { kind: 'ended', reason: 'Đã có người mua đứt' };
    if (record.unavailable) return { kind: 'ended', reason: 'Bài đã bị xoá hoặc ẩn' };
    if (record.done) return { kind: 'ended', reason: 'Đã đánh dấu xong' };
    if (!record.deadlineAt) return { kind: 'unknown' };
    if (isInGracePeriod(record, now)) return { kind: 'grace', remainingMs: record.deadlineAt - now };
    if (isEnded(record, now)) return { kind: 'ended', reason: 'Đã hết hạn' };
    const remainingMs = record.deadlineAt - now;
    if (remainingMs < CRITICAL_MS) return { kind: 'critical', remainingMs };
    return { kind: remainingMs < SOON_MS ? 'soon' : 'live', remainingMs };
  }

  const RUNNING_KINDS = ['live', 'soon', 'critical', 'grace'];
  const SOON_KINDS = ['soon', 'critical', 'grace'];

  function inView(record, view, now, watch, myBids = {}) {
    const { kind } = statusOf(record, now);
    switch (view) {
      case 'running':
        return RUNNING_KINDS.includes(kind);
      case 'soon':
        return SOON_KINDS.includes(kind);
      case 'watched':
        return Boolean(watch && watch[record.key]);
      case 'mine':
        return Boolean(myBids[record.key]);
      case 'unknown':
        return kind === 'unknown';
      case 'recent':
        // Vừa quá hạn dưới 30 phút: có thể còn giờ tỉa nên tách riêng để soát lại.
        return kind === 'grace';
      case 'ended':
        return kind === 'ended';
      default:
        return true;
    }
  }

  // Bài bị bỏ qua theo cài đặt (khoá bình luận, quá số ngày) và bài của người bán đã ẩn không hiện ở đâu cả.
  function eligible(records, ctx, category = '') {
    const visible = records.filter((record) => inCategory(record, category) && !isExcluded(record, ctx.settings, ctx.now, records));
    return filter.filterRecords(visible, {}, { hiddenAuthors: ctx.hiddenAuthors });
  }

  function viewCounts(records, ctx, category = '') {
    const pool = eligible(records, ctx, category);
    return Object.fromEntries(VIEWS.map((view) => [view.id, pool.filter((record) => inView(record, view.id, ctx.now, ctx.watch, ctx.myBids)).length]));
  }

  function priceOf(record) {
    return highestPrice(record) || (record.startPrice > 0 ? record.startPrice : 0);
  }

  function comparator(sort, now) {
    if (sort === 'newest') return compareNewest;
    if (sort === 'price') return (a, b) => priceOf(b) - priceOf(a) || compareByDeadline(now)(a, b);
    return compareByDeadline(now);
  }

  /**
   * options: { view, category, group, query, minPrice, maxPrice, sort }. Trả về danh sách đã lọc và sắp xếp
   * (không sửa mảng đầu vào).
   */
  function selectRecords(records, ctx, options) {
    const inScope = eligible(records, ctx, options.category || '').filter((record) => inView(record, options.view, ctx.now, ctx.watch, ctx.myBids));
    const filtered = filter.filterRecords(inScope, {
      query: options.query,
      group: options.group,
      minPrice: options.minPrice,
      maxPrice: options.maxPrice,
    });
    return [...filtered].sort(comparator(options.sort, ctx.now));
  }

  function groupCounts(records, ctx, category = '') {
    const pool = eligible(records, ctx, category).filter((record) => inView(record, 'running', ctx.now, ctx.watch, ctx.myBids));
    return filter.groupOptions(eligible(records, ctx, category)).map((group) => ({
      ...group,
      count: pool.filter((record) => record.groupKey === group.key).length,
    }));
  }

  /**
   * Tình trạng bài mình đang đấu: 'leading' (chưa ai trả cao hơn mức mình trả), 'outbid' (bị vượt giá),
   * 'over-limit' (giá đã vượt cả giới hạn tối đa của mình); null nếu mình không đấu bài này.
   */
  function myBidStatus(record, bid) {
    if (!bid) return null;
    const price = highestPrice(record) || 0;
    if (bid.limit > 0 && price > bid.limit) return 'over-limit';
    return price > bid.amount ? 'outbid' : 'leading';
  }

  /** Nhật ký giá [[thời điểm, giá], ...] -> điểm đã sắp theo thời gian + min/max để vẽ biểu đồ; null nếu chưa đủ 2 điểm. */
  function pricePoints(log) {
    if (!Array.isArray(log) || log.length < 2) return null;
    const points = [...log].sort((a, b) => a[0] - b[0]);
    const prices = points.map((point) => point[1]);
    return { points, min: Math.min(...prices), max: Math.max(...prices), count: points.length };
  }

  const api = { VIEWS, SORTS, CATEGORIES, ANIME_VIEWS, inCategory, statusOf, inView, viewCounts, selectRecords, groupCounts, priceOf, myBidStatus, pricePoints };

  if (isNode) module.exports = api;
  else root.AppViews = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
