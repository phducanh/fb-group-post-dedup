'use strict';

// Thông tin hiển thị trên menu bar và Dock: phiên sắp kết thúc gần nhất (ưu tiên bài đang theo dõi
// hoặc đang đấu), số bài sắp hết giờ làm badge, và các dòng gợi ý khi rê chuột.
const { requireExt } = require('./ext.js');

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const SHOW_WITHIN_MS = 3 * HOUR_MS;
const TOOLTIP_LINES = 3;

function compactRemaining(ms) {
  if (ms < HOUR_MS) return `${Math.max(1, Math.ceil(ms / MINUTE_MS))} phút`;
  const hours = Math.floor(ms / HOUR_MS);
  const minutes = Math.floor((ms % HOUR_MS) / MINUTE_MS);
  return `${hours}h${String(minutes).padStart(2, '0')}`;
}

function deriveRecords(auctions) {
  const { dedupeRecords, applyManual } = requireExt('auction-records.js');
  return Object.values(dedupeRecords(auctions || {})).map(applyManual);
}

/**
 * Trả về { title, tooltip, badge }. Chỉ hiện khi có phiên kết thúc trong vòng 3 giờ; ưu tiên bài
 * đang theo dõi / đang đấu, không có bài nào như vậy thì lấy phiên gần nhất trong tất cả.
 */
function trayInfo({ records, watch = {}, myBids = {}, now }) {
  const { isEnded, isFinished } = requireExt('auction-records.js');
  const live = records
    .filter((record) => record.deadlineAt && record.deadlineAt > now && !isEnded(record, now) && !isFinished(record, now))
    .sort((a, b) => a.deadlineAt - b.deadlineAt);
  const mine = live.filter((record) => watch[record.key] || myBids[record.key]);
  const pool = mine.length > 0 ? mine : live;
  const soon = pool.filter((record) => record.deadlineAt - now <= SHOW_WITHIN_MS);
  if (soon.length === 0) return { title: '', tooltip: 'BidWatch', badge: '' };

  const lines = soon.slice(0, TOOLTIP_LINES).map((record) => `${record.product || record.title || 'Bài đấu giá'} · ${compactRemaining(record.deadlineAt - now)}`);
  return {
    title: compactRemaining(soon[0].deadlineAt - now),
    tooltip: lines.join('\n'),
    badge: mine.length > 0 ? String(soon.length) : '',
  };
}

module.exports = { trayInfo, deriveRecords, compactRemaining };
