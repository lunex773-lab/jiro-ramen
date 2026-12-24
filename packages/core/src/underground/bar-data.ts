// 地下のバーの材料・グラス・氷・飾り・定番のカクテル（docs/BAR_PLAN.md。2026-12-24）。
// 材料はこのファイルに 1 行足すだけで増やせる（画面・採点・酔いの計算は、すべてこの表を読む）。
// 名前は一般の呼び名だけを使う（商品名は使わない）

/** 液体の材料の種類 */
export type BarLiquidCat = 'base' | 'liqueur' | 'juice' | 'syrup' | 'mixer';
export type BarCat = BarLiquidCat | 'ice' | 'garnish' | 'glass';

export const BAR_CAT_NAME: Record<BarCat, string> = {
  base: 'ベース酒',
  liqueur: 'リキュール',
  juice: '果汁',
  syrup: 'シロップ',
  mixer: '副材料',
  ice: '氷',
  garnish: '装飾',
  glass: 'グラス',
};

/** 風味の 8 つの軸（0〜10）: 甘い・酸っぱい・苦い・果実・薬草・こく・香辛料・清涼 */
export const BAR_FLAVORS = ['sweet', 'sour', 'bitter', 'fruit', 'herb', 'rich', 'spice', 'fresh'] as const;
export type BarFlavorKey = (typeof BAR_FLAVORS)[number];
export type BarFlavor = readonly [number, number, number, number, number, number, number, number];

/** 瓶・入れ物の形（3D のモデル） */
export type BarBottle = 'tall' | 'square' | 'round' | 'slim' | 'flask' | 'can' | 'carton' | 'jug' | 'dasher' | 'egg';

export interface BarLiquid {
  id: string;
  cat: BarLiquidCat;
  name: string;
  en: string;
  /** 度数（0〜1） */
  abv: number;
  /** 液の色 */
  color: string;
  /** 混ざったときに色を引っぱる強さ（0 = 水のように色が付かない） */
  tint: number;
  /** 濁り（0 = 透きとおる、1 = 不透明） */
  cloud: number;
  /** 風味（BAR_FLAVORS の順） */
  f: BarFlavor;
  /** 炭酸 */
  fizz?: boolean;
  bottle: BarBottle;
  /** 瓶のラベル・缶の色 */
  label: string;
}

const L = (id: string, cat: BarLiquidCat, name: string, en: string, abv: number, color: string, tint: number, cloud: number, f: BarFlavor, bottle: BarBottle, label: string, fizz = false): BarLiquid => ({ id, cat, name, en, abv, color, tint, cloud, f, bottle, label, ...(fizz ? { fizz: true } : {}) });

