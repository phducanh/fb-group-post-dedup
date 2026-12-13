'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isAuctionPost,
  parseAmount,
  parseBid,
  parseDeadline,
  parseAuctionPost,
  highestPrice,
  textKey,
  compareNewest,
} = require('../auction-records.js');

// Thứ 5, 31/10/2024 10:00 giờ máy.
const REFERENCE = new Date(2024, 9, 31, 10, 0).getTime();

function at(year, month, day, hour, minute = 0) {
  return new Date(year, month - 1, day, hour, minute).getTime();
}

test('isAuctionPost recognises Vietnamese and English auction posts', () => {
  assert.equal(isAuctionPost('ĐẤU GIÁ mô hình Kamen Rider, giá khởi điểm 100k'), true);
  assert.equal(isAuctionPost('Auction: Gundam RG, start 200k'), true);
  assert.equal(isAuctionPost('Bước giá 10k, kết thúc 21h'), true);
  assert.equal(isAuctionPost('Pass lại mô hình giá 300k'), false);
});

test('isAuctionPost recognises short-hand auction posts', () => {
  assert.equal(isAuctionPost('ĐG Figuarts W, start 100k step 10k'), true);
  assert.equal(isAuctionPost('Auc RG Zaku, bước 20k'), true);
  assert.equal(isAuctionPost('Khởi điểm 50k'), true);
});

test('textKey is stable between the truncated and the expanded text', () => {
  const head = 'Đấu giá Kamen Rider W Figuarts bản Nhật, hộp đẹp, đầy đủ phụ kiện, tay thay thế và đế trưng bày, ';
  const truncated = `${head}còn mới… Xem thêm`;
  const full = `${head}còn mới 99%\nGiá khởi điểm 200k\nKết thúc 21h 2/11`;
  assert.equal(textKey(truncated), textKey(full));
  assert.notEqual(textKey(full), textKey('Đấu giá Gundam RG Zaku II bản Nhật'));
});

test('compareNewest orders by post id, newest first, then by first seen', () => {
  const records = [
    { postId: '1000000000000002', firstSeenAt: 1 },
    { postId: '', firstSeenAt: 5 },
    { postId: '1000000000000010', firstSeenAt: 1 },
  ];
  assert.deepEqual(
    [...records].sort(compareNewest).map((record) => record.postId),
    ['1000000000000010', '1000000000000002', '']
  );
});

test('parseAmount reads common Vietnamese money formats', () => {
  assert.equal(parseAmount('150k'), 150000);
  assert.equal(parseAmount('150K'), 150000);
  assert.equal(parseAmount('1tr2'), 1200000);
  assert.equal(parseAmount('1tr250'), 1250000);
  assert.equal(parseAmount('1m5'), 1500000);
  assert.equal(parseAmount('1.5tr'), 1500000);
  assert.equal(parseAmount('1,5 triệu'), 1500000);
  assert.equal(parseAmount('2 củ'), 2000000);
  assert.equal(parseAmount('1.200.000'), 1200000);
  assert.equal(parseAmount('1.200.000đ'), 1200000);
  assert.equal(parseAmount('250'), 250000);
  assert.equal(parseAmount('3 lít'), 300000);
  assert.equal(parseAmount('500 nghìn'), 500000);
  assert.equal(parseAmount('không có số'), null);
});

test('parseBid accepts short bid comments', () => {
  assert.equal(parseBid('250k'), 250000);
  assert.equal(parseBid('theo 300'), 300000);
  assert.equal(parseBid('1tr2 ạ'), 1200000);
  assert.equal(parseBid('Bid 450k'), 450000);
  assert.equal(parseBid('Giá hiện tại 500k'), 500000);
});

test('parseBid rejects chatter, phone numbers, increments and step prices', () => {
  assert.equal(parseBid('+10k'), null);
  assert.equal(parseBid('0901 234 567'), null);
  assert.equal(parseBid('bước giá 10k'), null);
  assert.equal(parseBid('ship 30k'), null);
  assert.equal(parseBid('200k với 300k'), null);
  assert.equal(parseBid('món này đẹp quá mà tiếc là hết tiền rồi 200k thôi'), null);
  assert.equal(parseBid('đẹp quá'), null);
});

test('parseDeadline reads time and date after the end keyword', () => {
  assert.equal(parseDeadline('Kết thúc: 21h30 ngày 2/11', REFERENCE).at, at(2024, 11, 2, 21, 30));
  assert.equal(parseDeadline('KẾT THÚC 22H 01/11/2024', REFERENCE).at, at(2024, 11, 1, 22));
  assert.equal(parseDeadline('End: 9pm 3/11', REFERENCE).at, at(2024, 11, 3, 21));
  assert.equal(parseDeadline('Chốt phiên 20:00 thứ 7', REFERENCE).at, at(2024, 11, 2, 20));
  assert.equal(parseDeadline('Kết thúc 9h tối mai', REFERENCE).at, at(2024, 11, 1, 21));
  assert.equal(parseDeadline('kết thúc 21.30 31/10', REFERENCE).at, at(2024, 10, 31, 23, 59));
  assert.equal(parseDeadline('Kết thúc ngày 5 tháng 11 lúc 20h', REFERENCE).at, at(2024, 11, 5, 20));
  assert.equal(parseDeadline('Hết giờ: 10 giờ tối thứ bảy', REFERENCE).at, at(2024, 11, 2, 22));
});

test('parseDeadline infers next year for early-month dates seen in December', () => {
  const december = new Date(2024, 11, 30, 10).getTime();
  assert.equal(parseDeadline('Kết thúc 21h 2/1', december).at, at(2025, 1, 2, 21));
});

test('parseDeadline marks guesses as approximate', () => {
  const timeOnly = parseDeadline('Kết thúc 21h', REFERENCE);
  assert.equal(timeOnly.at, at(2024, 10, 31, 21));
  assert.equal(timeOnly.approximate, true);

  const dateOnly = parseDeadline('Kết thúc ngày 3/11', REFERENCE);
  assert.equal(dateOnly.at, at(2024, 11, 3, 23, 59));
  assert.equal(dateOnly.approximate, true);

  assert.equal(parseDeadline('Kết thúc 21h 2/11', REFERENCE).approximate, false);
});

test('parseDeadline returns null without an end keyword or time', () => {
  assert.equal(parseDeadline('Mô hình đẹp, giá 200k', REFERENCE), null);
  assert.equal(parseDeadline('Kết thúc sớm nha mọi người', REFERENCE), null);
});

test('parseDeadline keeps the original wording', () => {
  assert.match(parseDeadline('Giá 100k\nKết thúc: 21h30 2/11\nShip COD', REFERENCE).raw, /^Kết thúc: 21h30 2\/11/);
});

test('parseAuctionPost extracts title and prices', () => {
  const post = parseAuctionPost(
    'Đấu giá Kamen Rider W Figuarts\nGiá khởi điểm: 200k\nBước giá: 20k\nMua ngay: 1tr5\nKết thúc 21h 2/11',
    REFERENCE
  );
  assert.equal(post.title, 'Đấu giá Kamen Rider W Figuarts');
  assert.equal(post.startPrice, 200000);
  assert.equal(post.buyNowPrice, 1500000);
  assert.equal(post.currentPrice, null);
  assert.equal(post.deadline.at, at(2024, 11, 2, 21));
});

test('highestPrice prefers the larger of comment bids and stated current price', () => {
  assert.equal(highestPrice({ highestBid: 300000, currentPrice: 250000 }), 300000);
  assert.equal(highestPrice({ highestBid: null, currentPrice: 250000 }), 250000);
  assert.equal(highestPrice({}), null);
});

const { parsePostTime, isOlderThan, isExcluded, readSettings } = require('../auction-records.js');

