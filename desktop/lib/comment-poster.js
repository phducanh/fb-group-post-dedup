'use strict';

// Gửi một bình luận vào bài (vd. trả giá nhanh) bằng cửa sổ Facebook ẩn của app. Dùng chữ và phím "thật"
// của Electron (insertText + sendInputEvent) vì Facebook bỏ qua sự kiện giả lập, rồi kiểm tra bình luận đã lên.
// Không bao giờ tự thử gửi lại: gửi trùng một bình luận trả giá còn tệ hơn không gửi.
const FACEBOOK_POST_URL = /^https:\/\/(?:www|web|m)\.facebook\.com\//;
const MAX_COMMENT_LENGTH = 200;
const PAGE_WAIT_MS = 30000;
const SENT_WAIT_MS = 9000;
const POLL_MS = 400;
const STEP_PAUSE_MS = 350;
const MIN_GAP_MS = 5000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Ô bình luận của bài chính: ô soạn thảo có nhãn "Viết bình luận…" / "Write a comment…", ưu tiên ô nằm trong vùng chính.
const FIND_BOX = `(() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const boxes = [...document.querySelectorAll('[role="textbox"][contenteditable="true"]')]
    .filter((el) => visible(el) && /(bình luận|comment)/i.test(el.getAttribute('aria-label') || ''));
  const main = document.querySelector('[role="main"]');
  const box = boxes.find((el) => main && main.contains(el)) || boxes[0];
  if (!box) return null;
  box.scrollIntoView({ block: 'center' });
  const r = box.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(r.width / 2, 40)), y: Math.round(r.top + r.height / 2) };
})()`;

const boxOf = `[...document.querySelectorAll('[role="textbox"][contenteditable="true"]')].find((el) => /(bình luận|comment)/i.test(el.getAttribute('aria-label') || '') && el.getBoundingClientRect().width > 0)`;
const READ_BOX = `(() => { const box = ${boxOf}; return box ? box.innerText : null; })()`;
const countOf = (text) => `(() => { const t = ${JSON.stringify(text)}; const box = ${boxOf}; const inBox = box ? box.innerText.split(t).length - 1 : 0; return document.body.innerText.split(t).length - 1 - inBox; })()`;

function createCommentPoster({ openCommentPage, checkSession, log }) {
  let queue = Promise.resolve();
  let lastAt = 0;

  async function waitFor(check, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() >= deadline) return null;
      await delay(POLL_MS);
    }
  }

  function waitLoaded(contents) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Trang tải quá lâu')), PAGE_WAIT_MS);
      contents.once('did-finish-load', () => {
        clearTimeout(timer);
        resolve();
      });
      contents.once('did-fail-load', (_event, _code, description) => {
        clearTimeout(timer);
        reject(new Error(`Không tải được trang: ${description}`));
      });
    });
  }

  async function run(url, text) {
    const win = openCommentPage(url);
    const contents = win.webContents;
    try {
      await waitLoaded(contents);
      const problem = await checkSession(contents.getURL());
      if (problem) return { ok: false, reason: problem, message: problem === 'checkpoint' ? 'Facebook đang yêu cầu xác minh.' : 'Cần đăng nhập lại Facebook.' };

      const target = await waitFor(() => contents.executeJavaScript(FIND_BOX), PAGE_WAIT_MS);
      if (!target) return { ok: false, reason: 'no-box', message: 'Không thấy ô bình luận (bài khoá bình luận hoặc Facebook đổi giao diện).' };

      // Nhấp thật vào ô để focus, rồi gõ chữ.
      const before = await contents.executeJavaScript(countOf(text));
      contents.sendInputEvent({ type: 'mouseMove', ...target });
      contents.sendInputEvent({ type: 'mouseDown', ...target, button: 'left', clickCount: 1 });
      contents.sendInputEvent({ type: 'mouseUp', ...target, button: 'left', clickCount: 1 });
      await delay(STEP_PAUSE_MS);
      await contents.insertText(text);
      await delay(STEP_PAUSE_MS);
      const typed = await contents.executeJavaScript(READ_BOX);
      if (!typed || !typed.includes(text)) return { ok: false, reason: 'not-typed', message: 'Không nhập được chữ vào ô bình luận.' };

      // Enter một lần duy nhất.
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      contents.sendInputEvent({ type: 'char', keyCode: 'Enter' });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });

      const sent = await waitFor(async () => (await contents.executeJavaScript(READ_BOX)) === '' && (await contents.executeJavaScript(countOf(text))) > before, SENT_WAIT_MS);
      if (sent) return { ok: true, message: 'Đã gửi bình luận.' };
      return { ok: false, reason: 'unconfirmed', message: 'Đã nhấn Enter nhưng chưa thấy bình luận xuất hiện. Hãy kiểm tra trực tiếp trên Facebook trước khi gửi lại.' };
    } catch (error) {
      log(`Gửi bình luận lỗi: ${error.message}`);
      return { ok: false, reason: 'error', message: error.message };
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  }

  /** Gửi `text` vào bài `url`; các lần gửi xếp hàng và cách nhau ít nhất 5 giây. Trả về { ok, message, reason? }. */
  function post({ url, text }) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!FACEBOOK_POST_URL.test(String(url || ''))) return Promise.resolve({ ok: false, reason: 'invalid', message: 'Link bài không hợp lệ.' });
    if (!clean || clean.length > MAX_COMMENT_LENGTH) return Promise.resolve({ ok: false, reason: 'invalid', message: 'Nội dung bình luận không hợp lệ.' });
    const task = queue.then(async () => {
      const wait = lastAt + MIN_GAP_MS - Date.now();
      if (wait > 0) await delay(wait);
      const result = await run(url, clean);
      lastAt = Date.now();
      return result;
    });
    queue = task.catch(() => {});
    return task;
  }

  return { post };
}

module.exports = { createCommentPoster, MAX_COMMENT_LENGTH };
