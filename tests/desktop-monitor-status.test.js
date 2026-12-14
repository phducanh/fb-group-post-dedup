'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { monitorStatus } = require('../desktop/lib/tray-info.js');

const NOW = new Date(2026, 11, 14, 12, 0, 0).getTime();
const HOUR_MS = 60 * 60 * 1000;
const base = { session: null, lock: null, quiet: null, backgroundMode: 'watched', now: NOW };

test('monitorStatus báo đang giám sát khi không có gì cản', () => {
  const status = monitorStatus(base);

  assert.equal(status.isPaused, false);
  assert.match(status.text, /Đang giám sát/);
});

test('monitorStatus báo phiên Facebook hết hạn trước mọi lý do khác', () => {
  const status = monitorStatus({ ...base, session: { status: 'expired' }, lock: { until: NOW + HOUR_MS } });

  assert.equal(status.isPaused, true);
  assert.match(status.text, /đăng nhập/i);
});

test('monitorStatus báo khoá tài khoản kèm giờ mở lại', () => {
  const status = monitorStatus({ ...base, lock: { until: NOW + 2 * HOUR_MS } });

  assert.equal(status.isPaused, true);
  assert.match(status.text, /Facebook cảnh báo/);
  assert.match(status.text, /14:00/);
});

test('monitorStatus bỏ qua khoá đã hết hạn', () => {
  const status = monitorStatus({ ...base, lock: { until: NOW - 1 } });

  assert.equal(status.isPaused, false);
});

test('monitorStatus báo giờ yên lặng kèm giờ quét lại', () => {
  const quiet = { enabled: true, from: '11:00', to: '13:30' };

  const status = monitorStatus({ ...base, quiet });

  assert.equal(status.isPaused, true);
  assert.match(status.text, /giờ yên lặng/i);
  assert.match(status.text, /13:30/);
});

test('monitorStatus: tự quét nền tắt thì vẫn nhắc giờ nhưng nói rõ không tự quét', () => {
  const status = monitorStatus({ ...base, backgroundMode: 'off' });

  assert.equal(status.isPaused, false);
  assert.match(status.text, /không tự quét/i);
});
