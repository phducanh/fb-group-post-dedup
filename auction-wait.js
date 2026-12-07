'use strict';

// Chờ theo trang khi quét: đi tiếp ngay khi nội dung đã tải xong thay vì chờ một khoảng cố định.
// Nạp trước auction.js (content script / preload), hoặc require khi kiểm thử.
(function (root) {
  const POLL_MS = 100;

  /**
   * Chờ tới khi isReady() đúng, trang không còn tải (isBusy) và signature() đứng yên đủ quietMs; không bao giờ
   * quá maxMs. isDone() đúng thì thôi chờ ngay (đã có việc để làm). Trả về false nếu hết giờ.
   */
  async function settle({ maxMs, quietMs, signature, isBusy = () => false, isReady = () => true, isDone = () => false, now = Date.now, sleep }) {
    const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const startedAt = now();
    let last = signature();
    let changedAt = startedAt;
    while (now() - startedAt < maxMs) {
      await wait(Math.min(POLL_MS, maxMs - (now() - startedAt)));
      if (isDone()) return true;
      const current = signature();
      if (current !== last || isBusy()) {
        last = current;
        changedAt = now();
      } else if (now() - changedAt >= quietMs && isReady()) {
        return true;
      }
    }
    return false;
  }

  const api = { settle };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AuctionWait = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
