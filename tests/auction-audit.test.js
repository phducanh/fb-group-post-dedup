'use strict';

// Các ca đọc sai / nhận nhầm tìm được khi rà dữ liệu thật của các nhóm (12/2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../auction-records.js');

const REFERENCE = new Date(2026, 11, 5, 10, 0).getTime();
const at = (month, day, hour, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();
const parse = (text) => core.parseAuctionPost(text, REFERENCE);
// Giống điều kiện auction.js dùng để nhận một bài.
const isRecorded = (text) => core.isAuctionPost(text) || Boolean(core.parseDeadline(text, REFERENCE));

const HEADER = 'Giá khởi điểm - Bước nhảy - Thời gian kết thúc :';
const HEADER_WITH_WIN = 'Giá khởi điểm - Bước nhảy - bid win - Thời gian kết thúc :';

const PRICE_CASES = [
  ['step list is not a decimal', `${HEADER}\n(50k - 10,20,... trở lên - 22h30 ngày 07/12/2026). ( +5p )`, 50000, 10000],
  ['step list after the label', 'Khởi điểm: 0k cả 2\nBước nhảy:10,20k,50k', 0, 10000],
  ['bid win column left empty', `${HEADER_WITH_WIN}\n( 180k-10k trở lên - 22h 07/12/2026 END +5p )`, 180000, 10000],
  ['bid win column left empty, zero start', `${HEADER_WITH_WIN}\n(0 - 20k trở lên -22h30 tối ngày 5/12/2026 )`, 0, 20000],
  ['comma between the columns', `${HEADER}\n( 500 , 50+... - 22:30 ngày 6/12/2026 + tỉa 5p )`, 500000, 50000],
  ['values on the label line', 'Khởi điểm - Bước Giá: 500k - bước giá chia hết cho 10', 500000, 10000],
  ['values on the label line, step list', 'Giá khởi điểm - Bước nhảy 50k - 10,20,30k..', 50000, 10000],
  ['values wrapped onto two lines', 'Giá khởi điểm - Bước nhảy - Kết thúc:\n200-20\ntrở lên -22h30 ngày 6/12/2026', 200000, 20000],
  ['note between label and price', 'Khởi Điểm : ( ko đấu lại giá kđ) 100k\nBước Nhảy : 10k', 100000, 10000],
  ['same start for every slot', 'Giá khởi điểm: mỗi slot 20\nBước nhảy: 10k', 20000, 10000],
];

PRICE_CASES.forEach(([name, text, startPrice, stepPrice]) => {
  test(`prices: ${name}`, () => {
    const parsed = parse(text);
    assert.equal(parsed.startPrice, startPrice);
    assert.equal(parsed.stepPrice, stepPrice);
  });
});

test('deadline: "Tg đến" is a deadline label', () => {
  assert.equal(core.parseDeadline('Tg đến 22h ngày 6/12', REFERENCE).at, at(12, 6, 22));
});

test('deadline: a dotted date still counts next to a time or "ngày"', () => {
  assert.equal(core.parseDeadline('Kết thúc 21h 6.12', REFERENCE).at, at(12, 6, 21));
  assert.equal(core.parseDeadline('Kết thúc ngày 6.12', REFERENCE).at, at(12, 6, 23, 59));
});

const NOT_AUCTIONS = [
  ['"phiên bản" is a version', 'Nóng lạnh phiên bản thái dúi\nKo trầy k lỗi kèm 1 đạn dx 600'],
  ['"phiền" is not "phiên"', 'Phiền m.n xíu\nBồ tui thích gaim thì tui nên tặng cgi'],
  ['"đg về" means arriving', 'Bay force mod sạc dây csm bl 800k\nNợ ảnh dây csm\nHàng đg về'],
  ['complaint about bid breakers', 'Lomdom phá bid khóa tcn nt ko đc'],
  ['complaint about the bid post', 'Nhân ngày bị meta đánh gậy bài bid với sủi bid thì lên hàng ak\nGiá trong ảnh'],
  ['member name containing Step', 'Chào mừng các thành viên mới!\nQuy Step, Phương Pham'],
  ['"legend" does not contain "end"', 'Tìm kaixa legend khu vực hcm được giá lấy luôn hôm nay'],
  ['a price after "chốt" is not a date', '- Kong xanh JAV 1 bên chốt nách in 3D 1.3\n- Sư JAV nhiều lỗi 450'],
  ['soul numbers are not a date', 'có trầy ố theo thời gian. có soul. 1.2.3.4.6.7 vs gt'],
  ['a long dotted list is not a date', 'theo thời gian. xe 6, 10 vs máy bay 9\nsoul. 6.7.9.10.12 vs gt'],
  ['shop opening hours', 'NHẬN THU MUA - TRAO ĐỔI GUNDAM\nThời gian: 10h - 22h hàng ngày'],
];

NOT_AUCTIONS.forEach(([name, text]) => {
  test(`not an auction: ${name}`, () => {
    assert.equal(isRecorded(text), false);
  });
});

test('still an auction: short-hand wording', () => {
  ['ĐG Figuarts W', '#bid changer bọ', 'Bid đồ linh tinh', 'Phiên 12: Gundam RG', 'start 100k', 'bước 20k'].forEach((text) => {
    assert.equal(core.isAuctionPost(text), true, text);
  });
});

test('"Đoạn chat" is not a group name', () => {
  assert.equal(core.isGenericGroupName('Đoạn chat'), true);
});

const stored = (text, extra) => ({ key: 'g:1', groupKey: 'g', postId: '1', text, textLength: text.length, firstSeenAt: REFERENCE, ...extra });

test('reparse corrects values an older parser misread from the full stored text', () => {
  const text = `Đấu giá\n${HEADER}\n(50k - 10,20,... trở lên - 22h30 ngày 07/12/2026)`;
  const fixed = core.reparseFromSample(stored(text, { stepPrice: 10200000, startPrice: 50000 }));
  assert.equal(fixed.stepPrice, 10000);
  assert.equal(fixed.deadlineAt, at(12, 7, 22, 30));
});

test('reparse keeps stored values when only the head of the post is stored', () => {
  const record = stored('Đấu giá nè', { textLength: 7000, stepPrice: 50000, startPrice: 0 });
  const next = core.reparseFromSample(record);
  assert.equal(next.stepPrice, 50000);
  assert.equal(next.startPrice, 0);
});

const SHOP_HEAD = 'Đấu giá nè (ĐÃ ĐƯỢC AD CẤP PHÉP).\nVUI LÒNG ĐỌC KĨ LUẬT VÀ MÔ TẢ SẢN PHẨM, VI PHẠM SẼ BỊ XỬ PHẠT VÀ KICK\n';
const copy = (postId, body, extra) => {
  const text = `${SHOP_HEAD}${body}`;
  const key = postId ? `g:${postId}` : `g:t${core.textKey(text)}-${core.bodyKey(text)}`;
  return { key, groupKey: 'g', postId, text, textLength: text.length, textKey: core.textKey(text), bodyKey: core.bodyKey(text), ...extra };
};

test('a post without id is not swallowed by another post sharing the same opening', () => {
  const known = copy('100', 'Sản phẩm: Gao Kong');
  const fresh = copy('', 'Sản phẩm: Abaranger robo');
  const result = core.dedupeRecords({ [known.key]: known, [fresh.key]: fresh });
  assert.equal(Object.keys(result).length, 2);
});

test('posts that differ only beyond the stored head stay separate', () => {
  const known = copy('100', 'x', { bodyKey: 'aaa' });
  const fresh = copy('', 'x', { key: 'g:tloose', bodyKey: 'bbb' });
  assert.equal(Object.keys(core.dedupeRecords({ [known.key]: known, [fresh.key]: fresh })).length, 2);
});

test('the id-less copy of the same post is still merged', () => {
  const known = copy('100', 'Sản phẩm: Gao Kong');
  const loose = copy('', 'Sản phẩm: Gao Kong');
  assert.deepEqual(Object.keys(core.dedupeRecords({ [loose.key]: loose, [known.key]: known })), ['g:100']);
});

test('a truncated copy that fits several posts is left alone', () => {
  const first = copy('100', 'Sản phẩm: Gao Kong');
  const second = copy('101', 'Sản phẩm: Abaranger robo');
  const cut = copy('', '… Xem thêm', { truncated: true });
  const result = core.dedupeRecords({ [first.key]: first, [second.key]: second, [cut.key]: cut });
  assert.equal(Object.keys(result).length, 3);
});

test('temporary keys differ for different posts with the same opening', () => {
  assert.notEqual(core.bodyKey(`${SHOP_HEAD}Gao`), core.bodyKey(`${SHOP_HEAD}Abaranger`));
  assert.equal(core.bodyKey(`${SHOP_HEAD}Gao`), core.bodyKey(`${SHOP_HEAD}Gao\nẨn bớt`));
});

test('mergeSkipped keeps one entry per post, drops recorded ones and caps the list', () => {
  const entry = (key, seenAt) => ({ key, preview: key, seenAt });
  const merged = core.mergeSkipped({ a: entry('a', 1), b: entry('b', 2) }, [entry('c', 3), entry('a', 4)], ['b'], 2);
  assert.deepEqual(Object.keys(merged).sort(), ['a', 'c']);
  assert.equal(merged.a.seenAt, 4);
});
