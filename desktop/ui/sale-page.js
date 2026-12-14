'use strict';

// Trang "Kèo giá hời": bài đăng bán trong các nhóm, kèm món AI nhận ra, tình trạng và đánh giá giá so với
// Lịch sử giá. Bấm một dòng để xem ảnh, nội dung và lý do ở ngăn chi tiết.
(function (root) {
  const SHOWN = 200;
  const FILTERS = [['worth', 'Đáng xem'], ['good', 'Chỉ hời'], ['all', 'Tất cả']];
  const SORTS = [['newest', 'Mới nhất'], ['best', 'Hời nhất']];
  // Nhãn và màu (dùng lại các lớp .chip sẵn có).
  const VERDICTS = {
    good: { label: 'Hời', tone: 'live' },
    fair: { label: 'Giá ổn', tone: '' },
    high: { label: 'Đắt', tone: 'critical' },
    unknown: { label: 'Chưa rõ', tone: '' },
    pending: { label: 'Chờ AI', tone: 'soon' },
  };
  const CONDITIONS = { new: 'Mới', 'like-new': 'Như mới', used: 'Đã dùng', damaged: 'Hỏng / lỗi', unknown: '' };
  const FAILURES = { 'no-key': 'Chưa có khoá AI: dán khoá ở Cài đặt', unsupported: 'Bản này chưa gọi được AI', missing: 'Bài này không còn trong danh sách' };
  const FACEBOOK_URL = /^https:\/\/(?:www|web)\.facebook\.com\//;

  // Nhớ giữa các lần vẽ để nút không bấm được hai lần trong lúc chờ AI.
  let busyKey = '';

  const rowsOf = (state, filter, query, sort = 'newest') =>
    root.AuctionSale.selectRows({ listings: state.sales, analyses: state.saleAnalyses, hiddenAuthors: state.hiddenAuthors, filter, query, sort });

  const inCategory = (rows, name) => (name ? rows.filter((row) => root.AppSaleCategory.categoryOf(row) === name) : rows);

  // Hàng ảnh đại diện: bấm một nhóm để lọc, bấm lại để bỏ.
  function categoryBar(ctx, rows) {
    const { h } = root.AppDom;
    const current = ctx.ui.salesCategory;
    const pick = (name) => () => ctx.patch({ salesCategory: name, saleKey: null });
    const counts = rows.reduce((all, row) => {
      const name = root.AppSaleCategory.categoryOf(row);
      return { ...all, [name]: (all[name] || 0) + 1 };
    }, {});
    return h(
      'div',
      { class: 'art-bar', role: 'toolbar', 'aria-label': 'Lọc theo loại đồ' },
      root.AppCategoryArt.chip({ label: 'Tất cả', count: rows.length, pressed: !current, onClick: pick(''), fallbackIcon: 'list' }),
      root.AppSaleCategory.CATEGORIES.map(({ name, label, art }) =>
        root.AppCategoryArt.chip({ label, art, count: counts[name] || 0, pressed: current === name, title: name, onClick: pick(current === name ? '' : name) })
      )
    );
  }

  function subtitle(state, ui) {
    const rows = inCategory(rowsOf(state, ui.salesFilter, ui.salesQuery, ui.salesSort), ui.salesCategory);
    const deals = rows.filter((row) => row.verdict === 'good').length;
    return `${rows.length} bài${deals ? ` · ${deals} hời` : ''}`;
  }

  /** Kèo hời AI vừa tìm ra mà người dùng chưa mở trang xem (số ở thanh bên). */
  const unseenCount = (state, ui) => rowsOf(state, 'good', '').filter((row) => row.analysis.analyzedAt > ui.salesSeenAt).length;

  const priceOf = ({ listing, analysis }) => (analysis && analysis.price) || listing.price;
  const nameOf = ({ listing, analysis }) => (analysis && analysis.product) || listing.title;

  // "−32%" so với giá tham khảo; rỗng khi không có mốc.
  function difference(analysis) {
    const ratio = root.AuctionSale.priceRatio(analysis);
    if (!ratio) return '';
    const percent = Math.round((ratio - 1) * 100);
    return percent === 0 ? 'ngang giá' : `${percent > 0 ? '+' : '−'}${Math.abs(percent)}%`;
  }

  function chip(row) {
    const { h } = root.AppDom;
    const verdict = VERDICTS[row.verdict] || VERDICTS.unknown;
    return h('div', { class: `chip ${verdict.tone}`, text: [verdict.label, difference(row.analysis)].filter(Boolean).join(' · ') });
  }

  const itemsOf = (analysis) => (analysis && analysis.items) || [];

  // "5 món, 2 hời"; bài nhiều món chưa tách được thì chỉ ghi "Nhiều món".
  function itemsNote(analysis) {
    const items = itemsOf(analysis);
    if (items.length === 0) return analysis && analysis.multiple ? 'Nhiều món' : '';
    const good = items.filter((item) => item.verdict === 'good').length;
    return `${items.length} món${good ? `, ${good} hời` : ''}`;
  }

  // Bài nhiều món: giá lớn trên đầu là của món đại diện, chỉ gọi là "hời" khi đúng là hời.
  function priceLabel({ analysis, verdict }) {
    if (itemsOf(analysis).length < 2) return 'Giá bán';
    return verdict === 'good' ? 'Giá món hời nhất' : 'Giá một món trong bài';
  }

  // Giao diện ảnh lớn đọc thêm: hạng thẻ theo mức hời, tem giảm giá và tên nhóm.
  function cardData(row) {
    const cheaper = difference(row.analysis);
    return { rank: { good: 'SSR', fair: 'SR' }[row.verdict] || 'R', label: row.listing.groupName || '', ...(cheaper.startsWith('−') ? { sticker: cheaper } : {}) };
  }

  function listRow(ctx, row) {
    const { h, icon } = root.AppDom;
    const { listing, analysis } = row;
    const notes = [
      analysis ? CONDITIONS[analysis.condition] : '',
      listing.groupName,
      root.AppFormat.formatAgo(ctx.now - listing.firstSeenAt),
      analysis && analysis.confidence === 'ai' && row.verdict !== 'unknown' ? 'AI ước lượng' : '',
      itemsNote(analysis),
    ];
    const image = listing.imageUrl ? h('img', { src: listing.imageUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onError: (event) => event.target.remove() }) : null;
    return h(
      'li',
      { class: 'row history-row group-row clickable', onClick: () => ctx.patch({ saleKey: listing.key }), 'aria-selected': String(ctx.ui.saleKey === listing.key), 'data-key': listing.key, dataset: cardData(row) },
      h('span', { class: 'row-thumb', 'aria-hidden': 'true' }, icon('tag', 20), image),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, h('span', { class: 'row-name', text: nameOf(row) })), h('div', { class: 'row-sub', text: notes.filter(Boolean).join(' · ') })),
      h('div', { class: 'row-side' }, h('div', { class: 'row-price', text: root.AppFormat.formatMoney(priceOf(row)) }), chip(row))
    );
  }

  function emptyState(ctx) {
    const { h, icon } = root.AppDom;
    const hasAny = ctx.state.sales.length > 0;
    return h(
      'div',
      { class: 'empty' },
      icon('tag', 34),
      h('h2', { text: hasAny ? 'Không có bài khớp bộ lọc' : 'Chưa thấy bài đăng bán nào' }),
      h('p', { class: 'secondary', text: hasAny ? 'Chọn "Tất cả" hoặc bỏ từ khoá tìm kiếm.' : 'Quét nhóm: bài bán có ghi giá được giữ lại ở đây để AI đánh giá.' })
    );
  }

  // Vì sao bài chưa có đánh giá: chưa bật AI, thiếu khoá, hay đang chờ tới lượt.
  function waitingReason(ai) {
    if (!ai.enabled) return 'Bật "Nhờ AI nhận ra món" ở Cài đặt để phân tích bài.';
    if (!ai.apiKey) return FAILURES['no-key'];
    if (!ai.sales) return 'Đang tắt "Phân tích bài đăng bán" ở Cài đặt.';
    return 'Đang chờ AI, mỗi phút phân tích vài bài.';
  }

  function render(container, ctx) {
    const { h, icon, swapIfChanged } = root.AppDom;
    const matching = rowsOf(ctx.state, ctx.ui.salesFilter, ctx.ui.salesQuery, ctx.ui.salesSort);
    const rows = inCategory(matching, ctx.ui.salesCategory);
    const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Tìm trong bài bán', 'aria-label': 'Tìm trong bài bán', autocomplete: 'off', value: ctx.ui.salesQuery });
    search.addEventListener('input', () => ctx.patch({ salesQuery: search.value }, { keepFocus: true }));
    const segments = FILTERS.map(([filter, label]) =>
      h('button', { type: 'button', class: 'segment', 'aria-pressed': String(ctx.ui.salesFilter === filter), onClick: () => ctx.patch({ salesFilter: filter }) }, label)
    );
    const sorts = SORTS.map(([sort, label]) =>
      h('button', { type: 'button', class: 'segment', 'aria-pressed': String((ctx.ui.salesSort || 'newest') === sort), onClick: () => ctx.patch({ salesSort: sort }) }, label)
    );
    const { ai } = ctx.state.alertSettings;
    const notice = ai.enabled && ai.apiKey && ai.sales ? null : h('div', { class: 'history-tools' }, h('p', { class: 'notice', text: waitingReason(ai) }));
    const body = rows.length > 0 ? h('ul', { class: 'rows photo-rows' }, rows.slice(0, SHOWN).map((row) => listRow(ctx, row))) : emptyState(ctx);
    const scroller = container.querySelector('.list-scroll');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const swapped = swapIfChanged(container, [
      h(
        'div',
        { class: 'list-scroll' },
        h('div', { class: 'page-search' }, h('div', { class: 'search' }, icon('search', 14), search)),
        categoryBar(ctx, matching),
        h('div', { class: 'history-tools' }, h('div', { class: 'segmented', role: 'group', 'aria-label': 'Lọc theo đánh giá' }, segments), h('div', { class: 'segmented', role: 'group', 'aria-label': 'Sắp xếp' }, sorts)),
        notice,
        body
      ),
    ]);
    if (swapped && scrollTop) container.querySelector('.list-scroll').scrollTop = scrollTop;
  }

  async function analyze(ctx, key) {
    busyKey = key;
    ctx.patch({});
    try {
      const result = await ctx.store.analyzeSale(key);
      if (!result.ok) ctx.sheets.toast(FAILURES[result.reason] || `Chưa phân tích được: ${result.error || 'lỗi không rõ'}`);
    } finally {
      busyKey = '';
      ctx.patch({});
    }
  }

  function referenceText(analysis) {
    const { formatMoney } = root.AppFormat;
    if (analysis.stats) {
      const { count, median, low, high } = analysis.stats;
      return `So với ${count} phiên "${analysis.type}": giá giữa ${formatMoney(median)}, thường ${formatMoney(low)} – ${formatMoney(high)}.`;
    }
    if (analysis.reference) return `Chưa đủ lịch sử giá. AI ước lượng giá thường ${formatMoney(analysis.reference)}, hãy tự kiểm tra lại.`;
    return 'Chưa có mốc giá để so.';
  }

  // Từng món của bài bán nhiều món, mỗi món một kết luận giá.
  function itemsCard(analysis) {
    const { h } = root.AppDom;
    const { formatMoney } = root.AppFormat;
    const items = itemsOf(analysis);
    if (items.length === 0) return null;
    const line = (item) => {
      const notes = [CONDITIONS[item.condition], item.reference ? `thường ${formatMoney(item.reference)}` : '', item.reference && item.confidence === 'ai' ? 'AI ước lượng' : ''];
      return h(
        'li',
        { class: 'sale-item' },
        h('div', { class: 'row-main' }, h('div', { text: item.product }), h('div', { class: 'secondary small', text: notes.filter(Boolean).join(' · ') })),
        h('div', { class: 'row-side' }, h('div', { class: 'row-price', text: formatMoney(item.price) }), chip({ verdict: item.verdict, analysis: item }))
      );
    };
    return h('section', { class: 'card' }, h('h3', { class: 'card-label', text: `Từng món (${items.length})` }), h('ul', { class: 'sale-items' }, items.map(line)));
  }

  function analysisCards(ctx, row) {
    const { h } = root.AppDom;
    const { analysis } = row;
    if (!analysis) return [h('p', { class: 'notice', text: waitingReason(ctx.state.alertSettings.ai) })];
    const condition = [CONDITIONS[analysis.condition] || 'Chưa rõ', analysis.conditionNote].filter(Boolean).join(' · ');
    return [
      itemsCard(analysis),
      h('section', { class: 'card' }, h('h3', { class: 'card-label', text: 'Tình trạng' }), h('p', { text: condition })),
      h('section', { class: 'card' }, h('h3', { class: 'card-label', text: 'Đánh giá' }), analysis.reason ? h('p', { text: analysis.reason }) : null, h('p', { class: 'secondary small', text: referenceText(analysis) })),
    ];
  }

  function detailNodes(ctx, row) {
    const { h, icon } = root.AppDom;
    const { listing } = row;
    const seller = [listing.authorName, listing.groupName, root.AppFormat.formatDateTime(listing.postedAt || listing.firstSeenAt)];
    const isBusy = busyKey === listing.key;
    const open = FACEBOOK_URL.test(listing.url) ? () => root.desktopApp.openExternal(listing.url) : null;
    return h(
      'div',
      { class: 'detail-scroll', 'data-key': listing.key },
      h('button', { type: 'button', class: 'detail-close', 'aria-label': 'Đóng chi tiết (Esc)', title: 'Đóng (Esc)', onClick: () => ctx.patch({ saleKey: null }) }, icon('close', 13)),
      chip(row),
      h('h2', { class: 'detail-title', text: nameOf(row) }),
      h('p', { class: 'secondary', text: seller.filter(Boolean).join(' · ') }),
      root.AppDetail.gallery(listing),
      h('section', { class: 'card' }, h('h3', { class: 'card-label', text: priceLabel(row) }), h('p', { class: 'row-price', text: root.AppFormat.formatMoney(priceOf(row)) })),
      analysisCards(ctx, row),
      h('section', { class: 'card' }, h('h3', { class: 'card-label', text: 'Nội dung bài' }), h('p', { class: 'sale-text', text: listing.text })),
      open ? h('button', { type: 'button', class: 'btn wide', onClick: open }, icon('external', 15), 'Mở trên Facebook') : null,
      h('button', { type: 'button', class: 'btn wide', disabled: Boolean(busyKey), onClick: () => analyze(ctx, listing.key) }, icon('refresh', 15), isBusy ? 'Đang phân tích…' : 'Phân tích lại'),
      listing.authorName ? h('button', { type: 'button', class: 'btn wide', onClick: () => ctx.hideSeller(listing.authorName) }, 'Ẩn người bán') : null
    );
  }

  function renderDetail(container, ctx) {
    const { swapIfChanged } = root.AppDom;
    // Đang chọn bài nào thì giữ bài đó kể cả khi đánh giá mới đưa nó ra khỏi bộ lọc.
    const row = rowsOf(ctx.state, 'all', '').find((item) => item.memberKeys.includes(ctx.ui.saleKey)) || null;
    container.parentElement.classList.toggle('has-detail', Boolean(row));
    if (!row) return;
    const scroller = container.querySelector('.detail-scroll');
    const scrollTop = scroller && scroller.dataset.key === row.listing.key ? scroller.scrollTop : 0;
    const swapped = swapIfChanged(container, [detailNodes(ctx, row)]);
    if (swapped && scrollTop) container.querySelector('.detail-scroll').scrollTop = scrollTop;
  }

  root.AppSales = { render, renderDetail, subtitle, unseenCount };
})(globalThis);