export const BAR_LIQUIDS: readonly BarLiquid[] = [
  // ── ベース酒                                             度数  色        色の強さ 濁り  甘 酸 苦 果 草 こ 香 清
  L('gin', 'base', 'ジン', 'Gin', 0.45, '#eef6f4', 0.03, 0, [0, 0, 2, 1, 8, 1, 3, 5], 'square', '#2f6b4f'),
  L('vodka', 'base', 'ウォッカ', 'Vodka', 0.4, '#f4f8fb', 0.02, 0, [0, 0, 1, 0, 0, 1, 1, 4], 'tall', '#3c6fb0'),
  L('whiterum', 'base', 'ホワイトラム', 'White Rum', 0.4, '#f6f4ea', 0.03, 0, [3, 0, 1, 2, 1, 2, 1, 3], 'tall', '#d8d8d0'),
  L('darkrum', 'base', 'ダークラム', 'Dark Rum', 0.42, '#6b2f12', 0.5, 0, [4, 0, 2, 2, 0, 8, 4, 0], 'round', '#7a3b16'),
  L('tequila', 'base', 'テキーラ', 'Tequila', 0.4, '#f3efd8', 0.05, 0, [1, 0, 3, 1, 6, 2, 4, 3], 'square', '#4f8a3a'),
  L('bourbon', 'base', 'バーボン', 'Bourbon', 0.45, '#b0601c', 0.4, 0, [3, 0, 3, 1, 0, 8, 4, 0], 'flask', '#8a2f1a'),
  L('scotch', 'base', 'スコッチ', 'Scotch', 0.43, '#c07a26', 0.35, 0, [1, 0, 4, 1, 2, 8, 3, 0], 'round', '#c9a24a'),
  L('cognac', 'base', 'コニャック', 'Cognac', 0.4, '#a8541a', 0.4, 0, [3, 0, 2, 5, 0, 8, 2, 0], 'round', '#5a1f2b'),
  L('shochu', 'base', '麦焼酎', 'Barley Shochu', 0.25, '#f5f5ee', 0.02, 0, [1, 0, 2, 0, 1, 3, 0, 3], 'tall', '#8a6a3a'),
  L('sake', 'base', '純米酒', 'Junmai Sake', 0.16, '#f6f2dc', 0.05, 0.03, [4, 1, 0, 3, 0, 4, 0, 3], 'tall', '#b03a3a'),
  L('sparkling', 'base', 'スパークリングワイン', 'Sparkling Wine', 0.12, '#f0dc94', 0.08, 0, [2, 4, 1, 5, 0, 1, 0, 6], 'round', '#c8a640', true),
  L('spiritus', 'base', 'スピリタス', 'Rectified Spirit', 0.96, '#ffffff', 0.01, 0, [0, 0, 3, 0, 0, 0, 7, 1], 'slim', '#c02020'),
  // ── リキュール
  L('triplesec', 'liqueur', 'トリプルセック', 'Triple Sec', 0.4, '#f8f0d8', 0.05, 0, [6, 1, 2, 8, 0, 1, 1, 3], 'square', '#e07a1f'),
  L('dryverm', 'liqueur', 'ドライベルモット', 'Dry Vermouth', 0.18, '#ece6b8', 0.1, 0, [1, 1, 4, 1, 7, 1, 2, 3], 'tall', '#5f8a5a'),
  L('sweetverm', 'liqueur', 'スイートベルモット', 'Sweet Vermouth', 0.16, '#6a1c18', 0.55, 0, [6, 0, 4, 3, 6, 4, 3, 0], 'tall', '#a02a2a'),
  L('redbitter', 'liqueur', '赤いビターリキュール', 'Red Bitter', 0.25, '#d81e1e', 0.9, 0, [4, 0, 9, 3, 6, 1, 1, 1], 'tall', '#d02828'),
  L('coffeeliq', 'liqueur', 'コーヒーリキュール', 'Coffee Liqueur', 0.2, '#1c0e08', 1, 0, [8, 0, 4, 0, 0, 8, 1, 0], 'round', '#e0b030'),
  L('amaretto', 'liqueur', 'アーモンドリキュール', 'Amaretto', 0.28, '#a8581e', 0.45, 0, [8, 0, 2, 2, 0, 7, 2, 0], 'square', '#a85a20'),
  L('peach', 'liqueur', 'ピーチリキュール', 'Peach Liqueur', 0.2, '#f6d9b0', 0.12, 0, [8, 1, 0, 9, 0, 1, 0, 2], 'round', '#f09a70'),
  L('cassis', 'liqueur', 'カシスリキュール', 'Creme de Cassis', 0.15, '#8a1040', 1.9, 0.1, [8, 3, 1, 9, 0, 3, 0, 0], 'tall', '#5c1238'),
  L('melon', 'liqueur', 'メロンリキュール', 'Melon Liqueur', 0.2, '#4fce3e', 0.9, 0, [8, 0, 0, 8, 0, 0, 0, 3], 'round', '#3aa83a'),
  L('bluecuracao', 'liqueur', 'ブルーキュラソー', 'Blue Curacao', 0.24, '#0f6fe0', 3.2, 0, [6, 1, 2, 7, 0, 0, 0, 3], 'round', '#1a68c8'),
  L('violet', 'liqueur', 'すみれのリキュール', 'Violet Liqueur', 0.25, '#6a3ac8', 1.1, 0, [7, 0, 0, 2, 7, 0, 0, 2], 'slim', '#7a50c0'),
  L('lychee', 'liqueur', 'ライチリキュール', 'Lychee Liqueur', 0.24, '#f8ecec', 0.04, 0, [7, 1, 0, 9, 1, 0, 0, 4], 'round', '#e08aa8'),
  L('irishcream', 'liqueur', 'アイリッシュクリーム', 'Irish Cream', 0.17, '#cda27c', 0.7, 0.95, [8, 0, 1, 0, 0, 9, 1, 0], 'round', '#5a3a22'),
  L('cacao', 'liqueur', 'カカオリキュール', 'Creme de Cacao', 0.24, '#4a2412', 0.8, 0, [8, 0, 3, 0, 0, 8, 0, 0], 'tall', '#6a3a1a'),
  L('mintliq', 'liqueur', 'ミントリキュール', 'Creme de Menthe', 0.21, '#12a860', 1, 0, [7, 0, 0, 0, 6, 0, 1, 10], 'tall', '#189a58'),
  L('herbliq', 'liqueur', '薬草のリキュール', 'Herbal Liqueur', 0.5, '#a8c83c', 0.6, 0, [5, 0, 4, 0, 10, 2, 5, 3], 'flask', '#7a9a30'),
  L('honeyliq', 'liqueur', '蜂蜜と薬草のリキュール', 'Honey Herb Liqueur', 0.4, '#c88a28', 0.4, 0, [7, 0, 2, 0, 5, 7, 4, 0], 'flask', '#b07a20'),
  L('limoncello', 'liqueur', 'レモンリキュール', 'Limoncello', 0.3, '#f4e04a', 0.7, 0.3, [7, 4, 1, 7, 0, 0, 0, 4], 'slim', '#e8d030'),
  L('umeshu', 'liqueur', '梅酒', 'Umeshu', 0.14, '#d8962e', 0.3, 0, [7, 5, 0, 7, 0, 2, 0, 1], 'jug', '#6a8a3a'),
  L('absinthe', 'liqueur', 'アブサン', 'Absinthe', 0.68, '#b8d868', 0.5, 0.15, [1, 0, 5, 0, 10, 0, 6, 4], 'slim', '#3a7a3a'),
  // ── 果汁
  L('lemon', 'juice', 'レモン果汁', 'Lemon Juice', 0, '#f0eaa0', 0.18, 0.4, [1, 10, 1, 5, 0, 0, 0, 5], 'jug', '#f0d830'),
  L('lime', 'juice', 'ライム果汁', 'Lime Juice', 0, '#d8e8a0', 0.2, 0.4, [1, 9, 2, 5, 1, 0, 0, 6], 'jug', '#7ab830'),
  L('orange', 'juice', 'オレンジ果汁', 'Orange Juice', 0, '#f8a020', 0.55, 0.75, [6, 4, 0, 9, 0, 1, 0, 3], 'carton', '#f08a18'),
  L('grapefruit', 'juice', 'グレープフルーツ果汁', 'Grapefruit Juice', 0, '#f6e0a0', 0.24, 0.55, [3, 6, 5, 7, 0, 0, 0, 5], 'carton', '#f0a070'),
  L('pineapple', 'juice', 'パイナップル果汁', 'Pineapple Juice', 0, '#f8dc50', 0.45, 0.6, [7, 4, 0, 9, 0, 1, 0, 3], 'can', '#f0c820'),
  L('cranberry', 'juice', 'クランベリー果汁', 'Cranberry Juice', 0, '#c81830', 0.8, 0.1, [4, 6, 3, 8, 0, 0, 0, 3], 'carton', '#b01830'),
  L('tomato', 'juice', 'トマト果汁', 'Tomato Juice', 0, '#c8280e', 1, 0.95, [2, 3, 1, 3, 2, 6, 1, 1], 'can', '#c82818'),
  L('apple', 'juice', 'りんご果汁', 'Apple Juice', 0, '#e8c050', 0.3, 0.1, [7, 3, 0, 8, 0, 1, 0, 3], 'carton', '#c83030'),
  L('yuzu', 'juice', '柚子果汁', 'Yuzu Juice', 0, '#f4e078', 0.25, 0.45, [1, 9, 2, 7, 2, 0, 0, 7], 'jug', '#e8c020'),
  L('whitepeach', 'juice', '白桃の果肉ジュース', 'White Peach Puree', 0, '#f8c8b0', 0.45, 0.85, [7, 2, 0, 10, 0, 2, 0, 2], 'jug', '#f0a898'),
  L('grape', 'juice', 'ぶどう果汁', 'Grape Juice', 0, '#4a1a58', 0.9, 0.2, [8, 3, 1, 9, 0, 2, 0, 1], 'carton', '#5a2a78'),
  // ── シロップ
  L('sugar', 'syrup', 'シュガーシロップ', 'Sugar Syrup', 0, '#fbfbf4', 0.01, 0, [10, 0, 0, 0, 0, 1, 0, 0], 'slim', '#e8e8e0'),
  L('grenadine', 'syrup', 'グレナデンシロップ', 'Grenadine', 0, '#c80a28', 2.2, 0, [9, 2, 0, 6, 0, 0, 0, 0], 'slim', '#c81030'),
  L('honey', 'syrup', '蜂蜜シロップ', 'Honey Syrup', 0, '#e8a828', 0.4, 0.1, [9, 0, 0, 1, 2, 5, 0, 0], 'jug', '#e0a020'),
  L('vanilla', 'syrup', 'バニラシロップ', 'Vanilla Syrup', 0, '#f0dcb0', 0.1, 0, [9, 0, 0, 0, 0, 6, 2, 0], 'slim', '#d8c090'),
  L('gingersy', 'syrup', 'しょうがシロップ', 'Ginger Syrup', 0, '#d8a848', 0.3, 0.2, [7, 1, 0, 0, 1, 1, 9, 3], 'slim', '#b88030'),
  L('lavender', 'syrup', 'ラベンダーシロップ', 'Lavender Syrup', 0, '#a078d0', 0.8, 0, [8, 0, 0, 1, 7, 0, 0, 3], 'slim', '#8a68b8'),
  L('elder', 'syrup', 'エルダーフラワーシロップ', 'Elderflower Syrup', 0, '#f4ecb8', 0.08, 0, [8, 1, 0, 5, 5, 0, 0, 5], 'slim', '#c8d0a0'),
  L('kuromitsu', 'syrup', '黒蜜', 'Kuromitsu', 0, '#2a1408', 1.1, 0, [9, 0, 2, 0, 0, 9, 1, 0], 'jug', '#3a2010'),
  // ── 副材料
  L('soda', 'mixer', '炭酸水', 'Soda Water', 0, '#ffffff', 0, 0, [0, 0, 0, 0, 0, 0, 0, 6], 'can', '#7ab8e0', true),
  L('tonic', 'mixer', 'トニックウォーター', 'Tonic Water', 0, '#f8fbff', 0.01, 0, [4, 1, 5, 1, 1, 0, 0, 6], 'can', '#e8d040', true),
  L('gingerale', 'mixer', 'ジンジャーエール', 'Ginger Ale', 0, '#e8c070', 0.15, 0, [6, 1, 0, 0, 0, 0, 7, 5], 'can', '#3a8a4a', true),
  L('cola', 'mixer', 'コーラ', 'Cola', 0, '#2a0e06', 0.9, 0, [8, 2, 0, 0, 0, 3, 5, 3], 'can', '#c01820', true),
  L('milk', 'mixer', '牛乳', 'Milk', 0, '#fdfcf6', 0.6, 1, [2, 0, 0, 0, 0, 6, 0, 0], 'carton', '#6aa8d8'),
  L('cream', 'mixer', '生クリーム', 'Fresh Cream', 0, '#fdf6e6', 0.8, 1, [2, 0, 0, 0, 0, 10, 0, 0], 'carton', '#e0c8a0'),
  L('coconut', 'mixer', 'ココナッツミルク', 'Coconut Milk', 0, '#fbf9f2', 0.7, 1, [6, 0, 0, 5, 0, 8, 0, 0], 'can', '#7a5a3a'),
  L('eggwhite', 'mixer', '卵白', 'Egg White', 0, '#fafaf4', 0.15, 0.6, [0, 0, 0, 0, 0, 5, 0, 0], 'egg', '#f4ece0'),
  L('espresso', 'mixer', 'エスプレッソ', 'Espresso', 0, '#1a0a04', 1.3, 0.3, [0, 1, 8, 0, 0, 7, 1, 0], 'jug', '#4a2a18'),
  L('oolong', 'mixer', '烏龍茶', 'Oolong Tea', 0, '#a8621c', 0.3, 0, [0, 0, 5, 0, 5, 2, 0, 3], 'carton', '#8a5a2a'),
  L('matcha', 'mixer', '抹茶', 'Matcha', 0, '#5a8a28', 1.1, 0.9, [0, 0, 7, 0, 7, 4, 0, 3], 'jug', '#4a7a28'),
  L('bitters', 'mixer', 'ビターズ', 'Aromatic Bitters', 0.44, '#6a1e0c', 2.5, 0, [0, 0, 10, 0, 6, 2, 9, 0], 'dasher', '#f0e8d8'),
];

