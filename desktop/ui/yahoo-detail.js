'use strict';

// Ngăn chi tiết của món Yahoo đang chọn (ảnh, tổng tiền về VN có ô "thử giá bid", tình trạng, người bán,
// cách gửi, mô tả gốc) và popup cài đặt mức phí về VN (xem trước tổng tiền ngay khi gõ).
(function (root) {
  if (!root.YahooFees || !root.YahooMarket || !root.AppYahoo) return;
  const { h, icon, swapIfChanged, enter, activate } = root.AppDom;
  const { formatMoney } = root.AppFormat;
  const { estimate, readFees, packageFor, LIMITS, PACKAGE_LIMITS, AIR_ECONOMY, AIR_EXPRESS } = root.YahooFees;
  const { KINDS } = root.YahooAssess;
  const { spanDays, MIN_SAMPLES } = root.YahooMarket;
  const { timeStatus, formatYen, formatPrice, SERIES_SHORT, SOURCE_LABELS, sourceOf, isShop, isFixedShop } = root.AppYahoo;
  const { REGIONS } = root.YahooFees;

  const LEVEL_CLASS = { bad: 'critical', warn: 'soon', info: '', good: 'live' };
  const VERDICT_CLASS = { good: 'live', ok: '', warn: 'soon' };
  const TIME_LABEL = { critical: 'Sắp hết giờ', soon: 'Sắp kết thúc', live: 'Đang đấu', ended: 'Đã kết thúc', unknown: 'Chưa rõ hạn' };
  let lastShownId = null;

  // --- Ngăn chi tiết ---

  function gallery(item) {
    const urls = Array.isArray(item.images) && item.images.length > 0 ? item.images : item.image ? [item.image] : [];
    if (urls.length === 0) return null;
    const main = h('img', { class: 'detail-photo', src: urls[0], alt: '', referrerpolicy: 'no-referrer', onError: (event) => event.target.remove() });
    if (urls.length === 1) return main;
    const thumbs = urls.map((url, index) =>
      h('button', {
        type: 'button',
        class: 'yh-shot',
        'aria-label': `Ảnh ${index + 1}`,
        'aria-pressed': String(index === 0),
        onClick: (event) => {
          main.src = url;
          event.currentTarget.parentElement.querySelectorAll('.yh-shot').forEach((node) => node.setAttribute('aria-pressed', String(node === event.currentTarget)));
        },
      }, h('img', { src: url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }))
    );
    return h('div', { class: 'yh-gallery' }, main, h('div', { class: 'yh-shots' }, thumbs));
  }

  const GROUP_TITLES = { buyee: 'Mua hộ ở Nhật', ak: 'AK Express (Nhật → nhà bạn)', intl: 'Gửi về Việt Nam (ước lượng)', tax: 'Thuế' };
  const groupTitle = (group, cost) => (group === 'local' ? `Mua ở ${(REGIONS[cost.currency] || {}).country || 'nước ngoài'}` : GROUP_TITLES[group] || '');
  const foreignAmount = (line, cost) => (line.local !== undefined ? formatPrice(line.local, cost.currency) : line.jpy !== undefined ? formatYen(line.jpy) : '');

  function costRows(cost) {
    const rows = [];
    let group = null;
    cost.lines.forEach((line) => {
      if (line.group !== group) {
        group = line.group;
        rows.push(h('tr', { class: 'group' }, h('th', { colspan: '3', text: groupTitle(group, cost) })));
      }
      rows.push(h('tr', { class: line.estimated ? 'estimated' : '' }, h('td', { text: line.label }), h('td', { text: foreignAmount(line, cost) }), h('td', { text: formatMoney(Math.round(line.vnd)) })));
    });
    const subtotal = cost.currency === 'JPY' ? formatYen(cost.jpyTotal) : formatPrice(cost.localTotal, cost.currency);
    rows.push(h('tr', { class: 'total' }, h('td', { text: 'Tổng' }), h('td', { text: subtotal }), h('td', { text: formatMoney(cost.totalVnd) })));
    return rows;
  }

  // Giá thử và kiện hàng nhập tay cho từng món (giữ trong phiên làm việc, không lưu).
  const drafts = new Map();
  const PARCEL_FIELDS = [['kg', 'Cân', 'kg'], ['l', 'Dài', 'cm'], ['w', 'Rộng', 'cm'], ['h', 'Cao', 'cm']];

  function numberInput(value, placeholder, label, onInput) {
    const input = h('input', { type: 'text', inputmode: 'decimal', placeholder, 'aria-label': label, autocomplete: 'off', value: value === undefined ? '' : String(value) });
    input.addEventListener('input', () => onInput(input));
    return input;
  }

  const hintText = (hint) =>
    [hint.sizeCm ? `size ${hint.sizeCm}` : '', hint.maxKg ? `tối đa ${hint.maxKg} kg` : '', hint.kg ? `ghi ${hint.kg} kg` : ''].filter(Boolean).join(', ');

  // Thẻ tổng tiền: gõ giá bid định trả hoặc cân / kích thước thật của kiện thì tổng tiền và bảng phí đổi
  // ngay (cập nhật tại chỗ, không vẽ lại cả ngăn).
  function costCard(item, fees) {
    const draft = drafts.get(item.id) || { bid: '', parcel: {} };
    const big = h('div', { class: 'big-price' });
    const caption = h('p', { class: 'secondary small' });
    const parcelNote = h('p', { class: 'secondary small' });
    const worstNote = h('p', { class: 'secondary small' });
    const body = h('tbody');
    const parse = (text) => Number(String(text).replace(',', '.').replace(/[^\d.]/g, ''));
    const recompute = () => {
      const bid = draft.bid ? parse(draft.bid) : NaN;
      const filled = PARCEL_FIELDS.filter(([key]) => draft.parcel[key]).length;
      const parcel = filled > 0 ? Object.fromEntries(PARCEL_FIELDS.map(([key]) => [key, draft.parcel[key] ? parse(draft.parcel[key]) : undefined])) : undefined;
      const cost = estimate(item, fees, Number.isFinite(bid) && bid > 0 ? bid : undefined, parcel);
      big.textContent = `≈ ${formatMoney(cost.totalVnd)}`;
      const money = (value) => formatPrice(value, item.currency);
      if (Number.isFinite(bid) && bid > 0) caption.textContent = isFixedShop(item) ? `Nếu mua với ${money(bid)}.` : `Nếu thắng với ${money(bid)}.`;
      else caption.textContent = isFixedShop(item) ? `Theo giá bán ${money(item.price)}.` : `Theo giá hiện tại ${money(item.price)}. Giá chốt thường cao hơn.`;
      const { ship } = cost;
      const origin = parcel ? 'Kiện bạn nhập' : cost.parcelFromSeller ? `Kiện ước theo người bán (${hintText(item.parcelHint)})` : 'Kiện ước theo loại món';
      parcelNote.textContent = `${origin}: ${ship.actualKg} kg thực, ${ship.volumeKg} kg thể tích${ship.bulky ? ' → hàng cồng kềnh' : ''}.`;
      worstNote.textContent = cost.worstVnd ? `Nếu kiện chạm mức trần của khung: ≈ ${formatMoney(cost.worstVnd)}.` : '';
      body.replaceChildren(...costRows(cost));
      drafts.set(item.id, draft);
    };
    const tryLabel = isFixedShop(item) ? 'Thử với giá khác' : 'Thử với giá bid';
    const bidInput = numberInput(draft.bid, String(item.price), tryLabel, (input) => {
      draft.bid = input.value;
      recompute();
    });
    const defaults = packageFor(item, fees);
    const parcelInputs = PARCEL_FIELDS.map(([key, label, unit]) =>
      h('label', { class: 'yh-mini-field' }, h('span', { text: label }), h('span', { class: 'unit-input' }, numberInput(draft.parcel[key], String(defaults[key]), `${label} (${unit})`, (input) => {
        draft.parcel = { ...draft.parcel, [key]: input.value };
        recompute();
      }), h('span', { class: 'unit', text: unit })))
    );
    recompute();
    const setBid = (value) => {
      draft.bid = String(value);
      bidInput.value = draft.bid;
      recompute();
      enter(big, { y: -4, duration: 200 });
    };
    const bids = isFixedShop(item) ? `${SOURCE_LABELS[sourceOf(item)]} · giá cố định` : item.isFixedPrice ? 'Giá cố định' : `${item.bids} lượt bid`;
    const facts = [bids, item.buyNow ? `Mua ngay ${formatYen(item.buyNow)}` : ''].filter(Boolean).join(' · ');
    const node = h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Tổng về tới nhà bạn (ước tính)' }),
      big,
      caption,
      worstNote,
      h('p', { class: 'secondary small', text: facts }),
      h('label', { class: 'yh-try' }, h('span', { text: tryLabel }), h('span', { class: 'unit-input' }, h('span', { class: 'unit', text: formatPrice(0, item.currency).replace(/0$/, '') }), bidInput)),
      h('details', { class: 'yh-breakdown' }, h('summary', { text: 'Chi tiết phí' }), h('table', { class: 'yh-cost' }, body)),
      h(
        'details',
        { class: 'yh-breakdown' },
        h('summary', { text: 'Cân & kích thước kiện' }),
        h('div', { class: 'yh-parcel' }, parcelInputs),
        parcelNote,
        h('p', { class: 'hint', text: 'Lấy từ mô tả / ảnh của người bán nếu có. Cân thể tích = Dài × Rộng × Cao / 6000.' })
      ),
      REGIONS[item.currency]
        ? h('p', { class: 'yh-hint-warn', text: `Phí mua hộ và cước ${REGIONS[item.currency].country} → VN là ước lượng — sửa trong "Phí về VN".` })
        : fees.isCustom ? null : h('p', { class: 'yh-hint-warn', text: 'Tỷ giá và phí Buyee đang là mặc định — bấm "Phí về VN" để kiểm tra.' })
    );
    return { node, setBid };
  }

  // --- Giá thị trường (món giống đã bán trên Yahoo) ---

  const DEAL_CHIP = { great: 'live', good: 'live', fair: '', high: 'critical', early: 'soon', unknown: '' };
  const shortDate = (time) => (time ? new Date(time).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) : '');

  function dealSentence(item, deal, fees, now) {
    const status = timeStatus(item, now);
    const what = { fixed: 'Giá bán', closing: 'Giá hiện tại', buynow: 'Giá mua ngay' }[deal.mode] || 'Giá hiện tại';
    if (deal.verdict === 'early') return `Đấu giá còn ${status.text} nên giá sẽ còn lên — chưa chấm được. Theo dõi và đặt bid tối đa bên dưới.`;
    const direction = deal.percent < 0 ? `rẻ hơn ${Math.abs(deal.percent)}%` : deal.percent > 0 ? `đắt hơn ${deal.percent}%` : 'bằng';
    const saving = deal.savingJpy > 0 ? ` (≈ ${formatMoney(Math.round((deal.savingJpy * fees.rateVndPerJpy) / 1000) * 1000)} so với mua giá thường)` : '';
    const rising = deal.mode === 'closing' && status.left ? ` Còn ${status.text}, giá có thể còn lên.` : '';
    const shown = item.currency && item.currency !== 'JPY' ? `${formatPrice(item.price, item.currency)} (≈ ${formatYen(deal.price)})` : formatYen(deal.price);
    return `${what} ${shown} ${direction} giá chốt thường${saving}.${rising}`;
  }

  const SAMPLE_LINKS = {
    mercari: (id) => `https://jp.mercari.com/item/${id}`,
    offmall: (id) => `https://netmall.hardoff.co.jp/product/${id}/`,
    surugaya: (id) => `https://www.suruga-ya.jp/product/detail/${id}`,
    ruten: (id) => `https://www.ruten.com.tw/item/show?${id}`,
    carousell: (id) => `https://www.carousell.com.hk/p/${id}/`,
  };
  function sampleLink(sampleId) {
    const [prefix, rest] = String(sampleId).includes(':') ? String(sampleId).split(':') : ['yahoo', sampleId];
    return { url: (SAMPLE_LINKS[prefix] || ((id) => `https://auctions.yahoo.co.jp/jp/auction/${id}`))(rest), source: SOURCE_LABELS[prefix] || 'Yahoo' };
  }

  function soldList(market) {
    return h(
      'ul',
      { class: 'yh-sold' },
      market.recent.map((sample) =>
        h(
          'li',
          { title: sample.title },
          h('button', { type: 'button', class: 'yh-sold-link', title: `${sampleLink(sample.id).source}: ${sample.title}`, onClick: () => root.desktopApp.openExternal(sampleLink(sample.id).url) }, sample.title),
          h('span', { class: 'yh-sold-date', text: shortDate(sample.endTime) }),
          h('span', { class: 'yh-sold-price', text: formatYen(sample.price) })
        )
      )
    );
  }

  function marketCard(row, ctx, setBid) {
    const { item, deal, market } = row;
    const { fees } = ctx.state.yahoo;
    const hasData = Object.keys((ctx.state.yahoo.market && ctx.state.yahoo.market.samples) || {}).length > 0;
    const label = h('h3', { class: 'card-label' }, 'Giá thị trường trên Yahoo', h('span', { class: `chip ${DEAL_CHIP[deal.verdict] || ''}`, text: deal.label }));
    if (!market) {
      const text = hasData ? `Chưa có đủ ${MIN_SAMPLES} món giống món này đã bán gần đây để so giá.` : 'Bấm Quét để lấy giá các món đã bán và chấm kèo.';
      return h('section', { class: 'card' }, label, h('p', { class: 'secondary small', text }));
    }
    const days = spanDays(market, ctx.now);
    const scope = market.match === 'exact' ? 'cùng món' : 'món tương tự (cùng robo chính)';
    const tier = market.sameTier ? `cùng tình trạng ${market.tierLabel}` : 'mọi tình trạng';
    // Bid tối đa tính bằng yên; món ở chợ nước ngoài thì quy về tiền của chợ đó.
    const region = REGIONS[item.currency];
    const targetLocal = region ? Math.floor((deal.targetBid * fees.rateVndPerJpy) / fees[`${region.key}RateVnd`]) : deal.targetBid;
    const target = estimate(item, fees, targetLocal).totalVnd;
    const targetText = region ? `${formatPrice(targetLocal, item.currency)} (≈ ${formatYen(deal.targetBid)})` : formatYen(deal.targetBid);
    return h(
      'section',
      { class: `card yh-market ${deal.verdict}` },
      label,
      h('div', { class: 'yh-market-head' }, h('span', { class: 'yh-market-median', text: formatYen(market.median) }), h('span', { class: 'secondary small', text: 'giá chốt thường' })),
      h('p', { class: 'secondary small', text: `Khoảng ${formatYen(market.low)} – ${formatYen(market.high)} · ${market.count} ${scope} đã bán${days ? ` trong ${days} ngày` : ''} · ${tier}` }),
      h('p', { class: 'yh-market-verdict', text: dealSentence(item, deal, fees, ctx.now) }),
      h(
        'div',
        { class: 'yh-target' },
        h('div', {}, h('div', { class: 'small', text: `${isFixedShop(item) ? 'Nên trả tối đa' : 'Nên bid tối đa'} ${targetText}` }), h('div', { class: 'secondary small', text: `≈ ${formatMoney(target)} về tới nhà` })),
        h('button', { type: 'button', class: 'btn small', onClick: () => setBid(targetLocal), title: 'Tính tổng tiền với giá này ở thẻ trên' }, 'Thử giá này')
      ),
      h('details', { class: 'yh-breakdown' }, h('summary', { text: `${market.recent.length} món đã bán gần nhất` }), soldList(market))
    );
  }

  function noteCard(title, notes, extra) {
    if (notes.length === 0) return null;
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label' }, title, extra || null),
      h('ul', { class: 'yh-notes' }, notes.map((note) => h('li', { class: LEVEL_CLASS[note.level] || '' }, h('span', { class: 'yh-bullet', 'aria-hidden': 'true' }), note.label)))
    );
  }

  function sellerCard(item, info) {
    const notes = info.seller.lines.map((label) => ({ label, level: 'info' }));
    const badge = h('span', { class: `chip ${VERDICT_CLASS[info.seller.verdict]}`, text: info.seller.label });
    return noteCard('Người bán', notes, badge);
  }

  function actions(item, ctx) {
    const open = (url) => root.desktopApp.openExternal(url);
    const copy = async () => {
      await navigator.clipboard.writeText(item.url);
      ctx.sheets.toast('Đã sao chép link');
    };
    return h(
      'div',
      { class: 'detail-actions' },
      h('button', { type: 'button', class: 'btn primary wide', onClick: () => open(item.url) }, icon('external', 14), `Mở trên ${SOURCE_LABELS[sourceOf(item)] || 'Yahoo'}`),
      item.buyeeUrl ? h('button', { type: 'button', class: 'btn wide', onClick: () => open(item.buyeeUrl), title: 'Trang món này trên Buyee để đặt mua hộ' }, icon('external', 14), 'Mua qua Buyee') : null,
      item.seller && item.seller.listUrl ? h('button', { type: 'button', class: 'btn wide', onClick: () => open(item.seller.listUrl) }, icon('person', 14), 'Các món khác của người bán') : null,
      h('button', { type: 'button', class: 'btn wide', onClick: copy }, icon('tray', 14), 'Sao chép link')
    );
  }

  /** Số liệu app đã tính, gửi kèm để AI nhận xét giá có đáng không. */
  function aiContext({ item, cost, deal, market }, fees) {
    const price = `Giá đang hỏi ${formatPrice(item.price, item.currency)}, tổng về Việt Nam khoảng ${formatMoney(cost.totalVnd)}.`;
    if (!market) return price;
    return `${price} Món tương tự đã bán thường ${formatYen(market.median)} (${market.count} món); app đề nghị trả tối đa ${formatYen(deal.targetBid)}; tỷ giá ${fees.rateVndPerJpy} ₫/¥.`;
  }

  function renderDetail(container, ctx) {
    const row = ctx.yahooSelected;
    if (!row) {
      lastShownId = null;
      swapIfChanged(container, [h('div', { class: 'placeholder' }, icon('search', 30), h('p', { text: 'Chọn một món để xem chi tiết' }))]);
      return;
    }
    const { item, info } = row;
    const status = timeStatus(item, ctx.now);
    const scroller = container.querySelector('.detail-scroll');
    const scrollTop = scroller && lastShownId === item.id ? scroller.scrollTop : 0;
    const cost = costCard(item, ctx.state.yahoo.fees);
    const content = h(
      'div',
      { class: 'detail-scroll' },
      h('button', { type: 'button', class: 'detail-close', 'aria-label': 'Đóng chi tiết (Esc)', title: 'Đóng (Esc)', ...activate(() => ctx.patch({ yahooSelectedId: null })) }, icon('close', 13)),
      gallery(item),
      root.AppWatch.bar(item, ctx),
      h('div', { class: 'yh-chips' }, h('span', { class: `chip ${status.kind}`, text: isFixedShop(item) ? `${SOURCE_LABELS[sourceOf(item)]} · ${status.text}` : status.kind === 'ended' || status.kind === 'unknown' ? TIME_LABEL[status.kind] : `${TIME_LABEL[status.kind]} · còn ${status.text}` }), h('span', { class: 'chip', text: SERIES_SHORT[item.series] || '' }), h('span', { class: 'chip', text: info.heading.kind })),
      h('h2', { class: 'detail-title', text: info.heading.name }),
      h('p', { class: 'secondary small yh-jp', text: item.title }),
      item.detailAt || isShop(item) ? null : h('p', { class: 'notice', text: 'Chưa đọc trang chi tiết của món này (số đánh giá người bán, mô tả, ship). Lần quét sau sẽ bổ sung.' }),
      cost.node,
      ...root.AppWatch.cards(item, ctx, aiContext(row, ctx.state.yahoo.fees)),
      marketCard(row, ctx, cost.setBid),
      noteCard('Tình trạng sản phẩm', [{ label: info.condition.label, level: info.condition.level }, ...info.notes]),
      sellerCard(item, info),
      noteCard('Mua & gửi hàng', info.listing),
      item.description ? h('details', { class: 'card yh-desc' }, h('summary', { class: 'card-label', text: 'Mô tả gốc của người bán' }), h('p', { text: item.description })) : null,
      actions(item, ctx)
    );
    root.AppWatch.autoLoad(item, ctx);
    const swapped = swapIfChanged(container, [content]);
    const next = container.querySelector('.detail-scroll');
    if (swapped && scrollTop) next.scrollTop = scrollTop;
    lastShownId = item.id;
  }

  // --- Popup cài đặt phí ---

  const FEE_GROUPS = [
    ['Buyee & tỷ giá', 'Mua hộ trên Yahoo qua Buyee. Kiểm tra lại theo tài khoản Buyee và thẻ của bạn.', [
      ['rateVndPerJpy', 'Tỷ giá', '₫/¥', 'Tỷ giá thẻ / ngân hàng tính cho bạn'],
      ['buyeeServiceJpy', 'Phí dịch vụ Buyee mỗi món', '¥', ''],
      ['paymentFeePct', 'Phí thanh toán, đổi ngoại tệ', '%', 'Tính trên tiền yên'],
      ['fallbackDomesticJpy', 'Ship người bán → kho Buyee', '¥', 'Khi người bán chưa ghi phí ship'],
      ['buyeeToAkJpy', 'Ship kho Buyee → kho AK Express', '¥', 'Gửi nội địa Nhật, ước tính mỗi món'],
    ]],
    ['AK Express: Nhật → Việt Nam', 'Theo bảng giá AK Express áp dụng từ 22/08/2026.', [
      ['airEconomyPerKgVnd', 'Bay tiết kiệm (8–10 ngày)', '₫/kg', 'Không áp dụng hàng cồng kềnh, điện tử'],
      ['airExpressPerKgVnd', 'Bay nhanh 1–20 kg (3–5 ngày)', '₫/kg', ''],
      ['airExpressBulkPerKgVnd', 'Bay nhanh trên 20 kg', '₫/kg', ''],
      ['bulkyPerKgVnd', 'Phụ trội cồng kềnh', '₫/kg', 'Nhân phần cân thể tích vượt cân thực tế'],
      ['domesticBaseVnd', 'Cước nội địa VN 1–5 kg', '₫', ''],
      ['domesticExtraPerKgVnd', 'Cước nội địa từ kg thứ 6', '₫/kg', ''],
      ['consolidationVnd', 'Phí gom hàng tại Nhật', '₫', 'Chưa có trong bảng giá cước bay'],
      ['shockProofVnd', 'Gia cố chống sốc', '₫/thùng', 'AK tính 70.000 ₫ nếu bạn yêu cầu'],
      ['goodsSurchargeVnd', 'Phụ phí hàng hoá', '₫/chiếc', ''],
      ['importTaxPct', 'Thuế / phí nhập khẩu', '%', 'Tính trên giá món (áp dụng cho mọi nước)'],
    ]],
    ...[
      ['krw', 'Hàn Quốc (Daangn)', '₩', 'Daangn phần lớn giao tay: hỏi người bán có gửi 택배 tới kho mua hộ không.'],
      ['twd', 'Đài Loan (Ruten)', 'NT$', 'Người bán Ruten thường ghi phí ship trong nước; app dùng số đó nếu có.'],
      ['hkd', 'Hồng Kông (Carousell)', 'HK$', 'Nhiều người bán Carousell chỉ giao tay (交收): hỏi có gửi 順豐 / 郵寄 không.'],
    ].map(([key, country, symbol, note]) => [
      `${country}: ước lượng`,
      `${note} Mọi mức ở đây là ước lượng, sửa theo dịch vụ mua hộ / ship bạn dùng.`,
      [
        [`${key}RateVnd`, 'Tỷ giá', `₫/${symbol}`, ''],
        [`${key}LocalShip`, 'Ship người bán → kho mua hộ', symbol, 'Khi người bán chưa ghi'],
        [`${key}ServicePct`, 'Phí dịch vụ mua hộ', '%', 'Tính trên giá + ship trong nước'],
        [`${key}PerKgVnd`, 'Cước gửi về VN', '₫/kg', 'Theo cân tính cước (lớn hơn giữa cân thực và thể tích)'],
      ],
    ]),
  ];
  const PACKAGE_KINDS = ['robo', 'mecha', 'part', 'mini'];
  const SAMPLE = { price: 10000, shippingJpy: 1000, kind: 'robo' };

  function textInput(name, value, label) {
    return h('input', { type: 'text', inputmode: 'decimal', name, value: String(value), 'aria-label': label, autocomplete: 'off' });
  }

  function feeRow(name, label, unit, hint, value) {
    return h(
      'label',
      { class: 'prefs-row' },
      h('div', { class: 'prefs-text' }, h('span', { class: 'prefs-label', text: label }), hint ? h('small', { class: 'hint', text: hint }) : null),
      h('div', { class: 'prefs-control' }, h('span', { class: 'unit-input' }, textInput(name, value, label), h('span', { class: 'unit', text: unit })))
    );
  }

  function serviceRow(value) {
    const select = h('select', { class: 'popup-button', name: 'airService', 'aria-label': 'Tuyến bay' }, [[AIR_ECONOMY, 'Bay tiết kiệm'], [AIR_EXPRESS, 'Bay nhanh']].map(([id, text]) => h('option', { value: id, text })));
    select.value = value;
    return h('label', { class: 'prefs-row' }, h('div', { class: 'prefs-text' }, h('span', { class: 'prefs-label', text: 'Tuyến bay dùng để ước tính' })), h('div', { class: 'prefs-control' }, select));
  }

  function packageRow(kind, pkg) {
    const field = (key, unit) => h('span', { class: 'unit-input compact' }, textInput(`pkg-${kind}-${key}`, pkg[key], `${KINDS[kind]} ${key}`), h('span', { class: 'unit', text: unit }));
    return h(
      'div',
      { class: 'prefs-row yh-package-row' },
      h('div', { class: 'prefs-text' }, h('span', { class: 'prefs-label', text: KINDS[kind] })),
      h('div', { class: 'prefs-control yh-package' }, field('kg', 'kg'), field('l', 'D'), h('span', { class: 'times', text: '×' }), field('w', 'R'), h('span', { class: 'times', text: '×' }), field('h', 'C cm'))
    );
  }

  function readForm(form) {
    const data = new FormData(form);
    const raw = Object.fromEntries([...data.entries()].filter(([name]) => !name.startsWith('pkg-')));
    const packages = Object.fromEntries(PACKAGE_KINDS.map((kind) => [kind, Object.fromEntries(Object.keys(PACKAGE_LIMITS).map((key) => [key, data.get(`pkg-${kind}-${key}`)]))]));
    return readFees({ ...raw, packages });
  }

  // Số không hợp lệ hoặc ngoài khoảng: viền đỏ (khi lưu sẽ dùng giá trị đã chặn trong khoảng).
  function markInvalid(form) {
    form.querySelectorAll('input').forEach((input) => {
      const number = Number(input.value.replace(',', '.'));
      const key = input.name.startsWith('pkg-') ? input.name.split('-')[2] : input.name;
      const limits = LIMITS[key] || PACKAGE_LIMITS[key] || [0, Infinity];
      const bad = input.value.trim() === '' || !Number.isFinite(number) || number < limits[0] || number > limits[1];
      input.setAttribute('aria-invalid', String(bad));
    });
  }

  function previewCard() {
    const total = h('div', { class: 'big-price' });
    const split = h('p', { class: 'secondary small' });
    const note = h('p', { class: 'secondary small' });
    const update = (fees) => {
      const cost = estimate(SAMPLE, fees);
      total.textContent = `≈ ${formatMoney(cost.totalVnd)}`;
      split.textContent = `Buyee ${formatYen(cost.jpyTotal)} (≈ ${formatMoney(Math.round(cost.jpyTotal * fees.rateVndPerJpy))}) + AK Express ${formatMoney(cost.akVnd)}`;
      note.textContent = `Ví dụ: robo hợp thể ${formatYen(SAMPLE.price)}, ship người bán ${formatYen(SAMPLE.shippingJpy)}, kiện ${cost.ship.actualKg} kg thực / ${cost.ship.volumeKg} kg thể tích.`;
    };
    return { node: h('section', { class: 'card yh-preview', 'aria-live': 'polite' }, h('h3', { class: 'card-label', text: 'Xem trước' }), total, split, note), update };
  }

  function openFeeSheet(ctx) {
    const current = ctx.state.yahoo.fees;
    const preview = previewCard();
    const groups = FEE_GROUPS.map(([title, note, fields], index) =>
      h(
        'section',
        { class: 'prefs-group' },
        h('h2', { text: title }),
        h('div', { class: 'prefs-card' }, index === 1 ? serviceRow(current.airService) : null, fields.map(([name, label, unit, hint]) => feeRow(name, label, unit, hint, current[name]))),
        h('p', { class: 'footnote', text: note })
      )
    );
    const packages = h(
      'section',
      { class: 'prefs-group' },
      h('h2', { text: 'Kiện hàng ước tính theo loại món' }),
      h('div', { class: 'prefs-card' }, PACKAGE_KINDS.map((kind) => packageRow(kind, current.packages[kind]))),
      h('p', { class: 'footnote', text: 'Cân thực tế (cả hộp) và kích thước thùng Dài × Rộng × Cao (cm). Từng món có thể nhập kiện riêng ở ngăn chi tiết.' })
    );
    const finish = () => ctx.sheets.close();
    const form = h(
      'form',
      {
        class: 'sheet-body yh-fee-sheet',
        onInput: (event) => {
          markInvalid(event.currentTarget);
          preview.update(readForm(event.currentTarget));
        },
        onChange: (event) => preview.update(readForm(event.currentTarget)),
        onSubmit: async (event) => {
          event.preventDefault();
          const { isCustom, ...stored } = readForm(event.currentTarget);
          await ctx.store.saveYahooFees(stored);
          finish();
          ctx.sheets.toast('Đã lưu mức phí về VN');
        },
      },
      h('header', { class: 'yh-sheet-head' }, h('h2', { text: 'Phí về tới nhà bạn' }), h('p', { class: 'secondary small', text: 'Yahoo → Buyee → kho AK Express ở Nhật → AK Express bay về Việt Nam → giao tới nhà.' })),
      current.isCustom ? null : h('p', { class: 'notice', text: 'Cước AK Express đã theo bảng giá. Tỷ giá và phí Buyee là mặc định — kiểm tra rồi bấm Lưu.' }),
      preview.node,
      h('div', { class: 'yh-fee-groups' }, groups, packages),
      h(
        'div',
        { class: 'sheet-actions yh-sheet-actions' },
        h('button', { type: 'button', class: 'btn danger-text', text: 'Về mặc định', onClick: async () => {
          await ctx.store.resetYahooFees();
          finish();
          ctx.sheets.toast('Đã về mức phí mặc định');
        } }),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', text: 'Huỷ', onClick: finish }),
        h('button', { type: 'submit', class: 'btn primary', text: 'Lưu' })
      )
    );
    preview.update(current);
    ctx.sheets.open(form);
  }

  root.AppYahooDetail = { renderDetail, openFeeSheet };
})(globalThis);
