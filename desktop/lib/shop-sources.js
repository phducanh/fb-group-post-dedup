'use strict';

// Các chợ ngoài Yahoo trong một lượt quét (chỉ chạy khi người dùng bấm Quét). Mỗi nguồn trả về món đang bán và
// món đã bán (để làm giá thị trường). Trang công khai đọc thẳng bằng fetch; Mercari và Surugaya chặn đọc tự động
// nên đọc qua cửa sổ trình duyệt thật của app (shop-browser.js), người dùng tự xác minh nếu trang yêu cầu.
const P = require('./shop-parse.js');
const { regionQueries, SERIES } = require('../yahoo/yahoo-catalog.js');

const MERCARI_SCROLLS = 10;

const SOURCES = [
  { id: 'mercari', label: 'Mercari', country: 'jp', via: 'browser' },
  // Tạm tắt: Surugaya chặn bằng Cloudflare cả trong cửa sổ trình duyệt. Bộ đọc vẫn giữ để bật lại sau.
  { id: 'surugaya', label: 'Surugaya', country: 'jp', via: 'browser', enabled: false },
  { id: 'offmall', label: 'Off-Mall', country: 'jp', via: 'fetch' },
  { id: 'daangn', label: 'Daangn', country: 'kr', via: 'fetch' },
  { id: 'ruten', label: 'Ruten', country: 'tw', via: 'fetch' },
  { id: 'ytw', label: 'Yahoo Đài Loan', country: 'tw', via: 'fetch' },
  { id: 'carousell', label: 'Carousell HK', country: 'hk', via: 'fetch' },
];

/**
 * fetchText(url) → text; browser.read(url, options) → HTML đã vẽ (null nếu app không có cửa sổ trình duyệt,
 * ví dụ khi test). step(label) báo tiến độ và nghỉ giữa các trang; trả false nếu người dùng bấm Dừng.
 * Mỗi nguồn chạy riêng nên run(step) nhận step của nguồn đó (bộ quét chạy các chợ song song).
 * isFresh(key) cho biết trang "đã bán" nào vừa đọc trong ngày, khỏi đọc lại; nguồn trả về `fetched` là các
 * key vừa đọc xong.
 */
