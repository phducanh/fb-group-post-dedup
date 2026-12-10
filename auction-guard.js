'use strict';

// Giữ an toàn cho tài khoản Facebook: nhận ra hộp cảnh báo chặn trên trang (auction.js dùng) để dừng quét
// và khoá một thời gian, và giới hạn số trang mở bằng tài khoản mỗi giờ (auction-sweep.js dùng).
(function (root) {
  const LOCK_KEY = 'auctionAccountLock';
  const LOADS_KEY = 'auctionAccountLoads';
  const PACE_KEY = 'auctionPace';
  const HOUR_MS = 60 * 60 * 1000;
  const LOCK_MS = 12 * HOUR_MS;
  // Số trang mở bằng tài khoản mỗi giờ theo "tốc độ quét". Facebook không công bố ngưỡng: đây là mức dè dặt.
  const LOADS_PER_HOUR = { fast: 90, normal: 60, careful: 40 };
  // Hộp cảnh báo rất ngắn; đoạn dài hơn là nội dung bài hay trang thường.
  const MAX_WARNING_LENGTH = 800;
  const MAX_QUOTE_LENGTH = 120;
  const WARNING_PATTERN = new RegExp(
    [
      'temporarily blocked',
      "can['’]t use this feature right now",
      'going too fast',
      'we limit how often',
      'tạm thời bị chặn',
      'không (?:thể )?dùng được tính năng này',
      'không thể sử dụng tính năng này',
      '(?:dùng|thao tác|đi) (?:tính năng này )?quá nhanh',
      'giới hạn tần suất',
      'tài khoản của bạn (?:đã |đang )?bị hạn chế',
    ].join('|'),
    'i'
  );

  // texts: nội dung các hộp thoại / trang chặn đang hiện. Trả về câu cảnh báo, rỗng nếu không có.
  function findWarning(texts) {
    const found = texts
      .map((text) => String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim())
      .find((text) => text.length <= MAX_WARNING_LENGTH && WARNING_PATTERN.test(text));
    return found || '';
  }

  const recent = (loads, now) => loads.filter((at) => at > now - HOUR_MS);

  // reserved: số lượt để dành cho các bước cuộn nhóm còn chờ, để mở lại bài cũ không ăn hết lượt tìm bài mới.
  function hasRoom(loads, pace, reserved, now) {
    return recent(loads, now).length < (LOADS_PER_HOUR[pace] || LOADS_PER_HOUR.fast) - reserved;
  }

  // Còn lượt thì ghi nhận một lần mở trang bằng tài khoản và trả về true.
  async function takeLoad(reserved) {
    const [stored, settings] = await Promise.all([chrome.storage.local.get(LOADS_KEY), chrome.storage.sync.get(PACE_KEY)]);
    const loads = stored[LOADS_KEY] || [];
    const now = Date.now();
    if (!hasRoom(loads, settings[PACE_KEY], reserved, now)) return false;
    await chrome.storage.local.set({ [LOADS_KEY]: [...recent(loads, now), now] });
    return true;
  }

  // Thời điểm hết khoá, 0 nếu không khoá.
  async function lockedUntil() {
    const lock = (await chrome.storage.local.get(LOCK_KEY))[LOCK_KEY];
    return lock && lock.until > Date.now() ? lock.until : 0;
  }

  async function lock(warning) {
    const now = Date.now();
    const quote = String(warning || '').slice(0, MAX_QUOTE_LENGTH);
    await chrome.storage.local.set({ [LOCK_KEY]: { until: now + LOCK_MS, at: now, warning: quote } });
    await chrome.notifications.create(`auctionAccountLock:${now}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'Đã dừng quét: Facebook cảnh báo tài khoản',
      message: `"${quote}". Quét bị khoá ${LOCK_MS / HOUR_MS} giờ. Mở Facebook để xem cảnh báo.`,
      priority: 2,
    });
  }

  async function unlock() {
    await chrome.storage.local.remove(LOCK_KEY);
    return { ok: true };
  }

  const api = { findWarning, hasRoom, takeLoad, lockedUntil, lock, unlock, LOADS_PER_HOUR };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AuctionGuard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
