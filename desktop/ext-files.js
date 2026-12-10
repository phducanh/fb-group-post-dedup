'use strict';

// Các file của extension mà app dùng lại (chép vào desktop/ext khi đóng gói).
// background.js chạy trong tiến trình chính; core.js + auction-*.js + auction.js chạy trong
// cửa sổ quét Facebook; auction-records/filter/backup/alerts/history còn được giao diện (ui/) dùng.
module.exports = [
  'background.js',
  'core.js',
  'auction-core.js',
  'auction-records.js',
  'auction-wait.js',
  'auction-alerts.js',
  'auction-ai-match.js',
  'auction-history.js',
  'auction-ai-rules.js',
  'auction-ai-group.js',
  'auction-sale.js',
  'auction-sale-ai.js',
  'auction-anon.js',
  'auction-sweep-window.js',
  'auction-sweep-steps.js',
  'auction-guard.js',
  'auction-sweep.js',
  'auction-monitor.js',
  'auction-sync-merge.js',
  'auction-gh-sync.js',
  'auction.js',
  'profile-block.js',
  'auction-filter.js',
  'auction-backup.js',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
];
