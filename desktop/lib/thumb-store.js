'use strict';

// Ảnh thu nhỏ của các phiên đã xong, mỗi phiên một file trong thư mục dữ liệu của app. Link ảnh Facebook hết
// hạn và bài cũ bị dọn khỏi danh sách, nên không giữ ảnh thì sau này không so ảnh được nữa.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// Khoá lịch sử có ký tự không dùng làm tên file được.
const nameOf = (key) => crypto.createHash('sha1').update(String(key)).digest('hex');

function createThumbStore({ dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const files = new Map(fs.readdirSync(dir).map((file) => [file.split('.')[0], file]));

  function save(key, image) {
    const extension = EXTENSIONS[image.mimeType];
    if (!extension) return;
    const file = `${nameOf(key)}.${extension}`;
    fs.writeFileSync(path.join(dir, file), Buffer.from(image.data, 'base64'));
    files.set(nameOf(key), file);
  }

  /** { mimeType, data (base64) } hoặc null. */
  function read(key) {
    const file = files.get(nameOf(key));
    if (!file) return null;
    const mimeType = Object.keys(EXTENSIONS).find((type) => file.endsWith(`.${EXTENSIONS[type]}`));
    return { mimeType, data: fs.readFileSync(path.join(dir, file)).toString('base64') };
  }

  /** Xoá ảnh của các phiên không còn trong lịch sử. */
  function prune(keys) {
    const kept = new Set(keys.map(nameOf));
    [...files].forEach(([name, file]) => {
      if (kept.has(name)) return;
      fs.rmSync(path.join(dir, file), { force: true });
      files.delete(name);
    });
  }

  return { has: (key) => files.has(nameOf(key)), save, read, prune };
}

module.exports = { createThumbStore };
