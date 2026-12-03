'use strict';

// Biểu tượng trên thanh menu macOS: app chạy nền, mở bảng điều khiển / quét từ đây.
const ICON_SIZE = 18;

// iconPath: icon app (desktop/assets/icon.png), thu nhỏ cho thanh menu.
function createTray({ electron, iconPath, actions }) {
  const { Tray, Menu, nativeImage } = electron;
  const icon = nativeImage.createFromPath(iconPath).resize({ width: ICON_SIZE, height: ICON_SIZE });
  const tray = new Tray(icon);
  tray.setToolTip('BidWatch — quét và theo dõi bài đấu giá');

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
