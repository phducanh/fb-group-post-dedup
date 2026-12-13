'use strict';

// Quản lý bản ghi bài đấu giá đã lưu: còn hạn / đã kết thúc, bài bị bỏ qua theo cài đặt,
// gộp bản ghi trùng, phủ thông tin nhập tay, đọc lại mẫu nội dung bằng bộ đọc mới nhất.
// Cách đọc một bài (hạn, giá, tên món) nằm ở auction-core.js; file này nạp sau nó và bổ sung
// các hàm vào cùng đối tượng AuctionCore (trên trang) hoặc trả về gộp cả hai (khi require).
(function (root) {
  const core = typeof module !== 'undefined' && module.exports ? require('./auction-core.js') : root.AuctionCore;
  const {
    MAX_POSTS_OPTIONS,
    DEFAULT_MAX_POSTS,
    highestPrice,
    parseAuctionPost,
    productName,
    conditionOf,
    conditionsOf,
    parseLotBid,
    isBuyoutComment,
    mergeLots,
    lotsFromBids,
    textKey,
    normalize,
    CONDITION_SEPARATOR,
  } = core;

  const MINUTE_MS = 60 * 1000;
  const DAY_MS = 24 * 60 * MINUTE_MS;

  function numericId(record) {
    return /^\d+$/.test(record.postId || '') ? BigInt(record.postId) : null;
  }

  // Id bài chỉ so được thứ tự khi cùng nhóm và cùng dạng (số chữ số): mỗi dãy id tăng riêng.
  const seriesKey = (record) => `${record.groupKey}|${String(record.postId).length}`;

  // Chỉ mục của từng danh sách mốc, dựng một lần để không phải duyệt cả danh sách cho mỗi bài.
  // Dựa trên việc danh sách không bị sửa tại chỗ (đổi dữ liệu thì tạo mảng mới).
  const anchorIndexes = new WeakMap();

  // Mỗi dãy id: các mốc theo id tăng dần, earliest = ngày đăng sớm nhất từ mốc đó trở về sau.
  function indexAnchors(anchors) {
    const series = new Map();
    anchors.forEach((anchor) => {
      const id = anchor.postedAt ? numericId(anchor) : null;
      if (id === null) return;
      const key = seriesKey(anchor);
      if (!series.has(key)) series.set(key, []);
      series.get(key).push({ id, earliest: anchor.postedAt });
    });
    series.forEach((entries) => {
      entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (let i = entries.length - 2; i >= 0; i -= 1) entries[i].earliest = Math.min(entries[i].earliest, entries[i + 1].earliest);
    });
    return series;
  }

  // Ngày đăng sớm nhất trong các mốc cùng dãy có id lớn hơn; Infinity nếu không có.
  function earliestLaterPost(record, id, anchors) {
    if (!anchorIndexes.has(anchors)) anchorIndexes.set(anchors, indexAnchors(anchors));
    const entries = anchorIndexes.get(anchors).get(seriesKey(record)) || [];
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (entries[middle].id > id) high = middle;
      else low = middle + 1;
    }
    return low < entries.length ? entries[low].earliest : Infinity;
  }

  /**
   * Bài đăng trước mốc cutoff chưa? Có ngày đăng thì so trực tiếp. Không có thì dùng hai
   * cận chắc chắn: bài được đăng trước lần đầu extension thấy nó, và trước mọi bài có id lớn
   * hơn trong cùng dãy id (id tăng theo thời gian) đã biết ngày đăng. Không chắc thì coi là chưa quá hạn.
   */
  function isOlderThan(record, cutoff, anchors = []) {
    if (record.postedAt) return record.postedAt < cutoff;
    const latestPossible = record.firstSeenAt || Infinity;
    const id = numericId(record);
    const bound = id === null ? latestPossible : Math.min(latestPossible, earliestLaterPost(record, id, anchors));
    return bound < cutoff;
  }

  const DEFAULT_SETTINGS = Object.freeze({ maxAgeDays: 5, skipLockedComments: true, maxPosts: DEFAULT_MAX_POSTS });

  function readSettings(stored) {
    const days = Number(stored && stored.auctionMaxAgeDays);
    const skip = stored && stored.auctionSkipLocked;
    const maxPosts = stored && stored.auctionMaxPosts;
    return {
      maxAgeDays: Number.isFinite(days) && days > 0 ? days : DEFAULT_SETTINGS.maxAgeDays,
      skipLockedComments: typeof skip === 'boolean' ? skip : DEFAULT_SETTINGS.skipLockedComments,
      maxPosts: MAX_POSTS_OPTIONS.includes(maxPosts) ? maxPosts : DEFAULT_SETTINGS.maxPosts,
    };
  }

  // Bài bị bỏ qua theo cài đặt: khoá bình luận, hoặc đăng quá số ngày tối đa.
  // Đã kết thúc: có người mua đứt, bài đã bị xoá/ẩn, hoặc đã qua hạn.
  function isEnded(record, now) {
    if (record.boughtOut || record.unavailable || record.done) return true;
    return Boolean(record.deadlineAt) && record.deadlineAt <= now;
  }

  // Sau hạn chừng này mới coi là xong hẳn (hạn đọc được có thể lệch vài phút).
  const FINISHED_GRACE_MS = 30 * MINUTE_MS;

  // Vừa quá hạn chưa tới 30 phút (còn giờ tỉa, hạn đọc được có thể lệch): vẫn coi là đang diễn ra.
  function isInGracePeriod(record, now) {
    if (record.boughtOut || record.unavailable || record.done || !record.deadlineAt) return false;
    return record.deadlineAt <= now && record.deadlineAt > now - FINISHED_GRACE_MS;
  }

  // Đang diễn ra hoặc vừa quá hạn <30 phút (hạn cũ nhất trước) -> không đọc được hạn
  // -> đã kết thúc hẳn (mới kết thúc trước).
  function compareByDeadline(now) {
    const rank = (record) => {
      if (isInGracePeriod(record, now)) return 0;
      return isEnded(record, now) ? 2 : record.deadlineAt ? 0 : 1;
    };
    return (a, b) => {
      const byRank = rank(a) - rank(b);
      if (byRank !== 0) return byRank;
      if (rank(a) === 0) return a.deadlineAt - b.deadlineAt;
      if (rank(a) === 2) return (b.deadlineAt || 0) - (a.deadlineAt || 0);
      return b.updatedAt - a.updatedAt;
    };
  }

  /**
   * Bài đã xong, không cần mở lại ở các lượt quét sau: có người mua đứt, bị xoá/ẩn, được
   * đánh dấu xong bằng tay, hoặc đã qua hạn và đã từng được mở qua link để đọc.
   */
  function isFinished(record, now) {
    if (record.boughtOut || record.unavailable || record.done) return true;
    return Boolean(record.deadlineAt && record.deepScannedAt) && record.deadlineAt < now - FINISHED_GRACE_MS;
  }

  /**
   * Giá đang lưu đã là giá chốt: đã mua đứt, hoặc bài được mở qua link sau hạn đủ lâu (đã thấy hết các
   * lượt trả giá phút cuối).
   */
  function hasFinalPrice(record) {
    if (record.boughtOut) return true;
    return Boolean(record.deadlineAt && record.deepScannedAt >= record.deadlineAt + FINISHED_GRACE_MS);
  }

  // Bài đã hết hạn mà giá đang lưu đọc trước lúc kết thúc: cần mở lại một lần để lấy giá chốt.
  function needsFinalScan(record, now) {
    if (!record.postId || !record.deadlineAt || record.unavailable || record.done) return false;
    return record.deadlineAt < now - FINISHED_GRACE_MS && !hasFinalPrice(record);
  }

  /**
   * Phủ thông tin nhập tay (record.manual) lên thông tin quét được. Không ghi đè vào bản ghi
   * để lần quét sau vẫn cập nhật phần còn lại; giá quét được giữ ở scannedPrice để so.
   * manual: { deadlineAt, price, startPrice, buyNowPrice, product, done }
   */
  function applyManual(record) {
    const manual = record.manual;
    if (!manual) return record;
    const next = { ...record };
    if (manual.product) next.product = manual.product;
    if (manual.deadlineAt) {
      next.deadlineAt = manual.deadlineAt;
      next.deadlineApproximate = false;
      next.deadlineRaw = 'Nhập tay';
    }
    if (manual.price) {
      next.scannedPrice = highestPrice(record);
      next.highestBid = manual.price;
      next.currentPrice = null;
      next.lots = {};
    }
    if (manual.startPrice != null) next.startPrice = manual.startPrice;
    if (manual.buyNowPrice) next.buyNowPrice = manual.buyNowPrice;
    if (manual.stepPrice) next.stepPrice = manual.stepPrice;
    if (manual.done) next.done = true;
    return next;
  }

  // Id bài trong link Facebook dán vào: /posts/<id>, /permalink/<id>, ?story_fbid=<id>.
  function postIdFromLink(text) {
    const match = String(text || '').match(
      /\/(?:posts|permalink)\/(\d+|pfbid\w+)|[?&](?:story_fbid|multi_permalinks)=(\d+|pfbid\w+)/
    );
    return match ? match[1] || match[2] : '';
  }

  function isNumericPostId(record) {
    return /^\d+$/.test(record.postId || '');
  }

  // Bản tạm (chưa có id) mang textKey trong khoá: "<nhóm>:t<textKey>".
  function textKeyOf(record) {
    if (record.textKey) return record.textKey;
    const match = /:t(\w+)(?:-\w+)?$/.exec(record.key || '');
    return match ? match[1] : '';
  }

  const TEXT_FIELDS = [
    'title', 'product', 'condition', 'text', 'textLength', 'deadlineAt', 'deadlineRaw', 'deadlineApproximate',
    'startPrice', 'currentPrice', 'buyNowPrice', 'stepPrice', 'truncated', 'bodyKey',
  ];

  /**
   * Người trả giá cao nhất (đọc từ bình luận): { name, profileUrl, amount }. Mức cao hơn thắng; bằng nhau thì
   * giữ người trả trước (đã thấy trước đó). Thiếu bên nào thì lấy bên còn lại.
   */
  function pickBidder(current, candidate) {
    if (!candidate) return current || null;
    if (!current) return candidate;
    return candidate.amount > current.amount ? candidate : current;
  }

  function maxOrNull(...values) {
    const present = values.filter((value) => value > 0);
    return present.length ? Math.max(...present) : null;
  }

  // Gộp hai bản ghi của cùng một bài: giữ khoá/link của bản có id số, nội dung của bản đọc
  // được dài hơn, giá và lượt trả giá lớn nhất, trạng thái "đã kết thúc" nếu bản nào có.
  function combineRecords(a, b) {
    const score = (record) => (isNumericPostId(record) ? 4 : record.postId ? 2 : 0) + (record.truncated ? 0 : 1);
    const [keep, drop] = score(b) > score(a) ? [b, a] : [a, b];
    const richer = (keep.textLength || 0) >= (drop.textLength || 0) ? keep : drop;
    const merged = { ...drop, ...keep };
    TEXT_FIELDS.forEach((field) => {
      merged[field] = richer[field];
    });
    return {
      ...merged,
      textKey: textKeyOf(keep) || textKeyOf(drop),
      firstSeenAt: Math.min(keep.firstSeenAt || Infinity, drop.firstSeenAt || Infinity) || keep.firstSeenAt,
      updatedAt: Math.max(keep.updatedAt || 0, drop.updatedAt || 0),
      highestBid: maxOrNull(keep.highestBid, drop.highestBid),
      bidCount: Math.max(keep.bidCount || 0, drop.bidCount || 0),
      deepScannedAt: maxOrNull(keep.deepScannedAt, drop.deepScannedAt),
      postedAt: keep.postedAt || drop.postedAt || null,
      imageUrl: keep.imageUrl || drop.imageUrl || '',
      ...core.mergeImages(drop, keep),
      boughtOut: Boolean(keep.boughtOut || drop.boughtOut),
      highestBidder: pickBidder(drop.highestBidder, keep.highestBidder),
      lots: mergeLots(drop.lots, keep.lots),
      ...(keep.manual || drop.manual ? { manual: { ...drop.manual, ...keep.manual } } : {}),
    };
  }

  // Hai bản đọc có phải cùng một nội dung? Bản bị cắt chỉ cần là phần đầu của bản kia; hai bản đầy đủ phải
  // cùng dấu vân tay (hoặc một bản bị Facebook dựng lặp hai lần). Thiếu nội dung thì không phủ nhận được.
  function isSameContent(a, b) {
    const [short, long] = [core.comparableText(a.text), core.comparableText(b.text)].sort((x, y) => x.length - y.length);
    if (!short) return true;
    if (!long.startsWith(short)) return false;
    if (a.truncated || b.truncated || !a.bodyKey || !b.bodyKey) return true;
    return a.bodyKey === b.bodyKey || long === `${short} ${short}`;
  }

  /**
   * Gộp các bản ghi trùng của cùng một bài: cùng nhóm, cùng đầu bài (textKey), cùng nội dung, và ít nhất
   * một bản không có id số (bản tạm hoặc id dạng pfbid). Hai id số khác nhau luôn là hai bài khác nhau,
   * vì người bán hay dùng chung một mẫu bài cho nhiều món. Bản bị cắt khớp nhiều bài thì để nguyên.
   * records: { key: record } -> { key: record }
   */
  function dedupeRecords(records) {
    const all = Object.values(records || {});
    const result = {};
    const seen = new Map();
    // Bản có id số xét trước, để bản tạm/pfbid được so với mọi bài cùng mở đầu.
    [...all.filter(isNumericPostId), ...all.filter((record) => !isNumericPostId(record))].forEach((record) => {
      const head = textKeyOf(record);
      const twinKey = `${record.groupKey}|${head}`;
      const twins = (head && seen.get(twinKey)) || [];
      const matches = isNumericPostId(record) ? [] : twins.filter((twin) => isSameContent(twin, record));
      if (matches.length === 0 || (record.truncated && matches.length > 1)) {
        result[record.key] = record;
        if (head) seen.set(twinKey, [...twins, record]);
        return;
      }
      const [twin] = matches;
      delete result[twin.key];
      const merged = combineRecords(twin, record);
      result[merged.key] = merged;
      seen.set(twinKey, twins.map((other) => (other === twin ? merged : other)));
    });
    // Giữ thứ tự khoá ban đầu để nơi gọi so được "có gì đổi không".
    const order = Object.keys(records || {}).filter((key) => result[key]);
    return Object.fromEntries([...order, ...Object.keys(result)].map((key) => [key, result[key]]));
  }

  /**
   * Danh sách bài bị bỏ qua khi quét (để đối chiếu xem có sót bài đấu giá không): thêm mục mới, bỏ bài
   * sau đó đã được nhận, giữ các mục thấy gần nhất. Trả về đối tượng mới.
   */
  function mergeSkipped(stored, entries, recordedKeys, limit) {
    const recorded = new Set(recordedKeys);
    const all = { ...stored, ...Object.fromEntries(entries.map((entry) => [entry.key, entry])) };
    const kept = Object.values(all)
      .filter((entry) => !recorded.has(entry.key))
      .sort((a, b) => b.seenAt - a.seenAt)
      .slice(0, limit);
    return Object.fromEntries(kept.map((entry) => [entry.key, entry]));
  }

  function isExcluded(record, settings, now, anchors) {
    if (settings.skipLockedComments && record.commentsLocked) return true;
    return isOlderThan(record, now - settings.maxAgeDays * DAY_MS, anchors);
  }

  const PRICE_FIELDS = ['startPrice', 'currentPrice', 'buyNowPrice', 'stepPrice'];
  // Comment có con số mà không đọc được thành giá: có thể là kiểu trả giá chưa hỗ trợ.
  const MAX_UNREAD_COMMENTS = 20;

  function hasLotPrice(record) {
    return Object.values(record.lots || {}).some((lot) => lot.highestBid > 0);
  }

  /**
   * Thông tin còn thiếu của một bài: 'link' (chưa có id bài), 'content' (mới đọc được phần đầu,
   * còn "Xem thêm"), 'deadline' (chưa đọc được hạn), 'price' (không có giá nào). Bài đã có người mua đứt hoặc đã bị xoá thì không cần hạn/giá.
   */
  function missingInfo(record) {
    const missing = [];
    if (!record.postId) missing.push('link');
    if (record.boughtOut || record.unavailable || record.done) return missing;
    if (record.truncated) missing.push('content');
    if (!record.deadlineAt) missing.push('deadline');
    const hasPrice = highestPrice(record) || record.startPrice != null || hasLotPrice(record);
    if (!hasPrice) missing.push('price');
    return missing;
  }

  /**
   * Những gì đọc được từ một bài dù còn thiếu thông tin khác: ưu tiên bản ghi đã lưu, chỗ nào
   * chưa có thì đọc lại từ nội dung. Bài mới đọc được phần đầu thì tên món chỉ là đoán tạm.
   */
  function scrapedFacts(record, text, reference) {
    const source = String(text || record.text || '');
    const parsed = parseAuctionPost(source, record.firstSeenAt || reference);
    const stored = String(record.product || '').trim();
    const product = stored || parsed.product || '';
    const conditions = record.condition ? record.condition.split(CONDITION_SEPARATOR).filter(Boolean) : conditionsOf(source);
    const deadline = record.deadlineAt ? record.deadlineAt : parsed.deadline ? parsed.deadline.at : null;
    const approximate = record.deadlineAt ? Boolean(record.deadlineApproximate) : Boolean(parsed.deadline && parsed.deadline.approximate);
    return {
      product,
      isProductProvisional: Boolean(product && !stored && record.truncated),
      conditions,
      deadlineAt: deadline,
      deadlineApproximate: approximate,
      startPrice: record.startPrice ?? parsed.startPrice,
      price: highestPrice(record) || parsed.currentPrice || null,
      buyNowPrice: record.buyNowPrice || parsed.buyNowPrice || null,
      stepPrice: record.stepPrice || parsed.stepPrice || null,
      bidCount: record.bidCount || 0,
      lotCount: Object.keys(record.lots || parsed.lots || {}).length,
      boughtOut: Boolean(record.boughtOut || parsed.soldOut),
      authorName: record.authorName || '',
      groupName: record.groupName || '',
    };
  }

  function unreadComments(comments) {
    return comments
      .map((comment) => String(comment || '').trim())
      .filter((comment) => /\d/.test(comment) && !parseLotBid(comment) && !isBuyoutComment(comment))
      .slice(0, MAX_UNREAD_COMMENTS);
  }

  const REREAD_FIELDS = ['deadlineAt', 'startPrice', 'currentPrice', 'buyNowPrice', 'stepPrice'];

  // Nội dung lưu đủ cả bài thì đọc lại toàn bộ hạn và giá, sửa cả giá trị bản đọc cũ hiểu sai.
  // Chỉ lưu phần đầu bài thì giữ nguyên, vì giá có thể nằm ở phần không lưu.
  function rereadStored(record) {
    const isComplete = record.text && !record.truncated && record.textLength <= record.text.length;
    if (!isComplete || !record.firstSeenAt) return record;
    const { deadline, startPrice, currentPrice, buyNowPrice, stepPrice } = parseAuctionPost(record.text, record.firstSeenAt);
    const values = { deadlineAt: deadline ? deadline.at : null, startPrice, currentPrice, buyNowPrice, stepPrice };
    if (REREAD_FIELDS.every((field) => (record[field] ?? null) === values[field])) return record;
    return {
      ...record,
      ...values,
      deadlineRaw: deadline ? deadline.raw : '',
      deadlineApproximate: deadline ? deadline.approximate : false,
    };
  }

  // Đọc lại nội dung tốn gần 1 ms mỗi bài mà giao diện làm lại sau mỗi lần dữ liệu đổi, nên nhớ kết quả
  // theo nội dung của (bản ghi, mẫu). result = null nghĩa là bản ghi không cần sửa gì.
  const REPARSE_CACHE_LIMIT = 2000;
  const reparseCache = new Map();

  /**
   * Đọc lại mẫu nội dung đã lưu (nội dung bài + comment chưa đọc được) bằng bộ đọc hiện tại,
   * chỉ điền thông tin còn thiếu. Dùng sau khi cập nhật extension để sửa bài cũ không cần mở lại.
   * Kết quả có thể dùng chung giữa các lần gọi: không sửa tại chỗ.
   */
  function reparseFromSample(stored, sample) {
    // Không có mốc thời gian thì hạn được tính theo "bây giờ", không nhớ được.
    const isStable = stored.key && (stored.firstSeenAt || !sample || sample.capturedAt);
    if (!isStable) return reparse(stored, sample);
    const signature = JSON.stringify([stored, sample || null]);
    const cached = reparseCache.get(stored.key);
    if (cached && cached.signature === signature) return cached.result || stored;
    const result = reparse(stored, sample);
    if (reparseCache.size >= REPARSE_CACHE_LIMIT) reparseCache.clear();
    reparseCache.set(stored.key, { signature, result: result === stored ? null : result });
    return result;
  }

  // Bài lưu từ bản đọc cũ có thể bị lặp đôi hoặc dính nút "Ẩn bớt".
  function tidyStored(record) {
    const text = core.tidyPostText(record.text);
    return !record.text || text === record.text ? record : { ...record, text, textLength: text.length };
  }

  function reparse(stored, sample) {
    const record = rereadStored(tidyStored(stored));
    // Tên sản phẩm luôn tính lại bằng bộ đọc hiện tại, từ nội dung đầy đủ nhất đang có.
    // Bài mới đọc được phần đầu thì phần đó thường là nội quy, không đoán tên món từ đó.
    const source = record.text || (sample && sample.text) || '';
    const product = record.truncated ? record.product : productName(source) || record.product || productName(record.title);
    // Tình trạng cũng tính lại từ nội dung đang có, để bài lưu từ bản đọc cũ được bổ sung đủ.
    const condition = conditionOf(source) || record.condition;
    const base = { ...record, product, ...(condition ? { condition } : {}) };
    if (!sample || !sample.text) {
      return product === record.product && condition === record.condition ? record : base;
    }
    const parsed = parseAuctionPost(sample.text, record.firstSeenAt || sample.capturedAt);
    const next = base;
    if (!next.condition && parsed.condition) next.condition = parsed.condition;
    if (!next.deadlineAt && parsed.deadline) {
      next.deadlineAt = parsed.deadline.at;
      next.deadlineRaw = parsed.deadline.raw;
      next.deadlineApproximate = parsed.deadline.approximate;
    }
    PRICE_FIELDS.forEach((field) => {
      if (next[field] == null && parsed[field] != null) next[field] = parsed[field];
    });
    if (parsed.soldOut) next.boughtOut = true;
    if ((sample.unreadComments || []).some(isBuyoutComment)) next.boughtOut = true;

    const lotBids = (sample.unreadComments || []).map(parseLotBid).filter(Boolean);
    const titles = Object.fromEntries(Object.entries(parsed.lots).map(([lot, title]) => [lot, { title }]));
    const lots = mergeLots(next.lots, titles, lotsFromBids(lotBids));
    if (Object.keys(lots).length > 0) next.lots = lots;
    const highest = maxOrNull(next.highestBid, ...lotBids.map((bid) => bid.amount));
    if (highest) next.highestBid = highest;
    return next;
  }

  // Tiêu đề chung của Facebook (có sẵn trong trang, kể cả khi ẩn) không phải tên nhóm: "Trang chủ", "Thông báo"...
  const GENERIC_HEADINGS = new Set([
    'trang chu', 'home', 'facebook', 'thong bao', 'notifications', 'tin nhan', 'messages', 'messenger', 'menu',
    'watch', 'video', 'marketplace', 'nhom', 'groups', 'ban be', 'friends', 'tim kiem', 'search', 'bai viet',
    'posts', 'bang tin', 'news feed', 'feed', 'gioi thieu', 'about', 'thanh vien', 'members', 'cuoc tro chuyen',
    'chats', 'doan chat', 'tin', 'stories', 'reels', 'dang nhap', 'log in', 'ket qua tim kiem', 'search results',
  ]);
  const TITLE_NOTIFICATION_COUNT = /^\(\d+\+?\)\s*/;
  const TITLE_SUFFIX = /\s*[|\-–·]\s*facebook\s*$/i;

  const squash = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const foldName = (text) => normalize(squash(text)).replace(/[^a-z0-9 ]/g, '').trim();

  /** Tên có phải tiêu đề chung của Facebook (hoặc rỗng) chứ không phải tên một nhóm? */
  function isGenericGroupName(name) {
    const folded = foldName(name);
    return folded.length < 2 || GENERIC_HEADINGS.has(folded);
  }

  /**
   * Chọn tên nhóm từ các tiêu đề h1 của trang (theo thứ tự ưu tiên), bỏ tiêu đề chung. Không có thì thử
   * lấy từ tiêu đề tab ("(3) Tên nhóm | Facebook"). Không chắc thì trả về '' để giữ tên đã lưu trước đó.
   */
  function pickGroupName({ headings = [], title = '' } = {}) {
    const fromHeading = headings.map(squash).find((heading) => !isGenericGroupName(heading));
    if (fromHeading) return fromHeading;
    const fromTitle = squash(String(title || '').replace(TITLE_NOTIFICATION_COUNT, '').replace(TITLE_SUFFIX, ''));
    return isGenericGroupName(fromTitle) ? '' : fromTitle;
  }

  /**
   * Sửa tên nhóm đã lưu sai (vd. "Trang chủ" do bản đọc cũ): bản ghi có tên chung hoặc rỗng nhận tên tốt nhất
   * (xuất hiện nhiều nhất) của cùng nhóm; nhóm chưa có tên tốt thì để rỗng. Trả về mảng mới, không sửa đầu vào.
   */
  function repairGroupNames(records) {
    const votes = new Map();
    records.forEach((record) => {
      if (isGenericGroupName(record.groupName)) return;
      const byName = votes.get(record.groupKey) || new Map();
      byName.set(record.groupName, (byName.get(record.groupName) || 0) + 1);
      votes.set(record.groupKey, byName);
    });
    const best = (groupKey) => {
      const byName = votes.get(groupKey);
      return byName ? [...byName].sort((a, b) => b[1] - a[1])[0][0] : '';
    };
    return records.map((record) => (isGenericGroupName(record.groupName) ? { ...record, groupName: best(record.groupKey) } : record));
  }

  const api = {
    isGenericGroupName,
    pickBidder,
    pickGroupName,
    repairGroupNames,
    isOlderThan,
    isExcluded,
    isEnded,
    isInGracePeriod,
    compareByDeadline,
    isFinished,
    hasFinalPrice,
    needsFinalScan,
    applyManual,
    postIdFromLink,
    dedupeRecords,
    mergeSkipped,
    missingInfo,
    unreadComments,
    reparseFromSample,
    scrapedFacts,
    readSettings,
    DEFAULT_SETTINGS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ...core, ...api };
  } else {
    Object.assign(root.AuctionCore, api);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
