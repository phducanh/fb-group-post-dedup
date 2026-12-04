'use strict';

// Ngăn chi tiết (cột phải) của bài đang chọn: giá, thời hạn, phiên tương tự đã xong và thao tác.
(function (root) {
  const { h, icon, sparkline, swapIfChanged, activate } = root.AppDom;
  const { formatMoney, formatRemaining, formatDateTime, formatAgo } = root.AppFormat;
  const { statusOf } = root.AppViews;
  const { highestPrice, missingInfo } = root.AuctionCore;
  const { findSimilar } = root.AuctionHistory;
  const { titleOf } = root.AppList;

  const MISSING_LABELS = { link: 'link bài', content: 'phần "Xem thêm" của bài', deadline: 'hạn kết thúc', price: 'giá' };
  const TEXT_LIMIT = 1500;
  const STATUS_TEXT = { critical: 'Sắp hết giờ', soon: 'Sắp kết thúc', live: 'Đang diễn ra', grace: 'Vừa hết hạn', unknown: 'Chưa rõ hạn', ended: 'Đã kết thúc' };

  function fact(label, value) {
    return value ? h('div', { class: 'fact' }, h('dt', { text: label }), h('dd', { text: value })) : null;
  }

  // Ảnh của bài lấy lúc quét: ảnh lớn + dải ảnh nhỏ để chọn khi bài có nhiều ảnh. Link ảnh Facebook có hạn:
  // lỗi tải thì ẩn đi, không để ô vỡ. Lưới ảnh Facebook chỉ hiện vài ảnh đầu: phần còn lại ("+N") mở bài để xem.
  function photo(record) {
    const urls = Array.isArray(record.imageUrls) && record.imageUrls.length > 0 ? record.imageUrls : record.imageUrl ? [record.imageUrl] : [];
    if (urls.length === 0) return null;
    const main = h('img', {
      class: 'detail-photo',
      src: urls[0],
      alt: titleOf(record),
      loading: 'lazy',
      referrerpolicy: 'no-referrer',
      onError: (event) => event.target.remove(),
    });
    const more = Number(record.imageMore) || 0;
    if (urls.length === 1 && more === 0) return main;
    const thumbs = urls.map((url, index) =>
      h('button', {
        type: 'button',
        class: 'yh-shot',
        'aria-label': `Ảnh ${index + 1}/${urls.length}`,
        'aria-pressed': String(index === 0),
        onClick: (event) => {
          main.src = url;
          event.currentTarget.parentElement.querySelectorAll('.yh-shot').forEach((node) => node.setAttribute('aria-pressed', String(node === event.currentTarget)));
        },
      }, h('img', { src: url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onError: (event) => event.target.closest('.yh-shot').remove() }))
    );
    const moreTile = more > 0
      ? h('button', {
          type: 'button',
          class: 'yh-shot fb-more',
          title: `Còn ${more} ảnh nữa, mở bài trên Facebook để xem`,
          onClick: () => root.desktopApp.openExternal(record.url),
        }, `+${more}`)
      : null;
    return h('div', { class: 'yh-gallery' }, main, h('div', { class: 'yh-shots' }, thumbs, moreTile));
  }

  function priceCard(record) {
    const price = highestPrice(record);
    const lots = Object.entries(record.lots || {}).sort(([a], [b]) => Number(a) - Number(b));
    if (lots.length > 0 && !record.boughtOut) {
      return h(
        'section',
        { class: 'card' },
        h('h3', { class: 'card-label', text: `${lots.length} suất` }),
        h('ul', { class: 'lots' }, lots.map(([lot, info]) =>
          h('li', {}, h('span', { class: 'lot-name', text: `S${lot}${info.title ? ` — ${info.title}` : ''}` }), h('span', { class: 'lot-price', text: info.highestBid ? formatMoney(info.highestBid) : 'chưa có giá' }))
        ))
      );
    }
    const manualPrice = record.manual && record.manual.price;
    const notes = [
      record.bidCount ? `${record.bidCount} lượt trả giá đã thấy` : price ? 'Theo giá ghi trong bài' : '',
      manualPrice ? 'Nhập tay' : '',
      manualPrice && record.scannedPrice > price ? `Quét thấy ${formatMoney(record.scannedPrice)}` : '',
    ].filter(Boolean);
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: price ? 'Giá cao nhất' : record.startPrice != null ? 'Giá khởi điểm' : 'Giá' }),
      h('div', { class: 'big-price', text: price ? formatMoney(price) : record.startPrice != null ? formatMoney(record.startPrice) : '—' }),
      notes.length > 0 ? h('p', { class: 'secondary small', text: notes.join(' · ') }) : null,
      record.buyNowPrice ? h('p', { class: 'secondary small', text: `Mua ngay ${formatMoney(record.buyNowPrice)}` }) : null,
      price && record.startPrice != null ? h('p', { class: 'secondary small', text: `Khởi điểm ${formatMoney(record.startPrice)}` }) : null,
      record.stepPrice ? h('p', { class: 'secondary small', text: `Bước giá ${formatMoney(record.stepPrice)}` }) : null
    );
  }

  function timeCard(record, status, now) {
    if (status.kind === 'ended') {
      return h('section', { class: 'card' }, h('h3', { class: 'card-label', text: 'Thời hạn' }), h('div', { class: 'time-line ended', text: status.reason }), record.deadlineAt ? h('p', { class: 'secondary small', text: formatDateTime(record.deadlineAt) }) : null);
    }
    if (status.kind === 'unknown') {
      return h('section', { class: 'card' }, h('h3', { class: 'card-label', text: 'Thời hạn' }), h('div', { class: 'time-line', text: 'Chưa đọc được hạn' }), h('p', { class: 'secondary small', text: record.truncated ? 'Mới đọc được phần đầu bài, hạn có thể nằm ở phần sau.' : 'Mở bài để xem, hoặc bấm Nhập tay.' }));
    }
    const text = status.kind === 'grace' ? `Vừa hết hạn ${Math.max(1, Math.floor((now - record.deadlineAt) / 60000))} phút trước` : `Còn ${formatRemaining(status.remainingMs)}`;
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Kết thúc' }),
      h('div', { class: `time-line ${status.kind}`, text }),
      h('p', { class: 'secondary small', text: `${record.deadlineApproximate ? '≈ ' : ''}${formatDateTime(record.deadlineAt)}` })
    );
  }

  const BID_TEXT = {
    leading: ['Bạn đang dẫn đầu', 'ok', 'Chưa ai trả cao hơn mức bạn đã trả.'],
    outbid: ['Bạn bị vượt giá', 'bad', 'Có người trả cao hơn mức bạn đã trả.'],
    'over-limit': ['Giá đã vượt giới hạn của bạn', 'bad', 'Cân nhắc có nên trả thêm không.'],
  };

  // Bài mình đang đấu: mức đã trả, giới hạn và tình trạng hiện tại.
  function myBidCard(record, state, ctx) {
    const bid = state.myBids[record.key];
    if (!bid) return null;
    const [title, tone, note] = BID_TEXT[root.AppViews.myBidStatus(record, bid)];
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Giá của tôi' }),
      h('div', { class: `bid-status ${tone}`, text: title }),
      h('p', { text: `Đã trả ${formatMoney(bid.amount)}${bid.limit ? ` · giới hạn ${formatMoney(bid.limit)}` : ''}` }),
      h('p', { class: 'secondary small', text: note }),
      h('button', { type: 'button', class: 'btn small', onClick: () => ctx.bid(record) }, 'Sửa')
    );
  }

  // Người trả giá cao nhất đọc được từ bình luận, kèm nút chặn (luôn hỏi xác nhận trước).
  function bidderCard(record, ctx) {
    const bidder = record.highestBidder;
    if (!bidder) return null;
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Người trả cao nhất' }),
      h('p', { class: 'bidder-name', text: bidder.name }),
      h('p', { class: 'secondary small', text: `Bình luận ${formatMoney(bidder.amount)}` }),
      ctx.store.can('block') ? h('button', { type: 'button', class: 'btn small danger-text', onClick: () => ctx.blockBidder(record) }, 'Chặn người này…') : null
    );
  }

  // Trả giá nhanh: gợi ý các mức kế tiếp theo bước giá, hoặc tự nhập số tiền; luôn hỏi xác nhận trước khi gửi.
  function quickBidCard(record, state, ctx) {
    const suggestion = root.AppActions.suggestBids(record, ctx.now);
    if (!suggestion || !state.app.loggedIn) return null;
    const draft = h('input', { type: 'text', autocomplete: 'off', placeholder: 'Số tiền, vd: 250k', 'aria-label': 'Số tiền muốn trả', value: ctx.ui.quickDraft || '' });
    draft.addEventListener('input', () => { ctx.ui.quickDraft = draft.value; });
    const sendCustom = () => {
      const amount = root.AuctionCore.parseAmount(draft.value.trim());
      if (amount) ctx.quickBid(record, amount);
      else ctx.sheets.toast('Nhập số tiền hợp lệ, ví dụ 250k hoặc 1tr2.');
    };
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Trả giá nhanh' }),
      suggestion.options.length > 0
        ? h('div', { class: 'bid-chips' }, suggestion.options.map((amount) => h('button', { type: 'button', class: 'bid-chip', onClick: () => ctx.quickBid(record, amount) }, formatMoney(amount))))
        : h('p', { class: 'secondary small', text: 'Bài chưa ghi bước giá: nhập số tiền muốn trả.' }),
      h('div', { class: 'add-field' }, draft, h('button', { type: 'button', class: 'btn', onClick: sendCustom }, 'Gửi…')),
      h('p', { class: 'secondary small', text: 'Sẽ hỏi lại nội dung bình luận trước khi gửi.' })
    );
  }

  // Diễn biến giá từ lúc app bắt đầu theo dõi bài (cần ít nhất hai mức giá).
  function chartCard(record, state) {
    const info = root.AppViews.pricePoints(state.priceLog[record.key]);
    if (!info) return null;
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Diễn biến giá' }),
      sparkline(info.points),
      h('p', { class: 'secondary small', text: `${info.count} mức giá · ${formatMoney(info.min)} → ${formatMoney(info.max)}` }),
      h('p', { class: 'secondary small', text: `Từ ${formatDateTime(info.points[0][0])}` })
    );
  }

  function similarCard(record, state) {
    const similar = findSimilar(state.history, record);
    if (!similar) return null;
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Phiên tương tự đã xong' }),
      h('p', { text: `${similar.count} phiên · lần cuối ${formatMoney(similar.last.price)}` }),
      h('p', { class: 'secondary small', text: `Giữa ${formatMoney(similar.median)} · thấp nhất ${formatMoney(similar.min)} · cao nhất ${formatMoney(similar.max)}` })
    );
  }

  function render(container, ctx) {
    const { state, now, selected: record } = ctx;
    if (!record) {
      swapIfChanged(container, [h('div', { class: 'placeholder' }, icon('tray', 30), h('p', { text: 'Chọn một bài để xem chi tiết' }))]);
      return;
    }
    const status = statusOf(record, now);
    const watched = Boolean(state.watch[record.key]);
    const missing = missingInfo(record).map((item) => MISSING_LABELS[item]);
    const conditions = String(record.condition || '').split(' | ').filter(Boolean);
    const text = String(record.text || '').slice(0, TEXT_LIMIT);

    const scroller = container.querySelector('.detail-scroll');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const swapped = swapIfChanged(container, [
      h(
        'div',
        { class: 'detail-scroll' },
        h('button', { type: 'button', class: 'detail-close', 'aria-label': 'Đóng chi tiết (Esc)', title: 'Đóng (Esc)', ...activate(() => ctx.select(null)) }, icon('close', 13)),
        photo(record),
        h('div', { class: `chip ${status.kind}`, text: STATUS_TEXT[status.kind] }),
        h('h2', { class: 'detail-title', text: titleOf(record) }),
        h('p', { class: 'secondary', text: [record.authorName, record.groupName || record.groupKey].filter(Boolean).join(' · ') }),
        missing.length > 0 ? h('p', { class: 'notice', text: `Chưa đọc được: ${missing.join(', ')}. Bấm Nhập tay để bổ sung.` }) : null,
        priceCard(record),
        bidderCard(record, ctx),
        myBidCard(record, state, ctx),
        quickBidCard(record, state, ctx),
        timeCard(record, status, now),
        chartCard(record, state),
        similarCard(record, state),
        conditions.length > 0 || record.postedAt || record.deepScannedAt
          ? h(
              'dl',
              { class: 'facts' },
              ...conditions.map((condition) => fact('Tình trạng', condition)),
              fact('Đăng', record.postedAt ? formatAgo(now - record.postedAt) : ''),
              fact('Kiểm tra qua link', record.deepScannedAt ? formatAgo(now - record.deepScannedAt) : 'Chưa mở link bài')
            )
          : null,
        h(
          'div',
          { class: 'detail-actions' },
          h('button', { type: 'button', class: `btn ${watched ? '' : 'primary'} wide`, onClick: () => ctx.store.toggleWatch(record) }, icon('star', 15), watched ? 'Bỏ theo dõi' : 'Theo dõi'),
          status.kind === 'ended' || state.myBids[record.key] ? null : h('button', { type: 'button', class: 'btn wide', onClick: () => ctx.bid(record) }, icon('person', 15), 'Tôi đang đấu bài này'),
          h('button', { type: 'button', class: 'btn wide', disabled: Boolean(state.sweep.running), onClick: () => ctx.reloadPost(record) }, icon('refresh', 15), 'Tải lại giá'),
          h('button', { type: 'button', class: 'btn wide', onClick: () => root.desktopApp.openExternal(record.url) }, icon('external', 15), 'Mở trên Facebook'),
          h('button', { type: 'button', class: 'btn wide', onClick: () => ctx.edit(record) }, icon('pencil', 15), record.manual ? 'Sửa nhập tay' : 'Nhập tay'),
          record.authorName ? h('button', { type: 'button', class: 'btn wide', title: `Ẩn ${record.authorName}`, onClick: () => ctx.hideSeller(record.authorName) }, icon('eyeOff', 15), h('span', { class: 'btn-label', text: `Ẩn ${record.authorName}` })) : null
        ),
        text
          ? h('details', { class: 'post-text', open: ctx.ui.showText, onToggle: (event) => { ctx.ui.showText = event.target.open; } }, h('summary', { text: 'Nội dung bài' }), h('pre', { text }))
          : null
      )
    ]);
    if (swapped) container.querySelector('.detail-scroll').scrollTop = scrollTop;
  }

  root.AppDetail = { render };
})(globalThis);
