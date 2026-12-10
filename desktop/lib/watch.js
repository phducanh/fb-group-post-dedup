'use strict';

// Danh sách kèo đang theo dõi (thuần, không đụng mạng): mỗi mục giữ bản chụp món, lịch sử giá và kết quả AI.
const MAX_HISTORY = 100;
const REMIND_BEFORE_MS = 15 * 60 * 1000;

const reading = (item, at) => ({ at, price: item.price, bids: item.bids || 0 });
const isOver = (item, now) => Boolean(item.ended || (item.endTime && item.endTime <= now));

function addWatch(watch, item, now) {
  return { ...watch, [item.id]: { item, addedAt: now, history: [reading(item, now)] } };
}

function removeWatch(watch, id) {
  return Object.fromEntries(Object.entries(watch).filter(([key]) => key !== id));
}

/** Cập nhật bản chụp; lịch sử chỉ thêm khi giá hoặc số lượt bid đổi. */
function applyItem(entry, item, now) {
  const last = entry.history[entry.history.length - 1];
  const next = reading(item, now);
  const changed = !last || last.price !== next.price || last.bids !== next.bids;
  return { ...entry, item, history: changed ? [...entry.history, next].slice(-MAX_HISTORY) : entry.history };
}

/** Món sắp kết thúc mà chưa nhắc cho đúng giờ kết thúc đó. */
function dueReminders(watch, now) {
  return Object.values(watch).filter(
    ({ item, remindedFor }) => !isOver(item, now) && Boolean(item.endTime) && item.endTime - now <= REMIND_BEFORE_MS && remindedFor !== item.endTime
  );
}

module.exports = { addWatch, removeWatch, applyItem, dueReminders, isOver, REMIND_BEFORE_MS };
