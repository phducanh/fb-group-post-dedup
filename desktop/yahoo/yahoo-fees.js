'use strict';

// Ước tính tổng chi phí một món Yahoo Auction về tới địa chỉ người dùng ở Việt Nam, theo công thức
// của bidbot (skill "săn deal đấu giá"): giá + ship nội địa Nhật + phí dịch vụ mua hộ + ship quốc tế
// về VN + thuế/phí nhập khẩu + phí chuyển đổi ngoại tệ + phí giao tới địa chỉ. Các mức phí do người
// dùng chỉnh trong app (khoá `yahooFees`); con số nào là ước đoán thì đánh dấu `estimated`.
(function (root) {
  // Mặc định chỉ để app chạy được ngay: người dùng cần chỉnh theo bảng phí dịch vụ mua hộ của mình.
  const DEFAULT_FEES = Object.freeze({
    rateVndPerJpy: 175,
    serviceFeeJpy: 300,
    paymentFeePct: 0,
    fallbackDomesticJpy: 1200,
    intlPerKgVnd: 250000,
    minWeightKg: 0.5,
    weightKg: Object.freeze({ robo: 1.5, mecha: 0.6, part: 0.3, mini: 0.4, excluded: 0.5 }),
    importTaxPct: 0,
    localDeliveryVnd: 30000,
  });
  const LIMITS = {
    rateVndPerJpy: [1, 1000],
    serviceFeeJpy: [0, 100000],
    paymentFeePct: [0, 50],
    fallbackDomesticJpy: [0, 100000],
    intlPerKgVnd: [0, 10000000],
    minWeightKg: [0, 50],
    importTaxPct: [0, 100],
    localDeliveryVnd: [0, 10000000],
  };
  const WEIGHT_LIMIT = [0.05, 50];

  function clampNumber(value, [min, max], fallback) {
    const text = typeof value === 'string' ? value.replace(/[^\d.,-]/g, '').replace(',', '.') : null;
    if (text === '' || value === null || value === undefined) return fallback;
    const number = text === null ? Number(value) : Number(text);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  /** Đọc cài đặt phí đã lưu, giá trị hỏng / thiếu thì dùng mặc định. Không sửa đối tượng truyền vào. */
  function readFees(stored) {
    const source = stored && typeof stored === 'object' ? stored : {};
    const numbers = Object.fromEntries(Object.keys(LIMITS).map((key) => [key, clampNumber(source[key], LIMITS[key], DEFAULT_FEES[key])]));
    const weights = source.weightKg && typeof source.weightKg === 'object' ? source.weightKg : {};
    const weightKg = Object.fromEntries(Object.keys(DEFAULT_FEES.weightKg).map((kind) => [kind, clampNumber(weights[kind], WEIGHT_LIMIT, DEFAULT_FEES.weightKg[kind])]));
    return { ...numbers, weightKg, isCustom: source.savedAt !== undefined };
  }

  const roundVnd = (value) => Math.round(value / 1000) * 1000;

  /**
   * Ước tính chi phí. bidJpy: giá định trả (mặc định giá hiện tại). Trả về các dòng chi tiết bằng
   * tiếng Việt và tổng VND (làm tròn nghìn đồng).
   */
  function estimate(item, fees, bidJpy) {
    const price = Number.isFinite(bidJpy) ? bidJpy : Number(item.price) || 0;
    const shipKnown = Number.isFinite(item.shippingJpy);
    const domestic = shipKnown ? item.shippingJpy : fees.fallbackDomesticJpy;
    const jpySubtotal = price + domestic + fees.serviceFeeJpy;
    const paymentFeeJpy = (jpySubtotal * fees.paymentFeePct) / 100;
    const jpyTotal = jpySubtotal + paymentFeeJpy;
    const weight = Math.max(fees.minWeightKg, fees.weightKg[item.kind] || fees.weightKg.excluded);
    const intlVnd = weight * fees.intlPerKgVnd;
    const goodsVnd = price * fees.rateVndPerJpy;
    const taxVnd = (goodsVnd * fees.importTaxPct) / 100;
    const lines = [
      { label: 'Giá món', jpy: price, vnd: goodsVnd },
      { label: shipKnown ? 'Ship nội địa Nhật (người bán ghi)' : 'Ship nội địa Nhật (ước tính, người bán chưa ghi)', jpy: domestic, vnd: domestic * fees.rateVndPerJpy, estimated: !shipKnown },
      { label: 'Phí dịch vụ mua hộ', jpy: fees.serviceFeeJpy, vnd: fees.serviceFeeJpy * fees.rateVndPerJpy },
    ];
    if (paymentFeeJpy > 0) lines.push({ label: `Phí thanh toán / chuyển đổi ${fees.paymentFeePct}%`, jpy: paymentFeeJpy, vnd: paymentFeeJpy * fees.rateVndPerJpy });
    lines.push({ label: `Ship quốc tế về VN (~${weight} kg, ước tính)`, vnd: intlVnd, estimated: true });
    if (taxVnd > 0) lines.push({ label: `Thuế / phí nhập khẩu ${fees.importTaxPct}%`, vnd: taxVnd, estimated: true });
    lines.push({ label: 'Giao tới địa chỉ của bạn', vnd: fees.localDeliveryVnd });
    const totalVnd = roundVnd(jpyTotal * fees.rateVndPerJpy + intlVnd + taxVnd + fees.localDeliveryVnd);
    return { price, jpyTotal: Math.round(jpyTotal), totalVnd, lines, hasEstimates: true };
  }

  const api = { DEFAULT_FEES, LIMITS, readFees, estimate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YahooFees = api;
})(globalThis);