test('parsePostTime reads relative Facebook timestamps', () => {
  assert.equal(parsePostTime('Vừa xong', REFERENCE), REFERENCE);
  assert.equal(parsePostTime('15 phút', REFERENCE), REFERENCE - 15 * 60 * 1000);
  assert.equal(parsePostTime('3 giờ', REFERENCE), REFERENCE - 3 * 60 * 60 * 1000);
  assert.equal(parsePostTime('2 ngày', REFERENCE), REFERENCE - 2 * 24 * 60 * 60 * 1000);
  assert.equal(parsePostTime('1 tuần', REFERENCE), REFERENCE - 7 * 24 * 60 * 60 * 1000);
  assert.equal(parsePostTime('5h', REFERENCE), REFERENCE - 5 * 60 * 60 * 1000);
  assert.equal(parsePostTime('3d', REFERENCE), REFERENCE - 3 * 24 * 60 * 60 * 1000);
});

test('parsePostTime reads dated Facebook timestamps', () => {
  assert.equal(parsePostTime('Hôm qua lúc 10:20', REFERENCE), at(2024, 10, 30, 10, 20));
  assert.equal(parsePostTime('3 tháng 10 lúc 09:00', REFERENCE), at(2024, 10, 3, 9, 0));
  assert.equal(parsePostTime('3 Tháng 12, 2023', REFERENCE), at(2023, 12, 3, 0, 0));
  assert.equal(parsePostTime('25 tháng 12', REFERENCE), at(2023, 12, 25, 0, 0));
  assert.equal(parsePostTime('October 3 at 9:30 PM', REFERENCE), at(2024, 10, 3, 21, 30));
});

test('parsePostTime ignores post text', () => {
  assert.equal(parsePostTime('Đấu giá kết thúc sau 3 ngày nữa', REFERENCE), null);
  assert.equal(parsePostTime('Kamen Rider', REFERENCE), null);
  assert.equal(parsePostTime('', REFERENCE), null);
});

test('isOlderThan uses the posted time when known', () => {
  assert.equal(isOlderThan({ postedAt: 100 }, 200), true);
  assert.equal(isOlderThan({ postedAt: 300 }, 200), false);
});

test('isOlderThan bounds unknown posts by first sighting and newer ids', () => {
  const cutoff = 1000;
  assert.equal(isOlderThan({ firstSeenAt: 900 }, cutoff), true);
  assert.equal(isOlderThan({ firstSeenAt: 5000 }, cutoff), false);

  const anchors = [{ postId: '500', postedAt: 800 }, { postId: '100', postedAt: 5000 }];
  assert.equal(isOlderThan({ postId: '400', firstSeenAt: 9000 }, cutoff, anchors), true);
  assert.equal(isOlderThan({ postId: '600', firstSeenAt: 9000 }, cutoff, anchors), false);
});

test('isOlderThan only compares post ids within the same group and id format', () => {
  const cutoff = 1000;
  const post = { groupKey: 'anime', postId: '1752053156548581', firstSeenAt: 9000 };
  const otherGroup = { groupKey: 'other', postId: '2704110653355462', postedAt: 800 };
  const otherFormat = { groupKey: 'anime', postId: '122145227403161132', postedAt: 800 };
  const sameSeries = { groupKey: 'anime', postId: '1753104276443469', postedAt: 800 };

  assert.equal(isOlderThan(post, cutoff, [otherGroup, otherFormat]), false);
  assert.equal(isOlderThan(post, cutoff, [sameSeries]), true);
});

test('isExcluded applies locked comments and maximum age settings', () => {
  const now = REFERENCE;
  const day = 24 * 60 * 60 * 1000;
  const settings = readSettings({});
  assert.deepEqual(settings, { maxAgeDays: 5, skipLockedComments: true, maxPosts: 2000 });

  assert.equal(isExcluded({ postedAt: now - day, commentsLocked: true }, settings, now), true);
  assert.equal(isExcluded({ postedAt: now - day }, settings, now), false);
  assert.equal(isExcluded({ postedAt: now - 6 * day }, settings, now), true);

  const relaxed = readSettings({ auctionMaxAgeDays: 10, auctionSkipLocked: false });
  assert.equal(isExcluded({ postedAt: now - 6 * day, commentsLocked: true }, relaxed, now), false);
});

test('the saved post limit only accepts the offered sizes', () => {
  assert.equal(readSettings({ auctionMaxPosts: 5000 }).maxPosts, 5000);
  assert.equal(readSettings({ auctionMaxPosts: 500 }).maxPosts, 500);
  assert.equal(readSettings({ auctionMaxPosts: 7 }).maxPosts, 2000);
  assert.equal(readSettings({ auctionMaxPosts: '5000' }).maxPosts, 2000);
});

const { isBuyoutComment, isEnded } = require('../auction-records.js');

test('parseBid reads many Vietnamese bid styles', () => {
  const cases = {
    '3m1': 3100000,
    '3M1': 3100000,
    '3m15': 3150000,
    '3m150': 3150000,
    '3m': 3000000,
    '3tr1': 3100000,
    '3 tr 1': 3100000,
    '3tr100k': 3100000,
    '3tr 100k': 3100000,
    '3 triệu 100 nghìn': 3100000,
    '3 triệu 1 trăm': 3100000,
    '3 triệu': 3000000,
    '3 củ 1': 3100000,
    '3c1': 3100000,
    '3.1tr': 3100000,
    '3,1 triệu': 3100000,
    '3.1': 3100000,
    '3.100': 3100000,
    '3100': 3100000,
    '3.100.000': 3100000,
    '3.100.000đ': 3100000,
    '3100000': 3100000,
    '5 trăm': 500000,
    '5 trăm 5': 550000,
    '550k': 550000,
    '550K': 550000,
    '550 ngàn': 550000,
    '550': 550000,
    '5 lít': 500000,
    '5 lít 5': 550000,
    'b 550': 550000,
    'Bid: 550k': 550000,
    'bid 3m1 nha': 3100000,
    'em theo 3m1 ạ': 3100000,
    'Mình trả 3m1 nhé shop': 3100000,
    'theo 1m2': 1200000,
    'đặt 600k': 600000,
    '600 chốt': 600000,
    'lên 3 lít rưỡi': 350000,
    '1tr rưỡi': 1500000,
    '1 trăm rưỡi': 150000,
    '2 củ rưỡi': 2500000,
    '3m1 🔥🔥': 3100000,
    '3m1!!!': 3100000,
  };
  for (const [comment, expected] of Object.entries(cases)) {
    assert.equal(parseBid(comment), expected, comment);
  }
});

test('parseBid rejects ambiguous or non-bid numbers', () => {
  for (const comment of ['1k2', '3 cái', '2 cm', 'ship 30k', '+100', 'giá bao nhiêu 300k?', '3m1 hay 3m2']) {
    assert.equal(parseBid(comment), null, comment);
  }
});

test('isBuyoutComment recognises "đứt" comments but not questions', () => {
  for (const comment of ['Đứt', 'đứt ạ', 'Em đứt', 'mua đứt', 'Đứt nhé shop', 'chốt đứt']) {
    assert.equal(isBuyoutComment(comment), true, comment);
  }
  for (const comment of ['Ai đứt chưa?', 'sao không ai đứt', 'đẹp quá', '300k']) {
    assert.equal(isBuyoutComment(comment), false, comment);
  }
});

test('parseAuctionPost reads the "Đứt" buy-now label and sold notices', () => {
  const open = parseAuctionPost('Đấu giá RG Zaku\nKhởi điểm 100k\nĐứt: 2tr\nKết thúc 21h 2/11', REFERENCE);
  assert.equal(open.buyNowPrice, 2000000);
  assert.equal(open.soldOut, false);

  const sold = parseAuctionPost('ĐÃ ĐỨT - Đấu giá RG Zaku\nĐứt: 2tr', REFERENCE);
  assert.equal(sold.soldOut, true);
});

