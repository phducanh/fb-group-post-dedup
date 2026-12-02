'use strict';

// Thanh bên kiểu Finder/Mail: các màn hình, nhóm, và trạng thái quét ở chân.
(function (root) {
  const { h, icon } = root.AppDom;
  const { formatAgo } = root.AppFormat;

  const VIEW_ICONS = { running: 'bolt', soon: 'clock', watched: 'star', unknown: 'help', ended: 'done', all: 'list' };

  function item({ focusId, iconName, label, count, active, onClick }) {
    return h(
      'button',
      { type: 'button', class: 'side-item', 'aria-current': active ? 'page' : null, dataset: { focusId }, onClick },
      icon(iconName, 17),
      h('span', { class: 'side-label', text: label }),
      count === undefined ? null : h('span', { class: 'side-count', text: String(count) })
    );
  }

  function section(title, ...children) {
    return h('div', { class: 'side-section' }, title ? h('h2', { class: 'side-heading', text: title }) : null, ...children);
  }

  function statusCard(ctx) {
    const { state, now, go } = ctx;
    if (!state.app.loggedIn) {
      return h(
        'button',
        { type: 'button', class: 'side-status warn', onClick: () => go({ page: 'settings' }) },
        h('span', { class: 'status-dot' }),
        h('span', { class: 'status-text' }, h('strong', { text: 'Chưa đăng nhập Facebook' }), h('small', { text: 'Bấm để đăng nhập' }))
      );
    }
    if (state.sweep.running) {
      return h(
        'div',
        { class: 'side-status busy', role: 'status' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        h('span', { class: 'status-text' }, h('strong', { text: 'Đang quét…' }), h('small', { text: state.sweep.phase || 'Đang mở Facebook' }))
      );
    }
    const finished = state.sweep.finishedAt;
    const title = !finished ? 'Chưa quét lần nào' : state.sweep.result === 'stopped' ? 'Đã dừng quét' : 'Quét xong';
    return h(
      'div',
      { class: 'side-status', role: 'status' },
      h('span', { class: 'status-dot ok' }),
      h('span', { class: 'status-text' }, h('strong', { text: title }), h('small', { text: finished ? formatAgo(now - finished) : 'Bấm Quét để bắt đầu' }))
    );
  }

  function render(container, ctx) {
    const { state, ui, now, go } = ctx;
    const counts = root.AppViews.viewCounts(state.records, ctx.scope);
    const groups = root.AppViews.groupCounts(state.records, ctx.scope);
    const onList = ui.page === 'list';

    const views = root.AppViews.VIEWS.map((view) =>
      item({
        focusId: `view-${view.id}`,
        iconName: VIEW_ICONS[view.id],
        label: view.label,
        count: counts[view.id],
        active: onList && !ui.group && ui.view === view.id,
        onClick: () => go({ page: 'list', view: view.id, group: '' }),
      })
    );
    const groupItems = groups.map((group) =>
      item({
        focusId: `group-${group.key}`,
        iconName: 'group',
        label: group.name,
        count: group.count,
        active: onList && ui.group === group.key,
        onClick: () => go({ page: 'list', view: 'all', group: group.key }),
      })
    );

    const focusId = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focusId : '';
    container.replaceChildren(
      h('div', { class: 'side-scroll' },
        section('Phiên đấu giá', ...views),
        groupItems.length > 0 ? section('Nhóm', ...groupItems) : null,
        section(
          'Khác',
          item({ focusId: 'page-history', iconName: 'chart', label: 'Lịch sử giá', count: Object.keys(state.history).length, active: ui.page === 'history', onClick: () => go({ page: 'history' }) }),
          item({ focusId: 'page-settings', iconName: 'sliders', label: 'Cài đặt', active: ui.page === 'settings', onClick: () => go({ page: 'settings' }) })
        )
      ),
      statusCard(ctx)
    );
    if (focusId) {
      const again = container.querySelector(`[data-focus-id="${focusId}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  root.AppSidebar = { render };
})(globalThis);
