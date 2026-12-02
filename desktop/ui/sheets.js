'use strict';

// Hộp thoại dạng "sheet" của macOS (trượt từ trên cửa sổ xuống) và thông báo nhỏ (toast).
(function (root) {
  const { h } = root.AppDom;
  const sheet = document.getElementById('sheet');
  const toastNode = document.getElementById('toast');
  const TOAST_MS = 3200;
  let toastTimer = null;

  function toast(message) {
    toastNode.textContent = message;
    toastNode.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastNode.hidden = true;
    }, TOAST_MS);
  }

  function open(content) {
    sheet.replaceChildren(content);
    if (!sheet.open) sheet.showModal();
  }

  function close() {
    if (sheet.open) sheet.close();
  }

  // Hỏi xác nhận; trả về Promise<boolean>. danger = nút xác nhận màu đỏ.
  function confirmSheet({ title, message, confirmLabel, danger = false }) {
    return new Promise((resolve) => {
      const finish = (value) => {
        sheet.removeEventListener('close', onClose);
        close();
        resolve(value);
      };
      const onClose = () => finish(false);
      sheet.addEventListener('close', onClose, { once: true });
      open(
        h(
          'div',
          { class: 'sheet-body' },
          h('h2', { text: title }),
          h('p', { class: 'secondary', text: message }),
          h(
            'div',
            { class: 'sheet-actions' },
            h('button', { type: 'button', class: 'btn', text: 'Huỷ', onClick: () => finish(false) }),
            h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, text: confirmLabel, onClick: () => finish(true) })
          )
        )
      );
    });
  }

  root.AppSheets = { toast, open, close, confirmSheet };
})(globalThis);
