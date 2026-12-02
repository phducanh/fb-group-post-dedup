'use strict';

// Giám sát nền (service worker): mỗi phút kiểm tra bài đấu giá để nhắc trước giờ kết thúc,
// báo giá tăng ở bài đang theo dõi, báo bài mới khớp từ khoá, ghi lịch sử giá các phiên đã
// xong, báo khi bộ đọc có vẻ hỏng, và (nếu bật) tự quét nền. Logic quyết định nằm ở
// auction-alerts.js / auction-history.js; file này chỉ đọc/ghi storage và gửi thông báo.
(function (root) {
  const TICK_ALARM = 'auctionMonitorTick';
  const TICK_PERIOD_MIN = 1;
  const AUCTIONS_KEY = 'auctions';
  const WATCH_KEY = 'auctionWatch';
  const HISTORY_KEY = 'auctionHistory';
  const HEALTH_KEY = 'auctionHealth';
  const STATE_KEY = 'auctionAlertState';
  const STATUS_KEY = 'auctionSweepStatus';
  const SETTINGS_KEYS = ['auctionReminders', 'auctionBackgroundSweep', 'auctionKeywords'];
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

  async function readAll() {
    const local = await chrome.storage.local.get([AUCTIONS_KEY, WATCH_KEY, HISTORY_KEY, HEALTH_KEY, STATE_KEY, STATUS_KEY]);
    const sync = await chrome.storage.sync.get(SETTINGS_KEYS);
    const { dedupeRecords, applyManual } = root.AuctionCore;
    const records = Object.values(dedupeRecords(local[AUCTIONS_KEY] || {})).map(applyManual);
    return {
      records,
      watch: local[WATCH_KEY] || {},
      history: local[HISTORY_KEY] || {},
      health: local[HEALTH_KEY] || [],
      state: local[STATE_KEY] || {},
      status: local[STATUS_KEY] || {},
      settings: root.AuctionAlerts.readAlertSettings(sync),
    };
  }

  // Ghi lại những khoá thật sự đổi để không kích hoạt storage.onChanged vô ích.
  async function writeChanged(before, after) {
    const changed = Object.fromEntries(
      Object.entries(after).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]))
    );
    if (Object.keys(changed).length > 0) await chrome.storage.local.set(changed);
  }

  // Người dùng có thể vừa bấm theo dõi / bỏ theo dõi trong lúc kiểm tra: đọc lại danh sách theo dõi
  // ngay trước khi ghi và chỉ cập nhật giá cuối, để không ghi đè thay đổi đó.
  async function mergeLastPrices(computed) {
    const fresh = (await chrome.storage.local.get(WATCH_KEY))[WATCH_KEY] || {};
    const next = Object.fromEntries(
      Object.entries(fresh).map(([key, entry]) => {
        const seen = computed[key] && computed[key].lastPrice;
        return [key, seen === undefined ? entry : { ...entry, lastPrice: seen }];
      })
    );
    return { fresh, next };
  }

  async function alertOnHealth(health, state) {
    const verdict = root.AuctionAlerts.healthVerdict(health);
    const latest = health[health.length - 1];
    if (!verdict || !latest || state.healthAlertAt === latest.at) return state;
    await notify({ title: 'Bộ đọc bài đấu giá có thể đã hỏng', message: verdict });
    return { ...state, healthAlertAt: latest.at };
  }

  /** Kiểm tra một lượt: nhắc giờ, báo giá, báo từ khoá, lịch sử giá, cảnh báo bộ đọc hỏng. */
  async function check(now = Date.now()) {
    const data = await readAll();
    const { AuctionAlerts, AuctionHistory } = root;
    const { records, settings } = data;

    const reminders = AuctionAlerts.dueReminders({
      records,
      watch: data.watch,
      mode: settings.reminders,
      sent: data.state.reminders,
      now,
    });
    const prices = AuctionAlerts.priceAlerts({ records, watch: data.watch, now });
    const keywords = AuctionAlerts.keywordAlerts({
      records,
      keywords: settings.keywords,
      sent: data.state.keywords,
      now,
    });

    const outgoing = [...reminders.due, ...prices.alerts, ...keywords.alerts];
    for (const item of outgoing) await notify(item);

    const healthState = await alertOnHealth(data.health, data.state);
    const state = {
      ...healthState,
      reminders: AuctionAlerts.pruneByKeys(reminders.sent, records),
      keywords: AuctionAlerts.pruneByKeys(keywords.sent, records),
    };
    const watch = await mergeLastPrices(prices.watch);
    await writeChanged(
      { [WATCH_KEY]: watch.fresh, [HISTORY_KEY]: data.history, [STATE_KEY]: data.state },
      {
        [WATCH_KEY]: watch.next,
        [HISTORY_KEY]: AuctionHistory.mergeHistory(data.history, records, now),
        [STATE_KEY]: state,
      }
    );
    return { notified: outgoing.length, data };
  }

  async function maybeAutoSweep(data, now) {
    const kind = root.AuctionAlerts.nextAutoSweep({
      mode: data.settings.backgroundSweep,
      records: data.records,
      watch: data.watch,
      lastFinishedAt: data.status.finishedAt,
      isRunning: Boolean(data.status.running),
      now,
    });
    if (!kind) return;
    await root.AuctionSweep.start({ force: true, auto: true, watchedOnly: kind === 'watched' });
  }

  async function tick(now = Date.now()) {
    const { data } = await check(now);
    await maybeAutoSweep(data, now);
  }

  function onAlarm(alarm) {
    if (alarm.name !== TICK_ALARM) return Promise.resolve();
    return enqueue(() => tick());
  }

  function onStorageChanged(changes, area) {
    if (area !== 'local' || !changes[AUCTIONS_KEY]) return Promise.resolve();
    return enqueue(() => check());
  }

  // Bấm thông báo: mở link bài (chỉ nhận link Facebook do chính extension đặt trong id).
  async function onNotificationClicked(id) {
    if (!id.startsWith(NOTIFICATION_PREFIX)) return;
    const url = id.slice(id.indexOf(':', NOTIFICATION_PREFIX.length) + 1);
    if (url.startsWith(FACEBOOK_ORIGIN)) await chrome.tabs.create({ url });
    await chrome.notifications.clear(id);
  }

  root.AuctionMonitor = { ensureAlarm, check, tick, onAlarm, onStorageChanged, onNotificationClicked, TICK_ALARM };
})(globalThis);