test('a bought-out auction is ended and priced at the buy-now price', () => {
  const record = { boughtOut: true, buyNowPrice: 2000000, highestBid: 500000, deadlineAt: REFERENCE + 1e9 };
  assert.equal(isEnded(record, REFERENCE), true);
  assert.equal(highestPrice(record), 2000000);
  assert.equal(isEnded({ deadlineAt: REFERENCE + 1e9 }, REFERENCE), false);
});

const { dedupeRecords } = require('../auction-records.js');

function rec(key, overrides) {
  return { key, groupKey: 'g', postId: '', textKey: 'abc', firstSeenAt: 10, updatedAt: 10, ...overrides };
}

test('dedupeRecords merges a placeholder into the record with the real post id', () => {
  const merged = dedupeRecords({
    'g:tabc': rec('g:tabc', { textKey: undefined, highestBid: 500000, bidCount: 3, firstSeenAt: 5 }),
    'g:123': rec('g:123', { postId: '123', highestBid: 300000, bidCount: 1, textLength: 200, title: 'Đấu giá A' }),
  });
  assert.deepEqual(Object.keys(merged), ['g:123']);
  assert.equal(merged['g:123'].highestBid, 500000);
  assert.equal(merged['g:123'].bidCount, 3);
  assert.equal(merged['g:123'].firstSeenAt, 5);
  assert.equal(merged['g:123'].title, 'Đấu giá A');
});

test('dedupeRecords merges pfbid and numeric records of the same post', () => {
  const merged = dedupeRecords({
    'g:pfbid0x': rec('g:pfbid0x', { postId: 'pfbid0x', boughtOut: true }),
    'g:123': rec('g:123', { postId: '123' }),
  });
  assert.deepEqual(Object.keys(merged), ['g:123']);
  assert.equal(merged['g:123'].boughtOut, true);
});

test('dedupeRecords keeps the fuller photo set of the two copies', () => {
  const photos = ['https://a/1.jpg', 'https://a/2.jpg', 'https://a/3.jpg'];
  const merged = dedupeRecords({
    'g:tabc': rec('g:tabc', { textKey: undefined, imageUrls: photos, moreImageCount: 4 }),
    'g:123': rec('g:123', { postId: '123', imageUrls: ['https://a/1.jpg'] }),
  });
  assert.deepEqual(merged['g:123'].imageUrls, photos);
  assert.equal(merged['g:123'].moreImageCount, 4);
});

test('dedupeRecords keeps different numeric posts that share a template', () => {
  const merged = dedupeRecords({
    'g:1': rec('g:1', { postId: '1' }),
    'g:2': rec('g:2', { postId: '2' }),
    'h:3': rec('h:3', { postId: '3', groupKey: 'h' }),
  });
  assert.deepEqual(Object.keys(merged).sort(), ['g:1', 'g:2', 'h:3']);
});

test('unavailable posts count as ended', () => {
  assert.equal(isEnded({ unavailable: true, deadlineAt: REFERENCE + 1e9 }, REFERENCE), true);
});

const { parseLotBid, parseLots, mergeLots, lotsFromBids } = require('../auction-records.js');

const MULTI_LOT_POST = `Bid scan, gậy aba đỏ, book dcd
S1 gậy aba đỏ trạng như video mình ko bao lên chưa test
S2 book dcd ko biết hàng gì như video có hở và khá xấu. Card ko biết hàng gì luôn có 2 lá bị cong
S3 scan ooo hàng gì cũng ko biết ae coi video nha. Lên pin còn scan thì ko biết sao ko có âm
Mọi thứ ko bao gì nữa do mình chỉ biết nhiêu đó thôi
Mỗi s đều đầu 0 nhảy tròn chục
End 22h 2/11
Tỉa dồn 5p lúc 21h50
Win trả ship. Gdtg qua admin ckf cod cọc
Bịp ăn phốt mn cân nhắc`;

test('a multi-lot "Bid ... End 22h 2/11" post is an auction with its deadline and lots', () => {
  assert.equal(isAuctionPost(MULTI_LOT_POST), true);
  const post = parseAuctionPost(MULTI_LOT_POST, REFERENCE);
  assert.equal(post.title, 'Bid scan, gậy aba đỏ, book dcd');
  assert.equal(post.deadline.at, at(2024, 11, 2, 22));
  assert.equal(post.deadline.approximate, false);
  assert.deepEqual(Object.keys(post.lots), ['1', '2', '3']);
  assert.match(post.lots['1'], /^gậy aba đỏ/);
  assert.match(post.lots['3'], /^scan ooo/);
});

test('parseLotBid reads bids that name the lot', () => {
  const cases = {
    'S1 20': ['1', 20000],
    's2 30k': ['2', 30000],
    'S3: 1tr': ['3', 1000000],
    'S1=50': ['1', 50000],
    's1-70': ['1', 70000],
    'S2 80k nha': ['2', 80000],
    'sp1 50 ạ': ['1', 50000],
    'Suất 2 120k': ['2', 120000],
    'slot 3 1m2': ['3', 1200000],
    '#2 60': ['2', 60000],
    'S01 40': ['1', 40000],
    'theo s3 90k': ['3', 90000],
    '50k': ['', 50000],
    '3m1': ['', 3100000],
  };
  for (const [comment, [lot, amount]] of Object.entries(cases)) {
    assert.deepEqual(parseLotBid(comment), { lot, amount }, comment);
  }
});

test('parseLotBid rejects comments naming several lots or no price', () => {
  for (const comment of ['s1 s2 50k', 'S1 đẹp quá', 's3 bao nhiêu?', 'ship s1 30k']) {
    assert.equal(parseLotBid(comment), null, comment);
  }
});

test('parseLots needs at least two lot lines', () => {
  assert.deepEqual(parseLots('Đấu giá\nS1 mô hình A'), {});
});

test('lotsFromBids and mergeLots keep the highest price per lot', () => {
  const lots = lotsFromBids([
    { lot: '1', amount: 20000 },
    { lot: '1', amount: 50000 },
    { lot: '2', amount: 30000 },
    { lot: '', amount: 999000 },
  ]);
  assert.deepEqual(lots, { 1: { highestBid: 50000, bidCount: 2 }, 2: { highestBid: 30000, bidCount: 1 } });
  const merged = mergeLots({ 1: { title: 'gậy', highestBid: 70000, bidCount: 1 } }, lots);
  assert.deepEqual(merged['1'], { title: 'gậy', highestBid: 70000, bidCount: 2 });
});

const { missingInfo, unreadComments, reparseFromSample } = require('../auction-records.js');

test('missingInfo lists what could not be read', () => {
  assert.deepEqual(missingInfo({ postId: '', title: 'x' }), ['link', 'deadline', 'price']);
  assert.deepEqual(missingInfo({ postId: '1', deadlineAt: 1, startPrice: 100000 }), []);
  assert.deepEqual(missingInfo({ postId: '1', deadlineAt: 1, lots: { 1: { highestBid: 20000 } } }), []);
  assert.deepEqual(missingInfo({ postId: '1', boughtOut: true }), []);
});

test('unreadComments keeps numeric comments that are not understood as bids', () => {
  assert.deepEqual(unreadComments(['250k', 'đẹp quá', 'x2 nha', 'Đứt', 'lên 3 lít rưỡi', '2 3 4']), ['x2 nha', '2 3 4']);
});

test('reparseFromSample fills missing info from a saved sample with the current parser', () => {
  const record = { key: 'g:1', postId: '1', firstSeenAt: REFERENCE, highestBid: 50000 };
  const sample = { text: MULTI_LOT_POST, unreadComments: ['S1 80', 'S3: 120k'], capturedAt: REFERENCE };
  const next = reparseFromSample(record, sample);
  assert.equal(next.deadlineAt, at(2024, 11, 2, 22));
  assert.equal(next.lots['1'].highestBid, 80000);
  assert.equal(next.lots['3'].highestBid, 120000);
  assert.equal(next.highestBid, 120000);
  assert.deepEqual(missingInfo(next), []);
});

