'use strict';

// Sao lưu / khôi phục dữ liệu đấu giá thành một file JSON. Khi nhập chỉ nhận đúng các khoá
// đã biết và đúng kiểu dữ liệu: file lạ hay bị sửa tay không làm hỏng dữ liệu đang có.
(function (root) {
  const APP_TAG = 'group-post-dedup';
  const VERSION = 1;
  const MAX_BACKUP_CHARS = 20 * 1024 * 1024;

  const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const isStringList = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
  // Link trong file nhập sẽ thành link bấm được trên trang: chỉ nhận link Facebook.
  const isFacebookUrl = (value) => value === undefined || /^https:\/\/(?:www|web)\.facebook\.com\//.test(String(value));
  const isRecordMap = (value) =>
    isObject(value) &&
    Object.values(value).every((item) => isObject(item) && typeof item.key === 'string' && isFacebookUrl(item.url));
  const isHistoryMap = (value) =>
    isObject(value) && Object.values(value).every((item) => isObject(item) && isFacebookUrl(item.url));
  const isNumberMap = (value) =>
    isObject(value) && Object.values(value).every((item) => Number.isFinite(item));
  const isObjectMap = (value) => isObject(value) && Object.values(value).every(isObject);
  const isArrayMap = (value) => isObject(value) && Object.values(value).every(Array.isArray);
  const isDealList = (value) =>
    Array.isArray(value) && value.every((item) => isObject(item) && typeof item.keyword === 'string' && Number.isFinite(item.maxPrice));
  const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value));
  // Bài sale, mẫu và bài bỏ qua có thể chưa có link; có link thì phải là Facebook.
  const isLinkedMap = (value) => isObject(value) && Object.values(value).every((item) => isObject(item) && (!item.url || isFacebookUrl(item.url)));
  // Thông báo có thể trỏ tới Facebook hoặc Yahoo Auction.
  const isNotificationUrl = (value) => !value || /^https:\/\/(?:[a-z0-9-]+\.)*(?:facebook\.com|yahoo\.co\.jp)\//.test(String(value));
  const isNotificationList = (value) => Array.isArray(value) && value.every((item) => isObject(item) && Number.isFinite(item.at) && isNotificationUrl(item.url));
  const isBoolean = (value) => typeof value === 'boolean';
  const isEntryList = (value) => Array.isArray(value) && value.every(isObject);
  const isBlockedList = (value) => isEntryList(value) && value.every((item) => !item.profileUrl || isFacebookUrl(item.profileUrl));
  // Món từ Yahoo Auction và các chợ khác: link phải là https.
  const isShopMap = (value) => isObject(value) && Object.values(value).every((item) => isObject(item) && (!item.url || /^https:\/\//.test(String(item.url))));
  const isMarket = (value) =>
    isObject(value) && (value.samples === undefined || isShopMap(value.samples)) && (value.fetchedAt === undefined || isNumberMap(value.fetchedAt));
  // Khoá API không được phép lọt vào file qua cài đặt AI.
  const isAiSettings = (value) => isObject(value) && Object.keys(value).every((field) => !/key|token/i.test(field));
  // Chỉ nhận đúng các trường này: token không được phép lọt vào file qua cấu hình đồng bộ.
  const GH_SYNC_FIELDS = ['enabled', 'repo', 'branch', 'path'];
  const isGhSyncConfig = (value) => isObject(value) && Object.keys(value).every((field) => GH_SYNC_FIELDS.includes(field));

  // Khoá trong chrome.storage.local và cách kiểm tra từng khoá.
  const LOCAL_VALIDATORS = {
    auctions: isRecordMap,
    auctionFinished: isNumberMap,
    auctionWatch: isObjectMap,
    auctionHistory: isHistoryMap,
    auctionHiddenAuthors: isStringList,
    auctionAiRules: (value) => typeof value === 'string' && value.length <= 8000,
    auctionMyBids: isObjectMap,
    auctionPriceLog: isArrayMap,
    saleListings: isLinkedMap,
    saleAnalyses: isObjectMap,
    auctionSamples: isLinkedMap,
    auctionSkipped: isLinkedMap,
    auctionAiCache: isObject,
    auctionAiUsage: isObject,
    auctionAiStatus: isObject,
    auctionAlertState: isObject,
    auctionNotifications: isNotificationList,
    auctionHealth: Array.isArray,
    auctionAutoSweepLog: Array.isArray,
    auctionsHideEnded: isBoolean,
    auctionsSort: (value) => typeof value === 'string',
    auctionsAutoSweep: isBoolean,
    // Lọc bài trùng và chặn comment (extension Chrome).
    seenPosts: isEntryList,
    dedupDaily: isObject,
    blockedLog: isBlockedList,
    yahooAuctions: isShopMap,
    yahooMarket: isMarket,
  };
  // Khoá trong chrome.storage.sync.
  const SYNC_VALIDATORS = {
    auctionGroups: isStringList,
    auctionGroupsOffered: isStringList,
    auctionKeywords: isStringList,
    auctionDeals: isDealList,
    auctionMaxAgeDays: (value) => Number.isFinite(value) && value > 0,
    auctionSkipLocked: (value) => typeof value === 'boolean',
    auctionMaxPosts: (value) => Number.isInteger(value) && value > 0,
    auctionReminders: (value) => ['off', 'watched', 'all'].includes(value),
    auctionBackgroundSweep: (value) => ['off', 'watched', 'all'].includes(value),
    auctionPace: (value) => ['fast', 'normal', 'careful'].includes(value),
    auctionQuietHours: (value) => isObject(value) && typeof value.enabled === 'boolean' && isTime(value.from) && isTime(value.to),
    auctionGhSync: isGhSyncConfig,
    enabled: isBoolean,
    mode: (value) => ['collapse', 'hide'].includes(value),
    threshold: Number.isFinite,
    sameAuthorOnly: isBoolean,
    rememberSeen: isBoolean,
    showBlockButton: isBoolean,
    blockWithoutConfirm: isBoolean,
    logBlocked: isBoolean,
    authorAllowlist: isStringList,
    auctionAi: isAiSettings,
    yahooFees: isObject,
  };

  const LOCAL_KEYS = Object.keys(LOCAL_VALIDATORS);
  const SYNC_KEYS = Object.keys(SYNC_VALIDATORS);

  function pick(source, validators) {
    return Object.fromEntries(
      Object.keys(validators)
        .filter((key) => source && source[key] !== undefined)
        .map((key) => [key, source[key]])
    );
  }

  function buildBackup(local, sync, now = Date.now()) {
    return {
      app: APP_TAG,
      version: VERSION,
      exportedAt: now,
      local: pick(local, LOCAL_VALIDATORS),
      sync: pick(sync, SYNC_VALIDATORS),
    };
  }

  function validated(source, validators, label, problems) {
    const result = {};
    if (source === undefined) return result;
    if (!isObject(source)) {
      problems.push(`Mục ${label} không đúng dạng`);
      return result;
    }
    Object.entries(validators).forEach(([key, isValid]) => {
      if (source[key] === undefined) return;
      if (isValid(source[key])) result[key] = source[key];
      else problems.push(`Bỏ qua "${key}" vì dữ liệu không hợp lệ`);
    });
    return result;
  }

  /** Đọc nội dung file sao lưu -> { ok, local, sync, problems } hoặc { ok: false, error }. */
  function parseBackup(text) {
    if (typeof text !== 'string' || text.length === 0) return { ok: false, error: 'File trống' };
    if (text.length > MAX_BACKUP_CHARS) return { ok: false, error: 'File quá lớn để nhập' };
    let data;
    try {
      data = JSON.parse(text);
    } catch (_error) {
      return { ok: false, error: 'File không phải JSON hợp lệ' };
    }
    if (!isObject(data) || data.app !== APP_TAG) return { ok: false, error: 'Không phải file sao lưu của extension này' };
    if (data.version !== VERSION) return { ok: false, error: `Phiên bản sao lưu ${data.version} chưa được hỗ trợ` };

    const problems = [];
    const local = validated(data.local, LOCAL_VALIDATORS, 'local', problems);
    const sync = validated(data.sync, SYNC_VALIDATORS, 'sync', problems);
    if (Object.keys(local).length + Object.keys(sync).length === 0) {
      return { ok: false, error: 'File không có dữ liệu nào dùng được' };
    }
    return { ok: true, local, sync, problems };
  }

  const api = { buildBackup, parseBackup, LOCAL_KEYS, SYNC_KEYS, MAX_BACKUP_CHARS };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionBackup = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
