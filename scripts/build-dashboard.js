'use strict';

// Sinh dashboard.html (bảng điều khiển của extension) từ desktop/ui/index.html: cùng một giao diện với app macOS
// và Android, chỉ đổi đường dẫn cho đúng gốc extension và nạp thêm extension-app.js (đối tượng desktopApp cho Chrome).
//   node scripts/build-dashboard.js          ghi dashboard.html
//   node scripts/build-dashboard.js --check  báo lỗi nếu dashboard.html chưa cập nhật theo desktop/ui/index.html
//   node scripts/build-dashboard.js --list   in các file mà dashboard.html nạp (để đóng gói)
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'desktop/ui/index.html');
const TARGET = path.join(ROOT, 'dashboard.html');
const NOTICE = '<!-- Tạo tự động từ desktop/ui/index.html bởi scripts/build-dashboard.js: sửa ở desktop/ui rồi chạy lại script, đừng sửa tay. -->';
// Nạp trước mọi script của giao diện: store.js đọc desktopApp ngay khi chạy.
const EXTENSION_SCRIPTS = ['desktop/lib/external-links.js', 'extension-app.js'];
const EXTENSION_STYLES = ['extension-app.css'];

function rewritePath(file) {
  if (file.startsWith('../ext/')) return file.slice('../ext/'.length);
  if (file.startsWith('../yahoo/')) return `desktop/yahoo/${file.slice('../yahoo/'.length)}`;
  // File trong desktop/ui, kể cả thư mục con (themes/); không cho đi ngược lên bằng '..'.
  if (/^(?:[\w-]+\/)*[\w.-]+$/.test(file)) return `desktop/ui/${file}`;
  throw new Error(`Không biết đổi đường dẫn ${file}`);
}

function buildDashboard(html) {
  let firstScript = true;
  let out = html
    .replace(/<link rel="stylesheet" href="([^"]+)" \/>/g, (_match, file) => `<link rel="stylesheet" href="${rewritePath(file)}" />`)
    .replace(/(\s*)<script src="([^"]+)"><\/script>/g, (_match, space, file) => {
      const own = `${space}<script src="${rewritePath(file)}"></script>`;
      if (!firstScript) return own;
      firstScript = false;
      const indent = `\n${space.slice(space.lastIndexOf('\n') + 1)}`;
      return `${space}${[...EXTENSION_SCRIPTS, rewritePath(file)].map((extra) => `<script src="${extra}"></script>`).join(indent)}`;
    });
  const lastStyle = out.lastIndexOf('<link rel="stylesheet"');
  if (lastStyle < 0 || firstScript) throw new Error('desktop/ui/index.html không còn thẻ link/script như mong đợi');
  const lineEnd = out.indexOf('\n', lastStyle);
  const indent = out.slice(out.lastIndexOf('\n', lastStyle) + 1, lastStyle);
  out = `${out.slice(0, lineEnd)}${EXTENSION_STYLES.map((file) => `\n${indent}<link rel="stylesheet" href="${file}" />`).join('')}${out.slice(lineEnd)}`;
  return out.replace(/^<!doctype html>\n/i, (doctype) => `${doctype}${NOTICE}\n`);
}

/** Các file dashboard.html nạp (theo thứ tự), dùng khi đóng gói extension. */
function assetsOf(html) {
  return [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((match) => match[1]);
}

if (require.main === module) {
  const expected = buildDashboard(fs.readFileSync(SOURCE, 'utf8'));
  const mode = process.argv[2];
  if (mode === '--list') {
    console.log(assetsOf(expected).join('\n'));
  } else if (mode === '--check') {
    const current = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, 'utf8') : '';
    if (current !== expected) {
      console.error('dashboard.html chưa cập nhật: chạy node scripts/build-dashboard.js');
      process.exit(1);
    }
  } else {
    fs.writeFileSync(TARGET, expected);
    console.log(`Đã ghi ${path.relative(process.cwd(), TARGET)}`);
  }
}

module.exports = { buildDashboard, assetsOf, rewritePath, SOURCE, TARGET };
