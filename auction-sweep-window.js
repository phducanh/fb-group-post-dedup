'use strict';

// Cửa sổ quét: mở, đóng, và thu nhỏ trang (auction-sweep.js dùng).
(function (root) {
  const WINDOW_SIZE = { width: 520, height: 820 };
  // Extension Chrome: cửa sổ quét nhỏ, trang thu nhỏ (zoom riêng tab quét) để Facebook vẫn đủ chỗ hiện như
  // cửa sổ 570x840. App desktop/Android không có chrome.tabs.setZoom nên giữ WINDOW_SIZE.
  const COMPACT_WINDOW_SIZE = { width: 380, height: 560 };
  const COMPACT_ZOOM = 0.67;

  const canZoom = () => Boolean(chrome.tabs && chrome.tabs.setZoom && chrome.tabs.setZoomSettings);

  // Zoom theo tab (không đổi zoom facebook.com ở các tab khác của người dùng). Zoom theo tab bị Chrome đặt
  // lại mỗi lần tab chuyển trang nên gọi lại ở mỗi lần tải trang.
  async function zoom(tabId) {
    if (!canZoom()) return;
    try {
      await chrome.tabs.setZoomSettings(tabId, { mode: 'automatic', scope: 'per-tab' });
      await chrome.tabs.setZoom(tabId, COMPACT_ZOOM);
    } catch (_error) {
      // Tab đã đóng hoặc đang ở trang lỗi: bỏ qua, quét vẫn chạy với cỡ chữ thường.
    }
  }

  // anonymous: cửa sổ phiên trống, không đăng nhập (chỉ app desktop, xem auction-anon.js).
  async function open(url, { anonymous = false, focused }) {
    const win = await chrome.windows.create({
      url,
      type: 'popup',
      focused,
      ...(canZoom() ? COMPACT_WINDOW_SIZE : WINDOW_SIZE),
      ...(anonymous ? { incognito: true } : {}),
    });
    await zoom(win.tabs[0].id);
    return win;
  }

  async function close(windowId) {
    try {
      await chrome.windows.remove(windowId);
    } catch (_error) {
      // Người dùng đã tự đóng cửa sổ quét.
    }
  }

  root.AuctionSweepWindow = { canZoom, zoom, open, close };
})(globalThis);
