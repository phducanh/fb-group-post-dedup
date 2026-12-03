'use strict';

// Danh mục Yahoo Auction: 5 series Super Sentai cần săn, tên robo hợp thể (kể cả hợp thể phụ) và
// từng mảnh (thú máy / xe) bằng tiếng Nhật kèm tên đọc cho người Việt, và các từ khoá tìm kiếm.
// Thuần dữ liệu: dùng chung cho tiến trình chính (quét) và giao diện (giải thích).
(function (root) {
  // generic: tên mảnh dễ trùng đồ khác (vd. "ティラノサウルス") — chỉ tính khi tiêu đề có tên series.
  const SERIES = [
    {
      id: 'gaoranger',
      label: 'Gaoranger',
      terms: ['ガオレンジャー', '百獣戦隊'],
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
      robos: [
        ['天空轟雷旋風神', 'Tenkuu Gourai Senpuujin'],
        ['天空旋風神', 'Tenkuu Senpuujin'],
        ['轟雷旋風神', 'Gourai Senpuujin'],
        ['天雷旋風神', 'Tenrai Senpuujin'],
        ['旋風神', 'Senpuujin'],
        ['轟雷神', 'Gouraijin'],
        ['天空神', 'Tenkuujin'],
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

  // Mỗi series: tìm theo tên series (bản DX, hợp thể, đồ tách lẻ) và theo tên từng robo hợp thể.
  const SERIES_SUFFIXES = ['DX', '合体', '分売'];

  function searchQueries() {
    const queries = [];
    SERIES.forEach((series) => {
      SERIES_SUFFIXES.forEach((suffix) => queries.push({ series: series.id, query: `${series.terms[0]} ${suffix}` }));
      series.robos.forEach(([jp]) => queries.push({ series: series.id, query: jp }));
    });
    return queries;
  }

  const api = { SERIES, searchQueries };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YahooCatalog = api;
})(globalThis);
