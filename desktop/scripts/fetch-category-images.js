'use strict';

// Tải ảnh đại diện cho các nút phân loại (Săn robo, Kèo giá hời) từ wiki fan rồi cắt về ô vuông.
// Chạy: cd desktop && npm run category-images
// Ảnh thuộc bản quyền của chủ sở hữu (Toei, Bandai…): chỉ dùng trên máy cá nhân, nên thư mục kết quả
// không đưa vào git và không đóng vào gói extension. Thiếu ảnh thì nút chỉ hiện chữ.
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const SIZE = 128;
const OUT_DIR = path.join(__dirname, '..', 'ui', 'category-images');
const wiki = (name, file) => `https://static.wikia.nocookie.net/${name}/images/${file}`;

const IMAGES = {
  gaoranger: wiki('powerrangers', '4/43/HSGa-GaoKing.png'),
  hurricaneger: wiki('powerrangers', '9/91/NSH-Senpujin.png'),
  abaranger: wiki('powerrangers', 'c/ce/BSA-AbarenOh.png'),
  dekaranger: wiki('powerrangers', '8/8f/TSD-DekarangerRobo.png'),
  boukenger: wiki('powerrangers', 'c/c9/GSB-DaiBouken.png'),
  'kind-robo': wiki('powerrangers', '9/94/NSH-Gouraijin.png'),
  'kind-mecha': wiki('powerrangers', '4/44/HSGa-GaoLion.png'),
  'kind-part': wiki('powerrangers', '7/7e/HSGa-Beast_King_Swords.png'),
  'kamen-rider': wiki('kamenrider', 'b/ba/Kamen_Rider_1_%28B-3%29.JPG'),
  'dragon-ball': wiki('dragonball', 'b/ba/Goku_anime_profile.png'),
  'one-piece': wiki('onepiece', '6/6d/Monkey_D._Luffy_Anime_Post_Timeskip_Infobox.png'),
  anime: wiki('naruto', 'd/d6/Naruto_Part_I.png'),
  marvel: wiki('marvelcinematicuniverse', '9/9d/Iron_Man_Infobox.jpg'),
  gundam: wiki('gundam', '3/36/01._RX-78-2_Gundam.jpg'),
};

// Chạy trong cửa sổ ẩn: bỏ viền trong suốt, ảnh đứng cao thì lấy phần đầu và thân, rồi thu về ô vuông.
const CROP = `async (source, size) => {
  const image = new Image();
  image.src = source;
  await image.decode();
  const full = document.createElement('canvas');
  full.width = image.width;
  full.height = image.height;
  const draw = full.getContext('2d', { willReadFrequently: true });
  draw.drawImage(image, 0, 0);
  const { data } = draw.getImageData(0, 0, full.width, full.height);
  let [left, top, right, bottom] = [full.width, full.height, 0, 0];
  for (let y = 0; y < full.height; y += 1) {
    for (let x = 0; x < full.width; x += 1) {
      if (data[(y * full.width + x) * 4 + 3] < 16) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  const width = right - left + 1;
  const height = bottom - top + 1;
  const cut = height > width * 1.25 ? width * 1.25 : height;
  const scale = size / Math.max(width, cut);
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  out.getContext('2d').drawImage(full, left, top, width, cut, (size - width * scale) / 2, (size - cut * scale) / 2, width * scale, cut * scale);
  return out.toDataURL('image/webp', 0.9);
}`;

async function dataUrlOf(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const type = response.headers.get('content-type') || 'image/png';
  return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`;
}

async function run() {
  await app.whenReady();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  let failed = 0;
  for (const [id, url] of Object.entries(IMAGES)) {
    try {
      const source = await dataUrlOf(url);
      const result = await window.webContents.executeJavaScript(`(${CROP})(${JSON.stringify(source)}, ${SIZE})`);
      fs.writeFileSync(path.join(OUT_DIR, `${id}.webp`), Buffer.from(result.split(',')[1], 'base64'));
      process.stdout.write(`ok ${id}\n`);
    } catch (error) {
      failed += 1;
      process.stderr.write(`LỖI ${id}: ${error.message}\n`);
    }
  }
  app.exit(failed ? 1 : 0);
}

run();
