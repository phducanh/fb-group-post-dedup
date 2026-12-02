'use strict';

// Biểu tượng trên thanh menu macOS: app chạy nền, mở bảng điều khiển / quét từ đây.
const path = require('node:path');

const ICON_SIZE = 18;

function createTray({ electron, extRoot, actions }) {
  const { Tray, Menu, nativeImage } = electron;
  const icon = nativeImage.createFromPath(path.join(extRoot, 'icons', 'icon48.png')).resize({ width: ICON_SIZE, height: ICON_SIZE });
  const tray = new Tray(icon);
  tray.setToolTip('Đấu giá — quét và theo dõi bài');

  function rebuild() {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Mở danh sách', click: actions.showDashboard },
        { type: 'separator' },
        { label: 'Quét ngay', click: () => actions.sweep({ force: true }) },
        { label: 'Quét bài đang theo dõi', click: () => actions.sweep({ force: true, watchedOnly: true }) },
        { label: 'Dừng quét', click: actions.stopSweep },
        { type: 'separator' },
        { label: 'Đăng nhập Facebook…', click: actions.openLogin },
        { type: 'separator' },
        { label: 'Thoát', click: actions.quit },
      ])
    );
  }

  rebuild();
  tray.on('click', actions.showDashboard);
  return tray;
}

module.exports = { createTray };
