'use strict';

// Trang "Thông báo": xem lại các thông báo app đã gửi (nhắc giờ, giá tăng, bị vượt giá, từ khoá,
// kèo rẻ, bộ đọc hỏng) khi lỡ bỏ qua thông báo của hệ điều hành. Bấm một dòng để mở bài trong app
// (hoặc trên Facebook nếu bài không còn trong danh sách).
(function (root) {
  const { h, icon, swapIfChanged } = root.AppDom;
  const { formatAgo, formatDateTime } = root.AppFormat;
  const { searchNotifications } = root.AuctionAlerts;
  const FACEBOOK_URL = /^https:\/\/(?:www|web)\.facebook\.com\//;
  const RECENT_MS = 24 * 60 * 60 * 1000;
  // Nhãn và màu chấm theo loại thông báo (màu dùng lại các lớp .row-dot sẵn có).
  const KINDS = {
    reminder: { label: 'Nhắc giờ', dot: 'soon' },
    outbid: { label: 'Bị vượt giá', dot: 'critical' },
    price: { label: 'Giá tăng', dot: 'live' },
    keyword: { label: 'Từ khoá', dot: 'live' },
    deal: { label: 'Kèo rẻ', dot: 'live' },
    'sale-deal': { label: 'Giá hời', dot: 'live' },
    health: { label: 'Bộ đọc', dot: 'critical' },
  };
  const OTHER_KIND = { label: 'Khác', dot: '' };

  function openEntry(entry, ctx) {
    if (entry.kind === 'sale-deal' && ctx.state.sales.some((listing) => listing.key === entry.key)) {
      ctx.go({ page: 'sales', salesFilter: 'all', salesQuery: '', saleKey: entry.key });
      return;
    }
    const inApp = entry.key && ctx.state.recordsByKey[entry.key] && ctx.showPost(entry.key);
    if (!inApp && FACEBOOK_URL.test(entry.url || '')) root.desktopApp.openExternal(entry.url);
  }

  function row(entry, ctx) {
    const kind = KINDS[entry.kind] || OTHER_KIND;
    const canOpen = Boolean(entry.key || FACEBOOK_URL.test(entry.url || ''));
    const when = ctx.now - entry.at < RECENT_MS ? formatAgo(ctx.now - entry.at) : formatDateTime(entry.at);
    return h(
      'li',
      {
        class: `row notification-row${canOpen ? ' clickable' : ''}`,
        onClick: canOpen ? () => openEntry(entry, ctx) : null,
        title: canOpen ? 'Mở bài' : null,
      },
      h('span', { class: `row-dot ${kind.dot}`, 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'row-main' },
        h('div', { class: 'row-title' }, h('span', { class: 'row-name', text: entry.title })),
        entry.message ? h('div', { class: 'notification-message', text: entry.message }) : null
      ),
      h('div', { class: 'row-side' }, h('div', { class: 'notification-kind', text: kind.label }), h('time', { class: 'row-time', dateTime: new Date(entry.at).toISOString(), title: formatDateTime(entry.at), text: when }))
    );
  }

  function filtered(state, query) {
    return searchNotifications(state.notifications, query);
  }

  function subtitle(state, query) {
    const total = state.notifications.length;
    if (total === 0) return '';
    const shown = filtered(state, query).length;
    return shown === total ? `${total} thông báo · giữ 30 ngày` : `${shown}/${total} thông báo`;
  }

  async function clearAll(ctx) {
    const ok = await ctx.sheets.confirmSheet({ title: 'Xoá mọi thông báo?', message: 'Chỉ xoá danh sách xem lại trong app, không ảnh hưởng bài đấu giá.', confirmLabel: 'Xoá' });
    if (ok) await ctx.store.clearNotifications();
  }

  function emptyState(query) {
    return h(
      'div',
      { class: 'empty' },
      icon('bell', 34),
      h('h2', { text: query ? 'Không có thông báo khớp' : 'Chưa có thông báo nào' }),
      h('p', { class: 'secondary', text: 'Nhắc giờ, báo giá tăng, bị vượt giá, từ khoá và kèo rẻ sẽ được lưu ở đây 30 ngày.' })
    );
  }

  function render(container, ctx) {
    const query = ctx.ui.notificationsQuery;
    const entries = filtered(ctx.state, query);
    const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Tìm trong thông báo', 'aria-label': 'Tìm trong thông báo', autocomplete: 'off', value: query });
    search.addEventListener('input', () => ctx.patch({ notificationsQuery: search.value }, { keepFocus: true }));
    const clear = ctx.state.notifications.length > 0 ? h('button', { type: 'button', class: 'btn danger-text', onClick: () => clearAll(ctx) }, icon('trash', 14), 'Xoá tất cả') : null;
    const body = entries.length === 0 ? emptyState(query) : h('ul', { class: 'rows' }, entries.map((entry) => row(entry, ctx)));
    const scroller = container.querySelector('.list-scroll');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const header = h('div', { class: 'page-search notification-tools' }, h('div', { class: 'search' }, icon('search', 14), search), clear);
    const swapped = swapIfChanged(container, [h('div', { class: 'list-scroll' }, header, body)]);
    if (swapped && scrollTop) container.querySelector('.list-scroll').scrollTop = scrollTop;
  }

  root.AppNotifications = { render, subtitle };
})(globalThis);
