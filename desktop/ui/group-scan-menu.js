'use strict';

// Menu "Quét tuỳ chọn" thả xuống từ thanh công cụ: tick các bước và các nhóm cần quét ngay. Không đổi danh sách
// nhóm theo dõi; nút Quét và quét nền vẫn chạy đủ mọi bước, mọi nhóm.
(function (root) {
  const { h } = root.AppDom;

  // Cùng thứ tự các bước chạy trong auction-sweep.js.
  const STEPS = [
    ['known', 'Làm mới bài cũ', 'Mở lại link để lấy giá, hạn mới nhất'],
    ['final', 'Lấy giá chốt', 'Bài đã kết thúc mà chưa có giá cuối'],
    ['search', 'Bổ sung link thiếu', 'Bài chỉ có link tìm kiếm, chưa có link thật'],
    ['group', 'Cuộn nhóm tìm bài mới', 'Cuộn bảng tin các nhóm đã chọn để thấy bài chưa có trong danh sách'],
    ['new', 'Đọc chi tiết bài mới', 'Mở từng bài vừa thấy để đọc giá, hạn, bình luận'],
  ];
  const STEPS_KEY = 'scanMenuSteps';

  // Nhớ các bước đã chọn lần trước; chưa lưu hoặc không đọc được thì tick đủ.
  function readSteps() {
    const all = STEPS.map(([id]) => id);
    try {
      const saved = JSON.parse(root.localStorage.getItem(STEPS_KEY));
      return Array.isArray(saved) ? all.filter((id) => saved.includes(id)) : all;
    } catch (error) {
      console.warn('Không đọc được các bước quét đã chọn', error);
      return all;
    }
  }

  function saveSteps(steps) {
    try {
      root.localStorage.setItem(STEPS_KEY, JSON.stringify(steps));
    } catch (error) {
      console.warn('Không lưu được các bước quét đã chọn', error);
    }
  }

  function groupName(state, key) {
    const known = state.records.find((record) => record.groupKey === key && record.groupName);
    return known ? known.groupName : '';
  }

  function optionRow({ value, label, hint, checked }, onToggle) {
    const box = h('input', { type: 'checkbox', value, onChange: onToggle });
    box.checked = checked;
    return h(
      'label',
      { class: 'cleanup-option' },
      box,
      h('span', { class: 'cleanup-text' }, h('span', { class: 'cleanup-label', text: label }), hint ? h('small', { class: 'hint', text: hint }) : null)
    );
  }

  // Một danh sách tick kèm nút chọn tất cả / bỏ chọn.
  function checklist(title, listClass, options, onChange) {
    const list = h('div', { class: `cleanup-list ${listClass}` });
    const boxes = () => [...list.querySelectorAll('input')];
    const setAll = (checked) => {
      boxes().forEach((box) => {
        box.checked = checked;
      });
      onChange();
    };
    list.append(...options.map((option) => optionRow(option, onChange)));
    const head = h(
      'div',
      { class: 'group-scan-tools' },
      h('h3', { text: title }),
      h('button', { type: 'button', class: 'btn', text: 'Chọn tất cả', onClick: () => setAll(true) }),
      h('button', { type: 'button', class: 'btn', text: 'Bỏ chọn', onClick: () => setAll(false) })
    );
    return { nodes: [head, list], chosen: () => boxes().filter((box) => box.checked).map((box) => box.value) };
  }

  const FAILURES = {
    busy: 'Đang quét, đợi quét xong rồi thử lại',
    'no-group': 'Các nhóm đã chọn không còn trong danh sách theo dõi',
    'no-step': 'Chưa chọn bước nào',
    skipped: 'Không có bài nào cần chạy cho các bước đã chọn (có thể vừa được đọc gần đây)',
  };

  // Dựng lại nội dung mỗi lần mở để danh sách nhóm và nhóm tick sẵn luôn đúng.
  // Đang xem một nhóm thì chỉ tick nhóm đó, không thì tick mọi nhóm.
  function fill(popover, { store, preselected = [], needsLogin }) {
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'button', class: 'btn primary', text: 'Quét' });
    const refresh = () => {
      error.textContent = '';
      const total = steps.chosen().length;
      submit.disabled = total === 0 || groups.chosen().length === 0;
      submit.textContent = total === STEPS.length ? 'Quét đủ các bước' : `Quét ${total} bước`;
    };
    const savedSteps = readSteps();
    const steps = checklist(
      'Bước quét',
      'scan-step-list',
      STEPS.map(([value, label, hint]) => ({ value, label, hint, checked: savedSteps.includes(value) })),
      refresh
    );
    const groups = checklist(
      'Nhóm',
      'group-scan-list',
      store.state.groups.map((key) => {
        const name = groupName(store.state, key);
        return { value: key, label: name || key, hint: name ? key : '', checked: preselected.length === 0 || preselected.includes(key) };
      }),
      refresh
    );
    refresh();

    submit.addEventListener('click', async () => {
      if (needsLogin()) {
        popover.hidePopover();
        return root.desktopApp.openLogin();
      }
      submit.disabled = true;
      const kinds = steps.chosen();
      saveSteps(kinds);
      const reply = await store.startSweep({ force: true, groups: groups.chosen(), kinds });
      if (reply && reply.ok && !reply.skipped) return popover.hidePopover();
      refresh();
      error.textContent = root.AppSweepSheet.refusalText(reply) || FAILURES[reply && (reply.skipped ? 'skipped' : reply.reason)] || 'Không bắt đầu quét được. Thử lại sau.';
      return undefined;
    });

    popover.replaceChildren(...steps.nodes, ...groups.nodes, error, submit);
  }

  root.AppGroupScanMenu = { fill };
})(globalThis);
