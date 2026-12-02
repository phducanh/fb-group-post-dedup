'use strict';

// Sheet "Nhập tay": điền hạn, giá, tên sản phẩm, link bài, hoặc đánh dấu phiên đã xong.
// Ô để trống = dùng thông tin quét được; thông tin nhập tay được giữ qua các lần quét.
(function (root) {
  const { h } = root.AppDom;
  const { parseAmount, highestPrice, postIdFromLink } = root.AuctionCore;
  const { formatMoney, formatDateTime } = root.AppFormat;
  const money = new Intl.NumberFormat('vi-VN');
  const pad = (value) => String(value).padStart(2, '0');

  // Giá trị cho ô datetime-local (giờ máy).
  function toLocalInput(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  const moneyValue = (value) => (value == null ? '' : money.format(value));

  function field(label, input, hint) {
    return h('label', { class: 'form-row' }, h('span', { class: 'form-label', text: label }), input, hint ? h('small', { class: 'hint', text: hint }) : null);
  }

  function open(record, { store, sheets }) {
    const manual = record.manual || {};
    const error = h('p', { class: 'form-error', role: 'alert' });

    const deadline = h('input', { type: 'datetime-local', value: toLocalInput(manual.deadlineAt) });
    const price = h('input', { type: 'text', autocomplete: 'off', placeholder: highestPrice(record) && !manual.price ? `Quét được: ${formatMoney(highestPrice(record))}` : 'vd: 250k, 1tr2', value: moneyValue(manual.price) });
    const start = h('input', { type: 'text', autocomplete: 'off', placeholder: 'vd: 0, 100k', value: moneyValue(manual.startPrice) });
    const step = h('input', { type: 'text', autocomplete: 'off', placeholder: record.stepPrice && !manual.stepPrice ? `Quét được: ${formatMoney(record.stepPrice)}` : 'vd: 20k, 50k', value: moneyValue(manual.stepPrice) });
    const buyNow = h('input', { type: 'text', autocomplete: 'off', placeholder: 'vd: 2tr', value: moneyValue(manual.buyNowPrice) });
    const product = h('input', { type: 'text', autocomplete: 'off', placeholder: record.product || '', value: manual.product || '' });
    const link = h('input', { type: 'url', placeholder: 'https://www.facebook.com/groups/…/posts/…' });
    const done = h('input', { type: 'checkbox', class: 'switch', checked: Boolean(manual.done) });

    function read() {
      const problems = [];
      const next = {};
      const readMoney = (input, label) => {
        const text = input.value.trim();
        if (!text) return null;
        const amount = parseAmount(text);
        if (amount === null) problems.push(`Không hiểu ${label}: "${text}"`);
        return amount;
      };
      const at = deadline.value ? new Date(deadline.value).getTime() : null;
      if (Number.isFinite(at)) next.deadlineAt = at;
      const priceValue = readMoney(price, 'giá cao nhất');
      if (priceValue) next.price = priceValue;
      const startValue = readMoney(start, 'giá khởi điểm');
      if (startValue !== null) next.startPrice = startValue;
      const stepValue = readMoney(step, 'bước giá');
      if (stepValue) next.stepPrice = stepValue;
      const buyValue = readMoney(buyNow, 'giá mua ngay');
      if (buyValue) next.buyNowPrice = buyValue;
      if (product.value.trim()) next.product = product.value.trim();
      if (done.checked) next.done = true;
      let postId = '';
      if (!record.postId && link.value.trim()) {
        postId = postIdFromLink(link.value.trim());
        if (!postId) problems.push('Link cần có dạng …/posts/123… hoặc …/permalink/123…');
      }
      return { problems, next, postId };
    }

    const save = async () => {
      const { problems, next, postId } = read();
      if (problems.length > 0) {
        error.textContent = problems.join('. ');
        return;
      }
      await store.saveManual(record.key, next, postId);
      sheets.close();
      sheets.toast('Đã lưu thông tin nhập tay');
    };

    const reset = async () => {
      await store.saveManual(record.key, {}, '');
      sheets.close();
      sheets.toast('Đã bỏ thông tin nhập tay');
    };

    const form = h(
      'form',
      { class: 'sheet-body form', onSubmit: (event) => { event.preventDefault(); save(); } },
      h('h2', { text: 'Nhập tay thông tin' }),
      h('p', { class: 'secondary', text: root.AppList.titleOf(record) }),
      record.deadlineAt ? h('p', { class: 'hint', text: `Hạn quét được: ${formatDateTime(record.deadlineAt)}` }) : null,
      field('Hạn kết thúc', deadline),
      field('Giá cao nhất hiện tại', price),
      field('Giá khởi điểm', start),
      field('Bước giá', step),
      field('Giá mua ngay', buyNow),
      field('Sản phẩm', product),
      record.postId ? null : field('Link bài', link, 'Dán link để chuyển sang bài thật'),
      h('label', { class: 'form-switch' }, h('span', { text: 'Phiên đã xong (không quét lại bài này)' }), done),
      error,
      h(
        'div',
        { class: 'sheet-actions' },
        record.manual ? h('button', { type: 'button', class: 'btn danger-text', onClick: reset }, 'Bỏ nhập tay') : h('span'),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onClick: () => sheets.close() }, 'Huỷ'),
        h('button', { type: 'submit', class: 'btn primary' }, 'Lưu')
      )
    );
    sheets.open(form);
    deadline.focus();
  }

  root.AppEditSheet = { open };
})(globalThis);
