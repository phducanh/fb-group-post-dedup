'use strict';

// Nạp module dùng chung với extension: bản đã chép vào desktop/ext (app), hoặc bản gốc ở thư mục
// cha khi chạy test mà chưa chép.
const path = require('node:path');

function requireExt(name) {
  try {
    return require(path.join(__dirname, '..', 'ext', name));
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    return require(path.join(__dirname, '..', '..', name));
  }
}

module.exports = { requireExt };
