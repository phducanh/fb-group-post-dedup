'use strict';

// Đọc trang Yahoo Auction (Next.js): dữ liệu nằm sẵn trong thẻ <script id="__NEXT_DATA__"> nên không cần
// chạy trang. Trang tìm kiếm cho danh sách món (giá, số bid, hạn, tình trạng, % tốt của người bán, ship);
// trang món cho thêm số đánh giá người bán, tỉnh gửi, cách gửi, mô tả.
const NEXT_DATA = /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/;
const AUCTION_ID = /^[a-z]?\d{6,12}$/;
const MAX_DESCRIPTION = 3000;
const MAX_IMAGES = 6;

function nextData(html) {
  const match = NEXT_DATA.exec(String(html || ''));
  if (!match) throw new Error('Trang Yahoo không có dữ liệu __NEXT_DATA__ (Yahoo đổi giao diện hoặc chặn truy cập)');
  return JSON.parse(match[1]);
}

const initialState = (data) => (data && data.props && data.props.pageProps && data.props.pageProps.initialState) || {};
const numberOr = (value, fallback = null) => (Number.isFinite(value) ? value : fallback);
const timeOf = (text) => {
  const time = Date.parse(text || '');
  return Number.isFinite(time) ? time : null;
};

function itemUrl(id) {
  return `https://auctions.yahoo.co.jp/jp/auction/${id}`;
}

/** Ship nội địa đã biết (yên) hoặc null nếu người bán chưa ghi / tính sau. */
function searchShipping(raw) {
  if (raw.isFreeShipping) return 0;
  if (raw.hasShippingFee && raw.currentPriceShippingFeeType === 'AMOUNT' && Number.isFinite(raw.currentPriceShippingFee)) return raw.currentPriceShippingFee;
  return null;
}

function normalizeSearchItem(raw) {
  const id = String(raw.auctionId || '');
  if (!AUCTION_ID.test(id)) return null;
  const seller = raw.seller || {};
  return {
    id,
    url: itemUrl(id),
    title: String(raw.title || ''),
    image: typeof raw.imageUrl === 'string' && raw.imageUrl.startsWith('https://') ? raw.imageUrl : '',
    price: numberOr(raw.price, 0),
    buyNow: raw.buyNowPrice > 0 ? raw.buyNowPrice : null,
    bids: numberOr(raw.bidCount, 0),
    watchers: numberOr(raw.watchCount, 0),
    endTime: timeOf(raw.endTime),
    condition: typeof raw.itemCondition === 'string' ? raw.itemCondition : null,
    shippingJpy: searchShipping(raw),
    isFixedPrice: raw.isFixedPrice === true,
    seller: {
      name: String(seller.displayName || ''),
      isStore: seller.isStore === true,
      goodRate: seller.goodRating || null,
      prefCode: raw.prefectureCode || null,
    },
  };
}

/** Trang tìm kiếm → danh sách món (đã chuẩn hoá). */
function parseSearch(html) {
  const listing = (((initialState(nextData(html)).search || {}).items || {}).listing || {});
  if (!Array.isArray(listing.items)) throw new Error('Không thấy danh sách kết quả trong trang tìm kiếm Yahoo');
  return listing.items.map(normalizeSearchItem).filter(Boolean);
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t\r　]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, MAX_DESCRIPTION);
}

function cheapestShipping(shipping) {
  const methods = (shipping && Array.isArray(shipping.methods) ? shipping.methods : []).filter((method) => Number.isFinite(method.shippingFee));
  if (methods.length === 0) return { shippingJpy: null, shippingMethod: '' };
  const cheapest = methods.reduce((best, method) => (method.shippingFee < best.shippingFee ? method : best));
  return { shippingJpy: cheapest.shippingFee, shippingMethod: String(cheapest.name || '') };
}

/** Trang món → chi tiết bổ sung (người bán, ship, mô tả). */
function parseItem(html) {
  const detail = ((initialState(nextData(html)).item || {}).detail || {}).item;
  if (!detail || !detail.auctionId) throw new Error('Không đọc được chi tiết món trên Yahoo');
  const seller = detail.seller || {};
  const rating = seller.rating || {};
  const points = rating.ult || {};
  const location = seller.location || {};
  const ship = detail.chargeForShipping === 'seller' ? { shippingJpy: 0, shippingMethod: 'Người bán trả ship' } : cheapestShipping(detail.shipping);
  return {
    id: String(detail.auctionId),
    title: String(detail.title || ''),
    price: numberOr(detail.price, 0),
    buyNow: detail.bidorbuy > 0 ? detail.bidorbuy : null,
    bids: numberOr(detail.bids, 0),
    watchers: numberOr(detail.watchListNum, 0),
    endTime: timeOf(detail.endTime),
    status: String(detail.status || ''),
    conditionName: String(detail.conditionName || ''),
    ...ship,
    shipScheduleName: String(detail.shipScheduleName || ''),
    returnable: detail.itemReturnable ? detail.itemReturnable.allowed === true : null,
    bidderRestricted: detail.isBidderRestrictions === true || detail.isBidderRatioRestrictions === true,
    description: stripHtml(detail.descriptionHtml),
    images: (Array.isArray(detail.img) ? detail.img : [])
      .map((image) => image && image.image)
      .filter((url) => typeof url === 'string' && url.startsWith('https://'))
      .slice(0, MAX_IMAGES),
    seller: {
      name: String(seller.displayName || ''),
      isStore: seller.isStore === true,
      goodRate: rating.goodRating || null,
      total: numberOr(rating.summary),
      good: numberOr(points.goodPoint),
      bad: numberOr(points.badPoint),
      prefecture: String(location.prefecture || ''),
      prefCode: location.prefCode || null,
      isExcellent: seller.isExcellentSeller === true,
      isVerified: seller.isEkycVerified === true,
      isSpeedShipping: Boolean(seller.sellerPerformance && seller.sellerPerformance.isSpeedShipping),
      listUrl: typeof seller.listUrl === 'string' ? seller.listUrl : '',
    },
  };
}

/** Trang các món đã kết thúc (giá chốt), mới kết thúc trước. */
function closedSearchUrl(query) {
  const params = new URLSearchParams({ p: query, n: '100' });
  return `https://auctions.yahoo.co.jp/closedsearch/closedsearch?${params}`;
}

const SEARCH_PAGE_SIZE = 100;

/** start: vị trí món đầu trang (1, 101, ...) — trang kết quả có tối đa SEARCH_PAGE_SIZE món. */
function searchUrl(query, start = 1) {
  const params = new URLSearchParams({ p: query, s1: 'end', o1: 'a', n: String(SEARCH_PAGE_SIZE), ...(start > 1 ? { b: String(start) } : {}) });
  return `https://auctions.yahoo.co.jp/search/search?${params}`;
}

module.exports = { nextData, parseSearch, parseItem, stripHtml, searchUrl, closedSearchUrl, itemUrl, AUCTION_ID, SEARCH_PAGE_SIZE };
