'use strict';

// Trang "Yahoo Auction": kèo robo hợp thể / mảnh lẻ / linh kiện của Gaoranger, Hurricaneger, Abaranger,
// Dekaranger, Boukenger. Bố cục giống màn hình chính: thanh công cụ (tìm, phí, quét), nút lọc series / loại,
// hàng chip lọc nhanh + sắp xếp, danh sách bên trái và ngăn chi tiết bên phải (yahoo-detail.js). Các dòng được cập nhật
// theo khoá (reconcile) nên quét ghi dữ liệu liên tục cũng không làm danh sách nháy hay mất ảnh.
(function (root) {
  // App Android dùng chung desktop/ui nhưng không có chế độ Yahoo (không chép desktop/yahoo).
  if (!root.YahooCatalog || !root.YahooAssess || !root.YahooFees || !root.YahooMarket) return;
  const { h, icon, swapIfChanged, reconcile, enter, activate } = root.AppDom;
  const { formatMoney, formatRemaining, formatAgo } = root.AppFormat;
  const { SERIES } = root.YahooCatalog;
  const { assess } = root.YahooAssess;
  const { estimate, priceInJpy } = root.YahooFees;
  const { buildIndex, marketFor, dealOf, dealTag, isDeal } = root.YahooMarket;

  const MINUTE_MS = 60 * 1000;
  const CRITICAL_MS = 15 * MINUTE_MS;
  const SOON_MS = 2 * 60 * MINUTE_MS;
  const STAGGER_ROWS = 14;
  const STAGGER_MS = 16;
  const yen = new Intl.NumberFormat('ja-JP');
  const formatYen = (value) => `¥${yen.format(Math.round(value))}`;
  const CURRENCY_SYMBOLS = { JPY: '¥', KRW: '₩', TWD: 'NT$', HKD: 'HK$' };
  /** Giá theo tiền của chợ (¥ 10,000 · ₩723,000 · NT$5,250 · HK$1,250). */
  const formatPrice = (value, currency = 'JPY') => `${CURRENCY_SYMBOLS[currency] || ''}${yen.format(Math.round(value))}`;

  // Các chợ ngoài Yahoo (khớp desktop/lib/shop-sources.js).
  const SOURCES = [
    ['yahoo', 'Yahoo', 'Nhật'],
    ['mercari', 'Mercari', 'Nhật'],
    ['surugaya', 'Surugaya', 'Nhật'],
    ['offmall', 'Off-Mall', 'Nhật'],
    ['daangn', 'Daangn', 'Hàn'],
    ['ruten', 'Ruten', 'Đài Loan'],
    ['ytw', 'Yahoo Đài Loan', 'Đài Loan'],
    ['carousell', 'Carousell', 'Hồng Kông'],
  ];
  const SOURCE_LABELS = Object.fromEntries(SOURCES.map(([id, label]) => [id, label]));
  const sourceOf = (item) => item.source || 'yahoo';
  const isShop = (item) => sourceOf(item) !== 'yahoo';
  // Chợ giá cố định (không đếm ngược, không bid). Yahoo Đài Loan là chợ ngoài nhưng đấu giá.
  const isFixedShop = (item) => isShop(item) && item.isFixedPrice !== false;

  const KIND_CHIPS = [
    ['robo', 'Robo hợp thể'],
    ['mecha', 'Mảnh lẻ'],
    ['part', 'Linh kiện'],
  ];
  const DEFAULT_KINDS = ['robo', 'mecha', 'part'];
  const SORTS = [
    ['end', 'Hết hạn'],
    ['deal', 'Kèo ngon'],
    ['total', 'Rẻ nhất'],
    ['expensive', 'Đắt nhất'],
    ['bids', 'Nhiều bid'],
    ['new', 'Mới'],
  ];
  const SERIES_SHORT = { gaoranger: 'Gaoranger', hurricaneger: 'Hurricaneger', abaranger: 'Abaranger', dekaranger: 'Dekaranger', boukenger: 'Boukenger' };

  const isEnded = (item, now) => Boolean(item.ended || (item.endTime && item.endTime <= now));

  function timeStatus(item, now) {
    if (isFixedShop(item)) return item.ended ? { kind: 'ended', text: 'Đã bán / gỡ' } : { kind: 'live', text: 'Đang bán' };
    if (isEnded(item, now)) return { kind: 'ended', text: 'Đã kết thúc' };
    if (!item.endTime) return { kind: 'unknown', text: 'Chưa rõ hạn' };
    const left = item.endTime - now;
    const kind = left < CRITICAL_MS ? 'critical' : left < SOON_MS ? 'soon' : 'live';
    return { kind, text: formatRemaining(left), left };
  }

  // Bỏ loại đã gỡ khỏi bộ lọc (vd. 'mini' khi chỉ săn DX) còn lưu từ lần trước.
  function kindsOf(ui) {
    const kinds = Array.isArray(ui.yahooKinds) ? ui.yahooKinds.filter((kind) => KIND_CHIPS.some(([id]) => id === kind)) : [];
    return kinds.length > 0 ? kinds : DEFAULT_KINDS;
  }

  function matchesQuery(item, query) {
    if (!query) return true;
    const names = (item.names || []).map((name) => `${name.vi} ${name.jp}`).join(' ');
    return `${item.title} ${names}`.toLowerCase().includes(query);
  }

  // Chỉ mục giá đã bán: dựng lại chỉ khi dữ liệu thị trường đổi (sau lượt quét).
  let indexCache = { market: null, index: null };
  function marketIndex(market) {
    if (indexCache.market !== market) indexCache = { market, index: buildIndex(market) };
    return indexCache.index;
  }

  // Kèo của từng món: tính lại khi món, dữ liệu thị trường, mức phí hoặc phút hiện tại đổi. Món ở chợ nước
  // khác được quy ra yên để so với giá đã bán trên Yahoo / Mercari / Off-Mall.
  const dealCache = new Map();
  function dealFor(item, index, now, fees) {
    const minute = Math.floor(now / MINUTE_MS);
    const cached = dealCache.get(item.id);
    if (cached && cached.item === item && cached.index === index && cached.fees === fees && cached.minute === minute) return cached.value;
    const inYen = item.currency && item.currency !== 'JPY' ? { ...item, price: priceInJpy(item, fees) } : item;
    const market = marketFor(inYen, index);
    const value = { market, deal: dealOf(inYen, market, now) };
    dealCache.set(item.id, { item, index, fees, minute, value });
    return value;
  }

  /** Lọc theo mọi điều kiện trừ `skip` (để đếm số món của từng chip). */
  function passes(item, ui, now, skip = '', index = null, fees = null) {
    const query = String(ui.yahooQuery || '').trim().toLowerCase();
    if (skip !== 'source' && ui.yahooSource && sourceOf(item) !== ui.yahooSource) return false;
    // Danh sách theo dõi hiện cả món đã kết thúc, không theo bộ lọc loại / kèo ngon.
    if (ui.yahooWatchedOnly) return Boolean(item.watched) && (skip === 'series' || !ui.yahooSeries || item.series === ui.yahooSeries) && matchesQuery(item, query);
    if (skip !== 'deal' && ui.yahooDealsOnly && index && fees && !isDeal(dealFor(item, index, now, fees).deal)) return false;
    if (skip !== 'series' && ui.yahooSeries && item.series !== ui.yahooSeries) return false;
    if (skip !== 'kind' && !kindsOf(ui).includes(item.kind)) return false;
    if (!ui.yahooShowEnded && isEnded(item, now)) return false;
    return matchesQuery(item, query);
  }

  function sortRows(rows, sort, now) {
    const endKey = (row) => (isEnded(row.item, now) ? Infinity : row.item.endTime || Infinity);
    const byEnd = (a, b) => endKey(a) - endKey(b);
    const compare = {
      end: byEnd,
      total: (a, b) => a.cost.totalVnd - b.cost.totalVnd || byEnd(a, b),
      expensive: (a, b) => b.cost.totalVnd - a.cost.totalVnd || byEnd(a, b),
      bids: (a, b) => (b.item.bids || 0) - (a.item.bids || 0) || byEnd(a, b),
      deal: (a, b) => a.deal.rank - b.deal.rank || (a.deal.ratio || Infinity) - (b.deal.ratio || Infinity) || byEnd(a, b),
      new: (a, b) => (b.item.firstSeenAt || 0) - (a.item.firstSeenAt || 0) || byEnd(a, b),
    }[sort] || byEnd;
    return [...rows].sort(compare);
  }

  /** Các dòng đang hiện (đã lọc, đánh giá, tính phí, sắp xếp). */
  function rowsFor(state, ui, now) {
    const { yahoo } = state;
    const index = marketIndex(yahoo.market);
    const rows = yahoo.items
      .filter((item) => passes(item, ui, now, '', index, yahoo.fees))
      .map((item) => ({ item, info: assess(item), cost: estimate(item, yahoo.fees), ...dealFor(item, index, now, yahoo.fees) }));
    return sortRows(rows, ui.yahooSort, now);
  }

  // --- Thanh công cụ (dựng một lần, cập nhật tại chỗ để ô tìm kiếm giữ con trỏ) ---

  function toggleScan(ctx) {
    const { store, sheets } = ctx;
    if (store.state.yahoo.status.running) return store.yahooStop();
    return store.yahooScan().then((reply) => {
      if (!reply || !reply.ok) sheets.toast(reply && reply.reason === 'busy' ? 'Đang quét rồi' : 'Bản này chưa hỗ trợ quét');
    });
  }

  function mountToolbar(ctx) {
    const { patch } = ctx;
    const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Tìm robo: Gao King, ガオキング, 가오킹…', 'aria-label': 'Tìm món', autocomplete: 'off' });
    search.value = ctx.ui.yahooQuery || '';
    search.addEventListener('input', () => patch({ yahooQuery: search.value, yahooSelectedId: null }));
    const clear = h('button', { type: 'button', class: 'search-clear', 'aria-label': 'Xoá tìm kiếm', hidden: true, ...activate(() => { patch({ yahooQuery: '' }); search.focus(); }) }, icon('close', 11));
    const feeButton = h('button', { type: 'button', class: 'btn', title: 'Mức phí về VN (tỷ giá, phí mua hộ, ship)', onClick: () => root.AppYahooDetail.openFeeSheet(ctx) }, icon('sliders', 14), 'Phí về VN');
    const scanButton = h('button', { type: 'button', class: 'btn primary scan', onClick: () => toggleScan(ctx) });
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
        feeButton,
        scanButton
      ),
      h('div', { class: 'toolbar-progress', 'aria-hidden': 'true' })
    );
    const nodes = { bar, title, subtitle };
    nodes.update = (next) => {
      const { ui, state } = next;
      clear.hidden = !ui.yahooQuery;
      if (document.activeElement !== search && search.value !== (ui.yahooQuery || '')) search.value = ui.yahooQuery || '';
      const running = Boolean(state.yahoo.status.running);
      bar.classList.toggle('busy', running);
      feeButton.classList.toggle('needs-setup', !state.yahoo.fees.isCustom);
      if (scanButton.dataset.running !== String(running)) {
        scanButton.dataset.running = String(running);
        scanButton.classList.toggle('primary', !running);
        scanButton.replaceChildren(icon(running ? 'stop' : 'refresh', 14), running ? 'Dừng' : 'Quét');
        scanButton.title = running ? 'Dừng quét' : `Quét ${shopNames(next.store)} cùng lúc (⌘R)`;
      }
    };
    nodes.focusSearch = () => search.focus();
    return nodes;
  }

  function subtitle(ctx) {
    const { status, items } = ctx.state.yahoo;
    if (status.running) return status.phase || 'Đang quét…';
    const shown = `${ctx.items.length} món`;
    if (!status.finishedAt) return items.length > 0 ? shown : 'Chưa quét lần nào';
    const when = formatAgo(ctx.now - status.finishedAt);
    if (status.outcome === 'error') return `${shown} · lần quét ${when} bị lỗi: ${status.error || ''}`;
    const failed = status.failed ? ` · ${status.failed} trang lỗi` : '';
    return `${shown} · ${status.outcome === 'stopped' ? 'dừng quét' : 'quét'} ${when}${failed}`;
  }

  // --- Chip lọc ---

  function chip({ label, count, pressed, onClick, title }) {
    return h(
      'button',
      { type: 'button', class: 'filter-chip', 'aria-pressed': String(pressed), title, onClick },
      label,
      count === undefined ? null : h('span', { class: 'filter-count', text: String(count) })
    );
  }

  function filterBar(ctx) {
    const art = root.AppCategoryArt.chip;
    const { ui, state, now, patch } = ctx;
    const items = state.yahoo.items;
    const index = marketIndex(state.yahoo.market);
    const { fees } = state.yahoo;
    const bySeries = (id) => items.filter((item) => (!id || item.series === id) && passes(item, ui, now, 'series', index, fees)).length;
    const byKind = (kind) => items.filter((item) => item.kind === kind && passes(item, ui, now, 'kind', index, fees)).length;
    const kinds = kindsOf(ui);
    const toggleKind = (kind) => {
      const next = kinds.includes(kind) ? kinds.filter((value) => value !== kind) : [...kinds, kind];
      patch({ yahooKinds: next.length > 0 ? next : [kind], yahooSelectedId: null });
    };
    return h(
      'div',
      { class: 'yh-filters', role: 'toolbar', 'aria-label': 'Lọc' },
      h(
        'div',
        { class: 'chip-group', role: 'group', 'aria-label': 'Series' },
        art({ label: 'Tất cả', count: bySeries(''), pressed: !ui.yahooSeries, fallbackIcon: 'list', onClick: () => patch({ yahooSeries: '', yahooSelectedId: null }) }),
        SERIES.map((series) => art({ art: series.id, label: SERIES_SHORT[series.id], count: bySeries(series.id), pressed: ui.yahooSeries === series.id, onClick: () => patch({ yahooSeries: ui.yahooSeries === series.id ? '' : series.id, yahooSelectedId: null }) }))
      ),
      h(
        'div',
        { class: 'chip-group', role: 'group', 'aria-label': 'Loại món' },
        KIND_CHIPS.map(([kind, label]) => art({ art: `kind-${kind}`, label, count: byKind(kind), pressed: kinds.includes(kind), onClick: () => toggleKind(kind), title: 'Bấm để bật/tắt loại này' }))
      )
    );
  }

  /** Chip bật/tắt nhanh: theo dõi, kèo ngon, đã kết thúc. */
  function quickToggles(ctx) {
    const { ui, state, now, patch } = ctx;
    const items = state.yahoo.items;
    const index = marketIndex(state.yahoo.market);
    const { fees } = state.yahoo;
    const deals = index.size > 0 ? items.filter((item) => isDeal(dealFor(item, index, now, fees).deal) && passes(item, ui, now, 'deal', index, fees)).length : 0;
    const ended = items.filter((item) => isEnded(item, now)).length;
    const watched = items.filter((item) => item.watched).length;
    const refreshWatched = async () => {
      const result = await root.AppWatch.act(ctx, 'refresh', () => ctx.store.watchRefresh());
      if (!result || !result.ok) return ctx.sheets.toast((result && result.error) || 'Không cập nhật được');
      const parts = [`Đã cập nhật ${result.updated} món`, result.unsupported ? `${result.unsupported} món chợ chặn đọc` : '', result.failed ? `${result.failed} món lỗi` : ''];
      return ctx.sheets.toast(parts.filter(Boolean).join(' · '));
    };
    return [
      watched > 0 || ui.yahooWatchedOnly
        ? chip({ label: '★ Theo dõi', count: watched, pressed: Boolean(ui.yahooWatchedOnly), onClick: () => patch({ yahooWatchedOnly: !ui.yahooWatchedOnly, yahooSelectedId: null }) })
        : null,
      ui.yahooWatchedOnly ? chip({ label: 'Cập nhật giá', pressed: false, onClick: refreshWatched, title: 'Đọc lại trang các món đang theo dõi' }) : null,
      index.size > 0
        ? chip({ label: 'Kèo ngon', count: deals, pressed: Boolean(ui.yahooDealsOnly), onClick: () => patch({ yahooDealsOnly: !ui.yahooDealsOnly, yahooSelectedId: null }), title: 'Chỉ hiện món rẻ hơn giá chốt thường trên Yahoo' })
        : null,
      ended > 0 ? chip({ label: 'Đã kết thúc', count: ended, pressed: Boolean(ui.yahooShowEnded), onClick: () => patch({ yahooShowEnded: !ui.yahooShowEnded, yahooSelectedId: null }) }) : null,
    ].filter(Boolean);
  }

  /** Chip chọn chợ; chỉ hiện khi đã có món của chợ ngoài Yahoo. */
  function sourceChips(ctx) {
    const { ui, state, now, patch } = ctx;
    const items = state.yahoo.items;
    const index = marketIndex(state.yahoo.market);
    const counts = Object.fromEntries(SOURCES.map(([id]) => [id, items.filter((item) => sourceOf(item) === id && passes(item, ui, now, 'source', index, state.yahoo.fees)).length]));
    const present = SOURCES.filter(([id]) => items.some((item) => sourceOf(item) === id));
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    if (present.length < 2) return [];
    return [
      chip({ label: 'Mọi chợ', count: total, pressed: !ui.yahooSource, onClick: () => patch({ yahooSource: '', yahooSelectedId: null }) }),
      ...present.map(([id, label, country]) => chip({ label, count: counts[id], pressed: ui.yahooSource === id, title: `Chợ ở ${country}`, onClick: () => patch({ yahooSource: ui.yahooSource === id ? '' : id, yahooSelectedId: null }) })),
    ];
  }

  function sortControl({ ui, patch }) {
    const current = ui.yahooSort || 'end';
    return h(
      'div',
      { class: 'yh-sort' },
      h('span', { class: 'yh-sort-label', 'aria-hidden': 'true' }, 'Sắp xếp'),
      h(
        'div',
        { class: 'segmented', role: 'group', 'aria-label': 'Sắp xếp' },
        SORTS.map(([id, label]) => h('button', { type: 'button', class: 'segment', 'aria-pressed': String(id === current), onClick: () => patch({ yahooSort: id }) }, label))
      )
    );
  }

  /** Hàng dưới các nút ảnh: lọc nhanh, nguồn, rồi sắp xếp ở mép phải. */
  function quickBar(ctx) {
    if (ctx.state.yahoo.items.length === 0) return null;
    const toggles = quickToggles(ctx);
    const sources = sourceChips(ctx);
    return h(
      'div',
      { class: 'yh-filters yh-sources', role: 'toolbar', 'aria-label': 'Lọc nhanh, nguồn và sắp xếp' },
      toggles.length > 0 ? h('div', { class: 'chip-group', role: 'group', 'aria-label': 'Lọc nhanh' }, toggles) : null,
      sources.length > 0 ? h('div', { class: 'chip-group', role: 'group', 'aria-label': 'Chợ' }, sources) : null,
      sortControl(ctx)
    );
  }

  // --- Danh sách ---

  function thumb(item, status) {
    return h(
      'span',
      { class: 'row-thumb', 'aria-hidden': 'true' },
      icon('tray', 20),
      item.image ? h('img', { src: item.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onError: (event) => event.target.remove() }) : null,
      h('span', { class: `row-dot ${status.kind}` })
    );
  }

  async function openContextMenu(item, ctx) {
    const id = await root.desktopApp.showContextMenu([
      { id: 'open', label: `Mở trên ${SOURCE_LABELS[sourceOf(item)]}` },
      { id: 'copy', label: 'Sao chép link' },
      { id: 'seller', label: 'Các món khác của người bán', enabled: Boolean(item.seller && item.seller.listUrl) },
    ]);
    if (id === 'open') root.desktopApp.openExternal(item.url);
    if (id === 'seller') root.desktopApp.openExternal(item.seller.listUrl);
    if (id === 'copy') {
      await navigator.clipboard.writeText(item.url);
      ctx.sheets.toast('Đã sao chép link');
    }
  }

  function dealBadge(deal, market) {
    const tag = dealTag(deal);
    if (!tag) return null;
    const title = `Giá chốt thường ${formatYen(market.median)} (${market.count} món đã bán)`;
    return h('span', { class: `tag deal ${tag.level}`, text: tag.text, title });
  }

  // Giao diện ảnh lớn đọc thêm: hạng thẻ, tem (mức rẻ hoặc thời gian còn lại) và series để tô màu hộp.
  function cardData(item, status, deal) {
    const { rankOf, shortLeft } = root.AppThemeModel;
    const cheap = isDeal(deal);
    const sticker = cheap ? `−${Math.abs(deal.percent)}%` : shortLeft(status.left);
    return {
      series: item.series || '',
      label: SERIES_SHORT[item.series] || SOURCE_LABELS[sourceOf(item)],
      rank: status.left ? rankOf(status.left) : cheap ? 'SR' : 'R',
      ...(sticker ? { sticker } : {}),
    };
  }

  function renderRow({ item, info, cost, deal, market }, ctx) {
    const status = timeStatus(item, ctx.now);
    const selected = ctx.ui.yahooSelectedId === item.id;
    const select = () => ctx.patch({ yahooSelectedId: item.id });
    const sub = [isShop(item) ? SOURCE_LABELS[sourceOf(item)] : '', info.heading.kind, info.condition.short, isShop(item) ? '' : `Người bán ${info.seller.label.toLowerCase()}`].filter(Boolean).join(' · ');
    const shownPrice = formatPrice(item.price, item.currency);
    return h(
      'li',
      {
        id: `yrow-${item.id}`,
        class: `row has-thumb${status.kind === 'ended' ? ' is-ended' : ''}`,
        role: 'option',
        'aria-selected': String(selected),
        dataset: { key: item.id, ...cardData(item, status, deal) },
        onContextmenu: (event) => {
          event.preventDefault();
          select();
          openContextMenu(item, ctx);
        },
        ...activate(select),
      },
      thumb(item, status),
      h(
        'div',
        { class: 'row-main' },
        h(
          'div',
          { class: 'row-title' },
          h('span', { class: 'row-name', text: `${item.watched ? '★ ' : ''}${info.heading.name}` }),
          dealBadge(deal, market),
          h('span', { class: 'tag subtle', text: SERIES_SHORT[item.series] || '' }),
          info.risky > 0 ? h('span', { class: 'tag bad', text: info.risky > 1 ? `${info.risky} rủi ro` : 'Rủi ro', title: info.notes.filter((note) => note.level === 'bad').map((note) => note.label).join('\n') }) : null
        ),
        h('div', { class: 'row-sub', text: sub })
      ),
      h(
        'div',
        { class: 'row-side' },
        h('div', { class: 'row-price', title: `Giá ${shownPrice} — tổng ước tính về tới nhà`, text: `≈ ${formatMoney(cost.totalVnd)}` }),
        h('div', { class: `row-time ${status.kind}`, text: isFixedShop(item) && status.kind === 'live' ? shownPrice : `${shownPrice} · ${status.text}` })
      )
    );
  }

  // Mercari và Surugaya cần cửa sổ trình duyệt thật (chỉ app máy tính có); Android bỏ qua hai chợ này.
  function shopNames(store, afterYahoo = false) {
    const names = [...(store && !store.can('browserShops') ? [] : ['Mercari', ...(afterYahoo ? ['Surugaya'] : [])]), 'Off-Mall', 'Daangn', 'Ruten', 'Yahoo Đài Loan', 'Carousell'];
    return (afterYahoo ? names : ['Yahoo', ...names]).join(', ');
  }

  function emptyState(ctx) {
    const { state } = ctx;
    if (state.yahoo.items.length === 0) {
      const running = state.yahoo.status.running;
      return h(
        'div',
        { class: 'empty' },
        running ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : icon('search', 34),
        h('h2', { text: running ? 'Đang tìm trên các chợ…' : 'Chưa có kèo nào' }),
        h('p', { class: 'secondary', text: running ? `Kết quả hiện dần khi quét. Lần đầu mất khoảng 10 phút (Yahoo, giá đã bán, rồi ${shopNames(ctx.store, true)}), các lần sau nhanh hơn.` : 'Bấm Quét để tìm robo hợp thể, mảnh lẻ và linh kiện của Gaoranger, Hurricaneger, Abaranger, Dekaranger, Boukenger trên chợ Nhật, Hàn, Đài Loan, Hồng Kông. App chỉ quét khi bạn bấm.' }),
        running ? null : h('button', { type: 'button', class: 'btn primary', onClick: () => toggleScan(ctx) }, icon('refresh', 14), 'Quét')
      );
    }
    const reset = () => ctx.patch({ yahooQuery: '', yahooSeries: '', yahooKinds: DEFAULT_KINDS, yahooShowEnded: false, yahooDealsOnly: false, yahooSource: '', yahooWatchedOnly: false });
    return h(
      'div',
      { class: 'empty' },
      icon('search', 34),
      h('h2', { text: 'Không có món khớp' }),
      h('p', { class: 'secondary', text: 'Thử đổi series, bật thêm loại món hoặc bỏ từ khoá tìm.' }),
      h('button', { type: 'button', class: 'btn', onClick: reset }, 'Bỏ mọi bộ lọc')
    );
  }

  function mountList() {
    return h(
      'div',
      { class: 'yh-list' },
      h('div', { class: 'yh-filter-slot' }),
      h('div', { class: 'yh-source-slot' }),
      h('div', { class: 'list-scroll' }, h('ul', { class: 'rows photo-rows', role: 'listbox', tabindex: '0', 'aria-label': 'Món Yahoo Auction' }), h('div', { class: 'empty-slot' }))
    );
  }

  function updateList(container, ctx) {
    swapIfChanged(container.querySelector('.yh-filter-slot'), [filterBar(ctx)]);
    const quick = quickBar(ctx);
    swapIfChanged(container.querySelector('.yh-source-slot'), quick ? [quick] : []);
    const list = container.querySelector('.rows');
    const added = reconcile(list, ctx.items.map((row) => renderRow(row, ctx)));
    // Đổi bộ lọc / mở trang / quét ra món mới: dòng mới hiện dần lần lượt.
    // Đổi màn hình do theme-motion lo; ở đây chỉ cho món mới quét ra.
    if (ctx.state.yahoo.status.running) added.slice(0, STAGGER_ROWS).forEach((row, index) => enter(row, { y: 8, delay: index * STAGGER_MS }));
    list.setAttribute('aria-activedescendant', ctx.ui.yahooSelectedId ? `yrow-${ctx.ui.yahooSelectedId}` : '');
    swapIfChanged(container.querySelector('.empty-slot'), ctx.items.length === 0 ? [emptyState(ctx)] : []);
  }

  root.AppYahoo = { rowsFor, mountToolbar, mountList, updateList, subtitle, timeStatus, toggleScan, formatYen, formatPrice, SERIES_SHORT, DEFAULT_KINDS, SOURCE_LABELS, sourceOf, isShop, isFixedShop };
})(globalThis);
