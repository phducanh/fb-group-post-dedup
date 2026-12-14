'use strict';

// Hiệu ứng xuất hiện khi đổi màn hình, bộ lọc, giao diện hay bài đang xem. Mỗi giao diện một kiểu chuyển
// động. Chỉ chạy theo thao tác của người dùng: dữ liệu quét về vẽ lại danh sách thì không chạy lại.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;

  const MAX_ROWS = 12;
  const SMOOTH = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const BOUNCE = 'cubic-bezier(0.2, 1.45, 0.4, 1)';
  const SNAP = 'cubic-bezier(0.3, 1.3, 0.5, 1)';
  const OPEN = 'inset(-12% -12% -12% -12%)';

  // from: khung hình đầu (khung cuối là trạng thái thật của phần tử). row: dòng danh sách, block: khối lớn
  // (khối đầu trang, thẻ cài đặt), detail: các phần của ngăn chi tiết. stagger: ms giữa hai phần tử.
  const PRESETS = {
    '': {
      row: { from: { opacity: 0, transform: 'translateY(14px)' }, duration: 320, stagger: 24, easing: SMOOTH },
      block: { from: { opacity: 0, transform: 'translateY(10px)' }, duration: 340, stagger: 50, easing: SMOOTH },
      detail: { from: { opacity: 0, transform: 'translateX(18px)' }, duration: 340, stagger: 40, easing: SMOOTH },
    },
    // Chỉ huy: bảng điều khiển "quét" nội dung ra.
    command: {
      row: { from: { opacity: 0, transform: 'translateX(-36px)', clipPath: 'inset(0 100% 0 0)' }, duration: 380, stagger: 32, easing: SMOOTH },
      block: { from: { opacity: 0, clipPath: 'inset(0 100% 0 0)', filter: 'brightness(2.4)' }, duration: 460, stagger: 70, easing: SMOOTH },
      detail: { from: { opacity: 0, clipPath: 'inset(0 0 100% 0)', filter: 'brightness(2)' }, duration: 440, stagger: 55, easing: SMOOTH },
    },
    // Poster: bật nảy như trang truyện tranh.
    poster: {
      row: { from: { opacity: 0, transform: 'translateY(34px) rotate(-2deg) scale(0.94)' }, duration: 440, stagger: 38, easing: BOUNCE },
      block: { from: { opacity: 0, transform: 'rotate(-3deg) scale(0.84)' }, duration: 520, stagger: 80, easing: BOUNCE },
      detail: { from: { opacity: 0, transform: 'translateX(56px) rotate(2.5deg)' }, duration: 460, stagger: 50, easing: BOUNCE },
    },
    // Buồng lái: lấy nét dần như màn hình HUD.
    cockpit: {
      row: { from: { opacity: 0, transform: 'scale(0.93)', filter: 'blur(8px) brightness(2.2)' }, duration: 400, stagger: 36, easing: SMOOTH },
      block: { from: { opacity: 0, transform: 'scale(1.08)', filter: 'blur(12px) brightness(2.4)' }, duration: 560, stagger: 80, easing: SMOOTH },
      detail: { from: { opacity: 0, transform: 'scale(0.92)', filter: 'blur(10px)' }, duration: 460, stagger: 50, easing: SMOOTH },
    },
    // Pixel: khối rơi xuống như game xếp gạch. Không dùng steps(): vài nấc trong 300ms nhìn như máy giật.
    pixel: {
      row: { from: { opacity: 0, transform: 'translateY(-18px)' }, duration: 190, stagger: 24, easing: SNAP },
      block: { from: { opacity: 0, transform: 'translateY(-26px)' }, duration: 240, stagger: 50, easing: SNAP },
      detail: { from: { opacity: 0, transform: 'translateX(28px)' }, duration: 200, stagger: 28, easing: SNAP },
    },
    // Tủ trưng bày: đèn bật dần lên từng ô tủ.
    showcase: {
      row: { from: { opacity: 0, transform: 'translateY(20px)', filter: 'brightness(0.25)' }, duration: 420, stagger: 40, easing: SMOOTH },
      block: { from: { opacity: 0, filter: 'brightness(0.15)' }, duration: 620, stagger: 80, easing: SMOOTH },
      detail: { from: { opacity: 0, transform: 'translateX(20px)', filter: 'brightness(0.4)' }, duration: 380, stagger: 40, easing: SMOOTH },
    },
    // Hộp DX: hộp rơi xuống kệ rồi nảy.
    dxbox: {
      row: { from: { opacity: 0, transform: 'translateY(-32px) rotate(-3deg)' }, duration: 380, stagger: 34, easing: BOUNCE },
      block: { from: { opacity: 0, transform: 'scale(0.9)' }, duration: 380, stagger: 60, easing: BOUNCE },
      detail: { from: { opacity: 0, transform: 'translateX(36px) rotate(2deg)' }, duration: 360, stagger: 36, easing: BOUNCE },
    },
    // Thẻ chiến: lật thẻ.
    cards: {
      row: { from: { opacity: 0, transform: 'perspective(900px) rotateY(85deg)' }, duration: 380, stagger: 36, easing: SMOOTH },
      block: { from: { opacity: 0, transform: 'translateX(-30px)' }, duration: 360, stagger: 60, easing: SMOOTH },
      detail: { from: { opacity: 0, transform: 'perspective(900px) rotateX(-35deg)' }, duration: 340, stagger: 36, easing: SMOOTH },
    },
  };

  const presetFor = (theme) => PRESETS[theme] || PRESETS[''];

  // Những gì người dùng đổi thì nội dung "xuất hiện lại". Không tính ô tìm kiếm để gõ không bị nháy.
  const NAV_KEYS = [
    'theme', 'page', 'view', 'group', 'category', 'sort', 'minPrice', 'maxPrice', 'historyMode', 'historyBig', 'historyGroup',
    'salesFilter', 'salesSort', 'salesCategory', 'yahooSeries', 'yahooKinds', 'yahooSource', 'yahooSort', 'yahooDealsOnly', 'yahooShowEnded',
  ];
  const navSignature = (ui) => JSON.stringify(NAV_KEYS.map((key) => ui[key] ?? null));

  /** Bài đang hiện ở ngăn chi tiết của trang hiện tại ('' khi không có). */
  function detailKey(ui) {
    if (ui.page === 'sales') return ui.saleKey || '';
    if (ui.page === 'yahoo') return ui.yahooSelectedId || '';
    if (ui.page === 'list' || ui.page === 'history') return ui.peekKey || ui.selectedKey || '';
    return '';
  }

  const BLOCKS = '.list-scroll > .hero, .page-scroll .prefs-group';
  const ROWS = '.rows > li';
  const DETAIL_PARTS = '.detail-scroll > *';

  // Trạng thái thật của phần tử ứng với những thuộc tính có trong khung đầu.
  const restOf = (from) => {
    const rest = { opacity: 1, transform: 'none', clipPath: OPEN, filter: 'none' };
    return Object.fromEntries(Object.keys(from).map((name) => [name, rest[name]]));
  };

  function animate(nodes, { from, duration, stagger, easing }) {
    nodes.slice(0, MAX_ROWS).forEach((node, index) => {
      node.animate([from, restOf(from)], { duration, delay: index * stagger, easing, fill: 'backwards' });
    });
  }

  let lastNav = null;
  let lastDetail = '';

  /** Gọi sau mỗi lần vẽ; tự biết có điều hướng mới hay không. */
  function play(container, ui) {
    const nav = navSignature(ui);
    const detail = detailKey(ui);
    const navigated = nav !== lastNav;
    const opened = detail !== '' && detail !== lastDetail;
    lastNav = nav;
    lastDetail = detail;
    if (root.AppDom.reducedMotion()) return;
    const preset = presetFor(ui.theme);
    const all = (selector) => [...container.querySelectorAll(selector)];
    if (navigated) {
      animate(all(BLOCKS), preset.block);
      animate(all(ROWS), preset.row);
    }
    if (opened) animate(all(DETAIL_PARTS), preset.detail);
  }

  const api = { PRESETS, presetFor, navSignature, detailKey, play };
  if (isNode) module.exports = api;
  else root.AppMotion = api;
})(globalThis);
