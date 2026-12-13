'use strict';

// Icon app trên Windows. BidWatch.exe có thể là electron.exe nguyên gốc (xem scripts/sign-win.ps1) nên mang icon
// Electron và không sửa được; icon của app vì thế được gắn vào cửa sổ và lối tắt thay vì vào file exe.
const fs = require('node:fs');
const path = require('node:path');

// Lối tắt và tiến trình cùng mã này thì taskbar (kể cả khi ghim) và thông báo lấy icon, tên từ lối tắt.
// Giữ đúng mã mặc định của Electron vì tuỳ chọn mở cùng Windows đã lưu trong registry theo mã này.
const APP_ID = 'electron.app.BidWatch';
const SHORTCUT_NAME = 'BidWatch.lnk';

// Icon cho mọi cửa sổ của app, kể cả cửa sổ đăng nhập và cửa sổ quét khi được hiện.
function useWindowIcon({ app, iconPath }) {
  app.on('browser-window-created', (_event, win) => win.setIcon(iconPath));
}

// Chỉ sửa lối tắt đã có và đang trỏ tới đúng exe này; không tự tạo lối tắt mới.
function repairShortcuts({ shell, folders, exePath, iconPath, log, exists = fs.existsSync }) {
  folders.forEach((folder) => {
    const file = path.join(folder, SHORTCUT_NAME);
    if (!exists(file)) return;
    try {
      const link = shell.readShortcutLink(file);
      if (link.target.toLowerCase() !== exePath.toLowerCase()) return;
      if (link.icon === iconPath && link.appUserModelId === APP_ID) return;
      const isSaved = shell.writeShortcutLink(file, 'update', { target: exePath, icon: iconPath, iconIndex: 0, appUserModelId: APP_ID });
      if (!isSaved) log(`Không sửa được icon của ${file}`);
    } catch (error) {
      log(`Không đọc được lối tắt ${file}: ${error.message}`);
    }
  });
}

module.exports = { APP_ID, useWindowIcon, repairShortcuts };
