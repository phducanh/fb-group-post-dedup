'use strict';

// Phần theo dõi kèo trong ngăn chi tiết: nút gắn sao, tải đủ ảnh / cập nhật giá, lịch sử giá và AI phân tích
// (chỉ cho món đang theo dõi). Mọi lệnh gọi mạng đều bắt đầu từ thao tác của người dùng.
(function (root) {
  const { h, icon } = root.AppDom;

  // Chợ đọc được trang món. Ruten chỉ có giá và còn hàng; Carousell chặn đọc trang món.
  const READABLE = new Set(['yahoo', 'ytw', 'daangn', 'offmall', 'mercari', 'ruten']);
  // Mở món ở các chợ này thì tải đủ ảnh luôn; Yahoo Nhật chỉ tải khi bấm nút.
  const AUTO_PHOTOS = new Set(['ytw', 'daangn', 'offmall', 'mercari']);
  const VERDICT_CHIP = { mua: 'live', 'cân nhắc': 'soon', 'bỏ qua': 'critical' };

  const busy = new Set();
  const errors = new Map();
  const tried = new Set();

  const sourceOf = (item) => item.source || 'yahoo';
  // Theo dõi kèo chạy ở tiến trình chính của app máy tính; bản Android / extension chưa có nên ẩn.
  const isSupported = () => Boolean(root.desktopApp && root.desktopApp.watchToggle);

  /** Chạy một lệnh cho một món: hiện "đang chạy", giữ lại lỗi để hiện ngay dưới nút. */
  async function act(ctx, key, task) {
    if (busy.has(key)) return null;
    busy.add(key);
    errors.delete(key);
    ctx.patch({});
    try {
      const result = await task();
      if (!result.ok) errors.set(key, result.error || 'Không làm được, thử lại sau');
      return result;
    } catch (error) {
      errors.set(key, error.message);
      return null;
    } finally {
      busy.delete(key);
      ctx.patch({});
    }
  }

  const load = (item, ctx) => act(ctx, `load:${item.id}`, () => ctx.store.itemLoad(item.id));

  function autoLoad(item, ctx) {
    if (!isSupported() || !AUTO_PHOTOS.has(sourceOf(item)) || item.detailAt || item.ended || tried.has(item.id)) return;
    tried.add(item.id);
    // Để lượt vẽ hiện tại xong rồi mới đọc (lệnh đọc sẽ vẽ lại).
    setTimeout(() => load(item, ctx), 0);
  }

  const errorLine = (key) => (errors.has(key) ? h('p', { class: 'yh-hint-warn', text: errors.get(key) }) : null);

  function bar(item, ctx) {
    if (!isSupported()) return null;
    const loading = busy.has(`load:${item.id}`);
    const toggle = () => act(ctx, `watch:${item.id}`, () => ctx.store.watchToggle(item.id));
    return h(
      'div',
      { class: 'yh-watch' },
      h(
        'div',
        { class: 'yh-watch-bar' },
        h('button', { type: 'button', class: `btn${item.watched ? ' active' : ''}`, 'aria-pressed': String(Boolean(item.watched)), onClick: toggle }, icon('star', 14), item.watched ? 'Đang theo dõi' : 'Theo dõi'),
        READABLE.has(sourceOf(item))
          ? h('button', { type: 'button', class: 'btn', disabled: loading, onClick: () => load(item, ctx) }, icon('refresh', 14), loading ? 'Đang đọc…' : item.detailAt ? 'Cập nhật món này' : 'Tải đủ ảnh')
          : h('span', { class: 'secondary small', text: 'Chợ này chặn đọc trang món: mở trang để xem thêm ảnh.' })
      ),
      errorLine(`load:${item.id}`),
      errorLine(`watch:${item.id}`)
    );
  }

  const dateTime = (at) => new Date(at).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  function historyCard(entry, item) {
    const { formatPrice } = root.AppYahoo;
    const rows = [...entry.history].reverse().slice(0, 8);
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label', text: 'Giá từ lúc theo dõi' }),
      h('ul', { class: 'yh-notes' }, rows.map((point) => h('li', {}, h('span', { class: 'yh-bullet', 'aria-hidden': 'true' }), `${dateTime(point.at)} · ${formatPrice(point.price, item.currency)}${item.isFixedPrice ? '' : ` · ${point.bids} lượt bid`}`)))
    );
  }

  function list(title, values, level = '') {
    if (!values || values.length === 0) return null;
    return h('div', {}, h('div', { class: 'small secondary', text: title }), h('ul', { class: 'yh-notes' }, values.map((value) => h('li', { class: level }, h('span', { class: 'yh-bullet', 'aria-hidden': 'true' }), value))));
  }

  function aiCard(entry, item, ctx, context) {
    const key = `ai:${item.id}`;
    const running = busy.has(key);
    const { ai } = entry;
    const run = () => act(ctx, key, () => ctx.store.watchAnalyze(item.id, context));
    return h(
      'section',
      { class: 'card' },
      h('h3', { class: 'card-label' }, 'AI phân tích', ai ? h('span', { class: `chip ${VERDICT_CHIP[ai.verdict] || ''}`, text: `${ai.verdict}${ai.conditionScore ? ` · ${ai.conditionScore}/5` : ''}` }) : null),
      ai ? h('p', { class: 'small', text: ai.summary }) : h('p', { class: 'secondary small', text: 'AI xem ảnh và mô tả: tình trạng, đồ thiếu, rủi ro, có đáng giá không.' }),
      ai ? list('Thấy trong ảnh', ai.observed) : null,
      ai ? list('Có vẻ thiếu', ai.missing, 'soon') : null,
      ai ? list('Rủi ro', ai.risks, 'critical') : null,
      ai && ai.advice ? h('p', { class: 'small', text: ai.advice }) : null,
      ai ? list('Nên hỏi người bán', ai.questions) : null,
      ai ? h('p', { class: 'secondary small', text: `${dateTime(ai.at)} · xem ${ai.photos} ảnh · AI có thể sai, kiểm lại bằng ảnh.` }) : null,
      h('button', { type: 'button', class: 'btn', disabled: running, onClick: run }, running ? 'AI đang xem…' : ai ? 'Phân tích lại' : 'Phân tích'),
      errorLine(key)
    );
  }

  /** Thẻ lịch sử giá và AI; chỉ có khi món đang được theo dõi. */
  function cards(item, ctx, context) {
    const entry = (ctx.state.yahoo.watch || {})[item.id];
    return isSupported() && entry ? [aiCard(entry, item, ctx, context), historyCard(entry, item)] : [];
  }

  root.AppWatch = { bar, cards, autoLoad, act };
})(globalThis);
