'use strict';

// Trang "Yahoo Auction": các kèo robo hợp thể / mảnh lẻ / linh kiện của Gaoranger, Hurricaneger,
// Abaranger, Dekaranger, Boukenger trên Yahoo Auction, giải thích bằng tiếng Việt (tình trạng, rủi ro,
// người bán) và ước tính tổng chi phí về tới địa chỉ người dùng theo bảng phí chỉnh được (yahooFees).
(function (root) {
  // App Android dùng chung desktop/ui nhưng không có chế độ Yahoo (không chép desktop/yahoo).
  if (!root.YahooCatalog || !root.YahooAssess || !root.YahooFees) return;
  const { h, icon, swapIfChanged } = root.AppDom;
  const { formatMoney, formatRemaining, formatAgo } = root.AppFormat;
  const { SERIES } = root.YahooCatalog;
  const { assess, KINDS } = root.YahooAssess;
  const { estimate, DEFAULT_FEES } = root.YahooFees;

  const MINUTE_MS = 60 * 1000;
  const CRITICAL_MS = 15 * MINUTE_MS;
  const SOON_MS = 2 * 60 * MINUTE_MS;
  const yen = new Intl.NumberFormat('ja-JP');
  const formatYen = (value) => `¥${yen.format(Math.round(value))}`;

  const KIND_FILTERS = [
    ['main', 'Robo, mảnh lẻ, linh kiện'],
    ['robo', KINDS.robo],
    ['mecha', KINDS.mecha],
    ['part', KINDS.part],
    ['mini', KINDS.mini],
    ['all', 'Tất cả loại'],
  ];
  const MAIN_KINDS = ['robo', 'mecha', 'part'];
  const SORTS = [
    ['end', 'Sắp kết thúc trước'],
    ['total', 'Tổng chi phí thấp trước'],
    ['new', 'Mới thấy trước'],
  ];
  const LEVEL_CLASS = { bad: 'critical', warn: 'soon', info: '', good: 'live' };
  const VERDICT_CLASS = { good: 'live', ok: '', warn: 'soon' };
  const OUTCOMES = { stopped: 'Đã dừng quét', error: 'Quét lỗi' };

  // Ô nhập phí: [khoá, nhãn, đơn vị, gợi ý]. Cân nặng theo loại món nằm riêng (weightKg).
  const FEE_FIELDS = [
    ['rateVndPerJpy', 'Tỷ giá', '₫ / ¥1', 'Theo tỷ giá dịch vụ mua hộ tính cho bạn'],
    ['serviceFeeJpy', 'Phí dịch vụ mua hộ / đấu giá hộ', '¥ mỗi món', ''],
    ['paymentFeePct', 'Phí thanh toán / chuyển đổi ngoại tệ', '%', ''],
    ['fallbackDomesticJpy', 'Ship nội địa Nhật khi người bán chưa ghi', '¥', ''],
    ['intlPerKgVnd', 'Cước ship quốc tế Nhật → VN', '₫ / kg', ''],
    ['minWeightKg', 'Cân tối thiểu mỗi kiện', 'kg', ''],
    ['importTaxPct', 'Thuế / phí nhập khẩu', '% giá món', ''],
    ['localDeliveryVnd', 'Giao từ kho VN tới địa chỉ của bạn', '₫', ''],
  ];
  const WEIGHT_FIELDS = ['robo', 'mecha', 'part', 'mini'];

  function filterItems(items, ui, now) {
    const query = String(ui.yahooQuery || '').trim().toLowerCase();
    const kind = ui.yahooKind || 'main';
    return items.filter((item) => {
      if (ui.yahooSeries && item.series !== ui.yahooSeries) return false;
      if (kind === 'main' ? !MAIN_KINDS.includes(item.kind) : kind !== 'all' && item.kind !== kind) return false;
      if (!ui.yahooShowEnded && isEnded(item, now)) return false;
      if (!query) return true;
      const names = (item.names || []).map((name) => `${name.vi} ${name.jp}`).join(' ');
      return `${item.title} ${names}`.toLowerCase().includes(query);
    });
  }

  const isEnded = (item, now) => item.ended || (item.endTime && item.endTime <= now);

  function sortItems(rows, sort, now) {
    const endKey = (row) => (isEnded(row.item, now) ? Infinity : row.item.endTime || Infinity);
    const compare = {
      end: (a, b) => endKey(a) - endKey(b),
      total: (a, b) => a.cost.totalVnd - b.cost.totalVnd,
      new: (a, b) => (b.item.firstSeenAt || 0) - (a.item.firstSeenAt || 0),
    }[sort] || ((a, b) => endKey(a) - endKey(b));
    return [...rows].sort(compare);
  }

  function timeClass(item, now) {
    const left = (item.endTime || 0) - now;
    if (isEnded(item, now)) return '';
    if (left < CRITICAL_MS) return 'critical';
    return left < SOON_MS ? 'soon' : '';
  }

  function tag(text, level) {
    return h('span', { class: `yh-tag ${LEVEL_CLASS[level] || level || ''}`, text });
  }

  function rowHeader({ item, info, cost }, ctx) {
    const ended = isEnded(item, ctx.now);
    const bids = item.isFixedPrice ? 'giá cố định' : `${item.bids} bid`;
    const risky = info.risky > 0 ? tag(`${info.risky} rủi ro`, 'bad') : null;
    return h(
      'div',
      { class: 'yh-head' },
      h('span', { class: 'row-thumb' }, icon('tray', 18), item.image ? h('img', { src: item.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null),
      h(
        'div',
        { class: 'row-main' },
        h('div', { class: 'row-title' }, h('span', { class: 'row-name', text: info.heading.name }), h('span', { class: 'tag', text: info.heading.series })),
        h('div', { class: 'row-sub', title: item.title, text: item.title }),
        h('div', { class: 'yh-tags' }, tag(info.heading.kind, 'info'), tag(info.condition.label, info.condition.level), tag(`Người bán: ${info.seller.label}`, VERDICT_CLASS[info.seller.verdict]), risky)
      ),
      h(
        'div',
        { class: 'row-side' },
        h('div', { class: 'row-price', title: 'Tổng ước tính về tới địa chỉ của bạn', text: `≈ ${formatMoney(cost.totalVnd)}` }),
        h('div', { class: 'row-time', text: `${formatYen(item.price)} · ${bids}` }),
        h('div', { class: `row-time ${timeClass(item, ctx.now)}`, text: ended ? 'Đã kết thúc' : `Còn ${formatRemaining(item.endTime - ctx.now)}` })
      )
    );
  }

  function noteList(title, notes, emptyText) {
    return h(
      'section',
      { class: 'yh-block' },
      h('h3', { text: title }),
      notes.length === 0 ? h('p', { class: 'secondary small', text: emptyText }) : h('ul', { class: 'yh-notes' }, notes.map((note) => h('li', { class: LEVEL_CLASS[note.level] || '' }, h('span', { class: 'yh-bullet', 'aria-hidden': 'true' }), note.label)))
    );
  }

  function costBlock(cost) {
    return h(
      'section',
      { class: 'yh-block wide' },
      h('h3', { text: 'Chi phí về tới địa chỉ của bạn (ước tính)' }),
      h(
        'table',
        { class: 'yh-cost' },
        h(
          'tbody',
          null,
          cost.lines.map((line) =>
            h('tr', { class: line.estimated ? 'estimated' : '' }, h('td', { text: line.label }), h('td', { text: line.jpy === undefined ? '' : formatYen(line.jpy) }), h('td', { text: formatMoney(Math.round(line.vnd)) }))
          ),
          h('tr', { class: 'total' }, h('td', { text: 'Tổng (làm tròn nghìn)' }), h('td', { text: formatYen(cost.jpyTotal) }), h('td', { text: formatMoney(cost.totalVnd) }))
        )
      ),
      h('p', { class: 'hint', text: 'Tính theo giá hiện tại; giá chốt thường cao hơn. Dòng in nghiêng là ước đoán — chỉnh mức phí ở nút "Phí về VN".' })
    );
  }

  function rowDetail({ item, info, cost }) {
    const sellerNotes = info.seller.lines.map((label) => ({ label, level: 'info' }));
    const detailMissing = item.detailAt ? null : h('p', { class: 'hint', text: 'Chưa đọc trang chi tiết của món này (số đánh giá người bán, mô tả, ship). Quét lại để cập nhật.' });
    const open = (url) => root.desktopApp.openExternal(url);
    return h(
      'div',
      { class: 'yh-detail' },
      detailMissing,
      h(
        'div',
        { class: 'yh-grid' },
        noteList('Tình trạng sản phẩm', [{ label: info.condition.label, level: info.condition.level }, ...info.notes], ''),
        noteList(`Người bán — ${info.seller.label}`, sellerNotes, ''),
        noteList('Cách bán & gửi hàng', info.listing, 'Không có lưu ý.'),
        costBlock(cost)
      ),
      item.description ? h('details', { class: 'yh-desc' }, h('summary', { text: 'Mô tả gốc của người bán (tiếng Nhật)' }), h('p', { text: item.description })) : null,
      h(
        'div',
        { class: 'yh-actions' },
        h('button', { type: 'button', class: 'btn primary', onClick: () => open(item.url) }, icon('external', 14), 'Mở trên Yahoo'),
        item.seller && item.seller.listUrl ? h('button', { type: 'button', class: 'btn', onClick: () => open(item.seller.listUrl) }, icon('person', 14), 'Các món khác của người bán') : null
      )
    );
  }

  function itemRow(row, ctx) {
    const isOpen = ctx.ui.yahooOpenId === row.item.id;
    const toggle = () => ctx.patch({ yahooOpenId: isOpen ? null : row.item.id });
    return h(
      'li',
      { class: `yh-row${isOpen ? ' open' : ''}${isEnded(row.item, ctx.now) ? ' is-ended' : ''}`, dataset: { key: row.item.id } },
      h('button', { type: 'button', class: 'yh-toggle', 'aria-expanded': isOpen ? 'true' : 'false', onClick: toggle }, rowHeader(row, ctx)),
      isOpen ? rowDetail(row) : null
    );
  }

  function select(options, value, onChange, label) {
    const node = h('select', { class: 'popup-button', 'aria-label': label, onChange: (event) => onChange(event.target.value) }, options.map(([id, text]) => h('option', { value: id, text })));
    node.value = value;
    return node;
  }

  function scanStatusText(status, now) {
    if (status.running) return status.phase || 'Đang quét…';
    if (!status.finishedAt) return 'Chưa quét lần nào';
    const when = formatAgo(now - status.finishedAt);
    if (status.outcome === 'error') return `${OUTCOMES.error} ${when}: ${status.error || ''}`;
    const failed = status.failed ? ` · ${status.failed} trang lỗi` : '';
    return `${OUTCOMES[status.outcome] || 'Quét xong'} ${when}${failed}`;
  }

  async function toggleScan(ctx) {
    const { store, sheets } = ctx;
    if (store.state.yahoo.status.running) return store.yahooStop();
    const reply = await store.yahooScan();
    if (!reply || !reply.ok) sheets.toast(reply && reply.reason === 'busy' ? 'Đang quét Yahoo rồi' : 'Bản này chưa hỗ trợ quét Yahoo');
    return undefined;
  }

  function toolbar(ctx) {
    const { ui, state } = ctx;
    const status = state.yahoo.status;
    const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Tìm tên robo (Gao King, ガオキング…)', 'aria-label': 'Tìm món Yahoo', autocomplete: 'off', value: ui.yahooQuery || '' });
    search.addEventListener('input', () => ctx.patch({ yahooQuery: search.value }, { keepFocus: true }));
    const seriesOptions = [['', 'Cả 5 series'], ...SERIES.map((series) => [series.id, series.label])];
    return h(
      'div',
      { class: 'yh-toolbar' },
      h(
        'div',
        { class: 'page-search yh-tools' },
        h('div', { class: 'search' }, icon('search', 14), search),
        select(seriesOptions, ui.yahooSeries || '', (value) => ctx.patch({ yahooSeries: value }), 'Series'),
        select(KIND_FILTERS, ui.yahooKind || 'main', (value) => ctx.patch({ yahooKind: value }), 'Loại món'),
        select(SORTS, ui.yahooSort || 'end', (value) => ctx.patch({ yahooSort: value }), 'Sắp xếp')
      ),
      h(
        'div',
        { class: 'yh-tools' },
        h('button', { type: 'button', class: `btn ${status.running ? '' : 'primary'}`, onClick: () => toggleScan(ctx) }, icon(status.running ? 'stop' : 'refresh', 14), status.running ? 'Dừng quét' : 'Quét Yahoo'),
        h('button', { type: 'button', class: `btn${ui.yahooShowFees ? ' active' : ''}`, 'aria-pressed': ui.yahooShowFees ? 'true' : 'false', onClick: () => ctx.patch({ yahooShowFees: !ui.yahooShowFees }) }, icon('sliders', 14), 'Phí về VN'),
        h('label', { class: 'yh-check' }, h('input', { type: 'checkbox', checked: Boolean(ui.yahooShowEnded), onChange: (event) => ctx.patch({ yahooShowEnded: event.target.checked }) }), 'Hiện món đã kết thúc'),
        h('span', { class: `secondary small yh-status${status.outcome === 'error' && !status.running ? ' error' : ''}`, 'aria-live': 'polite' }, status.running ? h('span', { class: 'spinner small', 'aria-hidden': 'true' }) : null, scanStatusText(status, ctx.now))
      )
    );
  }

  function feeInput(name, value, label) {
    return h('input', { type: 'number', name, value: String(value), min: '0', step: 'any', 'aria-label': label, inputmode: 'decimal' });
  }

  function feePanel(ctx) {
    const fees = ctx.state.yahoo.fees;
    const form = h(
      'form',
      { class: 'yh-fees', onSubmit: (event) => saveFees(event, ctx) },
      h('h3', { text: 'Phí về tới địa chỉ của bạn' }),
      fees.isCustom ? null : h('p', { class: 'yh-warn', text: 'Đang dùng mức phí mặc định (ước lượng). Hãy nhập theo bảng phí dịch vụ mua hộ bạn dùng (bidbot) để tổng tiền sát thực tế.' }),
      h(
        'div',
        { class: 'yh-fee-grid' },
        FEE_FIELDS.map(([name, label, unit, hint]) => h('label', { class: 'yh-field' }, h('span', { text: label }), h('div', { class: 'yh-input' }, feeInput(name, fees[name], label), h('small', { text: unit })), hint ? h('small', { class: 'hint', text: hint }) : null)),
        WEIGHT_FIELDS.map((kind) => h('label', { class: 'yh-field' }, h('span', { text: `Cân ước tính: ${KINDS[kind]}` }), h('div', { class: 'yh-input' }, feeInput(`weight-${kind}`, fees.weightKg[kind], `Cân ${KINDS[kind]}`), h('small', { text: 'kg' }))))
      ),
      h('p', { class: 'hint', text: 'Công thức (theo bidbot): giá món + ship nội địa Nhật + phí mua hộ (+ phí thanh toán %) quy ra ₫, cộng ship quốc tế theo cân, thuế nhập khẩu và phí giao tới địa chỉ.' }),
      h('div', { class: 'yh-actions' }, h('button', { type: 'submit', class: 'btn primary', text: 'Lưu mức phí' }), h('button', { type: 'button', class: 'btn', text: 'Về mặc định', onClick: () => resetFees(ctx) }))
    );
    return form;
  }

  async function saveFees(event, ctx) {
    event.preventDefault();
    const data = new FormData(event.target);
    const value = (name) => data.get(name);
    const fees = Object.fromEntries(FEE_FIELDS.map(([name]) => [name, value(name)]));
    const weightKg = Object.fromEntries(WEIGHT_FIELDS.map((kind) => [kind, value(`weight-${kind}`)]));
    // readFees chặn số sai / ngoài khoảng; lưu bản đã làm sạch.
    const clean = root.YahooFees.readFees({ ...fees, weightKg: { ...DEFAULT_FEES.weightKg, ...weightKg } });
    const { isCustom, ...stored } = clean;
    await ctx.store.saveYahooFees(stored);
    ctx.sheets.toast('Đã lưu mức phí');
  }

  async function resetFees(ctx) {
    const ok = await ctx.sheets.confirmSheet({ title: 'Về mức phí mặc định?', message: 'Các mức phí bạn đã nhập sẽ bị thay bằng giá trị ước lượng mặc định.', confirmLabel: 'Về mặc định' });
    if (ok) await ctx.store.resetYahooFees();
  }

  function emptyState(hasAny) {
    return h(
      'div',
      { class: 'empty' },
      icon('search', 34),
      h('h2', { text: hasAny ? 'Không có món khớp bộ lọc' : 'Chưa có kèo Yahoo nào' }),
      h('p', { class: 'secondary', text: hasAny ? 'Thử đổi series, loại món hoặc bật "Hiện món đã kết thúc".' : 'Bấm "Quét Yahoo" để tìm robo hợp thể, mảnh lẻ và linh kiện của Gaoranger, Dekaranger, Abaranger, Hurricaneger, Boukenger.' })
    );
  }

  /** Dữ liệu đã lọc + đánh giá + chi phí, để trang và phụ đề dùng chung. */
  function rowsFor(ctx) {
    const { yahoo } = ctx.state;
    const items = filterItems(yahoo.items, ctx.ui, ctx.now);
    const rows = items.map((item) => ({ item, info: assess(item), cost: estimate(item, yahoo.fees) }));
    return sortItems(rows, ctx.ui.yahooSort, ctx.now);
  }

  function render(container, ctx) {
    const rows = rowsFor(ctx);
    const scroller = container.querySelector('.list-scroll');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const body = rows.length === 0 ? emptyState(ctx.state.yahoo.items.length > 0) : h('ul', { class: 'yh-rows' }, rows.map((row) => itemRow(row, ctx)));
    const swapped = swapIfChanged(container, [h('div', { class: 'list-scroll' }, toolbar(ctx), ctx.ui.yahooShowFees ? feePanel(ctx) : null, body)]);
    if (swapped && scrollTop) container.querySelector('.list-scroll').scrollTop = scrollTop;
  }

  function subtitle(state, ui, now) {
    const live = state.yahoo.items.filter((item) => !isEnded(item, now));
    const shown = filterItems(state.yahoo.items, ui, now).length;
    return `${shown} món đang hiện · ${live.length} món còn hạn`;
  }

  root.AppYahoo = { render, subtitle };
})(globalThis);
