'use strict';

// Hộp thoại dạng "sheet" của macOS (trượt từ trên cửa sổ xuống) và thông báo nhỏ (toast).
(function (root) {
  const { h } = root.AppDom;
  const sheet = document.getElementById('sheet');
  const toastNode = document.getElementById('toast');
  const TOAST_MS = 2600;
  const TOAST_MAX_MS = 10000;
  const TOAST_PER_CHAR_MS = 45;
  let toastTimer = null;

  // Thông báo dài (lỗi, hướng dẫn) hiện lâu hơn để kịp đọc.
  function toast(message) {
    toastNode.textContent = message;
    toastNode.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastNode.hidden = true;
    }, Math.min(TOAST_MAX_MS, TOAST_MS + String(message).length * TOAST_PER_CHAR_MS));
  }

  function open(content) {
    sheet.replaceChildren(content);
    if (!sheet.open) sheet.showModal();
  }

  function close() {
    if (sheet.open) sheet.close();
  }

  function isOutsideSheet(event) {
    const box = sheet.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  }

  // Bấm ra nền mờ quanh hộp thoại thì đóng (như bấm Huỷ). Phải nhấn và nhả đều ở ngoài,
  // để kéo bôi chữ trong hộp thoại lỡ thả ra ngoài không đóng nhầm.
  let isPressOutside = false;
  sheet.addEventListener('pointerdown', (event) => {
    isPressOutside = event.target === sheet && isOutsideSheet(event);
  });
  sheet.addEventListener('click', (event) => {
    const shouldClose = isPressOutside && event.target === sheet && isOutsideSheet(event);
    isPressOutside = false;
    if (shouldClose) close();
  });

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
