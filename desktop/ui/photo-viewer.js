'use strict';

// Xem ảnh của bài phủ toàn cửa sổ: ←/→ hoặc vuốt để chuyển ảnh; Esc, nút ✕ hoặc bấm ra ngoài ảnh để đóng.
(function (root) {
  const { h, icon } = root.AppDom;
  const SWIPE_MIN_PX = 50;
  const viewer = document.getElementById('photoViewer');
  let photos = [];
  let index = 0;
  let extra = { moreCount: 0, url: '' };
  let swipeStartX = null;
  let isSwipe = false;

  function photoNode() {
    return h('img', {
      class: 'viewer-photo',
      src: photos[index],
      alt: `Ảnh ${index + 1} / ${photos.length}`,
      referrerpolicy: 'no-referrer',
      draggable: 'false',
      // Link ảnh Facebook có hạn: báo rõ thay vì để ô ảnh vỡ.
      onError: (event) => event.target.replaceWith(h('p', { class: 'viewer-error', text: 'Ảnh đã hết hạn. Quét lại bài hoặc mở trên Facebook để xem.' })),
    });
  }

  function moreLink() {
    if (!extra.moreCount || !extra.url) return null;
    return h('button', { type: 'button', class: 'viewer-more', onClick: () => root.desktopApp.openExternal(extra.url) }, `+${extra.moreCount} ảnh nữa trên Facebook`, icon('external', 13));
  }

  function render() {
    const hasMany = photos.length > 1;
    viewer.replaceChildren(
      photoNode(),
      hasMany ? h('button', { type: 'button', class: 'viewer-nav prev', 'aria-label': 'Ảnh trước', onClick: () => go(-1) }, icon('chevronLeft', 24)) : null,
      hasMany ? h('button', { type: 'button', class: 'viewer-nav next', 'aria-label': 'Ảnh sau', onClick: () => go(1) }, icon('chevronRight', 24)) : null,
      h('button', { type: 'button', class: 'viewer-close', 'aria-label': 'Đóng (Esc)', title: 'Đóng (Esc)', onClick: close }, icon('close', 18)),
      h('div', { class: 'viewer-bar' }, hasMany ? h('span', { class: 'viewer-count', text: `${index + 1} / ${photos.length}` }) : null, moreLink())
    );
  }

  function go(step) {
    index = (index + step + photos.length) % photos.length;
    render();
  }

  /** Mở ảnh thứ `start` trong `list`. options: { moreCount, url } cho ô "+N ảnh nữa" của Facebook. */
  function open(list, start = 0, options = {}) {
    if (!Array.isArray(list) || list.length === 0) return;
    photos = [...list];
    index = Math.min(Math.max(0, start), photos.length - 1);
    extra = { moreCount: options.moreCount || 0, url: options.url || '' };
    render();
    if (!viewer.open) viewer.showModal();
  }

  function close() {
    if (viewer.open) viewer.close();
  }

  viewer.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (photos.length > 1) go(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });

  // Bấm vào nền (ngoài ảnh và các nút) thì đóng; vuốt ngang trên màn hình cảm ứng thì chuyển ảnh.
  viewer.addEventListener('pointerdown', (event) => {
    swipeStartX = event.pointerType === 'touch' ? event.clientX : null;
    isSwipe = false;
  });
  viewer.addEventListener('pointerup', (event) => {
    if (swipeStartX === null) return;
    const distance = event.clientX - swipeStartX;
    swipeStartX = null;
    if (Math.abs(distance) < SWIPE_MIN_PX || photos.length < 2) return;
    isSwipe = true;
    go(distance > 0 ? -1 : 1);
  });
  viewer.addEventListener('click', (event) => {
    if (isSwipe) {
      isSwipe = false;
      return;
    }
    if (!event.target.closest('.viewer-photo, button')) close();
  });

  viewer.addEventListener('close', () => viewer.replaceChildren());

  root.AppPhotoViewer = { open, close, isOpen: () => viewer.open };
})(globalThis);
