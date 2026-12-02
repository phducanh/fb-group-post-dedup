'use strict';

// Trang "Lịch sử giá": các phiên đã xong với giá cuối, lọc theo ô tìm kiếm trên thanh công cụ.
(function (root) {
  const { h, icon, swapIfChanged } = root.AppDom;
  const { formatMoney, formatDateTime } = root.AppFormat;
  const { filterRecords } = root.AuctionFilter;
  const FACEBOOK_URL = /^https:\/\/(?:www|web)\.facebook\.com\//;
  const SHOWN = 200;

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }

  function summary(entries) {
    if (entries.length === 0) return '';
    const prices = entries.map((entry) => entry.price);
    return `${entries.length} phiên · giữa ${formatMoney(median(prices))} · cao nhất ${formatMoney(Math.max(...prices))}`;
  }

  function row(entry) {
    const open = FACEBOOK_URL.test(entry.url || '') ? () => root.desktopApp.openExternal(entry.url) : null;
    return h(
      'li',
      { class: `row history-row${open ? ' clickable' : ''}`, onClick: open, title: open ? 'Mở bài trên Facebook' : null },
      h('span', { class: 'row-dot ended', 'aria-hidden': 'true' }),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, h('span', { class: 'row-name', text: entry.product })), h('div', { class: 'row-sub', text: [entry.groupName, entry.boughtOut ? 'Mua đứt' : ''].filter(Boolean).join(' · ') })),
      h('div', { class: 'row-side' }, h('div', { class: 'row-price', text: formatMoney(entry.price) }), h('div', { class: 'row-time ended', text: formatDateTime(entry.endedAt) }))
    );
  }

  function filtered(state, query) {
    const all = Object.values(state.history).sort((a, b) => b.endedAt - a.endedAt);
    return filterRecords(all, { query });
  }

  function subtitle(state, query) {
    return summary(filtered(state, query));
  }

  function render(container, ctx) {
    const entries = filtered(ctx.state, ctx.ui.historyQuery);
    const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Tìm trong lịch sử', 'aria-label': 'Tìm trong lịch sử', autocomplete: 'off', value: ctx.ui.historyQuery });
    search.addEventListener('input', () => ctx.patch({ historyQuery: search.value }, { keepFocus: true }));
    const body =
      entries.length === 0
        ? h('div', { class: 'empty' }, icon('chart', 34), h('h2', { text: ctx.ui.historyQuery ? 'Không có phiên khớp' : 'Chưa có phiên nào kết thúc' }), h('p', { class: 'secondary', text: 'Giá cuối của các phiên đã xong được lưu tới 1 năm để so sánh với bài mới.' }))
        : h('ul', { class: 'rows' }, entries.slice(0, SHOWN).map(row));
    const scroller = container.querySelector('.list-scroll');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const swapped = swapIfChanged(container, [h('div', { class: 'list-scroll' }, h('div', { class: 'page-search' }, h('div', { class: 'search' }, icon('search', 14), search)), body)]);
    if (swapped && scrollTop) container.querySelector('.list-scroll').scrollTop = scrollTop;
  }

  root.AppHistory = { render, subtitle };
})(globalThis);
