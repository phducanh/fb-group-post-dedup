'use strict';

// Đánh giá một món Yahoo Auction bằng tiếng Việt: thuộc series nào, là robo hợp thể / mảnh lẻ /
// linh kiện, tình trạng hàng, các dấu hiệu rủi ro trong tiêu đề + mô tả, và độ tin cậy người bán.
// Thuần (không mạng, không DOM): dùng chung cho tiến trình chính và giao diện.
(function (root) {
  const catalog = typeof module !== 'undefined' && module.exports ? require('./yahoo-catalog.js') : root.YahooCatalog;
  const { SERIES, ALIASES } = catalog;

  const KINDS = {
    robo: 'Robo hợp thể',
    mecha: 'Mảnh lẻ (thú máy / xe)',
    part: 'Linh kiện / tách lẻ',
    mini: 'Bản mini / lắp ráp',
    excluded: 'Không phải robo',
  };

  // Sách, đĩa, thẻ, móc khoá... có tên robo trong tiêu đề nhưng không phải đồ chơi hợp thể.
  const EXCLUDED = /絵本|ムック|図鑑|雑誌|付録|小学館|講談社|DVD|Blu-?ray|ブルーレイ|VHS|サウンドトラック|トレカ|トレーディングカード|カードダス|ダイスオー|ポスター|チャーム|キーホルダー|ストラップ|消しゴム|ケシゴム|まちぼうけ|一番くじ|Tシャツ|下敷き|ぬいぐるみ|レンジャーキー|ソフビ|パズル|お面|ちょこ|チョコ|マニュアル|ランタン|ペンダント|くっつくんです|cosplay|\bcos\b|軟膠|公仔鞋|面具|變身器|변신|코스프레|가면|스티커만|카드|만화|Voltron|戰神金剛|のまき|^\s*\d+\s*[：:.]|RS-\d+|\[(?:SR|R|N|C|UR)\]/i;
  // Thẻ bài (レンジャーズストライク, 忍札...) — trừ khi là phụ kiện kèm bộ DX.
  const CARD = /カード|レンジャーズストライク|忍札/;
  const DX_TOY = /DX|ＤＸ|超合金/;
  const MINI = /(?:^|[^A-Z])HG|ＨＧ|MEGA\s*BLOKS|メガブロック|ミニプラ|SMP|SHOKUGAN|食玩|ROBO\s*UNIVERSE|ロボユニバース|プラモデル|プラヒーロー|アクションプラデラ|超造形魂|マイティデフォルメ|MIGHTY\s*DEFORMED|Action\s*Toys|ガシャポン|ガチャ|フィギュア|キャンディトイ|ミニチュア|盒玩|扭蛋|미니프라|가샤폰|피규어/i;
  const PART = /パーツ|分売|部品|単品|武器】|武器セット|箱のみ|説明書のみ|シールのみ|武器のみ|부품|단품|개별\s*판매|零件|單售|分售|配件/;
  const TOY = /DX|超合金|合体|合體|ロボ|玩具|おもちゃ|オモチャ|バンダイ|BANDAI|萬代|機器人|합체|로봇|로보|반다이|초합금/i;
  const ROBO_HINT = /合体|合體|ロボ|합체|로봇|로보|機器人/;

  const isGeneric = (series, jp) => series.mechas.some(([name, , options]) => name === jp && options && options.generic);

  // Tên chung chung mà tiêu đề không có tên series hay từ gợi ý riêng của món đồ chơi.
  const isAmbiguous = (title, options) =>
    Boolean(options && options.generic) && !(options.hints || []).some((hint) => title.includes(hint));

  // Tên Latin so không phân biệt hoa thường, bỏ khoảng trắng ("GAOKING" = "Gao King").
  const latin = (text) => String(text).toLowerCase().replace(/[\s\-_.・]/g, '');
  const LATIN_MIN = 6;

  function hasName(title, flat, jp, vi) {
    if (title.includes(jp) || (ALIASES[jp] || []).some((alias) => title.includes(alias))) return true;
    const name = latin(String(vi).replace(/\(.*\)/, ''));
    return /^[a-z0-9]+$/.test(name) && name.length >= LATIN_MIN && flat.includes(name);
  }

  const seriesTerms = (series) => [...series.terms, ...Object.values(series.intl || {}).flat()];
  const hasTerm = (title, flat, term) => (/^[A-Za-z ]+$/.test(term) ? flat.includes(latin(term)) : title.includes(term));

  function findNames(title, series, hasSeriesTerm) {
    const flat = latin(title);
    const pick = (list, role) =>
      list
        .filter(([jp, vi, options]) => hasName(title, flat, jp, vi) && (hasSeriesTerm || !isAmbiguous(title, options)))
        .map(([jp, vi]) => ({ jp, vi, role }));
    const robos = pick(series.robos, 'robo');
    // Bỏ tên ngắn nằm trong tên dài đã khớp (旋風神 trong 轟雷旋風神).
    // Có tên robo rồi thì bỏ tên chung chung ("爆竜" trong "爆竜合体 アバレンオー").
    const mechas = pick(series.mechas, 'mecha').filter((name) => robos.length === 0 || !isGeneric(series, name.jp));
    const all = [...robos, ...mechas];
    return all.filter((name) => !all.some((other) => other !== name && other.jp.includes(name.jp)));
  }

  /**
   * Phân loại theo tiêu đề. Trả về { series, kind, names }; kind 'excluded' = bỏ qua.
   * Linh kiện / tách lẻ của robo vẫn được giữ (người dùng săn cả phần lẻ để ráp đủ bộ).
   */
  function classifyTitle(rawTitle) {
    const title = String(rawTitle || '');
    let best = null;
    SERIES.forEach((series) => {
      const flat = latin(title);
      const hasSeriesTerm = seriesTerms(series).some((term) => hasTerm(title, flat, term));
      const names = findNames(title, series, hasSeriesTerm);
      if (!hasSeriesTerm && names.length === 0) return;
      const score = names.length * 2 + (hasSeriesTerm ? 1 : 0);
      if (!best || score > best.score) best = { series: series.id, names, hasSeriesTerm, score };
    });
    if (!best) return { series: null, kind: 'excluded', names: [] };
    const { series, names } = best;
    const result = (kind) => ({ series, kind, names });
    if (EXCLUDED.test(title) || (CARD.test(title) && !DX_TOY.test(title))) return result('excluded');
    if (PART.test(title)) return result('part');
    if (MINI.test(title)) return result('mini');
    if (names.some((name) => name.role === 'robo')) return result('robo');
    if (names.length > 0) return result('mecha');
    return result(TOY.test(title) && ROBO_HINT.test(title) ? 'robo' : 'excluded');
  }

  // Chỉ săn đồ chơi dòng DX của Bandai (cả linh kiện / mảnh lẻ của bộ DX). Bỏ mini, HG, lắp ráp, và tin không ghi DX.
  // 超合金 là thương hiệu Bandai dùng cho bộ DX thời đó; 超合金魂 / GX / スーパーロボット超合金 là dòng sưu tầm người lớn, không tính.
  const DX_LINE = /DX|ＤＸ|デラックス|Deluxe|디럭스|디엑스|豪華版|(?<!S\.?H\.?)超合金(?!魂)|초합금/i;
  const NOT_DX = /超合金魂|スーパーロボット超合金|슈퍼로봇\s*초합금|(?:^|[^A-Z])GX-?\d/i;
  // Nhiều tin DX chỉ ghi tên dòng sản phẩm của bộ DX (百獣合体 ガオキング, 迅雷合体 轟雷神, 飛翔変形 天空神...).
  const DX_PRODUCT = /(?:百獣|百獣武装|忍風|迅雷|飛翔|天空|爆竜|特捜|轟轟|轟々|冒険)(?:合体|変形|武装)/;
  const isDxBandai = (title) => (DX_LINE.test(title) || DX_PRODUCT.test(title)) && !NOT_DX.test(title);

  /** Phân loại rồi chỉ giữ tin DX Bandai: đây là bộ lọc bộ quét dùng để lưu tin và mẫu giá thị trường. */
  function classifyListing(rawTitle) {
    const title = String(rawTitle || '');
    const classified = classifyTitle(title);
    if (classified.kind === 'excluded' || classified.kind === 'mini' || isDxBandai(title)) {
      return classified.kind === 'mini' ? { ...classified, kind: 'excluded' } : classified;
    }
    return { ...classified, kind: 'excluded' };
  }

  const CONDITIONS = {
    NEW: 'Mới, chưa sử dụng',
    USED10: 'Gần như mới (chưa dùng hoặc dùng rất ít)',
    USED20: 'Đã dùng, không có vết trầy/bẩn rõ',
    USED40: 'Đã dùng, hơi có trầy xước/bẩn',
    USED60: 'Đã dùng, có trầy xước/bẩn',
    USED80: 'Tình trạng tổng thể kém',
  };
  const CONDITION_NAMES = {
    未使用: 'NEW',
    新品: 'NEW',
    未使用に近い: 'USED10',
    目立った傷や汚れなし: 'USED20',
    やや傷や汚れあり: 'USED40',
    傷や汚れあり: 'USED60',
    全体的に状態が悪い: 'USED80',
  };
  // Nhãn ngắn cho dòng danh sách.
  const CONDITION_SHORT = { NEW: 'Mới', USED10: 'Như mới', USED20: 'Đẹp', USED40: 'Hơi trầy', USED60: 'Trầy, bẩn', USED80: 'Kém' };
  const CONDITION_LEVEL = { NEW: 'good', USED10: 'good', USED20: 'good', USED40: 'info', USED60: 'warn', USED80: 'bad' };

  function conditionOf(code, name) {
    const key = CONDITIONS[code] ? code : CONDITION_NAMES[String(name || '').trim()];
    if (!key) return { code: null, label: name ? `Không rõ (${name})` : 'Người bán không ghi tình trạng', short: 'Chưa rõ', level: 'warn' };
    return { code: key, label: CONDITIONS[key], short: CONDITION_SHORT[key], level: CONDITION_LEVEL[key] };
  }

  // Từ khoá trong tiêu đề / mô tả → giải thích tiếng Việt. level: bad (rủi ro cao), warn, info, good.
  const NOTES = [
    [/ジャンク/, 'Hàng junk: có thể hỏng, người bán không bảo đảm', 'bad'],
    [/破損|割れ|折れ|ヒビ|ひび/, 'Có chỗ vỡ / gãy / nứt', 'bad'],
    [/液漏れ/, 'Pin từng chảy nước (có thể hư mạch, đèn/âm thanh)', 'bad'],
    [/欠品|付属品なし|欠損/, 'Thiếu đồ / thiếu phụ kiện', 'bad'],
    [/欠け/, 'Có chỗ bị mẻ', 'warn'],
    [/箱(?:に|の)?(?:痛み|傷み|ダメージ|破れ|潰れ|つぶれ)/, 'Hộp bị móp / rách / hư', 'warn'],
    [/破れ/, 'Có chỗ bị rách', 'warn'],
    [/関節(?:が)?(?:硬い|固い)/, 'Khớp hơi cứng', 'info'],
    [/動作未確認/, 'Chưa kiểm tra hoạt động', 'warn'],
    [/現状品|現状渡し/, 'Bán nguyên trạng, không bảo đảm', 'warn'],
    [/ノークレーム|ノーリターン|NC\/NR/i, 'Không nhận khiếu nại, không trả hàng', 'warn'],
    [/黄ばみ|変色|日焼け/, 'Bị ố vàng / đổi màu', 'warn'],
    [/剥がれ|ハガレ|はがれ|メッキ落ち/, 'Bong tróc sơn / mạ / sticker', 'warn'],
    [/緩み|ゆるみ|ユルユル|ゆるゆる|ヘタリ/, 'Khớp nối bị lỏng (có thể ảnh hưởng hợp thể)', 'warn'],
    [/喫煙/, 'Nhà người bán có người hút thuốc', 'warn'],
    [/ペット/, 'Nhà người bán có nuôi thú cưng', 'info'],
    [/外観のみ/, 'Chỉ kiểm tra bề ngoài', 'warn'],
    [/箱なし|箱無し|箱無|本体のみ/, 'Không có hộp (chỉ thân đồ chơi)', 'info'],
    [/説明書なし|説明書無/, 'Không có sách hướng dẫn', 'info'],
    [/傷|キズ|スレ/, 'Có trầy xước', 'info'],
    [/汚れ|ヨゴレ/, 'Có vết bẩn', 'info'],
    [/使用感/, 'Có dấu hiệu đã dùng', 'info'],
    [/シール貼付済|シール貼り済|シール貼付け済/, 'Sticker đã dán', 'info'],
    [/当時物/, 'Hàng đời đầu (sản xuất lúc phim chiếu)', 'info'],
    [/再販|復刻/, 'Bản tái bản / phát hành lại', 'info'],
    [/海外版/, 'Bản phát hành nước ngoài', 'info'],
    [/ブラックバージョン/, 'Phiên bản màu đen (Black Version)', 'info'],
    [/未開封/, 'Chưa bóc seal', 'good'],
    [/新品/, 'Hàng mới', 'good'],
    [/美品/, 'Người bán ghi là đẹp', 'good'],
    [/完品|付属品完備|欠品なし|欠品無し/, 'Người bán ghi đủ phụ kiện', 'good'],
    [/箱付|箱あり|箱有|外箱/, 'Có hộp', 'good'],
    [/説明書付|説明書あり|説明書有/, 'Có sách hướng dẫn', 'good'],
    [/シール未使用|シール未貼/, 'Sticker chưa dán', 'good'],
    [/動作確認済|動作OK|動作品|作動確認済/i, 'Người bán đã kiểm tra hoạt động', 'good'],
    [/セット|フルセット|コンプ|揃い/, 'Bán theo bộ / set', 'good'],
    // Tin đăng ở Hàn / Đài Loan / Hồng Kông.
    [/祖國版|祖国版|KO版|(?:^|[^A-Za-z])KO(?:[^A-Za-z]|$)|山寨|仿製|仿制|翻版|盜版|짝퉁|복제품|카피/, 'Có thể là hàng nhái (KO / bootleg)', 'bad'],
    [/파손|損壞|损坏|斷裂/, 'Có chỗ vỡ / hỏng', 'bad'],
    [/누락|缺件|缺少|欠件|有缺|부속\s*없/, 'Thiếu đồ / thiếu phụ kiện', 'bad'],
    [/박스\s*없|박스X|無盒|无盒|沒盒|没盒|裸裝|裸装/i, 'Không có hộp (chỉ thân đồ chơi)', 'info'],
    [/Power\s*Rangers?|파워레인저|金剛戰士/i, 'Có ghi Power Rangers: kiểm tra là bản Nhật hay bản Mỹ/Hàn', 'info'],
    [/일판|日版|日本版|日貨/, 'Bản Nhật', 'good'],
    [/미개봉|未拆|未拆封/, 'Chưa bóc seal', 'good'],
    [/미품|S급|A급/, 'Người bán ghi là đẹp', 'good'],
    [/全新|새상품|새제품/, 'Hàng mới', 'good'],
    [/盒完整|附原裝盒|有盒|박스\s*있|박스\s*포함|풀박스|풀박/, 'Có hộp', 'good'],
  ];
  // Nhãn bị câu phủ định loại trừ: "箱なし" thì bỏ "Có hộp", "説明書なし" thì bỏ "Có sách hướng dẫn".
  const CONTRADICTS = { 'Không có hộp (chỉ thân đồ chơi)': 'Có hộp', 'Không có sách hướng dẫn': 'Có sách hướng dẫn' };

  // Bảng giải thích hạng của cửa hàng ("Ｂランク 小～中傷や使用感…") không nói về món này.
  const RANK_LEGEND = /^\s*(?:[ＳＡＢＣＤＪSABCDJ]\s*ランク|ランクの目安).*$/gm;

  /**
   * Ghi chú tình trạng. Ý tốt (mới, đủ đồ, có hộp...) chỉ lấy từ tiêu đề vì mô tả của cửa hàng hay có
   * bảng hạng chung ("新品…"); ý xấu lấy cả tiêu đề lẫn mô tả.
   */
  function notesOf(title, description = '') {
    // "欠品なし" (không thiếu đồ) là ý tốt, không được khớp thành "欠品".
    const clean = (text) => String(text || '').replace(RANK_LEGEND, '').replace(/欠品(?:なし|無し)/g, '完品');
    const titleText = clean(title);
    const allText = `${titleText}\n${clean(description)}`;
    const labels = NOTES.filter(([pattern, , level]) => pattern.test(level === 'good' ? titleText : allText)).map(([, label, level]) => ({ label, level }));
    const dropped = new Set(labels.map((note) => CONTRADICTS[note.label]).filter(Boolean));
    return labels.filter((note) => !dropped.has(note.label));
  }

  const PREFECTURES = [
    '', 'Hokkaido', 'Aomori', 'Iwate', 'Miyagi', 'Akita', 'Yamagata', 'Fukushima', 'Ibaraki', 'Tochigi', 'Gunma',
    'Saitama', 'Chiba', 'Tokyo', 'Kanagawa', 'Niigata', 'Toyama', 'Ishikawa', 'Fukui', 'Yamanashi', 'Nagano',
    'Gifu', 'Shizuoka', 'Aichi', 'Mie', 'Shiga', 'Kyoto', 'Osaka', 'Hyogo', 'Nara', 'Wakayama', 'Tottori',
    'Shimane', 'Okayama', 'Hiroshima', 'Yamaguchi', 'Tokushima', 'Kagawa', 'Ehime', 'Kochi', 'Fukuoka', 'Saga',
    'Nagasaki', 'Kumamoto', 'Oita', 'Miyazaki', 'Kagoshima', 'Okinawa',
  ];
  const TRUSTED_RATE = 99;
  const TRUSTED_COUNT = 100;
  const OK_RATE = 97;
  const OK_COUNT = 20;

  function parseRate(value) {
    const rate = Number.parseFloat(String(value === undefined || value === null ? '' : value).replace('%', ''));
    return Number.isFinite(rate) ? rate : null;
  }

  /** Người bán: { verdict: good|ok|warn, label, lines[] } bằng tiếng Việt. */
  function sellerOf(seller) {
    const info = seller || {};
    const rate = parseRate(info.goodRate);
    const total = Number.isFinite(info.total) ? info.total : null;
    const lines = [info.isStore ? 'Cửa hàng (store) trên Yahoo' : 'Người bán cá nhân'];
    if (rate !== null) {
      const counts = total === null ? '' : ` · ${total.toLocaleString('vi-VN')} đánh giá${Number.isFinite(info.bad) ? `, ${info.bad} xấu` : ''}`;
      lines.push(`${rate}% đánh giá tốt${counts}`);
    } else lines.push('Chưa đọc được điểm đánh giá');
    const place = PREFECTURES[Number(info.prefCode)] || info.prefecture;
    if (place) lines.push(`Gửi hàng từ: ${place}${info.prefecture && place !== info.prefecture ? ` (${info.prefecture})` : ''}`);
    if (info.isExcellent) lines.push('Được Yahoo xếp hạng người bán xuất sắc');
    if (info.isVerified) lines.push('Đã xác minh danh tính');
    if (info.isSpeedShipping) lines.push('Thường gửi hàng nhanh');

    let verdict = 'warn';
    if (rate !== null && rate >= TRUSTED_RATE && (total === null || total >= TRUSTED_COUNT)) verdict = total === null ? 'ok' : 'good';
    else if (rate !== null && rate >= OK_RATE && (total === null || total >= OK_COUNT)) verdict = 'ok';
    const LABELS = { good: 'Uy tín', ok: 'Khá', warn: 'Cẩn thận' };
    return { verdict, label: LABELS[verdict], lines };
  }

  /** Cảnh báo về cách bán (không phải tình trạng hàng). */
  function listingNotes(item) {
    const notes = [];
    if (item.bidderRestricted) notes.push({ label: 'Người bán hạn chế người đấu ít đánh giá: bid qua dịch vụ mua hộ có thể bị huỷ', level: 'warn' });
    if (item.returnable === false) notes.push({ label: 'Không nhận trả hàng', level: 'info' });
    if (item.shipScheduleName) notes.push({ label: `Thời gian gửi: ${shipScheduleVi(item.shipScheduleName)}`, level: 'info' });
    return notes;
  }

  function shipScheduleVi(text) {
    return String(text)
      .replace(/支払い手続きから/, 'sau khi thanh toán ')
      .replace(/(\d+)～(\d+)日で発送/, '$1–$2 ngày thì gửi')
      .replace(/(\d+)日で発送/, '$1 ngày thì gửi');
  }

  function seriesLabel(id) {
    const series = SERIES.find((item) => item.id === id);
    return series ? series.label : '';
  }

  /** Tên tiếng Việt ngắn gọn: "Gao King + Gao Muscle · Robo hợp thể · Gaoranger". */
  function headingOf(item) {
    const names = (item.names || []).map((name) => name.vi);
    const shown = names.slice(0, 3).join(' + ') + (names.length > 3 ? ` +${names.length - 3}` : '');
    const kind = KINDS[item.kind] || '';
    return { name: shown || `Đồ chơi ${seriesLabel(item.series)}`, kind, series: seriesLabel(item.series) };
  }

  // Người bán và cách mua ở các chợ ngoài Yahoo (app không đọc điểm đánh giá ở đó).
  const SHOPS = {
    mercari: { verdict: 'ok', label: 'Xem trên trang', lines: ['Người bán trên Mercari (Nhật)', 'App chưa đọc điểm đánh giá: mở trang để xem'], buy: ['Mua hộ qua Buyee (có sẵn nút "Mua qua Buyee"), rồi gửi về kho AK Express', 'info'] },
    surugaya: { verdict: 'good', label: 'Chuỗi cửa hàng', lines: ['駿河屋 (Surugaya): chuỗi cửa hàng đồ cũ lớn ở Nhật', 'Hàng do cửa hàng kiểm và xếp tình trạng'], buy: ['Mua qua dịch vụ mua hộ ở Nhật, rồi gửi về kho AK Express', 'info'] },
    offmall: { verdict: 'good', label: 'Chuỗi cửa hàng', lines: ['Hard Off (Off-Mall): chuỗi cửa hàng đồ cũ lớn ở Nhật', 'Hạng tình trạng S–D do cửa hàng chấm'], buy: ['Off-Mall chỉ gửi trong Nhật: mua qua dịch vụ mua hộ, rồi gửi về kho AK Express', 'info'] },
    daangn: { verdict: 'warn', label: 'Cá nhân', lines: ['Người bán cá nhân trên Daangn (Hàn)'], buy: ['Daangn chủ yếu giao tay trong khu phố: hỏi người bán có gửi 택배 tới kho mua hộ ở Hàn không', 'warn'] },
    ruten: { verdict: 'warn', label: 'Cá nhân', lines: ['Người bán trên Ruten (Đài Loan)', 'App chưa đọc điểm đánh giá: mở trang để xem'], buy: ['Thường phải mua qua dịch vụ mua hộ ở Đài Loan', 'info'] },
    ytw: { verdict: 'warn', label: 'Xem trên trang', lines: ['Người bán trên Yahoo拍賣 (Đài Loan), hàng đấu giá', 'App chưa đọc điểm đánh giá: mở trang để xem'], buy: ['Đấu giá bằng tài khoản Đài Loan: thường phải nhờ dịch vụ mua hộ đặt bid', 'warn'] },
    carousell: { verdict: 'warn', label: 'Cá nhân', lines: ['Người bán cá nhân trên Carousell (Hồng Kông)'], buy: ['Nhiều người bán chỉ giao tay (交收): hỏi có gửi 順豐 / 郵寄 tới kho mua hộ không', 'warn'] },
  };
  const COUNTRY_CONDITION = { '中古': 'Đồ đã dùng (cửa hàng không ghi mức)', '중고': 'Đồ đã dùng (người bán không ghi mức)' };

  function shopSellerOf(item) {
    const shop = SHOPS[item.source];
    const name = item.seller && item.seller.name ? [`Tên người bán: ${item.seller.name}`] : [];
    return { verdict: shop.verdict, label: shop.label, lines: [...shop.lines, ...(shop.verdict === 'good' ? [] : name)] };
  }

  /** Gói mọi đánh giá cho giao diện. */
  function assess(item) {
    const shop = SHOPS[item.source];
    const known = COUNTRY_CONDITION[item.conditionName];
    const condition = !item.condition && known ? { code: null, label: known, short: 'Đã dùng', level: 'info' } : conditionOf(item.condition, item.conditionName);
    const notes = notesOf(item.title, item.description);
    const risky = notes.filter((note) => note.level === 'bad').length;
    return {
      heading: headingOf(item),
      condition,
      notes,
      listing: shop ? [{ label: shop.buy[0], level: shop.buy[1] }] : listingNotes(item),
      seller: shop ? shopSellerOf(item) : sellerOf(item.seller),
      risky,
    };
  }

  const api = { KINDS, classifyTitle, classifyListing, isDxBandai, conditionOf, notesOf, sellerOf, listingNotes, headingOf, seriesLabel, assess };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YahooAssess = api;
})(globalThis);
