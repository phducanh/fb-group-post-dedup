'use strict';

// Thanh công cụ ở đầu vùng nội dung: tiêu đề, tìm kiếm, sắp xếp, bộ lọc giá, nút Quét.
// Dựng một lần cho mỗi trang rồi cập nhật tại chỗ để ô tìm kiếm không mất con trỏ khi gõ.
(function (root) {
  const { h, icon } = root.AppDom;
  const { parseAmount } = root.AuctionCore;

  const SORT_LABELS = { deadline: 'Sắp hết hạn', newest: 'Mới đăng', price: 'Giá cao' };
  const POPOVER_GAP_PX = 6;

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

    const title = h('h1', { class: 'title' });
    const subtitle = h('p', { class: 'subtitle' });
    const bar = h(
      'header',
      { class: 'toolbar' },
      h('div', { class: 'toolbar-title' }, title, subtitle),
      h(
        'div',
        { class: 'toolbar-controls' },
        h('div', { class: 'search' }, icon('search', 14), search),
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Sắp xếp' }, segments),
        filterButton,
        scanButton,
        moreButton,
        filterPopover,
        morePopover
      )
    );
    nodes = { bar, title, subtitle, search, segments, scanButton, filterButton };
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
    nodes = { bar: h('header', { class: 'toolbar' }, h('div', { class: 'toolbar-title' }, title, subtitle)), title, subtitle };
    return nodes.bar;
  }

  function mount(ctx) {
    return ctx.ui.page === 'list' ? mountList(ctx) : mountPlain(ctx.ui.page === 'history' ? 'Lịch sử giá' : 'Cài đặt');
  }

  function update(ctx) {
    const { ui, state, titleText, subtitleText } = ctx;
    nodes.title.textContent = titleText;
    nodes.subtitle.textContent = subtitleText;
    if (ui.page !== 'list') return;
    if (document.activeElement !== nodes.search && nodes.search.value !== ui.query) nodes.search.value = ui.query;
    nodes.segments.forEach((segment) => segment.setAttribute('aria-pressed', String(segment.dataset.sort === ui.sort)));
    nodes.filterButton.classList.toggle('active', ui.minPrice !== null || ui.maxPrice !== null);

    const running = Boolean(state.sweep.running);
    nodes.scanButton.classList.toggle('primary', !running);
    nodes.scanButton.replaceChildren(icon(running ? 'stop' : 'refresh', 14), running ? 'Dừng' : 'Quét');
    nodes.scanButton.title = running ? 'Dừng quét' : 'Quét ngay (⌘R)';
  }

  root.AppToolbar = { mount, update, focusSearch: () => nodes && nodes.search && nodes.search.focus() };
})(globalThis);