/** 氷。chill = 冷やす強さ（0〜1）、melt = 溶けて薄まる速さ（1 = 角氷） */
export interface BarIce {
  id: string;
  name: string;
  en: string;
  chill: number;
  melt: number;
}
export const BAR_ICES: readonly BarIce[] = [
  { id: 'none', name: '氷なし', en: 'No Ice', chill: 0, melt: 0 },
  { id: 'cube', name: '角氷', en: 'Cubed Ice', chill: 0.7, melt: 1 },
  { id: 'crushed', name: 'クラッシュアイス', en: 'Crushed Ice', chill: 1, melt: 1.9 },
  { id: 'rock', name: '大きな岩氷', en: 'Rock Ice', chill: 0.6, melt: 0.55 },
  { id: 'sphere', name: '丸氷', en: 'Ice Sphere', chill: 0.55, melt: 0.45 },
];

/** グラス。ml = 入る量、styles = 合う作り（short = 氷なしの短い酒、rocks = 氷入りの短い酒、long = 長い酒、sparkle = 泡の酒、tropical = 南国風） */
export type BarStyle = 'short' | 'rocks' | 'long' | 'sparkle' | 'tropical';
export interface BarGlass {
  id: string;
  name: string;
  en: string;
  ml: number;
  styles: readonly BarStyle[];
}
export const BAR_GLASSES: readonly BarGlass[] = [
  { id: 'martini', name: 'カクテルグラス', en: 'Cocktail Glass', ml: 120, styles: ['short'] },
  { id: 'coupe', name: 'クープグラス', en: 'Coupe', ml: 160, styles: ['short', 'sparkle'] },
  { id: 'rocks', name: 'ロックグラス', en: 'Rocks Glass', ml: 280, styles: ['rocks'] },
  { id: 'highball', name: 'ハイボールグラス', en: 'Highball Glass', ml: 330, styles: ['long'] },
  { id: 'flute', name: 'フルートグラス', en: 'Flute', ml: 180, styles: ['sparkle'] },
  { id: 'wine', name: 'ワイングラス', en: 'Wine Glass', ml: 300, styles: ['sparkle', 'long'] },
  { id: 'hurricane', name: 'ハリケーングラス', en: 'Hurricane Glass', ml: 420, styles: ['tropical', 'long'] },
  { id: 'mug', name: '銅のマグ', en: 'Copper Mug', ml: 350, styles: ['long'] },
];

