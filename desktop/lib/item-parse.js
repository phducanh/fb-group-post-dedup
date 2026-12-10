'use strict';

// Đọc trang của MỘT món ở các chợ ngoài Yahoo Nhật: đủ ảnh để xem tình trạng, và giá / còn bán nếu trang ghi.
// Chỉ trả về những gì đọc được; trang đổi cấu trúc thì ném lỗi thay vì xoá dữ liệu đang có.
const MAX_IMAGES = 20;

const unique = (urls) => [...new Set(urls)].slice(0, MAX_IMAGES);
const matches = (text, pattern) => String(text || '').match(pattern) || [];

function requireImages(images, shop) {
  if (images.length === 0) throw new Error(`Không đọc được ảnh trên trang ${shop}`);
  return images;
}

/** Off-Mall: ảnh của món là bản 1280px; ảnh gợi ý và quảng cáo dùng cỡ khác. */
function parseOffMallItem(html) {
  const images = unique(matches(html, /https:\/\/p1-[a-z0-9]+\.imageflux\.jp\/c!\/w=1280,h=1280,[^"' )]+\.(?:jpe?g|png|webp)/gi));
  return { images: requireImages(images, 'Off-Mall') };
}

/** Mercari: ảnh gốc đặt tên theo mã món, vd. .../photos/m123_1.jpg. */
function parseMercariItem(html, rawId) {
  const id = String(rawId).replace(/[^A-Za-z0-9]/g, '');
  const pattern = new RegExp(`https://static\\.mercdn\\.net/item/detail/orig/photos/${id}_\\d+\\.(?:jpe?g|png|webp)`, 'g');
  return { images: requireImages(unique(matches(html, pattern)), 'Mercari') };
}

/** Giá trị window.__remixContext của trang Daangn. */
function remixContext(html) {
  const marker = 'window.__remixContext = ';
  const text = String(html || '');
  const start = text.indexOf(marker);
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start + marker.length, text.indexOf('</script>', start)).trim().replace(/;$/, ''));
  } catch {
    return null;
  }
}

function parseDaangnItem(html) {
  const context = remixContext(html);
  const loaders = Object.values((context && context.state && context.state.loaderData) || {});
  const product = (loaders.find((data) => data && data.product && Array.isArray(data.product.images)) || {}).product;
  if (!product) throw new Error('Không đọc được trang món Daangn');
  const price = Number(product.price);
  return {
    images: unique(product.images.filter((url) => typeof url === 'string' && url.startsWith('https://'))),
    ...(price > 0 ? { price } : {}),
    ended: Boolean(product.status) && product.status !== 'Ongoing',
  };
}

/** Dữ liệu isoredux nhúng trong trang Yahoo Đài Loan. */
function yahooTwData(html) {
  const found = /<script id="isoredux-data"[^>]*>([\s\S]*?)<\/script>/.exec(String(html || ''));
  if (!found) throw new Error('Không đọc được trang Yahoo Đài Loan');
  return JSON.parse(found[1]);
}

function parseYahooTwItem(html, now) {
  const item = yahooTwData(html).item;
  if (!item || !item.id) throw new Error('Không đọc được trang món Yahoo Đài Loan');
  const bid = item.bidInfo || {};
  const endTime = Number(bid.endTime) * 1000 || null;
  const price = Number(bid.currentPrice || item.price);
  const images = (Array.isArray(item.images) ? item.images : [])
    .map((image) => image && image.md && image.md.src)
    .filter((url) => typeof url === 'string' && url.startsWith('https://img.yec.tw/'));
  return {
    images: unique(images),
    description: String(item.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000),
    ...(price > 0 ? { price } : {}),
    ...(Number.isFinite(Number(bid.totalBids)) ? { bids: Number(bid.totalBids) } : {}),
    ...(endTime ? { endTime, ended: endTime <= now } : {}),
  };
}

module.exports = { parseOffMallItem, parseMercariItem, parseDaangnItem, parseYahooTwItem, yahooTwData, MAX_IMAGES };
