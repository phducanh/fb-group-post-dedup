'use strict';

// Thanh bên kiểu Finder/Mail: các màn hình, nhóm, và trạng thái quét ở chân.
(function (root) {
  const { h, icon, swapIfChanged, reconcile, activate } = root.AppDom;
  const { formatAgo } = root.AppFormat;

  // Số thông báo chưa xem; không có thì ẩn số đếm.
  function unreadCount(state, ui) {
    const unread = root.AuctionAlerts.unreadNotifications(state.notifications, ui.notificationsSeenAt);
    return unread > 0 ? unread : undefined;
  }

  function yahooLiveCount(state, now) {
    const live = state.yahoo.items.filter((item) => !item.ended && (item.source ? item.source !== 'yahoo' || item.endTime > now : item.endTime > now) && ['robo', 'mecha', 'part'].includes(item.kind)).length;
    return live > 0 ? live : undefined;
  }

  const SWEEP_OUTCOMES = { stopped: 'Đã dừng quét', offline: 'Dừng quét vì mất mạng', blocked: 'Dừng: Facebook cảnh báo', limited: 'Quét chưa hết lượt' };
  const VIEW_ICONS = { running: 'bolt', soon: 'clock', watched: 'star', mine: 'person', unknown: 'help', recent: 'hourglass', ended: 'done', all: 'list' };

  function item({ focusId, iconName, label, count, active, onClick }) {
    return h(
      'button',
      { type: 'button', class: 'side-item', 'aria-current': active ? 'page' : null, dataset: { focusId, key: focusId }, ...activate(onClick) },
      icon(iconName, 17),
      h('span', { class: 'side-label', text: label }),
      count === undefined ? null : h('span', { class: 'side-count', text: String(count) })
    );
  }

  function section(title, items, extra = {}) {
    return h('div', { class: 'side-section', ...extra }, h('h2', { class: 'side-heading', text: title }), items);
  }

  function statusCard(ctx) {
    const { state, now, go } = ctx;
    if (state.session) {
      const checkpoint = state.session.status === 'checkpoint';
      return h(
        'button',
        { type: 'button', class: 'side-status danger', ...activate(() => root.desktopApp.openLogin()) },
        h('span', { class: 'status-dot' }),
        h('span', { class: 'status-text' }, h('strong', { text: checkpoint ? 'Facebook yêu cầu xác minh' : 'Cần đăng nhập lại Facebook' }), h('small', { text: 'Bấm để xử lý' }))
      );
    }
    if (!state.app.loggedIn) {
      return h(
        'button',
        { type: 'button', class: 'side-status warn', ...activate(() => root.desktopApp.openLogin()) },
        h('span', { class: 'status-dot' }),
        h('span', { class: 'status-text' }, h('strong', { text: 'Chưa đăng nhập Facebook' }), h('small', { text: 'Bấm để đăng nhập' }))
      );
    }
    // Bấm vào ô trạng thái quét (đang quét hoặc đã xong) để mở popup chi tiết.
    const showSweep = { type: 'button', title: 'Xem chi tiết lượt quét', ...activate(ctx.showSweep) };
    if (state.sweep.running) {
      return h(
        'button',
        { class: 'side-status busy', 'aria-live': 'polite', ...showSweep },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        h('span', { class: 'status-text' }, h('strong', { text: 'Đang quét…' }), h('small', { text: state.sweep.phase || 'Đang mở Facebook' }))
      );
    }
    const finished = state.sweep.finishedAt;
    const title = !finished ? 'Chưa quét lần nào' : SWEEP_OUTCOMES[state.sweep.result] || 'Quét xong';
    return h(
      'button',
      { class: 'side-status', 'aria-live': 'polite', ...showSweep },
      h('span', { class: 'status-dot ok' }),
      h('span', { class: 'status-text' }, h('strong', { text: title }), h('small', { text: finished ? formatAgo(now - finished) : 'Bấm Quét để bắt đầu' }))
    );
  }

  // Khung thanh bên dựng một lần; mỗi lần vẽ chỉ cập nhật các mục theo khoá để giữ nguyên phần tử đang có.
  let frame = null;

  function build(container) {
    const views = h('div', { class: 'side-items' });
    const groups = h('div', { class: 'side-items' });
    const anime = h('div', { class: 'side-items' });
    const other = h('div', { class: 'side-items' });
    const groupSection = section('Nhóm', groups);
    const status = h('div', { class: 'side-status-slot' });
    // Chỉ hiện ở các giao diện thay thế (themes/sidebar.css), nằm cạnh nút đóng/thu nhỏ của cửa sổ.
    const brand = h('div', { class: 'side-brand', 'aria-hidden': 'true' }, h('i'), h('span', { text: 'BidWatch' }));
    container.replaceChildren(brand, h('div', { class: 'side-scroll' }, section('Phiên đấu giá', views), groupSection, section('Mô hình anime', anime), section('Khác', other)), status);
    frame = { views, groups, groupSection, anime, other, status };
  }

  function render(container, ctx) {
    const { state, ui, go } = ctx;
    if (!frame || !container.contains(frame.views)) build(container);
    const counts = root.AppViews.viewCounts(state.records, ctx.scope);
    const groups = root.AppViews.groupCounts(state.records, ctx.scope);
    const animeCounts = root.AppViews.viewCounts(state.records, ctx.scope, 'anime');
    const onList = ui.page === 'list';
    const onAnime = onList && ui.category === 'anime';
    const active = document.activeElement;
    const focusId = active && active.dataset ? active.dataset.focusId : '';

    reconcile(
      frame.views,
      root.AppViews.VIEWS.map((view) =>
        item({
          focusId: `view-${view.id}`,
          iconName: VIEW_ICONS[view.id],
          label: view.label,
          count: counts[view.id],
          active: onList && !onAnime && !ui.group && ui.view === view.id,
          onClick: () => go({ page: 'list', view: view.id, category: '', group: '' }),
        })
      )
    );
    frame.groupSection.hidden = groups.length === 0;
    reconcile(
      frame.groups,
      groups.map((group) =>
        item({
          focusId: `group-${group.key}`,
          iconName: 'group',
          label: group.name,
          count: group.count,
          active: onList && !onAnime && ui.group === group.key,
          onClick: () => go({ page: 'list', view: 'all', category: '', group: group.key }),
        })
      )
    );
    // Tab riêng cho nhóm đấu giá mô hình anime: bài các nhóm này không hiện ở các màn hình phía trên.
    reconcile(
      frame.anime,
      root.AppViews.VIEWS.filter((view) => root.AppViews.ANIME_VIEWS.includes(view.id)).map((view) =>
        item({
          focusId: `anime-${view.id}`,
          iconName: VIEW_ICONS[view.id],
          label: view.label,
          count: animeCounts[view.id],
          active: onAnime && !ui.group && ui.view === view.id,
          onClick: () => go({ page: 'list', view: view.id, category: 'anime', group: '' }),
        })
      )
    );
    // Chế độ Yahoo Auction chỉ có ở app desktop (cần tiến trình chính để tải trang Yahoo).
    const yahoo = root.desktopApp.yahooScan
      ? item({ focusId: 'page-yahoo', iconName: 'search', label: 'Săn robo', count: yahooLiveCount(state, ctx.now), active: ui.page === 'yahoo', onClick: () => go({ page: 'yahoo' }) })
      : null;
    reconcile(frame.other, [
      ...(yahoo ? [yahoo] : []),
      item({ focusId: 'page-sales', iconName: 'tag', label: 'Kèo giá hời', count: root.AppSales.unseenCount(state, ui), active: ui.page === 'sales', onClick: () => go({ page: 'sales' }) }),
      item({ focusId: 'page-history', iconName: 'chart', label: 'Lịch sử giá', count: Object.keys(state.history).length, active: ui.page === 'history', onClick: () => go({ page: 'history' }) }),
      item({
        focusId: 'page-notifications',
        iconName: 'bell',
        label: 'Thông báo',
        count: unreadCount(state, ui),
        active: ui.page === 'notifications',
        onClick: () => go({ page: 'notifications' }),
      }),
      item({ focusId: 'page-settings', iconName: 'sliders', label: 'Cài đặt', active: ui.page === 'settings', onClick: () => go({ page: 'settings' }) }),
    ]);
    swapIfChanged(frame.status, [statusCard(ctx)]);

    // Mục đang có focus bị thay bằng bản mới thì trả focus về.
    if (focusId && !(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.focusId)) {
      const again = container.querySelector(`[data-focus-id="${focusId}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  root.AppSidebar = { render };
})(globalThis);