/** 飾り。rim = グラスの縁に付ける物（1 杯に 1 つまで）。likes = 引き立てる風味 */
export interface BarGarnish {
  id: string;
  name: string;
  en: string;
  rim?: boolean;
  color: string;
  likes: readonly BarFlavorKey[];
  /** 合わない風味 */
  hates?: readonly BarFlavorKey[];
  styles?: readonly BarStyle[];
}
export const BAR_GARNISHES: readonly BarGarnish[] = [
  { id: 'lemonpeel', name: 'レモンの皮', en: 'Lemon Twist', color: '#f4dc30', likes: ['sour', 'herb', 'bitter'] },
  { id: 'lime', name: 'くし切りライム', en: 'Lime Wedge', color: '#6ab830', likes: ['sour', 'fresh', 'spice'] },
  { id: 'orangeslice', name: 'オレンジの輪切り', en: 'Orange Slice', color: '#f49020', likes: ['fruit', 'bitter', 'rich'] },
  { id: 'cherry', name: '赤いチェリー', en: 'Maraschino Cherry', color: '#c01028', likes: ['sweet', 'fruit', 'rich'] },
  { id: 'olive', name: 'オリーブ', en: 'Olive', color: '#8a9a38', likes: ['herb', 'bitter'], hates: ['sweet'], styles: ['short'] },
  { id: 'mint', name: 'ミントの葉', en: 'Mint Sprig', color: '#2f9a48', likes: ['fresh', 'herb', 'sour'] },
  { id: 'pine', name: 'パイナップル', en: 'Pineapple Wedge', color: '#f4d040', likes: ['fruit', 'sweet'], styles: ['tropical', 'long'] },
  { id: 'cinnamon', name: 'シナモンスティック', en: 'Cinnamon Stick', color: '#8a4a20', likes: ['spice', 'rich'] },
  { id: 'flower', name: '食用の花', en: 'Edible Flower', color: '#a060d0', likes: ['herb', 'fruit', 'fresh'] },
  { id: 'beans', name: 'コーヒー豆', en: 'Coffee Beans', color: '#3a1c0c', likes: ['rich', 'bitter'], hates: ['sour'] },
  { id: 'goldleaf', name: '金箔', en: 'Gold Leaf', color: '#f0c850', likes: ['rich', 'fresh'], styles: ['short', 'sparkle'] },
  { id: 'saltrim', name: '塩の縁', en: 'Salt Rim', rim: true, color: '#f8f8f8', likes: ['sour', 'herb'], hates: ['rich'] },
  { id: 'sugarrim', name: '砂糖の縁', en: 'Sugar Rim', rim: true, color: '#fdfdfd', likes: ['sour', 'sweet'] },
  { id: 'cocoarim', name: 'ココアの縁', en: 'Cocoa Rim', rim: true, color: '#5a3018', likes: ['rich', 'sweet'], hates: ['sour'] },
];

