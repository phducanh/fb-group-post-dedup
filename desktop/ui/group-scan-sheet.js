'use strict';

// Sheet "Quét nhóm đã chọn": tick các nhóm cần quét ngay. Không đổi danh sách nhóm theo dõi,
// lượt quét thường và quét nền vẫn quét đủ mọi nhóm.
(function (root) {
  const { h } = root.AppDom;

  function groupName(state, key) {
    const known = state.records.find((record) => record.groupKey === key && record.groupName);
    return known ? known.groupName : '';
  }

  function optionRow(state, key, checked, onToggle) {
    const name = groupName(state, key);
    const box = h('input', { type: 'checkbox', value: key, onChange: onToggle });
    box.checked = checked;
    return h(
      'label',
      { class: 'cleanup-option' },
      box,
      h('span', { class: 'cleanup-text' }, h('span', { class: 'cleanup-label', text: name || key }), name ? h('small', { class: 'hint', text: key }) : null)
    );
  }

  const FAILURES = {
    busy: 'Đang quét, đợi quét xong rồi thử lại',
    'no-group': 'Các nhóm đã chọn không còn trong danh sách theo dõi',
  };

  function open({ store, sheets, preselected = [] }) {
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'button', class: 'btn primary', text: 'Quét' });
    const list = h('div', { class: 'cleanup-list' });
    const boxes = () => [...list.querySelectorAll('input')];
    const chosen = () => boxes().filter((box) => box.checked).map((box) => box.value);
    const refresh = () => {
      const total = chosen().length;
      submit.disabled = total === 0;
      submit.textContent = total === 0 ? 'Quét' : `Quét ${total} nhóm`;
    };
    const setAll = (checked) => {
      boxes().forEach((box) => {
        box.checked = checked;
      });
      refresh();
    };
    list.append(...store.state.groups.map((key) => optionRow(store.state, key, preselected.includes(key), refresh)));
    refresh();

    submit.addEventListener('click', async () => {
      submit.disabled = true;
      const reply = await store.startSweep({ force: true, groups: chosen() });
      if (reply && reply.ok) return sheets.close();
      error.textContent = FAILURES[reply && reply.reason] || 'Không bắt đầu quét được. Thử lại sau.';
      return refresh();
    });

    sheets.open(
      h(
        'div',
        { class: 'sheet-body' },
        h('h2', { text: 'Quét nhóm đã chọn' }),
        h('p', { class: 'secondary small', text: 'Chỉ tìm bài mới và cập nhật bài đã có của các nhóm được tick.' }),
        h(
          'div',
          { class: 'group-scan-tools' },
          h('button', { type: 'button', class: 'btn', text: 'Chọn tất cả', onClick: () => setAll(true) }),
          h('button', { type: 'button', class: 'btn', text: 'Bỏ chọn', onClick: () => setAll(false) })
        ),
        list,
        error,
        h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'btn', text: 'Huỷ', onClick: () => sheets.close() }), submit)
      )
    );
  }

  root.AppGroupScanSheet = { open };
})(globalThis);
