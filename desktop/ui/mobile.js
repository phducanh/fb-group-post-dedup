'use strict';

// Bản điện thoại (Android): nút ☰ mở thanh bên dạng ngăn kéo, đóng ngăn kéo khi chọn mục hoặc bấm nền mờ.
// Chỉ chạy khi cầu nối Android khai desktopApp.platform = 'android' (đặt html[data-platform] cho mobile.css);
// app macOS không bị ảnh hưởng.
(function (root) {
  if (!(root.desktopApp && root.desktopApp.platform === 'android')) return;
  document.documentElement.dataset.platform = 'android';

  const body = document.body;
  const OPEN_CLASS = 'drawer-open';
  const CLOSE_DELAY_MS = 120;

  const menuButton = document.createElement('button');
  menuButton.type = 'button';
  menuButton.className = 'menu-button';
  menuButton.setAttribute('aria-label', 'Mở danh sách màn hình');
  menuButton.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';

  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';

  const setOpen = (open) => body.classList.toggle(OPEN_CLASS, open);
  menuButton.addEventListener('click', () => setOpen(!body.classList.contains(OPEN_CLASS)));
  backdrop.addEventListener('click', () => setOpen(false));
  // Chọn một mục trong ngăn kéo thì đóng lại sau khi app đã đổi màn hình.
  document.getElementById('sidebar').addEventListener('click', (event) => {
    if (event.target.closest('.side-item, .side-status')) setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  });
  body.append(backdrop, menuButton);

  root.AppMobile = { isDrawerOpen: () => body.classList.contains(OPEN_CLASS), closeDrawer: () => setOpen(false) };
})(globalThis);
