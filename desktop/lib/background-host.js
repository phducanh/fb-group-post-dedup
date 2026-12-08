'use strict';

// Chạy nguyên background.js của extension (cùng core, sweep, monitor...) trong một vm context
// riêng, với đối tượng `chrome` do chrome-shim.js cấp. Không sửa dòng nào của extension.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// shrinkImage: tuỳ chọn, thu nhỏ ảnh trước khi extension gửi đi (vm không có canvas để tự làm).
function startBackground({ extRoot, chrome, shrinkImage, readFile = (file) => fs.readFileSync(file, 'utf8') }) {
  const context = vm.createContext({ chrome, console, URL, setTimeout, clearTimeout, fetch, AbortSignal, TextEncoder, TextDecoder, atob, btoa, shrinkImage });
  const run = (file) => vm.runInContext(readFile(path.join(extRoot, file)), context, { filename: file });
  context.importScripts = (...files) => files.forEach(run);
  run('background.js');
  return context;
}

module.exports = { startBackground };
