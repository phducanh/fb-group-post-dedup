'use strict';

// Bản chạy từ mã nguồn (npm start / debug VS Code) dùng thư mục dữ liệu riêng để chạy song song
// được với bản .app đã đóng gói: không tranh khoá single-instance, không ghi đè data.json của nhau.
// Bản dev không tự quét nền và (khi chép dữ liệu lần đầu) tắt đồng bộ GitHub, để không quét
// Facebook gấp đôi và không đẩy dữ liệu thử nghiệm sang các máy khác.
const fs = require('node:fs');
const path = require('node:path');

const DEV_DATA_DIR = 'Dau Gia Tracker (Dev)';
const DEV_SKIP = { ok: true, skipped: true, reason: 'dev' };

/** Bản sao dữ liệu đã tắt tự quét nền và đồng bộ GitHub (không sửa đầu vào). */
function devSafeData(data) {
  const sync = { ...(data.sync || {}), auctionBackgroundSweep: 'off' };
  if (sync.auctionGhSync && typeof sync.auctionGhSync === 'object') {
    sync.auctionGhSync = { ...sync.auctionGhSync, enabled: false };
  }
  return { local: { ...(data.local || {}) }, sync };
}

/**
 * Lần đầu chạy bản dev: chép data.json của bản release sang (đã tắt việc chạy nền) để có sẵn bài mà thử.
 * Trả về 'seeded' | 'exists' (đã có dữ liệu dev, không đụng tới) | 'no-source' | 'unreadable'.
 */
function seedDevData({ from, to }) {
  if (fs.existsSync(to)) return 'exists';
  let data;
  try {
    data = JSON.parse(fs.readFileSync(from, 'utf8'));
  } catch (error) {
    return error.code === 'ENOENT' ? 'no-source' : 'unreadable';
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, JSON.stringify(devSafeData(data)));
  return 'seeded';
}

/** Chặn mọi lượt tự quét nền trong vm context của background.js; quét tay vẫn chạy bình thường. */
function blockAutoSweep(context) {
  const sweep = context.AuctionSweep;
  context.AuctionSweep = {
    ...sweep,
    start: (options = {}) => (options.auto ? Promise.resolve({ ...DEV_SKIP }) : sweep.start(options)),
  };
  return context;
}

module.exports = { DEV_DATA_DIR, devSafeData, seedDevData, blockAutoSweep };
