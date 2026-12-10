'use strict';

// Service worker: mở tab nền để chặn qua trang cá nhân (khi menu comment không có mục
// "Chặn"), xác nhận đúng tab đó với profile-block.js, đóng tab và báo kết quả về tab gốc.
// Điều phối quét bài đấu giá nằm ở auction-sweep.js; nhắc giờ, báo giá và quét nền nằm ở
// auction-monitor.js.
importScripts(
  'core.js',
  'auction-core.js',
  'auction-records.js',
  'auction-alerts.js',
  'auction-ai-match.js',
  'auction-history.js',
  'auction-ai-rules.js',
  'auction-ai-group.js',
  'auction-sale.js',
  'auction-sale-ai.js',
  'auction-anon.js',
  'auction-guard.js',
  'auction-sweep-window.js',
  'auction-sweep-steps.js',
  'auction-sweep.js',
  'auction-monitor.js',
  'auction-backup.js',
  'auction-sync-merge.js',
  'auction-gh-sync.js'
);

const { toProfileUrl } = globalThis.DedupCore;
const { AuctionSweep, AuctionMonitor, AuctionGhSync } = globalThis;

const STORAGE_KEY = 'blockTabs';
const BLOCK_HASH = '#dedup-block';
const MAX_MESSAGE_LENGTH = 120;

async function readEntries() {
  const stored = await chrome.storage.session.get(STORAGE_KEY);
  return stored[STORAGE_KEY] || {};
}

async function writeEntries(entries) {
  await chrome.storage.session.set({ [STORAGE_KEY]: entries });
}

async function removeEntry(tabId) {
  const { [tabId]: _removed, ...rest } = await readEntries();
  await writeEntries(rest);
}

async function startProfileBlock(message, sender) {
  const originTabId = sender.tab ? sender.tab.id : undefined;
  const rawUrl = String(message.url || '');
  const profileUrl = toProfileUrl(rawUrl, rawUrl);
  if (originTabId === undefined || !profileUrl) return { ok: false };

  const tab = await chrome.tabs.create({ url: `${profileUrl}${BLOCK_HASH}`, active: false });
  const entries = await readEntries();
  await writeEntries({
    ...entries,
    [tab.id]: { originTabId, requestId: String(message.requestId || '') },
  });
  return { ok: true };
}

// Chỉ tab do chính extension mở (có trong danh sách) mới được phép tự chặn. Đây là kiểm
// tra thật; #dedup-block trên URL chỉ là gợi ý để không đánh thức service worker.
async function profileBlockHello(sender) {
  if (!sender.tab) return { run: false };
  const entries = await readEntries();
  return { run: Boolean(entries[sender.tab.id]) };
}

async function profileBlockDone(message, sender) {
  if (!sender.tab) return { ok: false };
  const tabId = sender.tab.id;
  const entry = (await readEntries())[tabId];
  if (!entry) return { ok: false };

  await removeEntry(tabId);
  const ok = Boolean(message.ok);
  const result = {
    type: 'blockResult',
    requestId: entry.requestId,
    ok,
    message: String(message.message || '').slice(0, MAX_MESSAGE_LENGTH),
  };
  try {
    await chrome.tabs.sendMessage(entry.originTabId, result);
  } catch (_error) {
    // tabs.sendMessage chỉ tới content script: tab gốc là bảng điều khiển của extension (dashboard.html) thì báo
    // qua runtime.sendMessage. Không có (app macOS/Android) hoặc tab gốc đã đóng thì không còn nơi để báo.
    if (chrome.runtime.sendMessage) await Promise.resolve(chrome.runtime.sendMessage(result)).catch(() => {});
  }

  if (ok) await chrome.tabs.remove(tabId);
  else await chrome.tabs.update(tabId, { active: true });
  return { ok: true };
}

async function openAuctions() {
  await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  return { ok: true };
}

async function handleMessage(message, sender) {
  switch (message && message.type) {
    case 'openAuctions':
      return openAuctions();
    case 'startAuctionSweep':
      return AuctionSweep.start({
        force: Boolean(message.force),
        watchedOnly: Boolean(message.watchedOnly),
        groups: Array.isArray(message.groups) ? message.groups.map(String) : null,
        kinds: Array.isArray(message.kinds) ? message.kinds.map(String) : null,
      });
    case 'resumeAuctionSweep':
      return AuctionSweep.resume();
    case 'startFinalScan':
      return AuctionSweep.startFinal();
    case 'reloadAuctionPost':
      return AuctionSweep.reloadPost(String((message && message.key) || ''));
    case 'checkAuctionNow':
      return AuctionMonitor.check().then(() => ({ ok: true }));
    case 'groupAuctionHistory':
      return AuctionMonitor.groupHistoryNow({ reset: Boolean(message.reset) });
    case 'reclassifyHistoryEntry':
      return AuctionMonitor.reclassifyEntry({ key: String(message.key || ''), hint: String(message.hint || '') });
    case 'analyzeSale':
      return AuctionMonitor.analyzeSaleNow({ key: String(message.key || '') });
    case 'listAiModels':
      return AuctionMonitor.listAiModels();
    case 'ghSyncNow':
      return AuctionGhSync.runSync();
    case 'ghPullNow':
      return AuctionGhSync.runPull();
    case 'stopAuctionSweep':
      return AuctionSweep.stop();
    case 'auctionAccountWarning':
      return AuctionSweep.onAccountWarning(sender, message);
    case 'unlockAuctionAccount':
      return globalThis.AuctionGuard.unlock();
    case 'auctionSweepStepDone':
      return AuctionSweep.onStepDone(sender, message);
    case 'startProfileBlock':
      return startProfileBlock(message, sender);
    case 'profileBlockHello':
      return profileBlockHello(sender);
    case 'profileBlockDone':
      return profileBlockDone(message, sender);
    default:
      return { ok: false };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch(() => sendResponse({ ok: false }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => removeEntry(tabId));
chrome.tabs.onUpdated.addListener((tabId, info) => AuctionSweep.onTabUpdated(tabId, info));
chrome.windows.onRemoved.addListener((windowId) => AuctionSweep.onWindowRemoved(windowId));
chrome.alarms.onAlarm.addListener((alarm) =>
  Promise.all([AuctionSweep.onAlarm(alarm), AuctionMonitor.onAlarm(alarm), AuctionGhSync.onAlarm(alarm)])
);
chrome.storage.onChanged.addListener((changes, area) => AuctionMonitor.onStorageChanged(changes, area));
chrome.notifications.onClicked.addListener((id) => AuctionMonitor.onNotificationClicked(id));
AuctionSweep.recoverInterrupted().catch(() => {});
AuctionSweep.offerNewGroups().catch(() => {});
globalThis.AuctionAnon.watch();
AuctionMonitor.ensureAlarm();
AuctionGhSync.ensureAlarm();
// Đồng bộ ngay khi khởi động; lỗi đã được ghi vào trạng thái, nên chỉ bỏ qua phần còn lại.
AuctionGhSync.runSync().catch(() => {});
