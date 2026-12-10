(function (root) {
  'use strict';

  const SHINGLE_SIZE = 3;
  const MIN_SHINGLES_FOR_FUZZY = 5;
  // Bài bị cắt "Xem thêm" thường chỉ còn vài chữ nên ngưỡng tối thiểu phải thấp.
  const MIN_TEXT_LENGTH = 10;
  // Khi không chắc cùng người đăng, văn bản ngắn quá dễ trùng nhầm ("còn hàng ạ").
  const MIN_TEXT_LENGTH_WITHOUT_AUTHOR_MATCH = 20;
  const UNKNOWN_AUTHOR_MIN_THRESHOLD = 0.95;
  const IDENTITY_PREFIX_LENGTH = 200;
  const FNV_OFFSET_BASIS = 0x811c9dc5;
  const FNV_PRIME = 0x01000193;

  // aria-label của comment: "Bình luận dưới tên X…", "Phản hồi bình luận của X…",
  // "Comment by X…", "Reply by X…". Bài viết không bắt đầu bằng các cụm này.
  const COMMENT_LABEL_PATTERN = /^(bình luận|phản hồi|comment|reply)/i;

  const FACEBOOK_HOST_PATTERN = /(^|\.)facebook\.com$/i;
  // Link bài / bình luận, không phải trang cá nhân.
  const POST_PATH = /\/(?:posts|permalink)\/|^\/(?:permalink|story)\.php$/;
  const GROUP_USER_PATH = /^\/groups\/[^/]+\/user\/(\d+)\/?$/;
  const PROFILE_ID_PATH = '/profile.php';

  // Nút xác nhận trong hộp thoại chặn của Facebook (không khớp "Hủy"/"Cancel").
  const CONFIRM_BUTTON_PATTERN = /^(chặn|block|xác nhận|confirm)$/i;
  const DEFAULT_POLL_MS = 50;

  const DEFAULT_OPTIONS = Object.freeze({
    threshold: 0.85,
    sameAuthorOnly: true,
  });

  const PERSIST_DEFAULTS = Object.freeze({
    ttlMs: 24 * 60 * 60 * 1000,
    maxEntries: 500,
  });

  function normalizeText(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\b(xem them|see more)\s*$/, '')
      .trim();
  }

  function isCommentLabel(label) {
    return COMMENT_LABEL_PATTERN.test(String(label || '').trim());
  }

  // Facebook bỏ qua element.click() trên menu và hộp thoại; cần chuỗi sự kiện chuột
  // đầy đủ như người dùng thật.
  const CLICK_SEQUENCE = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];

  function realisticClick(node) {
    const rect = node.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: 0,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    };
    CLICK_SEQUENCE.forEach((type) => {
      const EventType = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      node.dispatchEvent(new EventType(type, init));
    });
  }

  // So tên không phân biệt hoa thường, dấu và dạng Unicode (NFC/NFD).
  function matchesName(text, name) {
    if (!name) return true;
    return normalizeText(text).includes(normalizeText(name));
  }

  // Thăm dò find() cho tới khi có kết quả hoặc hết thời gian; trả về null nếu hết giờ.
  function waitFor(find, timeoutMs, pollMs = DEFAULT_POLL_MS) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const timer = setInterval(() => {
        const found = find();
        if (found || Date.now() - startedAt >= timeoutMs) {
          clearInterval(timer);
          resolve(found || null);
        }
      }, pollMs);
    });
  }

  // Link tác giả comment -> URL trang cá nhân sạch (bỏ tham số theo dõi). Chỉ nhận
  // host facebook.com; trả về '' nếu không dựng được.
  function toProfileUrl(href, baseUrl) {
    if (!href) return '';
    let url;
    try {
      url = new URL(href, baseUrl);
    } catch (_error) {
      return '';
    }
    if (!FACEBOOK_HOST_PATTERN.test(url.hostname)) return '';

    const groupUser = url.pathname.match(GROUP_USER_PATH);
    if (groupUser) return `${url.origin}${PROFILE_ID_PATH}?id=${groupUser[1]}`;

    if (url.pathname === PROFILE_ID_PATH) {
      const id = url.searchParams.get('id');
      return id ? `${url.origin}${PROFILE_ID_PATH}?id=${id}` : '';
    }
    if (url.pathname === '/' || POST_PATH.test(url.pathname)) return '';
    return `${url.origin}${url.pathname}`;
  }

  // FNV-1a 32-bit. Chỉ cần ổn định và gọn để lưu; không dùng cho bảo mật.
  function hashString(value) {
    let hash = FNV_OFFSET_BASIS;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, FNV_PRIME);
    }
    return hash >>> 0;
  }

  function buildShingles(normalized) {
    const words = normalized.split(' ').filter(Boolean);
    if (words.length === 0) return new Set();
    if (words.length <= SHINGLE_SIZE) return new Set([hashString(words.join(' '))]);

    const shingles = new Set();
    for (let i = 0; i <= words.length - SHINGLE_SIZE; i += 1) {
      shingles.add(hashString(words.slice(i, i + SHINGLE_SIZE).join(' ')));
    }
    return shingles;
  }

  // Fingerprint chỉ giữ hash nên lưu xuống máy được mà không lộ nội dung bài.
  function buildFingerprint(text) {
    const normalized = normalizeText(text);
    return {
      length: normalized.length,
      digest: hashString(normalized),
      prefixDigest: hashString(normalized.slice(0, IDENTITY_PREFIX_LENGTH)),
      shingles: buildShingles(normalized),
    };
  }

  // Overlap coefficient: so khớp được cả khi một bản bị cắt ngắn ("Xem thêm").
  function similarity(a, b) {
    if (!a.length || !b.length) return 0;
    if (a.length === b.length && a.digest === b.digest) return 1;

    const [smaller, larger] =
      a.shingles.size <= b.shingles.size ? [a, b] : [b, a];
    if (smaller.shingles.size < MIN_SHINGLES_FOR_FUZZY) return 0;

    let shared = 0;
    smaller.shingles.forEach((shingle) => {
      if (larger.shingles.has(shingle)) shared += 1;
    });
    return shared / smaller.shingles.size;
  }

  function sharesAny(a, b) {
    return Boolean(a && b) && a.some((value) => b.includes(value));
  }

  // Cùng tin rao Marketplace, hoặc bài chia sẻ cùng trỏ tới một bài: trùng mà không cần
  // so nội dung (bài chia sẻ hay tin rao thường có rất ít chữ của chính bài đăng). Nội
  // dung là của bài gốc nên không xét người chia sẻ (sameAuthorOnly không áp dụng).
  function sharesReference(original, candidate) {
    return (
      sharesAny(original.listingIds, candidate.listingIds) ||
      sharesAny(original.linkedPostIds, candidate.linkedPostIds)
    );
  }

  function isDuplicateOf(original, candidate, fingerprint, options) {
    if (sharesReference(original, candidate)) return true;

    const bothAuthorsKnown = Boolean(original.authorKey && candidate.authorKey);
    if (
      options.sameAuthorOnly &&
      bothAuthorsKnown &&
      original.authorKey !== candidate.authorKey
    ) {
      return false;
    }

    if (fingerprint.length < MIN_TEXT_LENGTH) return false;

    const isAuthorConfirmed = options.sameAuthorOnly && bothAuthorsKnown;
    if (!isAuthorConfirmed && fingerprint.length < MIN_TEXT_LENGTH_WITHOUT_AUTHOR_MATCH) {
      return false;
    }

    const needsStrictMatch = options.sameAuthorOnly && !bothAuthorsKnown;
    const threshold = needsStrictMatch
      ? Math.max(options.threshold, UNKNOWN_AUTHOR_MIN_THRESHOLD)
      : options.threshold;

    return similarity(original.fingerprint, fingerprint) >= threshold;
  }

  // postId có thể là id của bài được chia sẻ (link thời gian của Facebook thường là "#"),
  // nên kèm nhóm + tác giả để các lượt chia sẻ cùng một bài ở nhiều nhóm không bị coi
  // là cùng một bài render lại.
  function identityOf(post, fingerprint) {
    if (post.postId) return `id:${post.postId}|${post.groupKey || ''}|${post.authorKey || ''}`;
    return `tx:${post.groupKey || ''}|${post.authorKey || ''}|${fingerprint.prefixDigest}`;
  }

  function summarize(entry) {
    return {
      identity: entry.identity,
      authorName: entry.authorName || '',
      groupName: entry.groupName || '',
      postId: entry.postId || '',
    };
  }

  function serializeEntry(entry) {
    return {
      identity: entry.identity,
      postId: entry.postId || '',
      authorKey: entry.authorKey || '',
      authorName: entry.authorName || '',
      groupKey: entry.groupKey || '',
      groupName: entry.groupName || '',
      listingIds: entry.listingIds,
      linkedPostIds: entry.linkedPostIds,
      seenAt: entry.seenAt,
      length: entry.fingerprint.length,
      digest: entry.fingerprint.digest,
      shingles: [...entry.fingerprint.shingles],
    };
  }

  function toIdList(value) {
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string' && id) : [];
  }

  // Dữ liệu đọc từ storage là input bên ngoài: kiểm tra hình dạng trước khi dùng.
  function isValidSavedEntry(saved) {
    return (
      saved !== null &&
      typeof saved === 'object' &&
      typeof saved.identity === 'string' &&
      Number.isFinite(saved.seenAt) &&
      Number.isFinite(saved.length) &&
      Number.isFinite(saved.digest) &&
      Array.isArray(saved.shingles) &&
      saved.shingles.every(Number.isFinite)
    );
  }

  function deserializeEntry(saved) {
    return {
      identity: saved.identity,
      postId: String(saved.postId || ''),
      authorKey: String(saved.authorKey || ''),
      authorName: String(saved.authorName || ''),
      groupKey: String(saved.groupKey || ''),
      groupName: String(saved.groupName || ''),
      listingIds: toIdList(saved.listingIds),
      linkedPostIds: toIdList(saved.linkedPostIds),
      seenAt: saved.seenAt,
      fingerprint: {
        length: saved.length,
        digest: saved.digest,
        prefixDigest: 0,
        shingles: new Set(saved.shingles),
      },
    };
  }

  /**
   * Registry ghi nhớ các bài đã thấy. Cùng một bài bị React render lại (cùng
   * postId hoặc cùng nhóm+tác giả+nội dung) luôn trả về kết quả cũ, nên không
   * bao giờ tự coi mình là bản trùng. Bài gốc có thể snapshot()/restore() để
   * nhớ giữa các lần mở trang (chỉ lưu hash, có hạn dùng).
   *
   * post: { postId, authorKey, authorName, groupKey, groupName, text,
   *   listingIds?: string[] (id tin rao Marketplace), linkedPostIds?: string[] (id các bài
   *   mà bài này trỏ tới, gồm cả bài được chia sẻ) }
   * options.isNewerThan(originalIdentity, post): nếu trả true thì bài này MỚI hơn bản gốc
   *   đang giữ, nên nó trở thành bản hiện còn bản cũ bị hạ thành bản trùng.
   * trả về null (không đủ nội dung để so) hoặc
   *   { status: 'new' | 'duplicate', identity, original: {identity, authorName, groupName,
   *     postId} | null, supersedes?: {identity, ...} }  (supersedes chỉ có ở lần phân loại đó)
   */
  function createRegistry({ now = Date.now } = {}) {
    let results = new Map();
    let originals = [];
    let restoredCount = 0;

    function newEntryFor(post, fingerprint, identity) {
      return {
        postId: post.postId,
        authorKey: post.authorKey,
        authorName: post.authorName,
        groupKey: post.groupKey,
        groupName: post.groupName,
        listingIds: toIdList(post.listingIds),
        linkedPostIds: toIdList(post.linkedPostIds),
        identity,
        fingerprint,
        seenAt: now(),
      };
    }

    function classify(post, rawOptions) {
      const options = { ...DEFAULT_OPTIONS, ...rawOptions };
      const fingerprint = buildFingerprint(post.text);
      // Tin rao Marketplace có id riêng nên phân loại được cả khi chưa đọc được chữ.
      const hasListing = toIdList(post.listingIds).length > 0;
      if (fingerprint.length < MIN_TEXT_LENGTH && !hasListing) return null;

      const identity = identityOf(post, fingerprint);
      const known = results.get(identity);
      if (known) return known;

      // Cùng id bài trong cùng nhóm là chính bài đó (trang chi tiết có thể đọc tác giả/nhóm
      // khác bảng tin nên identity lệch): không bao giờ tự coi là bản trùng của chính mình.
      const isSamePost = (entry) =>
        Boolean(post.postId) && entry.postId === post.postId && entry.groupKey === post.groupKey;
      const original = originals.find(
        (entry) => !isSamePost(entry) && isDuplicateOf(entry, post, fingerprint, options)
      );

      if (original) {
        const isNewer = Boolean(options.isNewerThan && options.isNewerThan(original.identity, post));
        if (!isNewer) {
          const result = { status: 'duplicate', identity, original: summarize(original) };
          results = new Map(results).set(identity, result);
          return result;
        }

        // Bài này mới hơn bản đang giữ: nó thành bản hiện, bản cũ bị hạ thành bản trùng.
        const entry = newEntryFor(post, fingerprint, identity);
        originals = originals.map((existing) => (existing === original ? entry : existing));
        const demoted = { status: 'duplicate', identity: original.identity, original: summarize(entry) };
        results = new Map(results)
          .set(original.identity, demoted)
          .set(identity, { status: 'new', identity, original: null });
        return {
          status: 'new',
          identity,
          original: null,
          supersedes: summarize(original),
        };
      }

      originals = [...originals, newEntryFor(post, fingerprint, identity)];
      const result = { status: 'new', identity, original: null };
      results = new Map(results).set(identity, result);
      return result;
    }

    function snapshot(rawOptions) {
      const { ttlMs, maxEntries } = { ...PERSIST_DEFAULTS, ...rawOptions };
      const cutoff = now() - ttlMs;
      return originals
        .filter((entry) => entry.seenAt >= cutoff)
        .slice(-maxEntries)
        .map(serializeEntry);
    }

    function restore(saved, rawOptions) {
      if (!Array.isArray(saved)) return;
      const { ttlMs } = { ...PERSIST_DEFAULTS, ...rawOptions };
      const cutoff = now() - ttlMs;

      const fresh = saved
        .filter(isValidSavedEntry)
        .filter((entry) => entry.seenAt >= cutoff && !results.has(entry.identity))
        .map(deserializeEntry);

      // Bản đã lưu là bản cũ hơn nên xếp trước các bài thấy trong phiên này.
      originals = [...fresh, ...originals];
      const restoredResults = fresh.map((entry) => [
        entry.identity,
        { status: 'new', original: null },
      ]);
      results = new Map([...results, ...restoredResults]);
      restoredCount += fresh.length;
    }

    function stats() {
      let duplicates = 0;
      results.forEach((result) => {
        if (result.status === 'duplicate') duplicates += 1;
      });
      return { scanned: results.size - restoredCount, duplicates };
    }

    function reset() {
      results = new Map();
      originals = [];
      restoredCount = 0;
    }

    return { classify, snapshot, restore, stats, reset };
  }

  // Người đăng trong danh sách "không bao giờ lọc" (so tên không phân biệt hoa thường, dấu).
  function isAllowedAuthor(name, allowlist) {
    const wanted = normalizeText(name);
    if (!wanted) return false;
    return (Array.isArray(allowlist) ? allowlist : []).some((item) => normalizeText(item) === wanted);
  }

  function localDateKey(ms) {
    const date = new Date(ms);
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  // Bộ đếm số bài trùng đã thu gọn trong ngày: sang ngày mới thì đếm lại từ 0.
  function bumpDaily(stored, now, amount) {
    const today = localDateKey(now);
    const base = stored && stored.date === today ? stored.hidden || 0 : 0;
    return { date: today, hidden: base + amount };
  }

  const BLOCKED_LOG_MAX = 200;

  // Thêm một tài khoản vừa chặn vào nhật ký (mới nhất trước, bỏ bản cũ cùng hồ sơ, giữ tối đa 200).
  function appendBlocked(log, entry) {
    const same = (item) => (entry.profileUrl ? item.profileUrl === entry.profileUrl : item.name === entry.name);
    return [entry, ...(Array.isArray(log) ? log : []).filter((item) => !same(item))].slice(0, BLOCKED_LOG_MAX);
  }

  const api = {
    isAllowedAuthor,
    bumpDaily,
    appendBlocked,
    DEFAULT_OPTIONS,
    PERSIST_DEFAULTS,
    normalizeText,
    buildFingerprint,
    similarity,
    createRegistry,
    isCommentLabel,
    toProfileUrl,
    waitFor,
    realisticClick,
    matchesName,
    CONFIRM_BUTTON_PATTERN,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DedupCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
