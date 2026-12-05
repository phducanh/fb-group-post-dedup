'use strict';

// Link nào được mở ra trình duyệt từ bảng điều khiển. Chỉ trang món / trang người bán của các chợ app đọc,
// không mở link tuỳ ý (dữ liệu quét đến từ trang ngoài). Dùng ở app macOS (Node) và bảng điều khiển của extension.
(function (root) {
  const FACEBOOK_URL = /^https:\/\/(?:www|web|m)\.facebook\.com\//;
  const SHOP_URLS = [
    /^https:\/\/(?:page\.)?auctions\.yahoo\.co\.jp\/(?:jp\/auction|seller)\//,
    /^https:\/\/jp\.mercari\.com\/(?:item|shops\/product|user\/profile)\//,
    /^https:\/\/buyee\.jp\/mercari\/item\//,
    /^https:\/\/netmall\.hardoff\.co\.jp\/product\//,
    /^https:\/\/www\.suruga-ya\.jp\/product\/detail\//,
    /^https:\/\/www\.daangn\.com\/kr\/buy-sell\//,
    /^https:\/\/www\.ruten\.com\.tw\/item\/show\?/,
    /^https:\/\/www\.carousell\.com\.hk\/p\//,
  ];

  const isFacebookUrl = (url) => FACEBOOK_URL.test(String(url || ''));
  const isOpenableUrl = (url) => isFacebookUrl(url) || SHOP_URLS.some((pattern) => pattern.test(String(url || '')));

  const api = { isFacebookUrl, isOpenableUrl, FACEBOOK_URL, SHOP_URLS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ExternalLinks = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
