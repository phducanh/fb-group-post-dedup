'use strict';

// Kho dữ liệu của giao diện: nạp từ chrome.storage (qua IPC), suy ra danh sách bài đã gộp trùng /
// phủ nhập tay, báo cho giao diện khi có thay đổi, và gói các thao tác ghi. Cùng khoá lưu trữ với
// extension nên file sao lưu dùng chung được.
(function (root) {
  const { dedupeRecords, applyManual, reparseFromSample, readSettings, repairGroupNames } = root.AuctionCore;
  const { readAlertSettings, healthVerdict } = root.AuctionAlerts;
  const { buildBackup, parseBackup, LOCAL_KEYS, SYNC_KEYS } = root.AuctionBackup;
  const actions = root.AppActions;

  const LOCAL = ['auctions', 'auctionSamples', 'auctionFinished', 'auctionWatch', 'auctionMyBids', 'auctionPriceLog', 'auctionHistory', 'auctionLiveGroups', 'auctionHiddenAuthors', 'auctionHealth', 'auctionSweepStatus', 'auctionAiCache', 'auctionAiUsage', 'auctionAiStatus', 'auctionGhSyncStatus', 'auctionGhToken', 'auctionAiKey', 'auctionVilaoKey', 'auctionNotifications', 'desktopSession', 'auctionAnonGroups', 'auctionAccountLock', 'yahooAuctions', 'yahooScanStatus', 'yahooMarket', 'robotWatch', 'saleListings', 'saleAnalyses'];
  const SYNC = ['auctionGroups', 'auctionMaxAgeDays', 'auctionSkipLocked', 'auctionMaxPosts', 'auctionReminders', 'auctionBackgroundSweep', 'auctionKeywords', 'auctionDeals', 'auctionPace', 'auctionQuietHours', 'auctionAi', 'auctionAiKey', 'auctionGhSync', 'auctionGhToken', 'yahooFees'];
  const { DEFAULT_GROUPS } = root.AuctionCore;
  const NOTIFY_DELAY_MS = 40;

  const state = {
    ready: false,
    records: [],
    recordsByKey: {},
    // Mẫu nội dung của bài chưa đọc được hết (auctionSamples), mới nhất trước.
    samples: [],
    watch: {},
    myBids: {},
    priceLog: {},
    session: null,
    history: {},
    liveGroups: {},
    // Bài đăng bán thấy khi quét và đánh giá của AI cho từng bài (trang "Kèo giá hời").
    sales: [],
    saleAnalyses: {},
    notifications: [],
    hiddenAuthors: [],
    health: [],
    sweep: {},
    aiMatches: {},
    aiUsage: {},
    aiStatus: null,
    // Bộ quy tắc phân loại người dùng đã sửa ('' = dùng bản mặc định).
    aiRules: '',
    ghSync: { enabled: false, repo: '', hasToken: false },
    ghSyncStatus: {},
    groups: DEFAULT_GROUPS,
    // Nhóm công khai hay phải đăng nhập (chỉ app desktop kiểm tra được).
    groupAccess: {},
    // Quét bị khoá vì Facebook cảnh báo: { until, warning }.
    accountLock: null,
    // Chế độ Yahoo Auction (chỉ app desktop): món đã quét, tiến độ quét, cài đặt phí về VN.
    yahoo: { items: [], watch: {}, status: {}, fees: null },
    scanSettings: readSettings({}),
    alertSettings: readAlertSettings({}),
    app: { loggedIn: false, accent: '', openAtLogin: false, showSweepWindow: false, dataFile: '', lastBackupAt: null, backupDir: '' },
  };
  const listeners = [];
  let raw = { local: {}, sync: {} };
  let timer = null;

  function derive() {
    const samples = raw.local.auctionSamples || {};
    const byKey = dedupeRecords(raw.local.auctions || {});
    Object.keys(byKey).forEach((key) => {
      byKey[key] = applyManual(reparseFromSample(byKey[key], samples[key]));
    });
    // Sửa tên nhóm đã lưu sai (vd. "Trang chủ") bằng tên đúng của cùng nhóm ở các bài khác.
    state.records = repairGroupNames(Object.values(byKey));
    state.recordsByKey = Object.fromEntries(state.records.map((record) => [record.key, record]));
    state.samples = root.AppExports ? root.AppExports.sortSamples(samples) : [];
    state.watch = raw.local.auctionWatch || {};
    state.myBids = raw.local.auctionMyBids || {};
    state.priceLog = raw.local.auctionPriceLog || {};
    state.session = raw.local.desktopSession || null;
    state.history = raw.local.auctionHistory || {};
    state.liveGroups = raw.local.auctionLiveGroups || {};
    state.sales = Object.values(raw.local.saleListings || {});
    state.saleAnalyses = raw.local.saleAnalyses || {};
    state.notifications = Array.isArray(raw.local.auctionNotifications) ? raw.local.auctionNotifications : [];
    state.hiddenAuthors = raw.local.auctionHiddenAuthors || [];
    state.health = raw.local.auctionHealth || [];
    state.sweep = raw.local.auctionSweepStatus || {};
    state.aiMatches = raw.local.auctionAiCache || {};
    state.aiUsage = raw.local.auctionAiUsage || {};
    state.aiStatus = raw.local.auctionAiStatus || null;
    state.aiRules = raw.local.auctionAiRules || '';
    const gh = raw.sync.auctionGhSync || {};
    state.ghSync = { enabled: gh.enabled === true, repo: String(gh.repo || ''), hasToken: String(raw.local.auctionGhToken || raw.sync.auctionGhToken || '').trim() !== '' };
    state.ghSyncStatus = raw.local.auctionGhSyncStatus || {};
    state.groupAccess = raw.local.auctionAnonGroups || {};
    state.accountLock = raw.local.auctionAccountLock || null;
    const groups = raw.sync.auctionGroups;
    state.groups = Array.isArray(groups) && groups.length > 0 ? groups.map(String) : DEFAULT_GROUPS;
    state.scanSettings = readSettings(raw.sync);
    // Khoá AI ở vùng local (khoá Gemini bản cũ ở vùng sync, background tự chuyển sang local).
    state.alertSettings = readAlertSettings({ ...raw.sync, auctionAiKey: raw.local.auctionAiKey || raw.sync.auctionAiKey, auctionVilaoKey: raw.local.auctionVilaoKey });
    state.aiFallback = String((raw.sync.auctionAi || {}).fallback || '');
    state.aiKeys = { gemini: Boolean(raw.local.auctionAiKey || raw.sync.auctionAiKey), vilao: Boolean(raw.local.auctionVilaoKey) };
    // Món đang theo dõi vẫn hiện dù đã rời danh sách quét.
    const watch = raw.local.robotWatch || {};
    const snapshots = Object.fromEntries(Object.entries(watch).map(([id, entry]) => [id, entry.item]));
    state.yahoo = {
      watch,
      items: Object.values({ ...snapshots, ...(raw.local.yahooAuctions || {}) }).map((item) => (watch[item.id] ? { ...item, watched: true } : item)),
      status: raw.local.yahooScanStatus || {},
      market: raw.local.yahooMarket || {},
      fees: root.YahooFees ? root.YahooFees.readFees(raw.sync.yahooFees) : null,
    };
  }

  function notify() {
    timer = null;
    derive();
    listeners.forEach((listener) => listener(state));
  }

  // Gom nhiều thay đổi liên tiếp (lượt quét ghi liên tục) thành một lần vẽ lại.
  function scheduleNotify() {
    if (timer === null) timer = setTimeout(notify, NOTIFY_DELAY_MS);
  }

  async function refreshApp() {
    state.app = await root.desktopApp.getState();
  }

  async function load() {
    const [local, sync] = await Promise.all([chrome.storage.local.get(LOCAL), chrome.storage.sync.get(SYNC)]);
    raw = { local, sync };
    await refreshApp();
    state.ready = true;
    notify();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (!['local', 'sync'].includes(area)) return;
    Object.entries(changes).forEach(([key, change]) => {
      if (change.newValue === undefined) delete raw[area][key];
      else raw[area][key] = change.newValue;
    });
    scheduleNotify();
  });
  root.desktopApp.onStateChanged(async () => {
    await refreshApp();
    scheduleNotify();
  });

  const setLocal = (values) => chrome.storage.local.set(values);
  const setSync = (values) => chrome.storage.sync.set(values);

  async function saveManual(key, manual, postId) {
    const result = actions.applyManualEdit(
      { auctions: raw.local.auctions, samples: raw.local.auctionSamples, finished: raw.local.auctionFinished },
      key,
      manual,
      postId,
      Date.now()
    );
    if (!result) return;
    await setLocal({ auctions: result.auctions, auctionSamples: result.samples, auctionFinished: result.finished });
  }

  const send = (message) => chrome.runtime.sendMessage(message);

  async function exportBackupJson() {
    const [local, sync] = await Promise.all([chrome.storage.local.get(LOCAL_KEYS), chrome.storage.sync.get(SYNC_KEYS)]);
    return JSON.stringify(buildBackup(local, sync, Date.now()));
  }

  async function importBackupText(text) {
    const result = parseBackup(text);
    if (!result.ok) return result;
    // Lưu bản an toàn trước để lỡ khôi phục nhầm vẫn quay lại được.
    await root.desktopApp.backupBeforeRestore();
    await Promise.all([setLocal(result.local), setSync(result.sync)]);
    return result;
  }

  root.AppStore = {
    state,
    load,
    subscribe: (listener) => listeners.push(listener),
    verdict: () => healthVerdict(state.health),
    toggleWatch: (record) => setLocal({ auctionWatch: actions.toggleWatch(state.watch, record, Date.now()) }),
    // Đang đấu bài nào thì cũng theo dõi bài đó (nhắc giờ, báo giá).
    setMyBid: (record, bid) =>
      setLocal({
        auctionMyBids: actions.setMyBid(state.myBids, record, bid, Date.now()),
        ...(state.watch[record.key] ? {} : { auctionWatch: actions.toggleWatch(state.watch, record, Date.now()) }),
      }),
    clearMyBid: (key) => setLocal({ auctionMyBids: actions.clearMyBid(state.myBids, key) }),
    saveManual,
    hideAuthor: (name) => setLocal({ auctionHiddenAuthors: actions.hideAuthor(state.hiddenAuthors, name) }),
    showAuthor: (name) => setLocal({ auctionHiddenAuthors: actions.showAuthor(state.hiddenAuthors, name) }),
    saveGroups: (groups) => setSync({ auctionGroups: groups.length > 0 ? groups : DEFAULT_GROUPS }),
    addGroup: (text) => setSync({ auctionGroups: actions.addGroup(state.groups, text) }),
    saveSetting: (key, value) => setSync({ [key]: value }),
    saveKeywords: (keywords) => setSync({ auctionKeywords: root.AuctionAlerts.cleanKeywords(keywords) }),
    // Đổi nhà cung cấp, model hay khoá thì bỏ thời gian tạm nghỉ do lỗi trước đó.
    saveAi: async (patch) => {
      if (patch.provider || patch.model || patch.vilaoModel || patch.fallback) await setLocal({ auctionAiUsage: { ...state.aiUsage, blockedUntil: 0 } });
      await setSync({ auctionAi: { ...(raw.sync.auctionAi || {}), ...patch } });
    },
    // Khoá AI chỉ ở vùng local của máy này (vùng sync của extension Chrome được đẩy lên tài khoản Google).
    saveAiKey: async (key) => {
      const { keyName } = root.AuctionAlerts.AI_PROVIDERS[state.alertSettings.ai.provider];
      await setLocal({ [keyName]: String(key || '').trim(), auctionAiUsage: { ...state.aiUsage, blockedUntil: 0 } });
      await chrome.storage.sync.remove([keyName]);
    },
    // Đồng bộ GitHub: token chỉ ở vùng local của máy này (vùng sync của extension Chrome được đẩy lên tài khoản
    // Google), không vào file sao lưu. Xoá luôn token cũ ở vùng sync.
    saveGhSync: (patch) => setSync({ auctionGhSync: { ...(raw.sync.auctionGhSync || {}), ...patch } }),
    saveGhToken: async (token) => {
      await setLocal({ auctionGhToken: String(token || '').trim() });
      await chrome.storage.sync.remove(['auctionGhToken']);
    },
    syncNow: () => send({ type: 'ghSyncNow' }),
    pullNow: () => send({ type: 'ghPullNow' }),
    listAiModels: () => send({ type: 'listAiModels' }),
    saveDeals: (deals) => setSync({ auctionDeals: root.AuctionAlerts.cleanDeals(deals) }),
    startSweep: (options) => send({ type: 'startAuctionSweep', ...options }),
    stopSweep: () => send({ type: 'stopAuctionSweep' }),
    resumeSweep: () => send({ type: 'resumeAuctionSweep' }),
    unlockAccount: () => send({ type: 'unlockAuctionAccount' }),
    // Quy tắc trống hoặc giống bản mặc định thì không lưu, để bản mặc định mới hơn vẫn được dùng.
    saveAiRules: (text) => {
      const { DEFAULT_RULES, MAX_RULES_LENGTH } = root.AuctionAiRules;
      const rules = String(text || '').trim().slice(0, MAX_RULES_LENGTH);
      if (!rules || rules === DEFAULT_RULES) return chrome.storage.local.remove(['auctionAiRules']);
      return setLocal({ auctionAiRules: rules });
    },
    // Mở lại các bài đã kết thúc để lấy giá chốt: { ok, skipped?, reason? }.
    startFinalScan: () => send({ type: 'startFinalScan' }),
    // Xếp lịch sử giá theo loại hàng bằng AI: { ok, grouped, remaining, reason?, error? }.
    groupHistory: (options) => send({ type: 'groupAuctionHistory', ...options }),
    // Phân loại lại một mục lịch sử, kèm ghi chú nếu có: { ok, group, reason?, error? }.
    reclassifyEntry: (key, hint) => send({ type: 'reclassifyHistoryEntry', key, hint }),
    // Hỏi AI lại một bài đăng bán: { ok, reason?, error? }.
    analyzeSale: (key) => send({ type: 'analyzeSale', key }),
    // Tải lại đúng một bài. Trả về { ok, reason } (reason: busy | unknown | no-link).
    reloadPost: (key) => send({ type: 'reloadAuctionPost', key }),
    // Giữ lại lịch sử giá, bài theo dõi và người bán đã ẩn (như extension).
    saveYahooFees: (fees) => setSync({ yahooFees: { ...fees, savedAt: Date.now() } }),
    resetYahooFees: () => chrome.storage.sync.remove(['yahooFees']),
    yahooScan: () => (root.desktopApp.yahooScan ? root.desktopApp.yahooScan() : Promise.resolve({ ok: false, reason: 'unsupported' })),
    yahooStop: () => (root.desktopApp.yahooStop ? root.desktopApp.yahooStop() : Promise.resolve({ ok: false })),
    watchToggle: (id) => root.desktopApp.watchToggle(id),
    watchRefresh: () => root.desktopApp.watchRefresh(),
    watchAnalyze: (id, context) => root.desktopApp.watchAnalyze({ id, context }),
    itemLoad: (id) => root.desktopApp.itemLoad(id),
    clearNotifications: () => setLocal({ auctionNotifications: [] }),
    clearSamples: () => setLocal({ auctionSamples: {} }),
    // Đọc thẳng từ storage (không dùng bản đã gộp trùng) để xoá đúng từng bản ghi đang lưu.
    dataCategories: async (features) => root.AppDataCleanup.listCategories(await chrome.storage.local.get(root.AppDataCleanup.KEYS), Date.now(), features),
    clearData: async (ids) => {
      const writes = root.AppDataCleanup.planCleanup(await chrome.storage.local.get(root.AppDataCleanup.KEYS), ids, Date.now());
      if (Object.keys(writes).length > 0) await setLocal(writes);
    },
    exportBackupJson,
    importBackupText,
    // Tính năng chỉ có ở một số nền tảng (vd. Android không có gửi bình luận tự động). Thiếu = có.
    can: (name) => !(state.app.capabilities && state.app.capabilities[name] === false),
  };
})(globalThis);
