'use strict';

// Xuất dữ liệu ra ngoài (chuyển từ trang danh sách cũ của extension): file CSV mở bằng Excel, và báo cáo các bài
// chưa đọc được hết thông tin (mẫu nội dung trong auctionSamples) để gửi bổ sung kiểu viết cho bộ đọc. Hàm thuần.
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const core = isNode ? require('../../auction-records.js') : root.AuctionCore;
  const { typeNameOf } = isNode ? require('../../auction-history.js') : root.AuctionHistory;
  const { highestPrice, missingInfo, scrapedFacts } = core;
  const MISSING_LABELS = { link: 'link bài', content: 'chưa đọc đủ bài (Xem thêm)', deadline: 'hạn kết thúc', price: 'giá' };
  const CSV_HEADER = ['Kết thúc', 'Ước lượng', 'Giá cao nhất', 'Lượt trả giá', 'Giá khởi điểm', 'Mua ngay', 'Sản phẩm', 'Tình trạng', 'Bài', 'Người đăng', 'Nhóm', 'Link'];
  const money = new Intl.NumberFormat('vi-VN');
  const dateFormat = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const formatMoney = (value) => (Number.isFinite(value) ? `${money.format(value)} ₫` : '');

  function csvField(value) {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  const lotEntries = (record) => Object.entries(record.lots || {}).sort(([a], [b]) => Number(a) - Number(b));

  const byDeadline = (a, b) => (a.deadlineAt || Number.MAX_SAFE_INTEGER) - (b.deadlineAt || Number.MAX_SAFE_INTEGER);

  /** CSV các bài, hạn gần nhất trước (chưa rõ hạn ở cuối), có BOM để Excel đọc đúng tiếng Việt. Bài nhiều suất ghi "S1 50000; S2 30000". */
  function buildCsv(records) {
    const lines = [...records].sort(byDeadline).map((record) =>
      [
        record.deadlineAt ? dateFormat.format(record.deadlineAt) : '',
        record.deadlineApproximate ? 'có' : '',
        lotEntries(record).length ? lotEntries(record).map(([lot, info]) => `S${lot} ${info.highestBid || 0}`).join('; ') : highestPrice(record) || '',
        record.bidCount || 0,
        record.startPrice ?? '',
        record.buyNowPrice || '',
        record.product,
        record.condition,
        record.title,
        record.authorName,
        record.groupName || record.groupKey,
        record.url,
      ]
        .map(csvField)
        .join(',')
    );
    return `﻿${[CSV_HEADER.join(','), ...lines].join('\n')}`;
  }

  const HISTORY_HEADER = ['Loại', 'Nhóm hàng', 'Sản phẩm', 'Tình trạng', 'Giá cuối', 'Giá khởi điểm', 'Lượt trả giá', 'Đã chốt', 'Mua đứt', 'Kết thúc', 'Nhóm', 'Link'];
  // Chữ lấy từ bài đăng mở đầu bằng = + - @ sẽ bị Excel chạy như công thức: chèn dấu nháy để giữ là chữ.
  const plainText = (value) => String(value || '').replace(/^(?=[=+\-@])/, "'");

  /** CSV lịch sử giá để phân tích: xếp theo loại hàng rồi mới kết thúc trước. */
  function buildHistoryCsv(entries) {
    const sorted = [...entries].sort(
      (a, b) => (typeNameOf(a) || '\uffff').localeCompare(typeNameOf(b) || '\uffff', 'vi') || b.endedAt - a.endedAt
    );
    const lines = sorted.map((entry) =>
      [
        plainText(entry.category),
        plainText(typeNameOf(entry)),
        plainText(entry.product),
        plainText(entry.condition),
        entry.price,
        entry.startPrice ?? '',
        entry.bidCount ?? '',
        entry.final ? 'có' : '',
        entry.boughtOut ? 'có' : '',
        dateFormat.format(entry.endedAt),
        plainText(entry.groupName),
        entry.url,
      ]
        .map(csvField)
        .join(',')
    );
    return `\ufeff${[HISTORY_HEADER.join(','), ...lines].join('\n')}`;
  }

  function missingText(record, sample) {
    const missing = missingInfo(record).map((item) => MISSING_LABELS[item]);
    if (sample.unreadComments.length) missing.push(`${sample.unreadComments.length} comment chưa đọc được`);
    return missing.join(', ');
  }

  // Những gì đã đọc được của bài, một dòng mỗi mục.
  function sampleFacts(record, sample) {
    const facts = scrapedFacts(record, sample.text, sample.capturedAt);
    const lines = [];
    if (facts.product) lines.push(`Sản phẩm: ${facts.product}${facts.isProductProvisional ? ' (tạm đoán từ phần đầu bài)' : ''}`);
    facts.conditions.forEach((condition) => lines.push(`Tình trạng: ${condition}`));
    if (facts.lotCount > 0) lines.push(`Bài nhiều món: ${facts.lotCount} suất`);
    if (facts.deadlineAt) lines.push(`Hạn: ${facts.deadlineApproximate ? '≈ ' : ''}${dateFormat.format(facts.deadlineAt)}`);
    if (facts.startPrice != null) lines.push(`Giá khởi điểm: ${formatMoney(facts.startPrice)}`);
    if (facts.price) lines.push(`Giá hiện tại: ${formatMoney(facts.price)}${facts.bidCount ? ` (${facts.bidCount} lượt trả giá)` : ''}`);
    if (facts.buyNowPrice) lines.push(`Mua ngay: ${formatMoney(facts.buyNowPrice)}`);
    if (facts.boughtOut) lines.push('Đã có người mua đứt');
    const byline = [facts.authorName, facts.groupName].filter(Boolean).join(' · ');
    if (byline) lines.push(`Đăng bởi: ${byline}`);
    return lines;
  }

  /** Mẫu nội dung mới nhất trước. */
  const sortSamples = (samples) => Object.values(samples || {}).sort((a, b) => (b.capturedAt || 0) - (a.capturedAt || 0));

  /** Báo cáo văn bản các bài chưa đọc được: thiếu gì, đã đọc được gì, toàn văn bài và comment có số chưa hiểu. */
  function sampleReport(samples, recordsByKey) {
    return sortSamples(samples)
      .map((sample) => {
        const record = recordsByKey[sample.key] || { postId: '' };
        const unread = sample.unreadComments || [];
        const normalized = { ...sample, unreadComments: unread };
        return [
          `=== ${sample.title || '(không có tiêu đề)'}`,
          sample.url,
          `Thiếu: ${missingText(record, normalized) || 'không'}`,
          ...sampleFacts(record, normalized).map((line) => `Đọc được — ${line}`),
          `Số comment đã đọc: ${sample.commentCount}`,
          ...(sample.picked ? [`Bài chính: ${sample.picked} (${sample.postRoots} khối)`] : []),
          '--- Nội dung bài:',
          sample.text,
          ...(unread.length ? ['--- Comment có số chưa đọc được:', ...unread.map((comment) => `- ${comment}`)] : []),
        ].join('\n');
      })
      .join('\n\n');
  }

  const api = { buildCsv, buildHistoryCsv, sampleReport, sortSamples, csvField };

  if (isNode) module.exports = api;
  else root.AppExports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
