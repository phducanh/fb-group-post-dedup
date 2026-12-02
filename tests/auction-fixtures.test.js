'use strict';

// Bộ kiểm tra hồi quy cho bộ đọc bài đấu giá: các kiểu viết bài thường gặp (tự soạn theo mẫu
// bài thật) và kết quả đọc đã được xem lại. Facebook/người bán đổi cách viết thì thêm mẫu mới
// vào tests/fixtures/auction-posts.json; sửa bộ đọc làm kết quả cũ đổi thì test này báo ngay.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../auction-records.js');
const posts = require('./fixtures/auction-posts.json');

function isoLocal(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function summarize(text, reference) {
  const parsed = core.parseAuctionPost(text, reference);
  return {
    isAuction: core.isAuctionPost(text),
    product: parsed.product,
    condition: parsed.condition,
    deadline: parsed.deadline ? isoLocal(parsed.deadline.at) : null,
    deadlineApproximate: parsed.deadline ? parsed.deadline.approximate : null,
    startPrice: parsed.startPrice,
    buyNowPrice: parsed.buyNowPrice,
    soldOut: parsed.soldOut,
    lotCount: Object.keys(parsed.lots).length,
  };
}

test('fixture file has enough variety to be a useful safety net', () => {
  assert.ok(posts.length >= 10);
  assert.ok(posts.some((post) => !post.expect.isAuction));
});

posts.forEach((post) => {
  test(`fixture: ${post.name}`, () => {
    const actual = summarize(post.text, new Date(post.reference).getTime());
    // Bài không phải đấu giá chỉ cần được nhận ra là không phải đấu giá.
    const expected = post.expect.isAuction ? post.expect : { isAuction: false };
    const compared = post.expect.isAuction ? actual : { isAuction: actual.isAuction };

    assert.deepEqual(compared, expected);
  });
});
