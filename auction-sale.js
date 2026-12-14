'use strict';

// Bài bán giá cố định trong nhóm ("pass", "thanh lý", "fix 300k"): nhận diện, đọc giá, gộp danh sách và
// chọn kèo hời để báo. Hàm thuần, dùng ở trang Facebook (auction.js), service worker và giao diện.
// Phần hỏi AI nằm ở auction-sale-ai.js.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('./auction-core.js') : root.AuctionCore;
  const { normalize, parseAmount, parseDeadline, isAuctionPost, productName, textKey, bodyKey, comparableText, tidyPostText, compareNewest, DEFAULT_MAX_POSTS } = core;
  // Cách so bài trùng của bảng tin (cụm 3 từ).
  const { buildFingerprint, similarity } = isNode ? require('./core.js') : root.DedupCore;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const KEEP_MS = 14 * DAY_MS;
  const ALERT_WINDOW_MS = DAY_MS;
  const MAX_LISTINGS = DEFAULT_MAX_POSTS;
  const MAX_ALERTS = 5;
  const TEXT_LIMIT = 1500;
  const TITLE_LIMIT = 100;
  // Từ "cần mua", "đã bán" chỉ tính ở đầu bài: cuối bài bán hay có "ai cần mua thì ib", "S1 đã bán".
  const HEAD_LENGTH = 80;
  const MIN_PRICE = 10000;
  const MAX_PRICE = 500000000;
  const AMOUNT_WINDOW = 24;
  const CONTEXT_WINDOW = 12;
  const SAME_OFFER_SIMILARITY = 0.85;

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

  // Bản đọc bị cắt "Xem thêm" của chính nội dung đã có (khác với bài người bán vừa sửa cho ngắn lại).
  const isCutCopy = (next, old) => next.length < old.length && comparableText(old).startsWith(comparableText(next));

  // Đọc lại một bài: giữ lần thấy đầu, bản đầy đủ của nội dung (bài đã sửa thì lấy bản mới) và ảnh đã có.
  function combine(old, next) {
    if (!old) return next;
    const fuller = isCutCopy(next.text, tidyPostText(old.text)) ? old : next;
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
  function mergeListings(stored, batch, now, limit = MAX_LISTINGS) {
    const merged = new Map(Object.entries(stored || {}));
    batch.forEach((next) => {
      const tempKey = `${next.groupKey}:t${next.textKey}`;
      const temp = next.postId ? merged.get(tempKey) : undefined;
      if (temp) merged.delete(tempKey);
      const old = merged.get(next.key) || temp;
      const combined = { ...combine(old && { text: '', ...old }, { text: '', ...next }), key: next.key };
      // Nhớ khoá tạm để kết quả AI của bản đó đi theo bài (xem carryAnalyses).
      merged.set(next.key, temp ? { ...combined, formerKey: tempKey } : combined);
    });
    const kept = [...merged.values()]
      .filter((item) => item.firstSeenAt > now - KEEP_MS)
      .sort((a, b) => b.firstSeenAt - a.firstSeenAt)
      .slice(0, limit);
    return Object.fromEntries(kept.map((item) => [item.key, item]));
  }

  const withoutPrices = (text) => comparableText(normalize(text).replace(EXPLICIT_PRICE_PATTERN, ' '));

  // Tính một lần cho mỗi bản ghi: giao diện vẽ lại thường xuyên.
  const prints = new WeakMap();

  function printOf(listing) {
    if (!prints.has(listing)) {
      prints.set(listing, { title: ` ${withoutPrices(listing.title || '')} `, body: buildFingerprint(withoutPrices(listing.text || '')), exact: listing.bodyKey });
    }
    return prints.get(listing);
  }

  // Cùng một món rao lại: y hệt, hoặc tên món trùng nhau (không kể giá) và nội dung giống từ 85%.
  // Xét cả tên để bài viết theo mẫu của người bán nhiều món không bị gộp.
  function isSameOffer(a, b) {
    const left = printOf(a);
    const right = printOf(b);
    if (left.exact && left.exact === right.exact) return true;
    const [shorter, longer] = left.title.length <= right.title.length ? [left, right] : [right, left];
    return longer.title.startsWith(shorter.title) && similarity(left.body, right.body) >= SAME_OFFER_SIMILARITY;
  }

  /** Gom các bài cùng người đăng cùng món: [{ listing: bài mới nhất, members }]. */
  function groupListings(listings) {
    const byAuthor = new Map();
    return [...listings].sort(compareNewest).reduce((groups, item) => {
      const own = byAuthor.get(item.authorName) || [];
      const group = item.authorName ? own.find((candidate) => isSameOffer(candidate.listing, item)) : undefined;
      if (group) {
        group.members.push(item);
        return groups;
      }
      const created = { listing: item, members: [item] };
      byAuthor.set(item.authorName, [...own, created]);
      groups.push(created);
      return groups;
    }, []);
  }

  const uniqueListings = (listings) => groupListings(listings).map((group) => group.listing);

  // Kết quả AI dùng lại được cho một bài: của chính nó, của khoá tạm trước đó, hoặc của bản rao cùng giá.
  function sharedAnalysis(listing, members, analyses) {
    const keys = [listing.key, listing.formerKey, ...members.flatMap((member) => [member.key, member.formerKey])];
    return keys.map((key) => key && analyses[key]).find((analysis) => analysis && analysis.listedPrice === listing.price);
  }

  /** Bản mới của analyses, thêm kết quả cho các bản rao trùng cùng giá (không hỏi AI lại). */
  function carryAnalyses(listings, analyses) {
    const known = analyses || {};
    const added = groupListings(listings).flatMap(({ members }) =>
      members.flatMap((member) => {
        const found = known[member.key] ? undefined : sharedAnalysis(member, members, known);
        return found ? [[member.key, found]] : [];
      })
    );
    return { ...known, ...Object.fromEntries(added) };
  }

  /** Giá so với giá tham khảo (0.7 = rẻ hơn 30%); null khi không có mốc. */
  const priceRatio = (analysis) => (analysis && analysis.price && analysis.reference ? analysis.price / analysis.reference : null);

  // Thứ tự hiển thị: 'newest' = bài thấy sau cùng lên đầu (mặc định); 'best' = hời trước, đắt cuối
  // ('pending' = chưa hỏi AI), cùng mức thì rẻ hơn giá tham khảo trước, rồi mới hơn trước.
  const VERDICT_RANK = { good: 0, fair: 1, pending: 2, unknown: 3, high: 4 };
  const byNewest = (a, b) => b.listing.firstSeenAt - a.listing.firstSeenAt;
  const byBest = (a, b) =>
    VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict] || (priceRatio(a.analysis) ?? 1) - (priceRatio(b.analysis) ?? 1) || byNewest(a, b);

  /**
   * Các dòng của trang "Kèo giá hời": [{ listing, analysis, verdict }]. sort: 'newest' | 'best'. filter: 'good' (chỉ hời),
   * 'worth' (mọi thứ trừ đắt) hoặc 'all'. Bài AI bảo không phải bài bán và người bán đã ẩn không hiện.
   */
  function selectRows({ listings, analyses, hiddenAuthors = [], filter = 'worth', query = '', sort = 'newest' }) {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    const matches = ({ listing, analysis }) => {
      const products = ((analysis && analysis.items) || []).map((item) => item.product);
      const haystack = normalize([listing.title, analysis && analysis.product, ...products, listing.groupName, listing.authorName].filter(Boolean).join(' '));
      return words.every((word) => haystack.includes(word));
    };
    const keeps = { good: (verdict) => verdict === 'good', worth: (verdict) => verdict !== 'high', all: () => true };
    const known = carryAnalyses(listings, analyses);
    return groupListings(listings)
      .filter(({ listing }) => !hiddenAuthors.includes(listing.authorName))
      .map(({ listing, members }) => {
        const analysis = known[listing.key] || null;
        return { listing, memberKeys: members.map((member) => member.key), analysis, verdict: analysis ? analysis.verdict : 'pending' };
      })
      .filter((row) => !(row.analysis && row.analysis.isSale === false) && (keeps[filter] || keeps.worth)(row.verdict) && matches(row))
      .sort(sort === 'best' ? byBest : byNewest);
  }

  const money = (amount) => `${new Intl.NumberFormat('vi-VN').format(amount)} ₫`;

  function alertOf(listing, analysis) {
    const usual = analysis.reference ? ` (thường ${money(analysis.reference)})` : '';
    const note = analysis.confidence === 'ai' ? ' · AI ước lượng' : '';
    const count = analysis.items ? analysis.items.length : 0;
    const among = count > 1 ? ` · trong bài ${count} món` : '';
    return {
      key: listing.key,
      url: listing.url,
      price: analysis.price,
      title: `Giá hời: ${analysis.product || listing.title}`,
      message: `${money(analysis.price)}${usual}${note}${among}`,
    };
  }

  /**
   * Bài AI/lịch sử giá đánh giá là hời, mới thấy trong 24 giờ. Mỗi bài báo một lần; mỗi lượt tối đa
   * MAX_ALERTS, bài rẻ hơn mốc nhiều nhất báo trước. Trả về { alerts, sent } (sent là bản mới).
   */
  function saleDealAlerts({ listings, analyses, sent, now }) {
    const known = carryAnalyses(listings, analyses);
    // Đã báo bản rao này (hoặc bản trùng với giá không cao hơn) thì thôi; rao lại rẻ hơn thì báo tiếp.
    const wasSent = ({ listing, members }) => members.some((member) => (sent || {})[member.key] && member.price <= listing.price);
    const hits = groupListings(listings)
      .filter((group) => {
        const analysis = known[group.listing.key];
        return analysis && analysis.isSale && analysis.verdict === 'good' && group.listing.firstSeenAt > now - ALERT_WINDOW_MS && !wasSent(group);
      })
      .map((group) => group.listing)
      .sort((a, b) => (priceRatio(known[a.key]) ?? 1) - (priceRatio(known[b.key]) ?? 1))
      .slice(0, MAX_ALERTS);
    return {
      alerts: hits.map((listing) => alertOf(listing, known[listing.key])),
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
    carryAnalyses,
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
