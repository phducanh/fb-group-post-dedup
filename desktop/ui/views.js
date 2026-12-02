'use strict';

// Các màn hình của danh sách (Đang diễn ra, Sắp kết thúc, Đang theo dõi...), đếm số bài và chọn
// + sắp xếp bài hiển thị. Thuần, kiểm thử được bằng node; dùng lại bộ lọc của extension.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('../../auction-records.js') : root.AuctionCore;
  const filter = isNode ? require('../../auction-filter.js') : root.AuctionFilter;
  const { highestPrice, isEnded, isInGracePeriod, isExcluded, compareByDeadline, compareNewest } = core;

  const MINUTE_MS = 60 * 1000;
  const SOON_MS = 3 * 60 * MINUTE_MS;
  const CRITICAL_MS = 30 * MINUTE_MS;

  const VIEWS = [
    { id: 'running', label: 'Đang diễn ra' },
    { id: 'soon', label: 'Sắp kết thúc' },
    { id: 'watched', label: 'Đang theo dõi' },
    { id: 'unknown', label: 'Chưa rõ hạn' },
    { id: 'ended', label: 'Đã kết thúc' },
    { id: 'all', label: 'Tất cả' },
  ];
  const SORTS = ['deadline', 'newest', 'price'];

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

  function inView(record, view, now, watch) {
    const { kind } = statusOf(record, now);
    switch (view) {
      case 'running':
        return RUNNING_KINDS.includes(kind);
      case 'soon':
        return SOON_KINDS.includes(kind);
      case 'watched':
        return Boolean(watch && watch[record.key]);
      case 'unknown':
        return kind === 'unknown';
      case 'ended':
        return kind === 'ended';
      default:
        return true;
    }
  }

  // Bài bị bỏ qua theo cài đặt (khoá bình luận, quá số ngày) và bài của người bán đã ẩn không hiện ở đâu cả.
  function eligible(records, ctx) {
    const visible = records.filter((record) => !isExcluded(record, ctx.settings, ctx.now, records));
    return filter.filterRecords(visible, {}, { hiddenAuthors: ctx.hiddenAuthors });
  }

  function viewCounts(records, ctx) {
    const pool = eligible(records, ctx);
    return Object.fromEntries(VIEWS.map((view) => [view.id, pool.filter((record) => inView(record, view.id, ctx.now, ctx.watch)).length]));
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
   * options: { view, group, query, minPrice, maxPrice, sort }. Trả về danh sách đã lọc và sắp xếp
   * (không sửa mảng đầu vào).
   */
  function selectRecords(records, ctx, options) {
    const inScope = eligible(records, ctx).filter((record) => inView(record, options.view, ctx.now, ctx.watch));
    const filtered = filter.filterRecords(inScope, {
      query: options.query,
      group: options.group,
      minPrice: options.minPrice,
      maxPrice: options.maxPrice,
    });
    return [...filtered].sort(comparator(options.sort, ctx.now));
  }

  function groupCounts(records, ctx) {
    const pool = eligible(records, ctx).filter((record) => inView(record, 'running', ctx.now, ctx.watch));
    return filter.groupOptions(eligible(records, ctx)).map((group) => ({
      ...group,
      count: pool.filter((record) => record.groupKey === group.key).length,
    }));
  }

  const api = { VIEWS, SORTS, statusOf, inView, viewCounts, selectRecords, groupCounts, priceOf };

  if (isNode) module.exports = api;
  else root.AppViews = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
