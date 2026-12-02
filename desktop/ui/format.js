'use strict';

// Định dạng hiển thị (tiền, thời gian còn lại, "x phút trước"). Thuần, kiểm thử được bằng node.
(function (root) {
  const MINUTE_MS = 60 * 1000;
  const HOUR_MS = 60 * MINUTE_MS;
  const DAY_MS = 24 * HOUR_MS;
  const money = new Intl.NumberFormat('vi-VN');
  const dateTime = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const dateOnly = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeOnly = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });

  function formatMoney(value) {
    return Number.isFinite(value) ? `${money.format(value)} ₫` : '';
  }

  // "12 phút", "5 giờ 20 phút", "2 ngày 3 giờ" (bỏ phần bằng 0).
  function formatRemaining(ms) {
    if (ms <= 0) return 'Đã kết thúc';
    if (ms < HOUR_MS) return `${Math.max(1, Math.ceil(ms / MINUTE_MS))} phút`;
    if (ms < DAY_MS) {
      const hours = Math.floor(ms / HOUR_MS);
      const minutes = Math.floor((ms % HOUR_MS) / MINUTE_MS);
      return minutes ? `${hours} giờ ${minutes} phút` : `${hours} giờ`;
    }
    const days = Math.floor(ms / DAY_MS);
    const hours = Math.floor((ms % DAY_MS) / HOUR_MS);
    return hours ? `${days} ngày ${hours} giờ` : `${days} ngày`;
  }

  function formatAgo(ms) {
    if (ms < MINUTE_MS) return 'vừa xong';
    if (ms < HOUR_MS) return `${Math.round(ms / MINUTE_MS)} phút trước`;
    if (ms < DAY_MS) return `${Math.round(ms / HOUR_MS)} giờ trước`;
    return `${Math.round(ms / DAY_MS)} ngày trước`;
  }

  const api = {
    formatMoney,
    formatRemaining,
    formatAgo,
    formatDateTime: (ms) => dateTime.format(ms),
    formatDate: (ms) => dateOnly.format(ms),
    formatTime: (ms) => timeOnly.format(ms),
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AppFormat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
