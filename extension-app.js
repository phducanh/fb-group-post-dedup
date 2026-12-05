'use strict';

// Bảng điều khiển của extension (dashboard.html) dùng nguyên giao diện của app máy tính (desktop/ui/). Trang của
// extension có sẵn chrome.storage / chrome.runtime thật; file này chỉ dựng `desktopApp` (phần app macOS làm ở
// preload-dashboard.js): mở link bằng tab Chrome, menu chuột phải dựng bằng DOM, và khai các tính năng mà
// extension không có (đăng nhập riêng, gửi bình luận tự động, Săn robo, sao lưu tự động…) để giao diện ẩn đi.
(function (root) {
  const { isOpenableUrl } = root.ExternalLinks;
  const FACEBOOK_HOME = 'https://www.facebook.com/';
  const NOTIFICATION_SETTINGS_URL = 'chrome://settings/content/notifications';

  const CAPABILITIES = {
    // Extension dùng phiên Facebook của Chrome: không có cửa sổ đăng nhập riêng hay kiểm tra phiên.
    facebookLogin: false,
    comment: false,
    sweepWindow: false,
    openAtLogin: false,
    autoBackup: false,
    backupFolder: false,
    systemSettingsMac: false,
    browserShops: false,
  };

  function openTab(url) {
    return chrome.tabs.create({ url });
  }

  // Menu chuột phải: items = [{ id, label, enabled? } | { separator: true }], trả về id được chọn hoặc null
  // (cùng hợp đồng với menu native của app macOS).
  let closeOpenMenu = null;
  let lastPointer = { x: 0, y: 0 };
  document.addEventListener('contextmenu', (event) => (lastPointer = { x: event.clientX, y: event.clientY }), true);
  document.addEventListener('pointerdown', (event) => (lastPointer = { x: event.clientX, y: event.clientY }), true);

  function showContextMenu(items) {
    if (closeOpenMenu) closeOpenMenu(null);
    return new Promise((resolve) => {
      const menu = document.createElement('div');
      menu.className = 'ext-menu';
      menu.setAttribute('role', 'menu');
      const close = (value) => {
        closeOpenMenu = null;
        menu.remove();
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('blur', onBlur);
        resolve(value);
      };
      const outside = (event) => {
        if (!menu.contains(event.target)) close(null);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close(null);
        }
      };
      const onBlur = () => close(null);
      items.forEach((item) => {
        if (item.separator) {
          menu.append(Object.assign(document.createElement('hr'), { className: 'ext-menu-sep' }));
          return;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ext-menu-item';
        button.setAttribute('role', 'menuitem');
        button.textContent = String(item.label);
        button.disabled = item.enabled === false;
        button.addEventListener('click', () => close(String(item.id)));
        menu.append(button);
      });
      document.body.append(menu);
      // Giữ menu trong cửa sổ.
      const { innerWidth, innerHeight } = window;
      const rect = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(4, Math.min(lastPointer.x, innerWidth - rect.width - 4))}px`;
      menu.style.top = `${Math.max(4, Math.min(lastPointer.y, innerHeight - rect.height - 4))}px`;
      const first = menu.querySelector('.ext-menu-item:not(:disabled)');
      if (first) first.focus({ preventScroll: true });
      // Đăng ký sau lần bấm đang mở menu.
      setTimeout(() => {
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('blur', onBlur);
      }, 0);
      closeOpenMenu = close;
    });
  }

  root.desktopApp = {
    platform: 'extension',
    getState: async () => ({
      platform: 'extension',
      loggedIn: true,
      accent: '',
      lastBackupAt: null,
      backupDir: '',
      openAtLogin: false,
      showSweepWindow: false,
      dataFile: '',
      capabilities: CAPABILITIES,
    }),
    openLogin: () => openTab(FACEBOOK_HOME),
    setPref: async (name) => {
      throw new Error(`Extension không có tuỳ chọn ${name}`);
    },
    openExternal: async (url) => {
      const target = String(url || '');
      if (!isOpenableUrl(target)) throw new Error('Bỏ qua link không hợp lệ');
      return openTab(target);
    },
    showContextMenu,
    // Extension không ghi được file ra máy ngoài thư mục Tải về: khôi phục không kèm bản an toàn tự động.
    backupBeforeRestore: async () => undefined,
    testNotification: () =>
      chrome.notifications.create(`test-${Date.now()}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title: 'Thông báo thử',
        message: 'Nếu bạn thấy thông báo này thì Chrome đã cho phép extension gửi thông báo.',
      }),
    openNotificationSettings: () => openTab(NOTIFICATION_SETTINGS_URL),
    onStateChanged: () => undefined,
  };

  // Trang trong tab Chrome không có nền mờ của cửa sổ macOS.
  document.documentElement.dataset.platform = 'extension';
  if (document.body) document.body.classList.add('no-vibrancy');
  else document.addEventListener('DOMContentLoaded', () => document.body.classList.add('no-vibrancy'), { once: true });
})(globalThis);
