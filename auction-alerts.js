'use strict';

// Logic thuần (không đụng chrome.*) cho: nhắc trước giờ kết thúc, báo giá tăng ở bài đang
// theo dõi, báo bài mới khớp từ khoá, quyết định lúc nào tự quét nền, và phát hiện bộ đọc
// bài đấu giá bị hỏng (Facebook đổi giao diện). Việc đọc/ghi storage và gửi thông báo nằm ở
// auction-monitor.js.
(function (root) {
  const core = typeof module !== 'undefined' && module.exports ? require('./auction-records.js') : root.AuctionCore;
  const { highestPrice, isEnded, isFinished, normalize } = core;

  const MINUTE_MS = 60 * 1000;
  const HOUR_MS = 60 * MINUTE_MS;
  // Nhắc trước giờ kết thúc chừng này phút (từ xa tới gần).
  const REMINDER_LEADS_MIN = [30, 10, 2];
  // Chỉ báo từ khoá cho bài mới thấy trong chừng này; thêm từ khoá không làm bắn cả danh sách cũ.
  const KEYWORD_FRESH_MS = 6 * HOUR_MS;
  const MAX_KEYWORD_ALERTS = 5;
  // Bài theo dõi còn chừng này là quét dồn (khi bật tự quét nền).
  const WATCH_SWEEP_WINDOW_MS = 15 * MINUTE_MS;
  const WATCH_SWEEP_GAP_MS = 2 * MINUTE_MS;
  const FULL_SWEEP_GAP_MS = HOUR_MS;
  const KEYWORD_HAYSTACK_LIMIT = 1500;
  // Số lượt quét giữ để so sánh khi dò bộ đọc hỏng.
  const HEALTH_KEEP = 20;
  const HEALTH_MIN_HISTORY = 3;
  const HEALTH_MIN_MEDIAN = 4;
  const HEALTH_DROP_RATIO = 0.25;
  const HEALTH_MIN_ROOTS = 10;

  const REMIND_MODES = ['off', 'watched', 'all'];
  const SWEEP_MODES = ['off', 'watched', 'all'];

  function pickMode(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
  }

  function cleanKeywords(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : [])
      .map((item) => String(item || '').replace(/\s+/g, ' ').trim())
      .filter((item) => {
        const key = normalize(item);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  function readAlertSettings(stored) {
    const source = stored || {};
    return {
      reminders: pickMode(source.auctionReminders, REMIND_MODES, 'watched'),
      backgroundSweep: pickMode(source.auctionBackgroundSweep, SWEEP_MODES, 'off'),
      keywords: cleanKeywords(source.auctionKeywords),
    };
  }

  function tokensOf(text) {
    return normalize(text)
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter(Boolean);
  }

  /** Bài có chứa mọi từ của từ khoá (không phân biệt hoa thường, dấu)? */
  function matchesKeyword(record, keyword) {
    const needed = tokensOf(keyword);
    if (needed.length === 0) return false;
    const haystack = ` ${tokensOf(
      [record.product, record.title, String(record.text || '').slice(0, KEYWORD_HAYSTACK_LIMIT)].join(' ')
    ).join(' ')} `;
    return needed.every((token) => haystack.includes(` ${token}`));
  }

  function matchedKeywords(record, keywords) {
    return keywords.filter((keyword) => matchesKeyword(record, keyword));
  }

  function isLive(record, now) {
    return Boolean(record.deadlineAt) && record.deadlineAt > now && !isEnded(record, now) && !isFinished(record, now);
  }

  function formatLead(minutes) {
    return `${minutes} phút`;
  }

  function label(record) {
    return record.product || record.title || `Bài ${record.postId || record.key}`;
  }

  /**
   * Các lời nhắc đến hạn. Mỗi bài, mỗi mốc (30/10/2 phút) nhắc một lần; nếu tới trễ nhiều mốc
   * cùng lúc chỉ nhắc mốc gần nhất. Trả về { due, sent } (sent là bản mới, không sửa bản cũ).
   * watch: { khoá: {...} }; mode 'watched' chỉ nhắc bài theo dõi, 'all' nhắc mọi bài còn hạn.
   */
  function dueReminders({ records, watch, mode, sent, now }) {
    if (mode === 'off') return { due: [], sent: sent || {} };
    const nextSent = { ...(sent || {}) };
    const due = [];
    records.forEach((record) => {
      const isWatched = Boolean(watch && watch[record.key]);
      if (!isLive(record, now) || (mode === 'watched' && !isWatched)) return;
      const remaining = record.deadlineAt - now;
      const reached = REMINDER_LEADS_MIN.filter((lead) => remaining <= lead * MINUTE_MS);
      if (reached.length === 0) return;
      const already = nextSent[record.key] || [];
      const pending = reached.filter((lead) => !already.includes(lead));
      if (pending.length === 0) return;
      const lead = Math.min(...pending);
      nextSent[record.key] = [...new Set([...already, ...reached])];
      const approx = record.deadlineApproximate ? ' (giờ ước lượng)' : '';
      due.push({
        key: record.key,
        url: record.url,
        lead,
        title: `Còn ${formatLead(Math.max(1, Math.ceil(remaining / MINUTE_MS)))} nữa kết thúc${approx}`,
        message: label(record),
      });
    });
    return { due, sent: nextSent };
  }

  /**
   * Bài đang theo dõi có người trả giá cao hơn lần trước. Lần đầu thấy giá chỉ ghi nhớ.
   * Trả về { alerts, watch } với watch là bản mới (lastPrice cập nhật).
   */
  function priceAlerts({ records, watch, now }) {
    const alerts = [];
    const nextWatch = { ...(watch || {}) };
    records.forEach((record) => {
      const entry = nextWatch[record.key];
      if (!entry) return;
      const price = highestPrice(record) || 0;
      if (price > (entry.lastPrice || 0)) {
        if (entry.lastPrice > 0 && !isEnded(record, now)) {
          alerts.push({
            key: record.key,
            url: record.url,
            price,
            previous: entry.lastPrice,
            title: 'Có người trả giá cao hơn',
            message: label(record),
          });
        }
        nextWatch[record.key] = { ...entry, lastPrice: price };
      }
    });
    return { alerts, watch: nextWatch };
  }

  /** Bài mới (thấy trong vài giờ qua) khớp từ khoá theo dõi, chưa báo lần nào. */
  function keywordAlerts({ records, keywords, sent, now }) {
    const nextSent = { ...(sent || {}) };
    const alerts = [];
    if (keywords.length === 0) return { alerts, sent: nextSent };
    records.forEach((record) => {
      if (alerts.length >= MAX_KEYWORD_ALERTS || nextSent[record.key]) return;
      if (isEnded(record, now) || (record.firstSeenAt || 0) < now - KEYWORD_FRESH_MS) return;
      const hits = matchedKeywords(record, keywords);
      if (hits.length === 0) return;
      nextSent[record.key] = now;
      alerts.push({
        key: record.key,
        url: record.url,
        title: `Bài mới khớp "${hits[0]}"`,
        message: label(record),
      });
    });
    return { alerts, sent: nextSent };
  }

  /** Bỏ trạng thái đã báo của những bài không còn trong danh sách. */
  function pruneByKeys(map, records) {
    const alive = new Set(records.map((record) => record.key));
    return Object.fromEntries(Object.entries(map || {}).filter(([key]) => alive.has(key)));
  }

  /**
   * Có nên tự quét nền lúc này không? 'watched' = chỉ mở bài đang theo dõi sắp hết hạn,
   * 'full' = quét đủ như bấm Quét ngay, null = chưa cần.
   */
  function nextAutoSweep({ mode, records, watch, lastFinishedAt, isRunning, now }) {
    if (mode === 'off' || isRunning) return null;
    const idleMs = now - (lastFinishedAt || 0);
    const hasNearWatched = records.some(
      (record) =>
        Boolean(watch && watch[record.key]) &&
        isLive(record, now) &&
        record.deadlineAt - now <= WATCH_SWEEP_WINDOW_MS
    );
    if (hasNearWatched && idleMs >= WATCH_SWEEP_GAP_MS) return 'watched';
    if (mode === 'all' && idleMs >= FULL_SWEEP_GAP_MS) return 'full';
    return null;
  }

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  /** Ghi kết quả một lượt quét nhóm: tổng bài thấy trên trang và số bài nhận là bài đấu giá. */
  function recordSweepHealth(history, { roots, seen, at }) {
    return [...(history || []), { roots, seen, at }].slice(-HEALTH_KEEP);
  }

  /**
   * Bộ đọc có vẻ hỏng không? Hai dấu hiệu: lượt quét mới nhất thấy nhiều bài trên trang nhưng
   * không nhận được bài đấu giá nào, hoặc số bài nhận được tụt dưới 1/4 mức thường ngày.
   * Trả về null nếu bình thường, hoặc câu mô tả để báo người dùng.
   */
  function healthVerdict(history) {
    const list = history || [];
    if (list.length === 0) return null;
    const latest = list[list.length - 1];
    const before = list.slice(0, -1).map((item) => item.seen);
    const usual = before.length >= HEALTH_MIN_HISTORY ? median(before) : 0;
    if (latest.roots >= HEALTH_MIN_ROOTS && latest.seen === 0 && usual >= 1) {
      return `Lượt quét gần nhất thấy ${latest.roots} bài trên trang nhưng không nhận được bài đấu giá nào (thường ${usual}). Facebook có thể đã đổi giao diện.`;
    }
    if (usual >= HEALTH_MIN_MEDIAN && latest.seen < usual * HEALTH_DROP_RATIO) {
      return `Số bài đấu giá nhận được tụt còn ${latest.seen} (thường ${usual}). Facebook có thể đã đổi giao diện, hãy bấm Chẩn đoán trong popup.`;
    }
    return null;
  }

  const api = {
    REMINDER_LEADS_MIN,
    readAlertSettings,
    cleanKeywords,
    matchesKeyword,
    matchedKeywords,
    dueReminders,
    priceAlerts,
    keywordAlerts,
    pruneByKeys,
    nextAutoSweep,
    recordSweepHealth,
    healthVerdict,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionAlerts = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
