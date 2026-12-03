'use strict';

// Danh mục Yahoo Auction: 5 series Super Sentai cần săn, tên robo hợp thể (kể cả hợp thể phụ) và
// từng mảnh (thú máy / xe) bằng tiếng Nhật kèm tên đọc cho người Việt, và các từ khoá tìm kiếm.
// Thuần dữ liệu: dùng chung cho tiến trình chính (quét) và giao diện (giải thích).
(function (root) {
  // generic: tên dễ trùng đồ khác (vd. "ティラノサウルス", "天空神" của thẻ bài / sticker) — chỉ tính khi tiêu đề có
  // tên series hoặc một từ trong hints (tên gọi riêng của món đồ chơi, vd. "飛翔変形").
  const SERIES = [
    {
      id: 'gaoranger',
      label: 'Gaoranger',
      terms: ['ガオレンジャー', '百獣戦隊'],
      intl: { kr: ['가오레인저', '가오렌쟈', '백수전대', '정글포스'], zh: ['百獸戰隊', '牙吠連者'], en: ['Gaoranger', 'Wild Force'] },
      robos: [
        ['ガオキングストライカー', 'Gao King Striker'],
        ['ガオキング', 'Gao King'],
        ['ガオマッスル', 'Gao Muscle'],
        ['ガオハンター', 'Gao Hunter'],
        ['ガオイカロス', 'Gao Icarus'],
        ['ガオケンタウロス', 'Gao Kentaurus'],
        ['ガオナイト', 'Gao Knight'],
        ['ガオゴッド', 'Gao God'],
      ],
      mechas: [
        ['ガオライオン', 'Gao Lion'],
        ['ガオイーグル', 'Gao Eagle'],
        ['ガオソーシャーク', 'Gao Sawshark'],
        ['ガオシャーク', 'Gao Shark'],
        ['ガオバイソン', 'Gao Bison'],
        ['ガオタイガー', 'Gao Tiger'],
        ['ガオエレファント', 'Gao Elephant'],
        ['ガオジラフ', 'Gao Giraffe'],
        ['ガオベアー', 'Gao Bear'],
        ['ガオポーラー', 'Gao Polar'],
        ['ガオゴリラ', 'Gao Gorilla'],
        ['ガオウルフ', 'Gao Wolf'],
        ['ガオハンマーヘッド', 'Gao Hammerhead'],
        ['ガオライノス', 'Gao Rhinos'],
        ['ガオマジロ', 'Gao Madillo'],
        ['ガオディアス', 'Gao Deers'],
        ['ガオファルコン', 'Gao Falcon'],
        ['ガオレオン', 'Gao Leon'],
        ['ガオコンドル', 'Gao Condor'],
        ['パワーアニマル', 'Power Animal', { generic: true }],
      ],
    },
    {
      id: 'hurricaneger',
      label: 'Hurricaneger',
      terms: ['ハリケンジャー', '忍風戦隊'],
      intl: { kr: ['허리케인저', '허리켄쟈', '인풍전대'], zh: ['忍風戰隊', '破裡劍者'], en: ['Hurricaneger', 'Ninja Storm'] },
      robos: [
        ['天空轟雷旋風神', 'Tenkuu Gourai Senpuujin'],
        ['天空旋風神', 'Tenkuu Senpuujin'],
        ['轟雷旋風神', 'Gourai Senpuujin'],
        ['天雷旋風神', 'Tenrai Senpuujin'],
        ['旋風神', 'Senpuujin'],
        ['轟雷神', 'Gouraijin'],
        ['天空神', 'Tenkuujin', { generic: true, hints: ['飛翔変形', 'テンクウジン'] }],
      ],
      mechas: [
        ['シノビマシン', 'Shinobi Machine'],
        ['ゴウライビートル', 'Gourai Beetle'],
        ['ゴウライスタッグ', 'Gourai Stag'],
        ['カラクリボール', 'Karakuri Ball'],
      ],
    },
    {
      id: 'abaranger',
      label: 'Abaranger',
      terms: ['アバレンジャー', '爆竜戦隊'],
      intl: { kr: ['아바레인저', '아바렌쟈', '폭룡전대', '다이노썬더'], zh: ['爆龍戰隊', '暴連者'], en: ['Abaranger', 'Dino Thunder'] },
      robos: [
        ['マックスオージャ', 'Max Ohja'],
        ['アバレンオー', 'Abarenoh'],
        ['キラーオー', 'Killernoh'],
        ['バクレンオー', 'Bakurenoh'],
      ],
      mechas: [
        ['トップゲイラー', 'Top Galer'],
        ['ステゴスリドン', 'Stegoslidon'],
        ['ディメノコドン', 'Dimenokodon'],
        ['アンキロベイルス', 'Ankylobales'],
        ['パラサロッキュ', 'Parasarokyu'],
        ['ティラノサウルス', 'Tyrannosaurus', { generic: true }],
        ['トリケラトプス', 'Triceratops', { generic: true }],
        ['プテラノドン', 'Pteranodon', { generic: true }],
        ['ブラキオサウルス', 'Brachiosaurus', { generic: true }],
        ['爆竜', 'Bakuryuu (khủng long máy)', { generic: true }],
      ],
    },
    {
      id: 'dekaranger',
      label: 'Dekaranger',
      terms: ['デカレンジャー', '特捜戦隊'],
      intl: { kr: ['데카레인저', '데카렌쟈', '특수전대'], zh: ['特搜戰隊', '刑事連者'], en: ['Dekaranger'] },
      robos: [
        ['スーパーデカレンジャーロボ', 'Super Dekaranger Robo'],
        ['デカレンジャーロボ', 'Dekaranger Robo'],
        ['デカベースロボ', 'Dekabase Robo'],
        ['デカウイングロボ', 'Dekawing Robo'],
        ['デカバイクロボ', 'Dekabike Robo'],
      ],
      mechas: [
        ['デカベースクローラー', 'Dekabase Crawler'],
        ['デカウイングキャノン', 'Dekawing Cannon'],
        ['デカウイング', 'Dekawing'],
        ['デカバイク', 'Dekabike'],
        ['パトストライカー', 'Pat Striker'],
        ['パトジャイラー', 'Pat Gyrer'],
        ['パトアーマー', 'Pat Armor'],
        ['パトレーラー', 'Pat Trailer'],
        ['パトシグナー', 'Pat Signer'],
        ['マシンハスキー', 'Machine Husky'],
        ['マシンドーベルマン', 'Machine Doberman'],
        ['デカマシン', 'Deka Machine', { generic: true }],
      ],
    },
    {
      id: 'boukenger',
      label: 'Boukenger',
      terms: ['ボウケンジャー', '轟轟戦隊'],
      intl: { kr: ['보우켄저', '보우켄쟈', '굉굉전대', '트레저포스'], zh: ['轟轟戰隊'], en: ['Boukenger', 'Operation Overdrive'] },
      robos: [
        ['アルティメットダイボウケン', 'Ultimate Dai Bouken'],
        ['スーパーダイボウケン', 'Super Dai Bouken'],
        ['ダイボウケン', 'Dai Bouken'],
        ['ダイタンケン', 'Dai Tanken'],
        ['ダイボイジャー', 'Dai Voyager'],
        ['サイレンビルダー', 'Siren Builder'],
      ],
      mechas: [
        ['ゴーゴーボイジャー', 'GoGo Voyager'],
        ['ゴーゴーダンプ', 'GoGo Dump'],
        ['ゴーゴーフォーミュラ', 'GoGo Formula'],
        ['ゴーゴージャイロ', 'GoGo Gyro'],
        ['ゴーゴーマリン', 'GoGo Marine'],
        ['ゴーゴーミキサー', 'GoGo Mixer'],
        ['ゴーゴードーザー', 'GoGo Dozer'],
        ['ゴーゴードリル', 'GoGo Drill'],
        ['ゴーゴーショベル', 'GoGo Shovel'],
        ['ゴーゴーファイヤー', 'GoGo Fire'],
        ['ゴーゴーポリス', 'GoGo Police'],
        ['ゴーゴーメディック', 'GoGo Medic'],
        ['ゴーゴービークル', 'GoGo Vehicle', { generic: true }],
      ],
    },
  ];

  // Tên robo / mảnh ở Hàn (Daangn) và Đài Loan, Hồng Kông (Ruten, Carousell), đã đối chiếu với tin đăng thật.
  // Mọi tên quy về tên tiếng Nhật gốc nên giá đã bán so được giữa các nước. Tên Latin (cột thứ 2) khớp tự động.
  const ALIASES = {
    ガオキング: ['가오킹', '牙吠王'],
    ガオマッスル: ['가오머슬', '가오 머슬'],
    ガオゴッド: ['牙吠神'],
    ガオエレファント: ['牙吠象'],
    ガオジラフ: ['吠長頸鹿', 'ガオジュラフ'],
    ガオディアス: ['吠梅花鹿'],
    ガオライノス: ['吠犀'],
    ガオマジロ: ['吠犰狳', '犰狳'],
    旋風神: ['선풍신'],
    轟雷神: ['광뢰신'],
    アバレンオー: ['아바렌오', '爆連王'],
    バクレンオー: ['바쿠렌오'],
    キラーオー: ['키라오'],
    デカレンジャーロボ: ['데카레인저로보', '데카레인저 로보', '데카렌쟈 로보', '데카렌쟈로보'],
    ダイボウケン: ['다이보우켄'],
  };

  // Mỗi series: tìm theo tên series (bản DX, hợp thể, đồ tách lẻ) và theo tên từng robo hợp thể.
  const SERIES_SUFFIXES = ['DX', '合体', '分売'];
  // Lượt quét tin đang bán chỉ dùng các từ khoá này của series: tin 分売 của bộ DX đều có trong kết quả "DX".
  const LIVE_SUFFIXES = ['DX', '合体'];
  // Robo mà mọi tin DX đều đã nằm trong kết quả tìm theo tên series (đo trên dữ liệu quét thật, 12/2026):
  // tìm riêng chỉ tốn thêm trang. Giá đã bán vẫn tìm đủ theo từng tên để có đủ mẫu giá cho từng robo.
  const LIVE_SKIP = new Set([
    'ガオキングストライカー', 'ガオナイト',
    '天空轟雷旋風神', '天空旋風神', '轟雷旋風神', '天雷旋風神',
    'マックスオージャ', 'アバレンオー', 'キラーオー',
    'デカレンジャーロボ', 'デカウイングロボ',
    'アルティメットダイボウケン', 'スーパーダイボウケン', 'ダイタンケン', 'ダイボイジャー', 'サイレンビルダー',
  ]);

  // Tên chung chung tìm kèm tên series, không thì trang kết quả toàn đồ khác trùng tên.
  const roboQuery = (series, [jp, , options]) => (options && options.generic ? `${series.terms[0]} ${jp}` : jp);

  /** Từ khoá đầy đủ: dùng cho giá đã bán (mỗi ngày một lần). */
  function searchQueries() {
    return SERIES.flatMap((series) => [
      ...SERIES_SUFFIXES.map((suffix) => ({ series: series.id, query: `${series.terms[0]} ${suffix}` })),
      ...series.robos.map((robo) => ({ series: series.id, query: roboQuery(series, robo) })),
    ]);
  }

  /** Từ khoá rút gọn cho tin đang bán (mỗi lượt quét). */
  function liveQueries() {
    return SERIES.flatMap((series) => [
      ...LIVE_SUFFIXES.map((suffix) => ({ series: series.id, query: `${series.terms[0]} ${suffix}` })),
      ...series.robos.filter(([jp]) => !LIVE_SKIP.has(jp)).map((robo) => ({ series: series.id, query: roboQuery(series, robo) })),
    ]);
  }

  const mainRobo = (series) => series.robos.find(([jp]) => ALIASES[jp]) || series.robos[0];

  /**
   * Từ khoá cho chợ ngoài Yahoo (ít hơn để lượt quét không quá lâu):
   * - jp (Mercari, Surugaya, Off-Mall): tên series + robo chính.
   * - kr (Daangn): một tên series (cách gọi bản Nhật "…렌쟈" người bán hay dùng) + tên robo chính.
   * - zh (Ruten, Carousell): tên series kèm DX + tên robo chính theo nước nếu có.
   */
  function regionQueries(region) {
    return SERIES.flatMap((series) => {
      const [jp] = mainRobo(series);
      if (region === 'jp') return [series.terms[0], jp].map((query) => ({ series: series.id, query }));
      const local = (series.intl && series.intl[region]) || [];
      const robo = (ALIASES[jp] || []).find((name) => (region === 'kr' ? /[가-힣]/ : /[一-龥]/).test(name));
      const terms = region === 'zh' ? local.slice(0, 1).map((term) => `${term} DX`) : [local[1] || local[0]].filter(Boolean);
      return [...terms, robo].filter(Boolean).map((query) => ({ series: series.id, query }));
    });
  }

  const api = { SERIES, ALIASES, searchQueries, liveQueries, regionQueries };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YahooCatalog = api;
})(globalThis);