test('reparseFromSample never overwrites information already read', () => {
  const record = { postId: '1', deadlineAt: 123, startPrice: 999000 };
  const next = reparseFromSample(record, { text: 'Đấu giá, khởi điểm 100k, kết thúc 21h 2/11' });
  assert.equal(next.deadlineAt, 123);
  assert.equal(next.startPrice, 999000);
});

const { productName } = require('../auction-records.js');

test('product names skip auction labels and session info', () => {
  const cases = {
    'Bid scan, gậy aba đỏ, book dcd\nS1 gậy\nS2 book': 'Scan, gậy aba đỏ, book dcd',
    'Bid gậy aba xanh\nAi cần ib\nHết giờ: 10 giờ tối thứ bảy': 'Gậy aba xanh',
    '🔥[ĐẤU GIÁ] Phiên 12 - Đồng hồ Seiko 5 automatic\nGiá khởi điểm 500k': 'Đồng hồ Seiko 5 automatic',
    'ĐẤU GIÁ\nGiá khởi điểm: 100k\nBước giá 10k\nÁo khoác Uniqlo size M': 'Áo khoác Uniqlo size M',
    'Đấu giá máy ảnh Canon AE-1 khởi điểm 1tr bước 50k end 21h': 'Máy ảnh Canon AE-1',
    'Thanh lý bàn phím cơ Keychron K2 - end 22h 2/11': 'Bàn phím cơ Keychron K2',
    'Đấu giá cuối tuần\nTên sản phẩm: Tai nghe Sony WH-1000XM4\nKết thúc 21h': 'Tai nghe Sony WH-1000XM4',
    'Bid #3 nồi cơm Toshiba': 'Nồi cơm Toshiba',
    '#daugia Dầu gội Tsubaki': 'Dầu gội Tsubaki',
    'Đấu giá\nS1: gậy đỏ\nS2: gậy xanh\nEnd 22h': 'Gậy đỏ, gậy xanh',
    'Đấu giá\n500k\nEnd 22h': '',
  };
  Object.entries(cases).forEach(([text, expected]) => assert.equal(productName(text), expected, text));
});

test('re-reading a saved record fills in its product name', () => {
  const fromText = reparseFromSample({ postId: '1', text: 'Đấu giá\nĐèn bàn Pixar\nEnd 21h' });
  assert.equal(fromText.product, 'Đèn bàn Pixar');
  const fromTitle = reparseFromSample({ postId: '2', title: 'Bid tượng gỗ' });
  assert.equal(fromTitle.product, 'Tượng gỗ');
});

test('a starting price of 0 is a real price, not missing information', () => {
  const parsed = parseAuctionPost('Đấu giá\nKhởi điểm: 0đ. Bước giá tối thiểu 20k.\nMua đứt: 400k', Date.now());
  assert.equal(parsed.startPrice, 0);
  assert.equal(parsed.buyNowPrice, 400000);
  assert.deepEqual(missingInfo({ postId: '1', deadlineAt: 1, startPrice: 0 }), []);
  assert.deepEqual(missingInfo({ postId: '1', deadlineAt: 1, startPrice: null }), ['price']);
});

const { applyManual, isFinished, postIdFromLink } = require('../auction-records.js');

test('applyManual overlays typed-in info without touching the scanned fields', () => {
  const record = {
    key: 'g:1',
    deadlineAt: null,
    highestBid: 900000,
    lots: { 1: { highestBid: 900000, bidCount: 1 } },
    product: 'Đọc sai',
    manual: { deadlineAt: REFERENCE + 1000, price: 500000, startPrice: 0, product: 'Gậy aba', done: true },
  };
  const shown = applyManual(record);
  assert.equal(shown.deadlineAt, REFERENCE + 1000);
  assert.equal(shown.deadlineApproximate, false);
  assert.equal(highestPrice(shown), 500000);
  assert.equal(shown.scannedPrice, 900000);
  assert.deepEqual(shown.lots, {});
  assert.equal(shown.startPrice, 0);
  assert.equal(shown.product, 'Gậy aba');
  assert.equal(isEnded(shown, REFERENCE), true);
  assert.equal(record.deadlineAt, null);
  assert.equal(applyManual({ key: 'g:2' }).key, 'g:2');
});

test('isFinished: bought out, removed, marked done, or ended after being opened', () => {
  const ended = REFERENCE - 2 * 60 * 60 * 1000;
  assert.equal(isFinished({ boughtOut: true }, REFERENCE), true);
  assert.equal(isFinished({ unavailable: true }, REFERENCE), true);
  assert.equal(isFinished({ done: true }, REFERENCE), true);
  assert.equal(isFinished({ deadlineAt: ended, deepScannedAt: ended - 1000 }, REFERENCE), true);
  assert.equal(isFinished({ deadlineAt: ended }, REFERENCE), false);
  assert.equal(isFinished({ deadlineAt: REFERENCE - 60 * 1000, deepScannedAt: 1 }, REFERENCE), false);
  assert.equal(isFinished({ deepScannedAt: 1 }, REFERENCE), false);
});

test('postIdFromLink reads post ids from pasted Facebook links', () => {
  assert.equal(postIdFromLink('https://www.facebook.com/groups/123/posts/456789/?comment_id=1'), '456789');
  assert.equal(postIdFromLink('https://www.facebook.com/groups/abc/permalink/42/'), '42');
  assert.equal(postIdFromLink('https://m.facebook.com/story.php?story_fbid=777&id=1'), '777');
  assert.equal(postIdFromLink('https://www.facebook.com/groups/123/posts/pfbid0abc/'), 'pfbid0abc');
  assert.equal(postIdFromLink('https://www.facebook.com/groups/123/'), '');
});

test('dedupeRecords keeps typed-in info from either copy', () => {
  const merged = dedupeRecords({
    'g:tabc': rec('g:tabc', { manual: { price: 300000 } }),
    'g:123': rec('g:123', { postId: '123', manual: { product: 'A' } }),
  });
  assert.deepEqual(merged['g:123'].manual, { price: 300000, product: 'A' });
});

test('a post read only up to "Xem thêm" is flagged and keeps its product name unguessed', () => {
  assert.deepEqual(missingInfo({ postId: '1', truncated: true, deadlineAt: 1, startPrice: 0 }), ['content']);
  assert.deepEqual(missingInfo({ postId: '1', truncated: true, boughtOut: true }), []);
  const draft = reparseFromSample({ postId: '1', truncated: true, text: 'Đấu giá nè (ĐÃ ĐƯỢC AD CẤP PHÉP).' });
  assert.equal(draft.product, undefined);
});

test('dedupeRecords prefers the full copy over the truncated one', () => {
  const merged = dedupeRecords({
    'g:tabc': rec('g:tabc', { text: 'x', textLength: 480, truncated: true, product: null, deadlineAt: null }),
    'g:123': rec('g:123', { postId: '123', text: 'x'.repeat(900), textLength: 900, truncated: false, product: 'Dx gao tiger', deadlineAt: 5 }),
  });
  assert.equal(merged['g:123'].truncated, false);
  assert.equal(merged['g:123'].product, 'Dx gao tiger');
  assert.equal(merged['g:123'].deadlineAt, 5);
});

const { conditionOf, conditionsOf } = require('../auction-records.js');

test('every condition in a post is listed, in order and without duplicates', () => {
  const text = [
    'Đấu giá cuối tuần',
    'S1: Đèn bàn - tình trạng: mới 99%, đủ hộp',
    'S2: Loa JBL tình trạng đã qua sử dụng, trầy nhẹ ở góc',
    'Tình trạng: mới 99%, đủ hộp',
    'End 21h',
  ].join('\n');
  assert.deepEqual(conditionsOf(text), ['Mới 99%, đủ hộp', 'Đã qua sử dụng, trầy nhẹ ở góc']);
  assert.equal(conditionOf(text), 'Mới 99%, đủ hộp | Đã qua sử dụng, trầy nhẹ ở góc');
});

