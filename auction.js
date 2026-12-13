(function () {
  'use strict';

  if (globalThis.__groupPostDedupAuctionLoaded) return;
  globalThis.__groupPostDedupAuctionLoaded = true;

  const { isCommentLabel, realisticClick, waitFor, toProfileUrl } = globalThis.DedupCore;
  const {
    isAuctionPost,
    parseLotBid,
    lotsFromBids,
    mergeLots,
    isBuyoutComment,
    parseDeadline,
    parseAuctionPost,
    textKey,
    bodyKey,
    tidyPostText,
    mergeSkipped,
    pickPostImage,
    pickPostImages,
    parseMoreImages,
    mergeImages,
    parsePostTime,
    pickGroupName,
    pickBidder,
    readSettings,
    dedupeRecords,
    missingInfo,
    unreadComments,
  } = globalThis.AuctionCore;

  const { DEFAULT_GROUPS } = globalThis.AuctionCore;
  const GROUPS_KEY = 'auctionGroups';
  const STORAGE_KEY = 'auctions';
  const ARTICLE_SELECTOR = '[role="article"]';
  const MESSAGE_SELECTORS = [
    '[data-ad-rendering-role="story_message"]',
    '[data-ad-comet-preview="message"]',
    '[data-ad-preview="message"]',
  ].join(',');
  const POST_ID_PATTERNS = [
    /\/groups\/[^/]+\/(?:posts|permalink)\/(\d+|pfbid\w+)/,
    /\/permalink\/(\d+)/,
  ];
  // Album ảnh của bài trong nhóm: set=gm.<id bài> hoặc set=pcb.<id bài>.
  const PHOTO_SET_PATTERN = /^(?:gm|pcb)\.(\d+)/;
  const FEED_SELECTOR = '[role="feed"]';
  const MAIN_SELECTOR = '[role="main"]';
  const GROUP_PATH = /^\/groups\/([^/?#]+)/;
  const SEE_MORE_PATTERN = /^(xem thêm|see more)$/i;
  // "Xem thêm bình luận", "Xem 5 phản hồi", "View more comments", "View 3 replies"...
  const MORE_COMMENTS_PATTERN =
    /^(xem (thêm|tất cả|\d+)\s*(bình luận|phản hồi)|xem (thêm )?\d+ (bình luận|phản hồi)|view (more|all|\d+|previous)\s*(more |previous )?(comments|replies)|\d+ (phản hồi|replies))/i;

  const SCAN_DEBOUNCE_MS = 400;
  const PERSIST_DEBOUNCE_MS = 1000;
  const MORE_COMMENTS_INTERVAL_MS = 1500;
  const MAX_MORE_COMMENTS_CLICKS = 40;
  const AUTO_SCROLL_INTERVAL_MS = 2000;
  const AUTO_SCROLL_MAX_STEPS = 60;
  const AUTO_SCROLL_MAX_IDLE_STEPS = 10;
  const RECORD_TEXT_LIMIT = 1500;
  const KEEP_AFTER_DEADLINE_MS = 7 * 24 * 60 * 60 * 1000;
  const KEEP_UNDATED_MS = 4 * 24 * 60 * 60 * 1000;
  // Quét tự động (auction-sweep.js mở tab này và gửi từng bước).
  const SWEEP_PAGE_WAIT_MS = 60000;
  // Trang ẩn danh không hiện bài thì sẽ đọc lại bằng tài khoản: không chờ lâu.
  const ANONYMOUS_PAGE_WAIT_MS = 15000;
  const SWEEP_SCROLL_STEPS = 300;
  const SWEEP_MAX_COMMENT_CLICKS = 80;
  const SWEEP_SETTLE_MS = 1500;
  const WARNING_CHECK_MS = 2000;
  const WARNING_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="alert"]';
  // Chờ theo trang khi đọc một bài: các mức tối đa là khoảng chờ cố định trước đây; trang đứng yên đủ
  // "quiet" (và đã có thứ cần chờ) thì đi tiếp sớm.
  const SWEEP_IDLE_MAX_MS = 4500;
  const QUIET_MS = 500;
  const SORTED_QUIET_MS = 800;
  const IDLE_QUIET_MS = 2000;
  const LOADING_SELECTOR = '[role="progressbar"], [aria-busy="true"], [data-visualcompletion="loading-state"]';
  const MENU_WAIT_MS = 2000;
  const SORT_BUTTON_PATTERN = /^(phù hợp nhất|most relevant|mới nhất|newest)$/i;
  const ALL_COMMENTS_PATTERN = /^(tất cả bình luận|all comments)/i;
  const FEED_SORT_BUTTON_PATTERN = /^(phù hợp nhất|most relevant|hoạt động (gần|mới) đây|recent activity)$/i;
  const NEW_POSTS_PATTERN = /^(bài viết mới|new posts)/i;
  const MAX_EXPAND_ATTEMPTS = 3;
  const DIAGNOSE_MAX_POSTS = 15;
  const DIAGNOSE_PREVIEW = 60;
  const SETTINGS_KEYS = ['auctionMaxAgeDays', 'auctionSkipLocked', 'auctionMaxPosts'];
  const DAY_MS = 24 * 60 * 60 * 1000;
  // Nhãn thời gian nằm ở đầu bài: chỉ thử vài link đầu tiên.
  const MAX_TIME_LINKS = 12;
  // Bảng tin xếp theo bài mới: gặp chừng này bài quá số ngày thì thôi cuộn (chừa bài ghim).
  const OLD_POSTS_TO_STOP = 5;
  // Quét nhóm tìm bài mới: gặp chừng này bài đã có trong danh sách liên tiếp là đã tới phần
  // đã quét lần trước (bài cũ đã được cập nhật qua link riêng).
  const KNOWN_POSTS_TO_STOP = 5;
  // Facebook thường không cho đọc ngày đăng: gặp chừng này bài đấu giá đã kết thúc quá 1 ngày
  // là đã cuộn qua hết các phiên đang diễn ra.
  const ENDED_POSTS_TO_STOP = 8;
  const ENDED_STOP_MS = DAY_MS;
  // Mẫu nội dung của bài chưa đọc được hết thông tin (xem ở trang danh sách, gửi để sửa bộ đọc).
  const SAMPLES_KEY = 'auctionSamples';
  const FINISHED_KEY = 'auctionFinished';
  // Bài bị bỏ qua trong lúc quét, để đối chiếu xem có sót bài đấu giá không.
  const SKIPPED_KEY = 'auctionSkipped';
  const MAX_SKIPPED = 300;
  // Bài bán giá cố định thấy khi quét (auction-sale.js); trang "Kèo giá hời" đọc từ đây.
  const SALES_KEY = 'saleListings';
  const SKIPPED_PREVIEW = 300;
  const MAX_SAMPLES = 50;
  const SAMPLE_TEXT_LIMIT = 3000;
  // Bước tìm link cho bài chưa có id: trang tìm kiếm trong nhóm chỉ cần cuộn vài lần.
  const SEARCH_SCROLL_STEPS = 3;
  const UNAVAILABLE_PATTERN =
    /(nội dung này hiện không hiển thị|nội dung này không khả dụng|bài viết này không còn|this content isn'?t available|content not found|this post is no longer available)/i;
  const LOCKED_NOTICE_PATTERN =
    /(đã tắt tính năng bình luận|tính năng bình luận đã bị tắt|đã tắt bình luận|đã khóa bình luận|đã khoá bình luận|turned off commenting|commenting (has been|is) turned off|comments (have been|are) turned off)/i;
  const LIKE_BUTTON_PATTERN = /^(thích|gỡ thích|like|remove like)$/i;
  const COMMENT_BUTTON_PATTERN = /^(bình luận|viết bình luận|comment|leave a comment)$/i;

  let trackedGroups = DEFAULT_GROUPS;
  const pending = new Map();
  const skipped = new Map();
  const recorded = new Set();
  const pendingSales = new Map();
  const seenThisPage = new Set();
  // key -> chữ ký lần ghi gần nhất, để không ghi lại khi bài không đổi.
  const lastQueued = new Map();
  const expandAttempts = new WeakMap();
  let missingLinkCount = 0;
  let settings = readSettings({});
  const oldPosts = new WeakSet();
  let oldPostCount = 0;
  const endedPosts = new WeakSet();
  let endedPostCount = 0;
  // Bước quét nhóm: id các bài đã có trong danh sách (bỏ qua, chỉ tìm bài mới).
  let sweepKnownIds = null;
  let knownRun = 0;
  const nudged = new WeakSet();
  let scanTimer = null;
  let persistTimer = null;
  let moreCommentsTimer = null;
  let moreCommentsClicks = 0;
  let lastPath = '';
  let autoScrollTimer = null;
  let panel = null;
  let autoScrollDone = null;
  let sweeping = false;
  // Cửa sổ không đăng nhập (app desktop): không ghi gì cho tới khi chắc là đã đọc đủ (auction-anon.js).
  const isAnonymousPage = Boolean(globalThis.AuctionAnonymousPage);
  let isReadAccepted = !isAnonymousPage;
  // Lý do bước quét hiện tại dừng (gửi kèm khi báo xong để background ghi nhật ký).
  let sweepReason = '';
  let finishedKeys = new Set();
  // Bài đang được lượt quét mở riêng qua link: phải đọc lại dù đã xong (lấy giá chốt, tải lại một bài).
  let sweepPostId = '';

  function isComment(article) {
    return isCommentLabel(article.getAttribute('aria-label'));
  }

  function parseUrl(href) {
    try {
      return new URL(href, location.origin);
    } catch (_error) {
      return null;
    }
  }

  // Nhóm đang mở nếu nằm trong danh sách theo dõi. Nhóm có tên riêng (URL không phải id)
  // vẫn nhận ra được khi trang có link tới id của nhóm.
  function currentGroup() {
    const match = location.pathname.match(GROUP_PATH);
    if (!match) return '';
    const key = decodeURIComponent(match[1]);
    if (trackedGroups.includes(key)) return key;
    return trackedGroups.find((id) => document.querySelector(`a[href*="/groups/${id}/"]`)) || '';
  }

  function postIdFromUrl(url) {
    if (!url) return '';
    const fromQuery = url.searchParams.get('story_fbid') || url.searchParams.get('multi_permalinks');
    if (fromQuery) return fromQuery.split(',')[0];
    const photoSet = (url.searchParams.get('set') || '').match(PHOTO_SET_PATTERN);
    if (photoSet) return photoSet[1];
    for (const pattern of POST_ID_PATTERNS) {
      const match = url.pathname.match(pattern);
      if (match) return match[1];
    }
    return '';
  }

  function isPermalinkPage() {
    return Boolean(postIdFromUrl(new URL(location.href)));
  }

  // Node thuộc về bài (không nằm trong comment nào của bài). Bài có thể là role="article"
  // hoặc một khối con của role="feed" không có role="article".
  function belongsTo(node, post) {
    if (!post.contains(node)) return false;
    let article = node.closest(ARTICLE_SELECTOR);
    while (article && article !== post && post.contains(article)) {
      if (isComment(article)) return false;
      article = article.parentElement && article.parentElement.closest(ARTICLE_SELECTOR);
    }
    return true;
  }

  function postText(post) {
    const messages = [...post.querySelectorAll(MESSAGE_SELECTORS)]
      .filter((node) => belongsTo(node, post))
      // Các khối nội dung có thể lồng nhau: chỉ đọc khối ngoài cùng, không thì bài bị lặp đôi.
      .filter((node, _index, all) => !all.some((other) => other !== node && other.contains(node)))
      .map((node) => node.innerText.trim())
      .filter(Boolean);
    if (messages.length > 0) return tidyPostText(messages.join('\n'));

    let longest = '';
    post.querySelectorAll('div[dir="auto"]').forEach((node) => {
      if (!belongsTo(node, post)) return;
      const text = node.innerText || '';
      if (text.length > longest.length) longest = text;
    });
    return tidyPostText(longest);
  }

  function imageCandidates(post) {
    return [...post.querySelectorAll('img')]
      .filter((node) => belongsTo(node, post))
      .map((node) => ({ src: node.currentSrc || node.src, width: node.clientWidth, height: node.clientHeight }));
  }

  // Số ảnh Facebook giấu sau ô "+N" ở cuối lưới ảnh của bài.
  function moreImageCount(post) {
    const labels = [...post.querySelectorAll('a[href*="photo"] span, a[href*="photo"] div')]
      .filter((node) => node.childElementCount === 0 && belongsTo(node, post));
    return Math.max(0, ...labels.map((node) => parseMoreImages(node.textContent)));
  }

  function authorName(post) {
    const link = [...post.querySelectorAll('h2 a, h3 a, h4 a, strong a')].find(
      (node) => belongsTo(node, post) && node.textContent.trim()
    );
    return link ? link.textContent.trim() : '';
  }

  // Tên nhóm: ưu tiên h1 có link tới chính nhóm này, rồi h1 trong vùng chính, rồi mọi h1 (bỏ các tiêu đề chung
  // như "Trang chủ" mà Facebook luôn có sẵn). Trang một bài thì không đoán theo tiêu đề tab, tránh lấy nhầm nội dung bài.
  function groupName() {
    const group = currentGroup().replace(/"/g, '');
    const main = document.querySelector('[role="main"]');
    const headings = [...(main ? main.querySelectorAll('h1') : []), ...document.querySelectorAll('h1')];
    const linked = group ? headings.filter((heading) => heading.querySelector(`a[href*="/groups/${group}"]`)) : [];
    return pickGroupName({
      headings: [...linked, ...headings].map((heading) => heading.textContent),
      title: isPermalinkPage() ? '' : document.title,
    });
  }

  // Link thời gian của bài thường là "#" cho tới khi rê chuột vào; giả lập rê chuột để
  // Facebook điền link thật (lần quét sau sẽ đọc được id bài).
  function nudgeTimestampLinks(post) {
    post.querySelectorAll('a[href="#"], a:not([href])').forEach((link) => {
      if (nudged.has(link) || !belongsTo(link, post)) return;
      nudged.add(link);
      ['mouseover', 'mouseenter', 'focusin'].forEach((type) =>
        link.dispatchEvent(new MouseEvent(type, { bubbles: type !== 'mouseenter' }))
      );
    });
  }

  // Bài chính của trang bài viết lấy id từ URL: trong bài có thể có link tới bài khác.
  function postIdOf(post, isMainPost) {
    const fromPage = isMainPost ? postIdFromUrl(new URL(location.href)) : '';
    if (fromPage) return fromPage;
    for (const link of post.querySelectorAll('a[href]')) {
      if (!belongsTo(link, post)) continue;
      const id = postIdFromUrl(parseUrl(link.getAttribute('href')));
      if (id) return id;
    }
    return isMainPost ? postIdFromUrl(new URL(location.href)) : '';
  }

  function seeMoreButtons(post) {
    return [...post.querySelectorAll('[role="button"]')].filter(
      (button) => SEE_MORE_PATTERN.test(button.innerText.trim()) && belongsTo(button, post)
    );
  }

  // Bấm "Xem thêm" của chính bài (ở bất kỳ đâu trong bài) để đọc được hạn kết thúc nằm ở
  // cuối bài. Nút còn đó ở lần quét sau nghĩa là Facebook chưa nhận cú bấm: thử lại vài lần.
  function expandPost(post) {
    seeMoreButtons(post).forEach((button) => {
      const tries = expandAttempts.get(button) || 0;
      if (tries >= MAX_EXPAND_ATTEMPTS) return;
      expandAttempts.set(button, tries + 1);
      realisticClick(button);
    });
  }

  function commentText(comment) {
    return [...comment.querySelectorAll('div[dir="auto"]')]
      .filter((node) => node.closest(ARTICLE_SELECTOR) === comment)
      .map((node) => node.innerText.trim())
      .filter(Boolean)
      .join(' ');
  }

  function isTopLevelPost(article) {
    if (isComment(article)) return false;
    const parent = article.parentElement && article.parentElement.closest(ARTICLE_SELECTOR);
    return !parent;
  }

  // Hộp thoại bài viết (mở bài từ bảng tin). Khung chat Messenger cũng là role="dialog" nhưng
  // không có khối nội dung bài.
  function postDialog() {
    return [...document.querySelectorAll('[role="dialog"]')].find((dialog) => dialog.querySelector(MESSAGE_SELECTORS)) || null;
  }

  // Vùng có bài và bình luận: hộp thoại bài viết và nội dung chính của trang, không gồm
  // khung chat, thanh bên hay thông báo.
  function contentRoots() {
    const roots = [postDialog(), document.querySelector(MAIN_SELECTOR)].filter(Boolean);
    return roots.length > 0 ? roots : [document.body];
  }

  function inContent(node, roots) {
    return roots.some((root) => root.contains(node));
  }

  // Bài là role="article" ngoài cùng; ở bảng tin nhóm mới, khối con của role="feed" không
  // có role="article" thì chính khối đó là bài.
  function postRoots() {
    const roots = contentRoots();
    const articles = [...document.querySelectorAll(ARTICLE_SELECTOR)].filter(
      (article) => inContent(article, roots) && isTopLevelPost(article)
    );
    const units = [...document.querySelectorAll(`${FEED_SELECTOR} > *`)].filter(
      (unit) =>
        inContent(unit, roots) &&
        !unit.closest(ARTICLE_SELECTOR) &&
        !articles.some((article) => unit.contains(article)) &&
        unit.textContent.trim()
    );
    return [...articles, ...units];
  }

  function hasOwnMessage(node) {
    return [...node.querySelectorAll(MESSAGE_SELECTORS)].some((message) => belongsTo(message, node));
  }

  function linksToPost(post, postId) {
    return [...post.querySelectorAll('a[href]')].some(
      (link) => belongsTo(link, post) && postIdFromUrl(parseUrl(link.getAttribute('href'))) === postId
    );
  }

  /**
   * Các bài trên trang và bài chính (trang bài viết / hộp thoại bài viết). Facebook có thể chèn
   * khối khác lên trước bài chính (comment không có nhãn, bài khác của nhóm) nên không lấy khối
   * đầu tiên: ưu tiên bài có nội dung bài và link tới đúng id trên URL; bài chính không nằm
   * trong role="article" nào thì lấy cả vùng bài viết (comment vẫn bị loại khi đọc nội dung).
   * picked: cách chọn bài chính, ghi vào mẫu nội dung để chẩn đoán.
   */
  function pageModel() {
    const posts = postRoots();
    if (!isPermalinkPage()) return { posts, mainPost: null, picked: '' };
    const id = postIdFromUrl(new URL(location.href));
    const withMessage = posts.filter(hasOwnMessage);
    const byId = (list) => list.find((post) => linksToPost(post, id));
    const pick = (mainPost, picked) => ({ posts, mainPost, picked });
    if (byId(withMessage)) return pick(byId(withMessage), 'message+id');
    if (withMessage.length === 1) return pick(withMessage[0], 'message');
    const scope = postDialog() || document.querySelector(MAIN_SELECTOR);
    if (scope && withMessage.length === 0 && hasOwnMessage(scope)) {
      return { posts: [...posts, scope], mainPost: scope, picked: 'scope' };
    }
    if (byId(posts)) return pick(byId(posts), 'id');
    if (withMessage.length > 0) return pick(withMessage[0], 'first-message');
    return pick(posts[0] || null, 'first');
  }

  // Comment nằm trong bài (bảng tin) hoặc đứng ngang hàng với bài (hộp thoại/trang bài viết).
  function ownerOf(comment, posts, mainPost) {
    const container = posts.find((post) => post.contains(comment));
    if (container) return container;
    const dialog = comment.closest('[role="dialog"]');
    if (dialog) return posts.find((post) => dialog.contains(post)) || null;
    return mainPost;
  }

  function collectComments(posts, mainPost) {
    const byPost = new Map(posts.map((post) => [post, []]));
    const roots = contentRoots();
    document.querySelectorAll(ARTICLE_SELECTOR).forEach((article) => {
      if (!isComment(article) || !inContent(article, roots)) return;
      const owner = ownerOf(article, posts, mainPost);
      if (owner && byPost.has(owner)) byPost.get(owner).push(article);
    });
    return byPost;
  }

  function labelsOf(link) {
    const labels = [link.getAttribute('aria-label'), link.innerText];
    (link.getAttribute('aria-labelledby') || '').split(/\s+/).forEach((id) => {
      const node = id && document.getElementById(id);
      if (node) labels.push(node.textContent);
    });
    return labels.filter(Boolean);
  }

  // Lúc đăng bài, đọc từ nhãn thời gian ("3 giờ", "Hôm qua lúc 10:20"...). null nếu không đọc được.
  function postTime(post) {
    const utime = post.querySelector('[data-utime]');
    if (utime && belongsTo(utime, post)) return Number(utime.getAttribute('data-utime')) * 1000;
    const links = [...post.querySelectorAll('a')].filter((link) => belongsTo(link, post)).slice(0, MAX_TIME_LINKS);
    for (const link of links) {
      for (const label of labelsOf(link)) {
        const time = parsePostTime(label);
        if (time) return time;
      }
    }
    return null;
  }

  function buttonLabel(node) {
    return (node.getAttribute('aria-label') || node.innerText || '').trim();
  }

  // Bài khoá bình luận: có dòng thông báo của Facebook, hoặc có nút Thích mà không có nút
  // Bình luận. null khi chưa biết (thanh nút chưa hiện).
  function commentsLocked(post, isMainPost) {
    const scopeText = isMainPost ? sweepScope().innerText : post.innerText;
    if (LOCKED_NOTICE_PATTERN.test(scopeText || '')) return true;
    // Người chưa đăng nhập không phải lúc nào cũng thấy nút Bình luận: thiếu nút không có nghĩa là bị khoá.
    if (isAnonymousPage) return null;
    const labels = [...post.querySelectorAll('[role="button"]')]
      .filter((button) => belongsTo(button, post))
      .map(buttonLabel);
    if (!labels.some((label) => LIKE_BUTTON_PATTERN.test(label))) return null;
    return !labels.some((label) => COMMENT_BUTTON_PATTERN.test(label));
  }

  // Người trả giá cao nhất đọc được trong các bình luận: chủ bình luận có số tiền lớn nhất (cùng mức thì người
  // đầu tiên). Bài nhiều suất thì không xác định một người cho cả bài.
  function highestBidder(comments) {
    let best = null;
    comments.forEach((comment) => {
      const bid = parseLotBid(commentText(comment));
      if (!bid || bid.lot || (best && bid.amount <= best.amount)) return;
      const link = [...comment.querySelectorAll('a[href]')].find((anchor) => anchor.textContent.trim());
      const profileUrl = link ? toProfileUrl(link.getAttribute('href'), location.href) : '';
      if (profileUrl) best = { name: link.textContent.trim(), profileUrl, amount: bid.amount };
    });
    return best;
  }

  function isAuctionText(text) {
    return Boolean(text) && (isAuctionPost(text) || Boolean(parseDeadline(text)));
  }

  function searchUrl(group, text) {
    const query = text.split('\n')[0].trim().slice(0, 60);
    return `https://www.facebook.com/groups/${group}/search/?q=${encodeURIComponent(query)}`;
  }

  // Bài chưa lấy được id vẫn được ghi (khoá tạm theo đầu bài, link tìm kiếm trong nhóm);
  // khi đọc được id thì bản tạm được thay bằng bản có link thật.
  function queueRecord(group, postId, post, comments, { postedAt, locked }) {
    const text = postText(post);
    if (!isAuctionText(text)) return false;

    // Còn nút "Xem thêm" nghĩa là chỉ mới đọc được phần đầu bài.
    const truncated = seeMoreButtons(post).length > 0;
    const commentTexts = comments.map(commentText);
    // Bài nhiều món: comment ghi suất ("S1 20") được tính riêng cho từng suất.
    const lotBids = commentTexts.map(parseLotBid).filter(Boolean);
    const bids = lotBids.map((bid) => bid.amount);
    const lots = lotsFromBids(lotBids);
    const boughtOut = commentTexts.some(isBuyoutComment);
    // Khoá tạm kèm vân tay cả bài để hai bài mở đầu giống nhau không đè nhau; bản bị cắt chỉ có phần đầu.
    const headKey = `${group}:t${textKey(text)}`;
    const tempKey = truncated ? headKey : `${headKey}-${bodyKey(text)}`;
    const key = postId ? `${group}:${postId}` : tempKey;
    // Bài đã xong (auction-sweep.js ghi nhớ): không đọc lại, kể cả khi đã bị xoá khỏi danh sách, trừ khi
    // lượt quét đang mở đúng bài này.
    if (finishedKeys.has(key) && (!postId || postId !== sweepPostId)) return true;
    // Đã có id, hoặc đã đọc đủ bài: bỏ bản tạm cũ của chính bài này.
    [headKey, tempKey].filter((stale) => stale !== key && (postId || !truncated)).forEach((stale) => {
      seenThisPage.delete(stale);
      pending.delete(stale);
    });
    if (settings.skipLockedComments && locked) seenThisPage.delete(key);
    else seenThisPage.add(key);
    // Ảnh tải chậm: khi ảnh vừa hiện ra thì bài phải được ghi lại dù không có gì khác đổi.
    const candidates = imageCandidates(post);
    const imageUrl = pickPostImage(candidates);
    const images = { imageUrls: pickPostImages(candidates), moreImageCount: moreImageCount(post) };
    const signature = `${images.imageUrls.length}+${images.moreImageCount}|${text.length}|${bids.length}|${Math.max(0, ...bids)}|${Boolean(postedAt)}|${locked}|${boughtOut}|${truncated}|${JSON.stringify(lots)}`;
    if (lastQueued.get(key) === signature) return true;
    lastQueued.set(key, signature);

    const previous = pending.get(key) || {};
    const isLongest = text.length >= (previous.text || '').length;
    pending.set(key, {
      key,
      groupKey: group,
      groupName: groupName() || previous.groupName || '',
      postId,
      textKey: textKey(text),
      url: postId ? `https://www.facebook.com/groups/${group}/posts/${postId}/` : searchUrl(group, text),
      authorName: authorName(post) || previous.authorName || '',
      imageUrl: imageUrl || previous.imageUrl || '',
      ...mergeImages(previous, images),
      text: isLongest ? text : previous.text,
      truncated: isLongest ? truncated : Boolean(previous.truncated),
      highestBid: Math.max(previous.highestBid || 0, ...bids, 0) || null,
      highestBidder: pickBidder(previous.highestBidder, highestBidder(comments)),
      bidCount: Math.max(previous.bidCount || 0, bids.length),
      postedAt: postedAt || previous.postedAt || null,
      boughtOut: boughtOut || Boolean(previous.boughtOut),
      lots: mergeLots(previous.lots, lots),
      commentsLocked: locked === null ? (previous.commentsLocked ?? null) : locked,
    });
    schedulePersist();
    return true;
  }

  // Bản đọc mới có đủ bằng bản đã lưu? Bản lưu cũ có thể dài hơn chỉ vì bị lặp đôi hoặc dính nút "Ẩn bớt".
  function isAtLeastAsFull(text, old) {
    if (!old || text.length >= (old.textLength || 0)) return true;
    const stored = String(old.text || '');
    const tidied = tidyPostText(stored);
    if (tidied !== stored) return text.length >= tidied.length;
    return Boolean(old.bodyKey) && [bodyKey(text), bodyKey(`${text}\n${text}`)].includes(old.bodyKey);
  }

  function mergeRecord(old, next, now) {
    const firstSeenAt = (old && old.firstSeenAt) || now;
    const merged = {
      ...old,
      key: next.key,
      groupKey: next.groupKey,
      groupName: next.groupName || (old && old.groupName) || '',
      postId: next.postId,
      url: next.url,
      textKey: next.textKey || (old && old.textKey) || '',
      authorName: next.authorName || (old && old.authorName) || '',
      // Link ảnh của Facebook hết hạn sau một thời gian: lấy bản mới nhất mỗi lần quét thấy ảnh.
      imageUrl: next.imageUrl || (old && old.imageUrl) || '',
      ...mergeImages(old, next),
      firstSeenAt,
      updatedAt: now,
      highestBid: Math.max((old && old.highestBid) || 0, next.highestBid || 0) || null,
      highestBidder: pickBidder(old && old.highestBidder, next.highestBidder),
      bidCount: Math.max((old && old.bidCount) || 0, next.bidCount || 0),
      deepScannedAt: next.deep ? now : (old && old.deepScannedAt) || null,
      postedAt: next.postedAt || (old && old.postedAt) || null,
      commentsLocked: next.commentsLocked ?? (old && old.commentsLocked) ?? null,
      // Đã thấy "đứt" một lần là đã bán, không quay lại.
      boughtOut: Boolean(next.boughtOut || (old && old.boughtOut)),
      lots: mergeLots(old && old.lots, next.lots),
    };
    // Bản bị cắt "Xem thêm" ngắn hơn: chỉ cập nhật khi đọc được nội dung dài bằng/hơn trước.
    if (isAtLeastAsFull(next.text, old)) {
      const parsed = parseAuctionPost(next.text, firstSeenAt);
      Object.assign(merged, {
        title: parsed.title,
        // Phần đầu bị cắt thường chỉ là nội quy: để trống tên món thay vì ghi sai.
        product: next.truncated ? null : parsed.product,
        // Tình trạng hàng đọc được từ phần đầu vẫn đáng tin dù bài bị cắt.
        condition: parsed.condition,
        truncated: Boolean(next.truncated),
        // Giữ nội dung bài để đọc lại (tên sản phẩm, ...) khi bộ đọc được cập nhật.
        text: next.text.slice(0, RECORD_TEXT_LIMIT),
        textLength: next.text.length,
        bodyKey: bodyKey(next.text),
        deadlineAt: parsed.deadline ? parsed.deadline.at : null,
        deadlineRaw: parsed.deadline ? parsed.deadline.raw : '',
        deadlineApproximate: parsed.deadline ? parsed.deadline.approximate : false,
        startPrice: parsed.startPrice,
        currentPrice: parsed.currentPrice,
        buyNowPrice: parsed.buyNowPrice,
        stepPrice: parsed.stepPrice,
      });
      if (parsed.soldOut) merged.boughtOut = true;
      // Tên món của từng suất lấy từ nội dung bài.
      const titles = Object.fromEntries(Object.entries(parsed.lots).map(([lot, title]) => [lot, { title }]));
      merged.lots = mergeLots(merged.lots, titles);
    }
    return merged;
  }

  function isWorthKeeping(record, now) {
    if (record.deadlineAt) return record.deadlineAt >= now - KEEP_AFTER_DEADLINE_MS;
    return record.updatedAt >= now - KEEP_UNDATED_MS;
  }

  function prune(records, now) {
    const kept = Object.values(records)
      .filter((record) => isWorthKeeping(record, now))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, settings.maxPosts);
    return Object.fromEntries(kept.map((record) => [record.key, record]));
  }

  const skippedKey = (group, id, text) => `${group}:${id || `t${textKey(text)}`}`;

  function noteSkipped(group, postId, post, reason) {
    const text = postText(post);
    if (!text && !postId) return;
    const key = skippedKey(group, postId, text);
    skipped.set(key, { key, groupKey: group, postId, reason, preview: text.slice(0, SKIPPED_PREVIEW), seenAt: Date.now() });
    schedulePersist();
  }

  // Bài đã được nhận (kể cả sau khi mở "Xem thêm") thì không còn tính là bị bỏ qua.
  function noteRecorded(group, postId, post) {
    const text = postText(post);
    [skippedKey(group, postId, text), skippedKey(group, '', text)].forEach((key) => {
      skipped.delete(key);
      recorded.add(key);
    });
  }

  // Trả về true khi bài là bài bán có giá và đã được ghi.
  function queueSale(group, postId, post, postedAt) {
    const sale = globalThis.AuctionSale;
    const text = postText(post);
    if (!sale || !sale.isSalePost(text)) return false;
    const listing = sale.buildListing(
      {
        group,
        groupName: groupName(),
        postId,
        url: postId ? '' : searchUrl(group, text),
        text,
        authorName: authorName(post),
        imageUrls: pickPostImages(imageCandidates(post)),
        postedAt,
      },
      Date.now()
    );
    pendingSales.set(listing.key, listing);
    schedulePersist();
    return true;
  }

  function persistSales(onDone) {
    if (pendingSales.size === 0) return onDone();
    const batch = [...pendingSales.values()];
    pendingSales.clear();
    chrome.storage.local.get(SALES_KEY, (stored) => {
      if (chrome.runtime.lastError) return onDone();
      const merged = globalThis.AuctionSale.mergeListings(stored[SALES_KEY] || {}, batch, Date.now(), settings.maxPosts);
      chrome.storage.local.set({ [SALES_KEY]: merged }, () => {
        void chrome.runtime.lastError;
        onDone();
      });
    });
  }

  function persistSkipped(onDone) {
    if (skipped.size === 0 && recorded.size === 0) return onDone();
    const entries = [...skipped.values()];
    const recordedKeys = [...recorded];
    skipped.clear();
    recorded.clear();
    chrome.storage.local.get(SKIPPED_KEY, (stored) => {
      if (chrome.runtime.lastError) return onDone();
      const merged = mergeSkipped(stored[SKIPPED_KEY] || {}, entries, recordedKeys, MAX_SKIPPED);
      chrome.storage.local.set({ [SKIPPED_KEY]: merged }, () => {
        void chrome.runtime.lastError;
        onDone();
      });
    });
  }

  // Đọc - gộp - ghi để không đè dữ liệu của tab Facebook khác đang quét nhóm còn lại.
  function persistNow(onDone = () => {}) {
    if (persistTimer !== null) clearTimeout(persistTimer);
    persistTimer = null;
    if (!isReadAccepted) return onDone();
    persistSkipped(() => persistSales(() => persistRecords(onDone)));
  }

  function persistRecords(onDone) {
    if (pending.size === 0) return onDone();
    const batch = [...pending.values()];
    pending.clear();
    chrome.storage.local.get(STORAGE_KEY, (stored) => {
      if (chrome.runtime.lastError) return onDone();
      const now = Date.now();
      const records = { ...(stored[STORAGE_KEY] || {}) };
      batch.forEach((next) => {
        records[next.key] = mergeRecord(records[next.key], next, now);
      });
      // Bản tạm (chưa có id) hay bản pfbid của cùng bài được gộp vào bản có id số.
      chrome.storage.local.set({ [STORAGE_KEY]: prune(dedupeRecords(records), now) }, () => {
        void chrome.runtime.lastError;
        onDone();
      });
    });
  }

  function schedulePersist() {
    if (persistTimer !== null) return;
    persistTimer = setTimeout(() => persistNow(), PERSIST_DEBOUNCE_MS);
  }

  // Trên trang bài viết / hộp thoại bài viết: mở dần các bình luận bị ẩn để thấy hết giá.
  function loadMoreComments() {
    moreCommentsTimer = null;
    if (sweeping || !currentGroup() || moreCommentsClicks >= MAX_MORE_COMMENTS_CLICKS) return;
    const scope = postDialog() || (isPermalinkPage() ? document.querySelector(MAIN_SELECTOR) || document : null);
    if (!scope) return;
    const button = [...scope.querySelectorAll('[role="button"]')].find((node) =>
      MORE_COMMENTS_PATTERN.test(node.innerText.trim())
    );
    if (!button) return;
    moreCommentsClicks += 1;
    realisticClick(button);
  }

  function scheduleMoreComments() {
    if (moreCommentsTimer !== null) return;
    moreCommentsTimer = setTimeout(loadMoreComments, MORE_COMMENTS_INTERVAL_MS);
  }

  function scan() {
    scanTimer = null;
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      moreCommentsClicks = 0;
      oldPostCount = 0;
      endedPostCount = 0;
      seenThisPage.clear();
    }

    const group = currentGroup();
    if (!group) {
      stopAutoScroll(`mất nhận diện nhóm (đường dẫn ${location.pathname})`);
      if (panel) panel.node.hidden = true;
      return;
    }

    const { posts, mainPost } = pageModel();
    const comments = collectComments(posts, mainPost);

    missingLinkCount = 0;
    const cutoff = Date.now() - settings.maxAgeDays * DAY_MS;
    let run = 0;
    // Bấm "Xem thêm" / rê chuột làm bài đổi chiều cao: ngoài lúc quét hay mở riêng một bài,
    // làm vậy trên bảng tin sẽ khiến trang nhảy khi người dùng đang lướt.
    const canInteract = sweeping || isPermalinkPage() || Boolean(postDialog());
    posts.forEach((post) => {
      // Bài đăng quá số ngày tối đa: không đọc, chỉ đếm để biết lúc thôi cuộn.
      const postedAt = postTime(post);
      if (postedAt && postedAt < cutoff) {
        if (!oldPosts.has(post)) {
          oldPosts.add(post);
          oldPostCount += 1;
        }
        if (sweeping) noteSkipped(group, postIdOf(post, false), post, 'old');
        return;
      }
      const postId = postIdOf(post, post === mainPost);
      if (sweepKnownIds && postId) {
        if (sweepKnownIds.has(postId)) {
          run += 1;
          return;
        }
        run = 0;
      }
      if (canInteract) {
        expandPost(post);
        if (!postId) nudgeTimestampLinks(post);
      }
      const locked = commentsLocked(post, post === mainPost);
      const queued = queueRecord(group, postId, post, comments.get(post) || [], { postedAt, locked });
      if (sweeping && queued) noteRecorded(group, postId, post);
      if (sweeping && !queued) {
        if (queueSale(group, postId, post, postedAt)) noteRecorded(group, postId, post);
        else noteSkipped(group, postId, post, 'not-auction');
      }
      if (queued && !postId) missingLinkCount += 1;
      if (queued && sweepKnownIds) countEnded(post);
    });
    knownRun = run;

    renderPanel();
    scheduleMoreComments();
  }

  function countEnded(post) {
    if (endedPosts.has(post)) return;
    const deadline = parseDeadline(postText(post));
    if (!deadline || deadline.at >= Date.now() - ENDED_STOP_MS) return;
    endedPosts.add(post);
    endedPostCount += 1;
  }

  function scheduleScan() {
    if (scanTimer !== null) return;
    scanTimer = setTimeout(scan, SCAN_DEBOUNCE_MS);
  }

  function stopAutoScroll(reason = 'dừng cuộn') {
    if (autoScrollTimer === null) return;
    sweepReason = reason;
    clearInterval(autoScrollTimer);
    autoScrollTimer = null;
    renderPanel();
    const done = autoScrollDone;
    autoScrollDone = null;
    if (done) done();
  }

  // Tự cuộn để Facebook tải thêm bài; dừng khi trang không dài thêm nữa hoặc đủ số bước.
  // shouldStop trả về lý do dừng (chuỗi) hoặc chuỗi rỗng nếu cứ cuộn tiếp.
  function startAutoScroll(maxSteps = AUTO_SCROLL_MAX_STEPS, onDone = null, shouldStop = () => '') {
    autoScrollDone = onDone;
    let steps = 0;
    let idle = 0;
    let lastHeight = 0;
    autoScrollTimer = setInterval(() => {
      const height = document.documentElement.scrollHeight;
      idle = height > lastHeight ? 0 : idle + 1;
      lastHeight = height;
      steps += 1;
      if (steps > maxSteps) return stopAutoScroll(`hết ${maxSteps} bước cuộn`);
      if (idle > AUTO_SCROLL_MAX_IDLE_STEPS) return stopAutoScroll('trang không tải thêm bài');
      const reason = shouldStop();
      if (reason) return stopAutoScroll(reason);
      window.scrollBy(0, window.innerHeight * 0.9);
    }, AUTO_SCROLL_INTERVAL_MS);
    renderPanel();
  }

  function buildPanel() {
    const node = document.createElement('div');
    node.className = 'auction-panel';

    const label = document.createElement('span');
    label.className = 'auction-panel__label';

    const scrollButton = document.createElement('button');
    scrollButton.type = 'button';
    scrollButton.className = 'auction-panel__button';
    scrollButton.addEventListener('click', () => {
      if (autoScrollTimer === null) startAutoScroll();
      else stopAutoScroll();
    });

    const listButton = document.createElement('button');
    listButton.type = 'button';
    listButton.className = 'auction-panel__button auction-panel__button--primary';
    listButton.textContent = 'Xem danh sách';
    listButton.addEventListener('click', () => {
      persistNow();
      chrome.runtime.sendMessage({ type: 'openAuctions' });
    });

    node.append(label, scrollButton, listButton);
    document.body.append(node);
    return { node, label, scrollButton };
  }

  // Chỉ ghi khi đổi để không tạo mutation mới (MutationObserver sẽ quét lại liên tục).
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function renderPanel() {
    if (!panel) panel = buildPanel();
    if (panel.node.hidden) panel.node.hidden = false;
    const missing = missingLinkCount ? ` · ${missingLinkCount} chưa có link` : '';
    setText(panel.label, `Đấu giá: ${seenThisPage.size} bài${missing}`);
    setText(panel.scrollButton, autoScrollTimer === null ? 'Tự cuộn' : 'Dừng cuộn');
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function findButton(scope, pattern) {
    return (
      [...scope.querySelectorAll('[role="button"]')].find((node) => pattern.test(node.innerText.trim())) || null
    );
  }

  function sweepScope() {
    return postDialog() || document.querySelector(MAIN_SELECTOR) || document;
  }

  function pageReady() {
    return currentGroup() && postRoots().length > 0;
  }

  const articlesInScope = () => [...sweepScope().querySelectorAll(ARTICLE_SELECTOR)];
  const articleCount = () => sweepScope().querySelectorAll(ARTICLE_SELECTOR).length;

  function settlePage(options) {
    return globalThis.AuctionWait.settle({
      // Chưa có khung chính thì sweepScope là document, textContent của nó là null.
      signature: () => `${articleCount()}:${(sweepScope().textContent || '').length}`,
      isBusy: () => Boolean(sweepScope().querySelector(LOADING_SELECTOR)),
      ...options,
    });
  }

  // Tham số sorting_setting không phải lúc nào cũng có tác dụng: chọn "Bài viết mới" ở nút
  // sắp xếp của bảng tin nhóm (nút nằm ngoài mọi bài, khác nút sắp xếp bình luận).
  async function sortFeedByNewest() {
    const button = [...document.querySelectorAll('[role="button"]')].find(
      (node) => !node.closest(ARTICLE_SELECTOR) && FEED_SORT_BUTTON_PATTERN.test(node.innerText.trim())
    );
    if (!button) return;
    realisticClick(button);
    const item = await waitFor(
      () =>
        [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="radio"]')].find(
          (node) => NEW_POSTS_PATTERN.test(node.innerText.trim())
        ),
      MENU_WAIT_MS
    );
    realisticClick(item || button);
    await delay(SWEEP_SETTLE_MS * 2);
  }

  // "Phù hợp nhất" ẩn bớt bình luận; chuyển sang "Tất cả bình luận" để thấy mọi lượt trả giá.
  // Trả về true khi đã thấy danh sách mới tải về.
  async function showAllComments() {
    const sortButton = findButton(sweepScope(), SORT_BUTTON_PATTERN);
    if (!sortButton) return false;
    realisticClick(sortButton);
    const item = await waitFor(
      () =>
        [...document.querySelectorAll('[role="menuitem"]')].find((node) =>
          ALL_COMMENTS_PATTERN.test(node.innerText.trim())
        ),
      MENU_WAIT_MS
    );
    const before = new Set(articlesInScope());
    realisticClick(item || sortButton);
    // Chưa thấy bình luận nào được dựng lại thì chờ đủ mức tối đa như trước.
    return settlePage({
      maxMs: SWEEP_SETTLE_MS,
      quietMs: SORTED_QUIET_MS,
      isReady: () => articlesInScope().some((article) => !before.has(article)),
    });
  }

  // hasArrived: lần bấm trước đã thấy kết quả về. Chưa thấy (mạng chậm) thì chờ hết mức mới thôi.
  async function expandAllComments(hasArrived) {
    const moreButton = () => findButton(sweepScope(), MORE_COMMENTS_PATTERN);
    let clicks = 0;
    let arrived = hasArrived;
    while (clicks < SWEEP_MAX_COMMENT_CLICKS) {
      const button = moreButton();
      if (button) {
        const before = articleCount();
        realisticClick(button);
        clicks += 1;
        arrived = await settlePage({ maxMs: MORE_COMMENTS_INTERVAL_MS, quietMs: QUIET_MS, isReady: () => articleCount() > before });
      } else {
        // Nút có thể hiện muộn: chờ tới khi trang đứng yên hẳn mới coi là đã mở hết.
        const quietMs = arrived ? IDLE_QUIET_MS : SWEEP_IDLE_MAX_MS;
        await settlePage({ maxMs: SWEEP_IDLE_MAX_MS, quietMs, isDone: () => Boolean(moreButton()) });
        if (!moreButton()) return;
      }
    }
  }

  async function sweepGroup() {
    if (!(await waitFor(pageReady, SWEEP_PAGE_WAIT_MS))) {
      sweepReason = `trang nhóm không có bài sau ${SWEEP_PAGE_WAIT_MS / 1000}s`;
      return;
    }
    await sortFeedByNewest();
    await new Promise((resolve) =>
      startAutoScroll(SWEEP_SCROLL_STEPS, resolve, () => {
        if (oldPostCount >= OLD_POSTS_TO_STOP) return `gặp ${oldPostCount} bài quá ${settings.maxAgeDays} ngày`;
        if (knownRun >= KNOWN_POSTS_TO_STOP) return `gặp ${knownRun} bài đã có liên tiếp`;
        if (endedPostCount >= ENDED_POSTS_TO_STOP) return `gặp ${endedPostCount} bài đã kết thúc quá 1 ngày`;
        return '';
      })
    );
  }

  function isUnavailable() {
    return UNAVAILABLE_PATTERN.test(document.body.innerText || '');
  }

  // Mở bài qua link để lấy trạng thái mới nhất. Trả về true nếu bài đã bị xoá/ẩn.
  async function sweepPost() {
    const waitMs = isAnonymousPage ? ANONYMOUS_PAGE_WAIT_MS : SWEEP_PAGE_WAIT_MS;
    await waitFor(() => pageReady() || isUnavailable(), waitMs);
    if (!pageReady()) {
      const unavailable = isUnavailable();
      sweepReason = unavailable ? 'bài bị xoá hoặc ẩn' : `trang bài không tải được sau ${waitMs / 1000}s`;
      return unavailable;
    }
    // Nút sắp xếp bình luận hiện ra nghĩa là phần bình luận đã dựng xong (bài không có thì chờ đủ như trước).
    await settlePage({
      maxMs: SWEEP_SETTLE_MS,
      quietMs: QUIET_MS,
      isReady: () => Boolean(findButton(sweepScope(), SORT_BUTTON_PATTERN)),
    });
    await expandAllComments(await showAllComments());
    sweepReason = 'đã mở hết bình luận';
    return false;
  }

  // Một bước quét: đọc hết rồi ghi xuống trước khi báo background chuyển trang. Luôn báo
  // xong (kể cả khi lỗi, ví dụ Facebook bắt đăng nhập) để phiên quét không bị treo.
  // Ảnh chụp nội dung bài vừa mở qua link: chỉ giữ khi còn thiếu thông tin hoặc có comment
  // có số mà không đọc được thành giá.
  function captureSample(step) {
    const { posts, mainPost: main, picked } = pageModel();
    if (!main) return null;
    const text = postText(main);
    const commentTexts = (collectComments(posts, main).get(main) || []).map(commentText);
    const parsed = parseAuctionPost(text, Date.now());
    const lotBids = commentTexts.map(parseLotBid).filter(Boolean);
    const summary = {
      postId: String(step.postId || ''),
      deadlineAt: parsed.deadline ? parsed.deadline.at : null,
      startPrice: parsed.startPrice,
      currentPrice: parsed.currentPrice,
      highestBid: Math.max(0, ...lotBids.map((bid) => bid.amount)) || null,
      lots: lotsFromBids(lotBids),
      boughtOut: parsed.soldOut || commentTexts.some(isBuyoutComment),
    };
    return {
      key: step.key,
      url: step.url,
      title: parsed.title,
      capturedAt: Date.now(),
      missing: missingInfo(summary),
      text: text.slice(0, SAMPLE_TEXT_LIMIT),
      commentCount: commentTexts.length,
      unreadComments: unreadComments(commentTexts),
      picked,
      postRoots: posts.length,
    };
  }

  function saveSample(step) {
    const sample = step.key ? captureSample(step) : null;
    if (!sample) return Promise.resolve();
    return new Promise((resolve) => {
      chrome.storage.local.get(SAMPLES_KEY, (stored) => {
        if (chrome.runtime.lastError) return resolve();
        const samples = { ...(stored[SAMPLES_KEY] || {}) };
        if (sample.missing.length > 0 || sample.unreadComments.length > 0) samples[sample.key] = sample;
        else delete samples[sample.key];
        const kept = Object.values(samples)
          .sort((a, b) => b.capturedAt - a.capturedAt)
          .slice(0, MAX_SAMPLES);
        chrome.storage.local.set({ [SAMPLES_KEY]: Object.fromEntries(kept.map((item) => [item.key, item])) }, () => {
          void chrome.runtime.lastError;
          resolve();
        });
      });
    });
  }

  // Bài chưa có id: mở trang tìm kiếm trong nhóm theo đầu bài, đọc kết quả để lấy link thật
  // (bản tạm được gộp vào bản có id khi ghi).
  async function sweepSearch() {
    if (!(await waitFor(pageReady, SWEEP_PAGE_WAIT_MS))) {
      sweepReason = `trang tìm kiếm không có bài sau ${SWEEP_PAGE_WAIT_MS / 1000}s`;
      return;
    }
    await new Promise((resolve) => startAutoScroll(SEARCH_SCROLL_STEPS, resolve));
  }

  // Tóm tắt bước vừa chạy: dùng để biết vì sao một nhóm cho ra ít bài.
  function sweepReport() {
    return {
      reason: sweepReason || 'xong',
      path: location.pathname,
      detectedGroup: currentGroup() || 'không nhận diện được',
      postRoots: postRoots().length,
      seen: seenThisPage.size,
      old: oldPostCount,
      known: knownRun,
      ended: endedPostCount,
    };
  }

  // Số bình luận đọc được ở bài vừa mở, để đối chiếu trong nhật ký khi nghi đọc thiếu.
  function commentTotal() {
    const { posts, mainPost } = pageModel();
    return mainPost ? (collectComments(posts, mainPost).get(mainPost) || []).length : 0;
  }

  // Đối chiếu những gì trang ẩn danh cho thấy; trả về null nếu đọc đủ.
  function checkAnonymousRead(step) {
    if (!pageReady()) return { kind: 'blocked', reason: 'không thấy bài' };
    const { posts, mainPost } = pageModel();
    if (!mainPost) return { kind: 'blocked', reason: 'không thấy bài' };
    const comments = collectComments(posts, mainPost).get(mainPost) || [];
    const lotBids = comments.map(commentText).map(parseLotBid).filter(Boolean);
    const bidder = highestBidder(comments);
    const reason = globalThis.AuctionAnon.readProblem({
      isAuction: isAuctionText(postText(mainPost)),
      truncated: seeMoreButtons(mainPost).length > 0,
      commentCount: comments.length,
      hasMoreButton: Boolean(findButton(sweepScope(), MORE_COMMENTS_PATTERN)),
      authorName: authorName(mainPost),
      bids: lotBids.map((bid) => bid.amount),
      topAmount: Math.max(0, ...lotBids.filter((bid) => !bid.lot).map((bid) => bid.amount)),
      bidderAmount: bidder ? bidder.amount : 0,
      expect: step.expect,
    });
    return reason ? { kind: 'incomplete', reason } : null;
  }

  // Hộp cảnh báo chặn của Facebook: nằm trong hộp thoại không chứa bài, hoặc cả trang không còn bài nào.
  function accountWarning() {
    const guard = globalThis.AuctionGuard;
    if (isAnonymousPage || !guard) return '';
    const boxes = [...document.querySelectorAll(WARNING_SELECTOR)].filter((node) => !node.querySelector(ARTICLE_SELECTOR));
    if (!document.querySelector(`${ARTICLE_SELECTOR}, ${FEED_SELECTOR}`)) boxes.push(document.body);
    return guard.findWarning(boxes.map((node) => node.innerText || node.textContent || ''));
  }

  // Xem cảnh báo suốt lúc chạy bước; thấy thì báo một lần để dừng quét. Trả về hàm kiểm tra lần cuối.
  function watchWarnings() {
    let isReported = false;
    const check = () => {
      const text = isReported ? '' : accountWarning();
      if (text) {
        isReported = true;
        chrome.runtime.sendMessage({ type: 'auctionAccountWarning', text }, () => void chrome.runtime.lastError);
      }
      return isReported;
    };
    const timer = setInterval(check, WARNING_CHECK_MS);
    return () => {
      clearInterval(timer);
      return check();
    };
  }

  async function runSweepStep(step) {
    const startedAt = Date.now();
    sweeping = true;
    sweepReason = '';
    sweepPostId = step.mode === 'post' ? String(step.postId || '') : '';
    let unavailable = false;
    let failure = '';
    let anonymousProblem = null;
    const stopWatching = watchWarnings();
    try {
      if (step.mode === 'group') {
        sweepKnownIds = new Set((step.knownIds || []).map(String));
        knownRun = 0;
        await sweepGroup();
      } else if (step.mode === 'search') {
        await sweepSearch();
      } else {
        unavailable = await sweepPost();
      }
      if (step.mode === 'post') await settlePage({ maxMs: SWEEP_SETTLE_MS, quietMs: QUIET_MS });
      else await delay(SWEEP_SETTLE_MS);
      lastQueued.clear();
      scan();
      if (isAnonymousPage) {
        anonymousProblem = checkAnonymousRead(step);
        isReadAccepted = !anonymousProblem;
      }
      if (step.mode === 'post') {
        pending.forEach((entry) => {
          if (entry.postId === String(step.postId)) entry.deep = true;
        });
      }
      await new Promise((resolve) => persistNow(resolve));
      if (step.mode === 'post' && !unavailable && isReadAccepted) await saveSample(step);
    } catch (error) {
      failure = `lỗi: ${error && error.message ? error.message : error}`;
      if (isAnonymousPage) anonymousProblem = { kind: 'incomplete', reason: failure };
    } finally {
      sweeping = false;
      sweepKnownIds = null;
      sweepPostId = '';
      const report = { ...sweepReport(), ms: Date.now() - startedAt };
      if (step.mode === 'post' && !failure && !unavailable) report.comments = commentTotal();
      if (failure) report.reason = failure;
      // Đã báo cảnh báo thì lượt quét đang dừng: không báo xong bước.
      if (!stopWatching()) {
        chrome.runtime.sendMessage(
          { type: 'auctionSweepStepDone', unavailable, report, anonymousProblem },
          () => void chrome.runtime.lastError
        );
      }
    }
  }

  // Báo cáo chẩn đoán (popup): vì sao một bài không được nhận là bài đấu giá.
  function diagnoseAuctions() {
    const posts = postRoots();
    return {
      group: currentGroup(),
      permalink: isPermalinkPage(),
      feeds: document.querySelectorAll(FEED_SELECTOR).length,
      postRoots: posts.length,
      recorded: seenThisPage.size,
      missingLink: missingLinkCount,
      posts: posts.slice(0, DIAGNOSE_MAX_POSTS).map((post) => {
        const text = postText(post);
        return {
          isArticle: post.matches(ARTICLE_SELECTOR),
          textLength: text.length,
          preview: text.slice(0, DIAGNOSE_PREVIEW),
          isAuction: isAuctionText(text),
          hasDeadline: Boolean(parseDeadline(text)),
          seeMoreButtons: seeMoreButtons(post).length,
          postId: postIdOf(post, false),
          postedAt: postTime(post),
          commentsLocked: commentsLocked(post, false),
          messageNodes: post.querySelectorAll(MESSAGE_SELECTORS).length,
          hashLinks: post.querySelectorAll('a[href="#"], a:not([href])').length,
        };
      }),
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === 'diagnoseAuctions') sendResponse(diagnoseAuctions());
    if (!message || message.type !== 'auctionSweepRun') return;
    sendResponse({ ok: true });
    if (!sweeping) runSweepStep(message);
  });

  function applyGroups(value) {
    trackedGroups = Array.isArray(value) && value.length > 0 ? value.map(String) : DEFAULT_GROUPS;
    scheduleScan();
  }

  chrome.storage.sync.get([GROUPS_KEY, ...SETTINGS_KEYS], (stored) => {
    if (chrome.runtime.lastError) return;
    settings = readSettings(stored);
    applyGroups(stored[GROUPS_KEY]);
  });

  chrome.storage.local.get(FINISHED_KEY, (stored) => {
    if (!chrome.runtime.lastError) finishedKeys = new Set(Object.keys(stored[FINISHED_KEY] || {}));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[FINISHED_KEY]) {
      finishedKeys = new Set(Object.keys(changes[FINISHED_KEY].newValue || {}));
    }
    if (area !== 'sync') return;
    if (SETTINGS_KEYS.some((key) => changes[key])) {
      chrome.storage.sync.get(SETTINGS_KEYS, (stored) => {
        if (!chrome.runtime.lastError) settings = readSettings(stored);
      });
    }
    if (changes[GROUPS_KEY]) applyGroups(changes[GROUPS_KEY].newValue);
  });

  window.addEventListener('pagehide', () => persistNow());

  new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
  scheduleScan();
})();
