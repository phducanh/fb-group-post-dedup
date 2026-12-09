'use strict';

// Thanh công cụ ở đầu vùng nội dung: tiêu đề, tìm kiếm, sắp xếp, bộ lọc giá, nút Quét.
// Dựng một lần cho mỗi trang rồi cập nhật tại chỗ để ô tìm kiếm không mất con trỏ khi gõ.
(function (root) {
  const { h, icon, enter, activate } = root.AppDom;
  const { parseAmount } = root.AuctionCore;

  const SORT_LABELS = { deadline: 'Sắp hết hạn', newest: 'Mới đăng', price: 'Giá cao' };
  const POPOVER_GAP_PX = 6;
  const PAGE_TITLES = { sales: 'Kèo giá hời', history: 'Lịch sử giá', notifications: 'Thông báo', settings: 'Cài đặt' };

  let nodes = null;

  // Popover đặt ngay dưới nút bấm (Electron 33 chưa dùng anchor positioning ổn định).
  function placePopover(popover, button) {
    popover.addEventListener('beforetoggle', (event) => {
      if (event.newState !== 'open') return;
      const box = button.getBoundingClientRect();
      popover.style.top = `${box.bottom + POPOVER_GAP_PX}px`;
      popover.style.right = `${Math.max(8, window.innerWidth - box.right)}px`;
    });
  }

  function priceInput(label, ui, key, patch) {
    const input = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'vd: 500k', autocomplete: 'off', 'aria-label': label });
    input.value = ui[key] === null ? '' : String(ui[key]);
    input.addEventListener('input', () => {
      const text = input.value.trim();
      const amount = text ? parseAmount(text) : null;
      input.setAttribute('aria-invalid', String(Boolean(text) && amount === null));
      patch({ [key]: amount });
    });
    return h('label', { class: 'field' }, h('span', { text: label }), input);
  }

  function mountList(ctx) {
    const { ui, patch } = ctx;
    const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Tìm sản phẩm, người bán, nhóm', 'aria-label': 'Tìm kiếm', autocomplete: 'off' });
    search.value = ui.query;
    search.addEventListener('input', () => patch({ query: search.value }));
    // Nút xoá nhanh như ô tìm kiếm của macOS.
    const clear = h('button', { type: 'button', class: 'search-clear', 'aria-label': 'Xoá tìm kiếm', hidden: true, ...activate(() => { patch({ query: '' }); search.focus(); }) }, icon('close', 11));

    const segments = Object.entries(SORT_LABELS).map(([id, label]) =>
      h('button', { type: 'button', class: 'segment', dataset: { sort: id }, onClick: () => patch({ sort: id }) }, label)
    );

    const filterButton = h('button', { type: 'button', class: 'btn icon-btn', popovertarget: 'filterPopover', 'aria-label': 'Bộ lọc giá', title: 'Bộ lọc giá' }, icon('sliders', 16));
    const filterPopover = h(
      'div',
      { id: 'filterPopover', popover: 'auto', class: 'popover' },
      h('h3', { text: 'Lọc theo giá' }),
      h('div', { class: 'field-row' }, priceInput('Từ', ui, 'minPrice', patch), priceInput('Đến', ui, 'maxPrice', patch)),
      h('button', { type: 'button', class: 'btn', text: 'Xoá bộ lọc', onClick: () => { patch({ minPrice: null, maxPrice: null }); mountFilterValues(filterPopover); } })
    );
    placePopover(filterPopover, filterButton);

    const scanButton = h('button', { type: 'button', class: 'btn primary scan', onClick: () => ctx.toggleScan() });
    const moreButton = h('button', { type: 'button', class: 'btn icon-btn', popovertarget: 'morePopover', 'aria-label': 'Thêm', title: 'Thêm' }, icon('more', 16));
    const morePopover = h(
      'div',
      { id: 'morePopover', popover: 'auto', class: 'popover menu' },
      h('button', { type: 'button', class: 'menu-item', onClick: () => { morePopover.hidePopover(); ctx.scanWatched(); } }, icon('star', 15), 'Quét bài đang theo dõi'),
      h('button', { type: 'button', class: 'menu-item', onClick: () => { morePopover.hidePopover(); ctx.go({ page: 'settings' }); } }, icon('sliders', 15), 'Mở cài đặt')
    );
    placePopover(morePopover, moreButton);

    const groupButton = h('button', { type: 'button', class: 'btn group-scan', popovertarget: 'groupScanPopover', 'aria-label': 'Quét tuỳ chọn', title: 'Chọn bước và nhóm cần quét' }, icon('group', 15), h('span', { text: 'Tuỳ chọn' }));
    const groupPopover = h('div', { id: 'groupScanPopover', popover: 'auto', class: 'popover' });
    placePopover(groupPopover, groupButton);
    groupPopover.addEventListener('beforetoggle', (event) => {
      if (event.newState === 'open') ctx.fillGroupScan(groupPopover);
    });

    const title = h('h1', { class: 'title' });
    const subtitle = h('p', { class: 'subtitle' });
    const bar = h(
      'header',
      { class: 'toolbar' },
      h('div', { class: 'toolbar-title' }, title, subtitle),
      h(
        'div',
        { class: 'toolbar-controls' },
        h('div', { class: 'search' }, icon('search', 14), search, clear),
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Sắp xếp' }, segments),
        filterButton,
        scanButton,
        groupButton,
        moreButton,
        filterPopover,
        groupPopover,
        morePopover
      ),
      h('div', { class: 'toolbar-progress', 'aria-hidden': 'true' })
    );
    nodes = { bar, title, subtitle, search, clear, segments, scanButton, filterButton, groupButton };
    return bar;
  }

  function mountFilterValues(popover) {
    popover.querySelectorAll('input').forEach((input) => {
      input.value = '';
      input.setAttribute('aria-invalid', 'false');
    });
  }

  function mountPlain(titleText) {
    const title = h('h1', { class: 'title', text: titleText });
    const subtitle = h('p', { class: 'subtitle' });
    nodes = { bar: h('header', { class: 'toolbar' }, h('div', { class: 'toolbar-title' }, title, subtitle), h('div', { class: 'toolbar-progress', 'aria-hidden': 'true' })), title, subtitle };
    return nodes.bar;
  }

  function mount(ctx) {
    // Trang Yahoo Auction có thanh công cụ riêng (yahoo-page.js) cùng khung tiêu đề / thanh tiến trình.
    if (ctx.ui.page === 'yahoo' && root.AppYahoo) {
      nodes = root.AppYahoo.mountToolbar(ctx);
      return nodes.bar;
    }
    return ctx.ui.page === 'list' ? mountList(ctx) : mountPlain(PAGE_TITLES[ctx.ui.page] || PAGE_TITLES.settings);
  }

  function update(ctx) {
    const { ui, state, titleText, subtitleText } = ctx;
    if (nodes.title.textContent !== titleText) {
      // Đổi màn hình: tiêu đề hiện dần thay vì nhảy.
      if (nodes.title.textContent) enter(nodes.title, { y: 5, duration: 220 });
      nodes.title.textContent = titleText;
    }
    nodes.subtitle.textContent = subtitleText;
    if (nodes.update) {
      nodes.update(ctx);
      return;
    }
    // Thanh tiến trình mảnh dưới thanh công cụ khi đang quét.
    nodes.bar.classList.toggle('busy', Boolean(state.sweep.running));
    if (ui.page !== 'list') return;
    nodes.clear.hidden = !ui.query;
    if (document.activeElement !== nodes.search && nodes.search.value !== ui.query) nodes.search.value = ui.query;
    nodes.segments.forEach((segment) => segment.setAttribute('aria-pressed', String(segment.dataset.sort === ui.sort)));
    nodes.filterButton.classList.toggle('active', ui.minPrice !== null || ui.maxPrice !== null);

    const running = Boolean(state.sweep.running);
    nodes.groupButton.disabled = running;
    if (nodes.scanButton.dataset.running !== String(running)) {
      nodes.scanButton.dataset.running = String(running);
      nodes.scanButton.classList.toggle('primary', !running);
      nodes.scanButton.replaceChildren(icon(running ? 'stop' : 'refresh', 14), running ? 'Dừng' : 'Quét');
      nodes.scanButton.title = running ? 'Dừng quét' : 'Quét đầy đủ (⌘R)';
    }
  }

  root.AppToolbar = { mount, update, focusSearch: () => nodes && (nodes.focusSearch ? nodes.focusSearch() : nodes.search && nodes.search.focus()) };
})(globalThis);