/** 作り方: シェイク（振る）・ステア（混ぜる）・ビルド（グラスの中で作る）・ブレンド（ミキサー） */
export type BarTech = 'shake' | 'stir' | 'build' | 'blend';
export const BAR_TECH_NAME: Record<BarTech, string> = { shake: 'シェイク', stir: 'ステア', build: 'ビルド', blend: 'ブレンド' };

/** おまかせの気分 */
export type BarMood = 'fresh' | 'sweet' | 'dry' | 'strong';
export const BAR_MOODS: Record<BarMood, { name: string; icon: string; note: string }> = {
  fresh: { name: 'さっぱり', icon: '🍋', note: '炭酸や柑橘のすっきりした一杯' },
  sweet: { name: '甘い酒', icon: '🍑', note: '果実やクリームの甘い一杯' },
  dry: { name: '辛口', icon: '🍸', note: '酒の味を楽しむ、きりっとした一杯' },
  strong: { name: '強い酒', icon: '🔥', note: '1杯で2〜3杯分。飲みすぎに注意' },
};

/** 定番のカクテル（おまかせ注文で出る。採点の「組み合わせ」の手本にもなる） */
export interface BarClassic {
  id: string;
  name: string;
  en: string;
  /** バーテンダーの一言 */
  say: string;
  mood: BarMood;
  parts: readonly (readonly [string, number])[];
  tech: BarTech;
  ice: string;
  glass: string;
  garnish: readonly string[];
}

