'use strict';

// Phân loại bài bán cho bộ lọc ở "Kèo giá hời". Ưu tiên nhóm AI đã chọn; bài chưa có thì đoán theo tên,
// nên bài phân tích từ trước không phải hỏi AI lại. Tên nhóm trùng với nhóm lớn của Lịch sử giá.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('../../auction-core.js') : root.AuctionCore;

  // art: id ảnh đại diện (xem category-art.js); '' thì dùng biểu tượng có sẵn.
  const CATEGORIES = [
    { name: 'Super Sentai', label: 'Super Sentai', art: 'gaoranger' },
    { name: 'Kamen Rider', label: 'Kamen Rider', art: 'kamen-rider' },
    { name: 'Dragon Ball', label: 'Dragon Ball', art: 'dragon-ball' },
    { name: 'One Piece', label: 'One Piece', art: 'one-piece' },
    { name: 'Anime & game khác', label: 'Anime khác', art: 'anime' },
    { name: 'Marvel & DC', label: 'Marvel & DC', art: 'marvel' },
    { name: 'Gundam & mecha khác', label: 'Gundam', art: 'gundam' },
    { name: 'Đồ khác', label: 'Đồ khác', art: '' },
  ];
  const OTHER = CATEGORIES[CATEGORIES.length - 1].name;

  // So trên chữ đã bỏ dấu, viết thường. Thứ tự quan trọng: nhóm hẹp xét trước nhóm rộng.
  const KEYWORDS = [
    ['Kamen Rider', /\b(kamen|masked rider|rider)\b/],
    ['Super Sentai', /sentai|power rangers?|megazord|\bgao\s?(king|lion|icarus|muscle|ranger)|(deka|bouken|abare?|hurrican?e|shinken|goka[iy]|kyoryu|zyu|dai|magi|geki|gosei|megal?)(ranger|ger|ren?oh)|goonger|gingaman|timeranger|boukenger|dekaranger/],
    ['Gundam & mecha khác', /gundam|gunpla|transformers?|zoids|mazinger|\bgetter\b/],
    ['Dragon Ball', /dragon ?ball|\b(gokuu?|gohan|vegeta|frieza|freeza|broly|trunks|shenron)\b/],
    ['One Piece', /one ?piece|\b(luffy|zoro|sanji|nami|chopper)\b/],
    ['Marvel & DC', /marvel|avengers|iron ?man|spider ?-?man|batman|superman|deadpool|wolverine|thanos|joker|\bvenom\b/],
    ['Anime & game khác', /naruto|sasuke|pokemon|pikachu|bleach|jujutsu|gojo|demon slayer|kimetsu|titan|genshin|conan|doraemon|nendoroid|figma|digimon|jojo|miku|anime/],
  ];

  /** Nhóm của một dòng { listing, analysis }. */
  function categoryOf({ listing, analysis }) {
    if (analysis && CATEGORIES.some((entry) => entry.name === analysis.category)) return analysis.category;
    const text = core.normalize([analysis && analysis.product, analysis && analysis.type, listing.title].filter(Boolean).join(' '));
    const found = KEYWORDS.find(([, pattern]) => pattern.test(text));
    return found ? found[0] : OTHER;
  }

  const api = { CATEGORIES, categoryOf };
  if (isNode) module.exports = api;
  else root.AppSaleCategory = api;
})(globalThis);