test('a long condition is kept whole and cut before session info', () => {
  const long = 'mới 95%, ' + 'trầy xước nhẹ quanh viền máy, '.repeat(5) + 'còn bảo hành';
  assert.equal(conditionsOf(`Tình trạng: ${long}`).length, 1);
  assert.ok(conditionsOf(`Tình trạng: ${long}`)[0].length > 100);
  assert.deepEqual(conditionsOf('Tình trạng: mới 99%, bước giá 10k, end 21h'), ['Mới 99%']);
});

test('the standard disclaimer after the condition is dropped and the preliminary condition list is read', () => {
  const text = [
    'Đấu giá máy hút bụi',
    'Tình trạng: hàng nhật có bảo hành hư gãy do vận chuyển. Đồ đạc như hình nha. Tình trạng sơ bộ (có thể thiếu hoặc sai một số chi tiết, nếu thiếu hoặc sai bên tổ chức đấu giá phải có trách nhiệm bù đắp hợp lí hoặc thu hồi hàng hóa):',
    '- Xác như Ảnh',
    'Khởi điểm: 300K. Bước giá tối thiểu 50k',
  ].join('\n');
  assert.deepEqual(conditionsOf(text), ['Hàng nhật', 'Xác như Ảnh']);
  const several = 'Tình trạng sơ bộ (có thể thiếu hoặc sai):\n- Móp nhẹ\n• Mất remote\nKhởi điểm 100k';
  assert.deepEqual(conditionsOf(several), ['Móp nhẹ', 'Mất remote']);
  assert.deepEqual(conditionsOf('Tình trạng sơ bộ: trầy nhẹ'), ['Trầy nhẹ']);
});

test('auction rules listed after the condition are not read as condition', () => {
  const rules =
    'Sau khi hết giờ có tối đa 5p59s tỉa. Mn được tỉa vô hạn đến khi không ai đấu trong 5p59s tỉa (nghĩa là các cmt phải cách nhau từ 1 - 5p, cách nhau 6p trở lên sẽ chốt cho người trước).';
  const asBullets = ['Tình trạng sơ bộ (có thể thiếu hoặc sai):', '- Xác như Ảnh', '- Khởi điểm: 300K', `- ${rules}`].join('\n');
  assert.deepEqual(conditionsOf(asBullets), ['Xác như Ảnh']);
  const sameLine = ['Tình trạng: hàng nhật', `- ${rules}`, '- Bước giá 50k'].join('\n');
  assert.deepEqual(conditionsOf(sameLine), ['Hàng nhật']);
  assert.deepEqual(conditionsOf(`Tình trạng: hàng nhật ${rules}`), ['Hàng nhật']);
  assert.deepEqual(conditionsOf(`Tình trạng sơ bộ:\n- Xác như Ảnh\n${rules}`), ['Xác như Ảnh']);
  assert.deepEqual(conditionsOf('Tình trạng sơ bộ:\n- Móp nhẹ\n- Ship toàn quốc'), ['Móp nhẹ']);
});

test('a wording that is already part of a labelled condition is not listed twice', () => {
  assert.deepEqual(conditionsOf('Tình trạng: like new fullbox\nHàng like new nhé'), ['Like new fullbox']);
  assert.deepEqual(conditionsOf('Máy mới 99%, tặng kèm sạc, hàng cũ trầy nhẹ'), ['Mới 99%', 'Hàng cũ']);
});

test('condition is read from the labelled line or from common wording', () => {
  const cases = {
    'Bid đèn bàn\nTình trạng: mới 99%, đủ hộp\nEnd 21h': 'Mới 99%, đủ hộp',
    'Bid đèn bàn\nTT: like new\nEnd 21h': 'Like new',
    'Đấu giá áo khoác Uniqlo size M, new 100% tag đầy đủ, khởi điểm 100k': 'New 100%',
    'Đấu giá loa JBL đã qua sử dụng, còn tốt\nEnd 21h': 'Đã qua sử dụng',
    'Đấu giá\nGiá khởi điểm: 100k\nEnd 22h': '',
  };
  Object.entries(cases).forEach(([text, expected]) => assert.equal(conditionOf(text), expected, text));
});

test('parseAuctionPost and reparseFromSample carry the condition', () => {
  const text = 'Đấu giá\nĐèn bàn Pixar\nTình trạng: mới 95%\nEnd 21h';
  assert.equal(parseAuctionPost(text, REFERENCE).condition, 'Mới 95%');
  assert.equal(reparseFromSample({ postId: '1', text }).condition, 'Mới 95%');
});

test('a truncated record still shows the condition found in the visible part', () => {
  const draft = reparseFromSample({ postId: '1', truncated: true, text: 'Đấu giá\nTình trạng: cũ, trầy nhẹ' });
  assert.equal(draft.condition, 'Cũ, trầy nhẹ');
});

const { scrapedFacts } = require('../auction-records.js');

test('scrapedFacts lists what could be read from a post that is missing other info', () => {
  const text = 'Đấu giá\nĐèn bàn Pixar\nTình trạng: mới 95%\nGiá khởi điểm 100k\nEnd 21h 2/11';
  const facts = scrapedFacts({ postId: '1', authorName: 'An', groupName: 'Nhóm A', truncated: true }, text, REFERENCE);
  assert.equal(facts.product, 'Đèn bàn Pixar');
  assert.equal(facts.isProductProvisional, true);
  assert.deepEqual(facts.conditions, ['Mới 95%']);
  assert.equal(facts.startPrice, 100000);
  assert.ok(facts.deadlineAt > 0);
  assert.equal(facts.authorName, 'An');
});

test('scrapedFacts prefers the stored record over a fresh read and skips what is unknown', () => {
  const facts = scrapedFacts(
    { postId: '1', product: 'Gậy aba', highestBid: 50000, bidCount: 2, lots: { 1: { title: 'a' }, 2: { title: 'b' } }, boughtOut: true },
    'Đấu giá\nBid khác\n',
    REFERENCE
  );
  assert.equal(facts.product, 'Gậy aba');
  assert.equal(facts.isProductProvisional, false);
  assert.equal(facts.price, 50000);
  assert.equal(facts.lotCount, 2);
  assert.equal(facts.boughtOut, true);
  assert.equal(facts.deadlineAt, null);
  assert.deepEqual(facts.conditions, []);
});

const RULES_HEAD = [
  'Đấu giá nè (ĐÃ ĐƯỢC AD CẤP PHÉP).',
  'VUI LÒNG ĐỌC KĨ LUẬT VÀ MÔ TẢ SẢN PHẨM, VI PHẠM SẼ BỊ XỬ PHẠT VÀ KICK KHÔNG THƯƠNG TIẾC NÈ',
  '(Nhà em cam kết KHÔNG ĐÔN GIÁ. ACE may mắn trúng được thì do ACE.',
  'Nhà em cũng cam kết giao hàng đúng hẹn và hỗ trợ khách hàng khi có thắc mắc và sự cố.',
  '* Chỉ chốt đơn theo comment đấu giá ở phần comment, không chốt trong tin nhắn.',
].join('\n');

test('a post that opens with rules and greetings does not take them as the product name', () => {
  assert.equal(productName(RULES_HEAD), '');
  const draft = scrapedFacts({ postId: '1', truncated: true }, RULES_HEAD, REFERENCE);
  assert.equal(draft.product, '');
  const full = `${RULES_HEAD}\nTên sản phẩm: gao Shark\nTình trạng: Hàng Nhật có bảo hành hư gãy do vận chuyển.\nKhởi điểm: 0đ. Bước giá tối thiểu 50k.`;
  assert.equal(productName(full), 'Gao Shark');
  assert.equal(productName('Đấu giá nè\nBàn phím cơ Keychron K2\nEnd 22h'), 'Bàn phím cơ Keychron K2');
});

