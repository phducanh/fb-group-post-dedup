'use strict';

// Chạy sau background.js: mọi listener đã đăng ký xong nên native có thể bắt đầu đẩy sự kiện.
globalThis.__engineIpc.send('engine:ready');
