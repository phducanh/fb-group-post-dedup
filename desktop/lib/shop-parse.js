'use strict';

// Bộ đọc trang kết quả của các chợ ngoài Yahoo. Mỗi hàm nhận HTML / JSON của trang công khai và trả về danh sách
// món đã chuẩn hoá cùng dạng với món Yahoo (id có tiền tố nguồn, giá theo tiền của chợ). Không mạng, không DOM.
// - Nhật: Mercari (HTML đã vẽ trong cửa sổ trình duyệt, giá hiển thị theo tiền địa phương), Surugaya, Off-Mall.
// - Hàn: Daangn (JSON-LD). Đài Loan: Ruten (API tìm kiếm công khai). Hồng Kông: Carousell (initialState).
const { yahooTwData } = require('./item-parse.js');
const MAX_TITLE = 200;

const decode = (text) =>
  String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const digits = (text) => {
  const value = Number(String(text || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(value) && value > 0 ? value : null;
};
const firstMatch = (pattern, text) => {
  const match = pattern.exec(text);
  return match ? match[1] : '';
};
const httpsOnly = (url) => (typeof url === 'string' && url.startsWith('https://') ? url : '');

function item(source, rawId, fields) {
  return {
    id: `${source}:${rawId}`,
    source,
    title: String(fields.title || '').slice(0, MAX_TITLE),
    isFixedPrice: true,
    endTime: null,
    bids: 0,
    condition: null,
    shippingJpy: null,
    seller: {},
    ...fields,
  };
}

/** Cắt HTML thành các khối bắt đầu bằng `marker` (mỗi khối là một thẻ hàng). */
function blocks(html, marker) {
  const parts = String(html || '').split(marker);
  return parts.slice(1);
}

// --- Mercari (trang kết quả đã vẽ, đọc trong cửa sổ trình duyệt) ---

/** Thẻ hàng Mercari → { rawId, title, image, priceValue, priceCurrency }. Giá có thể là ¥ hoặc tiền địa phương. */
function parseMercariSearch(html) {
  return blocks(html, 'data-testid="item-cell"')
    .map((block) => {
      const path = /href="\/(item|shops\/product)\/([A-Za-z0-9]+)"/.exec(block);
      const rawId = path ? path[2] : '';
      const title = decode(firstMatch(/data-testid="thumbnail-item-name"[^>]*>([\s\S]*?)<\/p>/, block)) || decode(firstMatch(/<img alt="([^"]*?)(?:のサムネイル)?"/, block));
      const priceHtml = firstMatch(/data-testid="item-tile-price"[^>]*>([\s\S]*?)<\/span><\/span><\/span>/, block);
      const priceText = decode(priceHtml);
      const priceCurrency = /¥|￥|円/.test(priceText) ? 'JPY' : firstMatch(/([A-Z]{3})/, priceText) || 'JPY';
      const priceValue = digits(priceText.replace(/[A-Z]{3}|¥|￥|円/g, ''));
      if (!rawId || !title || !priceValue) return null;
      const image = httpsOnly(firstMatch(/<img[^>]+src="([^"]+)"/, block));
      return { rawId, title, image, priceValue, priceCurrency, isShop: path[1] !== 'item' };
    })
    .filter(Boolean);
}

/** Giá yên gốc trên trang món Mercari (để biết tỷ giá Mercari dùng khi hiện tiền địa phương). */
function parseMercariItemPrice(html) {
  // Giá chính có thể là ¥ (khi hiện bằng yên) hoặc tiền địa phương kèm "(¥109,000 為替レート…)" ở mục đổi tiền.
  const sections = [/data-testid="price"[^>]*>([\s\S]*?)<\/div>/, /data-testid="converted-currency-section"[^>]*>([\s\S]*?)<\/div>/];
  for (const pattern of sections) {
    const yen = /[¥￥]\s*([\d,]+)/.exec(decode(firstMatch(pattern, html)));
    if (yen) return digits(yen[1]);
  }
  return null;
}

/** Ô kết quả Mercari → món (giá đã quy ra yên theo tỷ giá đo được). */
function mercariItems(cells, vndPerJpy, { sold = false } = {}) {
  return cells
    .map((cell) => {
      const price = cell.priceCurrency === 'JPY' ? cell.priceValue : vndPerJpy ? Math.round(cell.priceValue / vndPerJpy) : null;
      if (!price) return null;
      return item('mercari', cell.rawId, {
        url: cell.isShop ? `https://jp.mercari.com/shops/product/${cell.rawId}` : `https://jp.mercari.com/item/${cell.rawId}`,
        buyeeUrl: cell.isShop ? '' : `https://buyee.jp/mercari/item/${cell.rawId}`,
        title: cell.title,
        image: cell.image,
        price,
        currency: 'JPY',
        // Hầu hết tin Mercari đã gồm ship (送料込み).
        shippingJpy: 0,
        shippingGuess: true,
        soldOut: sold,
      });
    })
    .filter(Boolean);
}

// --- Surugaya ---

function parseSurugaya(html) {
  return blocks(html, '<div class="item">')
    .map((block) => {
      const rawId = firstMatch(/product\/detail\/([A-Za-z0-9]+)/, block);
      const title = decode(firstMatch(/class="product-name">([\s\S]*?)<\/h3>/, block));
      const priceBlock = firstMatch(/class="item_price[^"]*">([\s\S]*?)<\/div>/, block);
      if (!rawId || !title || /品切れ/.test(priceBlock)) return null;
      const used = /中古：[\s\S]*?￥\s*([\d,]+)/.exec(priceBlock);
      const fresh = /新品：[\s\S]*?￥\s*([\d,]+)/.exec(priceBlock);
      const chosen = used || fresh;
      const price = chosen ? digits(chosen[1]) : null;
      if (!price) return null;
      return item('surugaya', rawId, {
        url: `https://www.suruga-ya.jp/product/detail/${rawId}`,
        title,
        image: `https://www.suruga-ya.jp/database/photo.php?shinaban=${encodeURIComponent(rawId)}&size=m`,
        price,
        currency: 'JPY',
        condition: used ? null : 'NEW',
        conditionName: used ? '中古' : '新品',
        seller: { name: '駿河屋', isStore: true },
      });
    })
    .filter(Boolean);
}

// --- Off-Mall (Hard Off) ---

// Hạng của Hard Off → mã tình trạng kiểu Yahoo.
const HARDOFF_RANKS = { s: 'NEW', a: 'USED10', b: 'USED20', c: 'USED40', d: 'USED60', j: 'USED80' };

function parseOffMall(html) {
  return blocks(html, '<div class="itemcolmn_item')
    .map((block) => {
      const rawId = firstMatch(/netmall\.hardoff\.co\.jp\/product\/(\d+)\//, block);
      const name = decode(firstMatch(/class="item-name">([\s\S]*?)<\/div>/, block));
      const code = decode(firstMatch(/class="item-code">([\s\S]*?)<\/div>/, block));
      const brand = decode(firstMatch(/class="item-brand-name">([\s\S]*?)<\/div>/, block));
      const price = digits(firstMatch(/item-price-en">([\s\S]*?)<span/, block));
      if (!rawId || !price || (!name && !code)) return null;
      const rank = firstMatch(/icon-rank-s-([a-z])\.svg/, block);
      return item('offmall', rawId, {
        url: `https://netmall.hardoff.co.jp/product/${rawId}/`,
        title: [name, code, brand].filter(Boolean).join(' '),
        image: httpsOnly(firstMatch(/<img[^>]+src="([^"]+)"/, block)),
        price,
        currency: 'JPY',
        condition: HARDOFF_RANKS[rank] || null,
        conditionName: rank ? `Hạng ${rank.toUpperCase()} (Hard Off)` : '',
        soldOut: /^\s*itemcolmn_item--soldout/.test(block),
        seller: { name: 'Hard Off', isStore: true },
      });
    })
    .filter(Boolean);
}

// --- Daangn (Hàn) ---

function parseDaangn(html) {
  const scripts = [...String(html || '').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  const list = scripts.map((text) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }).find((data) => data && data['@type'] === 'ItemList');
  if (!list) return [];
  return (list.itemListElement || [])
    .map((entry) => entry && entry.item)
    .filter((product) => product && product.offers && product.url)
    .map((product) => {
      const rawId = firstMatch(/-([a-z0-9]+)\/?$/, product.url) || product.url;
      const price = digits(product.offers.price);
      if (!price || product.offers.priceCurrency !== 'KRW' || product.offers.availability === 'https://schema.org/SoldOut') return null;
      const isNew = /NewCondition/.test(product.offers.itemCondition || '');
      return item('daangn', rawId, {
        url: product.url,
        title: product.name,
        description: String(product.description || '').slice(0, 2000),
        image: httpsOnly(product.image),
        price,
        currency: 'KRW',
        condition: isNew ? 'NEW' : null,
        conditionName: isNew ? '' : '중고',
      });
    })
    .filter(Boolean);
}

// --- Carousell (Hồng Kông) ---

// Nhãn tình trạng của Carousell → mã kiểu Yahoo.
const CAROUSELL_CONDITIONS = { 全新: 'NEW', 近乎全新: 'USED10', 輕微使用痕跡: 'USED20', 明顯使用痕跡: 'USED60', 'Brand new': 'NEW', 'Like new': 'USED10', 'Lightly used': 'USED20', 'Well used': 'USED60', 'Heavily used': 'USED80' };

function carousellState(html) {
  const text = String(html || '');
  const marker = text.indexOf('window.initialState = JSON.parse(document.currentScript.previousSibling');
  if (marker < 0) return null;
  const end = text.lastIndexOf('</script>', marker);
  const start = text.lastIndexOf('<script', end);
  const open = text.indexOf('>', start);
  try {
    return JSON.parse(text.slice(open + 1, end));
  } catch {
    return null;
  }
}

function findListingCards(node, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (node.listingCard && typeof node.listingCard === 'object' && node.listingCard.id) found.push(node.listingCard);
  Object.values(node).forEach((value) => findListingCards(value, found));
  return found;
}

function parseCarousell(html) {
  const state = carousellState(html);
  if (!state) return [];
  const seen = new Set();
  return findListingCards(state)
    .filter((card) => !seen.has(card.id) && seen.add(card.id))
    .map((card) => {
      const fields = (card.belowFold || []).map((entry) => ({ component: entry.component, text: String(entry.stringContent || '') }));
      const title = (fields.find((entry) => entry.component === 'header_1') || {}).text || '';
      const priceText = (fields.find((entry) => entry.component === 'header_2') || {}).text || '';
      const price = /HK\$/.test(priceText) ? digits(priceText) : null;
      if (!title || !price || (card.status && card.status !== 'L')) return null;
      const paragraphs = fields.filter((entry) => entry.component === 'paragraph').map((entry) => entry.text);
      const conditionText = paragraphs.find((text) => CAROUSELL_CONDITIONS[text]);
      return item('carousell', card.id, {
        url: `https://www.carousell.com.hk/p/${card.id}/`,
        title,
        description: paragraphs.filter((text) => text !== conditionText).join('\n').slice(0, 2000),
        image: httpsOnly((card.photoUrls || [])[0]),
        images: (card.photoUrls || []).map(httpsOnly).filter(Boolean),
        price,
        currency: 'HKD',
        condition: conditionText ? CAROUSELL_CONDITIONS[conditionText] : null,
        seller: { name: (card.seller && card.seller.username) || '' },
      });
    })
    .filter(Boolean);
}

// --- Ruten (Đài Loan) ---

/** Trang kết quả API tìm kiếm Ruten → danh sách mã món (chi tiết đọc ở rutenDetailsUrl). */
function parseRutenSearch(text) {
  const data = JSON.parse(text);
  return (Array.isArray(data.Rows) ? data.Rows : []).map((row) => String(row.Id)).filter((id) => /^\d+$/.test(id));
}

// Ảnh Ruten nằm ở hai host theo thư mục đầu: /g…/ ở gcs.rimg.com.tw, còn lại (/c1/…) ở a.rimg.com.tw.
// Gọi nhầm host không báo lỗi mà trả về một ảnh PNG giữ chỗ.
function rutenImage(imagePath) {
  if (typeof imagePath !== 'string' || !imagePath.startsWith('/')) return '';
  return `${/^\/g\d*\//.test(imagePath) ? 'https://gcs.rimg.com.tw' : 'https://a.rimg.com.tw'}${imagePath}`;
}

function parseRutenDetails(text) {
  const rows = JSON.parse(text);
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const price = Array.isArray(row.PriceRange) ? digits(row.PriceRange[0]) : null;
      if (!row.ProdId || !price || row.Currency !== 'TWD' || row.StockStatus === 0 || price >= 999999) return null;
      return item('ruten', row.ProdId, {
        url: `https://www.ruten.com.tw/item/show?${row.ProdId}`,
        title: decode(row.ProdName),
        image: rutenImage(row.Image),
        price,
        currency: 'TWD',
        localShipping: Number.isFinite(row.ShippingCost) ? row.ShippingCost : null,
        seller: { name: String(row.SellerId || '') },
      });
    })
    .filter(Boolean);
}

// --- Yahoo Đài Loan (đấu giá) ---

// Tin giá cố định đặt hạn rất xa; phiên đấu giá thật kết thúc trong vài tuần.
const AUCTION_WINDOW_MS = 40 * 24 * 60 * 60 * 1000;

function parseYahooTwSearch(html, now) {
  const data = yahooTwData(html);
  const hits = (data.search && data.search.ecsearch && data.search.ecsearch.hits) || [];
  return hits
    .map((hit) => {
      const endTime = Number(hit.ec_endtime) * 1000;
      const price = digits(String(hit.ec_price || '').replace(/\.\d+$/, ''));
      const rawId = String(hit.ec_productid || '');
      if (!/^[A-Za-z0-9]+$/.test(rawId) || !price || !(endTime > now && endTime - now <= AUCTION_WINDOW_MS)) return null;
      return item('ytw', rawId, {
        url: `https://tw.bid.yahoo.com/item/${rawId}`,
        title: String(hit.ec_title || ''),
        description: String(hit.ec_description || '').slice(0, 2000),
        image: httpsOnly(hit.ec_image),
        price,
        currency: 'TWD',
        isFixedPrice: false,
        endTime,
        bids: Number(hit.ec_numbids) || 0,
        seller: { name: String(hit.ec_seller || '') },
      });
    })
    .filter(Boolean);
}

const q = (query) => encodeURIComponent(query);
const URLS = {
  mercariSearch: (query, sold = false) => `https://jp.mercari.com/search?keyword=${q(query)}&status=${sold ? 'sold_out' : 'on_sale'}&sort=created_time&order=desc`,
  surugaya: (query) => `https://www.suruga-ya.jp/search?search_word=${q(query)}&inStock=On`,
  offmall: (query) => `https://netmall.hardoff.co.jp/search/?q=${q(query)}`,
  daangn: (query) => `https://www.daangn.com/kr/buy-sell/?search=${q(query)}`,
  carousell: (query) => `https://www.carousell.com.hk/search/${q(query)}`,
  yahooTw: (query) => `https://tw.bid.yahoo.com/search/auction/product?p=${q(query)}&sort=curp&ost=bid`,
  rutenSearch: (query) => `https://rtapi.ruten.com.tw/api/search/v3/index.php/core/prod?q=${q(query)}&type=direct&sort=new%2Fdc&offset=1&limit=40`,
  rutenDetails: (ids) => `https://rtapi.ruten.com.tw/api/prod/v2/index.php/prod?id=${ids.join(',')}`,
};

module.exports = {
  parseMercariSearch,
  parseMercariItemPrice,
  mercariItems,
  parseSurugaya,
  parseOffMall,
  parseDaangn,
  parseCarousell,
  parseRutenSearch,
  parseRutenDetails,
  parseYahooTwSearch,
  URLS,
  HARDOFF_RANKS,
};
