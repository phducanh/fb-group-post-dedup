'use strict';

// Điều phối giao diện: trạng thái hiển thị (trang, màn hình, tìm kiếm, bài đang chọn), vẽ lại khi dữ
// liệu đổi hoặc mỗi 30 giây (đếm ngược), và phím tắt.
(function (root) {
  const { h } = root.AppDom;
  const { AppViews: views, AppStore: store, AppSheets: sheets } = root;

  const TICK_MS = 30 * 1000;
  const ACCENT_DARK_TEXT_ABOVE = 0.72;
  const UI_KEY = 'ui-state';
  const PERSISTED = ['page', 'view', 'group', 'sort'];
  const DEFAULT_UI = { page: 'list', view: 'running', group: '', sort: 'deadline', query: '', minPrice: null, maxPrice: null, historyQuery: '', selectedKey: null, showText: false };

  function loadUi() {
    try {
      const saved = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      const valid = views.VIEWS.some((view) => view.id === saved.view) && views.SORTS.includes(saved.sort);
      return { ...DEFAULT_UI, ...(valid ? Object.fromEntries(PERSISTED.map((key) => [key, saved[key]]).filter(([, value]) => value !== undefined)) : {}) };
    } catch (_error) {
      return { ...DEFAULT_UI };
    }
  }

  // ?plain=1 (ảnh chụp thử): không dùng nền mờ của cửa sổ.
  if (new URLSearchParams(location.search).has('plain')) document.body.classList.add('no-vibrancy');

  const ui = loadUi();
  const sidebarEl = document.getElementById('sidebar');
  const contentEl = document.getElementById('content');
  let frame = null;
  let lastItems = [];
  let appliedAccent = '';

  // Màu nhấn theo hệ thống; chữ trên nền nhấn đổi trắng/đen theo độ sáng để luôn đọc được.
  function applyAccent(accent) {
    if (!/^#[0-9a-f]{6}$/i.test(accent) || accent === appliedAccent) return;
    appliedAccent = accent;
    const [red, green, blue] = [1, 3, 5].map((index) => parseInt(accent.slice(index, index + 2), 16));
    const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
    const style = document.documentElement.style;
    style.setProperty('--accent', accent);
    style.setProperty('--on-accent', luminance > ACCENT_DARK_TEXT_ABOVE ? '#000' : '#fff');
  }

  function persistUi() {
    localStorage.setItem(UI_KEY, JSON.stringify(Object.fromEntries(PERSISTED.map((key) => [key, ui[key]]))));
  }

  function titleFor(scope) {
    if (ui.page === 'history') return 'Lịch sử giá';
    if (ui.page === 'settings') return 'Cài đặt';
    if (ui.group) {
      const group = views.groupCounts(store.state.records, scope).find((item) => item.key === ui.group);
      return group ? group.name : ui.group;
    }
    return views.VIEWS.find((view) => view.id === ui.view).label;
  }

  function subtitleFor(items, scope) {
    if (ui.page === 'history') return root.AppHistory.subtitle(store.state, ui.historyQuery);
    if (ui.page === 'settings') return '';
    const soon = items.filter((record) => ['critical', 'soon', 'grace'].includes(views.statusOf(record, scope.now).kind)).length;
    const base = `${items.length} bài`;
    return ui.view === 'running' || ui.group ? `${base}${soon ? ` · ${soon} sắp kết thúc` : ''}` : base;
  }

  function ctxFor(now) {
    const { state } = store;
    const scope = { now, settings: state.scanSettings, watch: state.watch, hiddenAuthors: state.hiddenAuthors };
    const items = ui.page === 'list' ? views.selectRecords(state.records, scope, ui) : [];
    // Bài đang chọn bị lọc khỏi danh sách (đổi màn hình, tìm kiếm) thì bỏ chọn.
    if (ui.selectedKey && !items.some((record) => record.key === ui.selectedKey)) ui.selectedKey = null;
    return {
      state,
      ui,
      now,
      scope,
      items,
      selected: items.find((record) => record.key === ui.selectedKey) || null,
      store,
      sheets,
      go,
      patch,
      select,
      toggleScan,
      scanWatched: () => store.startSweep({ force: true, watchedOnly: true }),
      edit: (record) => root.AppEditSheet.open(record, { store, sheets }),
      hideSeller: async (name) => {
        const ok = await sheets.confirmSheet({ title: `Ẩn ${name}?`, message: 'Mọi bài của người bán này sẽ không hiện nữa. Bỏ ẩn được ở Cài đặt.', confirmLabel: 'Ẩn' });
        if (ok) {
          await store.hideAuthor(name);
          sheets.toast(`Đã ẩn ${name}`);
        }
      },
    };
  }

  function toggleScan() {
    if (store.state.sweep.running) store.stopSweep();
    else if (!store.state.app.loggedIn) go({ page: 'settings' });
    else store.startSweep({ force: true });
  }

  function mountFrame(ctx) {
    const toolbar = root.AppToolbar.mount(ctx);
    const banner = h('div', { class: 'banner-slot' });
    let body;
    if (ctx.ui.page === 'list') {
      const listPane = h('section', { class: 'list-pane', 'aria-label': 'Danh sách' }, root.AppList.mount());
      const detailPane = h('aside', { class: 'detail-pane', 'aria-label': 'Chi tiết' });
      body = h('div', { class: 'split' }, listPane, detailPane);
      frame = { page: 'list', banner, body, listPane, detailPane };
    } else {
      body = h('div', { class: 'page-body' });
      frame = { page: ctx.ui.page, banner, body };
    }
    contentEl.replaceChildren(toolbar, banner, body);
  }

  function renderBanner(container) {
    const verdict = store.verdict();
    container.replaceChildren(verdict ? h('div', { class: 'banner danger', role: 'alert' }, h('strong', { text: 'Bộ đọc có thể đã hỏng. ' }), verdict) : '');
  }

  // Đang gõ trong ô nhập của trang cài đặt/lịch sử thì chưa vẽ lại để không mất con trỏ.
  function isTypingInBody() {
    const active = document.activeElement;
    return Boolean(active && frame && frame.page !== 'list' && frame.body.contains(active) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) && active.type !== 'checkbox');
  }

  function render({ force = false } = {}) {
    if (!store.state.ready) return;
    if (!force && isTypingInBody()) return;
    const now = Date.now();
    applyAccent(store.state.app.accent);
    const ctx = ctxFor(now);
    root.AppSidebar.render(sidebarEl, ctx);
    if (!frame || frame.page !== ui.page) mountFrame(ctx);
    root.AppToolbar.update({ ...ctx, titleText: titleFor(ctx.scope), subtitleText: subtitleFor(ctx.items, ctx.scope) });
    renderBanner(frame.banner);

    if (ui.page === 'list') {
      root.AppList.update(frame.listPane, ctx);
      root.AppDetail.render(frame.detailPane, ctx);
      frame.detailPane.hidden = !ctx.selected;
      frame.body.classList.toggle('has-detail', Boolean(ctx.selected));
    } else if (ui.page === 'history') {
      root.AppHistory.render(frame.body, ctx);
    } else {
      root.AppSettings.render(frame.body, ctx);
    }
    lastItems = ctx.items;
  }

  function go(target) {
    Object.assign(ui, { page: 'list' }, target);
    ui.selectedKey = null;
    persistUi();
    render({ force: true });
  }

  // keepFocus: sau khi vẽ lại trả con trỏ về ô tìm kiếm đang gõ.
  function patch(values, { keepFocus = false } = {}) {
    Object.assign(ui, values);
    if (values.sort) persistUi();
    render({ force: true });
    if (keepFocus) {
      const input = contentEl.querySelector('.page-search input');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }

  function select(key) {
    ui.selectedKey = key;
    render({ force: true });
  }

  function moveSelection(step) {
    if (ui.page !== 'list' || lastItems.length === 0) return;
    const index = lastItems.findIndex((record) => record.key === ui.selectedKey);
    const next = lastItems[Math.min(lastItems.length - 1, Math.max(0, index + step))];
    select(next.key);
    const row = document.getElementById(`row-${next.key}`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  function isEditable(node) {
    return Boolean(node) && (['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) || node.isContentEditable);
  }

  document.addEventListener('keydown', (event) => {
    if (document.getElementById('sheet').open) return;
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key === 'f') {
      event.preventDefault();
      if (ui.page !== 'list') go({ page: 'list' });
      root.AppToolbar.focusSearch();
    } else if (meta && event.key === 'r') {
      event.preventDefault();
      toggleScan();
    } else if (meta && event.key === ',') {
      event.preventDefault();
      go({ page: 'settings' });
    } else if (meta && /^[1-6]$/.test(event.key)) {
      event.preventDefault();
      go({ page: 'list', view: views.VIEWS[Number(event.key) - 1].id, group: '' });
    } else if (event.key === 'Escape') {
      if (ui.query && document.activeElement === document.querySelector('.search-input')) patch({ query: '' });
      else if (ui.selectedKey) select(null);
    } else if (!isEditable(event.target) && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      moveSelection(event.key === 'ArrowDown' ? 1 : -1);
    }
  });

  // Rời ô nhập thì vẽ lại phần đã bị hoãn.
  document.addEventListener('focusout', () => setTimeout(() => render(), 0));

  store.subscribe(() => render());
  setInterval(() => render(), TICK_MS);
  store.load().catch((error) => {
    contentEl.replaceChildren(h('div', { class: 'empty' }, h('h2', { text: 'Không đọc được dữ liệu' }), h('p', { class: 'secondary', text: error.message })));
  });
})(globalThis);
