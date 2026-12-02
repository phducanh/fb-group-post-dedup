'use strict';

// Chép các file extension dùng chung vào desktop/ext để đóng gói app (không sửa bản gốc).
const fs = require('node:fs');
const path = require('node:path');
const files = require('../ext-files.js');

const source = path.join(__dirname, '..', '..');
const target = path.join(__dirname, '..', 'ext');

fs.rmSync(target, { recursive: true, force: true });
files.forEach((file) => {
  const from = path.join(source, file);
  if (!fs.existsSync(from)) throw new Error(`Thiếu file extension: ${file}`);
  fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
  fs.copyFileSync(from, path.join(target, file));
});
console.log(`Đã chép ${files.length} file vào ${path.relative(process.cwd(), target)}`);
