'use strict';

// Thẻ "Tìm theo ảnh" ở ngăn chi tiết (chỉ app macOS có): so ảnh món đang xem với ảnh các phiên đã xong,
// người dùng tick những món đúng là cùng loại rồi mới gộp.
(function (root) {
  const { h, icon } = root.AppDom;
  const { formatMoney, formatDateTime } = root.AppFormat;
  const VERDICT_LABELS = { same: 'Giống', similar: 'Gần giống' };
  const NAME_LIMIT = 80;
  const FAILURES = {
    'no-key': 'Chưa có khoá AI: dán khoá ở Cài đặt',
    missing: 'Không còn dữ liệu của món này',
    'no-photo': 'Không có ảnh của món này để so',
    'no-candidates': 'Chưa có ảnh phiên nào để so (ảnh được lưu dần khi app đang chạy)',
  };
  const IDLE = { isBusy: false, matches: [], picked: [], seen: [], remaining: 0, note: '' };

  // Kết quả theo từng món, giữ qua các lần vẽ lại.
  const states = new Map();
  const stateOf = (key) => states.get(key) || IDLE;

  function update(ctx, key, values) {
    states.set(key, { ...stateOf(key), ...values });
    ctx.patch({});
  }

  async function search(ctx, key) {
    const before = stateOf(key);
    update(ctx, key, { isBusy: true, note: '' });
    try {
      const result = await root.desktopApp.photoFind({ key, seen: before.seen });
      if (!result.ok) {
        update(ctx, key, { note: FAILURES[result.reason] || `Chưa so được: ${result.error || 'lỗi không rõ'}` });
        return;
      }
      const matches = [...before.matches, ...result.matches];
      update(ctx, key, {
        matches,
        seen: [...before.seen, ...result.compared],
        remaining: result.remaining,
        note: matches.length === 0 ? `Chưa thấy món giống trong ${before.seen.length + result.compared.length} ảnh đã so` : '',
      });
    } catch (error) {
      update(ctx, key, { note: `Chưa so được: ${error.message}` });
    } finally {
      update(ctx, key, { isBusy: false });
    }
  }

  // Loại để gộp vào: của món đang xem, không có thì của món đã tick đầu tiên, không có nữa thì hỏi tên.
  async function typeFor(ctx, key, picked) {
    const own = ctx.state.history[key];
    if (own && own.group) return { from: key };
    const typed = picked.find((match) => match.group);
    if (typed) return { from: typed.key };
    const fallback = own ? own.product : picked[0].product;
    const name = await ctx.sheets.noteSheet({
      title: 'Đặt tên loại',
      message: `Các món này chưa có tên chuẩn. Để trống thì dùng tên: ${fallback}`,
      placeholder: 'Tên loại',
      maxLength: NAME_LIMIT,
      confirmLabel: 'Gộp',
    });
    return name === null ? null : { name: name || fallback };
  }

  async function merge(ctx, key) {
    const { matches, picked } = stateOf(key);
    const chosen = matches.filter((match) => picked.includes(match.key));
    const type = await typeFor(ctx, key, chosen);
    if (!type) return;
    const keys = [...(ctx.state.history[key] ? [key] : []), ...chosen.map((match) => match.key)];
    const result = await root.desktopApp.photoMerge({ keys, ...type });
    if (!result.ok) {
      ctx.sheets.toast('Chưa gộp được, thử tìm lại');
      return;
    }
    states.delete(key);
    ctx.sheets.toast(`Đã gộp ${chosen.length} món vào cùng loại`);
    ctx.patch({});
  }

  function matchRow(ctx, key, match) {
    const isPicked = stateOf(key).picked.includes(match.key);
    const toggle = () => {
      const { picked } = stateOf(key);
      update(ctx, key, { picked: picked.includes(match.key) ? picked.filter((item) => item !== match.key) : [...picked, match.key] });
    };
    const entry = ctx.state.history[match.key];
    return h(
      'li',
      { class: 'photo-match' },
      h('input', { type: 'checkbox', checked: isPicked, onChange: toggle, 'aria-label': `Cùng loại: ${match.name}` }),
      h(
        'button',
        { type: 'button', class: 'photo-match-open', title: 'Xem chi tiết', 'data-key': match.key, disabled: !entry, onClick: () => root.AppHistory.openEntry(ctx, entry) },
        match.thumb ? h('img', { src: match.thumb, alt: '', class: 'photo-match-thumb' }) : null,
        h(
          'span',
          { class: 'photo-match-text' },
          h('span', { class: 'similar-name', text: match.name }),
          h('span', { class: 'similar-price', text: formatMoney(match.price) }),
          h('small', { class: 'secondary', text: `${VERDICT_LABELS[match.verdict]} · ${formatDateTime(match.endedAt)}` })
        )
      )
    );
  }

  /** Thẻ cho món có khoá `key`; null ở bản không so ảnh được (extension, Android). */
  function card(ctx, key) {
    if (!root.desktopApp.photoFind) return null;
    const { isBusy, matches, picked, seen, remaining, note } = stateOf(key);
    const label = isBusy ? 'Đang so ảnh…' : seen.length === 0 ? 'Tìm theo ảnh' : `So thêm (còn ${remaining} ảnh)`;
    return h(
      'section',
      { class: 'card photo-search', 'data-target': key },
      h('h3', { class: 'card-label', text: 'Món giống theo ảnh' }),
      matches.length > 0 ? h('ul', { class: 'similar-list' }, matches.map((match) => matchRow(ctx, key, match))) : null,
      note ? h('p', { class: 'secondary small', text: note }) : null,
      picked.length > 0 ? h('button', { type: 'button', class: 'btn primary wide', onClick: () => merge(ctx, key) }, `Gộp ${picked.length} món đã tick vào cùng loại`) : null,
      seen.length === 0 || remaining > 0
        ? h('button', { type: 'button', class: 'btn wide', disabled: isBusy, title: `Gửi ảnh và tên món tới ${root.AuctionAlerts.AI_PROVIDERS[ctx.state.alertSettings.ai.provider].name}, tốn một lượt gọi`, onClick: () => search(ctx, key) }, icon('search', 15), label)
        : null
    );
  }

  root.AppPhotoSearch = { card };
})(globalThis);
