'use strict';

// Sheet "Tôi đang đấu bài này": nhập mức giá mình đã trả và (tuỳ chọn) giới hạn tối đa. App báo khi giá
// cao nhất vượt mức đó, và tự theo dõi bài (nhắc giờ).
(function (root) {
  const { h } = root.AppDom;
  const { parseAmount, highestPrice } = root.AuctionCore;
  const { formatMoney } = root.AppFormat;
  const money = new Intl.NumberFormat('vi-VN');

  function open(record, { store, sheets }) {
    const current = store.state.myBids[record.key];
    const error = h('p', { class: 'form-error', role: 'alert' });
    const amount = h('input', { type: 'text', autocomplete: 'off', placeholder: 'vd: 250k, 1tr2', value: current ? money.format(current.amount) : '' });
    const limit = h('input', { type: 'text', autocomplete: 'off', placeholder: 'Không bắt buộc, vd: 400k', value: current && current.limit ? money.format(current.limit) : '' });

    const save = async () => {
      const paid = parseAmount(amount.value.trim());
      const max = limit.value.trim() ? parseAmount(limit.value.trim()) : null;
      if (paid === null || paid <= 0) {
        error.textContent = 'Nhập mức giá bạn đã trả, ví dụ 250k hoặc 1tr2.';
        return;
      }
      if (limit.value.trim() && (max === null || max < paid)) {
        error.textContent = 'Giới hạn tối đa phải là số và không thấp hơn mức bạn đã trả.';
        return;
      }
      await store.setMyBid(record, { amount: paid, limit: max });
      sheets.close();
      sheets.toast('Đã ghi nhận. App sẽ báo khi có người trả cao hơn bạn.');
    };

    const price = highestPrice(record);
    sheets.open(
      h(
        'form',
        { class: 'sheet-body form', onSubmit: (event) => { event.preventDefault(); save(); } },
        h('h2', { text: 'Tôi đang đấu bài này' }),
        h('p', { class: 'secondary', text: root.AppList.titleOf(record) }),
        price ? h('p', { class: 'hint', text: `Giá cao nhất hiện tại: ${formatMoney(price)}` }) : null,
        h('label', { class: 'form-row' }, h('span', { class: 'form-label', text: 'Mức tôi đã trả' }), amount),
        h('label', { class: 'form-row' }, h('span', { class: 'form-label', text: 'Giới hạn tối đa của tôi' }), limit, h('small', { class: 'hint', text: 'Báo riêng khi giá vượt mức này.' })),
        error,
        h(
          'div',
          { class: 'sheet-actions' },
          current ? h('button', { type: 'button', class: 'btn danger-text', onClick: async () => { await store.clearMyBid(record.key); sheets.close(); sheets.toast('Đã bỏ khỏi danh sách đang đấu'); } }, 'Không đấu nữa') : h('span'),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onClick: () => sheets.close() }, 'Huỷ'),
          h('button', { type: 'submit', class: 'btn primary' }, 'Lưu')
        )
      )
    );
    amount.focus();
  }

  root.AppBidSheet = { open };
})(globalThis);
