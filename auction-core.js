(function (root) {
  'use strict';

  // Tách bài đấu giá: hạn kết thúc, giá khởi điểm/hiện tại trong bài và giá trả trong comment.
  // Hàm thuần (không đụng DOM) để test được bằng node.

  const DAY_MS = 24 * 60 * 60 * 1000;
  // dd/mm không ghi năm: lùi về năm trước/sang năm sau nếu lệch xa ngày tham chiếu.
  const PAST_TOLERANCE_MS = 60 * DAY_MS;
  const FUTURE_TOLERANCE_MS = 300 * DAY_MS;
  const DEADLINE_WINDOW = 70;
  // Giá không kèm đơn vị dưới ngưỡng này được hiểu là nghìn đồng ("250" = 250k).
  const BARE_THOUSANDS_LIMIT = 10000;
  const MAX_BID_COMMENT_LENGTH = 50;
  const MAX_BID_EXTRA_WORDS = 6;
  // Dưới mức này không phải giá trả thật ("3 cái" bị đọc thành 3.000đ).
  const MIN_BID = 10000;
  // Số trần có phần lẻ dưới ngưỡng này hiểu là triệu ("3.1" = 3,1 triệu).
  const BARE_MILLIONS_LIMIT = 100;
  const TITLE_MAX_LENGTH = 100;
  const LOT_TITLE_MAX_LENGTH = 60;
  // Nhãn suất trong bài nhiều món: "S1", "SP2", "Suất 3", "Slot 1", "Lot 2", "Món 1", "#3".
  // Không dùng "m" (trùng đơn vị triệu: "3m1").
  const LOT_PREFIX = String.raw`(?:suat|slot|lot|mon|sp|so|s|#)`;
  const LOT_IN_COMMENT_PATTERN = new RegExp(
    String.raw`(?:^|[^a-z0-9])${LOT_PREFIX}\s*\.?\s*(\d{1,2})(?!\d)(?!\s*(?:k|tr|trieu|cu|c|m|nghin|ngan|ng|lit|tram)(?![a-z]))`,
    'g'
  );
  const LOT_LINE_PATTERN = new RegExp(String.raw`^\s*${LOT_PREFIX}\s*\.?\s*(\d{1,2})(?!\d)\s*[:.\-)]?\s*`);
  // Bài nhiều món phải có ít nhất chừng này suất (một dòng "S1" lẻ có thể là chuyện khác).
  const MIN_LOTS = 2;
  // Tên sản phẩm: tìm trong vài dòng đầu bài.
  const PRODUCT_MAX_LENGTH = 100;
  const PRODUCT_SEARCH_LINES = 6;
  const PRODUCT_LABEL_PATTERN =
    /^[^a-z0-9]*(ten (san pham|sp|mon|hang)|mo ta (?:san pham|sp)|san pham|mat hang|mon hang|item|product|sp)\s*[:\-=]\s*/;
  // Nhãn đấu giá đầu dòng (bỏ lặp lại cho tới hết): "[ĐẤU GIÁ] Phiên 3 - ...", "Bid #12 ...".
  const PRODUCT_PREFIX_PATTERN =
    /^(?:[^a-z0-9#]+|(?:phien\s+)?(?:dau\s*gia|auction|auc|bidding|bid|dg|thanh ly|pass|sale)(?![a-z])|(?:phien|so|lan|#)\s*\d+(?![\d.,]*\s*(?:k|tr|trieu|cu|m)(?![a-z]))|#[a-z_]+|mo phien(?![a-z])|(?:ne|nhe)(?![a-z]))/;
  // Dòng chỉ có thông tin phiên, không phải tên món.
  const PRODUCT_META_LINE_PATTERN =
    /^(neu|bat ke|giao hang|giao dich|van chuyen|gia han|chi chot|chot don|chu y|vui long|doc ki|nha em|cam ket|cam on|da duoc ad|ad cap phep|gia|buoc|nhay|ket thuc|end|start|deadline|het|chot|luu y|note|ai|ib|inbox|ship|phi|moi|quy dinh|luat|thoi gian|time|kt|stk|tk|lien he|sdt|zalo|cod|bao hanh|tinh trang|mo ta|size|khoi diem|gkd|min|mua ngay|mua dut|dut|bin|hien tai|cao nhat|bank)(?![a-z])/;
  // Phần thông tin phiên viết liền sau tên món trên cùng một dòng.
  const PRODUCT_META_PATTERN =
    /(?:^|[^a-z])(gia khoi diem|gia khoi dau|khoi diem|gkd|gia start|buoc gia|buoc nhay|buoc|nhay|ket thuc|het gio|end|deadline|start|gia mua ngay|mua ngay|mua dut|dau 0|dau gia tu)(?![a-z])/;
  // Tình trạng hàng: dòng có nhãn ("Tình trạng: mới 99%"), không có thì tìm cách ghi quen thuộc.
  const CONDITION_LABEL_PATTERN = /(?:^[^a-z0-9]*(?:tt|do moi|condition)\s*[:\-=]\s*|(?<![a-z0-9])tinh trang(?! so bo)\s*[:\-=]?\s*)/;
  // "Tình trạng sơ bộ (...):" rồi các gạch đầu dòng bên dưới: mỗi gạch là một tình trạng.
  const CONDITION_PRELIMINARY_PATTERN = /tinh trang so bo\s*(?:\([^)]*\))?\s*[:\-=]?\s*/;
  const CONDITION_BULLET_PATTERN = /^[-–—•*+]\s*/;
  // Câu miễn trách nhiệm ghi sau tình trạng ở mọi bài của nhóm: không phải tình trạng của món.
  const CONDITION_BOILERPLATE_PATTERN =
    /(?:co bao hanh hu|hu gay do van chuyen|do dac nhu hinh|tinh trang so bo|\(co the thieu|sau khi het gio|toi da \d+\s*p|(?<![a-z])tia(?![a-z]))/;
  // Mẫu bài mở đầu bằng câu nội quy này ghi các gạch đầu dòng không nhãn: tên món, rồi tình trạng, rồi giá.
  const RULES_TEMPLATE_PATTERN = /^[^a-z0-9]*neu (?:san pham|sp|hang) khong dung mo ta/;
  const CONDITION_WORDING_PATTERN =
    /(?:^|[^a-z0-9])((?:new|moi)\s*\d{2,3}\s*%|like\s*new|likenew|new\s*seal|nguyen\s*seal|sealed|da qua su dung|hang cu|second\s*hand)(?![a-z])/;
  // Đoạn đầu bài đủ ổn định giữa bản bị cắt "Xem thêm" và bản đầy đủ.
  const TEXT_KEY_LENGTH = 80;
  const FNV_OFFSET_BASIS = 0x811c9dc5;
  const FNV_PRIME = 0x01000193;
  // Ảnh có cạnh ngắn dưới mức này (px) là avatar hoặc biểu tượng, không phải ảnh món đồ.
  const IMAGE_MIN_SIDE = 120;
  // Ô ảnh nhỏ trong lưới nhiều ảnh vẫn lớn hơn avatar (40px) nhiều.
  const GALLERY_MIN_SIDE = 80;
  const MAX_POST_IMAGES = 30;
  // Số bài lưu tối đa (chọn ở Cài đặt), áp riêng cho bài đấu giá và bài đăng bán.
  const MAX_POSTS_OPTIONS = Object.freeze([500, 1000, 2000, 5000]);
  const DEFAULT_MAX_POSTS = 2000;
  const MORE_IMAGES_PATTERN = /^\+\s*(\d{1,3})$/;

  // "start", "step", "bước" đứng một mình còn là tên người hay chữ thường ngày: phải có số đi kèm.
  const AUCTION_PATTERN =
    /\b(dau gia|auction|auc|buoc gia|buoc nhay|buoc\s*[:\-=+]?\s*\d+\s*(?:k|tr|trieu|nghin|ngan)|gia khoi (diem|dau)|khoi diem|gkd|bid|dg|phien(?! ban)|(?:start|step)\s*[:\-=+]?\s*\d+[a-z]*|chot phien|ket thuc phien)\b/;
  // Phải xét trên chữ còn dấu: "đg" viết thường là "đang", "phiền" không phải "phiên".
  const LOOKALIKE_WORDS_PATTERN = /(?<!\p{L})(?:đg|[Pp]hiền|PHIỀN)(?!\p{L})/gu;
  // Nhắc tới bid để phàn nàn ("sủi bid", "phá bid", "bài bid bị xoá") chứ không mở phiên.
  const BID_TALK_PATTERN = /\b(sui|pha|bai)\s+bid\b/g;
  // Từ khoá mạnh trước; "kt" còn là viết tắt của "kích thước" nên chỉ dùng khi không có gì khác.
  const DEADLINE_KEYWORDS = [
    /\b(ket thuc|ket phien|dong phien|het phien|het han|het gio|chot phien|chot gia|chot|deadline|ends?|ending|close[sd]?|closing|finish(es)?|thoi gian dau|thoi han)\b/g,
    /\b(kt|time|tg(?=\s*(?:den\b|:)))\b/g,
    // "Thời gian: 21h ngày 5/12" (không ghi "kết thúc"): chỉ dùng khi không có nhãn nào ở trên.
    /\b(thoi gian)\b/g,
  ];
  // Bài ghi các nhãn trên một dòng, giá trị ở dòng dưới theo cùng thứ tự, cách nhau bằng "-":
  // "Khởi điểm - Bước nhảy - Thời gian\n190k - từ 10k - 21h 5/12", "Khởi điểm bước nhảy bid win\n100 - 10 - 400".
  const COLUMN_LABELS = [
    ['start', /(gia khoi diem|khoi diem|gkd)/],
    ['step', /(buoc nhay|buoc gia|nhay gia)/],
    ['buyNow', /(bid win|gia win|mua ngay|mua dut|\bbin\b)/],
    ['deadline', /(thoi gian ket thuc|thoi gian|ket thuc|\bend\b)/],
  ];
  const MIN_COLUMNS = 2;
  // Giữa nhãn và số có thể có ghi chú trong ngoặc hoặc "mỗi slot", "tất cả đều".
  const START_PRICE_PATTERN =
    /(gia khoi diem|khoi diem|gia khoi dau|gkd|gia start|starting bid|starting price|start price|start|gia mo|mo gia|gia goc)\s*[:\-=]?\s*(?:\([^)\n]{0,40}\)\s*[:\-=]?\s*)?(?:(?:moi|tat ca)(?: (?:slot|suat|mon|cai))?(?: deu)?\s*[:\-=]?\s*)?/g;
  // Cả nhãn và giá trên một dòng: "Giá khởi điểm - Bước nhảy: 50k - 10k".
  const INLINE_COLUMNS_PATTERN =
    /^[^a-z0-9]*(?:gia khoi diem|khoi diem|gkd)\s*[-–]\s*(?:buoc nhay|buoc gia|nhay gia)\s*[:=]?\s*(?=\d)/;
  // "10,20" sau nhãn bước giá là hai mức được phép, không phải số thập phân 10,2.
  const STEP_LIST_PATTERN = /^\s*(\d{2,3})\s*k?\s*[,/]\s*(\d{2,3})(?!\d)/;
  const MAX_STEP_LIST_RATIO = 10;
  // Bước giá: cách viết rõ ràng trước ("bước giá", "bước nhảy", "step"...); "bước 200k" ngắn gọn chỉ nhận khi
  // theo sau là số tiền có đơn vị, để "Bước 1: chuẩn bị tiền" không bị đọc thành bước giá.
  // Từ bổ nghĩa giữa nhãn và số: "bước giá tối thiểu 50k", "bước nhảy: chia hết cho 10k".
  const STEP_QUALIFIER = String.raw`(?:(?:toi thieu|it nhat|minimum|min|la|tu|chia (?:het|tron|chan)(?: cho)?)\s*[:\-=]?\s*)?`;
  // "Mỗi lần" chỉ là nhãn bước giá khi đi kèm "tăng" hoặc "tối thiểu/ít nhất" ("mỗi lần 1 người" thì không).
  const STEP_LABEL = String.raw`(buoc gia|buoc nhay|nhay gia|\bnhay|\bstep|min bid|moi lan(?: tang| tra| ra gia| bid| dat)?(?: them)? (?:toi thieu|it nhat)|moi lan tang(?: them)?|tang toi thieu|tang them|\bbg)`;
  // Không có nhãn bước giá nhưng ghi luật chia: "giá chia hết cho 10k", "trả giá chia tròn 10".
  const DIVISIBLE_STEP_PATTERN = /chia (?:het|tron|chan)(?: cho)?\s*[:\-=]?\s*/g;
  // "chia tròn chục", "chẵn chục", "tròn trăm": giá bội số của 10k / 100k ("tròn chục triệu" thì không phải bước giá).
  const ROUND_STEP_PATTERN = /(?:^|[^a-z])(?:chia\s+)?(?:tron|chan)\s+(chuc|tram)(?:\s*(?:k|nghin|ngan))?(?![a-z])(?!\s*(?:trieu|tr|cu|m)(?![a-z]))/;
  const ROUND_STEPS = { chuc: 10000, tram: 100000 };
  const STEP_PRICE_PATTERN = new RegExp(String.raw`${STEP_LABEL}\s*[:\-=+]?\s*${STEP_QUALIFIER}`, 'g');
  const SHORT_STEP_PATTERN = /\bbuoc\s*[:\-=+]?\s*(?=\d[\d.,]*\s*(?:k|tr|trieu|nghin|ngan|d|vnd)\b|\d{4,})/g;
  // Bước giá viết thành dãy giá hợp lệ: "bước nhảy: 5,10,15,20", "10-20-30k", "5k/10k/15k", ",20,30…" = khoảng
  // cách giữa các số. Không được đọc cả dãy thành một số ("5,10,15,20" ≠ 5.101.520đ).
  const SEQUENCE_UNIT = String.raw`(?:k|nghin|ngan|tr|trieu|vnd|d)`;
  const SEQUENCE_ITEM = String.raw`\d{1,4}(?!\d)\s*${SEQUENCE_UNIT}?(?![a-z\d])`;
  const SEQUENCE_SEPARATOR = String.raw`(?:\s*(?:->|=>|[,.;/\-])\s*|\s+)`;
  const STEP_SEQUENCE_PATTERN = new RegExp(
    String.raw`${STEP_LABEL}\s*[:\-=+]?\s*${STEP_QUALIFIER},?\s*(${SEQUENCE_ITEM}(?:${SEQUENCE_SEPARATOR}${SEQUENCE_ITEM})+)`,
    'g'
  );
  // Chỉ đơn vị nghìn/triệu đổi nghĩa dãy; "5,10,15đ" vẫn là nghìn như số trần (dãy tối đa 4 chữ số).
  const SEQUENCE_UNIT_PATTERN = /\d\s*(k|nghin|ngan|tr|trieu)(?![a-z])/;
  // Dãy chỉ hai số dễ nhầm số thập phân ("1,5" = 1,5 triệu) hay giờ/ngày ("20k 21"): chỉ nhận "10,20"
  // (cách nhau dấu phẩy, số đầu >= 10, số sau <= 2 chữ số). Từ ba số trở lên phải là cấp số cộng.
  const MIN_SEQUENCE_START = 10;
  const MAX_SEQUENCE_PAIR_DIGITS = 2;
  const MIN_PROGRESSION_LENGTH = 3;
  const CURRENT_PRICE_PATTERN =
    /(gia hien tai|hien tai|gia cao nhat|cao nhat|top bid|current bid|current price|current|dang o muc|gia dang)\s*[:\-=]?\s*/g;
  const BUY_NOW_PATTERN = /(gia mua ngay|mua ngay|gia mua dut|mua dut|gia dut|\bdut\b|\bbin\b|buy now)\s*[:\-=]?\s*/g;
  // "Đứt" trong comment = có người mua đứt (mua ngay). Câu hỏi kiểu "ai đứt chưa?" thì không tính.
  const BUYOUT_COMMENT_PATTERN = /\b(dut|mua dut|chot dut)\b/;
  const QUESTION_PATTERN = /[?]|\b(chua|khong|ko|sao|nhi|ai)\b/;
  // Người bán ghi trong bài là đã có người mua đứt / đã bán (khác nhãn giá "Đứt: 2tr").
  const POST_SOLD_PATTERN = /\b(da dut|dut roi|da co (nguoi|ng) dut|co (nguoi|ng) dut|da ban|sold out|sold)\b/;

  // số [đơn vị [phần sau [đơn vị phần sau]]]: "350", "350k", "3m1", "3tr100k", "3 triệu 1 trăm".
  const MONEY_PATTERN =
    /(\d+(?:[.,]\d+)*)\s*(?:(trieu|tr|cu|c|m|nghin|ngan|ng|k|lit|tram|vnd|d)(?![a-z])(?:\s*(\d{1,3}|ruoi)(?!\d)\s*(nghin|ngan|k|tram)?(?![a-z]))?)?(?![\d.,]*\d)/g;
  const UNIT_MULTIPLIERS = {
    trieu: 1e6, tr: 1e6, cu: 1e6, c: 1e6, m: 1e6,
    nghin: 1e3, ngan: 1e3, ng: 1e3, k: 1e3,
    lit: 1e5, tram: 1e5,
    vnd: 1, d: 1,
  };
  // Đơn vị lớn cho phép viết phần lẻ ngay sau: "1tr2" = 1,2 triệu, "3m1" = 3,1 triệu,
  // "1m250" = 1,25 triệu, "5 trăm 5" = 550 nghìn.
  const UNITS_WITH_TAIL = new Set(['trieu', 'tr', 'cu', 'c', 'm', 'lit', 'tram']);
  const PHONE_PATTERN = /\d{9,}/;
  // Comment kiểu "+10k" là tăng thêm so với giá trước, không phải giá tuyệt đối.
  const RELATIVE_BID_PATTERN = /^[+]/;
  const NOT_A_BID_PATTERN = /\b(buoc|ship|phi|cod|size|cm|nam|tuoi|sdt|zalo)\b/;

  const TIME_PATTERN =
    /\b(\d{1,2})\s*(?:gio|h|g|:)(?![a-z])(\d{2})?(?![\d/])\s*(?:p|phut)?(?![a-z])\s*(sang|trua|chieu|toi|dem|am|pm)?/;
  const AMPM_PATTERN = /\b(\d{1,2})\s*(am|pm)\b/;
  const DATE_PATTERN = /\b(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?:\s*[/\-.]\s*(\d{2,4}))?(?!\d)/;
  const DATE_WORDS_PATTERN = /\b(?:ngay\s*)?(\d{1,2})\s*thang\s*(\d{1,2})(?:\s*nam\s*(\d{4}))?/;
  // Giờ mở cửa ("10h - 22h hàng ngày") không phải hạn của phiên.
  const OPENING_HOURS_PATTERN = /\b(hang ngay|moi ngay)\b/;
  const WEEKDAY_PATTERN =
    /\b(thu\s*(2|3|4|5|6|7|hai|ba|tu|nam|sau|bay)|t([2-7])|chu nhat|cn|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/;
  const WEEKDAYS = {
    2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6,
    hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6,
    monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 0,
  };
  const RELATIVE_DAYS = [
    [/\b(ngay kia|ngay mot)\b/, 2],
    [/\b(ngay mai|toi mai|sang mai|trua mai|chieu mai|dem mai|mai)\b/, 1],
    [/\b(hom nay|toi nay|dem nay|trua nay|chieu nay|sang nay|today|tonight)\b/, 0],
  ];

  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd');
  }

  function isAuctionPost(text) {
    const cleaned = String(text || '').normalize('NFC').replace(LOOKALIKE_WORDS_PATTERN, ' ');
    return AUCTION_PATTERN.test(normalize(cleaned).replace(BID_TALK_PATTERN, ' '));
  }

  function toNumber(raw) {
    if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) return Number(raw.replace(/[.,]/g, ''));
    return Number(raw.replace(',', '.'));
  }

  function amountFromMatch(match) {
    const [, rawNumber, unit, tail, tailUnit] = match;
    const value = toNumber(rawNumber);
    if (!Number.isFinite(value)) return null;
    if (!unit) {
      if (!Number.isInteger(value)) return value < BARE_MILLIONS_LIMIT ? Math.round(value * 1e6) : null;
      return value < BARE_THOUSANDS_LIMIT ? value * 1e3 : value;
    }

    const multiplier = UNIT_MULTIPLIERS[unit];
    if (!tail) return Math.round(value * multiplier);
    // "3 lít rưỡi" = 3,5 lít, "1tr rưỡi" = 1,5 triệu.
    if (tail === 'ruoi') return UNITS_WITH_TAIL.has(unit) ? Math.round((value + 0.5) * multiplier) : null;
    // "3tr100k", "3 triệu 1 trăm": phần sau có đơn vị riêng thì cộng thẳng.
    if (tailUnit) return Math.round(value * multiplier + Number(tail) * UNIT_MULTIPLIERS[tailUnit]);
    // "1k2" không rõ nghĩa: bỏ.
    if (!UNITS_WITH_TAIL.has(unit)) return null;
    return Math.round((value + Number(`0.${tail}`)) * multiplier);
  }

  // Một số tiền viết kiểu Việt Nam -> đồng. Trả về null nếu không đọc được.
  function parseAmount(text) {
    const match = new RegExp(MONEY_PATTERN.source).exec(normalize(text).trim());
    return match ? amountFromMatch(match) : null;
  }

  function moneyMatches(normalized) {
    return [...normalized.matchAll(MONEY_PATTERN)];
  }

  // Comment trả giá thường rất ngắn: "250k", "theo 300", "1tr2 ạ". Comment dài, có số điện
  // thoại, hay có nhiều hơn một con số thì bỏ qua để không lấy nhầm.
  function parseBid(comment) {
    const normalized = normalize(comment).trim();
    if (!normalized || normalized.length > MAX_BID_COMMENT_LENGTH) return null;
    if (PHONE_PATTERN.test(normalized.replace(/[\s.]/g, ''))) return null;
    if (RELATIVE_BID_PATTERN.test(normalized) || NOT_A_BID_PATTERN.test(normalized)) return null;
    if (QUESTION_PATTERN.test(normalized) && /[?]/.test(normalized)) return null;

    const matches = moneyMatches(normalized);
    if (matches.length !== 1) return null;
    const rest = normalized.replace(matches[0][0], ' ');
    if (/\d/.test(rest)) return null;
    const words = rest.split(/[^a-z]+/).filter(Boolean);
    if (words.length > MAX_BID_EXTRA_WORDS) return null;

    const amount = amountFromMatch(matches[0]);
    return amount && amount >= MIN_BID ? amount : null;
  }

  /**
   * Giá trả kèm suất trong bài nhiều món: "S1 20", "s2: 30k", "S3=1tr", "sp1 50 ạ".
   * Comment không ghi suất trả về lot ''. Trả về { lot, amount } hoặc null.
   */
  function parseLotBid(comment) {
    const normalized = normalize(comment).trim();
    const lots = [...normalized.matchAll(LOT_IN_COMMENT_PATTERN)];
    if (lots.length > 1) return null;
    if (lots.length === 0) {
      const amount = parseBid(normalized);
      return amount ? { lot: '', amount } : null;
    }
    const rest = normalized.slice(0, lots[0].index) + ' ' + normalized.slice(lots[0].index + lots[0][0].length);
    const amount = parseBid(rest.replace(/^[\s:=\-.,]+/, ''));
    return amount ? { lot: String(Number(lots[0][1])), amount } : null;
  }

  // Các suất liệt kê trong bài: mỗi dòng bắt đầu bằng nhãn suất. { '1': 'tên món', ... }
  function parseLots(text) {
    const lots = {};
    String(text || '')
      .normalize('NFC')
      .split('\n')
      .forEach((line) => {
        const match = normalize(line).match(LOT_LINE_PATTERN);
        if (!match) return;
        const lot = String(Number(match[1]));
        if (!lots[lot]) lots[lot] = line.slice(match[0].length).trim().slice(0, LOT_TITLE_MAX_LENGTH);
      });
    return Object.keys(lots).length >= MIN_LOTS ? lots : {};
  }

  // Gộp giá theo suất: lấy giá và số lượt trả giá lớn nhất của mỗi suất, tên món nếu có.
  function mergeLots(...sources) {
    const merged = {};
    sources.filter(Boolean).forEach((lots) => {
      Object.entries(lots).forEach(([lot, info]) => {
        const current = merged[lot] || {};
        merged[lot] = {
          title: info.title || current.title || '',
          highestBid: Math.max(current.highestBid || 0, info.highestBid || 0) || null,
          bidCount: Math.max(current.bidCount || 0, info.bidCount || 0),
        };
      });
    });
    return merged;
  }

  // Giá theo suất từ các comment: { '1': { highestBid, bidCount }, ... } (bỏ comment không ghi suất).
  function lotsFromBids(lotBids) {
    const lots = {};
    lotBids.forEach(({ lot, amount }) => {
      if (!lot) return;
      const current = lots[lot] || { highestBid: 0, bidCount: 0 };
      lots[lot] = { highestBid: Math.max(current.highestBid, amount), bidCount: current.bidCount + 1 };
    });
    return lots;
  }

  function isBuyoutComment(comment) {
    const normalized = normalize(comment).trim();
    if (!normalized || normalized.length > MAX_BID_COMMENT_LENGTH) return false;
    return BUYOUT_COMMENT_PATTERN.test(normalized) && !QUESTION_PATTERN.test(normalized);
  }

  // allowZero: "Khởi điểm: 0đ" là giá thật (đấu từ 0), không phải thiếu giá.
  function priceAfter(normalized, pattern, { allowZero = false } = {}) {
    for (const match of normalized.matchAll(pattern)) {
      const rest = normalized.slice(match.index + match[0].length);
      const money = new RegExp(`^${MONEY_PATTERN.source}`).exec(rest);
      const amount = money && (amountFromMatch(money) ?? amountIgnoringDetachedTail(money));
      if (amount || (allowZero && amount === 0)) return amount;
    }
    return null;
  }

  // "Bước giá 50k 10/12": "10" cách sau "50k" là chuyện khác (ngày, giờ), không phải phần lẻ kiểu "1k2".
  function amountIgnoringDetachedTail(money) {
    const [text, rawNumber, unit, tail, tailUnit] = money;
    const isDetached = unit && tail && !tailUnit && new RegExp(String.raw`${unit}\s+${tail}`).test(text);
    return isDetached ? amountFromMatch([text, rawNumber, unit]) : null;
  }

  // Khoảng cách của dãy đều: cấp số cộng >= 3 số ở đầu dãy ("5,10,15,20", "100,200,300") hoặc cặp "10,20".
  // Dãy không đều ("1,500,000", "5,10,20,50") thì null.
  function sequenceGap(list) {
    const numbers = (list.match(/\d+/g) || []).map(Number);
    const gap = numbers[1] - numbers[0];
    if (!(gap > 0)) return null;
    let length = 2;
    while (length < numbers.length && numbers[length] - numbers[length - 1] === gap) length += 1;
    if (length >= MIN_PROGRESSION_LENGTH) return gap;
    const secondItem = list.split(',')[1];
    const isCommaPair = numbers.length === 2 && secondItem !== undefined && !/[^\d,\s]/.test(list);
    const isPair = isCommaPair && numbers[0] >= MIN_SEQUENCE_START && secondItem.trim().length <= MAX_SEQUENCE_PAIR_DIGITS;
    return isPair ? gap : null;
  }

  function stepFromSequence(normalized) {
    for (const match of normalized.matchAll(STEP_SEQUENCE_PATTERN)) {
      const list = match[2];
      const gap = sequenceGap(list);
      if (!gap) continue;
      const unit = list.match(SEQUENCE_UNIT_PATTERN);
      return parseAmount(`${gap}${unit ? unit[1] : ''}`);
    }
    return null;
  }

  // Mức nhỏ nhất của danh sách bước giá ("10,20,..." -> 10k), null nếu không phải danh sách.
  function stepFromList(value) {
    const match = value.match(STEP_LIST_PATTERN);
    if (!match) return null;
    const [first, second] = [Number(match[1]), Number(match[2])];
    return second > first && second <= first * MAX_STEP_LIST_RATIO ? first * 1e3 : null;
  }

  function stepListAfterLabel(normalized) {
    for (const match of normalized.matchAll(STEP_PRICE_PATTERN)) {
      const step = stepFromList(normalized.slice(match.index + match[0].length));
      if (step) return step;
    }
    return null;
  }

  function stepPriceOf(normalized) {
    return (
      stepFromSequence(normalized) ||
      stepListAfterLabel(normalized) ||
      priceAfter(normalized, STEP_PRICE_PATTERN) ||
      priceAfter(normalized, SHORT_STEP_PATTERN) ||
      priceAfter(normalized, DIVISIBLE_STEP_PATTERN) ||
      roundStepOf(normalized)
    );
  }

  function roundStepOf(normalized) {
    const match = normalized.match(ROUND_STEP_PATTERN);
    return match ? ROUND_STEPS[match[1]] : null;
  }

  function parseTime(segment) {
    let hour;
    let minute = 0;
    let period = '';
    const match = segment.match(TIME_PATTERN);
    const ampm = segment.match(AMPM_PATTERN);
    if (match) {
      hour = Number(match[1]);
      minute = match[2] ? Number(match[2]) : 0;
      period = match[3] || '';
    } else if (ampm) {
      hour = Number(ampm[1]);
      period = ampm[2];
    } else {
      // "tối nay", "trưa mai" không ghi giờ: không đoán.
      return null;
    }

    if (['pm', 'chieu', 'toi'].includes(period) && hour < 12) hour += 12;
    if (period === 'dem' && hour >= 6 && hour < 12) hour += 12;
    if (['am', 'sang'].includes(period) && hour === 12) hour = 0;
    if (hour === 24 && minute === 0) return { hour: 23, minute: 59 };
    if (hour > 23 || minute > 59) return null;
    return { hour, minute };
  }

  function inferYear(day, month, reference) {
    const year = new Date(reference).getFullYear();
    const candidate = new Date(year, month - 1, day).getTime();
    if (candidate < reference - PAST_TOLERANCE_MS) return year + 1;
    if (candidate > reference + FUTURE_TOLERANCE_MS) return year - 1;
    return year;
  }

  function validDate(day, month, year) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(year, month - 1, day);
    return date.getMonth() === month - 1 ? { day, month, year } : null;
  }

  function fullYear(raw) {
    if (!raw) return null;
    const year = Number(raw);
    return raw.length === 2 ? 2000 + year : year;
  }

  function startOfDay(ms) {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  }

  // "1.3" thường là giá 1,3 triệu: ngày viết bằng dấu chấm phải có năm, giờ đi kèm hoặc chữ "ngày".
  function isDottedNumber(match, segment, hasTime) {
    const [text, , , year] = match;
    if (!/^\d{1,2}\s*\./.test(text)) return false;
    // Nằm giữa một dãy "1.2.3.4": danh sách số, không phải ngày.
    if (/\d\.$/.test(segment.slice(0, match.index)) || /^\.\d/.test(segment.slice(match.index + text.length))) return true;
    if (hasTime || year) return false;
    return !/ngay\s*$/.test(segment.slice(0, match.index));
  }

  function parseDate(segment, reference, hasTime = false) {
    const matches = [
      ...segment.matchAll(new RegExp(DATE_WORDS_PATTERN.source, 'g')),
      ...segment.matchAll(new RegExp(DATE_PATTERN.source, 'g')),
    ];
    for (const match of matches) {
      if (isDottedNumber(match, segment, hasTime)) continue;
      const day = Number(match[1]);
      const month = Number(match[2]);
      const year = fullYear(match[3]) || inferYear(day, month, reference);
      const date = validDate(day, month, year);
      if (date) return date;
    }

    for (const [pattern, offset] of RELATIVE_DAYS) {
      const relative = segment.match(pattern);
      if (relative) return dayParts(startOfDay(reference) + offset * DAY_MS);
    }

    const weekday = segment.match(WEEKDAY_PATTERN);
    if (weekday) {
      const key = weekday[2] || weekday[3] || weekday[1];
      const target = key === 'chu nhat' || key === 'cn' ? 0 : WEEKDAYS[key];
      if (target !== undefined) {
        const today = new Date(reference).getDay();
        const offset = (target - today + 7) % 7;
        return dayParts(startOfDay(reference) + offset * DAY_MS);
      }
    }
    return null;
  }

  function dayParts(ms) {
    const date = new Date(ms);
    return { day: date.getDate(), month: date.getMonth() + 1, year: date.getFullYear() };
  }

  // Ngày giờ trong đoạn "21.30" dễ bị đọc nhầm thành ngày 21/30; validDate loại các ca đó.
  function deadlineFromSegment(segment, reference) {
    const withoutTime = segment.replace(TIME_PATTERN, ' ');
    const time = parseTime(segment);
    const date = parseDate(time ? withoutTime : segment, reference, Boolean(time));
    if (!time && !date) return null;

    let approximate = false;
    let day = date;
    if (!day) {
      // Chỉ có giờ: hiểu là hôm nay, hoặc ngày mai nếu giờ đó đã qua.
      approximate = true;
      day = dayParts(reference);
      const today = new Date(day.year, day.month - 1, day.day, time.hour, time.minute).getTime();
      if (today < reference) day = dayParts(today + DAY_MS);
    }
    const { hour, minute } = time || { hour: 23, minute: 59 };
    if (!time) approximate = true;
    return {
      at: new Date(day.year, day.month - 1, day.day, hour, minute).getTime(),
      approximate,
    };
  }

  /**
   * Hạn kết thúc phiên đấu giá trong nội dung bài.
   * reference: mốc thời gian để hiểu "tối nay", "thứ 7", "31/10" (không ghi năm).
   * trả về { at: ms, approximate: boolean, raw: string } hoặc null.
   */
  function parseDeadline(text, reference = Date.now()) {
    const original = String(text || '').normalize('NFC');
    const normalized = normalize(original);
    for (const keywords of DEADLINE_KEYWORDS) {
      for (const match of normalized.matchAll(new RegExp(keywords.source, 'g'))) {
        const start = match.index + match[0].length;
        const segment = normalized.slice(start, start + DEADLINE_WINDOW);
        if (OPENING_HOURS_PATTERN.test(segment)) continue;
        const found = deadlineFromSegment(segment, reference);
        if (found) {
          const raw = original.slice(match.index, start + DEADLINE_WINDOW).split('\n').slice(0, 2).join(' ');
          return { ...found, raw: raw.trim() };
        }
      }
    }
    return null;
  }

  // Tách hàng giá trị theo "-" (hoặc " , "), sao cho đủ số cột.
  function splitColumns(row, count) {
    const cleaned = row.replace(/^[([]+|[)\]]+$/g, '');
    const separators = [/\s+[-–]\s+/, /\s*[-–]\s*/, /\s*[-–]\s*|\s+,\s+/];
    const attempts = separators.map((separator) => cleaned.split(separator));
    return attempts.find((parts) => parts.length === count) || attempts.find((parts) => parts.length > count) || null;
  }

  // Hàng giá trị có thể bị xuống dòng giữa chừng, hoặc bỏ trống cột "bid win".
  function matchColumns(labels, row, nextRow) {
    const withoutBuyNow = labels.filter((label) => label.name !== 'buyNow');
    const layouts = withoutBuyNow.length < labels.length && withoutBuyNow.length >= MIN_COLUMNS ? [labels, withoutBuyNow] : [labels];
    for (const candidate of [row, `${row} ${nextRow}`]) {
      for (const layout of layouts) {
        const parts = splitColumns(candidate, layout.length);
        if (parts) return { layout, parts };
      }
    }
    return null;
  }

  function columnValue(name, part, reference) {
    if (name === 'deadline') return parseDeadline(`kết thúc ${part}`, reference);
    return (name === 'step' && stepFromList(normalize(part))) || parseAmount(part);
  }

  function readColumns({ layout, parts }, reference) {
    // Thừa phần ("130k-10k-20k trở lên - 300k"): nhãn cuối lấy phần cuối, các nhãn khác lấy theo thứ tự.
    const pick = (position) => (position === layout.length - 1 ? parts[parts.length - 1] : parts[position]);
    return Object.fromEntries(layout.map((label, position) => [label.name, columnValue(label.name, pick(position), reference)]));
  }

  function inlineColumns(line, reference) {
    const match = foldSameLength(line).match(INLINE_COLUMNS_PATTERN);
    if (!match) return null;
    const layout = [{ name: 'start' }, { name: 'step' }];
    const parts = splitColumns(line.slice(match[0].length), layout.length);
    return parts ? { ...readColumns({ layout, parts }, reference), isInline: true } : null;
  }

  /** Giá trị đọc từ hàng nhãn + hàng giá trị (xem COLUMN_LABELS): { start, step, buyNow, deadline }. */
  function columnValues(text, reference) {
    const lines = String(text || '').normalize('NFC').split('\n').map((line) => line.trim()).filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) {
      const inline = inlineColumns(lines[index], reference);
      if (inline) return inline;
      const header = normalize(lines[index]);
      const labels = COLUMN_LABELS.map(([name, pattern]) => ({ name, at: header.search(pattern) }))
        .filter((label) => label.at >= 0)
        .sort((a, b) => a.at - b.at);
      if (labels.length < MIN_COLUMNS || index === lines.length - 1) continue;
      const match = matchColumns(labels, lines[index + 1], lines[index + 2] || '');
      if (match) return readColumns(match, reference);
    }
    return {};
  }

  function titleOf(text) {
    const line = String(text || '')
      .split('\n')
      .map((part) => part.trim())
      .find(Boolean);
    return line ? line.slice(0, TITLE_MAX_LENGTH) : '';
  }

  // Chữ thường không dấu, giữ nguyên độ dài để cắt lại được đúng đoạn trong bản gốc (NFC).
  function foldSameLength(line) {
    let folded = '';
    for (let i = 0; i < line.length; i += 1) {
      const char = normalize(line[i]);
      folded += char.length === 1 ? char : char[0] || ' ';
    }
    return folded;
  }

  // Các gạch đầu dòng giữa câu nội quy của mẫu bài và thông tin phiên: [tên món, tình trạng, ...].
  // Dòng không có gạch là phần xuống dòng của gạch phía trên.
  function templateBullets(lines) {
    const rules = lines.findIndex((line) => RULES_TEMPLATE_PATTERN.test(foldSameLength(line)));
    const bullets = [];
    if (rules < 0) return bullets;
    for (const line of lines.slice(rules + 1)) {
      const bullet = line.replace(CONDITION_BULLET_PATTERN, '');
      if (PRODUCT_META_LINE_PATTERN.test(foldSameLength(bullet))) break;
      if (bullet !== line) bullets.push(bullet);
      else if (bullets.length > 0) bullets[bullets.length - 1] += ` ${line}`;
    }
    return bullets;
  }

  /**
   * Tên sản phẩm đem bid. Ưu tiên dòng có nhãn ("Tên SP: ...", "Sản phẩm: ..."); không có thì
   * lấy dòng đầu tiên còn chữ sau khi bỏ nhãn đấu giá ("Bid", "[ĐẤU GIÁ]", "Phiên 3") và cắt
   * phần thông tin phiên phía sau ("giá khởi điểm", "bước giá", "end 22h"). Bài nhiều suất
   * không có dòng tên chung thì nối tên các suất.
   */
  function productName(text) {
    const lines = String(text || '')
      .normalize('NFC')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    for (const line of lines) {
      const match = foldSameLength(line).match(PRODUCT_LABEL_PATTERN);
      if (match) {
        const value = cleanProduct(line.slice(match[0].length));
        if (value) return value;
      }
    }

    const [templateName = ''] = templateBullets(lines);
    if (templateName && !LOT_LINE_PATTERN.test(normalize(templateName))) {
      const value = cleanProduct(templateName);
      if (value) return value;
    }

    for (const line of lines.slice(0, PRODUCT_SEARCH_LINES)) {
      if (LOT_LINE_PATTERN.test(normalize(line))) continue;
      let rest = line;
      for (;;) {
        const prefix = foldSameLength(rest).match(PRODUCT_PREFIX_PATTERN);
        if (!prefix || prefix[0].length === 0) break;
        rest = rest.slice(prefix[0].length);
      }
      // Nhãn "Tên SP:" đứng sau nhãn đấu giá trên cùng một dòng.
      const label = foldSameLength(rest).match(PRODUCT_LABEL_PATTERN);
      if (label) rest = rest.slice(label[0].length);
      if (PRODUCT_META_LINE_PATTERN.test(foldSameLength(rest))) continue;
      const cut = foldSameLength(rest).search(PRODUCT_META_PATTERN);
      const value = cleanProduct(cut >= 0 ? rest.slice(0, cut) : rest);
      if (value) return value;
    }

    const lotTitles = Object.values(parseLots(text)).filter(Boolean);
    return lotTitles.length ? cleanProduct(lotTitles.join(', ')) : '';
  }

  const CONDITION_SEPARATOR = ' | ';

  function cleanCondition(value) {
    const trimmed = value.replace(/^[\s\-–—:=,.|/*•>]+|[\s\-–—:=,.|/*•(]+$/g, '');
    return trimmed ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1) : '';
  }

  // Độ dài phần tình trạng ở đầu chuỗi (không dấu, chữ thường): dừng trước thông tin phiên / câu mẫu / luật đấu.
  function conditionEnd(folded) {
    const cuts = [folded.search(PRODUCT_META_PATTERN), folded.search(CONDITION_BOILERPLATE_PATTERN)].filter((at) => at >= 0);
    return cuts.length ? Math.min(...cuts) : folded.length;
  }

  // Giá trị sau nhãn "Tình trạng" dừng trước phần thông tin phiên viết liền sau ("bước giá", "end 21h").
  function labelledConditions(line) {
    const folded = foldSameLength(line);
    const found = [];
    const pattern = new RegExp(CONDITION_LABEL_PATTERN.source, 'g');
    let match = pattern.exec(folded);
    while (match) {
      const start = match.index + match[0].length;
      const value = cleanCondition(line.slice(start, start + conditionEnd(folded.slice(start))));
      if (value) found.push({ value, folded: foldSameLength(value) });
      match = pattern.exec(folded);
    }
    return found;
  }

  // Phần sau "Tình trạng sơ bộ (...):" trên cùng dòng, hoặc các gạch đầu dòng liền sau đó.
  function preliminaryConditions(lines, index) {
    const folded = foldSameLength(lines[index]);
    const match = CONDITION_PRELIMINARY_PATTERN.exec(folded);
    if (!match) return [];
    const toEntry = (value) => ({ value, folded: foldSameLength(value) });
    const tail = match.index + match[0].length;
    const sameLine = cleanCondition(lines[index].slice(tail, tail + conditionEnd(folded.slice(tail))));
    if (sameLine) return [toEntry(sameLine)];
    const bullets = [];
    for (let next = index + 1; next < lines.length && CONDITION_BULLET_PATTERN.test(lines[next]); next += 1) {
      const bullet = lines[next].replace(CONDITION_BULLET_PATTERN, '');
      // Gạch đầu dòng đã sang thông tin phiên hoặc luật đấu thì danh sách tình trạng đã hết.
      if (PRODUCT_META_LINE_PATTERN.test(foldSameLength(bullet))) break;
      const value = cleanCondition(bullet.slice(0, conditionEnd(foldSameLength(bullet))));
      if (!value) break;
      bullets.push(toEntry(value));
    }
    return bullets;
  }

  // Mẫu "Nếu sản phẩm không đúng mô tả...": sau tên món, các gạch đầu dòng còn lại là tình trạng.
  function templateConditions(lines) {
    return templateBullets(lines)
      .slice(1)
      .filter((bullet) => !LOT_LINE_PATTERN.test(normalize(bullet)))
      .map(cleanCondition)
      .filter(Boolean)
      .map((value) => ({ value, folded: foldSameLength(value) }));
  }

  /**
   * Mọi tình trạng hàng ghi trong bài (mới/cũ, % mới, ...), theo thứ tự xuất hiện, không lặp.
   * Dòng có nhãn ("Tình trạng: ...", cả khi nhãn nằm giữa dòng của một suất) lấy nguyên giá trị;
   * ngoài ra tìm các cách ghi quen thuộc ("mới 99%", "like new", ...) chưa nằm trong giá trị có nhãn.
   */
  function conditionsOf(text) {
    const lines = String(text || '')
      .normalize('NFC')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const withLabel = lines.flatMap((line, index) => [
      ...labelledConditions(line),
      ...preliminaryConditions(lines, index),
    ]);
    const labelled = withLabel.length > 0 ? withLabel : templateConditions(lines);
    const found = [];
    const add = (entry) => {
      if (!found.some((other) => other.folded === entry.folded)) found.push(entry);
    };
    labelled.forEach(add);
    lines.forEach((line) => {
      const folded = foldSameLength(line);
      const pattern = new RegExp(CONDITION_WORDING_PATTERN.source, 'g');
      let match = pattern.exec(folded);
      while (match) {
        const start = match.index + match[0].length - match[1].length;
        const value = cleanCondition(line.slice(start, start + match[1].length));
        const foldedValue = foldSameLength(value);
        if (value && !labelled.some((entry) => entry.folded.includes(foldedValue))) add({ value, folded: foldedValue });
        match = pattern.exec(folded);
      }
    });
    return found.map((entry) => entry.value);
  }

  /** Các tình trạng nối bằng " | " (chuỗi rỗng nếu bài không nói). */
  function conditionOf(text) {
    return conditionsOf(text).join(CONDITION_SEPARATOR);
  }

  function cleanProduct(value) {
    const trimmed = value.replace(/^[\s\-–—:=,.|/*•>]+|[\s\-–—:=,.|/*•(]+$/g, '');
    // Ít nhất hai chữ cái (không dấu) mới là tên: bỏ dòng chỉ có số, giá, emoji.
    if ((foldSameLength(trimmed).match(/[a-z]/g) || []).length < 2) return '';
    const name = trimmed.slice(0, PRODUCT_MAX_LENGTH);
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  // Ảnh đại diện của bài: ảnh https lớn nhất trong bài, bỏ avatar, emoji và biểu tượng nhỏ.
  // candidates: [{ src, width, height }] đo theo kích thước hiển thị.
  function isPhotoSrc(src) {
    return /^https:\/\//.test(src || '') && !/emoji\.php|\/rsrc\.php/.test(src);
  }

  function pickPostImage(candidates) {
    let best = null;
    let bestArea = 0;
    (candidates || []).forEach((candidate) => {
      const { src, width, height } = candidate;
      const area = (width || 0) * (height || 0);
      if (!isPhotoSrc(src) || Math.min(width || 0, height || 0) < IMAGE_MIN_SIDE || area <= bestArea) return;
      best = src;
      bestArea = area;
    });
    return best || '';
  }

  // Mọi ảnh của bài theo thứ tự hiện trong lưới ảnh, bỏ trùng, avatar, emoji và biểu tượng nhỏ.
  function pickPostImages(candidates) {
    const usable = (candidates || [])
      .filter(({ src, width, height }) => isPhotoSrc(src) && Math.min(width || 0, height || 0) >= GALLERY_MIN_SIDE)
      .map(({ src }) => src);
    return [...new Set(usable)].slice(0, MAX_POST_IMAGES);
  }

  // Ô cuối của lưới ảnh ghi "+N" khi bài còn N ảnh nữa Facebook không hiện ra.
  function parseMoreImages(text) {
    const match = String(text || '').trim().match(MORE_IMAGES_PATTERN);
    return match ? Number(match[1]) : 0;
  }

  // Link ảnh Facebook có hạn nên lấy bản mới nhất, trừ khi bản mới ít ảnh hơn (bài chưa tải hết ảnh).
  function mergeImages(old, next) {
    const oldUrls = (old && old.imageUrls) || [];
    const nextUrls = (next && next.imageUrls) || [];
    const source = nextUrls.length > 0 && nextUrls.length >= oldUrls.length ? next : old;
    return { imageUrls: (source && source.imageUrls) || [], moreImageCount: (source && source.moreImageCount) || 0 };
  }

  // Bản ghi cũ (trước khi lưu cả bộ ảnh) chỉ có một ảnh đại diện.
  function postImagesOf(record) {
    const urls = (record && record.imageUrls) || [];
    if (urls.length > 0) return urls;
    return record && record.imageUrl ? [record.imageUrl] : [];
  }

  // Khoá tạm cho bài chưa lấy được id (link thời gian của Facebook vẫn là "#").
  function textKey(text) {
    const head = normalize(text)
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .slice(0, TEXT_KEY_LENGTH);
    return hashOf(head);
  }

  function hashOf(value) {
    let hash = FNV_OFFSET_BASIS;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, FNV_PRIME);
    }
    return (hash >>> 0).toString(36);
  }

  // Dấu vân tay của cả nội dung, để phân biệt các bài mở đầu giống nhau (shop dùng chung một mẫu).
  function bodyKey(text) {
    return hashOf(comparableText(text));
  }

  // Nội dung lưu nguyên văn nên có thể ở cả hai dạng Unicode (dựng sẵn / tổ hợp).
  const COLLAPSE_BUTTON_PATTERN = new RegExp(
    String.raw`\s*(?:${'Ẩn bớt'.normalize('NFC')}|${'Ẩn bớt'.normalize('NFD')}|See less)\s*$`, 'i'
  );

  /**
   * Bỏ nút "Ẩn bớt" và bản lặp lại của cả bài (Facebook lồng hai khối nội dung vào nhau). Bản lặp có thể bị
   * cắt giữa chừng vì nội dung lưu có giới hạn, khi đó phải đủ dài mới coi là lặp. Không có gì để bỏ thì trả
   * lại nguyên văn.
   */
  function tidyPostText(text) {
    const source = String(text || '');
    const original = source.split('\n');
    const lines = original.map((line) => line.replace(COLLAPSE_BUTTON_PATTERN, (found) => (found.trim() ? '' : found)));
    for (let at = lines.indexOf(lines[0], 1); at > 0; at = lines.indexOf(lines[0], at + 1)) {
      const head = lines.slice(0, at).join('\n').trim();
      const tail = lines.slice(at).join('\n').trim();
      if (tail && (tail === head || (tail.length >= TEXT_KEY_LENGTH && head.startsWith(tail)))) return head;
    }
    return lines.some((line, index) => line !== original[index]) ? lines.join('\n').trim() : source;
  }

  // Nội dung để so hai bản đọc của một bài: bỏ dấu, ký tự đặc biệt và nút "Xem thêm" / "Ẩn bớt".
  function comparableText(text) {
    return normalize(text)
      .replace(/\b(xem them|an bot|see more|see less)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  // So độ mới theo id bài (id Facebook tăng dần theo thời gian); bài chưa có id dùng lúc thấy lần đầu.
  function compareNewest(a, b) {
    const idA = /^\d+$/.test(a.postId || '') ? BigInt(a.postId) : null;
    const idB = /^\d+$/.test(b.postId || '') ? BigInt(b.postId) : null;
    if (idA !== null && idB !== null && idA !== idB) return idA > idB ? -1 : 1;
    if (idA !== null && idB === null) return -1;
    if (idA === null && idB !== null) return 1;
    return (b.firstSeenAt || 0) - (a.firstSeenAt || 0);
  }

  function parseAuctionPost(text, reference) {
    const normalized = normalize(text);
    const columns = columnValues(text, reference);
    return {
      title: titleOf(text),
      product: productName(text),
      condition: conditionOf(text),
      deadline: columns.deadline || parseDeadline(text, reference),
      startPrice: columns.isInline
        ? columns.start
        : priceAfter(normalized, START_PRICE_PATTERN, { allowZero: true }) ?? columns.start ?? null,
      stepPrice: (columns.isInline && columns.step) || stepPriceOf(normalized) || columns.step || null,
      currentPrice: priceAfter(normalized, CURRENT_PRICE_PATTERN),
      buyNowPrice: priceAfter(normalized, BUY_NOW_PATTERN) || columns.buyNow || null,
      soldOut: POST_SOLD_PATTERN.test(normalized),
      lots: parseLots(text),
    };
  }

  // Giá trả cao nhất nhìn thấy được: lấy max giữa comment và "giá hiện tại" ghi trong bài.
  // Đã có người mua đứt thì giá là giá mua đứt (nếu bài có ghi).
  function highestPrice(record) {
    const buyout = record.boughtOut ? record.buyNowPrice : null;
    const candidates = [record.highestBid, record.currentPrice, buyout].filter((value) => value > 0);
    return candidates.length ? Math.max(...candidates) : null;
  }

  const MINUTE_MS = 60 * 1000;
  const HOUR_MS = 60 * MINUTE_MS;
  const RELATIVE_AGE_UNITS = [
    [/^(phut|ph|p|m|min|mins|minute|minutes)$/, MINUTE_MS],
    [/^(gio|g|h|hr|hrs|hour|hours)$/, HOUR_MS],
    [/^(ngay|d|day|days)$/, DAY_MS],
    [/^(tuan|w|wk|wks|week|weeks)$/, 7 * DAY_MS],
    [/^(nam|y|yr|yrs|year|years)$/, 365 * DAY_MS],
  ];
  const MONTH_NAMES = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
    jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  };
  const CLOCK_SUFFIX = String.raw`(?:,?\s*(?:luc|at)\s*(\d{1,2}):(\d{2})\s*(am|pm|sa|ch)?)?`;
  const JUST_NOW_PATTERN = /^(vua xong|just now|bay gio)$/;
  const RELATIVE_AGE_PATTERN = /^(\d+)\s*([a-z]+)$/;
  const YESTERDAY_PATTERN = new RegExp(`^(?:hom qua|yesterday)${CLOCK_SUFFIX}$`);
  const VI_DATE_PATTERN = new RegExp(String.raw`^(\d{1,2})\s*thang\s*(\d{1,2})(?:,?\s*(\d{4}))?${CLOCK_SUFFIX}$`);
  const EN_DATE_PATTERN = new RegExp(String.raw`^([a-z]+)\s+(\d{1,2})(?:,?\s*(\d{4}))?${CLOCK_SUFFIX}$`);

  function clockOf(hourText, minuteText, period) {
    if (hourText === undefined) return { hour: 0, minute: 0 };
    let hour = Number(hourText);
    if ((period === 'pm' || period === 'ch') && hour < 12) hour += 12;
    if ((period === 'am' || period === 'sa') && hour === 12) hour = 0;
    return { hour, minute: Number(minuteText) };
  }

  // Ngày đăng không ghi năm mà rơi vào tương lai thì là năm trước.
  function datedPost(day, month, yearText, clock, now) {
    const thisYear = new Date(now).getFullYear();
    const build = (year) => new Date(year, month - 1, day, clock.hour, clock.minute).getTime();
    if (yearText) return build(Number(yearText));
    const candidate = build(thisYear);
    return candidate > now + DAY_MS ? build(thisYear - 1) : candidate;
  }

  /**
   * Thời điểm đăng bài từ nhãn thời gian của Facebook: "3 giờ", "2 ngày", "15 phút",
   * "Hôm qua lúc 10:20", "3 tháng 11 lúc 09:00", "3 tháng 11, 2023", "November 3 at 9:00 AM".
   * Cả chuỗi phải là nhãn thời gian (không dò trong nội dung bài). Trả về ms hoặc null.
   */
  function parsePostTime(label, now = Date.now()) {
    const text = normalize(label).replace(/[·•]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    if (JUST_NOW_PATTERN.test(text)) return now;

    const relative = text.match(RELATIVE_AGE_PATTERN);
    if (relative) {
      const unit = RELATIVE_AGE_UNITS.find(([pattern]) => pattern.test(relative[2]));
      return unit ? now - Number(relative[1]) * unit[1] : null;
    }

    const yesterday = text.match(YESTERDAY_PATTERN);
    if (yesterday) {
      const { day, month, year } = dayParts(startOfDay(now) - DAY_MS);
      const clock = clockOf(yesterday[1], yesterday[2], yesterday[3]);
      return new Date(year, month - 1, day, clock.hour, clock.minute).getTime();
    }

    const vi = text.match(VI_DATE_PATTERN);
    if (vi && validDate(Number(vi[1]), Number(vi[2]), 2000)) {
      return datedPost(Number(vi[1]), Number(vi[2]), vi[3], clockOf(vi[4], vi[5], vi[6]), now);
    }

    const en = text.match(EN_DATE_PATTERN);
    if (en && MONTH_NAMES[en[1]]) {
      return datedPost(Number(en[2]), MONTH_NAMES[en[1]], en[3], clockOf(en[4], en[5], en[6]), now);
    }
    return null;
  }

  // Nhóm quét mặc định. Nhóm mô hình anime tách sang tab riêng trong app (không lẫn vào các màn hình chính).
  const ANIME_GROUPS = ['260430875710824'];
  const DEFAULT_GROUPS = ['316605308060947', '426208205081', '345439196133641', '1707439593022578', '640737300538643', ...ANIME_GROUPS];
  // Nhóm mặc định thêm sau bản đầu: bổ sung một lần vào danh sách nhóm người dùng đã tự lưu.
  const ADDED_DEFAULT_GROUPS = [...ANIME_GROUPS];

  function isAnimeGroup(groupKey) {
    return ANIME_GROUPS.includes(String(groupKey || ''));
  }

  /**
   * Bổ sung nhóm mặc định mới (ADDED_DEFAULT_GROUPS) vào danh sách nhóm người dùng đã lưu, mỗi nhóm chỉ một lần (offered ghi lại
   * nhóm đã bổ sung, nên người dùng xoá đi thì không bị thêm lại). Danh sách trống = dùng mặc định, không cần sửa.
   * Trả về null nếu không có gì đổi.
   */
  function offerDefaultGroups(stored, offered) {
    const done = Array.isArray(offered) ? offered.map(String) : [];
    const fresh = ADDED_DEFAULT_GROUPS.filter((group) => !done.includes(group));
    if (fresh.length === 0) return null;
    const groups = Array.isArray(stored) && stored.length > 0 ? stored.map(String) : null;
    return {
      groups: groups ? [...groups, ...fresh.filter((group) => !groups.includes(group))] : null,
      offered: [...done, ...fresh],
    };
  }

  const api = {
    MAX_POSTS_OPTIONS,
    DEFAULT_MAX_POSTS,
    ANIME_GROUPS,
    DEFAULT_GROUPS,
    isAnimeGroup,
    offerDefaultGroups,
    normalize,
    isAuctionPost,
    parseAmount,
    parseBid,
    parseLotBid,
    parseLots,
    mergeLots,
    lotsFromBids,
    isBuyoutComment,
    parseDeadline,
    parseAuctionPost,
    productName,
    CONDITION_SEPARATOR,
    conditionOf,
    conditionsOf,
    highestPrice,
    textKey,
    bodyKey,
    tidyPostText,
    comparableText,
    pickPostImage,
    pickPostImages,
    parseMoreImages,
    mergeImages,
    postImagesOf,
    compareNewest,
    parsePostTime,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
