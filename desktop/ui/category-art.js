'use strict';

// Nút lọc có ảnh đại diện. Ảnh tải bằng `npm run category-images`; chưa có ảnh thì nút chỉ còn chữ.
(function (root) {
  const { h, icon } = root.AppDom;
  // Tính theo vị trí của file này nên đúng cả ở app (index.html) lẫn extension (dashboard.html ở gốc).
  const BASE = new URL('category-images/', document.currentScript.src).href;

  const picture = (art) => h('img', { src: `${BASE}${art}.webp`, alt: '', width: 44, height: 44, draggable: 'false', onError: (event) => event.target.remove() });

  function chip({ label, count, pressed, onClick, title, art, fallbackIcon }) {
    return h(
      'button',
      { type: 'button', class: `art-chip${count === 0 && !pressed ? ' is-empty' : ''}`, 'aria-pressed': String(pressed), title, onClick },
      h('span', { class: 'art-pic', 'aria-hidden': 'true' }, art ? picture(art) : icon(fallbackIcon || 'tray', 24)),
      h('span', { class: 'art-label', text: label }),
      count === undefined ? null : h('span', { class: 'art-count', text: String(count) })
    );
  }

  root.AppCategoryArt = { chip };
})(globalThis);
