'use strict';

// Điều phối giao diện: trạng thái hiển thị (trang, màn hình, tìm kiếm, bài đang chọn), vẽ lại khi dữ
// liệu đổi hoặc mỗi 30 giây (đếm ngược), và phím tắt.
(function (root) {
  const { h } = root.AppDom;
  const { AppViews: views, AppStore: store, AppSheets: sheets } = root;

  const TICK_MS = 30 * 1000;
  const ACCENT_DARK_TEXT_ABOVE = 0.72;
  const UI_KEY = 'ui-state';
  // notificationsSeenAt: lúc xem trang Thông báo gần nhất, để đếm thông báo chưa xem ở thanh bên.
  const PERSISTED = ['page', 'view', 'category', 'group', 'sort', 'notificationsSeenAt', 'historyMode', 'yahooSeries', 'yahooKinds', 'yahooSort', 'yahooDealsOnly', 'yahooSource', 'yahooWatchedOnly', 'salesFilter', 'salesSort', 'salesCategory', 'salesSeenAt', 'theme'];
  const DEFAULT_UI = { page: 'list', view: 'running', category: '', group: '', sort: 'deadline', query: '', minPrice: null, maxPrice: null, historyQuery: '', historyMode: 'sessions', historyGroup: '', historyBig: '', notificationsQuery: '', notificationsSeenAt: 0, selectedKey: null, peekKey: null, showText: false, yahooQuery: '', yahooSeries: '', yahooKinds: null, yahooSort: 'end', yahooSelectedId: null, yahooShowEnded: false, yahooDealsOnly: false, yahooSource: '', yahooWatchedOnly: false, salesFilter: 'worth', salesSort: 'newest', salesCategory: '', salesQuery: '', salesSeenAt: 0, saleKey: null, theme: '' };

  function loadUi() {
    try {
      const saved = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      const valid = views.VIEWS.some((view) => view.id === saved.view) && views.SORTS.includes(saved.sort) && views.CATEGORIES.includes(saved.category || '');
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
  let renderDeferred = false;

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
    if (ui.page === 'sales') return 'Kèo giá hời';
    if (ui.page === 'notifications') return 'Thông báo';
    if (ui.page === 'settings') return 'Cài đặt';
    if (ui.page === 'yahoo') return 'Săn robo';
    if (ui.group) {
      const group = views.groupCounts(store.state.records, scope, ui.category).find((item) => item.key === ui.group);
      return group ? group.name : ui.group;
    }
    const label = views.VIEWS.find((view) => view.id === ui.view).label;
    return ui.category === 'anime' ? `Mô hình anime · ${label}` : label;
  }

  function subtitleFor(items, scope) {
    if (ui.page === 'yahoo') return root.AppYahoo ? root.AppYahoo.subtitle({ state: store.state, items, now: scope.now }) : '';
    if (ui.page === 'history') return root.AppHistory.subtitle(store.state, ui.historyQuery);
    if (ui.page === 'sales') return root.AppSales.subtitle(store.state, ui);
    if (ui.page === 'notifications') return root.AppNotifications.subtitle(store.state, ui.notificationsQuery);
    if (ui.page === 'settings') return '';
    const soon = items.filter((record) => ['critical', 'soon', 'grace'].includes(views.statusOf(record, scope.now).kind)).length;
    const base = `${items.length} bài`;
    return ui.view === 'running' || ui.group ? `${base}${soon ? ` · ${soon} sắp kết thúc` : ''}` : base;
  }

  const isYahooPage = () => ui.page === 'yahoo' && Boolean(root.AppYahoo);

  function ctxFor(now) {
    const { state } = store;
    const scope = { now, settings: state.scanSettings, watch: state.watch, myBids: state.myBids, hiddenAuthors: state.hiddenAuthors };
    const items = ui.page === 'list' ? views.selectRecords(state.records, scope, ui) : isYahooPage() ? root.AppYahoo.rowsFor(state, ui, now) : [];
    // Món Yahoo đang chọn bị lọc khỏi danh sách thì bỏ chọn.
    if (isYahooPage() && ui.yahooSelectedId && !items.some((row) => row.item.id === ui.yahooSelectedId)) ui.yahooSelectedId = null;
    // Phiên đã xong đang xem ở ngăn chi tiết (từ Lịch sử giá hoặc mục phiên tương tự), không phụ thuộc bộ lọc.
    const peeked = (ui.peekKey && state.history[ui.peekKey]) || null;
    if (!peeked) ui.peekKey = null;
    // Bài đang chọn bị lọc khỏi danh sách (đổi màn hình, tìm kiếm) thì bỏ chọn.
    if (ui.selectedKey && !items.some((record) => record.key === ui.selectedKey)) ui.selectedKey = null;
    return {
      state,
      ui,
      now,
      scope,
      items,
      selected: ui.page === 'list' ? items.find((record) => record.key === ui.selectedKey) || null : null,
      peeked,
      yahooSelected: isYahooPage() ? items.find((row) => row.item.id === ui.yahooSelectedId) || null : null,
      store,
      sheets,
      go,
      patch,
      select,
      peek,
      showPost,
      toggleScan,
      scanWatched: () => startSweep({ force: true, watchedOnly: true }),
      fillGroupScan,
      showSweep: () => root.AppSweepSheet.open({ store, sheets }),
      reloadPost,
      startFinalScan,
      edit: (record) => root.AppEditSheet.open(record, { store, sheets }),
      bid: (record) => root.AppBidSheet.open(record, { store, sheets }),
      quickBid: (record, amount) => root.AppSocial.quickBid(record, amount, { store }),
      blockBidder: (record) => root.AppSocial.blockBidder(record),
      hideSeller: async (name) => {
        const ok = await sheets.confirmSheet({ title: `Ẩn ${name}?`, message: 'Mọi bài của người bán này sẽ không hiện nữa. Bỏ ẩn được ở Cài đặt.', confirmLabel: 'Ẩn' });
        if (ok) {
          await store.hideAuthor(name);
          sheets.toast(`Đã ẩn ${name}`);
        }
      },
    };
  }

  const RELOAD_FAILURES = {
    busy: 'Đang quét, đợi quét xong rồi tải lại bài này',
    'no-link': 'Bài này chưa có link, hãy quét nhóm hoặc nhập link trước',
    unknown: 'Không tìm thấy bài này',
  };

  async function startSweep(options) {
    const refusal = root.AppSweepSheet.refusalText(await store.startSweep(options));
    if (refusal) sheets.toast(refusal);
  }

  // Trả về null khi phải đăng nhập Facebook trước.
  async function startFinalScan() {
    if (!store.state.app.loggedIn || store.state.session) {
      await root.desktopApp.openLogin();
      return null;
    }
    return store.startFinalScan();
  }

  // Tải lại giá/hạn của đúng một bài (nút ⟳ ở dòng, chi tiết và menu chuột phải).
  async function reloadPost(record) {
    if (!store.state.app.loggedIn || store.state.session) return root.desktopApp.openLogin();
    if (store.state.sweep.running) return sheets.toast(RELOAD_FAILURES.busy);
    const reply = await store.reloadPost(record.key);
    if (!reply || !reply.ok) sheets.toast(root.AppSweepSheet.refusalText(reply) || RELOAD_FAILURES[reply && reply.reason] || 'Không tải lại được bài này');
    return undefined;
  }

  // Menu quét tuỳ chọn (bước, nhóm); đang xem một nhóm thì nhóm đó được tick sẵn.
  function fillGroupScan(popover) {
    root.AppGroupScanMenu.fill(popover, {
      store,
      preselected: ui.group ? [ui.group] : [],
      needsLogin: () => !store.state.app.loggedIn || Boolean(store.state.session),
    });
  }

  function toggleScan() {
    if (store.state.sweep.running) store.stopSweep();
    else if (!store.state.app.loggedIn || store.state.session) root.desktopApp.openLogin();
    else startSweep({ force: true });
  }

  function mountFrame(ctx) {
    const toolbar = root.AppToolbar.mount(ctx);
    const banner = h('div', { class: 'banner-slot' });
    let body;
    if (['list', 'history', 'sales'].includes(ctx.ui.page) || isYahooPage()) {
      const content = ['history', 'sales'].includes(ctx.ui.page) ? null : isYahooPage() ? root.AppYahoo.mountList() : root.AppList.mount();
      const listPane = h('section', { class: 'list-pane', 'aria-label': 'Danh sách' }, content);
      const detailPane = h('aside', { class: 'detail-pane', 'aria-label': 'Chi tiết' });
      body = h('div', { class: 'split' }, listPane, detailPane);
      frame = { page: ctx.ui.page, banner, body, listPane, detailPane };
    } else {
      body = h('div', { class: 'page-body' });
      frame = { page: ctx.ui.page, banner, body };
    }
    contentEl.replaceChildren(toolbar, banner, body);
    toolbar.classList.toggle('page-toolbar', ctx.ui.page !== 'list' && !isYahooPage());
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

  // Ngăn chi tiết của danh sách và lịch sử giá: phiên đang xem (đầy đủ nếu bài còn lưu, không thì chỉ số liệu
  // giá), không có thì bài đang chọn. Ngăn trượt ra/vào bằng CSS; lúc đóng giữ nội dung cũ để không nháy trống.
  function renderDetail(ctx) {
    const { peeked } = ctx;
    const record = peeked ? ctx.state.recordsByKey[root.AuctionHistory.recordKeyOf(peeked)] || null : ctx.selected;
    const shownKey = record ? record.key : peeked ? peeked.key : null;
    if (record) root.AppDetail.render(frame.detailPane, { ...ctx, selected: record });
    else if (peeked) root.AppHistory.renderEntry(frame.detailPane, ctx, peeked);
    frame.body.classList.toggle('has-detail', Boolean(shownKey));
  }

  function render({ force = false } = {}) {
    if (!store.state.ready) return;
    if (!force && isTypingInBody()) {
      renderDeferred = true;
      return;
    }
    renderDeferred = false;
    const now = Date.now();
    applyAccent(store.state.app.accent);
    root.AppTheme.apply(ui.theme);
    root.AppTheme.watchSweep(store.state);
    markNotificationsSeen();
    markSalesSeen();
    const ctx = ctxFor(now);
    root.AppSidebar.render(sidebarEl, ctx);
    const remounted = !frame || frame.page !== ui.page;
    if (remounted) mountFrame(ctx);
    root.AppToolbar.update({ ...ctx, titleText: titleFor(ctx.scope), subtitleText: subtitleFor(ctx.items, ctx.scope) });
    renderBanner(frame.banner);

    if (ui.page === 'list') {
      root.AppList.update(frame.listPane, ctx);
      root.AppTheme.updateHero(frame.listPane, ctx);
      renderDetail(ctx);
    } else if (ui.page === 'history') {
      root.AppHistory.render(frame.listPane, ctx);
      renderDetail(ctx);
    } else if (ui.page === 'sales') {
      root.AppSales.render(frame.listPane, ctx);
      root.AppSales.renderDetail(frame.detailPane, ctx);
    } else if (ui.page === 'notifications') {
      root.AppNotifications.render(frame.body, ctx);
    } else if (isYahooPage()) {
      root.AppYahoo.updateList(frame.listPane, ctx);
      root.AppYahooDetail.renderDetail(frame.detailPane, ctx);
      frame.body.classList.toggle('has-detail', Boolean(ctx.yahooSelected));
    } else {
      root.AppSettings.render(frame.body, ctx);
    }
    root.AppMotion.play(frame.body, ui);
    lastItems = ctx.items;
  }

  function go(target) {
    Object.assign(ui, { page: 'list', saleKey: null }, target);
    ui.selectedKey = null;
    ui.peekKey = null;
    persistUi();
    render({ force: true });
  }

  // keepFocus: sau khi vẽ lại trả con trỏ về ô tìm kiếm đang gõ.
  function patch(values, { keepFocus = false } = {}) {
    Object.assign(ui, values);
    if (PERSISTED.some((key) => key in values)) persistUi();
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
    ui.peekKey = null;
    render({ force: true });
  }

  // Xem một phiên đã xong ở ngăn chi tiết, giữ nguyên màn hình đang đứng.
  function peek(historyKey) {
    ui.peekKey = historyKey;
    render({ force: true });
  }

  // Mở một bài trong danh sách (từ trang Thông báo): bỏ mọi bộ lọc rồi chọn bài. Trả về false nếu
  // bài vẫn không hiện trong danh sách (vd. người bán đã bị ẩn) để bên gọi mở trên Facebook.
  function showPost(key) {
    const record = store.state.recordsByKey[key];
    go({ view: 'all', category: record && views.inCategory(record, 'anime') ? 'anime' : '', group: '', query: '', minPrice: null, maxPrice: null });
    select(key);
    return ui.selectedKey === key;
  }

  // Đang ở trang Thông báo thì mọi thông báo (kể cả cái vừa tới) coi như đã xem.
  function markNotificationsSeen() {
    const newest = store.state.notifications[0];
    if (ui.page !== 'notifications' || !newest || newest.at <= ui.notificationsSeenAt) return;
    ui.notificationsSeenAt = newest.at;
    persistUi();
  }

  // Đang ở trang Kèo giá hời thì mọi đánh giá (kể cả cái vừa tới) coi như đã xem.
  function markSalesSeen() {
    if (ui.page !== 'sales') return;
    const newest = Math.max(0, ...Object.values(store.state.saleAnalyses).map((analysis) => analysis.analyzedAt || 0));
    if (newest <= ui.salesSeenAt) return;
    ui.salesSeenAt = newest;
    persistUi();
  }

  function moveYahooSelection(step) {
    if (lastItems.length === 0) return;
    const ids = lastItems.map((row) => row.item.id);
    const index = ids.indexOf(ui.yahooSelectedId);
    const next = ids[Math.min(ids.length - 1, Math.max(0, index + step))];
    patch({ yahooSelectedId: next });
    const row = document.getElementById(`yrow-${next}`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  function moveSelection(step) {
    if (isYahooPage()) return moveYahooSelection(step);
    if (ui.page !== 'list' || lastItems.length === 0) return;
    const index = lastItems.findIndex((record) => record.key === ui.selectedKey);
    const next = lastItems[Math.min(lastItems.length - 1, Math.max(0, index + step))];
    select(next.key);
    const row = document.getElementById(`row-${next.key}`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  // Phím mũi tên đi mấy món. Danh sách dạng lưới: lên/xuống đi theo hàng, trái/phải đi từng món.
  function arrowStep(key) {
    if (document.documentElement.dataset.layout !== 'grid') return { ArrowUp: -1, ArrowDown: 1 }[key] || 0;
    const rows = [...contentEl.querySelectorAll('.photo-rows > .row')];
    const columns = rows.filter((row) => row.offsetTop === rows[0].offsetTop).length || 1;
    return { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 }[key] || 0;
  }

  function isEditable(node) {
    return Boolean(node) && (['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) || node.isContentEditable);
  }

  document.addEventListener('keydown', (event) => {
    if (document.querySelector('dialog[open]')) return;
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key === 'f') {
      event.preventDefault();
      if (ui.page !== 'list' && !isYahooPage()) go({ page: 'list' });
      root.AppToolbar.focusSearch();
    } else if (meta && event.key === 'r') {
      event.preventDefault();
      if (isYahooPage()) root.AppYahoo.toggleScan(ctxFor(Date.now()));
      else toggleScan();
    } else if (meta && event.key === ',') {
      event.preventDefault();
      go({ page: 'settings' });
    } else if (meta && /^[1-8]$/.test(event.key)) {
      event.preventDefault();
      go({ page: 'list', view: views.VIEWS[Number(event.key) - 1].id, category: '', group: '' });
    } else if (event.key === 'Escape' && isYahooPage()) {
      if (ui.yahooQuery && document.activeElement === document.querySelector('.search-input')) patch({ yahooQuery: '' });
      else if (ui.yahooSelectedId) patch({ yahooSelectedId: null });
    } else if (!isEditable(event.target) && isYahooPage() && event.key === 'Enter' && ui.yahooSelectedId) {
      const row = lastItems.find((item) => item.item.id === ui.yahooSelectedId);
      if (row) root.desktopApp.openExternal(row.item.url);
    } else if (event.key === 'Escape' && ui.page === 'sales') {
      if (ui.saleKey) patch({ saleKey: null });
    } else if (event.key === 'Escape') {
      if (ui.query && document.activeElement === document.querySelector('.search-input')) patch({ query: '' });
      else if (ui.selectedKey || ui.peekKey) select(null);
    } else if (!isEditable(event.target) && arrowStep(event.key) !== 0) {
      event.preventDefault();
      moveSelection(arrowStep(event.key));
    }
  });

  // Rời ô nhập thì vẽ lại phần đã bị hoãn.
  // Rời ô nhập thì vẽ lại phần đã bị hoãn (chỉ khi có), tránh vẽ lại mỗi lần focus đổi.
  document.addEventListener('focusout', () => {
    if (renderDeferred) setTimeout(() => render(), 0);
  });

  // Đường kẻ dưới thanh công cụ chỉ hiện khi nội dung đã cuộn xuống dưới nó (như Mail, Notes).
  contentEl.addEventListener(
    'scroll',
    (event) => {
      const toolbar = contentEl.querySelector('.toolbar');
      if (toolbar && event.target.classList && event.target.classList.contains('list-scroll')) toolbar.classList.toggle('is-scrolled', event.target.scrollTop > 0);
    },
    true
  );

  // Phím Back của Android: đóng lớp trên cùng (hộp thoại, ngăn kéo, popover, chi tiết, trang con); true nếu đã xử lý.
  root.AppBack = () => {
    const dialog = [...document.querySelectorAll('dialog[open]')].pop();
    if (dialog) {
      dialog.close();
      return true;
    }
    if (root.AppMobile && root.AppMobile.isDrawerOpen()) {
      root.AppMobile.closeDrawer();
      return true;
    }
    const popover = document.querySelector('.popover:popover-open');
    if (popover) {
      popover.hidePopover();
      return true;
    }
    if (ui.selectedKey || ui.peekKey) {
      select(null);
      return true;
    }
    if (ui.page === 'sales' && ui.saleKey) {
      patch({ saleKey: null });
      return true;
    }
    if (ui.page !== 'list') {
      go({ page: 'list' });
      return true;
    }
    return false;
  };

  store.subscribe(() => render());
  setInterval(() => render(), TICK_MS);
  store.load().catch((error) => {
    contentEl.replaceChildren(h('div', { class: 'empty' }, h('h2', { text: 'Không đọc được dữ liệu' }), h('p', { class: 'secondary', text: error.message })));
  });
})(globalThis);
