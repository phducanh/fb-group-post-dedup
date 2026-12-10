'use strict';

// Đọc một nhóm là công khai hay riêng tư mà không dùng tài khoản: mở trang giới thiệu trong cửa sổ ẩn, phiên
// trống (trang bảng tin của nhóm thì người chưa đăng nhập hay bị đưa về trang đăng nhập).

// Phiên riêng, không đụng cửa sổ quét ẩn danh đang đọc bài.
const ACCESS_PARTITION = 'facebook-access';
const LOAD_TIMEOUT_MS = 20000;
const POLL_MS = 1000;
const MAX_POLLS = 10;
// Nghỉ sau mỗi nhóm để Facebook không chặn người chưa đăng nhập.
const PAUSE_MS = 3000;
// Lỗi mạng thoáng qua (vd. QUIC) hay hết ngay ở lần tải sau.
const MAX_ATTEMPTS = 2;

// Nhãn nằm ở đầu trang nhóm, đứng đầu dòng (vd. "Nhóm Công khai · 12K thành viên").
const READ_LABEL = `(() => {
  const text = document.body ? document.body.innerText.normalize('NFC') : '';
  const label = text.match(/^\\s*(public group|private group|nhóm công khai|nhóm riêng tư)/im);
  return label ? label[1] : '';
})()`;

function privacyOf(label) {
  const text = String(label || '').normalize('NFC').toLowerCase();
  if (/private group|nhóm riêng tư/.test(text)) return 'private';
  return /public group|nhóm công khai/.test(text) ? 'public' : '';
}

function createGroupAccess({ electron, userAgent, log, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const { BrowserWindow, session } = electron;

  async function emptySession() {
    const partition = session.fromPartition(ACCESS_PARTITION);
    partition.setUserAgent(userAgent, 'vi-VN,vi');
    partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    await partition.clearStorageData();
  }

  function openWindow() {
    const win = new BrowserWindow({
      show: false,
      width: 520,
      height: 820,
      paintWhenInitiallyHidden: true,
      webPreferences: { partition: ACCESS_PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.webContents.setUserAgent(userAgent);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return win;
  }

  async function load(win, url) {
    let timer = null;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('quá giờ tải trang')), LOAD_TIMEOUT_MS);
    });
    try {
      await Promise.race([win.loadURL(url), timeout]);
    } catch (error) {
      // Facebook tự chuyển trang giữa chừng: không phải lỗi, cứ đọc trang đang có.
      if (error.code !== 'ERR_ABORTED') throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function pollPrivacy(win) {
    for (let poll = 0; poll < MAX_POLLS && !win.isDestroyed(); poll += 1) {
      const privacy = privacyOf(await win.webContents.executeJavaScript(READ_LABEL));
      if (privacy) return privacy;
      await wait(POLL_MS);
    }
    return '';
  }

  async function attempt(group) {
    let win = null;
    try {
      await emptySession();
      win = openWindow();
      await load(win, `https://www.facebook.com/groups/${encodeURIComponent(group)}/about/`);
      return await pollPrivacy(win);
    } catch (error) {
      log(`Không kiểm tra được nhóm ${group}: ${error.message}`);
      return '';
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
      await wait(PAUSE_MS);
    }
  }

  /** @returns {Promise<'public'|'private'|''>} '' nếu chưa đọc được (mạng, bị đòi đăng nhập...). */
  async function read(group) {
    for (let tries = 1; tries <= MAX_ATTEMPTS; tries += 1) {
      const privacy = await attempt(group);
      if (privacy) return privacy;
    }
    return '';
  }

  return { read };
}

module.exports = { createGroupAccess, privacyOf };