const { compareByDeadline, isInGracePeriod } = require('../auction-records.js');

test('a post that ended less than 30 minutes ago stays among the running ones, oldest deadline first', () => {
  const now = 1_000_000_000;
  const MIN = 60 * 1000;
  const justEnded = { key: 'a', deadlineAt: now - 10 * MIN, updatedAt: 1 };
  const running = { key: 'b', deadlineAt: now + 60 * MIN, updatedAt: 1 };
  const noDeadline = { key: 'c', updatedAt: 1 };
  const longEnded = { key: 'd', deadlineAt: now - 31 * MIN, updatedAt: 1 };
  const soldJustNow = { key: 'e', deadlineAt: now - 5 * MIN, boughtOut: true, updatedAt: 1 };
  const order = [longEnded, soldJustNow, running, noDeadline, justEnded].sort(compareByDeadline(now)).map((r) => r.key);
  assert.deepEqual(order, ['a', 'b', 'c', 'e', 'd']);
  assert.equal(isInGracePeriod(justEnded, now), true);
  assert.equal(isInGracePeriod(longEnded, now), false);
  assert.equal(isInGracePeriod(soldJustNow, now), false);
  assert.equal(isInGracePeriod(running, now), false);
});

test('reads a post whose labels and values sit on separate lines (label, then ": value")', () => {
  const text = [
    'ĐẤU GIÁ ',
    ' : DX land Mage Red verison -Kiramager',
    'Tình trạng no box là sản phẩm lẻ không có box',
    'Bước Giá ',
    ': 50k',
    'MUA ĐỨT : ib',
    'Thời Gian Kết Thúc ',
    ': 22h ngày 18/11/2026 bid tỉa 5p',
    'Phí Ship người Win Bid chịu',
  ].join('\n');
  const reference = new Date('2026-11-16T10:00:00+07:00').getTime();
  const post = parseAuctionPost(text, reference);

  assert.equal(isAuctionPost(text), true);
  assert.equal(post.product, 'DX land Mage Red verison -Kiramager');
  assert.equal(post.deadline.at, new Date('2026-11-18T22:00:00+07:00').getTime());
  assert.equal(post.deadline.approximate, false);
  assert.equal(post.buyNowPrice, null);
});

test('reads a dash-bulleted bid post that writes the deadline without a year', () => {
  const text = [
    'ĐẤU GIÁ #BID',
    '-Sản phẩm: khải hồn đế hoàng kèm 2 rồng vàng',
    '-Khởi điểm: 100k',
    '-Bước Giá: 30,40,50k trở lên',
    '-Mua đứt: thương lượng thêm',
    '-Thời Gian Kết Thúc: 22h ngày 21/11',
  ].join('\n');
  const post = parseAuctionPost(text, new Date('2026-11-20T10:00:00+07:00').getTime());

  assert.equal(post.product, 'Khải hồn đế hoàng kèm 2 rồng vàng');
  assert.equal(post.startPrice, 100000);
  assert.equal(post.deadline.at, new Date('2026-11-21T22:00:00+07:00').getTime());
  assert.equal(post.buyNowPrice, null);
});

test('productName strips a product label that follows an auction tag on the same line', () => {
  const { productName } = require('../auction-records.js');

  assert.equal(productName('[ĐẤU GIÁ] Tên SP: Máy ảnh Sony A7 III body\nGiá khởi điểm: 15tr'), 'Máy ảnh Sony A7 III body');
  assert.equal(productName('Bid #12 Sản phẩm: Loa JBL\nstart 500k'), 'Loa JBL');
});

test('isGenericGroupName recognises Facebook headings that are not a group name', () => {
  const { isGenericGroupName } = require('../auction-records.js');

  assert.equal(isGenericGroupName('Trang chủ'), true);
  assert.equal(isGenericGroupName('  trang chu '), true);
  assert.equal(isGenericGroupName('Home'), true);
  assert.equal(isGenericGroupName('Thông báo'), true);
  assert.equal(isGenericGroupName(''), true);
  assert.equal(isGenericGroupName(undefined), true);
  assert.equal(isGenericGroupName('Hội máy ảnh cũ'), false);
  assert.equal(isGenericGroupName('Nhóm Mua Bán Đồ Cũ'), false);
});

test('pickGroupName skips generic headings and falls back to the page title', () => {
  const { pickGroupName } = require('../auction-records.js');

  assert.equal(pickGroupName({ headings: ['Trang chủ', '  Hội máy   ảnh cũ '] }), 'Hội máy ảnh cũ');
  assert.equal(pickGroupName({ headings: ['Trang chủ'], title: '(3) Hội máy ảnh cũ | Facebook' }), 'Hội máy ảnh cũ');
  assert.equal(pickGroupName({ headings: [], title: 'Đồ sưu tầm - Facebook' }), 'Đồ sưu tầm');
  assert.equal(pickGroupName({ headings: ['Trang chủ'], title: 'Facebook' }), '');
  assert.equal(pickGroupName({ headings: ['Trang chủ'], title: '(12) Facebook' }), '');
  assert.equal(pickGroupName({ headings: [], title: '' }), '');
  assert.equal(pickGroupName({}), '');
});

test('repairGroupNames replaces generic stored names with the best known name of the same group', () => {
  const { repairGroupNames } = require('../auction-records.js');
  const records = [
    { key: 'a:1', groupKey: 'a', groupName: 'Trang chủ' },
    { key: 'a:2', groupKey: 'a', groupName: 'Hội máy ảnh cũ' },
    { key: 'a:3', groupKey: 'a', groupName: '' },
    { key: 'b:1', groupKey: 'b', groupName: 'Trang chủ' },
    { key: 'c:1', groupKey: 'c', groupName: 'Đồ sưu tầm' },
  ];
  const repaired = repairGroupNames(records);

  assert.deepEqual(repaired.map((item) => item.groupName), ['Hội máy ảnh cũ', 'Hội máy ảnh cũ', 'Hội máy ảnh cũ', '', 'Đồ sưu tầm']);
  assert.equal(records[0].groupName, 'Trang chủ');
});

test('pickPostImage takes the largest real photo and skips avatars, emoji and tiny icons', () => {
  const { pickPostImage } = require('../auction-records.js');
  const photo = (src, width, height) => ({ src, width, height });
  const images = [
    photo('https://scontent.fbcdn.net/avatar.jpg', 40, 40),
    photo('https://static.xx.fbcdn.net/images/emoji.php/v9/x.png', 18, 18),
    photo('https://scontent.fbcdn.net/small.jpg', 200, 150),
    photo('https://scontent.fbcdn.net/big.jpg', 500, 400),
    photo('data:image/gif;base64,AAAA', 600, 600),
    photo('http://insecure.example/x.jpg', 700, 700),
  ];

  assert.equal(pickPostImage(images), 'https://scontent.fbcdn.net/big.jpg');
});

test('pickPostImage returns an empty string when the post has no usable photo', () => {
  const { pickPostImage } = require('../auction-records.js');

  assert.equal(pickPostImage([]), '');
  assert.equal(pickPostImage([{ src: 'https://scontent.fbcdn.net/a.jpg', width: 50, height: 50 }]), '');
  assert.equal(pickPostImage(undefined), '');
});

test('pickPostImages keeps every photo of the post in order, without duplicates, avatars or emoji', () => {
  const { pickPostImages } = require('../auction-records.js');
  const photo = (src, width, height) => ({ src, width, height });
  const images = [
    photo('https://scontent.fbcdn.net/1.jpg', 500, 400),
    photo('https://scontent.fbcdn.net/avatar.jpg', 40, 40),
    photo('https://static.xx.fbcdn.net/images/emoji.php/v9/x.png', 90, 90),
    photo('https://scontent.fbcdn.net/2.jpg', 100, 100),
    photo('https://scontent.fbcdn.net/1.jpg', 500, 400),
    photo('data:image/gif;base64,AAAA', 600, 600),
    photo('https://scontent.fbcdn.net/3.jpg', 160, 120),
  ];

  assert.deepEqual(pickPostImages(images), [
    'https://scontent.fbcdn.net/1.jpg',
    'https://scontent.fbcdn.net/2.jpg',
    'https://scontent.fbcdn.net/3.jpg',
  ]);
  assert.deepEqual(pickPostImages(undefined), []);
});

