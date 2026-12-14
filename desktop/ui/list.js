'use strict';

// Danh sách bài (cột giữa): mỗi bài một dòng gồm trạng thái, tên, người bán · nhóm, giá và thời gian còn lại.
(function (root) {
  const { h, icon, swapIfChanged, reconcile, activate } = root.AppDom;
  const { formatMoney, formatRemaining } = root.AppFormat;
  const { statusOf } = root.AppViews;
  const { highestPrice } = root.AuctionCore;
  const { matchedKeywords, findDeal } = root.AuctionAlerts;
  const BID_TAGS = { leading: ['Dẫn đầu', 'ok'], outbid: ['Bị vượt giá', 'bad'], 'over-limit': ['Vượt giới hạn', 'bad'] };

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

  // Ô ảnh bên trái dòng: ảnh bài (nếu có) trên nền biểu tượng, chấm trạng thái ở góc dưới.
  // Link ảnh Facebook có hạn: tải lỗi thì bỏ thẻ ảnh, còn lại biểu tượng.
  function thumb(record, status) {
    return h(
      'span',
      { class: 'row-thumb', 'aria-hidden': 'true' },
      icon('tray', 20),
      record.imageUrl ? h('img', { src: record.imageUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onError: (event) => event.target.remove() }) : null,
      h('span', { class: `row-dot ${status.kind}` })
    );
  }

  function priceParts(record) {
    const lots = Object.keys(record.lots || {}).length;
    if (lots > 0 && !record.boughtOut) return { main: `${lots} suất`, note: 'nhiều món' };
    const price = highestPrice(record);
    if (price) return { main: formatMoney(price), note: record.bidCount ? `${record.bidCount} lượt` : 'theo bài' };
    if (record.startPrice != null) return { main: formatMoney(record.startPrice), note: 'khởi điểm' };
    return { main: '—', note: '' };
  }

  async function openContextMenu(record, ctx) {
    const { state } = ctx;
    const ended = statusOf(record, ctx.now).kind === 'ended';
    const id = await root.desktopApp.showContextMenu([
      { id: 'watch', label: state.watch[record.key] ? 'Bỏ theo dõi' : 'Theo dõi' },
      { id: 'bid', label: state.myBids[record.key] ? 'Sửa giá của tôi…' : 'Tôi đang đấu bài này…', enabled: !ended || Boolean(state.myBids[record.key]) },
      { separator: true },
      { id: 'reload', label: 'Tải lại giá bài này', enabled: !state.sweep.running },
      { id: 'open', label: 'Mở trên Facebook' },
      { id: 'copy', label: 'Sao chép link' },
      { separator: true },
      { id: 'edit', label: 'Nhập tay thông tin…' },
      { id: 'hide', label: `Ẩn ${record.authorName || 'người bán'}`, enabled: Boolean(record.authorName) },
    ]);
    const handlers = {
      watch: () => ctx.store.toggleWatch(record),
      bid: () => ctx.bid(record),
      reload: () => ctx.reloadPost(record),
      open: () => root.desktopApp.openExternal(record.url),
      copy: async () => {
        await navigator.clipboard.writeText(record.url);
        ctx.sheets.toast('Đã sao chép link bài');
      },
      edit: () => ctx.edit(record),
      hide: () => ctx.hideSeller(record.authorName),
    };
    if (handlers[id]) await handlers[id]();
  }

  // Giao diện ảnh lớn đọc thêm: hạng thẻ, tem thời gian và tên nhóm ở đầu hộp.
  function cardData(record, status) {
    const left = status.kind === 'ended' ? undefined : status.remainingMs;
    const sticker = root.AppThemeModel.shortLeft(left);
    return { rank: root.AppThemeModel.rankOf(left), label: record.groupName || record.groupKey || '', ...(sticker ? { sticker } : {}) };
  }

  function renderRow(record, ctx) {
    const status = statusOf(record, ctx.now);
    const selected = ctx.ui.selectedKey === record.key;
    const watched = Boolean(ctx.state.watch[record.key]);
    const keywordHits = matchedKeywords(record, ctx.state.alertSettings.keywords);
    const dealHit = status.kind !== 'ended' ? findDeal(record, ctx.state.alertSettings.deals, ctx.state.aiMatches) : null;
    const bidStatus = root.AppViews.myBidStatus(record, ctx.state.myBids[record.key]);
    const bidTag = bidStatus && status.kind !== 'ended' ? BID_TAGS[bidStatus] : null;
    const price = priceParts(record);
    const scanning = Boolean(ctx.state.sweep.running) && ctx.state.sweep.currentKey === record.key;
    const scannedAgo = record.updatedAt ? `quét ${root.AppFormat.formatAgo(Math.max(0, ctx.now - record.updatedAt))}` : '';
    const byline = [record.authorName, record.groupName || record.groupKey, scannedAgo].filter(Boolean).join(' · ');
    const energy = root.AppThemeModel.energyLevel(status.kind === 'ended' ? undefined : status.remainingMs);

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

    const reload = h(
      'button',
      {
        type: 'button',
        class: 'row-reload',
        'aria-label': 'Tải lại bài này',
        title: 'Tải lại giá bài này',
        disabled: Boolean(ctx.state.sweep.running),
        onClick: (event) => {
          event.stopPropagation();
          ctx.reloadPost(record);
        },
      },
      icon('refresh', 15)
    );

    return h(
      'li',
      {
        id: `row-${record.key}`,
        class: `row has-thumb${status.kind === 'ended' ? ' is-ended' : ''}${scanning ? ' is-scanning' : ''}`,
        role: 'option',
        'aria-selected': String(selected),
        // data-kind, data-energy: giao diện super sentai vẽ dải màu và thanh năng lượng theo đây.
        dataset: { key: record.key, kind: status.kind, energy: String(energy), ...cardData(record, status) },
        // Chuột phải: chọn dòng rồi hiện menu native của macOS.
        onContextmenu: (event) => {
          event.preventDefault();
          ctx.select(record.key);
          openContextMenu(record, ctx);
        },
        // Bấm vào sao thì chỉ bật/tắt theo dõi, không chọn dòng.
        ...activate((event) => !event.target.closest('.row-star, .row-reload') && ctx.select(record.key)),
      },
      thumb(record, status),
      h(
        'div',
        { class: 'row-main' },
        h('div', { class: 'row-title' }, h('span', { class: 'row-name', text: titleOf(record) }), bidTag ? h('span', { class: `tag ${bidTag[1]}`, text: bidTag[0] }) : null, keywordHits.length > 0 ? h('span', { class: 'tag', text: 'Từ khoá' }) : null, dealHit ? h('span', { class: 'tag', text: 'Kèo rẻ', title: `Dưới giá trần ${dealHit.deal.maxPrice.toLocaleString('vi-VN')} ₫` }) : null),
        h('div', { class: 'row-sub', text: byline })
      ),
      h(
        'div',
        { class: 'row-side' },
        h('div', { class: 'row-price', text: price.main }),
        scanning
          ? h('div', { class: 'row-time scanning', role: 'status' }, h('span', { class: 'spinner small', 'aria-hidden': 'true' }), 'Đang quét lại…')
          : h('div', { class: `row-time ${status.kind}`, text: timeText(record, status) })
      ),
      h('div', { class: 'row-actions' }, reload, star)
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
          : h('button', { type: 'button', class: 'btn primary', onClick: () => root.desktopApp.openLogin() }, 'Đăng nhập Facebook'),
        h('p', { class: 'secondary small', text: `Sẽ quét ${state.groups.length} nhóm theo dõi.` }),
        h('button', { type: 'button', class: 'btn', onClick: () => ctx.go({ page: 'settings' }) }, 'Xem hoặc đổi nhóm')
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
    // Hiệu ứng xuất hiện do theme-motion lo, chỉ khi người dùng điều hướng.
    reconcile(list, ctx.items.map((record) => renderRow(record, ctx)));
    list.setAttribute('aria-activedescendant', ctx.ui.selectedKey ? `row-${ctx.ui.selectedKey}` : '');
    swapIfChanged(empty, ctx.items.length === 0 ? [emptyState(ctx)] : []);
  }

  function mount() {
    return h('div', { class: 'list-scroll' }, h('ul', { class: 'rows photo-rows', role: 'listbox', tabindex: '0', 'aria-label': 'Bài đấu giá' }), h('div', { class: 'empty-slot' }));
  }

  root.AppList = { mount, update, titleOf, priceParts };
})(globalThis);
