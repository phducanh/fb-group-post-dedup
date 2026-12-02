'use strict';

// Nhận ra phiên Facebook của app hết hạn hoặc bị chặn để báo ngay, thay vì để lượt quét âm thầm ra 0 bài.
const CHECKPOINT_PATH = /^\/(?:checkpoint|two_step_verification|two_factor|confirmemail|login\/checkpoint|login\/identify)/;
const LOGIN_PATH = /^\/(?:login(?:\.php)?|recover)(?:\/|$)/;

/** 'checkpoint' (Facebook đòi xác minh) | 'login' (bị đưa về trang đăng nhập) | null (bình thường). */
function classifyFacebookUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_error) {
    return null;
  }
  if (!/(^|\.)facebook\.com$/.test(parsed.hostname)) return null;
  if (CHECKPOINT_PATH.test(parsed.pathname)) return 'checkpoint';
  if (LOGIN_PATH.test(parsed.pathname)) return 'login';
  return null;
}

/** Vấn đề của phiên: mất cookie đăng nhập (c_user) coi như hết hạn, còn lại xét theo địa chỉ trang. */
function sessionProblem({ url, hasLoginCookie }) {
  if (!hasLoginCookie) return 'login';
  return classifyFacebookUrl(url);
}

const MESSAGES = {
  login: { title: 'Cần đăng nhập lại Facebook', body: 'Phiên đăng nhập trong app đã hết hạn nên việc quét tạm dừng. Mở app để đăng nhập lại.' },
  checkpoint: { title: 'Facebook đang yêu cầu xác minh', body: 'Facebook chặn tạm thời phiên của app. Mở app, hoàn tất xác minh trong cửa sổ Facebook rồi quét lại.' },
};

module.exports = { classifyFacebookUrl, sessionProblem, MESSAGES };
