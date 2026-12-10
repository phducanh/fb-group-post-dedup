'use strict';

// Xoá từng nhóm dữ liệu theo lựa chọn của người dùng (trang Cài đặt > Dữ liệu). Hàm thuần: nhận dữ liệu
// local hiện có, trả về các giá trị cần ghi. Khoá được ghi thành rỗng ({} hoặc []) chứ không gỡ hẳn:
// đồng bộ GitHub coi khoá bị gỡ là "máy này chưa có" và kéo dữ liệu cũ về lại, còn khoá rỗng thì
// được hiểu là đã xoá và áp sang máy kia.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('../../auction-records.js') : root.AuctionCore;
  const { applyManual, isFinished } = core;

  const LIST_KEYS = new Set(['auctionHiddenAuthors', 'auctionNotifications']);
  const emptyOf = (key) => (LIST_KEYS.has(key) ? [] : {});
  const sizeOf = (value) => (Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : 0);
  const sizeOfKey = (key) => (local) => sizeOf(local[key]);

  function finishedKeys(local, now) {
    return Object.entries(local.auctions || {})
      .filter(([, record]) => record && isFinished(applyManual(record), now))
      .map(([key]) => key);
  }

  // Chỉ bỏ bài đã xong khỏi danh sách; giữ auctionFinished để lượt quét sau không mở lại các bài này.
  function withoutFinished(local, now) {
    const gone = new Set(finishedKeys(local, now));
    const keep = (map) => Object.fromEntries(Object.entries(map || {}).filter(([key]) => !gone.has(key)));
    return { auctions: keep(local.auctions), auctionSamples: keep(local.auctionSamples) };
  }

  const clearKeys = (keys) => () => Object.fromEntries(keys.map((key) => [key, emptyOf(key)]));

  // Thứ tự có nghĩa: mục sau ghi đè mục trước khi cùng khoá ("Toàn bộ danh sách bài" thắng "Bài đã kết thúc").
  const CATEGORIES = [
    {
      id: 'finished',
      label: 'Bài đã kết thúc',
      hint: 'Bài đã hết hạn, đã mua đứt, bị xoá hoặc đánh dấu xong. Lịch sử giá vẫn giữ.',
      count: (local, now) => finishedKeys(local, now).length,
      writes: withoutFinished,
    },
    {
      id: 'posts',
      label: 'Toàn bộ danh sách bài',
      hint: 'Mọi bài đã quét, mẫu nội dung và danh sách bài đã xong. Lần quét sau sẽ quét lại từ đầu.',
      count: sizeOfKey('auctions'),
      writes: clearKeys(['auctions', 'auctionSamples', 'auctionSkipped', 'auctionFinished', 'auctionSweepStatus', 'auctionSweepResume']),
    },
    {
      id: 'history',
      label: 'Lịch sử giá',
      hint: 'Giá chốt các phiên cũ (dùng để gợi ý giá) và biểu đồ giá từng bài.',
      count: sizeOfKey('auctionHistory'),
      writes: clearKeys(['auctionHistory', 'auctionLiveGroups', 'auctionPriceLog']),
    },
    {
      id: 'watch',
      label: 'Bài theo dõi và giá đã đặt',
      hint: 'Bỏ theo dõi mọi bài và xoá giá bạn đã đặt.',
      count: sizeOfKey('auctionWatch'),
      writes: clearKeys(['auctionWatch', 'auctionMyBids']),
    },
    {
      id: 'notifications',
      label: 'Thông báo',
      hint: 'Danh sách thông báo đã nhận trong app.',
      count: sizeOfKey('auctionNotifications'),
      writes: clearKeys(['auctionNotifications']),
    },
    {
      id: 'hidden',
      label: 'Người bán đã ẩn',
      hint: 'Hiện lại bài của mọi người bán đã ẩn.',
      count: sizeOfKey('auctionHiddenAuthors'),
      writes: clearKeys(['auctionHiddenAuthors']),
    },
    {
      id: 'ai',
      label: 'Kết quả AI đã lưu',
      hint: 'AI sẽ được hỏi lại cho các bài còn đấu được (tốn thêm lượt gọi).',
      count: sizeOfKey('auctionAiCache'),
      writes: clearKeys(['auctionAiCache']),
    },
    {
      id: 'sales',
      label: 'Kèo giá hời',
      hint: 'Bài đăng bán đã thấy và đánh giá của AI. Lần quét sau đọc lại và hỏi lại AI.',
      count: sizeOfKey('saleListings'),
      writes: clearKeys(['saleListings', 'saleAnalyses']),
    },
    {
      id: 'yahoo',
      label: 'Dữ liệu Yahoo Auction',
      hint: 'Món đã quét và giá thị trường đã tra.',
      count: sizeOfKey('yahooAuctions'),
      writes: clearKeys(['yahooAuctions', 'yahooMarket']),
      requires: 'yahoo',
    },
  ];

  // Khoá local cần đọc để đếm và tính phần ghi.
  const KEYS = ['auctions', 'auctionSamples', 'auctionSkipped', 'auctionFinished', 'auctionSweepStatus', 'auctionSweepResume', 'auctionHistory', 'auctionLiveGroups', 'auctionPriceLog', 'auctionWatch', 'auctionMyBids', 'auctionNotifications', 'auctionHiddenAuthors', 'auctionAiCache', 'saleListings', 'saleAnalyses', 'yahooAuctions', 'yahooMarket'];

  /** Các nhóm hiện trên giao diện kèm số mục. features: { yahoo: boolean }. */
  function listCategories(local, now, features = {}) {
    return CATEGORIES.filter((category) => !category.requires || features[category.requires]).map(({ id, label, hint, count }) => ({
      id,
      label,
      hint,
      count: count(local || {}, now),
    }));
  }

  /** Giá trị cần ghi vào storage.local cho các nhóm đã chọn; id lạ bị bỏ qua. */
  function planCleanup(local, ids, now) {
    const chosen = new Set(ids || []);
    return CATEGORIES.filter((category) => chosen.has(category.id)).reduce((writes, category) => ({ ...writes, ...category.writes(local || {}, now) }), {});
  }

  const api = { listCategories, planCleanup, KEYS };

  if (isNode) module.exports = api;
  else root.AppDataCleanup = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
