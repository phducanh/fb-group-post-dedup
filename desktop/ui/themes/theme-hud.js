'use strict';

// Phần hiển thị riêng của giao diện super sentai: khối "phiên gấp nhất" đầu danh sách, đồng hồ đếm
// từng giây và cảnh biến hình khi bắt đầu quét. Màu và hình khối nằm trong themes/*.css.
(function (root) {
  const { h, swapIfChanged, activate, reducedMotion } = root.AppDom;
  const { formatClock, pickTargets, normalizeTheme, energyLevel } = root.AppThemeModel;

  const TICK_MS = 1000;
  const HENSHIN_MS = 1900;
  const HENSHIN_TEXT = { command: 'XUẤT KÍCH!', poster: 'BIẾN HÌNH!', cockpit: 'XUẤT KÍCH!', pixel: 'START!' };

  let theme = '';
  let wasRunning = null;

  function apply(id) {
    theme = normalizeTheme(id);
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
  }

  function henshin() {
    if (reducedMotion()) return;
    const layer = h('div', { class: 'henshin', 'aria-hidden': 'true' }, [1, 2, 3, 4, 5].map((n) => h('span', { class: `henshin-band band-${n}` })), h('strong', { text: HENSHIN_TEXT[theme] }));
    document.body.append(layer);
    setTimeout(() => layer.remove(), HENSHIN_MS);
  }

  // Chỉ chạy cảnh biến hình đúng lúc lượt quét bắt đầu, không chạy khi mở app giữa lúc đang quét.
  function watchSweep(state) {
    const running = Boolean(state.sweep.running);
    if (theme && running && wasRunning === false) henshin();
    wasRunning = running;
  }

  function clock(target, now, className) {
    return h('span', { class: className, dataset: { deadline: String(now + target.remainingMs) }, text: formatClock(target.remainingMs) });
  }

  function alertText(target, ctx) {
    const bid = root.AppViews.myBidStatus(target.record, ctx.state.myBids[target.record.key]);
    if (bid === 'outbid') return 'Bạn bị vượt giá';
    if (bid === 'over-limit') return 'Giá đã vượt giới hạn';
    if (bid === 'leading') return 'Bạn đang dẫn đầu';
    if (target.kind === 'critical') return 'Sắp hết giờ';
    return ctx.ui.selectedKey === target.record.key ? 'Đã khoá mục tiêu' : 'Phiên gấp nhất';
  }

  const isDanger = (target, ctx) => target.kind === 'critical' || ['outbid', 'over-limit'].includes(root.AppViews.myBidStatus(target.record, ctx.state.myBids[target.record.key]));

  const priceOf = (record) => root.AppList.priceParts(record).main;
  const nameOf = (record) => root.AppList.titleOf(record);

  function facebookButton(record, label) {
    return h('button', { type: 'button', class: 'hero-action', disabled: !record.url, onClick: () => root.desktopApp.openExternal(record.url) }, label);
  }

  function detailButton(record, ctx) {
    return h('button', { type: 'button', class: 'hero-action secondary-action', ...activate(() => ctx.select(record.key)) }, 'Xem chi tiết');
  }

  function otherTarget(target, ctx, className) {
    return h(
      'button',
      { type: 'button', class: `${className} kind-${target.kind}`, ...activate(() => ctx.select(target.record.key)) },
      clock(target, ctx.now, 'target-clock'),
      h('span', { class: 'target-name', text: nameOf(target.record) }),
      h('span', { class: 'target-price', text: priceOf(target.record) })
    );
  }

  // Chỉ huy: một dải khẩn cấp, chỉ hiện khi thật sự gấp.
  function commandHero({ locked }, ctx) {
    if (!isDanger(locked, ctx)) return null;
    return h(
      'button',
      { type: 'button', class: 'hero hero-command', ...activate(() => ctx.select(locked.record.key)) },
      h('strong', { text: 'KHẨN CẤP' }),
      h('span', { class: 'hero-command-text', text: `${alertText(locked, ctx)}: ${nameOf(locked.record)}` }),
      clock(locked, ctx.now, 'hero-clock')
    );
  }

  function posterHero({ locked, others }, ctx) {
    const { record } = locked;
    const [photo] = root.AuctionCore.postImagesOf(record);
    return h(
      'section',
      { class: `hero hero-poster kind-${locked.kind}${isDanger(locked, ctx) ? ' danger' : ''}`, 'aria-label': 'Phiên gấp nhất' },
      h(
        'div',
        { class: 'poster-stage' },
        h('div', { class: 'poster-rays', 'aria-hidden': 'true' }),
        h(
          'div',
          { class: 'poster-copy' },
          h('p', { class: 'hero-alert', text: alertText(locked, ctx) }),
          h('h2', { class: 'hero-name', text: nameOf(record) }),
          h('p', { class: 'hero-by', text: [record.authorName, record.groupName || record.groupKey].filter(Boolean).join(' · ') }),
          clock(locked, ctx.now, 'hero-clock'),
          h('div', { class: 'hero-row' }, h('span', { class: 'hero-price', text: priceOf(record) }), facebookButton(record, 'Phản công trên Facebook'), detailButton(record, ctx))
        ),
        photo
          ? h('div', { class: 'poster-photo' }, h('img', { src: photo, alt: '', referrerpolicy: 'no-referrer', onError: (event) => event.target.parentElement.remove() }))
          : null
      ),
      others.length > 0 ? h('div', { class: 'poster-cards' }, others.map((target) => otherTarget(target, ctx, 'poster-card'))) : null
    );
  }

  function cockpitHero({ locked, others }, ctx) {
    const { record } = locked;
    const danger = isDanger(locked, ctx);
    return h(
      'section',
      { class: `hero hero-cockpit kind-${locked.kind}${danger ? ' danger' : ''}${ctx.state.sweep.running ? ' scanning' : ''}`, 'aria-label': 'Phiên đã khoá' },
      h(
        'div',
        { class: 'cockpit-view' },
        h('div', { class: 'radar-ring outer', 'aria-hidden': 'true' }),
        h('div', { class: 'radar-ring inner', 'aria-hidden': 'true' }),
        h('div', { class: 'radar-sweep', 'aria-hidden': 'true' }),
        h(
          'div',
          { class: 'reticle' },
          h('p', { class: 'hero-alert', text: alertText(locked, ctx) }),
          h('h2', { class: 'hero-name', text: nameOf(record) }),
          clock(locked, ctx.now, 'hero-clock'),
          h('p', { class: 'hero-price', text: priceOf(record) })
        ),
        others.map((target, index) => otherTarget(target, ctx, `blip blip-${index + 1}`))
      ),
      h('div', { class: 'cockpit-actions' }, facebookButton(record, 'Ra đòn trên Facebook'), detailButton(record, ctx))
    );
  }

  // Pixel: phiên gấp nhất là "trận đánh boss", thời gian còn lại là thanh máu, phiên khác là quái đang chờ.
  function pixelHero({ locked, others }, ctx) {
    const { record } = locked;
    return h(
      'section',
      { class: `hero hero-pixel kind-${locked.kind}${isDanger(locked, ctx) ? ' danger' : ''}`, 'aria-label': 'Phiên gấp nhất' },
      h(
        'div',
        { class: 'pixel-battle' },
        h('div', { class: 'pixel-boss', 'aria-hidden': 'true' }),
        h(
          'div',
          { class: 'pixel-window' },
          h('p', { class: 'hero-alert', text: alertText(locked, ctx) }),
          h('h2', { class: 'hero-name', text: nameOf(record) }),
          h('div', { class: `pixel-hp level-${energyLevel(locked.remainingMs)}` }, h('span', { text: 'HP' }), h('i', { 'aria-hidden': 'true' }), clock(locked, ctx.now, 'hero-clock')),
          h('p', { class: 'hero-price', text: priceOf(record) }),
          h('div', { class: 'hero-row' }, facebookButton(record, '▶ Tấn công trên Facebook'), detailButton(record, ctx))
        )
      ),
      others.length > 0 ? h('div', { class: 'pixel-queue' }, others.map((target) => otherTarget(target, ctx, 'pixel-mob'))) : null
    );
  }

  const HEROES = { command: commandHero, poster: posterHero, cockpit: cockpitHero, pixel: pixelHero };

  // Khối đầu danh sách nằm trong vùng cuộn, nên cuộn xuống là nó trôi đi và danh sách xem được trọn.
  function updateHero(listPane, ctx) {
    const scroller = listPane.querySelector('.list-scroll');
    if (!scroller) return;
    let slot = scroller.querySelector('.hero-slot');
    if (!slot) {
      slot = h('div', { class: 'hero-slot' });
      scroller.prepend(slot);
    }
    const build = HEROES[theme];
    const targets = build ? pickTargets(ctx.items, ctx.ui.selectedKey, ctx.now) : null;
    const hero = targets && targets.locked ? build(targets, ctx) : null;
    swapIfChanged(slot, hero ? [hero] : []);
  }

  setInterval(() => {
    const now = Date.now();
    document.querySelectorAll('[data-deadline]').forEach((node) => {
      node.textContent = formatClock(Number(node.dataset.deadline) - now);
    });
  }, TICK_MS);

  root.AppTheme = { apply, watchSweep, updateHero };
})(globalThis);
