'use strict';

// Popup chi tiết lượt quét: bấm vào ô trạng thái quét ở chân thanh bên để xem đang làm gì, tới bước nào,
// đang mở nhóm/bài nào và nhật ký từng bước. Phần dựng nội dung (describeSweep) là hàm thuần, test bằng node.
(function (root) {
  const SECOND_MS = 1000;
  const MINUTE_MS = 60 * SECOND_MS;
  const HOUR_MS = 60 * MINUTE_MS;
  const TICK_MS = SECOND_MS;
  const SWEEP_OUTCOMES = { done: 'Quét xong', stopped: 'Đã dừng quét', offline: 'Dừng quét vì mất mạng', blocked: 'Dừng: Facebook cảnh báo', limited: 'Quét chưa hết: hết lượt giờ này' };
  const STEP_LABELS = { group: 'Nhóm', search: 'Bổ sung link', post: 'Bài', limit: 'Giới hạn' };
  // Câu trả lời khi bấm quét mà bị từ chối để giữ an toàn cho tài khoản.
  const REFUSALS = {
    'account-locked': 'Quét đang bị khoá vì Facebook cảnh báo tài khoản. Xem ở Cài đặt.',
    'account-limit': 'Đã hết lượt mở trang bằng tài khoản trong giờ này. Thử lại sau.',
  };
  const refusalText = (reply) => (reply && REFUSALS[reply.reason]) || '';
  const RESUME_FAILURES = {
    offline: 'Chưa có mạng. Có mạng rồi bấm Quét tiếp lại.',
    busy: 'Đang quét, đợi quét xong rồi thử lại',
  };
  const timeOnly = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // "5 giây", "3 phút 5 giây", "1 giờ 5 phút".
  function formatElapsed(ms) {
    const safe = Math.max(0, ms);
    if (safe >= HOUR_MS) return `${Math.floor(safe / HOUR_MS)} giờ ${Math.floor((safe % HOUR_MS) / MINUTE_MS)} phút`;
    if (safe >= MINUTE_MS) return `${Math.floor(safe / MINUTE_MS)} phút ${Math.floor((safe % MINUTE_MS) / SECOND_MS)} giây`;
    return `${Math.floor(safe / SECOND_MS)} giây`;
  }

  function formatUpdated(ms) {
    return ms < MINUTE_MS ? 'vừa xong' : `${formatElapsed(ms)} trước`;
  }

  const nameOf = (group, groupName) => groupName(group) || group || '';

  function targetText({ mode, group, postId }, groupName) {
    const name = nameOf(group, groupName);
    if (mode === 'post') return `Bài ${postId || '?'}${name ? ` (${name})` : ''}`;
    return `${STEP_LABELS[mode] || mode} ${name}`.trim();
  }

  // Một dòng nhật ký: bước nào, kết quả/lý do, và số bài thấy được khi quét nhóm.
  function logText(entry, groupName) {
    const counts = entry.postRoots === undefined ? '' : ` — trang có ${entry.postRoots} bài, nhận ${entry.seen} bài đấu giá`;
    const took = [entry.ms === undefined ? '' : formatElapsed(entry.ms), entry.comments === undefined ? '' : `${entry.comments} bình luận`].filter(Boolean);
    return `${targetText(entry, groupName)}: ${entry.reason || 'xong'}${counts}${took.length > 0 ? ` · ${took.join(', ')}` : ''}`;
  }

  function factsOf(sweep, progress, { now, groupName }) {
    const end = sweep.running ? now : sweep.finishedAt || now;
    const current = sweep.running && progress && progress.current;
    const step = progress && progress.total ? `${Math.min(progress.index + (sweep.running ? 1 : 0), progress.total)}/${progress.total}` : '';
    return [
      ['Bắt đầu', sweep.startedAt ? timeOnly.format(sweep.startedAt) : ''],
      ['Đã chạy', sweep.startedAt ? formatElapsed(end - sweep.startedAt) : ''],
      ['Bước', step],
      ['Đang mở', current ? targetText(current, groupName) : ''],
      ['Mất mạng', sweep.running && sweep.offline && sweep.offlineSince ? formatElapsed(now - sweep.offlineSince) : ''],
      ['Kết thúc', !sweep.running && sweep.finishedAt ? timeOnly.format(sweep.finishedAt) : ''],
      ['Cập nhật', sweep.running && sweep.updatedAt ? formatUpdated(now - sweep.updatedAt) : ''],
    ].filter(([, value]) => value);
  }

  /**
   * @param {object} sweep trạng thái quét (auctionSweepStatus)
   * @param {{ now: number, groupName: (key: string) => string }} options
   */
  function describeSweep(sweep, { now, groupName = () => '' }) {
    const isRunning = Boolean(sweep && sweep.running);
    const safe = sweep || {};
    const { progress } = safe;
    const current = isRunning && progress && progress.current;
    return {
      title: isRunning ? 'Đang quét' : SWEEP_OUTCOMES[safe.result] || (safe.finishedAt ? 'Quét xong' : 'Chưa quét lần nào'),
      phase: isRunning ? safe.phase || 'Đang mở Facebook…' : '',
      isRunning,
      isOffline: isRunning && Boolean(safe.offline),
      canResume: !isRunning && Boolean(safe.canResume),
      facts: factsOf(safe, progress, { now, groupName }),
      currentUrl: current && current.url ? current.url : null,
      kinds: (progress && progress.byKind) || [],
      log: [...(safe.log || [])].reverse().map((entry) => logText(entry, groupName)),
    };
  }

  const model = { describeSweep, logText, formatElapsed, refusalText };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = model;
    return;
  }

  const { h, icon, swapIfChanged } = root.AppDom;

  function groupNameFrom(records) {
    return (key) => {
      const record = (records || []).find((item) => item.groupKey === key && item.groupName);
      return record ? record.groupName : '';
    };
  }

  function kindRow({ label, done, total }) {
    return h(
      'div',
      { class: 'sweep-kind' },
      h('div', { class: 'fact' }, h('dt', { text: label }), h('dd', { text: `${done}/${total}` })),
      h('progress', { max: String(Math.max(total, 1)), value: String(done), 'aria-label': label })
    );
  }

  function infoNodes(detail) {
    return [
      h('h2', { text: detail.title }),
      detail.phase ? h('p', { class: detail.isOffline ? 'sweep-phase offline' : 'sweep-phase', text: detail.phase }) : null,
      h('dl', { class: 'facts' }, detail.facts.map(([label, value]) => h('div', { class: 'fact' }, h('dt', { text: label }), h('dd', { text: value })))),
      detail.kinds.length ? h('div', { class: 'sweep-kinds' }, detail.kinds.map(kindRow)) : null,
      h('h3', { class: 'sweep-log-title', text: `Nhật ký (${detail.log.length})` }),
      detail.log.length
        ? h('ol', { class: 'sweep-log' }, detail.log.map((line) => h('li', { text: line })))
        : h('p', { class: 'hint', text: 'Chưa có bước nào ghi nhật ký.' }),
    ].filter(Boolean);
  }

  function actionNodes(detail) {
    return [
      detail.currentUrl ? h('button', { type: 'button', class: 'btn', dataset: { action: 'open' } }, icon('external', 15), 'Mở trang đang quét') : null,
      h('span', { class: 'spacer' }),
      detail.isRunning ? h('button', { type: 'button', class: 'btn danger-text', dataset: { action: 'stop' } }, 'Dừng quét') : null,
      detail.canResume ? h('button', { type: 'button', class: 'btn primary', dataset: { action: 'resume' } }, 'Quét tiếp') : null,
      h('button', { type: 'button', class: detail.canResume ? 'btn' : 'btn primary', dataset: { action: 'close' } }, 'Đóng'),
    ].filter(Boolean);
  }

  // Sheet đang mở vẽ lại ngay khi trạng thái quét đổi, và mỗi giây (thời gian chạy). store.subscribe không có
  // huỷ đăng ký nên chỉ đăng ký một lần, trỏ tới hàm vẽ của sheet đang mở; sheet đóng thì thôi vẽ.
  let activeRefresh = null;
  let isSubscribed = false;

  // Khung sheet giữ nguyên để không mất vị trí cuộn; phần nào không đổi thì swapIfChanged giữ phần tử cũ
  // (nút không bị thay giữa lúc nhấn).
  function open({ store, sheets }) {
    const info = h('div', { class: 'sweep-info' });
    const actions = h('div', { class: 'sheet-actions' });
    const container = h('div', { class: 'sheet-body sweep-detail' }, info, actions);
    let lastUrl = null;
    const handlers = {
      close: () => sheets.close(),
      stop: () => store.stopSweep(),
      resume: async () => {
        const reply = await store.resumeSweep();
        if (!reply || !reply.ok) sheets.toast(refusalText(reply) || RESUME_FAILURES[reply && reply.reason] || 'Không quét tiếp được. Thử lại sau.');
      },
      open: () => lastUrl && root.desktopApp.openExternal(lastUrl),
    };
    actions.addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (button && handlers[button.dataset.action]) handlers[button.dataset.action]();
    });
    const paint = () => {
      const detail = describeSweep(store.state.sweep, { now: Date.now(), groupName: groupNameFrom(store.state.records) });
      lastUrl = detail.currentUrl;
      swapIfChanged(info, infoNodes(detail));
      swapIfChanged(actions, actionNodes(detail));
    };
    let timer = null;
    const refresh = () => {
      if (container.isConnected) return paint();
      clearInterval(timer);
      if (activeRefresh === refresh) activeRefresh = null;
      return undefined;
    };
    paint();
    sheets.open(container);
    activeRefresh = refresh;
    timer = setInterval(refresh, TICK_MS);
    if (!isSubscribed) {
      store.subscribe(() => activeRefresh && activeRefresh());
      isSubscribed = true;
    }
  }

  root.AppSweepSheet = { ...model, open };
})(typeof globalThis !== 'undefined' ? globalThis : this);
