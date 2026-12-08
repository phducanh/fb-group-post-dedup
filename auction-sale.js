'use strict';

// Bài bán giá cố định trong nhóm ("pass", "thanh lý", "fix 300k"): nhận diện, đọc giá, gộp danh sách và
// chọn kèo hời để báo. Hàm thuần, dùng ở trang Facebook (auction.js), service worker và giao diện.
// Phần hỏi AI nằm ở auction-sale-ai.js.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('./auction-core.js') : root.AuctionCore;
  const { normalize, parseAmount, parseDeadline, isAuctionPost, productName, textKey, bodyKey } = core;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const KEEP_MS = 14 * DAY_MS;
  const ALERT_WINDOW_MS = DAY_MS;
  const MAX_LISTINGS = 500;
  const MAX_ALERTS = 5;
  const TEXT_LIMIT = 1500;
  const TITLE_LIMIT = 100;
  // Từ "cần mua", "đã bán" chỉ tính ở đầu bài: cuối bài bán hay có "ai cần mua thì ib", "S1 đã bán".
  const HEAD_LENGTH = 80;
  const MIN_PRICE = 10000;
  const MAX_PRICE = 500000000;
  const AMOUNT_WINDOW = 24;
  const CONTEXT_WINDOW = 12;

  // "bán" phải xét còn dấu: bỏ dấu thì trùng "bạn".
  const SELL_ACCENTED = /(?<!\p{L})bán(?!\p{L})/u;
  const SELL_PATTERN = /(?<![a-z])(can ban|ban lai|ban gap|ban nhanh|pass|thanh ly|fix|de lai|nhuong|sale|xa hang|gia)(?![a-z])/;
  const WANTED_PATTERN = /(?<![a-z])(can mua|thu mua|tim mua|muon mua|can tim|wtb|ai pass|ai ban|ai co .{0,40}(ban|pass|de lai) (khong|ko))(?![a-z])/;
  const SOLD_PATTERN = /(?<![a-z])(da ban|sold|da pass|da chot|het hang)(?![a-z])/;
  const PRICE_WORD_PATTERN =
    /(?<![a-z])(?:gia|pass|ban|fix|sale|chi con|con)(?:\s+(?:lai|gap|nhanh|chi|con|la|ra di|nhe))*\s*[:=\-]?\s*(?=\d)/g;
  // Số tiền ghi rõ đơn vị hoặc có dấu phân nghìn; số trần ("size 40", "1/6") không tính.
  const EXPLICIT_PRICE_PATTERN = /\d+(?:[.,]\d+)*\s*(?:trieu|tr|cu|k|nghin|ngan|lit|vnd|d|m)(?![a-z])|\d{1,3}(?:[.,]\d{3})+/g;
  const NOT_THE_PRICE_PATTERN = /(?<![a-z])(ship|phi|coc|giam|bot|lai suat|tang)\s*[:=\-]?\s*$/;
  const PHONE_PATTERN = /^\d{9,}/;

  function amountAt(normalized, index) {
    if (NOT_THE_PRICE_PATTERN.test(normalized.slice(Math.max(0, index - CONTEXT_WINDOW), index))) return null;
    const rest = normalized.slice(index, index + AMOUNT_WINDOW);
    if (PHONE_PATTERN.test(rest)) return null;
    const amount = parseAmount(rest);
    return amount >= MIN_PRICE && amount <= MAX_PRICE ? amount : null;
  }

  /** Giá người bán ghi: số đứng sau "giá", "pass", "fix"…; không có thì số tiền ghi rõ đơn vị đầu tiên. */
  function parseSalePrice(text) {
    const normalized = normalize(text);
    const afterWord = [...normalized.matchAll(PRICE_WORD_PATTERN)].map((match) => match.index + match[0].length);
    const explicit = [...normalized.matchAll(EXPLICIT_PRICE_PATTERN)].map((match) => match.index);
    for (const index of [...afterWord, ...explicit]) {
      const amount = amountAt(normalized, index);
      if (amount) return amount;
    }
    return null;
  }

  /** Bài đang bán một món có ghi giá (không phải đấu giá, không phải bài tìm mua, chưa bán). */
  function isSalePost(text) {
    if (!text || isAuctionPost(text) || parseDeadline(text)) return false;
    const normalized = normalize(text);
    const head = normalized.slice(0, HEAD_LENGTH);
    if (WANTED_PATTERN.test(head) || SOLD_PATTERN.test(head)) return false;
    const accented = String(text).normalize('NFC').toLowerCase();
    if (!SELL_ACCENTED.test(accented) && !SELL_PATTERN.test(normalized)) return false;
    return parseSalePrice(text) !== null;
  }

  const listingKey = (group, postId, text) => `${group}:${postId || `t${textKey(text)}`}`;

  function titleOf(text) {
    const name = productName(text) || String(text).split('\n')[0].trim();
    return name.slice(0, TITLE_LIMIT);
  }

  function buildListing({ group, groupName, postId, url, text, authorName, imageUrls, postedAt }, now) {
    const images = imageUrls || [];
    return {
      key: listingKey(group, postId, text),
      groupKey: group,
      groupName: groupName || '',
      postId: postId || '',
      url: url || (postId ? `https://www.facebook.com/groups/${group}/posts/${postId}/` : `https://www.facebook.com/groups/${group}/`),
      authorName: authorName || '',
      imageUrl: images[0] || '',
      imageUrls: images,
      text: text.slice(0, TEXT_LIMIT),
      textKey: textKey(text),
      bodyKey: bodyKey(text),
      title: titleOf(text),
      price: parseSalePrice(text),
      postedAt: postedAt || null,
      firstSeenAt: now,
      updatedAt: now,
    };
  }

  // Đọc lại một bài: giữ lần thấy đầu, bản đầy đủ nhất của nội dung và ảnh đã có.
  function combine(old, next) {
    if (!old) return next;
    const fuller = next.text.length >= old.text.length ? next : old;
    const images = next.imageUrls && next.imageUrls.length > 0 ? next : old;
    return {
      ...old,
      ...next,
      text: fuller.text,
      title: fuller.title,
      price: fuller.price,
      textKey: fuller.textKey,
      bodyKey: fuller.bodyKey,
      imageUrl: images.imageUrl,
      imageUrls: images.imageUrls,
      postedAt: next.postedAt || old.postedAt,
      firstSeenAt: Math.min(old.firstSeenAt, next.firstSeenAt),
    };
  }

  /** Danh sách mới sau một lượt đọc: gộp theo khoá, bỏ bản tạm chưa có id, bỏ bài cũ quá 14 ngày. */
  function mergeListings(stored, batch, now) {
    const merged = new Map(Object.entries(stored || {}));
    batch.forEach((next) => {
      const tempKey = `${next.groupKey}:t${next.textKey}`;
      const temp = next.postId ? merged.get(tempKey) : undefined;
      if (temp) merged.delete(tempKey);
      const old = merged.get(next.key) || temp;
      merged.set(next.key, { ...combine(old && { text: '', ...old }, { text: '', ...next }), key: next.key });
    });
    const kept = [...merged.values()]
      .filter((item) => item.firstSeenAt > now - KEEP_MS)
      .sort((a, b) => b.firstSeenAt - a.firstSeenAt)
      .slice(0, MAX_LISTINGS);
    return Object.fromEntries(kept.map((item) => [item.key, item]));
  }

  /** Cùng người đăng cùng nội dung ở nhiều nhóm: chỉ giữ bản thấy đầu tiên. */
  function uniqueListings(listings) {
    const seen = new Map();
    [...listings]
      .sort((a, b) => a.firstSeenAt - b.firstSeenAt)
      .forEach((item) => {
        const id = item.authorName && item.bodyKey ? `${item.authorName}|${item.bodyKey}` : item.key;
        if (!seen.has(id)) seen.set(id, item);
      });
    return [...seen.values()];
  }

  /** Giá so với giá tham khảo (0.7 = rẻ hơn 30%); null khi không có mốc. */
  const priceRatio = (analysis) => (analysis && analysis.price && analysis.reference ? analysis.price / analysis.reference : null);

  // Thứ tự hiển thị: hời trước, đắt cuối; 'pending' = chưa hỏi AI.
  const VERDICT_RANK = { good: 0, fair: 1, pending: 2, unknown: 3, high: 4 };

  /**
   * Các dòng của trang "Kèo giá hời": [{ listing, analysis, verdict }]. filter: 'good' (chỉ hời),
   * 'worth' (mọi thứ trừ đắt) hoặc 'all'. Bài AI bảo không phải bài bán và người bán đã ẩn không hiện.
   */
  function selectRows({ listings, analyses, hiddenAuthors = [], filter = 'worth', query = '' }) {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    const matches = ({ listing, analysis }) => {
      const haystack = normalize([listing.title, analysis && analysis.product, listing.groupName, listing.authorName].filter(Boolean).join(' '));
      return words.every((word) => haystack.includes(word));
    };
    const keeps = { good: (verdict) => verdict === 'good', worth: (verdict) => verdict !== 'high', all: () => true };
    return uniqueListings(listings)
      .filter((listing) => !hiddenAuthors.includes(listing.authorName))
      .map((listing) => {
        const analysis = (analyses || {})[listing.key] || null;
        return { listing, analysis, verdict: analysis ? analysis.verdict : 'pending' };
      })
      .filter((row) => !(row.analysis && row.analysis.isSale === false) && (keeps[filter] || keeps.worth)(row.verdict) && matches(row))
      .sort(
        (a, b) =>
          VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict] ||
          (priceRatio(a.analysis) ?? 1) - (priceRatio(b.analysis) ?? 1) ||
          b.listing.firstSeenAt - a.listing.firstSeenAt
      );
  }

  const money = (amount) => `${new Intl.NumberFormat('vi-VN').format(amount)} ₫`;

  function alertOf(listing, analysis) {
    const usual = analysis.reference ? ` (thường ${money(analysis.reference)})` : '';
    const note = analysis.confidence === 'ai' ? ' · AI ước lượng' : '';
    return {
      key: listing.key,
      url: listing.url,
      price: analysis.price,
      title: `Giá hời: ${analysis.product || listing.title}`,
      message: `${money(analysis.price)}${usual}${note}`,
    };
  }

  /**
   * Bài AI/lịch sử giá đánh giá là hời, mới thấy trong 24 giờ. Mỗi bài báo một lần; mỗi lượt tối đa
   * MAX_ALERTS, bài rẻ hơn mốc nhiều nhất báo trước. Trả về { alerts, sent } (sent là bản mới).
   */
  function saleDealAlerts({ listings, analyses, sent, now }) {
    const hits = uniqueListings(listings)
      .filter((listing) => {
        const analysis = (analyses || {})[listing.key];
        return analysis && analysis.isSale && analysis.verdict === 'good' && !(sent || {})[listing.key] && listing.firstSeenAt > now - ALERT_WINDOW_MS;
      })
      .sort((a, b) => (priceRatio(analyses[a.key]) ?? 1) - (priceRatio(analyses[b.key]) ?? 1))
      .slice(0, MAX_ALERTS);
    return {
      alerts: hits.map((listing) => alertOf(listing, analyses[listing.key])),
      sent: { ...(sent || {}), ...Object.fromEntries(hits.map((listing) => [listing.key, now])) },
    };
  }

  const api = {
    MAX_LISTINGS,
    MIN_PRICE,
    MAX_PRICE,
    parseSalePrice,
    isSalePost,
    listingKey,
    buildListing,
    mergeListings,
    uniqueListings,
    priceRatio,
    selectRows,
    saleDealAlerts,
  };

  if (isNode) {
    module.exports = api;
  } else {
    root.AuctionSale = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