test('parseMoreImages reads the "+N" badge on the last tile of a photo grid', () => {
  const { parseMoreImages } = require('../auction-records.js');

  assert.equal(parseMoreImages('+7'), 7);
  assert.equal(parseMoreImages(' + 12 '), 12);
  assert.equal(parseMoreImages('+7 bình luận'), 0);
  assert.equal(parseMoreImages('7'), 0);
  assert.equal(parseMoreImages(''), 0);
});

test('mergeImages prefers the newest photo list unless it shows fewer photos than before', () => {
  const { mergeImages } = require('../auction-records.js');
  const old = { imageUrls: ['https://a/1-old.jpg', 'https://a/2-old.jpg'], moreImageCount: 3 };

  assert.deepEqual(mergeImages(old, { imageUrls: ['https://a/1.jpg', 'https://a/2.jpg'], moreImageCount: 3 }), {
    imageUrls: ['https://a/1.jpg', 'https://a/2.jpg'],
    moreImageCount: 3,
  });
  assert.deepEqual(mergeImages(old, { imageUrls: ['https://a/1.jpg'], moreImageCount: 0 }), old);
  assert.deepEqual(mergeImages(old, {}), old);
  assert.deepEqual(mergeImages(undefined, { imageUrls: ['https://a/1.jpg'] }), { imageUrls: ['https://a/1.jpg'], moreImageCount: 0 });
  assert.deepEqual(mergeImages(undefined, undefined), { imageUrls: [], moreImageCount: 0 });
});

test('postImagesOf falls back to the single lead photo of records saved before galleries existed', () => {
  const { postImagesOf } = require('../auction-records.js');

  assert.deepEqual(postImagesOf({ imageUrls: ['https://a/1.jpg', 'https://a/2.jpg'], imageUrl: 'https://a/2.jpg' }), ['https://a/1.jpg', 'https://a/2.jpg']);
  assert.deepEqual(postImagesOf({ imageUrl: 'https://a/1.jpg' }), ['https://a/1.jpg']);
  assert.deepEqual(postImagesOf({}), []);
});

test('parseAuctionPost reads the bid step written in the usual ways', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  assert.equal(step('Bid máy ảnh\nBước giá: 20k'), 20000);
  assert.equal(step('Bid máy ảnh\nBước nhảy 50.000đ'), 50000);
  assert.equal(step('Auction\nstart 500k step 100k'), 100000);
  assert.equal(step('Giá khởi điểm 15tr, bước 200k'), 200000);
  assert.equal(step('Bid\nbước nhảy: 1tr'), 1000000);
  assert.equal(step('Bid\nBước giá +20k'), 20000);
  assert.equal(step('Bid\nMỗi lần tăng tối thiểu 20k'), 20000);
  assert.equal(step('Bid\nBG: 30k'), 30000);
});

test('parseAuctionPost reads the bid step behind a qualifier or written as a sequence', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  assert.equal(step('Khởi điểm: 0đ. Bước giá tối thiểu 50k.'), 50000);
  assert.equal(step('Khởi điểm: 500k . Bước giá tối thiểu 30k .'), 30000);
  assert.equal(step('Bid\nBước giá ít nhất 20k'), 20000);
  assert.equal(step('Bid\n-Bước nhảy: chia hết cho 10k'), 10000);
  assert.equal(step('Bid\n-Bước nhảy: chia hết cho 10'), 10000);
  assert.equal(step('Bid\nBước nhảy : 10,20,30....'), 10000);
  assert.equal(step('Bid\nBước nhảy: ,20,30…'), 10000);
  assert.equal(step('Khởi điểm :0đ\nBước giá \n : bước nhảy 10,20\nMua đứt : inbox'), 10000);
  assert.equal(step('Bid\nBước nhảy 100,200,300'), 100000);
  assert.equal(step('Bid\nBước giá 1,500,000đ'), 1500000);
  assert.equal(step('Bid\nBước giá 1,5tr'), 1500000);
  assert.equal(step('Bid\nBước giá 1,25'), 1250000);
});

test('parseAuctionPost reads a list of allowed bids as the gap between them, never as one glued number', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  ['5,10,15,20', '5, 10, 15, 20...', '5.10.15.20', '5-10-15-20', '5 - 10 - 15 - 20', '5/10/15/20', '5;10;15;20',
    '5->10->15->20', '5 10 15 20', '5,10,15,20k', '5k,10k,15k,20k', '5,10,15,20 nghìn', '5.10.15.20đ']
    .forEach((list) => assert.equal(step(`Bid\nBước nhảy: ${list}`), 5000, list));
  assert.equal(step('Bid\nBước giá 1tr,2tr,3tr'), 1000000);
  assert.equal(step('Bid\nBG 50,100,150'), 50000);
});

test('parseAuctionPost reads a divisibility or rounding rule as the bid step', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  assert.equal(step('Bid\nBước giá: chia hết cho 10'), 10000);
  assert.equal(step('Bid\nGiá chia hết cho 10k'), 10000);
  assert.equal(step('Bid\nTrả giá chia hết cho 10 nhé'), 10000);
  assert.equal(step('Bid\nBước giá: chia tròn 10k'), 10000);
  assert.equal(step('Bid\nBước giá chia tròn chục'), 10000);
  assert.equal(step('Bid\nRa giá chẵn chục'), 10000);
  assert.equal(step('Bid\nBước nhảy: tròn trăm'), 100000);
  assert.equal(step('Bid\nBước giá từ 30k'), 30000);
  assert.equal(step('Bid\nMỗi lần tối thiểu 30k'), 30000);
  assert.equal(step('Bid\nMỗi lần trả thêm ít nhất 20k'), 20000);
});

test('the explicit minimum step wins over a divisibility rule written next to it', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  assert.equal(step('Bid\nBước giá: 20k trở lên (chia hết cho 10)'), 20000);
  assert.equal(step('Bid\nChia hết cho 10k\nBước giá tối thiểu 50k'), 50000);
  assert.equal(step('Bid\nChia tròn chục\nBước nhảy 30k'), 30000);
});

test('rounding words that are not about the bid are not read as a step', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  assert.equal(step('Bid\nGiá trị tròn chục triệu'), null);
  assert.equal(step('Bid\nĐồng hồ mặt tròn, chục năm tuổi'), null);
  assert.equal(step('Bid\nMỗi lần 1 người'), null);
});

test('parseAuctionPost does not read unrelated numbers after the step as a list', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  assert.equal(step('Bid\nBước giá 20k 21h kết thúc'), 20000);
  assert.equal(step('Bid\nBước giá 50k 10/12 chốt'), 50000);
  assert.equal(step('Bid\nBước giá 1.500.000đ'), 1500000);
  assert.equal(step('Bid\nBước nhảy 5,10,20,50'), null);
  assert.equal(step('Gần cuối giờ sẽ có giảm bước nhảy xuống 1k\nBước nhảy: 5k và chia hết 5k'), 5000);
});

test('parseAuctionPost does not mistake a numbered step or a missing step for a bid step', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const step = (text) => parseAuctionPost(text, REFERENCE).stepPrice;

  assert.equal(step('Bid máy ảnh\nBước 1: chuẩn bị tiền\nBước 2: chuyển khoản'), null);
  assert.equal(step('Bid máy ảnh\nGiá khởi điểm 15tr'), null);
  assert.equal(step(''), null);
});

