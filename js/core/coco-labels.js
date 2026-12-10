// COCO-SSD の出力ラベルと日本語表示名。数値 ID の欠番には依存しない。
export const cocoLabels = Object.freeze({
  person: '人', bicycle: '自転車', car: '車', motorcycle: 'バイク', airplane: '飛行機',
  bus: 'バス', train: '列車', truck: 'トラック', boat: '船',
  'traffic light': '信号機', 'fire hydrant': '消火栓', 'stop sign': '停止標識',
  'parking meter': 'パーキングメーター', bench: 'ベンチ',
  bird: '鳥', cat: '猫', dog: '犬', horse: '馬', sheep: '羊', cow: '牛',
  elephant: 'ゾウ', bear: 'クマ', zebra: 'シマウマ', giraffe: 'キリン',
  backpack: 'リュック', umbrella: '傘', handbag: 'ハンドバッグ', tie: 'ネクタイ',
  suitcase: 'スーツケース', frisbee: 'フリスビー', skis: 'スキー板',
  snowboard: 'スノーボード', 'sports ball': '競技用ボール', kite: 'たこ',
  'baseball bat': '野球バット', 'baseball glove': '野球グローブ', skateboard: 'スケートボード',
  surfboard: 'サーフボード', 'tennis racket': 'テニスラケット',
  bottle: 'ボトル', 'wine glass': 'ワイングラス', cup: 'カップ', fork: 'フォーク',
  knife: 'ナイフ', spoon: 'スプーン', bowl: 'ボウル', banana: 'バナナ',
  apple: 'リンゴ', sandwich: 'サンドイッチ', orange: 'オレンジ', broccoli: 'ブロッコリー',
  carrot: 'ニンジン', 'hot dog': 'ホットドッグ', pizza: 'ピザ', donut: 'ドーナツ',
  cake: 'ケーキ', chair: '椅子', couch: 'ソファ', 'potted plant': '鉢植え',
  bed: 'ベッド', 'dining table': '食卓', toilet: '便器', tv: 'テレビ',
  laptop: 'ノートパソコン', mouse: 'マウス', remote: 'リモコン', keyboard: 'キーボード',
  'cell phone': '携帯電話', microwave: '電子レンジ', oven: 'オーブン', toaster: 'トースター',
  sink: '流し台', refrigerator: '冷蔵庫', book: '本', clock: '時計', vase: '花瓶',
  scissors: 'はさみ', 'teddy bear': 'クマのぬいぐるみ', 'hair drier': 'ヘアドライヤー',
  toothbrush: '歯ブラシ'
});

// COCO のカテゴリ ID。削除されたカテゴリの位置を保持する。
const categoryIds = [
  1,2,3,4,5,6,7,8,9,10,11,13,14,15,16,17,18,19,20,21,22,23,24,25,
  27,28,31,32,33,34,35,36,37,38,39,40,41,42,43,44,46,47,48,49,50,51,
  52,53,54,55,56,57,58,59,60,61,62,63,64,65,67,70,72,73,74,75,76,77,
  78,79,80,81,82,84,85,86,87,88,89,90
];
export const cocoById = new Map(categoryIds.map((id, index) => [id, Object.keys(cocoLabels)[index]]));
