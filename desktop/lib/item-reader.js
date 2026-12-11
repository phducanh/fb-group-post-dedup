'use strict';

// Đọc lại đúng một món theo yêu cầu của người dùng (mở món, theo dõi, cập nhật). Trả về hàm
// (món cũ) => món mới, để người gọi áp lên bản đang lưu mới nhất.
const { parseItem } = require('./yahoo-parse.js');
const P = require('./shop-parse.js');
const I = require('./item-parse.js');

/** Gộp trang món Yahoo Nhật vào món đang có: ship / người bán của trang tìm kiếm giữ lại nếu trang món không ghi. */
function mergeDetail(previous, detail, at) {
  const { shippingJpy, seller, ...rest } = detail;
  return {
    ...previous,
    ...rest,
    shippingJpy: Number.isFinite(shippingJpy) ? shippingJpy : previous.shippingJpy,
    seller: { ...previous.seller, ...seller },
    ended: rest.status !== '' && rest.status !== 'open',
    detailAt: at,
    // Đã đọc đủ ảnh từ trang món: lượt quét sau không đọc lại chỉ để lấy ảnh.
    photosAt: at,
  };
}

const patch = (found, at) => (previous) => ({
  ...previous,
  ...found,
  ...(found.images ? { photosAt: at } : {}),
  ...(found.ended ? { endTime: previous.endTime && previous.endTime <= at ? previous.endTime : at } : {}),
  detailAt: at,
});

const unsupported = (message) => Object.assign(new Error(message), { code: 'UNSUPPORTED' });
const rawIdOf = (item) => String(item.id).slice(String(item.id).indexOf(':') + 1);

function createItemReader({ fetchText, browser, isScanning = () => false, now = Date.now }) {
  // Chỉ có một cửa sổ trình duyệt: các lượt đọc qua nó phải lần lượt, không đóng cửa sổ của nhau.
  let browserQueue = Promise.resolve();
  const inBrowser = (task) => {
    const result = browserQueue.then(task);
    browserQueue = result.catch(() => {});
    return result;
  };
  const readers = {
    yahoo: async (item) => {
      const detail = parseItem(await fetchText(item.url));
      return (previous) => mergeDetail(previous, detail, now());
    },
    ytw: async (item) => patch(I.parseYahooTwItem(await fetchText(item.url), now()), now()),
    daangn: async (item) => patch(I.parseDaangnItem(await fetchText(item.url)), now()),
    offmall: async (item) => patch(I.parseOffMallItem(await fetchText(item.url)), now()),
    mercari: async (item) => {
      if (!browser) throw unsupported('Mercari chỉ đọc được trên app máy tính');
      // Cửa sổ trình duyệt dùng chung với lượt quét: không giành giữa chừng.
      if (isScanning()) throw unsupported('Đang quét: đợi quét xong rồi đọc món Mercari');
      return inBrowser(async () => {
        try {
          const html = await browser.read(item.url, { waitFor: '[data-testid="price"]' });
          const price = P.parseMercariItemPrice(html);
          return patch({ ...I.parseMercariItem(html, rawIdOf(item)), ...(price ? { price } : {}) }, now());
        } finally {
          if (browser.close) browser.close();
        }
      });
    },
    // Ruten: API công khai chỉ cho giá, còn hàng và một ảnh; trang món chặn đọc tự động.
    ruten: async (item) => {
      const text = await fetchText(P.URLS.rutenDetails([rawIdOf(item)]));
      const found = P.parseRutenDetails(text)[0];
      return patch(found ? { price: found.price, ended: false } : { ended: true }, now());
    },
  };

  /** Món Yahoo Nhật không có `source`. Chợ không đọc được trang món thì ném lỗi mã UNSUPPORTED. */
  async function read(item) {
    const reader = readers[item.source || 'yahoo'];
    if (!reader) throw unsupported('Chợ này chặn đọc trang món: mở trang để xem');
    return reader(item);
  }

  return { read };
}

module.exports = { createItemReader, mergeDetail };
