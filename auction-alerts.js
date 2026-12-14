'use strict';

// Logic thuần (không đụng chrome.*) cho: nhắc trước giờ kết thúc, báo giá tăng ở bài đang
// theo dõi, báo bài mới khớp từ khoá, quyết định lúc nào tự quét nền, và phát hiện bộ đọc
// bài đấu giá bị hỏng (Facebook đổi giao diện). Việc đọc/ghi storage và gửi thông báo nằm ở
// auction-monitor.js.
(function (root) {
  const core = typeof module !== 'undefined' && module.exports ? require('./auction-records.js') : root.AuctionCore;
  const { highestPrice, isEnded, isFinished, normalize, parseAmount } = core;

  const MINUTE_MS = 60 * 1000;
  const HOUR_MS = 60 * MINUTE_MS;
  // Nhắc trước giờ kết thúc chừng này phút (từ xa tới gần).
  const REMINDER_LEADS_MIN = [30, 10, 2];
  // Chỉ báo từ khoá cho bài mới thấy trong chừng này; thêm từ khoá không làm bắn cả danh sách cũ.
  const KEYWORD_FRESH_MS = 6 * HOUR_MS;
  const MAX_KEYWORD_ALERTS = 5;
  const MAX_DEAL_ALERTS = 5;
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

  // "gemini-flash-lite-latest" luôn trỏ tới bản Flash-Lite mới nhất nên không hỏng khi Google ngừng bản cũ.
  const DEFAULT_AI_MODEL = 'gemini-flash-lite-latest';
  const MODEL_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
  // Mỗi nhà cung cấp có khoá và tên model riêng, để chuyển qua lại không mất cấu hình.
  const AI_PROVIDERS = Object.freeze({
    gemini: Object.freeze({ name: 'Gemini', keyName: 'auctionAiKey', modelField: 'model', defaultModel: DEFAULT_AI_MODEL, modelPattern: MODEL_PATTERN }),
    // API kiểu OpenAI; tên model có dạng "nhà/model".
    vilao: Object.freeze({ name: 'vilao.ai', keyName: 'auctionVilaoKey', modelField: 'vilaoModel', defaultModel: 'bfly/minimax-m3.1-flash', modelPattern: /^[A-Za-z0-9._:/-]{1,64}$/ }),
  });

  const REMIND_MODES = ['off', 'watched', 'all'];
  const SWEEP_MODES = ['off', 'watched', 'all'];
  // Tốc độ quét: khoảng nghỉ ngẫu nhiên (ms) giữa hai bước quét và số lượt tự quét tối đa mỗi giờ.
  // Quét dồn dập một tài khoản Facebook dễ bị coi là bất thường, nên mặc định của app là 'normal'.
  const PACES = ['fast', 'normal', 'careful'];
  const PACE_DELAY_MS = { fast: [0, 0], normal: [2000, 6000], careful: [6000, 15000] };
  const AUTO_SWEEPS_PER_HOUR = { fast: 30, normal: 20, careful: 8 };
  const DEFAULT_QUIET = Object.freeze({ enabled: false, from: '23:00', to: '07:00' });
  const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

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

  function readQuietHours(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {
      enabled: Boolean(source.enabled),
      from: TIME_PATTERN.test(source.from) ? source.from : DEFAULT_QUIET.from,
      to: TIME_PATTERN.test(source.to) ? source.to : DEFAULT_QUIET.to,
    };
  }

  function minutesOfDay(time) {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
  }

  /** Giờ yên lặng (vd. 23:00 tới 07:00, qua nửa đêm được): lúc này không tự quét nền. */
  function isQuietNow(quiet, now) {
    if (!quiet || !quiet.enabled) return false;
    const from = minutesOfDay(readQuietHours(quiet).from);
    const to = minutesOfDay(readQuietHours(quiet).to);
    if (from === to) return false;
    const date = new Date(now);
    const current = date.getHours() * 60 + date.getMinutes();
    return from < to ? current >= from && current < to : current >= from || current < to;
  }

  /** Khoảng nghỉ ngẫu nhiên (ms) trước khi sang bước quét kế tiếp. */
  function stepDelayMs(pace, random = Math.random) {
    const [min, max] = PACE_DELAY_MS[pace] || [0, 0];
    return Math.round(min + random() * (max - min));
  }

  // Model dự phòng lưu dạng "gemini" hoặc "vilao:<model>"; chỉ dùng được khi có khoá và khác model chính.
  function readAiFallback(source, stored, primary) {
    const [provider, ...rest] = String(stored.fallback || '').split(':');
    if (!Object.keys(AI_PROVIDERS).includes(provider)) return null;
    const { keyName, modelField, defaultModel, modelPattern } = AI_PROVIDERS[provider];
    const chosen = rest.join(':') || String(stored[modelField] || '').trim();
    const model = modelPattern.test(chosen) ? chosen : defaultModel;
    const apiKey = typeof source[keyName] === 'string' ? source[keyName].trim() : '';
    const isSame = provider === primary.provider && model === primary.model;
    return apiKey && !isSame ? { provider, apiKey, model } : null;
  }

  /** AI nhận bài khớp tên khác: tắt mặc định, khoá API chỉ nằm trong máy (không vào file sao lưu). */
  function readAiSettings(source) {
    const stored = source.auctionAi && typeof source.auctionAi === 'object' ? source.auctionAi : {};
    const provider = Object.keys(AI_PROVIDERS).includes(stored.provider) ? stored.provider : 'gemini';
    const { keyName, modelField, defaultModel, modelPattern } = AI_PROVIDERS[provider];
    const model = typeof stored[modelField] === 'string' ? stored[modelField].trim() : '';
    const settings = {
      enabled: stored.enabled === true,
      provider,
      apiKey: typeof source[keyName] === 'string' ? source[keyName].trim() : '',
      model: modelPattern.test(model) ? model : defaultModel,
      // Phân tích bài đăng bán (kèo giá hời): đi cùng công tắc AI, tắt riêng được.
      sales: stored.sales !== false,
    };
    const fallback = readAiFallback(source, stored, settings);
    return fallback ? { ...settings, fallback } : settings;
  }

  function readAlertSettings(stored) {
    const source = stored || {};
    return {
      reminders: pickMode(source.auctionReminders, REMIND_MODES, 'watched'),
      backgroundSweep: pickMode(source.auctionBackgroundSweep, SWEEP_MODES, 'off'),
      keywords: cleanKeywords(source.auctionKeywords),
      deals: cleanDeals(source.auctionDeals),
      pace: pickMode(source.auctionPace, PACES, 'fast'),
      quietHours: readQuietHours(source.auctionQuietHours),
      ai: readAiSettings(source),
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

  /**
   * Danh sách săn kèo rẻ: { keyword, maxPrice, aliases }. maxPrice là giá trần (đồng) bạn chịu trả;
   * aliases là các cách viết khác của cùng món (viết tắt, viết lái). Bỏ mục không có từ khoá hoặc giá trần hợp lệ.
   */
  function cleanDeals(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).flatMap((entry) => {
      const [keyword] = cleanKeywords([entry && entry.keyword]);
      const key = normalize(keyword);
      const maxPrice = entry && entry.maxPrice;
      if (!keyword || seen.has(key) || !Number.isFinite(maxPrice) || maxPrice <= 0) return [];
      seen.add(key);
      const aliases = cleanKeywords(entry.aliases).filter((alias) => normalize(alias) !== key);
      return [{ keyword, maxPrice: Math.round(maxPrice), aliases }];
    });
  }

  /** Từ ô nhập: giá viết kiểu Việt Nam ("8tr", "800k"), tên khác cách nhau bằng dấu phẩy. null nếu không hợp lệ. */
  function buildDeal({ keyword, price, aliases }) {
    const list = String(aliases || '').split(',');
    return cleanDeals([{ keyword, maxPrice: parseAmount(price), aliases: list }])[0] || null;
  }

  /** Khớp bằng từ khoá / tên khác, hoặc Gemini đã xác nhận (aiMatches: { [khoá bài]: { [tên món chuẩn hoá]: bool } }). */
  function matchesDeal(record, deal, aiMatches) {
    const byAi = aiMatches && aiMatches[record.key] && aiMatches[record.key][normalize(deal.keyword)] === true;
    return byAi || [deal.keyword, ...(deal.aliases || [])].some((name) => matchesKeyword(record, name));
  }

  /**
   * Bài có khớp một mục săn kèo và giá (hiện tại hoặc mua đứt) không vượt giá trần?
   * Trả về { deal, price, kind: 'current' | 'buyNow', ratio } của mục có mức rẻ nhất, hoặc null.
   */
  function findDeal(record, deals, aiMatches) {
    const current = highestPrice(record) || record.startPrice;
    const found = (deals || []).flatMap((deal) => {
      if (!matchesDeal(record, deal, aiMatches)) return [];
      const offers = [
        { price: current, kind: 'current' },
        { price: record.buyNowPrice, kind: 'buyNow' },
      ].filter((offer) => offer.price > 0 && offer.price <= deal.maxPrice);
      return offers.map((offer) => ({ deal, ...offer, ratio: offer.price / deal.maxPrice }));
    });
    return found.length ? found.reduce((best, item) => (item.ratio < best.ratio ? item : best)) : null;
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

  const moneyFormat = new Intl.NumberFormat('vi-VN');

  /**
   * Bài mình đang đấu (myBids[key] = { amount, limit? }): báo khi giá cao nhất vượt mức mình đã trả,
   * mỗi mức giá mới một lần; vượt cả giới hạn tối đa của mình thì báo riêng. Trả về { alerts, myBids }
   * với myBids là bản mới (lastAlertPrice cập nhật).
   */
  function outbidAlerts({ records, myBids, now }) {
    const alerts = [];
    const next = { ...(myBids || {}) };
    records.forEach((record) => {
      const entry = next[record.key];
      if (!entry || isEnded(record, now)) return;
      const price = highestPrice(record) || 0;
      if (price <= entry.amount || price <= (entry.lastAlertPrice || 0)) return;
      const beyondLimit = entry.limit > 0 && price > entry.limit;
      alerts.push({
        key: record.key,
        url: record.url,
        price,
        title: beyondLimit ? 'Giá đã vượt giới hạn của bạn' : 'Bạn bị vượt giá',
        message: `${label(record)} · hiện ${moneyFormat.format(price)} ₫ (bạn trả ${moneyFormat.format(entry.amount)} ₫)`,
      });
      next[record.key] = { ...entry, lastAlertPrice: price };
    });
    return { alerts, myBids: next };
  }

  /**
   * Bài còn đấu được, khớp mục săn kèo và có giá không quá giá trần. Mỗi bài báo một lần; mỗi lượt
   * tối đa MAX_DEAL_ALERTS bài, bài rẻ so với giá trần nhất báo trước, phần còn lại để lượt sau.
   */
  function dealAlerts({ records, deals, sent, now, aiMatches }) {
    const nextSent = { ...(sent || {}) };
    if (!deals || deals.length === 0) return { alerts: [], sent: nextSent };
    const hits = records
      .filter((record) => !nextSent[record.key] && !isEnded(record, now) && !isFinished(record, now))
      .flatMap((record) => {
        const hit = findDeal(record, deals, aiMatches);
        return hit ? [{ record, hit }] : [];
      })
      .sort((a, b) => a.hit.ratio - b.hit.ratio)
      .slice(0, MAX_DEAL_ALERTS);
    const alerts = hits.map(({ record, hit }) => {
      nextSent[record.key] = now;
      const kind = hit.kind === 'buyNow' ? 'mua đứt' : 'hiện';
      return {
        key: record.key,
        url: record.url,
        price: hit.price,
        title: `Kèo rẻ: ${hit.deal.keyword}`,
        message: `${label(record)} · ${kind} ${moneyFormat.format(hit.price)} ₫ (trần ${moneyFormat.format(hit.deal.maxPrice)} ₫)`,
      };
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
  function nextAutoSweep({ mode, records, watch, lastFinishedAt, isRunning, now, pace = 'fast', quiet, recentAutoSweeps = [] }) {
    if (mode === 'off' || isRunning || isQuietNow(quiet, now)) return null;
    const lastHour = recentAutoSweeps.filter((at) => at > now - HOUR_MS).length;
    if (lastHour >= (AUTO_SWEEPS_PER_HOUR[pace] || AUTO_SWEEPS_PER_HOUR.fast)) return null;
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

  // Nhật ký các thông báo đã gửi, để xem lại trong app khi lỡ bỏ qua thông báo của hệ điều hành.
  // Mới nhất trước; chỉ giữ chừng này mục và chừng này ngày để storage không phình.
  const NOTIFICATION_LOG_MAX = 200;
  const NOTIFICATION_LOG_KEEP_MS = 30 * 24 * HOUR_MS;

  function toLogEntry(item, at, index) {
    return {
      id: `${at}:${index}`,
      at,
      kind: item.kind || 'other',
      title: String(item.title || ''),
      message: String(item.message || ''),
      ...(item.url ? { url: String(item.url) } : {}),
      ...(item.key ? { key: String(item.key) } : {}),
    };
  }

  /** Ghi thêm các thông báo vừa gửi (items: { kind, title, message, url?, key? }). Trả về bản mới. */
  function appendNotificationLog(log, items, now) {
    const kept = (Array.isArray(log) ? log : []).filter((entry) => entry && entry.at >= now - NOTIFICATION_LOG_KEEP_MS);
    return [...items.map((item, index) => toLogEntry(item, now, index)), ...kept].slice(0, NOTIFICATION_LOG_MAX);
  }

  function unreadNotifications(log, seenAt) {
    return (log || []).filter((entry) => entry.at > (seenAt || 0)).length;
  }

  // Tìm trong nhật ký: cần đủ mọi chữ, không phân biệt hoa thường / dấu (như ô tìm kiếm danh sách).
  function searchNotifications(log, query) {
    const needed = tokensOf(query || '');
    if (needed.length === 0) return log;
    return log.filter((entry) => {
      const haystack = ` ${tokensOf(`${entry.title} ${entry.message}`).join(' ')} `;
      return needed.every((token) => haystack.includes(` ${token}`));
    });
  }

  const api = {
    REMINDER_LEADS_MIN,
    appendNotificationLog,
    unreadNotifications,
    searchNotifications,
    DEFAULT_AI_MODEL,
    AI_PROVIDERS,
    readAlertSettings,
    normalizeName: normalize,
    cleanKeywords,
    matchesKeyword,
    matchedKeywords,
    cleanDeals,
    buildDeal,
    matchesDeal,
    findDeal,
    dealAlerts,
    dueReminders,
    priceAlerts,
    outbidAlerts,
    isQuietNow,
    readQuietHours,
    stepDelayMs,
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
