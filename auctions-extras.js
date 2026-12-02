(function () {
  'use strict';

  // Phần mở rộng của trang danh sách đấu giá: lọc/tìm, theo dõi bài, ẩn người bán, lịch sử giá,
  // từ khoá + nhắc giờ + quét nền, sao lưu/khôi phục và cảnh báo bộ đọc hỏng.
  // auctions.js gọi sang qua globalThis.AuctionsExtras; module này gọi lại AuctionsPage.render.
  const { filterRecords, groupOptions, authorId } = globalThis.AuctionFilter;
  const { findSimilar } = globalThis.AuctionHistory;
  const { matchedKeywords, readAlertSettings, cleanKeywords, healthVerdict } = globalThis.AuctionAlerts;
  const { buildBackup, parseBackup, LOCAL_KEYS, SYNC_KEYS } = globalThis.AuctionBackup;
  const { parseAmount, highestPrice } = globalThis.AuctionCore;

  const WATCH_KEY = 'auctionWatch';
  const HIDDEN_KEY = 'auctionHiddenAuthors';
  const HISTORY_KEY = 'auctionHistory';
  const HEALTH_KEY = 'auctionHealth';
  const SETTING_KEYS = ['auctionReminders', 'auctionBackgroundSweep', 'auctionKeywords'];
  // Giá trị khi khoá bị xoá khỏi storage (vd. bấm "Xóa hết" hoặc khôi phục thiếu mục).
  const EMPTY_VALUES = { [WATCH_KEY]: {}, [HIDDEN_KEY]: [], [HISTORY_KEY]: {}, [HEALTH_KEY]: [] };
  const HISTORY_ROWS_SHOWN = 50;
  const FACEBOOK_URL = /^https:\/\/(?:www|web)\.facebook\.com\//;

  const byId = (id) => document.getElementById(id);
  const nodes = {
    query: byId('filterQuery'),
    min: byId('filterMin'),
    max: byId('filterMax'),
    group: byId('filterGroup'),
    onlyWatched: byId('onlyWatched'),
    summary: byId('filterSummary'),
    hiddenBox: byId('hiddenAuthorsBox'),
    hiddenList: byId('hiddenAuthors'),
    reminders: byId('reminders'),
    backgroundSweep: byId('backgroundSweep'),
    keywords: byId('keywordsInput'),
    health: byId('healthBanner'),
    historyCount: byId('historyCount'),
    historyRows: byId('historyRows'),
    backupStatus: byId('backupStatus'),
    backupFile: byId('backupFile'),
  };

  const moneyFormat = new Intl.NumberFormat('vi-VN');
  const dateFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  let watch = {};
  let hiddenAuthors = [];
  let history = {};
  let alertSettings = readAlertSettings({});
  let renderedGroupsSignature = null;
  let similarCache = new Map();
  const filters = { query: '', minPrice: null, maxPrice: null, group: '', onlyWatched: false };

  const formatMoney = (value) => `${moneyFormat.format(value)} ₫`;

  function rerender() {
    if (globalThis.AuctionsPage) globalThis.AuctionsPage.render();
  }

  function sub(text, className) {
    const span = document.createElement('span');
    span.className = className ? `sub ${className}` : 'sub';
    span.textContent = text;
    return span;
  }

  function readLocal(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (stored) => resolve(chrome.runtime.lastError ? {} : stored));
    });
  }

  function readSync(keys) {
    return new Promise((resolve) => {
      chrome.storage.sync.get(keys, (stored) => resolve(chrome.runtime.lastError ? {} : stored));
    });
  }

  // ---- Lọc / tìm ----

  // Ô giá để trống = không giới hạn; có chữ mà không hiểu thì đánh dấu lỗi và bỏ qua giới hạn đó.
  function readPriceInput(input) {
    const text = input.value.trim();
    const amount = text ? parseAmount(text) : null;
    input.setAttribute('aria-invalid', String(Boolean(text) && amount === null));
    return amount;
  }

  function readFilters() {
    filters.query = nodes.query.value;
    filters.minPrice = readPriceInput(nodes.min);
    filters.maxPrice = readPriceInput(nodes.max);
    filters.group = nodes.group.value;
    filters.onlyWatched = nodes.onlyWatched.checked;
    rerender();
    renderHistory();
  }

  function isFiltering() {
    return Boolean(
      filters.query.trim() || filters.minPrice !== null || filters.maxPrice !== null || filters.group || filters.onlyWatched
    );
  }

  function updateGroupOptions(records) {
    const options = groupOptions(records);
    const signature = options.map((option) => `${option.key}=${option.name}`).join('|');
    if (signature === renderedGroupsSignature) return;
    renderedGroupsSignature = signature;
    const all = new Option('Tất cả nhóm', '');
    nodes.group.replaceChildren(all, ...options.map((option) => new Option(option.name, option.key)));
    nodes.group.value = options.some((option) => option.key === filters.group) ? filters.group : '';
  }

  function filter(records) {
    updateGroupOptions(records);
    const visible = filterRecords(records, filters, { watch, hiddenAuthors });
    const hiddenCount = hiddenAuthors.length;
    nodes.summary.textContent =
      isFiltering() || hiddenCount
        ? `Đang hiện ${visible.length}/${records.length} bài${hiddenCount ? ` (đã ẩn ${hiddenCount} người bán)` : ''}`
        : '';
    return visible;
  }

  // ---- Theo dõi bài ----

  function toggleWatch(record) {
    readLocal(WATCH_KEY).then((stored) => {
      const next = { ...(stored[WATCH_KEY] || {}) };
      if (next[record.key]) delete next[record.key];
      // Ghi giá hiện tại để chỉ báo khi có người trả cao hơn giá lúc bắt đầu theo dõi.
      else next[record.key] = { addedAt: Date.now(), lastPrice: highestPrice(record) || 0 };
      chrome.storage.local.set({ [WATCH_KEY]: next });
    });
  }

  function watchButton(record) {
    const button = document.createElement('button');
    const isWatched = Boolean(watch[record.key]);
    button.type = 'button';
    button.className = 'watch-toggle';
    button.setAttribute('aria-pressed', String(isWatched));
    button.textContent = isWatched ? '★ Đang theo dõi' : '☆ Theo dõi';
    button.addEventListener('click', () => toggleWatch(record));
    return button;
  }

  // ---- Người bán bị ẩn ----

  function saveHiddenAuthors(list) {
    chrome.storage.local.set({ [HIDDEN_KEY]: list });
  }

  function hideAuthorButton(record) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hide-author';
    button.textContent = 'Ẩn người bán';
    button.title = `Ẩn mọi bài của ${record.authorName}`;
    button.addEventListener('click', () => {
      if (!hiddenAuthors.some((name) => authorId(name) === authorId(record.authorName))) {
        saveHiddenAuthors([...hiddenAuthors, record.authorName]);
      }
    });
    return button;
  }

  function renderHiddenAuthors() {
    nodes.hiddenBox.hidden = hiddenAuthors.length === 0;
    nodes.hiddenList.replaceChildren(
      ...hiddenAuthors.map((name) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.textContent = `${name} ✕`;
        chip.title = 'Hiện lại bài của người này';
        chip.addEventListener('click', () => saveHiddenAuthors(hiddenAuthors.filter((item) => item !== name)));
        return chip;
      })
    );
  }

  function actionButtons(record) {
    return [watchButton(record), ...(record.authorName ? [hideAuthorButton(record)] : [])];
  }

  // ---- Gợi ý từ lịch sử và từ khoá ----

  function similarNote(record) {
    if (!similarCache.has(record.key)) similarCache.set(record.key, findSimilar(history, record));
    const similar = similarCache.get(record.key);
    if (!similar) return null;
    return sub(
      `Phiên tương tự đã xong: ${similar.count} (lần cuối ${formatMoney(similar.last.price)}, giữa ${formatMoney(similar.median)})`,
      'history-hint'
    );
  }

  function decorateRow(tr, record) {
    const hits = matchedKeywords(record, alertSettings.keywords);
    if (hits.length === 0) return;
    tr.classList.add('keyword-match');
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = `Khớp: ${hits.join(', ')}`;
    const product = tr.querySelector('td.product');
    if (product) product.append(document.createElement('br'), badge);
  }

  // ---- Lịch sử giá ----

  function historyRow(entry) {
    const tr = document.createElement('tr');
    const when = document.createElement('td');
    when.textContent = dateFormat.format(entry.endedAt);
    const price = document.createElement('td');
    price.textContent = formatMoney(entry.price);
    if (entry.boughtOut) price.append(sub('Mua đứt'));
    const product = document.createElement('td');
    if (FACEBOOK_URL.test(entry.url || '')) {
      const link = document.createElement('a');
      link.href = entry.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = entry.product;
      product.append(link);
    } else {
      product.textContent = entry.product;
    }
    const group = document.createElement('td');
    group.textContent = entry.groupName;
    tr.append(when, price, product, group);
    return tr;
  }

  function renderHistory() {
    const all = Object.values(history).sort((a, b) => b.endedAt - a.endedAt);
    const matching = filterRecords(all, { query: filters.query });
    nodes.historyCount.textContent = matching.length === all.length ? String(all.length) : `${matching.length}/${all.length}`;
    nodes.historyRows.replaceChildren(...matching.slice(0, HISTORY_ROWS_SHOWN).map(historyRow));
  }

  // ---- Cảnh báo bộ đọc ----

  function renderHealth(health) {
    const verdict = healthVerdict(health || []);
    nodes.health.hidden = !verdict;
    nodes.health.textContent = verdict || '';
  }

  // ---- Cài đặt nhắc / quét nền / từ khoá ----

  function renderAlertSettings() {
    nodes.reminders.value = alertSettings.reminders;
    nodes.backgroundSweep.value = alertSettings.backgroundSweep;
    nodes.keywords.value = alertSettings.keywords.join('\n');
  }

  function applyAlertSettings(stored) {
    alertSettings = readAlertSettings(stored);
    renderAlertSettings();
    rerender();
  }

  nodes.reminders.addEventListener('change', () => chrome.storage.sync.set({ auctionReminders: nodes.reminders.value }));
  nodes.backgroundSweep.addEventListener('change', () =>
    chrome.storage.sync.set({ auctionBackgroundSweep: nodes.backgroundSweep.value })
  );
  byId('saveKeywords').addEventListener('click', () => {
    chrome.storage.sync.set({ auctionKeywords: cleanKeywords(nodes.keywords.value.split('\n')) });
  });

  // ---- Sao lưu / khôi phục ----

  function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  async function exportBackup() {
    const [local, sync] = await Promise.all([readLocal(LOCAL_KEYS), readSync(SYNC_KEYS)]);
    const now = Date.now();
    downloadJson(buildBackup(local, sync, now), `dau-gia-sao-luu-${new Date(now).toISOString().slice(0, 10)}.json`);
    nodes.backupStatus.textContent = 'Đã tạo file sao lưu.';
  }

  async function importBackup(file) {
    const result = parseBackup(await file.text());
    if (!result.ok) {
      nodes.backupStatus.textContent = `Không khôi phục được: ${result.error}`;
      return;
    }
    const names = [...Object.keys(result.local), ...Object.keys(result.sync)].join(', ');
    if (!window.confirm(`Khôi phục sẽ ghi đè các mục: ${names}. Tiếp tục?`)) return;
    await Promise.all([chrome.storage.local.set(result.local), chrome.storage.sync.set(result.sync)]);
    const skipped = result.problems.length ? ` (${result.problems.join('; ')})` : '';
    nodes.backupStatus.textContent = `Đã khôi phục ${names}${skipped}.`;
  }

  byId('backupExport').addEventListener('click', exportBackup);
  byId('backupImport').addEventListener('click', () => nodes.backupFile.click());
  nodes.backupFile.addEventListener('change', () => {
    const [file] = nodes.backupFile.files;
    nodes.backupFile.value = '';
    if (file) importBackup(file);
  });

  // ---- Nạp dữ liệu và theo dõi thay đổi ----

  function applyLocal(stored) {
    if (stored[WATCH_KEY] !== undefined) watch = stored[WATCH_KEY] || {};
    if (stored[HIDDEN_KEY] !== undefined) hiddenAuthors = stored[HIDDEN_KEY] || [];
    if (stored[HISTORY_KEY] !== undefined) {
      history = stored[HISTORY_KEY] || {};
      similarCache = new Map();
    }
    if (stored[HEALTH_KEY] !== undefined) renderHealth(stored[HEALTH_KEY]);
    renderHiddenAuthors();
    renderHistory();
    rerender();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') {
      const updates = Object.fromEntries(
        [WATCH_KEY, HIDDEN_KEY, HISTORY_KEY, HEALTH_KEY]
          .filter((key) => changes[key])
          .map((key) => [key, changes[key].newValue || EMPTY_VALUES[key]])
      );
      if (Object.keys(updates).length > 0) applyLocal(updates);
    }
    if (area === 'sync' && SETTING_KEYS.some((key) => changes[key])) {
      readSync(SETTING_KEYS).then(applyAlertSettings);
    }
  });

  [nodes.query, nodes.min, nodes.max].forEach((node) => node.addEventListener('input', readFilters));
  nodes.group.addEventListener('change', readFilters);
  nodes.onlyWatched.addEventListener('change', readFilters);

  readLocal([WATCH_KEY, HIDDEN_KEY, HISTORY_KEY, HEALTH_KEY]).then(applyLocal);
  readSync(SETTING_KEYS).then(applyAlertSettings);

  globalThis.AuctionsExtras = { filter, decorateRow, actionButtons, similarNote };
})();
