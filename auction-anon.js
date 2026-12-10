'use strict';

// Đọc bài ẩn danh (không dùng tài khoản Facebook): bước nào được thử ẩn danh, đọc vậy đã đủ chưa,
// và nhóm nào không vào ẩn danh được. Chỉ app desktop mở được cửa sổ ẩn danh. Quét nhóm tìm bài mới,
// tìm link, chặn và bình luận luôn dùng tài khoản.
(function (root) {
  const MEMORY_KEY = 'auctionAnonGroups';
  const RECORDS_KEY = 'auctions';
  // Nhóm đòi đăng nhập chừng này lần liên tiếp (nhóm riêng tư...): dùng tài khoản một thời gian rồi thử lại.
  const BLOCK_AFTER = 2;
  const BLOCK_MS = 24 * 60 * 60 * 1000;
  // Hỏng chừng này lần liên tiếp trong một lượt quét (Facebook đang chặn người chưa đăng nhập): thôi thử.
  const STOP_AFTER = 4;

  function canTry(step, memory, streak, now) {
    const blockedUntil = (memory[step.group] || {}).blockedUntil || 0;
    return step.mode === 'post' && streak < STOP_AFTER && blockedUntil <= now;
  }

  // outcome: 'ok' = đọc đủ; 'blocked' = bị đòi đăng nhập / không thấy bài; 'incomplete' = đọc thiếu
  // (do riêng bài đó, không tính cho cả nhóm).
  function noteOutcome(memory, group, outcome, now) {
    if (outcome === 'incomplete') return memory;
    const { [group]: entry = {}, ...others } = memory;
    if (outcome === 'ok') return others;
    const fails = (entry.fails || 0) + 1;
    return { ...others, [group]: { fails, blockedUntil: fails >= BLOCK_AFTER ? now + BLOCK_MS : 0 } };
  }

  // Lý do không tin được lần đọc ẩn danh; rỗng nếu đủ. expect = những gì lần đọc trước đã thấy.
  // bids = mọi lượt trả giá đọc được; topAmount = giá cao nhất không theo suất; bidderAmount = giá của
  // người trả cao nhất đọc được link trang cá nhân (cần cho việc chặn người đó).
  function readProblem({ isAuction, truncated, commentCount, hasMoreButton, authorName, bids, topAmount, bidderAmount, expect = {} }) {
    if (!isAuction) return 'không nhận ra bài đấu giá';
    if (truncated) return 'nội dung bài bị cắt';
    if (commentCount === 0) return 'không thấy bình luận';
    if (hasMoreButton) return 'chưa mở hết bình luận';
    if (!authorName) return 'không đọc được người đăng';
    if (bids.length < (expect.bidCount || 0) || Math.max(0, ...bids) < (expect.highestBid || 0)) {
      return 'ít lượt trả giá hơn lần đọc trước';
    }
    if (topAmount > 0 && bidderAmount !== topAmount) return 'không đọc được người trả cao nhất';
    return '';
  }

  async function readMemory() {
    return (await chrome.storage.local.get(MEMORY_KEY))[MEMORY_KEY] || {};
  }

  async function remember(group, outcome) {
    const memory = await readMemory();
    const next = noteOutcome(memory, group, outcome, Date.now());
    if (next !== memory) await chrome.storage.local.set({ [MEMORY_KEY]: next });
  }

  // Bước sắp mở: đánh dấu có đọc ẩn danh không, kèm số lượt giá đã biết để đối chiếu.
  async function prepare(step, streak) {
    if (!canTry(step, await readMemory(), streak, Date.now())) return { ...step, anonymous: false };
    const record = ((await chrome.storage.local.get(RECORDS_KEY))[RECORDS_KEY] || {})[step.key] || {};
    return { ...step, anonymous: true, expect: { bidCount: record.bidCount || 0, highestBid: record.highestBid || 0 } };
  }

  const api = { canTry, noteOutcome, readProblem, prepare, remember };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AuctionAnon = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
