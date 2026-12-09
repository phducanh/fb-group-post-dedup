'use strict';

// Lịch sử giá các phiên đã xong (giữ lâu hơn danh sách bài, vốn bị dọn sau vài ngày) và tìm
// phiên tương tự để gợi ý "lần trước bán khoảng bao nhiêu", thống kê giá theo loại hàng. Logic thuần, không đụng chrome.*.
(function (root) {
  const core = typeof module !== 'undefined' && module.exports ? require('./auction-records.js') : root.AuctionCore;
  const { highestPrice, isFinished, hasFinalPrice, normalize } = core;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const KEEP_MS = 365 * DAY_MS;
  const MAX_ENTRIES = 5000;
  const RECENT_MS = 30 * DAY_MS;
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

  // Mục của suất trong bài nhiều món có khoá "<khoá bài>#<số suất>".
  const recordKeyOf = (entry) => String(entry.key).split('#')[0];

  function sharedFields(record, now) {
    return {
      endedAt: record.deadlineAt || record.updatedAt || now,
      groupName: record.groupName || '',
      url: record.url,
      boughtOut: Boolean(record.boughtOut),
      condition: record.condition || '',
      startPrice: record.startPrice ?? null,
      // Giá đọc sau khi phiên đã kết thúc (hoặc nhập tay); false = có thể còn lượt trả sau lần đọc cuối.
      final: hasFinalPrice(record) || Boolean(record.manual && record.manual.price),
    };
  }

  /**
   * Các mục lịch sử của một phiên đã xong: bài nhiều suất cho mỗi suất có người trả một mục, bài thường
   * một mục. Mảng rỗng nếu chưa đủ điều kiện (chưa xong, không có giá, không có tên món).
   */
  function entriesOf(record, now) {
    if (record.unavailable || !isFinished(record, now)) return [];
    const product = String(record.product || '').trim();
    const sold = Object.entries(record.lots || {}).filter(([, lot]) => lot.highestBid > 0);
    if (sold.length > 0) {
      return sold
        .map(([number, lot]) => ({
          key: `${record.key}#${number}`,
          lot: number,
          product: String(lot.title || product).trim(),
          price: lot.highestBid,
          bidCount: lot.bidCount || 0,
          ...sharedFields(record, now),
        }))
        .filter((entry) => entry.product);
    }
    const price = highestPrice(record);
    if (!price || !product) return [];
    return [{ key: record.key, product, price, bidCount: record.bidCount || 0, ...sharedFields(record, now) }];
  }

  /**
   * Bài còn đấu được (chưa xong, còn tên món) dưới dạng mục cùng dạng lịch sử để AI xếp loại:
   * { key, product, condition, endedAt = hạn dự kiến }. Không tính vào thống kê giá.
   */
  function liveEntries(records, now) {
    return (records || [])
      .filter((record) => !isFinished(record, now) && String(record.product || '').trim())
      .map((record) => ({
        key: record.key,
        product: String(record.product).trim(),
        condition: record.condition || '',
        endedAt: record.deadlineAt || record.updatedAt || now,
      }));
  }

  const withoutGroup = ({ model, group, category, pinned, ...rest }) => rest;

  // Giữ mức giá cao nhất từng thấy. Nhóm hàng đã gán giữ nguyên trừ khi tên món đổi (phải gom lại).
  function mergeEntry(old, entry, hasDeadline) {
    if (!old) return entry;
    if (entry.price < old.price) return old;
    const kept = old.product === entry.product ? old : withoutGroup(old);
    // Không có hạn thì "kết thúc lúc" chỉ là lần cập nhật cuối: giữ mốc đã ghi.
    return { ...kept, ...entry, endedAt: hasDeadline ? entry.endedAt : old.endedAt };
  }

  /** Thêm các phiên vừa xong vào lịch sử (bản mới, không sửa bản cũ); bỏ mục quá cũ / quá nhiều. */
  function mergeHistory(history, records, now) {
    const next = { ...(history || {}) };
    records.forEach((record) => {
      const entries = entriesOf(record, now);
      // Bài nhiều suất: bỏ mục chung cả bài đã ghi trước khi biết giá từng suất.
      if (entries.some((entry) => entry.lot)) delete next[record.key];
      entries.forEach((entry) => {
        next[entry.key] = mergeEntry(next[entry.key], entry, Boolean(record.deadlineAt));
      });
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
   * Trả về null nếu chưa có phiên nào; ngược lại { count, last, median, min, max, matches } (mới nhất trước).
   */
  function findSimilar(history, record) {
    const tokens = tokensOf(record.product || '');
    if (tokens.length === 0) return null;
    const matches = Object.values(history || {})
      .filter((entry) => recordKeyOf(entry) !== record.key && isSimilar(tokens, tokensOf(entry.product)))
      .sort((a, b) => b.endedAt - a.endedAt);
    if (matches.length === 0) return null;
    const prices = matches.map((entry) => entry.price);
    return {
      count: matches.length,
      last: matches[0],
      median: median(prices),
      min: Math.min(...prices),
      max: Math.max(...prices),
      matches,
    };
  }

  // Phân vị theo nội suy tuyến tính, values đã xếp tăng dần.
  function quantile(sorted, q) {
    const position = (sorted.length - 1) * q;
    const low = Math.floor(position);
    const next = sorted[Math.min(low + 1, sorted.length - 1)];
    return Math.round(sorted[low] + (next - sorted[low]) * (position - low));
  }

  function statsOfGroup(name, entries, now) {
    const sorted = [...entries].sort((a, b) => b.endedAt - a.endedAt);
    // Có giá đã chốt thì chỉ tính trên giá chốt; giá đọc trước hạn thường thấp hơn giá bán thật.
    const confirmed = sorted.filter((entry) => entry.final);
    const basis = confirmed.length > 0 ? confirmed : sorted;
    const prices = basis.map((entry) => entry.price).sort((a, b) => a - b);
    const recent = basis.filter((entry) => entry.endedAt >= now - RECENT_MS).map((entry) => entry.price);
    return {
      group: name,
      category: sorted[0].category || '',
      count: sorted.length,
      basisCount: basis.length,
      isConfirmed: confirmed.length > 0,
      median: median(prices),
      low: quantile(prices, 0.25),
      high: quantile(prices, 0.75),
      min: prices[0],
      max: prices[prices.length - 1],
      last: basis[0],
      recentMedian: recent.length > 0 ? median(recent) : null,
      entries: sorted,
    };
  }

  /**
   * Tên loại của một mục: tên chuẩn đã xếp; đã hỏi AI mà không tìm được tên chuẩn (`model: ''`) thì dùng
   * tên ghi trên bài. Rỗng khi chưa xếp loại.
   */
  function typeNameOf(entry) {
    if (entry.group) return entry.group;
    return entry.model === '' ? String(entry.product || '').replace(/\s+/g, ' ').trim() : '';
  }

  /** Thống kê giá theo loại hàng, loại nhiều phiên nhất trước. Tên chỉ khác hoa thường/dấu là một loại. */
  function groupStats(entries, now) {
    const groups = new Map();
    entries.forEach((entry) => {
      const name = typeNameOf(entry);
      if (!name) return;
      const known = groups.get(normalize(name)) || { name, members: [] };
      groups.set(normalize(name), { name: known.name, members: [...known.members, entry] });
    });
    return [...groups.values()]
      .map(({ name, members }) => statsOfGroup(name, members, now))
      .sort((a, b) => b.count - a.count || a.group.localeCompare(b.group, 'vi'));
  }

  const api = { tokensOf, isSimilar, recordKeyOf, entriesOf, liveEntries, mergeHistory, findSimilar, typeNameOf, groupStats, appendPricePoints, MAX_ENTRIES };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionHistory = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
