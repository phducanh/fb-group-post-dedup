'use strict';

// Đọc bài ẩn danh (không dùng tài khoản Facebook): bước nào được thử ẩn danh, đọc vậy đã đủ chưa,
// và nhóm nào công khai (đọc ẩn danh được) hay phải đăng nhập. Chỉ app desktop mở được cửa sổ ẩn danh.
// Quét nhóm tìm bài mới, tìm link, chặn và bình luận luôn dùng tài khoản.
(function (root) {
  const MEMORY_KEY = 'auctionAnonGroups';
  const RECORDS_KEY = 'auctions';
  const GROUPS_KEY = 'auctionGroups';
  // Công khai hay riêng tư của nhóm được đọc lại sau chừng này; chưa đọc được thì thử lại sớm hơn.
  const RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
  const RETRY_MS = 60 * 60 * 1000;
  // Nhóm đòi đăng nhập chừng này lần liên tiếp (nhóm riêng tư...): dùng tài khoản một thời gian rồi thử lại.
  const BLOCK_AFTER = 2;
  const BLOCK_MS = 24 * 60 * 60 * 1000;
  // Hỏng chừng này lần liên tiếp trong một lượt quét (Facebook đang chặn người chưa đăng nhập): thôi thử.
  const STOP_AFTER = 4;

  function canTry(step, memory, streak, now) {
    const { privacy, blockedUntil = 0 } = memory[step.group] || {};
    return step.mode === 'post' && streak < STOP_AFTER && privacy !== 'private' && blockedUntil <= now;
  }

  // outcome: 'ok' = đọc đủ; 'blocked' = bị đòi đăng nhập / không thấy bài; 'incomplete' = đọc thiếu
  // (do riêng bài đó, không tính cho cả nhóm).
  function noteOutcome(memory, group, outcome, now) {
    if (outcome === 'incomplete') return memory;
    const { [group]: entry = {}, ...others } = memory;
    const { fails = 0, blockedUntil: _blockedUntil, ...access } = entry;
    if (outcome === 'ok') return Object.keys(access).length > 0 ? { ...others, [group]: access } : others;
    const blockedUntil = fails + 1 >= BLOCK_AFTER ? now + BLOCK_MS : 0;
    // Vừa bị chặn: có thể nhóm đã chuyển sang riêng tư, nên đọc lại ở lần kiểm tra tới.
    const recheck = blockedUntil && access.checkedAt ? { checkedAt: 0 } : {};
    return { ...others, [group]: { ...access, ...recheck, fails: fails + 1, blockedUntil } };
  }

  // privacy: 'public' | 'private' | '' (chưa đọc được: giữ kết quả cũ, chỉ ghi lúc đã thử).
  function notePrivacy(memory, group, privacy, now) {
    const entry = memory[group] || {};
    return { ...memory, [group]: { ...entry, privacy: privacy || entry.privacy || '', checkedAt: now } };
  }

  function dueGroups(groups, memory, now) {
    return groups.filter((group) => {
      const { privacy, checkedAt = 0 } = memory[group] || {};
      return !checkedAt || now - checkedAt >= (privacy ? RECHECK_MS : RETRY_MS);
    });
  }

  // Để hiện trên danh sách nhóm: 'anonymous' | 'blocked' (công khai nhưng đang tạm dùng tài khoản) |
  // 'private' | 'unknown'.
  function accessOf(entry, now) {
    const { privacy, blockedUntil = 0 } = entry || {};
    if (privacy === 'private') return 'private';
    if (blockedUntil > now) return 'blocked';
    return privacy === 'public' ? 'anonymous' : 'unknown';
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

  // Lượt quét và việc kiểm tra nhóm cùng ghi một khoá: nối đuôi nhau để không đè mất của nhau.
  let writes = Promise.resolve();

  function updateMemory(change) {
    const write = writes.then(async () => {
      const memory = await readMemory();
      const next = change(memory);
      if (next !== memory) await chrome.storage.local.set({ [MEMORY_KEY]: next });
    });
    writes = write.catch(() => {});
    return write;
  }

  const remember = (group, outcome) => updateMemory((memory) => noteOutcome(memory, group, outcome, Date.now()));

  // Đọc công khai / riêng tư của các nhóm chưa biết hoặc đã cũ. chrome.groupAccess chỉ app desktop có.
  async function checkDueGroups() {
    if (!chrome.groupAccess) return;
    const stored = (await chrome.storage.sync.get(GROUPS_KEY))[GROUPS_KEY];
    const groups = Array.isArray(stored) && stored.length > 0 ? stored.map(String) : root.AuctionCore.DEFAULT_GROUPS;
    for (const group of dueGroups(groups, await readMemory(), Date.now())) {
      const privacy = await chrome.groupAccess.read(group);
      await updateMemory((memory) => notePrivacy(memory, group, privacy, Date.now()));
    }
  }

  let checking = Promise.resolve();

  function checkAccess() {
    checking = checking.then(checkDueGroups).catch((error) => console.warn('Không kiểm tra được quyền xem nhóm', error));
    return checking;
  }

  // Kiểm tra lúc khởi động và mỗi khi danh sách nhóm đổi (có nhóm mới).
  function watch() {
    if (!chrome.groupAccess) return;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes[GROUPS_KEY]) checkAccess();
    });
    checkAccess();
  }

  // Bước sắp mở: đánh dấu có đọc ẩn danh không, kèm số lượt giá đã biết để đối chiếu.
  async function prepare(step, streak) {
    if (!canTry(step, await readMemory(), streak, Date.now())) return { ...step, anonymous: false };
    const record = ((await chrome.storage.local.get(RECORDS_KEY))[RECORDS_KEY] || {})[step.key] || {};
    return { ...step, anonymous: true, expect: { bidCount: record.bidCount || 0, highestBid: record.highestBid || 0 } };
  }

  const api = { canTry, noteOutcome, notePrivacy, dueGroups, accessOf, readProblem, prepare, remember, checkAccess, watch };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AuctionAnon = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