export const BAR_CLASSICS: readonly BarClassic[] = [
  // さっぱり
  { id: 'gintonic', name: 'ジントニック', en: 'Gin and Tonic', say: '迷ったら、まずはこれ', mood: 'fresh', parts: [['gin', 45], ['lime', 10], ['tonic', 110]], tech: 'build', ice: 'cube', glass: 'highball', garnish: ['lime'] },
  { id: 'moscowmule', name: 'モスコミュール', en: 'Moscow Mule', say: '銅のマグで、きりっと冷やして', mood: 'fresh', parts: [['vodka', 45], ['lime', 15], ['gingerale', 110]], tech: 'build', ice: 'cube', glass: 'mug', garnish: ['lime'] },
  { id: 'mojito', name: 'モヒート', en: 'Mojito', say: 'ミントを軽く叩いて、香りを立てました', mood: 'fresh', parts: [['whiterum', 45], ['lime', 20], ['sugar', 15], ['soda', 70]], tech: 'build', ice: 'crushed', glass: 'highball', garnish: ['mint'] },
  { id: 'saltydog', name: 'ソルティドッグ', en: 'Salty Dog', say: '縁の塩と一緒にどうぞ', mood: 'fresh', parts: [['vodka', 45], ['grapefruit', 110]], tech: 'build', ice: 'cube', glass: 'rocks', garnish: ['saltrim'] },
  { id: 'chinablue', name: 'チャイナブルー', en: 'China Blue', say: 'ライチと柑橘の、青い一杯です', mood: 'fresh', parts: [['lychee', 40], ['bluecuracao', 12], ['grapefruit', 50], ['tonic', 60]], tech: 'build', ice: 'cube', glass: 'highball', garnish: ['flower'] },
  { id: 'yuzusour', name: '柚子サワー', en: 'Yuzu Sour', say: '柚子の香りが、ふわっと来ますよ', mood: 'fresh', parts: [['shochu', 60], ['yuzu', 20], ['sugar', 10], ['soda', 90]], tech: 'build', ice: 'cube', glass: 'highball', garnish: ['lemonpeel'] },
  { id: 'tomcollins', name: 'トムコリンズ', en: 'Tom Collins', say: '昔ながらの、レモンの効いた一杯です', mood: 'fresh', parts: [['gin', 45], ['lemon', 20], ['sugar', 12], ['soda', 90]], tech: 'build', ice: 'cube', glass: 'highball', garnish: ['lemonpeel', 'cherry'] },
  // 甘い酒
  { id: 'cassisorange', name: 'カシスオレンジ', en: 'Cassis Orange', say: 'やさしい甘さです。飲みやすいので、ご注意を', mood: 'sweet', parts: [['cassis', 45], ['vodka', 10], ['orange', 110]], tech: 'build', ice: 'cube', glass: 'highball', garnish: ['orangeslice'] },
  { id: 'fuzzynavel', name: 'ファジーネーブル', en: 'Fuzzy Navel', say: '桃とオレンジ。間違いのない組み合わせです', mood: 'sweet', parts: [['peach', 50], ['vodka', 10], ['orange', 100]], tech: 'build', ice: 'cube', glass: 'rocks', garnish: ['orangeslice'] },
  { id: 'pinacolada', name: 'ピニャコラーダ', en: 'Pina Colada', say: '地下で味わう、南国の一杯です', mood: 'sweet', parts: [['whiterum', 45], ['pineapple', 90], ['coconut', 35]], tech: 'blend', ice: 'crushed', glass: 'hurricane', garnish: ['pine', 'cherry'] },
  { id: 'alexander', name: 'アレキサンダー', en: 'Alexander', say: 'デザートの代わりに、とろりとどうぞ', mood: 'sweet', parts: [['cognac', 30], ['cacao', 25], ['cream', 25]], tech: 'shake', ice: 'none', glass: 'coupe', garnish: ['cocoarim'] },
  { id: 'grasshopper', name: 'グラスホッパー', en: 'Grasshopper', say: 'ミントとカカオ。チョコミントがお好きなら', mood: 'sweet', parts: [['mintliq', 25], ['cacao', 25], ['cream', 25]], tech: 'shake', ice: 'none', glass: 'coupe', garnish: ['mint'] },
  { id: 'coffeemilk', name: 'コーヒーミルク', en: 'Coffee and Milk', say: '甘いコーヒー牛乳のようですが、お酒ですよ', mood: 'sweet', parts: [['coffeeliq', 50], ['milk', 100]], tech: 'build', ice: 'cube', glass: 'rocks', garnish: ['beans'] },
  { id: 'kirroyale', name: 'キール・ロワイヤル', en: 'Kir Royale', say: '勝った夜には、泡の一杯を', mood: 'sweet', parts: [['cassis', 15], ['sparkling', 130]], tech: 'build', ice: 'none', glass: 'flute', garnish: [] },
  { id: 'snowcountry', name: '雪国', en: 'Yukiguni', say: '縁の砂糖は雪に見立てたもの。日本で生まれた一杯です', mood: 'sweet', parts: [['vodka', 40], ['triplesec', 15], ['lime', 15], ['sugar', 5]], tech: 'shake', ice: 'none', glass: 'martini', garnish: ['sugarrim', 'cherry'] },
  // 辛口
  { id: 'martini', name: 'マティーニ', en: 'Dry Martini', say: 'カクテルの王様です', mood: 'dry', parts: [['gin', 55], ['dryverm', 12]], tech: 'stir', ice: 'none', glass: 'martini', garnish: ['olive'] },
  { id: 'gimlet', name: 'ギムレット', en: 'Gimlet', say: 'まだ早い、とは申しません', mood: 'dry', parts: [['gin', 45], ['lime', 15], ['sugar', 7]], tech: 'shake', ice: 'none', glass: 'coupe', garnish: ['lime'] },
  { id: 'daiquiri', name: 'ダイキリ', en: 'Daiquiri', say: 'ラムとライム。ごまかしの利かない一杯です', mood: 'dry', parts: [['whiterum', 45], ['lime', 15], ['sugar', 8]], tech: 'shake', ice: 'none', glass: 'coupe', garnish: ['lime'] },
  { id: 'margarita', name: 'マルガリータ', en: 'Margarita', say: '塩の縁から、ひと口どうぞ', mood: 'dry', parts: [['tequila', 35], ['triplesec', 15], ['lime', 15]], tech: 'shake', ice: 'none', glass: 'martini', garnish: ['saltrim', 'lime'] },
  { id: 'sidecar', name: 'サイドカー', en: 'Sidecar', say: 'コニャックの香りを、柑橘で引き締めて', mood: 'dry', parts: [['cognac', 35], ['triplesec', 15], ['lemon', 15]], tech: 'shake', ice: 'none', glass: 'coupe', garnish: ['lemonpeel'] },
  { id: 'negroni', name: 'ネグローニ', en: 'Negroni', say: 'ほろ苦さが、あとを引きます', mood: 'dry', parts: [['gin', 25], ['redbitter', 25], ['sweetverm', 25]], tech: 'stir', ice: 'rock', glass: 'rocks', garnish: ['orangeslice'] },
  { id: 'manhattan', name: 'マンハッタン', en: 'Manhattan', say: 'カクテルの女王。静かな夜に', mood: 'dry', parts: [['bourbon', 40], ['sweetverm', 18], ['bitters', 1]], tech: 'stir', ice: 'none', glass: 'coupe', garnish: ['cherry'] },
  { id: 'oldfashioned', name: 'オールドファッションド', en: 'Old Fashioned', say: '丸氷を回しながら、ゆっくりどうぞ', mood: 'dry', parts: [['bourbon', 50], ['sugar', 6], ['bitters', 1]], tech: 'stir', ice: 'sphere', glass: 'rocks', garnish: ['orangeslice', 'cherry'] },
  { id: 'samurairock', name: 'サムライロック', en: 'Samurai Rock', say: '日本酒にライム。すっと切れます', mood: 'dry', parts: [['sake', 100], ['lime', 12]], tech: 'build', ice: 'rock', glass: 'rocks', garnish: ['lime'] },
  // 強い酒（1 杯で 2〜3 杯分）
  { id: 'zombie', name: 'ゾンビ', en: 'Zombie', say: '3種の酒が入っています。1杯でやめておくのが、お利口です', mood: 'strong', parts: [['whiterum', 40], ['darkrum', 40], ['spiritus', 12], ['pineapple', 40], ['lime', 20], ['grenadine', 10]], tech: 'shake', ice: 'crushed', glass: 'hurricane', garnish: ['pine', 'mint'] },
  { id: 'earthquake', name: 'アースクエイク', en: 'Earthquake', say: '足もとが揺れても、地震ではありませんので', mood: 'strong', parts: [['gin', 30], ['scotch', 30], ['absinthe', 25]], tech: 'shake', ice: 'none', glass: 'martini', garnish: ['lemonpeel'] },
  { id: 'longisland', name: 'ロングアイランド・アイスティー', en: 'Long Island Iced Tea', say: 'お茶の味ですが、お茶は一滴も入っておりません', mood: 'strong', parts: [['gin', 22], ['vodka', 22], ['whiterum', 22], ['tequila', 22], ['triplesec', 15], ['lemon', 20], ['cola', 50]], tech: 'build', ice: 'cube', glass: 'highball', garnish: ['lemonpeel'] },
  { id: 'rustynail', name: 'ラスティネイル', en: 'Rusty Nail', say: '錆びた釘、という名の酒です', mood: 'strong', parts: [['scotch', 60], ['honeyliq', 35]], tech: 'stir', ice: 'rock', glass: 'rocks', garnish: [] },
  { id: 'absintherocks', name: 'アブサン・ロック', en: 'Absinthe on the Rocks', say: '緑の妖精が見えたら、そこまでになさってください', mood: 'strong', parts: [['absinthe', 60], ['sugar', 6]], tech: 'stir', ice: 'rock', glass: 'rocks', garnish: ['goldleaf'] },
  { id: 'jirospecial', name: '次郎スペシャル・マシマシ', en: 'JIRO Special Mashi-Mashi', say: 'アルコール、マシマシで。……本当に、よろしいんですね？', mood: 'strong', parts: [['spiritus', 35], ['darkrum', 30], ['herbliq', 20], ['grenadine', 12], ['lemon', 15]], tech: 'shake', ice: 'rock', glass: 'rocks', garnish: ['cherry', 'goldleaf'] },
];

const LIQ = new Map(BAR_LIQUIDS.map((x) => [x.id, x]));
const ICE = new Map(BAR_ICES.map((x) => [x.id, x]));
const GLASS = new Map(BAR_GLASSES.map((x) => [x.id, x]));
const GARN = new Map(BAR_GARNISHES.map((x) => [x.id, x]));
const CLASSIC = new Map(BAR_CLASSICS.map((x) => [x.id, x]));

export const barLiquid = (id: string): BarLiquid | undefined => LIQ.get(id);
export const barIce = (id: string): BarIce | undefined => ICE.get(id);
export const barGlass = (id: string): BarGlass | undefined => GLASS.get(id);
export const barGarnish = (id: string): BarGarnish | undefined => GARN.get(id);
export const barClassic = (id: string): BarClassic | undefined => CLASSIC.get(id);
