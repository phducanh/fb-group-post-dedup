'use strict';

// Ngăn chi tiết (cột phải) của bài đang chọn: giá, thời hạn, phiên tương tự đã xong và thao tác.
(function (root) {
  const { h, icon } = root.AppDom;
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
      price && record.startPrice != null ? h('p', { class: 'secondary small', text: `Khởi điểm ${formatMoney(record.startPrice)}` }) : null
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
      container.replaceChildren(h('div', { class: 'placeholder' }, icon('tray', 30), h('p', { text: 'Chọn một bài để xem chi tiết' })));
      return;
    }
    const status = statusOf(record, now);
    const watched = Boolean(state.watch[record.key]);
    const missing = missingInfo(record).map((item) => MISSING_LABELS[item]);
    const conditions = String(record.condition || '').split(' | ').filter(Boolean);
    const text = String(record.text || '').slice(0, TEXT_LIMIT);

    container.replaceChildren(
      h(
        'div',
        { class: 'detail-scroll' },
        h('div', { class: `chip ${status.kind}`, text: STATUS_TEXT[status.kind] }),
        h('h2', { class: 'detail-title', text: titleOf(record) }),
        h('p', { class: 'secondary', text: [record.authorName, record.groupName || record.groupKey].filter(Boolean).join(' · ') }),
        missing.length > 0 ? h('p', { class: 'notice', text: `Chưa đọc được: ${missing.join(', ')}. Bấm Nhập tay để bổ sung.` }) : null,
        priceCard(record),
        timeCard(record, status, now),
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
          h('button', { type: 'button', class: 'btn wide', onClick: () => root.desktopApp.openExternal(record.url) }, icon('external', 15), 'Mở trên Facebook'),
          h('button', { type: 'button', class: 'btn wide', onClick: () => ctx.edit(record) }, icon('pencil', 15), record.manual ? 'Sửa nhập tay' : 'Nhập tay'),
          record.authorName ? h('button', { type: 'button', class: 'btn wide', onClick: () => ctx.hideSeller(record.authorName) }, icon('eyeOff', 15), `Ẩn ${record.authorName}`) : null
        ),
        text
          ? h('details', { class: 'post-text', open: ctx.ui.showText, onToggle: (event) => { ctx.ui.showText = event.target.open; } }, h('summary', { text: 'Nội dung bài' }), h('pre', { text }))
          : null
      )
    );
  }

  root.AppDetail = { render };
})(globalThis);
