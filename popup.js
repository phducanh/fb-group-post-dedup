(function () {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    mode: 'collapse',
    threshold: 0.85,
    sameAuthorOnly: true,
    rememberSeen: true,
    showBlockButton: true,
    blockWithoutConfirm: true,
    logBlocked: true,
    authorAllowlist: [],
  };
  const SEEN_STORAGE_KEY = 'seenPosts';
  const DAILY_STORAGE_KEY = 'dedupDaily';
  const BLOCKED_LOG_KEY = 'blockedLog';
  const BLOCKED_SHOWN = 20;
  const FACEBOOK_URL = /^https:\/\/(?:www|web)\.facebook\.com\//;

  const fields = {
    enabled: document.getElementById('enabled'),
    sameAuthorOnly: document.getElementById('sameAuthorOnly'),
    rememberSeen: document.getElementById('rememberSeen'),
    showBlockButton: document.getElementById('showBlockButton'),
    blockWithoutConfirm: document.getElementById('blockWithoutConfirm'),
    logBlocked: document.getElementById('logBlocked'),
    authorAllowlist: document.getElementById('authorAllowlist'),
    mode: document.getElementById('mode'),
    threshold: document.getElementById('threshold'),
  };
  const thresholdValue = document.getElementById('thresholdValue');
  const statsNode = document.getElementById('stats');

  function formatThreshold(value) {
    return `${Math.round(Number(value) * 100)}%`;
  }

  function render(settings) {
    fields.enabled.checked = settings.enabled;
    fields.sameAuthorOnly.checked = settings.sameAuthorOnly;
    fields.rememberSeen.checked = settings.rememberSeen;
    fields.showBlockButton.checked = settings.showBlockButton;
    fields.blockWithoutConfirm.checked = settings.blockWithoutConfirm;
    fields.logBlocked.checked = settings.logBlocked;
    fields.authorAllowlist.value = settings.authorAllowlist.join('\n');
    fields.mode.value = settings.mode;
    fields.threshold.value = settings.threshold;
    thresholdValue.textContent = formatThreshold(settings.threshold);
  }

  function save(partial) {
    chrome.storage.sync.set(partial);
  }

  function readAllowlist() {
    const names = fields.authorAllowlist.value
      .split('\n')
      .map((name) => name.trim())
      .filter(Boolean);
    return [...new Set(names)];
  }

  function bindFields() {
    fields.enabled.addEventListener('change', () =>
      save({ enabled: fields.enabled.checked })
    );
    fields.sameAuthorOnly.addEventListener('change', () =>
      save({ sameAuthorOnly: fields.sameAuthorOnly.checked })
    );
    fields.rememberSeen.addEventListener('change', () =>
      save({ rememberSeen: fields.rememberSeen.checked })
    );
    fields.showBlockButton.addEventListener('change', () =>
      save({ showBlockButton: fields.showBlockButton.checked })
    );
    fields.blockWithoutConfirm.addEventListener('change', () =>
      save({ blockWithoutConfirm: fields.blockWithoutConfirm.checked })
    );
    fields.logBlocked.addEventListener('change', () => save({ logBlocked: fields.logBlocked.checked }));
    fields.authorAllowlist.addEventListener('change', () => save({ authorAllowlist: readAllowlist() }));
    fields.mode.addEventListener('change', () => save({ mode: fields.mode.value }));
    fields.threshold.addEventListener('input', () => {
      thresholdValue.textContent = formatThreshold(fields.threshold.value);
    });
    fields.threshold.addEventListener('change', () =>
      save({ threshold: Number(fields.threshold.value) })
    );
  }

  function todayKey() {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function showStats(stats, dailyHidden = 0) {
    const today = dailyHidden ? ` Hôm nay đã thu gọn ${dailyHidden} bài trùng.` : '';
    statsNode.textContent = stats
      ? `Đã quét ${stats.scanned} bài, lọc ${stats.duplicates} bài trùng.${today}`
      : `Mở trang Facebook để xem thống kê.${today}`;
  }

  function loadStats() {
    chrome.storage.local.get(DAILY_STORAGE_KEY, (stored) => {
      const daily = stored[DAILY_STORAGE_KEY];
      const dailyHidden = daily && daily.date === todayKey() ? daily.hidden : 0;
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs && tabs[0];
        if (!tab || tab.id === undefined) return showStats(null, dailyHidden);
        chrome.tabs.sendMessage(tab.id, { type: 'getStats' }, (stats) => {
          showStats(chrome.runtime.lastError ? null : stats, dailyHidden);
        });
      });
    });
  }

  function blockedItem(entry) {
    const item = document.createElement('li');
    const when = new Date(entry.at).toLocaleDateString('vi-VN');
    if (FACEBOOK_URL.test(entry.profileUrl || '')) {
      const link = document.createElement('a');
      link.href = entry.profileUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = entry.name;
      item.append(link);
    } else {
      item.append(entry.name);
    }
    item.append(` · ${when}`);
    return item;
  }

  function renderBlocked(log) {
    const list = Array.isArray(log) ? log : [];
    document.getElementById('blockedCount').textContent = String(list.length);
    document.getElementById('blockedList').replaceChildren(...list.slice(0, BLOCKED_SHOWN).map(blockedItem));
  }

  function loadBlocked() {
    chrome.storage.local.get(BLOCKED_LOG_KEY, (stored) => renderBlocked(stored[BLOCKED_LOG_KEY]));
  }

  function showReport(text) {
    const report = document.getElementById('report');
    report.hidden = false;
    report.value = text;
    report.select();
    navigator.clipboard.writeText(text).catch(() => {});
  }

  function sendToTab(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (data) => {
        resolve(chrome.runtime.lastError ? null : data || null);
      });
    });
  }

  function runDiagnose() {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || tab.id === undefined) return showReport('Không tìm thấy tab đang mở.');

      const [posts, comments, auctions] = await Promise.all([
        sendToTab(tab.id, { type: 'diagnose' }),
        sendToTab(tab.id, { type: 'diagnoseComments' }),
        sendToTab(tab.id, { type: 'diagnoseAuctions' }),
      ]);
      if (!posts && !comments) {
        return showReport(
          'Content script chưa chạy trên tab này. Reload extension ở chrome://extensions rồi reload trang Facebook.'
        );
      }
      // comments = null nghĩa là tab đang chạy bản cũ (chưa nạp comment-block.js).
      showReport(JSON.stringify({ posts, comments, auctions }, null, 2));
    });
  }

  function clearSeen() {
    chrome.storage.local.set({ [SEEN_STORAGE_KEY]: [] }, () => {
      statsNode.textContent = 'Đã xóa dữ liệu đã nhớ. Reload trang Facebook để quét lại.';
    });
  }

  document.getElementById('diagnose').addEventListener('click', runDiagnose);
  document.getElementById('openAuctions').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  });
  document.getElementById('clearSeen').addEventListener('click', clearSeen);
  document.getElementById('clearBlocked').addEventListener('click', () => {
    chrome.storage.local.set({ [BLOCKED_LOG_KEY]: [] }, () => renderBlocked([]));
  });

  chrome.storage.sync.get(DEFAULTS, (stored) => {
    render({ ...DEFAULTS, ...stored });
    bindFields();
    loadStats();
    loadBlocked();
  });
})();