test('the bid step does not disturb the start price and vice versa', () => {
  const { parseAuctionPost } = require('../auction-records.js');
  const parsed = parseAuctionPost('Bid Sony\nGiá khởi điểm 15tr\nBước giá 200k\nKết thúc 21h30 2/11', REFERENCE);

  assert.equal(parsed.startPrice, 15000000);
  assert.equal(parsed.stepPrice, 200000);
});

test('stepPrice flows through merging, re-reading saved samples, manual input and scraped facts', () => {
  const { dedupeRecords, reparseFromSample, applyManual, scrapedFacts } = require('../auction-records.js');
  const base = { key: 'g:1', groupKey: 'g', postId: '1', url: 'https://www.facebook.com/groups/g/posts/1/', textKey: 'abc', textLength: 10, updatedAt: 1 };

  const merged = dedupeRecords({
    'g:1': { ...base, stepPrice: 20000 },
    'g:tabc': { ...base, key: 'g:tabc', postId: '', textLength: 5, stepPrice: null },
  });
  assert.equal(Object.values(merged)[0].stepPrice, 20000);

  const reparsed = reparseFromSample({ ...base, stepPrice: null }, { text: 'Bid Sony\nBước giá 50k\nKết thúc 21h30 2/11', capturedAt: REFERENCE, unreadComments: [] });
  assert.equal(reparsed.stepPrice, 50000);
  assert.equal(reparseFromSample({ ...base, stepPrice: 10000 }, { text: 'Bid Sony\nBước giá 50k', capturedAt: REFERENCE, unreadComments: [] }).stepPrice, 10000);

  assert.equal(applyManual({ ...base, stepPrice: 10000, manual: { stepPrice: 30000 } }).stepPrice, 30000);
  assert.equal(scrapedFacts({ ...base, stepPrice: 20000 }, 'Bid').stepPrice, 20000);
  assert.equal(scrapedFacts(base, 'Bid Sony\nBước giá 50k', REFERENCE).stepPrice, 50000);
});

test('pickBidder keeps the higher bid, keeps the first of equal bids, and ignores missing bidders', () => {
  const { pickBidder } = require('../auction-records.js');
  const an = { name: 'An', profileUrl: 'https://www.facebook.com/an', amount: 100000 };
  const binh = { name: 'Bình', profileUrl: 'https://www.facebook.com/binh', amount: 150000 };
  const cuong = { name: 'Cường', profileUrl: 'https://www.facebook.com/cuong', amount: 100000 };

  assert.equal(pickBidder(an, binh), binh);
  assert.equal(pickBidder(binh, an), binh);
  assert.equal(pickBidder(an, cuong), an);
  assert.equal(pickBidder(undefined, an), an);
  assert.equal(pickBidder(an, null), an);
  assert.equal(pickBidder(null, undefined), null);
});

test('combining duplicate records keeps the highest bidder', () => {
  const { dedupeRecords } = require('../auction-records.js');
  const base = { groupKey: 'g', textKey: 'abc', textLength: 10, updatedAt: 1, url: 'https://www.facebook.com/x' };
  const low = { name: 'An', profileUrl: 'https://www.facebook.com/an', amount: 100000 };
  const high = { name: 'Bình', profileUrl: 'https://www.facebook.com/binh', amount: 150000 };
  const merged = Object.values(
    dedupeRecords({ 'g:1': { ...base, key: 'g:1', postId: '1', highestBidder: low }, 'g:tabc': { ...base, key: 'g:tabc', postId: '', highestBidder: high } })
  )[0];

  assert.equal(merged.highestBidder.name, 'Bình');
});

test('labels on one line with values below ("Khởi điểm - Bước nhảy - Thời gian") are read by column', () => {
  const zeno = parseAuctionPost(
    'ĐẤU GIÁ\n Mô tả sản phẩm : Zeno + Trunk nhồi bông\n Khởi điểm - Bước Nhảy - Thời Gian\n190k - từ 10k - 21h 5/11/2024\n+ BANK FULL',
    REFERENCE
  );
  assert.equal(zeno.product, 'Zeno + Trunk nhồi bông');
  assert.equal(zeno.startPrice, 190000);
  assert.equal(zeno.stepPrice, 10000);
  assert.equal(zeno.deadline.at, at(2024, 11, 5, 21));

  const bare = parseAuctionPost('ĐẤU GIÁ\nSản phẩm: Broly\nKhởi điểm bước nhảy bid win\n100 - 10 - 400\nKết thúc: 23h ngày 5/11/2024', REFERENCE);
  assert.deepEqual([bare.startPrice, bare.stepPrice, bare.buyNowPrice], [100000, 10000, 400000]);
  assert.equal(bare.deadline.at, at(2024, 11, 5, 23));

  const extra = parseAuctionPost(' Giá khởi điểm - bước nhảy - bid win:\n130k-10k-20k trở lên - 300k bank full freeship\n Thời gian: 21h ngày 5/11/2024 tỉa 5p', REFERENCE);
  assert.deepEqual([extra.startPrice, extra.stepPrice, extra.buyNowPrice], [130000, 10000, 300000]);
  assert.equal(extra.deadline.at, at(2024, 11, 5, 21));
});

test('"Thời gian: 21h ngày 5/11" is a deadline when no end keyword is present', () => {
  assert.equal(parseDeadline('Thời gian: 21h ngày 5/11/2024 tỉa 5p vô hạn', REFERENCE).at, at(2024, 11, 5, 21));
  assert.equal(parseDeadline('Thời gian bảo hành 3 tháng\nKết thúc 22h 6/11/2024', REFERENCE).at, at(2024, 11, 6, 22));
});

const { tidyPostText } = require('../auction-core.js');
const RULES_POST = [
  'ĐẤU GIÁ',
  'Nếu sản phẩm không đúng mô tả, thì sẽ bù đắp hợp lý hoặc thu hồi sản phẩm. Giao hàng trong vòng 24h từ khi thanh toán.',
  '- Dx cung kiếm',
  'Gao',
  '- Hàng Nhật, cung hỏng âm',
  'Khá đẹp',
  '- Khởi điểm: 300k',
  '- Bước giá tối thiểu: 50k',
  '- Mua đứt: 1300k',
  '- Kết thúc: 21h00 ngày 14.12.2026',
  '- Giao dịch: ship COD, chuyển khoản.',
].join('\n');

test('a post opening with the house rules takes its name and condition from the bullets below', () => {
  assert.equal(productName(RULES_POST), 'Dx cung kiếm Gao');
  assert.deepEqual(conditionsOf(RULES_POST), ['Hàng Nhật, cung hỏng âm Khá đẹp']);
});

test('tidyPostText drops the collapse button and the repeated copy, even a cut one', () => {
  const doubled = `${RULES_POST} Ẩn bớt\n${RULES_POST} Ẩn bớt`;
  assert.equal(tidyPostText(doubled), RULES_POST);
  assert.equal(tidyPostText(doubled.normalize('NFD')), RULES_POST.normalize('NFD'));
  assert.equal(tidyPostText(doubled.slice(0, RULES_POST.length + 150)), RULES_POST);
});

test('tidyPostText leaves other posts untouched', () => {
  for (const text of ['', 'Gao \n 100k ', 'Bid\nGao cọp\nBid\nGao gấu']) assert.equal(tidyPostText(text), text);
});

test('reparseFromSample cleans a post stored twice over', () => {
  const text = `${RULES_POST} Ẩn bớt\n${RULES_POST} Ẩn bớt`;
  const record = { key: 'g:rules', firstSeenAt: REFERENCE, text, textLength: text.length, product: 'Nếu sản phẩm', condition: '' };
  const result = reparseFromSample(record, undefined);
  assert.equal(result.text, RULES_POST);
  assert.equal(result.product, 'Dx cung kiếm Gao');
  assert.equal(result.startPrice, 300000);
});
