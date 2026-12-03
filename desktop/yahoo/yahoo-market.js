'use strict';

// Giá thị trường trên Yahoo Auction: so món đang rao với các món giống nó ĐÃ BÁN (trang closedsearch, lấy khi
// người dùng bấm Quét). Món "giống" = cùng series, cùng loại (robo / mảnh / linh kiện / mini), cùng bộ tên robo;
// ít mẫu quá thì nới ra các món cùng robo chính. Ưu tiên mẫu cùng tình trạng (mới / đã dùng / junk) vì
// giá chênh rất xa. Bản ブラック / 限定 / まとめ売り không dùng làm mẫu.
(function (root) {
  const MIN_SAMPLES = 3;
  const OUTLIER_FACTOR = 4;
  const RECENT_SHOWN = 5;
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;
  const CLOSING_MS = 24 * HOUR_MS;
  // Giá / giá chốt thường (trung vị).
  const GREAT_RATIO = 0.7;
  const GOOD_RATIO = 0.9;
  const FAIR_RATIO = 1.15;
  // Bid tối đa để vẫn là "giá tốt".
  const TARGET_RATIO = GOOD_RATIO;
  const PRICE_STEP = 100;
  const MAX_TITLE = 90;

  const VARIANT = /ブラック|限定|まとめ|大量|クリア|メッキ|ゴールド|シルバー/i;
  const JUNK = /ジャンク|欠品|破損|難あり|訳あり|部品取り|動作未確認|現状品/;
  const SEALED = /未開封|新品|未使用/;

  const TIER_LABELS = { new: 'mới / chưa bóc', used: 'đã dùng', junk: 'junk / thiếu đồ' };
  const VERDICTS = {
    great: { label: 'Kèo ngon', level: 'good' },
    good: { label: 'Giá tốt', level: 'good' },
    fair: { label: 'Ngang thị trường', level: 'neutral' },
    high: { label: 'Đắt hơn thị trường', level: 'bad' },
    early: { label: 'Còn sớm', level: 'neutral' },
    unknown: { label: 'Chưa đủ dữ liệu', level: 'neutral' },
  };

  /** Tình trạng thô để so giá: junk / new / used. */
  function tierOf(title, condition) {
    const text = String(title || '');
    if (JUNK.test(text) || condition === 'USED80') return 'junk';
    if (condition === 'NEW' || SEALED.test(text)) return 'new';
    return 'used';
  }

  const nameSet = (names) => [...new Set((names || []).map((name) => (typeof name === 'string' ? name : name.jp)))].sort();
  const primaryName = (names) => {
    const list = names || [];
    const robo = list.find((name) => name.role === 'robo');
    const first = robo || list[0];
    return first ? (typeof first === 'string' ? first : first.jp) : '';
  };

  function exactKey(series, kind, names) {
    return `${series}|${kind}|${nameSet(names).join('+')}`;
  }
  function primaryKey(series, kind, names) {
    return `${series}|${kind}|${primaryName(names)}`;
  }

  /** Món đã bán thật: có người bid, hoặc bán giá cố định. */
  function isSold(raw) {
    return Number(raw.price) > 0 && (raw.bids > 0 || raw.isFixedPrice === true);
  }

  /** Món đã bán (đã chuẩn hoá + đã phân loại) → mẫu giá gọn để lưu, null nếu không dùng được. */
  function sampleOf(raw, classified) {
    if (!isSold(raw) || classified.kind === 'excluded' || !classified.series || classified.names.length === 0) return null;
    if (VARIANT.test(raw.title)) return null;
    return {
      id: raw.id,
      title: String(raw.title).slice(0, MAX_TITLE),
      price: raw.price,
      endTime: raw.endTime,
      tier: tierOf(raw.title, raw.condition),
      series: classified.series,
      kind: classified.kind,
      exact: exactKey(classified.series, classified.kind, classified.names),
      primary: primaryKey(classified.series, classified.kind, classified.names),
    };
  }

  function groupBy(list, key) {
    return list.reduce((map, entry) => map.set(entry[key], [...(map.get(entry[key]) || []), entry]), new Map());
  }

  /** Chỉ mục mẫu theo khoá; dựng một lần cho mỗi bản dữ liệu thị trường. */
  function buildIndex(market) {
    const samples = Object.values((market && market.samples) || {});
    return { exact: groupBy(samples, 'exact'), primary: groupBy(samples, 'primary'), size: samples.length };
  }

  function quantile(sorted, q) {
    const position = (sorted.length - 1) * q;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
  }

  function withoutOutliers(samples) {
    const prices = samples.map((sample) => sample.price).sort((a, b) => a - b);
    const median = quantile(prices, 0.5);
    return samples.filter((sample) => sample.price >= median / OUTLIER_FACTOR && sample.price <= median * OUTLIER_FACTOR);
  }

  function pickSamples(index, item) {
    const tier = tierOf(item.title, item.condition);
    const exact = index.exact.get(exactKey(item.series, item.kind, item.names)) || [];
    const primary = index.primary.get(primaryKey(item.series, item.kind, item.names)) || [];
    const sameTier = (list) => list.filter((sample) => sample.tier === tier);
    const options = [
      { samples: sameTier(exact), match: 'exact', sameTier: true },
      { samples: exact, match: 'exact', sameTier: false },
      { samples: sameTier(primary), match: 'similar', sameTier: true },
      { samples: primary, match: 'similar', sameTier: false },
    ];
    const chosen = options.find((option) => option.samples.filter((sample) => sample.id !== item.id).length >= MIN_SAMPLES);
    return chosen ? { ...chosen, samples: chosen.samples.filter((sample) => sample.id !== item.id), tier } : null;
  }

  /** Giá chốt thị trường của món: trung vị, khoảng 25–75%, số mẫu, vài món đã bán gần nhất. null nếu ít mẫu. */
  function marketFor(item, index) {
    if (!index || index.size === 0 || !item.series || !item.kind) return null;
    const picked = pickSamples(index, item);
    if (!picked) return null;
    const samples = withoutOutliers(picked.samples);
    if (samples.length < MIN_SAMPLES) return null;
    const prices = samples.map((sample) => sample.price).sort((a, b) => a - b);
    const times = samples.map((sample) => sample.endTime).filter(Number.isFinite);
    return {
      median: Math.round(quantile(prices, 0.5)),
      low: Math.round(quantile(prices, 0.25)),
      high: Math.round(quantile(prices, 0.75)),
      count: samples.length,
      match: picked.match,
      sameTier: picked.sameTier,
      tier: picked.tier,
      tierLabel: TIER_LABELS[picked.tier],
      oldest: times.length > 0 ? Math.min(...times) : null,
      recent: [...samples].sort((a, b) => (b.endTime || 0) - (a.endTime || 0)).slice(0, RECENT_SHOWN),
    };
  }

  const roundStep = (value) => Math.max(PRICE_STEP, Math.floor(value / PRICE_STEP) * PRICE_STEP);

  function verdictOf(ratio) {
    if (ratio <= GREAT_RATIO) return 'great';
    if (ratio <= GOOD_RATIO) return 'good';
    if (ratio <= FAIR_RATIO) return 'fair';
    return 'high';
  }

  /**
   * Chấm kèo: so giá có thể trả với giá chốt thường.
   * - Giá cố định / đấu giá còn ≤ 24 giờ: so giá hiện tại.
   * - Đấu giá còn lâu nhưng có "mua ngay": so giá mua ngay.
   * - Đấu giá còn lâu: giá sẽ còn lên nên chưa chấm ("Còn sớm"), chỉ gợi ý bid tối đa.
   */
  function dealOf(item, market, now) {
    if (!market) return { verdict: 'unknown', ...VERDICTS.unknown, rank: 3 };
    const left = item.endTime ? item.endTime - now : Infinity;
    const mode = item.isFixedPrice ? 'fixed' : left <= CLOSING_MS ? 'closing' : item.buyNow ? 'buynow' : 'early';
    const price = mode === 'buynow' ? item.buyNow : item.price;
    const ratio = price / market.median;
    const targetBid = roundStep(market.median * TARGET_RATIO);
    const base = { mode, price, ratio, percent: Math.round((ratio - 1) * 100), savingJpy: market.median - price, targetBid };
    if (mode === 'early') return { ...base, verdict: 'early', ...VERDICTS.early, rank: 2 };
    const verdict = verdictOf(ratio);
    return { ...base, verdict, ...VERDICTS[verdict], rank: verdict === 'great' || verdict === 'good' ? 0 : 1 };
  }

  /** Nhãn ngắn cho dòng danh sách, null nếu không đáng hiện. */
  function dealTag(deal) {
    if (deal.verdict === 'great' || deal.verdict === 'good') {
      const prefix = deal.mode === 'closing' ? 'Đang rẻ' : deal.mode === 'buynow' ? 'Mua ngay rẻ' : deal.label;
      return { text: `${prefix} −${Math.abs(deal.percent)}%`, level: deal.verdict };
    }
    if (deal.verdict === 'high') return { text: `Đắt +${deal.percent}%`, level: 'high' };
    return null;
  }

  const isDeal = (deal) => deal.verdict === 'great' || deal.verdict === 'good';
  const spanDays = (market, now) => (market && market.oldest ? Math.max(1, Math.round((now - market.oldest) / DAY_MS)) : null);

  const api = { tierOf, isSold, sampleOf, buildIndex, marketFor, dealOf, dealTag, isDeal, spanDays, exactKey, primaryKey, MIN_SAMPLES, TIER_LABELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YahooMarket = api;
})(globalThis);
