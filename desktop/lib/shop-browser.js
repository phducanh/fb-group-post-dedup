'use strict';

// Cửa sổ trình duyệt thật (Chromium của Electron) để đọc Mercari và Surugaya: hai trang này chặn đọc tự động
// nên app mở trang như người dùng duyệt web rồi đọc HTML đã vẽ. Cửa sổ ẩn; nếu trang đòi xác minh (Cloudflare,
// captcha) thì cửa sổ hiện lên để NGƯỜI DÙNG tự làm — app không tự vượt. Chỉ đi tới các trang được phép.
const PARTITION = 'persist:shops';
const ALLOWED_HOSTS = /(^|\.)(mercari\.com|mercdn\.net|suruga-ya\.jp)$/;
const LOAD_TIMEOUT_MS = 30 * 1000;
const RENDER_WAIT_MS = 12 * 1000;
const POLL_MS = 500;
const SCROLL_PAUSE_MS = 700;
const VERIFY_TIMEOUT_MS = 3 * 60 * 1000;
const CHALLENGE = "Boolean(document.querySelector('#challenge-form, #challenge-running, iframe[src*=\"challenges.cloudflare\"], iframe[src*=\"captcha\"]')) || /Just a moment|Attention Required|しばらくお待ちください/.test(document.title)";

function createShopBrowser({ BrowserWindow, session, userAgent, log = () => {}, sleep }) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let win = null;

  function guard(contents) {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => {
      if (!isAllowed(url)) event.preventDefault();
    });
  }

  function ensure() {
    if (win && !win.isDestroyed()) return win;
    const partition = session.fromPartition(PARTITION);
    partition.setUserAgent(userAgent, 'ja-JP,ja');
    partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      title: 'BidWatch — đọc trang cửa hàng',
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    guard(win.webContents);
    win.on('close', (event) => {
      // Người dùng đóng cửa sổ khi đang xác minh: chỉ ẩn, lượt đọc sẽ báo lỗi hết giờ.
      if (win && win.isVisible()) {
        event.preventDefault();
        win.hide();
      }
    });
    return win;
  }

  const run = (target, code) => target.webContents.executeJavaScript(code, true);

  async function waitUntil(target, code, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await run(target, code).catch(() => false)) return true;
      await wait(POLL_MS);
    }
    return false;
  }

  async function letUserVerify(target, url) {
    log(`Trang cần xác minh: ${url}`);
    target.setTitle('BidWatch — trang yêu cầu xác minh, bạn hãy làm rồi cửa sổ sẽ tự ẩn');
    target.show();
    target.focus();
    const done = await waitUntil(target, `!(${CHALLENGE})`, VERIFY_TIMEOUT_MS);
    target.hide();
    if (!done) throw Object.assign(new Error('Trang yêu cầu xác minh nhưng chưa xong (bấm Quét lại sau khi xác minh)'), { code: 'VERIFY' });
  }

  /** Mở url, chờ trang vẽ xong (có phần tử waitFor), cuộn nếu cần, trả về HTML. */
  async function read(url, { waitFor = 'body', scrolls = 0 } = {}) {
    if (!isAllowed(url)) throw new Error(`Không mở trang ngoài danh sách cho phép: ${url}`);
    const target = ensure();
    await Promise.race([
      target.loadURL(url).catch((error) => {
        if (!/ERR_ABORTED/.test(error.message)) throw error;
      }),
      wait(LOAD_TIMEOUT_MS).then(() => {
        throw new Error('Trang tải quá lâu');
      }),
    ]);
    if (await run(target, CHALLENGE).catch(() => false)) await letUserVerify(target, url);
    const selector = JSON.stringify(waitFor);
    await waitUntil(target, `Boolean(document.querySelector(${selector}))`, RENDER_WAIT_MS);
    for (let index = 0; index < scrolls; index += 1) {
      await run(target, 'window.scrollBy(0, window.innerHeight * 1.5)').catch(() => {});
      await wait(SCROLL_PAUSE_MS);
    }
    return run(target, 'document.documentElement.outerHTML');
  }

  function close() {
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  return { read, close };
}

function isAllowed(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && ALLOWED_HOSTS.test(hostname);
  } catch {
    return false;
  }
}

module.exports = { createShopBrowser, isAllowed, PARTITION };
