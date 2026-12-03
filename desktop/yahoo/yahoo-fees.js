'use strict';

// Ước tính tổng chi phí một món Yahoo Auction về tới địa chỉ người dùng ở Việt Nam theo đường đi thật:
// mua qua Buyee (giá + ship người bán → kho Buyee + phí dịch vụ Buyee + phí thanh toán) → gửi từ kho Buyee
// sang kho AK Express ở Nhật → AK Express bay về Việt Nam và giao nội địa.
//
// Cước AK Express (bảng giá áp dụng từ 22/08/2026):
// - Cước bay tính theo cân THỰC TẾ: tiết kiệm 149k/kg; bay nhanh 170k/kg (1–20 kg), 165k/kg (trên 20 kg).
// - Kiện dưới 1 kg làm tròn thành 1 kg.
// - Hàng cồng kềnh (cân thể tích = Dài × Rộng × Cao / 6000 > cân thực tế): cộng phụ trội kích thước
//   = (cân thể tích − cân thực tế) × 75k/kg.
// - Cước nội địa VN theo cân tính cước (lớn hơn giữa thực tế và thể tích): 1–5 kg 51k, từ kg thứ 6 +10k/kg.
// - Phụ phí hàng hoá (theo chiếc), gia cố chống sốc (70k/thùng nếu yêu cầu), phí gom hàng ở Nhật: tuỳ đơn.
// Ví dụ báo giá của AK: 1,3 kg thực, 2,3 kg thể tích → 193.700 + 75.000 + 51.000 = 319.700 ₫.
(function (root) {
  const AIR_ECONOMY = 'economy';
  const AIR_EXPRESS = 'express';
  const VOLUME_DIVISOR = 6000;
  const MIN_CHARGE_KG = 1;
  const EXPRESS_BULK_FROM_KG = 20;

  // Kiện hàng ước tính theo loại món (cả hộp): cân thực tế kg và kích thước cm.
  const DEFAULT_PACKAGES = Object.freeze({
    robo: Object.freeze({ kg: 1.5, l: 40, w: 30, h: 12 }),
    mecha: Object.freeze({ kg: 0.5, l: 25, w: 20, h: 10 }),
    part: Object.freeze({ kg: 0.2, l: 15, w: 10, h: 5 }),
    mini: Object.freeze({ kg: 0.3, l: 20, w: 15, h: 8 }),
  });

  const DEFAULT_FEES = Object.freeze({
    // Buyee + tỷ giá: người dùng cần kiểm tra lại theo tài khoản Buyee / thẻ của mình.
    rateVndPerJpy: 175,
    buyeeServiceJpy: 300,
    paymentFeePct: 0,
    fallbackDomesticJpy: 1200,
    buyeeToAkJpy: 1000,
    // AK Express: theo bảng giá AK Express.
    airService: AIR_ECONOMY,
    airEconomyPerKgVnd: 149000,
    airExpressPerKgVnd: 170000,
    airExpressBulkPerKgVnd: 165000,
    bulkyPerKgVnd: 75000,
    domesticBaseVnd: 51000,
    domesticBaseKg: 5,
    domesticExtraPerKgVnd: 10000,
    consolidationVnd: 0,
    goodsSurchargeVnd: 0,
    shockProofVnd: 0,
    importTaxPct: 0,
    packages: DEFAULT_PACKAGES,
  });

  const LIMITS = {
    rateVndPerJpy: [1, 1000],
    buyeeServiceJpy: [0, 100000],
    paymentFeePct: [0, 50],
    fallbackDomesticJpy: [0, 100000],
    buyeeToAkJpy: [0, 100000],
    airEconomyPerKgVnd: [0, 10000000],
    airExpressPerKgVnd: [0, 10000000],
    airExpressBulkPerKgVnd: [0, 10000000],
    bulkyPerKgVnd: [0, 10000000],
    domesticBaseVnd: [0, 10000000],
    domesticBaseKg: [0, 100],
    domesticExtraPerKgVnd: [0, 10000000],
    consolidationVnd: [0, 10000000],
    goodsSurchargeVnd: [0, 10000000],
    shockProofVnd: [0, 10000000],
    importTaxPct: [0, 100],
  };
  const PACKAGE_LIMITS = { kg: [0.01, 100], l: [1, 300], w: [1, 300], h: [1, 300] };

  function toNumber(value) {
    if (value === null || value === undefined) return NaN;
    if (typeof value === 'number') return value;
    const text = String(value).replace(/[^\d.,-]/g, '').replace(',', '.');
    return text === '' ? NaN : Number(text);
  }

  function clampNumber(value, [min, max], fallback) {
    const number = toNumber(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function readPackage(stored, fallback) {
    const source = stored && typeof stored === 'object' ? stored : {};
    return Object.fromEntries(Object.keys(PACKAGE_LIMITS).map((key) => [key, clampNumber(source[key], PACKAGE_LIMITS[key], fallback[key])]));
  }

  /** Đọc cài đặt phí đã lưu; giá trị hỏng / thiếu thì dùng mặc định. Không sửa đối tượng truyền vào. */
  function readFees(stored) {
    const source = stored && typeof stored === 'object' ? stored : {};
    const numbers = Object.fromEntries(Object.keys(LIMITS).map((key) => [key, clampNumber(source[key], LIMITS[key], DEFAULT_FEES[key])]));
    const packagesIn = source.packages && typeof source.packages === 'object' ? source.packages : {};
    const packages = Object.fromEntries(Object.keys(DEFAULT_PACKAGES).map((kind) => [kind, readPackage(packagesIn[kind], DEFAULT_PACKAGES[kind])]));
    const airService = source.airService === AIR_EXPRESS ? AIR_EXPRESS : AIR_ECONOMY;
    return { ...numbers, airService, packages, isCustom: source.savedAt !== undefined };
  }

  const roundUpTenth = (kg) => Math.ceil(kg * 10 - 1e-9) / 10;
  const roundVnd = (value) => Math.round(value / 1000) * 1000;

  /** Kiện của món: kích thước người dùng nhập cho món này, không có thì theo loại món. */
  function packageFor(item, fees, override) {
    const base = fees.packages[item.kind] || fees.packages.robo;
    return override ? readPackage(override, base) : base;
  }

  /**
   * Cước AK Express cho một kiện { kg, l, w, h }: cân thực tế (làm tròn lên 0,1 kg, tối thiểu 1 kg),
   * cân thể tích, cước bay, phụ trội cồng kềnh, cước nội địa.
   */
  function akShipping(pkg, fees) {
    const actualKg = Math.max(MIN_CHARGE_KG, roundUpTenth(pkg.kg));
    const volumeKg = roundUpTenth((pkg.l * pkg.w * pkg.h) / VOLUME_DIVISOR);
    const bulky = volumeKg > actualKg;
    const chargeKg = Math.max(actualKg, volumeKg);
    const express = fees.airService === AIR_EXPRESS;
    const airRate = express ? (actualKg > EXPRESS_BULK_FROM_KG ? fees.airExpressBulkPerKgVnd : fees.airExpressPerKgVnd) : fees.airEconomyPerKgVnd;
    const extraKg = Math.max(0, Math.ceil(chargeKg - fees.domesticBaseKg - 1e-9));
    return {
      actualKg,
      volumeKg,
      chargeKg,
      bulky,
      airRate,
      airVnd: actualKg * airRate,
      bulkyVnd: bulky ? (volumeKg - actualKg) * fees.bulkyPerKgVnd : 0,
      domesticVnd: fees.domesticBaseVnd + extraKg * fees.domesticExtraPerKgVnd,
    };
  }

  const kgText = (kg) => kg.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const kText = (vnd) => `${Math.round(vnd / 1000).toLocaleString('vi-VN')}k`;

  function buyeeLines(item, fees, price) {
    const shipKnown = Number.isFinite(item.shippingJpy);
    const domestic = shipKnown ? item.shippingJpy : fees.fallbackDomesticJpy;
    const lines = [
      { label: 'Giá món', jpy: price },
      { label: shipKnown ? 'Ship người bán → kho Buyee (người bán ghi)' : 'Ship người bán → kho Buyee (ước tính, người bán chưa ghi)', jpy: domestic, estimated: !shipKnown },
      { label: 'Phí dịch vụ Buyee', jpy: fees.buyeeServiceJpy },
    ];
    const subtotal = price + domestic + fees.buyeeServiceJpy;
    if (fees.paymentFeePct > 0) lines.push({ label: `Phí thanh toán / đổi ngoại tệ ${fees.paymentFeePct}%`, jpy: (subtotal * fees.paymentFeePct) / 100 });
    lines.push({ label: 'Ship kho Buyee → kho AK Express (Nhật, ước tính)', jpy: fees.buyeeToAkJpy, estimated: true });
    return lines.map((line) => ({ ...line, group: 'buyee', vnd: line.jpy * fees.rateVndPerJpy }));
  }

  function akLines(ship, fees, pkgIsGuess) {
    const service = fees.airService === AIR_EXPRESS ? 'bay nhanh' : 'bay tiết kiệm';
    const lines = [];
    if (fees.consolidationVnd > 0) lines.push({ label: 'Phí gom hàng tại Nhật', vnd: fees.consolidationVnd });
    lines.push({ label: `Cước ${service}: ${kgText(ship.actualKg)} kg × ${kText(ship.airRate)}`, vnd: ship.airVnd, estimated: pkgIsGuess });
    if (ship.bulky) lines.push({ label: `Phụ trội kích thước: (${kgText(ship.volumeKg)} − ${kgText(ship.actualKg)}) kg × ${kText(fees.bulkyPerKgVnd)}`, vnd: ship.bulkyVnd, estimated: pkgIsGuess });
    lines.push({ label: `Cước nội địa VN (${kgText(ship.chargeKg)} kg)`, vnd: ship.domesticVnd, estimated: pkgIsGuess });
    if (fees.goodsSurchargeVnd > 0) lines.push({ label: 'Phụ phí hàng hoá', vnd: fees.goodsSurchargeVnd });
    if (fees.shockProofVnd > 0) lines.push({ label: 'Gia cố chống sốc', vnd: fees.shockProofVnd });
    return lines.map((line) => ({ ...line, group: 'ak' }));
  }

  /**
   * Ước tính chi phí. bidJpy: giá định trả (mặc định giá hiện tại). pkg: kiện { kg, l, w, h } người dùng
   * nhập cho món này (không có thì ước theo loại món). Trả về các dòng chi tiết tiếng Việt và tổng VND.
   */
  function estimate(item, fees, bidJpy, pkg) {
    const price = Number.isFinite(bidJpy) ? bidJpy : Number(item.price) || 0;
    const parcel = packageFor(item, fees, pkg);
    const ship = akShipping(parcel, fees);
    const lines = [...buyeeLines(item, fees, price), ...akLines(ship, fees, !pkg)];
    if (fees.importTaxPct > 0) lines.push({ label: `Thuế / phí nhập khẩu ${fees.importTaxPct}%`, vnd: (price * fees.rateVndPerJpy * fees.importTaxPct) / 100, estimated: true, group: 'tax' });
    const jpyTotal = lines.filter((line) => line.group === 'buyee').reduce((sum, line) => sum + line.jpy, 0);
    const totalVnd = roundVnd(lines.reduce((sum, line) => sum + line.vnd, 0));
    const akVnd = lines.filter((line) => line.group === 'ak').reduce((sum, line) => sum + line.vnd, 0);
    return { price, jpyTotal: Math.round(jpyTotal), akVnd: Math.round(akVnd), totalVnd, lines, parcel, ship };
  }

  const api = { DEFAULT_FEES, DEFAULT_PACKAGES, LIMITS, PACKAGE_LIMITS, AIR_ECONOMY, AIR_EXPRESS, readFees, estimate, akShipping, packageFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YahooFees = api;
})(globalThis);
