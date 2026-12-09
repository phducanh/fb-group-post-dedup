'use strict';

// Giám sát nền (service worker): mỗi phút kiểm tra bài đấu giá để nhắc trước giờ kết thúc,
// báo giá tăng ở bài đang theo dõi, báo bài mới khớp từ khoá, ghi lịch sử giá các phiên đã
// xong, báo khi bộ đọc có vẻ hỏng, và (nếu bật) tự quét nền. Logic quyết định nằm ở
// auction-alerts.js / auction-history.js; file này chỉ đọc/ghi storage và gửi thông báo.
// Cũng báo khi mình bị vượt giá (auctionMyBids), ghi diễn biến giá (auctionPriceLog) và giới hạn tự quét
// nền (giờ yên lặng, số lượt mỗi giờ) để không quét dồn dập tài khoản Facebook.
(function (root) {
  const TICK_ALARM = 'auctionMonitorTick';
  const TICK_PERIOD_MIN = 1;
  const AUCTIONS_KEY = 'auctions';
  const WATCH_KEY = 'auctionWatch';
  const HISTORY_KEY = 'auctionHistory';
  // Loại của bài đang diễn ra (xếp cùng bộ loại với lịch sử giá, không tính vào thống kê giá).
  const LIVE_GROUPS_KEY = 'auctionLiveGroups';
  const HEALTH_KEY = 'auctionHealth';
  const MYBIDS_KEY = 'auctionMyBids';
  const PRICE_LOG_KEY = 'auctionPriceLog';
  const AUTO_SWEEP_LOG_KEY = 'auctionAutoSweepLog';
  const HOUR_MS = 60 * 60 * 1000;
  const STATE_KEY = 'auctionAlertState';
  const STATUS_KEY = 'auctionSweepStatus';
  const AI_CACHE_KEY = 'auctionAiCache';
  const AI_USAGE_KEY = 'auctionAiUsage';
  const AI_STATUS_KEY = 'auctionAiStatus';
  const AI_RULES_KEY = 'auctionAiRules';
  const SALES_KEY = 'saleListings';
  const SALE_ANALYSES_KEY = 'saleAnalyses';
  // Nhật ký thông báo đã gửi, để xem lại trong app (trang "Thông báo").
  const NOTIFICATION_LOG_KEY = 'auctionNotifications';
  const SETTINGS_KEYS = ['auctionReminders', 'auctionBackgroundSweep', 'auctionKeywords', 'auctionDeals', 'auctionPace', 'auctionQuietHours', 'auctionAi'];
  // Khoá API Gemini chỉ ở storage.local: storage.sync của extension Chrome được đẩy lên tài khoản Google.
  const AI_KEY = 'auctionAiKey';
  const VILAO_KEY = 'auctionVilaoKey';
  const NOTIFICATION_PREFIX = 'auction:';
  const ICON = 'icons/icon128.png';
  const FACEBOOK_ORIGIN = 'https://www.facebook.com/';

  // Mọi lần kiểm tra chạy lần lượt, vì cùng đọc-sửa-ghi các khoá trong storage.
  let queue = Promise.resolve();

  function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  function ensureAlarm() {
    return chrome.alarms.get(TICK_ALARM).then((alarm) => {
      if (!alarm) return chrome.alarms.create(TICK_ALARM, { periodInMinutes: TICK_PERIOD_MIN });
      return undefined;
    });
  }

  async function notify({ title, message, url }) {
    const id = `${NOTIFICATION_PREFIX}${Date.now()}:${url || ''}`;
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: ICON,
      title,
      message: message || '',
      priority: 2,
    });
  }

  // Bản cũ lưu khoá Gemini ở storage.sync: chuyển sang storage.local (khoá đã có ở local được giữ).
  async function moveAiKeyToLocal() {
    const legacy = String((await chrome.storage.sync.get(AI_KEY))[AI_KEY] || '').trim();
    if (!legacy) return;
    const current = String((await chrome.storage.local.get(AI_KEY))[AI_KEY] || '').trim();
    if (!current) await chrome.storage.local.set({ [AI_KEY]: legacy });
    await chrome.storage.sync.remove(AI_KEY);
  }

  async function readAll() {
    await moveAiKeyToLocal();
    const local = await chrome.storage.local.get([
      AI_KEY,
      VILAO_KEY,
      AUCTIONS_KEY,
      WATCH_KEY,
      MYBIDS_KEY,
      PRICE_LOG_KEY,
      AUTO_SWEEP_LOG_KEY,
      HISTORY_KEY,
      LIVE_GROUPS_KEY,
      HEALTH_KEY,
      STATE_KEY,
      STATUS_KEY,
      AI_CACHE_KEY,
      AI_USAGE_KEY,
      AI_STATUS_KEY,
      AI_RULES_KEY,
      SALES_KEY,
      SALE_ANALYSES_KEY,
    ]);
    const sync = await chrome.storage.sync.get(SETTINGS_KEYS);
    const { dedupeRecords, applyManual } = root.AuctionCore;
    const records = Object.values(dedupeRecords(local[AUCTIONS_KEY] || {})).map(applyManual);
    return {
      records,
      watch: local[WATCH_KEY] || {},
      myBids: local[MYBIDS_KEY] || {},
      priceLog: local[PRICE_LOG_KEY] || {},
      autoSweepLog: local[AUTO_SWEEP_LOG_KEY] || [],
      history: local[HISTORY_KEY] || {},
      liveGroups: local[LIVE_GROUPS_KEY] || {},
      health: local[HEALTH_KEY] || [],
      state: local[STATE_KEY] || {},
      status: local[STATUS_KEY] || {},
      aiCache: local[AI_CACHE_KEY] || {},
      aiUsage: local[AI_USAGE_KEY] || {},
      aiStatus: local[AI_STATUS_KEY] || null,
      aiRules: local[AI_RULES_KEY] || '',
      sales: Object.values(local[SALES_KEY] || {}),
      saleAnalyses: local[SALE_ANALYSES_KEY] || {},
      settings: root.AuctionAlerts.readAlertSettings({ ...sync, [AI_KEY]: local[AI_KEY], [VILAO_KEY]: local[VILAO_KEY] }),
    };
  }

  // Ghi lại những khoá thật sự đổi để không kích hoạt storage.onChanged vô ích.
  async function writeChanged(before, after) {
    const changed = Object.fromEntries(
      Object.entries(after).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]))
    );
    if (Object.keys(changed).length > 0) await chrome.storage.local.set(changed);
  }

  // Người dùng có thể vừa bấm theo dõi / đặt giá của mình trong lúc kiểm tra: đọc lại danh sách ngay
  // trước khi ghi và chỉ cập nhật trường `field` (giá cuối đã thấy / đã báo), để không ghi đè thay đổi đó.
  async function mergeField(storageKey, computed, field) {
    const fresh = (await chrome.storage.local.get(storageKey))[storageKey] || {};
    const next = Object.fromEntries(
      Object.entries(fresh).map(([key, entry]) => {
        const seen = computed[key] && computed[key][field];
        return [key, seen === undefined ? entry : { ...entry, [field]: seen }];
      })
    );
    return { fresh, next };
  }

  // Cảnh báo bộ đọc hỏng (mỗi lượt quét báo một lần). Trả về { item, state }; item = null nếu không cần báo.
  function healthAlert(health, state) {
    const verdict = root.AuctionAlerts.healthVerdict(health);
    const latest = health[health.length - 1];
    if (!verdict || !latest || state.healthAlertAt === latest.at) return { item: null, state };
    const item = { kind: 'health', title: 'Bộ đọc bài đấu giá có thể đã hỏng', message: verdict };
    return { item, state: { ...state, healthAlertAt: latest.at } };
  }

  // Đọc lại nhật ký ngay trước khi ghi: người dùng có thể vừa xoá nhật ký trong app.
  async function logNotifications(items, now) {
    if (items.length === 0) return;
    const fresh = (await chrome.storage.local.get(NOTIFICATION_LOG_KEY))[NOTIFICATION_LOG_KEY];
    await chrome.storage.local.set({ [NOTIFICATION_LOG_KEY]: root.AuctionAlerts.appendNotificationLog(fresh, items, now) });
  }

  const tagged = (kind, items) => items.map((item) => ({ ...item, kind }));

  // Nhờ AI xét những bài săn kèo rẻ mà từ khoá bỏ sót. Lỗi mạng hay hết hạn mức chỉ ghi vào trạng thái.
  async function runAiPass(data, now) {
    const idle = { cache: data.aiCache, usage: data.aiUsage, status: data.aiStatus };
    const fetchImpl = typeof fetch === 'function' ? fetch : null;
    if (!fetchImpl || !root.AuctionAiMatch) return idle;
    const pass = await root.AuctionAiMatch.runPass({
      records: data.records,
      deals: data.settings.deals,
      cache: data.aiCache,
      sent: data.state.deals || {},
      usage: data.aiUsage,
      now,
      settings: data.settings.ai,
      rules: data.aiRules || root.AuctionAiRules.DEFAULT_RULES,
      fetchImpl,
    });
    return pass.called ? pass : idle;
  }

  /** Kiểm tra một lượt: nhắc giờ, báo giá, báo từ khoá, săn kèo rẻ, lịch sử giá, cảnh báo bộ đọc hỏng. */
  async function check(now = Date.now()) {
    const data = await readAll();
    const { AuctionAlerts, AuctionHistory } = root;
    const { records, settings } = data;

    // Bài mình đang đấu cũng được nhắc giờ như bài đang theo dõi.
    const reminders = AuctionAlerts.dueReminders({
      records,
      watch: { ...data.watch, ...data.myBids },
      mode: settings.reminders,
      sent: data.state.reminders,
      now,
    });
    const prices = AuctionAlerts.priceAlerts({ records, watch: data.watch, now });
    const outbid = AuctionAlerts.outbidAlerts({ records, myBids: data.myBids, now });
    const keywords = AuctionAlerts.keywordAlerts({
      records,
      keywords: settings.keywords,
      sent: data.state.keywords,
      now,
    });
    const ai = await runAiPass(data, now);
    const deals = AuctionAlerts.dealAlerts({
      records,
      deals: settings.deals,
      sent: data.state.deals,
      now,
      aiMatches: ai.cache,
    });

    const saleAnalyses = root.AuctionSale ? root.AuctionSale.carryAnalyses(data.sales, data.saleAnalyses) : data.saleAnalyses;
    const saleDeals = root.AuctionSale
      ? root.AuctionSale.saleDealAlerts({ listings: data.sales, analyses: saleAnalyses, sent: data.state.saleDeals, now })
      : { alerts: [], sent: {} };

    const health = healthAlert(data.health, data.state);
    const outgoing = [
      ...tagged('reminder', reminders.due),
      ...tagged('price', prices.alerts),
      ...tagged('outbid', outbid.alerts),
      ...tagged('keyword', keywords.alerts),
      ...tagged('deal', deals.alerts),
      ...tagged('sale-deal', saleDeals.alerts),
      ...(health.item ? [health.item] : []),
    ];
    for (const item of outgoing) await notify(item);
    await logNotifications(outgoing, now);

    const state = {
      ...health.state,
      reminders: AuctionAlerts.pruneByKeys(reminders.sent, records),
      keywords: AuctionAlerts.pruneByKeys(keywords.sent, records),
      deals: AuctionAlerts.pruneByKeys(deals.sent, records),
      saleDeals: AuctionAlerts.pruneByKeys(saleDeals.sent, data.sales),
    };
    const watch = await mergeField(WATCH_KEY, prices.watch, 'lastPrice');
    const myBids = await mergeField(MYBIDS_KEY, outbid.myBids, 'lastAlertPrice');
    await writeChanged(
      {
        [WATCH_KEY]: watch.fresh,
        [MYBIDS_KEY]: myBids.fresh,
        [PRICE_LOG_KEY]: data.priceLog,
        [HISTORY_KEY]: data.history,
        [STATE_KEY]: data.state,
        [AI_CACHE_KEY]: data.aiCache,
        [AI_USAGE_KEY]: data.aiUsage,
        [AI_STATUS_KEY]: data.aiStatus,
        [SALE_ANALYSES_KEY]: data.saleAnalyses,
      },
      {
        [WATCH_KEY]: watch.next,
        [MYBIDS_KEY]: myBids.next,
        [PRICE_LOG_KEY]: AuctionHistory.appendPricePoints(data.priceLog, records, now),
        [HISTORY_KEY]: AuctionHistory.mergeHistory(data.history, records, now),
        [STATE_KEY]: state,
        [AI_CACHE_KEY]: AuctionAlerts.pruneByKeys(ai.cache, records),
        [AI_USAGE_KEY]: ai.usage,
        [AI_STATUS_KEY]: ai.status,
        [SALE_ANALYSES_KEY]: saleAnalyses,
      }
    );
    return { notified: outgoing.length, data };
  }

  async function maybeAutoSweep(data, now) {
    const kind = root.AuctionAlerts.nextAutoSweep({
      mode: data.settings.backgroundSweep,
      records: data.records,
      watch: data.watch,
      // Lượt trước dừng vì mất mạng thì chưa quét được gì: có mạng lại là quét ngay, không chờ hết giãn cách.
      lastFinishedAt: data.status.result === 'offline' ? undefined : data.status.finishedAt,
      isRunning: Boolean(data.status.running),
      pace: data.settings.pace,
      quiet: data.settings.quietHours,
      recentAutoSweeps: data.autoSweepLog,
      now,
    });
    if (!kind) return;
    const result = await root.AuctionSweep.start({ force: true, auto: true, watchedOnly: kind === 'watched' });
    // Ghi lại lượt tự quét để giới hạn số lượt mỗi giờ.
    if (result && result.running && !result.skipped) {
      const recent = [...data.autoSweepLog, now].filter((at) => at > now - HOUR_MS);
      await chrome.storage.local.set({ [AUTO_SWEEP_LOG_KEY]: recent });
    }
  }

  // Một lượt gom lịch sử giá theo loại hàng. Đọc lại lịch sử ngay trước khi ghi để không đè thay đổi
  // (xoá dữ liệu, khôi phục sao lưu) diễn ra trong lúc chờ AI.
  async function aiHistoryPass(method, now, extra) {
    const { AuctionAiGroup } = root;
    if (!AuctionAiGroup || typeof fetch !== 'function') return { called: false, reason: 'unsupported' };
    const data = await readAll();
    const live = root.AuctionHistory.liveEntries(data.records, now);
    const pass = await AuctionAiGroup[method]({
      history: data.history,
      live,
      liveGroups: data.liveGroups,
      records: data.records,
      usage: data.aiUsage,
      now,
      settings: data.settings.ai,
      rules: data.aiRules,
      fetchImpl: fetch,
      shrinkImage: root.shrinkImage,
      ...extra,
    });
    if (!pass.called) return pass;
    const stored = await chrome.storage.local.get([HISTORY_KEY, LIVE_GROUPS_KEY]);
    const isLivePass = pass.target === 'live';
    const history = isLivePass ? stored[HISTORY_KEY] || {} : AuctionAiGroup.applyGroups(stored[HISTORY_KEY] || {}, pass.assigned);
    const liveGroups = isLivePass ? AuctionAiGroup.applyLive(stored[LIVE_GROUPS_KEY], pass.assigned, live.map((entry) => entry.key)) : data.liveGroups;
    const grouped = isLivePass ? { [LIVE_GROUPS_KEY]: liveGroups } : { [HISTORY_KEY]: history };
    await chrome.storage.local.set({ ...grouped, [AI_USAGE_KEY]: pass.usage, [AI_STATUS_KEY]: pass.status });
    const waiting = AuctionAiGroup.waitingEntries(history, AuctionAiGroup.pendingLive(live, liveGroups));
    return { ...pass, grouped: Object.keys(pass.assigned).length, remaining: waiting.length };
  }

  const groupHistoryPass = (now, options) => aiHistoryPass('runPass', now, options);

  /** Người dùng phân loại lại một mục. Trả về { ok, group, reason?, error? }; lỗi thì giữ loại cũ. */
  function reclassifyEntry({ key, hint = '' }) {
    return enqueue(async () => {
      const pass = await aiHistoryPass('runOne', Date.now(), { key, hint });
      if (!pass.called) return { ok: false, reason: pass.reason };
      if (!pass.status.ok) return { ok: false, reason: 'failed', error: pass.status.error };
      return { ok: true, group: pass.assigned[key].group };
    });
  }

  /**
   * Người dùng bấm gom nhóm: một lượt mỗi lần gọi (giao diện gọi lặp tới khi hết, để không có yêu cầu nào
   * treo quá lâu). reset: bỏ loại đã gán trước khi hỏi.
   * Trả về { ok, grouped, images, remaining, reason?, error? }.
   */
  function groupHistoryNow({ reset = false } = {}) {
    return enqueue(async () => {
      if (reset) {
        const stored = (await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY] || {};
        await chrome.storage.local.set({ [HISTORY_KEY]: root.AuctionAiGroup.clearGroups(stored), [LIVE_GROUPS_KEY]: {} });
      }
      const pass = await groupHistoryPass(Date.now(), { ignoreGap: true });
      if (!pass.called) return { ok: pass.reason === 'done', grouped: 0, images: 0, remaining: pass.reason === 'done' ? 0 : null, reason: pass.reason };
      const result = { grouped: pass.grouped, images: pass.images, remaining: pass.remaining };
      return pass.status.ok ? { ok: true, ...result } : { ok: false, ...result, reason: 'failed', error: pass.status.error };
    });
  }

  // Một lượt AI đọc bài đăng bán. Đọc lại ngay trước khi ghi: trang Facebook có thể vừa ghi thêm bài,
  // người dùng có thể vừa dọn dữ liệu trong lúc chờ AI.
  async function aiSalePass(method, now, extra) {
    const { AuctionSaleAi, AuctionAlerts } = root;
    if (!AuctionSaleAi || typeof fetch !== 'function') return { called: false, reason: 'unsupported' };
    const data = await readAll();
    const pass = await AuctionSaleAi[method]({
      listings: data.sales,
      analyses: data.saleAnalyses,
      deals: data.settings.deals,
      history: data.history,
      usage: data.aiUsage,
      now,
      settings: data.settings.ai,
      rules: data.aiRules,
      fetchImpl: fetch,
      shrinkImage: root.shrinkImage,
      ...extra,
    });
    if (!pass.called) return pass;
    const fresh = await chrome.storage.local.get([SALES_KEY, SALE_ANALYSES_KEY]);
    const listings = Object.values(fresh[SALES_KEY] || {});
    // Chép sang bản trùng trước khi bỏ kết quả của bài không còn.
    const carried = root.AuctionSale.carryAnalyses(listings, { ...(fresh[SALE_ANALYSES_KEY] || {}), ...pass.analyses });
    const analyses = AuctionAlerts.pruneByKeys(carried, listings);
    await chrome.storage.local.set({ [SALE_ANALYSES_KEY]: analyses, [AI_USAGE_KEY]: pass.usage, [AI_STATUS_KEY]: pass.status });
    return pass;
  }

  /** Người dùng bấm phân tích một bài đăng bán. Trả về { ok, reason?, error? }. */
  function analyzeSaleNow({ key }) {
    return enqueue(async () => {
      const pass = await aiSalePass('runOne', Date.now(), { key });
      if (!pass.called) return { ok: false, reason: pass.reason };
      return pass.status.ok ? { ok: true } : { ok: false, reason: 'failed', error: pass.status.error };
    });
  }

  /** Danh sách model của vilao.ai cho trang Cài đặt (trang giao diện không được tự gọi mạng). */
  async function listAiModels() {
    const apiKey = String((await chrome.storage.local.get(VILAO_KEY))[VILAO_KEY] || '').trim();
    return root.AuctionAiMatch.listModels({ apiKey, fetchImpl: fetch });
  }

  async function tick(now = Date.now()) {
    const { data } = await check(now);
    const { enabled, sales } = data.settings.ai;
    // Bài đăng bán trước: kèo hời để lâu là mất. Lượt gom lịch sử chờ nhờ giãn cách giữa hai lần gọi.
    if (enabled && sales) await aiSalePass('runPass', now);
    // Tự gom phiên mới xong khi người dùng đã bật AI.
    if (data.settings.ai.enabled) await groupHistoryPass(now);
    await maybeAutoSweep(data, now);
  }

  function onAlarm(alarm) {
    if (alarm.name !== TICK_ALARM) return Promise.resolve();
    return enqueue(() => tick());
  }

  // Lượt quét vừa ghi bài bán mới: phân tích ngay (vẫn giữ giãn cách) và báo luôn nếu có kèo hời.
  async function analyzeNewSales(now = Date.now()) {
    const { enabled, sales } = (await readAll()).settings.ai;
    if (!enabled || !sales) return;
    const pass = await aiSalePass('runPass', now);
    if (pass.called && pass.status.ok) await check(now);
  }

  function onStorageChanged(changes, area) {
    if (area !== 'local') return Promise.resolve();
    const tasks = [
      ...(changes[AUCTIONS_KEY] ? [enqueue(() => check())] : []),
      ...(changes[SALES_KEY] ? [enqueue(() => analyzeNewSales())] : []),
    ];
    return Promise.all(tasks);
  }

  // Bấm thông báo: mở link bài (chỉ nhận link Facebook do chính extension đặt trong id).
  async function onNotificationClicked(id) {
    if (!id.startsWith(NOTIFICATION_PREFIX)) return;
    const url = id.slice(id.indexOf(':', NOTIFICATION_PREFIX.length) + 1);
    if (url.startsWith(FACEBOOK_ORIGIN)) await chrome.tabs.create({ url });
    await chrome.notifications.clear(id);
  }

  // Cho phép việc khác (đồng bộ GitHub) ghi storage khi monitor không đang đọc-sửa-ghi.
  root.AuctionMonitor = { ensureAlarm, check, tick, onAlarm, onStorageChanged, onNotificationClicked, exclusive: enqueue, groupHistoryNow, reclassifyEntry, analyzeSaleNow, listAiModels, TICK_ALARM };
})(globalThis);
