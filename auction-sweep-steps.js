'use strict';

// Dựng danh sách bước của một lượt quét từ danh sách bài đã lưu (auction-sweep.js chạy các bước này).
(function (root) {
  const AUCTIONS_KEY = 'auctions';
  const SETTINGS_KEYS = ['auctionMaxAgeDays', 'auctionSkipLocked'];
  const FINISHED_KEY = 'auctionFinished';
  const SAMPLES_KEY = 'auctionSamples';
  const WATCH_KEY = 'auctionWatch';
  // Quét riêng bài đang theo dõi: bài đã đọc trong chừng này thì không mở lại.
  const WATCHED_FRESH_MS = 90 * 1000;
  // Bài đã xong (hết hạn và đã đọc, mua đứt, bị xoá, đánh dấu xong): { khoá: lúc xong }.
  // Giữ lâu hơn danh sách bài để quét nhóm gặp lại bài cũ cũng không đọc lại.
  const FINISHED_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
  const MAX_FINISHED = 5000;
  // Bài chưa có id: tối đa chừng này lượt tìm link trong một lượt quét.
  const MAX_SEARCHES_PER_SWEEP = 10;
  const MAX_POSTS_PER_SWEEP = 40;
  // Bài đã kết thúc mở lại để lấy giá chốt: ít hơn trong lượt quét thường, nhiều hơn khi người dùng bấm quét riêng.
  const MAX_FINALS_PER_SWEEP = 20;
  const ENDED_GRACE_MS = 30 * 60 * 1000;
  // Bài còn hạn đọc kỹ gần đây hơn chừng này thì chưa mở lại.
  const FRESH_MS = 10 * 60 * 1000;
  // Bài đã mở link mà vẫn không đọc được hạn, hoặc đã tìm link mà không ra: mở lại chẳng thêm được gì,
  // chỉ thử lại sau chừng này (có thể Facebook đổi giao diện hoặc bài được sửa).
  const INCOMPLETE_RETRY_MS = 6 * 60 * 60 * 1000;

  function groupStep(group) {
    return {
      mode: 'group',
      group,
      url: `https://www.facebook.com/groups/${encodeURIComponent(group)}/?sorting_setting=CHRONOLOGICAL`,
    };
  }

  // Bài đang diễn ra (hoặc chưa đọc được hạn): đọc lại nếu lần đọc kỹ gần nhất đã cũ.
  // Bài đã kết thúc: chỉ đọc nếu chưa từng mở qua link lần nào.
  function needsDeepScan(record, now, freshMs = FRESH_MS) {
    const deep = record.deepScannedAt || 0;
    if (record.deadlineAt && record.deadlineAt < now - ENDED_GRACE_MS) return !deep;
    if (!record.deadlineAt && deep) return deep < now - INCOMPLETE_RETRY_MS;
    return deep < now - freshMs;
  }

  function priority(record, now) {
    if (!record.deadlineAt) return [1, -record.updatedAt];
    if (record.deadlineAt < now - ENDED_GRACE_MS) return [2, -record.deadlineAt];
    return [0, record.deadlineAt];
  }

  // Bài không cần mở: chưa có id (chỉ có link tìm kiếm), đã có người mua đứt, đã bị xoá, hoặc bị bỏ qua
  // theo cài đặt (khoá bình luận, đăng quá số ngày tối đa).
  function isWorthOpening(record, groups, settings, now, records, freshMs) {
    if (!record.postId || !groups.includes(record.groupKey)) return false;
    if (root.AuctionCore.isFinished(record, now)) return false;
    return !root.AuctionCore.isExcluded(record, settings, now, records) && needsDeepScan(record, now, freshMs);
  }

  // Ghi thêm các bài vừa xong vào danh sách đã xong, bỏ mục quá cũ. Bài được bỏ đánh dấu
  // xong bằng tay đã được trang danh sách gỡ khỏi đây.
  async function rememberFinished(records, now) {
    const stored = (await chrome.storage.local.get(FINISHED_KEY))[FINISHED_KEY] || {};
    const finished = { ...stored };
    records.forEach((record) => {
      if (!finished[record.key] && root.AuctionCore.isFinished(record, now)) finished[record.key] = now;
    });
    const kept = Object.entries(finished)
      .filter(([, at]) => at >= now - FINISHED_KEEP_MS)
      .sort(([, a], [, b]) => b - a)
      .slice(0, MAX_FINISHED);
    const next = Object.fromEntries(kept);
    if (JSON.stringify(next) !== JSON.stringify(stored)) await chrome.storage.local.set({ [FINISHED_KEY]: next });
    return next;
  }

  // Đọc danh sách, gộp các bản ghi trùng của cùng một bài, và đọc lại mẫu nội dung đã lưu
  // của bài còn thiếu thông tin bằng bộ đọc hiện tại (ghi lại nếu có thay đổi). Bản trả về
  // đã phủ thông tin nhập tay (không ghi phần phủ xuống).
  async function readRecords() {
    const stored = await chrome.storage.local.get([AUCTIONS_KEY, SAMPLES_KEY]);
    const records = stored[AUCTIONS_KEY] || {};
    const samples = stored[SAMPLES_KEY] || {};
    const { dedupeRecords, reparseFromSample, applyManual } = root.AuctionCore;
    const updated = Object.fromEntries(
      Object.entries(records).map(([key, record]) => [key, reparseFromSample(record, samples[key])])
    );
    const deduped = dedupeRecords(updated);
    if (JSON.stringify(deduped) !== JSON.stringify(records)) {
      await chrome.storage.local.set({ [AUCTIONS_KEY]: deduped });
    }
    const view = Object.values(deduped).map(applyManual);
    await rememberFinished(view, Date.now());
    return Object.fromEntries(view.map((record) => [record.key, record]));
  }

  async function readFinished() {
    return (await chrome.storage.local.get(FINISHED_KEY))[FINISHED_KEY] || {};
  }

  // Bài chưa có id (chỉ có link tìm kiếm trong nhóm): mở trang tìm kiếm để lấy link thật.
  async function searchSteps(groups, now) {
    const settings = root.AuctionCore.readSettings(await chrome.storage.sync.get(SETTINGS_KEYS));
    const records = Object.values(await readRecords());
    return records
      .filter(
        (record) =>
          !record.postId &&
          (record.searchedAt || 0) < now - INCOMPLETE_RETRY_MS &&
          groups.includes(record.groupKey) &&
          !root.AuctionCore.isFinished(record, now) &&
          !root.AuctionCore.isExcluded(record, settings, now, records)
      )
      .slice(0, MAX_SEARCHES_PER_SWEEP)
      .map((record) => ({ mode: 'search', kind: 'search', key: record.key, group: record.groupKey, url: record.url }));
  }

  // kind: 'known' = bài đã có trong danh sách, mở link để cập nhật trạng thái mới nhất;
  // 'new' = bài vừa tìm thấy khi quét nhóm. skipKeys: bài đã mở trong lượt quét này.
  async function postSteps(groups, now, kind, skipKeys = [], { onlyKeys = null, freshMs, unreadOnly = false } = {}) {
    const settings = root.AuctionCore.readSettings(await chrome.storage.sync.get(SETTINGS_KEYS));
    const records = Object.values(await readRecords());
    const finished = await readFinished();
    return records
      .filter(
        (record) =>
          !skipKeys.includes(record.key) &&
          !finished[record.key] &&
          (!onlyKeys || onlyKeys.includes(record.key)) &&
          !(unreadOnly && record.deepScannedAt) &&
          isWorthOpening(record, groups, settings, now, records, freshMs)
      )
      .sort((a, b) => {
        const [rankA, keyA] = priority(a, now);
        const [rankB, keyB] = priority(b, now);
        return rankA - rankB || keyA - keyB;
      })
      .slice(0, MAX_POSTS_PER_SWEEP)
      .map((record) => ({
        mode: 'post',
        kind,
        key: record.key,
        group: record.groupKey,
        postId: record.postId,
        url: record.url,
      }));
  }

  // Bài đã kết thúc mà giá đọc trước hạn: mở lại để lấy giá chốt, bài kết thúc lâu nhất trước (sắp bị dọn
  // khỏi danh sách). Không áp cài đặt bỏ qua của lượt quét: người bán hay khoá bình luận khi phiên đã xong.
  // retryFailed: người dùng bấm quét riêng thì thử lại cả bài vừa mở mà không đọc được.
  async function finalSteps(groups, now, { skipKeys = [], limit = MAX_FINALS_PER_SWEEP, retryFailed = false } = {}) {
    const records = Object.values(await readRecords());
    return records
      .filter(
        (record) =>
          !skipKeys.includes(record.key) &&
          groups.includes(record.groupKey) &&
          (retryFailed || (record.finalTriedAt || 0) < now - INCOMPLETE_RETRY_MS) &&
          root.AuctionCore.needsFinalScan(record, now)
      )
      .sort((a, b) => a.deadlineAt - b.deadlineAt)
      .slice(0, limit)
      .map((record) => ({
        mode: 'post',
        kind: 'final',
        key: record.key,
        group: record.groupKey,
        postId: record.postId,
        url: record.url,
      }));
  }

  // Bước quét nhóm mang theo id các bài đã có (kể cả bài đã xong mà đã bị xoá khỏi danh
  // sách) để auction.js bỏ qua và biết lúc thôi cuộn.
  async function groupSteps(groups) {
    const records = Object.values(await readRecords());
    const finishedKeys = Object.keys(await readFinished());
    return groups.map((group) => ({
      ...groupStep(group),
      knownIds: [
        ...new Set([
          ...records
            .filter((record) => record.groupKey === group && /^\d+$/.test(record.postId || ''))
            .map((record) => record.postId),
          ...finishedKeys
            .filter((key) => key.startsWith(`${group}:`))
            .map((key) => key.slice(group.length + 1))
            .filter((postId) => /^\d+$/.test(postId)),
        ]),
      ],
    }));
  }

  async function readWatchedKeys() {
    const watch = (await chrome.storage.local.get(WATCH_KEY))[WATCH_KEY] || {};
    return Object.keys(watch);
  }

  // Loại bước người dùng chọn chạy được; kinds = null là chạy đủ mọi loại.
  const wants = (kinds, kind) => !kinds || kinds.includes(kind);

  // Các bước của một lượt quét. watchedOnly: chỉ mở lại bài đang theo dõi (nhanh, dùng khi
  // sắp hết hạn); ngược lại cập nhật bài đã có, lấy giá chốt bài vừa xong, tìm link, rồi quét nhóm.
  async function buildSteps(groups, watchedOnly, kinds) {
    const now = Date.now();
    if (watchedOnly) {
      return postSteps(groups, now, 'known', [], { onlyKeys: await readWatchedKeys(), freshMs: WATCHED_FRESH_MS });
    }
    // Cập nhật bài đã có qua link trước, rồi mới quét nhóm để tìm bài mới.
    const known = wants(kinds, 'known') ? await postSteps(groups, now, 'known') : [];
    const finals = wants(kinds, 'final') ? await finalSteps(groups, now, { skipKeys: known.map((step) => step.key) }) : [];
    const searches = wants(kinds, 'search') ? await searchSteps(groups, now) : [];
    const feeds = wants(kinds, 'group') ? await groupSteps(groups) : [];
    return [...known, ...finals, ...searches, ...feeds];
  }

  // Bài mới cần đọc kỹ. Không chọn cập nhật bài đã có thì chỉ đọc bài chưa mở lần nào.
  function newSteps(groups, now, skipKeys, kinds) {
    return postSteps(groups, now, 'new', skipKeys, { unreadOnly: !wants(kinds, 'known') });
  }

  root.AuctionSweepSteps = { buildSteps, newSteps, finalSteps, readRecords, needsDeepScan, wants };
})(globalThis);