function createShopSources({ fetchText, browser, step: defaultStep, isFresh = () => false, log = () => {}, now = Date.now }) {
  async function each(step, queries, label, read) {
    const found = [];
    let failed = 0;
    for (let index = 0; index < queries.length; index += 1) {
      if (!(await step(`${label} "${queries[index].query}" (${index + 1}/${queries.length})`))) return { found, failed, stopped: true };
      try {
        found.push(...(await read(queries[index].query)));
      } catch (error) {
        failed += 1;
        log(`${label}: "${queries[index].query}" lỗi: ${error.message}`);
        // Trang đòi xác minh mà người dùng chưa làm: bỏ cả nguồn này, không chờ lại cho từng từ khoá.
        if (error.code === 'VERIFY') return { found, failed, stopped: true };
      }
    }
    return { found, failed, stopped: false };
  }

  const split = (result) => ({ ...result, items: result.found.filter((item) => !item.soldOut), sold: result.found.filter((item) => item.soldOut) });

  const mercariSoldKey = (query) => `mercari-sold:${query}`;

  async function mercari(step) {
    if (!browser) return { items: [], sold: [], failed: 0, skipped: true };
    const queries = SERIES.map((series) => ({ query: series.terms[0] }));
    const pages = [];
    const sale = await each(step, queries, 'Mercari', async (query) => {
      const cells = P.parseMercariSearch(await browser.read(P.URLS.mercariSearch(query), { waitFor: '[data-testid="item-cell"]', scrolls: MERCARI_SCROLLS }));
      pages.push(...cells);
      return [];
    });
    // Giá đã bán không đổi theo giờ: mỗi từ khoá chỉ đọc trang "đã bán" mỗi ngày một lần.
    const fetched = [];
    const soldQueries = queries.filter(({ query }) => !isFresh(mercariSoldKey(query)));
    const sold = sale.stopped ? { found: [], failed: 0 } : await each(step, soldQueries, 'Mercari đã bán', async (query) => {
      const cells = P.parseMercariSearch(await browser.read(P.URLS.mercariSearch(query, true), { waitFor: '[data-testid="item-cell"]', scrolls: MERCARI_SCROLLS }));
      fetched.push(mercariSoldKey(query));
      return cells.map((cell) => ({ ...cell, sold: true }));
    });
    const all = [...pages, ...sold.found];
    const rate = await mercariRate(all);
    const needsRate = all.some((cell) => cell.priceCurrency !== 'JPY');
    if (needsRate && !rate) log('Mercari: không biết tỷ giá Mercari đang dùng nên bỏ các món hiện giá bằng tiền địa phương');
    const items = P.mercariItems(pages, rate);
    const soldItems = P.mercariItems(sold.found, rate, { sold: true });
    return { items, sold: soldItems, fetched, failed: sale.failed + sold.failed + (needsRate && !rate ? 1 : 0), stopped: sale.stopped || sold.stopped };
  }

  // Mercari hiện giá theo tiền nơi người dùng ở: mở một trang món để biết giá yên gốc rồi suy ra tỷ giá.
  async function mercariRate(cells) {
    const sample = cells.find((cell) => cell.priceCurrency !== 'JPY' && !cell.isShop);
    if (!sample) return null;
    try {
      const jpy = P.parseMercariItemPrice(await browser.read(`https://jp.mercari.com/item/${sample.rawId}`, { waitFor: '[data-testid="price"], [data-testid="converted-currency-section"]' }));
      return jpy ? sample.priceValue / jpy : null;
    } catch (error) {
      log(`Mercari: không đọc được tỷ giá: ${error.message}`);
      return null;
    }
  }

  async function surugaya(step) {
    if (!browser) return { items: [], sold: [], failed: 0, skipped: true };
    return split(await each(step, regionQueries('jp'), 'Surugaya', async (query) => P.parseSurugaya(await browser.read(P.URLS.surugaya(query), { waitFor: '.item_box, .search_result' }))));
  }

  async function offmall(step) {
    return split(await each(step, regionQueries('jp'), 'Off-Mall', async (query) => P.parseOffMall(await fetchText(P.URLS.offmall(query)))));
  }

  async function daangn(step) {
    return split(await each(step, regionQueries('kr'), 'Daangn', async (query) => P.parseDaangn(await fetchText(P.URLS.daangn(query)))));
  }

  async function ruten(step) {
    return split(
      await each(step, regionQueries('zh'), 'Ruten', async (query) => {
        const ids = P.parseRutenSearch(await fetchText(P.URLS.rutenSearch(query)));
        return ids.length === 0 ? [] : P.parseRutenDetails(await fetchText(P.URLS.rutenDetails(ids)));
      })
    );
  }

  async function carousell(step) {
    return split(await each(step, regionQueries('zh'), 'Carousell', async (query) => P.parseCarousell(await fetchText(P.URLS.carousell(query)))));
  }

  // Phiên đấu giá hiếm khi ghi "DX": tìm theo tên đội, bộ lọc tên vẫn loại món không phải robo.
  const auctionQueries = () => [...new Set(regionQueries('zh').map(({ query }) => query.replace(/ DX$/, '')))].map((query) => ({ query }));

  async function ytw(step) {
    return split(await each(step, auctionQueries(), 'Yahoo Đài Loan', async (query) => P.parseYahooTwSearch(await fetchText(P.URLS.yahooTw(query)), now())));
  }

  const runners = { mercari, surugaya, offmall, daangn, ruten, ytw, carousell };
  return SOURCES.filter((source) => source.enabled !== false).map((source) => ({
    ...source,
    run: (step) => runners[source.id](step || defaultStep),
  }));
}

module.exports = { createShopSources, SOURCES };
