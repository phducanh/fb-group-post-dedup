'use strict';

// Sheet "Xoá dữ liệu": chọn từng nhóm dữ liệu (bài đã kết thúc, lịch sử giá, thông báo...) để xoá.
// Trước khi xoá app lưu một bản sao an toàn vào thư mục sao lưu, nên lỡ tay vẫn khôi phục được.
(function (root) {
  const { h } = root.AppDom;
  const count = new Intl.NumberFormat('vi-VN');

  function optionRow(category, onToggle) {
    const isEmpty = category.count === 0;
    const box = h('input', { type: 'checkbox', disabled: isEmpty, 'aria-label': category.label, onChange: (event) => onToggle(category.id, event.target.checked) });
    return h(
      'label',
      { class: `cleanup-option${isEmpty ? ' is-empty' : ''}` },
      box,
      h('span', { class: 'cleanup-text' }, h('span', { class: 'cleanup-label' }, category.label, h('span', { class: 'secondary', text: isEmpty ? ' · trống' : ` · ${count.format(category.count)} mục` })), h('small', { class: 'hint', text: category.hint }))
    );
  }

  async function saveSafetyCopy() {
    if (!root.desktopApp.backupBeforeRestore) return true;
    try {
      await root.desktopApp.backupBeforeRestore();
      return true;
    } catch {
      return false;
    }
  }

  async function open({ store, sheets }) {
    const categories = await store.dataCategories({ yahoo: Boolean(root.desktopApp.yahooScan) });
    let chosen = new Set();
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'button', class: 'btn danger', text: 'Xoá', disabled: true });
    const onToggle = (id, checked) => {
      chosen = new Set([...chosen].filter((item) => item !== id).concat(checked ? [id] : []));
      submit.disabled = chosen.size === 0;
    };

    submit.addEventListener('click', async () => {
      submit.disabled = true;
      if (!(await saveSafetyCopy())) {
        error.textContent = 'Không lưu được bản sao an toàn nên chưa xoá. Thử Sao lưu bằng tay rồi xoá lại.';
        submit.disabled = false;
        return;
      }
      try {
        await store.clearData([...chosen]);
        sheets.close();
        const names = categories.filter((item) => chosen.has(item.id)).map((item) => item.label.toLowerCase());
        sheets.toast(`Đã xoá: ${names.join(', ')}`);
      } catch (cause) {
        error.textContent = `Xoá không thành công (${cause && cause.message ? cause.message : 'lỗi không rõ'}). Thử lại sau.`;
        submit.disabled = false;
      }
    });

    sheets.open(
      h(
        'div',
        { class: 'sheet-body cleanup-sheet' },
        h('h2', { text: 'Xoá dữ liệu' }),
        h('p', { class: 'secondary small', text: 'Chọn những gì không cần nữa. App lưu một bản sao an toàn vào thư mục sao lưu trước khi xoá. Đang bật đồng bộ GitHub thì máy kia cũng bị xoá ở lần đồng bộ sau.' }),
        h('div', { class: 'cleanup-list' }, categories.map((category) => optionRow(category, onToggle))),
        error,
        h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'btn', text: 'Huỷ', onClick: () => sheets.close() }), submit)
      )
    );
  }

  root.AppCleanupSheet = { open };
})(globalThis);
