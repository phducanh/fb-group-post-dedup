'use strict';

// Danh sách bài (cột giữa): mỗi bài một dòng gồm trạng thái, tên, người bán · nhóm, giá và thời gian còn lại.
(function (root) {
  const { h, icon } = root.AppDom;
  const { formatMoney, formatRemaining } = root.AppFormat;
  const { statusOf } = root.AppViews;
  const { highestPrice } = root.AuctionCore;
  const { matchedKeywords } = root.AuctionAlerts;

  const SHORT_REASON = { 'Đã có người mua đứt': 'Đã bán đứt', 'Bài đã bị xoá hoặc ẩn': 'Đã xoá', 'Đã đánh dấu xong': 'Đã xong', 'Đã hết hạn': 'Đã kết thúc' };

  function titleOf(record) {
    return record.product || record.title || `Bài ${record.postId || ''}`.trim();
  }

  function timeText(record, status) {
    if (status.kind === 'unknown') return 'Chưa rõ hạn';
    if (status.kind === 'grace') return 'Vừa hết hạn';
    if (status.kind === 'ended') return SHORT_REASON[status.reason] || status.reason;
    return `${record.deadlineApproximate ? '≈ ' : ''}${formatRemaining(status.remainingMs)}`;
  }

  function priceParts(record) {
    const lots = Object.keys(record.lots || {}).length;
    if (lots > 0 && !record.boughtOut) return { main: `${lots} suất`, note: 'nhiều món' };
    const price = highestPrice(record);
    if (price) return { main: formatMoney(price), note: record.bidCount ? `${record.bidCount} lượt` : 'theo bài' };
    if (record.startPrice != null) return { main: formatMoney(record.startPrice), note: 'khởi điểm' };
    return { main: '—', note: '' };
  }

  function renderRow(record, ctx) {
    const status = statusOf(record, ctx.now);
    const selected = ctx.ui.selectedKey === record.key;
    const watched = Boolean(ctx.state.watch[record.key]);
    const keywordHits = matchedKeywords(record, ctx.state.alertSettings.keywords);
    const price = priceParts(record);
    const byline = [record.authorName, record.groupName || record.groupKey].filter(Boolean).join(' · ');

    const star = h(
      'button',
      {
        type: 'button',
        class: `row-star${watched ? ' on' : ''}`,
        'aria-label': watched ? 'Bỏ theo dõi' : 'Theo dõi',
        'aria-pressed': String(watched),
        title: watched ? 'Bỏ theo dõi' : 'Theo dõi',
        onClick: (event) => {
          event.stopPropagation();
          ctx.store.toggleWatch(record);
        },
      },
      icon('star', 15)
    );

    return h(
      'li',
      {
        id: `row-${record.key}`,
        class: `row${status.kind === 'ended' ? ' is-ended' : ''}`,
        role: 'option',
        'aria-selected': String(selected),
        dataset: { key: record.key },
        onClick: () => ctx.select(record.key),
      },
      h('span', { class: `row-dot ${status.kind}`, 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'row-main' },
        h('div', { class: 'row-title' }, h('span', { class: 'row-name', text: titleOf(record) }), keywordHits.length > 0 ? h('span', { class: 'tag', text: 'Từ khoá' }) : null),
        h('div', { class: 'row-sub', text: byline })
      ),
      h(
        'div',
        { class: 'row-side' },
        h('div', { class: 'row-price', text: price.main }),
        h('div', { class: `row-time ${status.kind}`, text: timeText(record, status) })
      ),
      star
    );
  }

  function emptyState(ctx) {
    const { state, ui } = ctx;
    if (state.records.length === 0) {
      const loggedIn = state.app.loggedIn;
      return h(
        'div',
        { class: 'empty' },
        icon('tray', 34),
        h('h2', { text: loggedIn ? 'Chưa có bài đấu giá nào' : 'Chào mừng' }),
        h('p', { class: 'secondary', text: loggedIn ? 'Bấm Quét để app mở các nhóm đã chọn và lấy bài đấu giá, thời hạn và giá cao nhất.' : 'Đăng nhập Facebook một lần trong app, sau đó app tự quét các nhóm bạn theo dõi mà không cần mở Chrome.' }),
        loggedIn
          ? h('button', { type: 'button', class: 'btn primary', onClick: () => ctx.toggleScan() }, 'Quét ngay')
          : h('button', { type: 'button', class: 'btn primary', onClick: () => root.desktopApp.openLogin() }, 'Đăng nhập Facebook')
      );
    }
    const filtered = ui.query.trim() || ui.minPrice !== null || ui.maxPrice !== null;
    return h(
      'div',
      { class: 'empty' },
      icon(filtered ? 'search' : 'done', 34),
      h('h2', { text: filtered ? 'Không có bài khớp' : 'Không có bài nào ở đây' }),
      h('p', { class: 'secondary', text: filtered ? 'Thử bỏ bớt từ khoá hoặc bộ lọc giá.' : 'Chọn mục khác ở thanh bên.' })
    );
  }

  function update(container, ctx) {
    const list = container.querySelector('.rows');
    const empty = container.querySelector('.empty-slot');
    list.replaceChildren(...ctx.items.map((record) => renderRow(record, ctx)));
    list.setAttribute('aria-activedescendant', ctx.ui.selectedKey ? `row-${ctx.ui.selectedKey}` : '');
    empty.replaceChildren(ctx.items.length === 0 ? emptyState(ctx) : '');
  }

  function mount() {
    return h('div', { class: 'list-scroll' }, h('ul', { class: 'rows', role: 'listbox', tabindex: '0', 'aria-label': 'Bài đấu giá' }), h('div', { class: 'empty-slot' }));
  }

  root.AppList = { mount, update, titleOf };
})(globalThis);
