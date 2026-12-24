// 自作カクテルの命名（docs/BAR_PLAN.md。2026-12-24 の 2 回目）: 色・味・強さ・季節感・出来ばえから、意味の通る英語名と日本語名、日本語の説明文を作る。
// 言葉の表と文の型だけで決める（外の AI は使わない）。同じ記録からはいつも同じ名前。作品に付いた名前は、あとで表を直しても変わらない（作品に保存する）。
// 言葉は「色彩・時間・自然・高級感・神秘性・装飾・味と香り」の 7 分野。色の言葉は本当の色から、味の言葉は本当の風味からだけ選ぶ

import { hashString } from '../util';
import { BAR_FLAVORS, barGlass, barLiquid, type BarFlavorKey, type BarStyle } from './bar-data';
import { craftResult, type CraftRecord, type CraftResult } from './bar-craft';

export type BarHue = 'red' | 'pink' | 'orange' | 'gold' | 'green' | 'blue' | 'violet' | 'brown' | 'black' | 'white' | 'clear';
type Season = 'night' | 'dusk' | 'dawn' | 'day' | 'spring' | 'summer' | 'autumn' | 'winter';

/** 英語・日本語。ja は後ろに言葉が続くときの形を持つ（「深紅の」「金色の」） */
type W = readonly [en: string, ja: string];
/** 使える色（無ければどの色でも）の付いた言葉 */
type WH = readonly [en: string, ja: string, hues?: readonly BarHue[]];

// ───────────── 色彩
const COLOR: Record<BarHue, readonly W[]> = {
  red: [['Crimson', '深紅の'], ['Scarlet', '緋色の'], ['Ruby', '紅玉の'], ['Vermilion', '朱色の'], ['Garnet', '柘榴石の'], ['Blood-Red', '血潮の'], ['Cardinal', '真紅の']],
  pink: [['Rose-Pink', '薔薇色の'], ['Coral', '珊瑚色の'], ['Blushing', '頬を染めた'], ['Cherry-Blossom', '桜色の'], ['Flamingo', '紅鶴色の'], ['Rosy', '紅さす']],
  orange: [['Amber', '琥珀色の'], ['Tangerine', '蜜柑色の'], ['Burning', '燃える'], ['Copper', '銅色の'], ['Persimmon', '柿色の'], ['Sunlit', '陽だまりの']],
  gold: [['Golden', '金色の'], ['Honey-Gold', '蜜色の'], ['Topaz', '黄玉の'], ['Saffron', 'サフラン色の'], ['Champagne', 'シャンパン色の'], ['Sunflower', '向日葵色の']],
  green: [['Emerald', '翠玉の'], ['Jade', '翡翠の'], ['Verdant', '新緑の'], ['Moss-Green', '苔色の'], ['Viridian', '青緑の'], ['Olive', 'オリーブ色の']],
  blue: [['Azure', '紺碧の'], ['Sapphire', '蒼玉の'], ['Cobalt', '瑠璃紺の'], ['Indigo', '藍色の'], ['Cerulean', '空色の'], ['Ultramarine', '群青の']],
  violet: [['Violet', 'すみれ色の'], ['Amethyst', '紫水晶の'], ['Lavender', 'ラベンダー色の'], ['Purple', '紫の'], ['Wisteria', '藤色の'], ['Orchid', '蘭色の']],
  brown: [['Mahogany', '赤褐色の'], ['Bronze', '青銅の'], ['Chestnut', '栗色の'], ['Tawny', '黄褐色の'], ['Cinnamon', '肉桂色の'], ['Umber', '焦茶の']],
  black: [['Ebony', '黒檀の'], ['Obsidian', '黒曜の'], ['Jet-Black', '漆黒の'], ['Raven', '濡羽色の'], ['Onyx', '縞瑪瑙の'], ['Sable', '黒貂の']],
  white: [['Ivory', '象牙色の'], ['Pearl', '真珠の'], ['Snow-White', '純白の'], ['Alabaster', '雪花石膏の'], ['Milky', '乳白の'], ['Porcelain', '白磁の']],
  clear: [['Crystal', '水晶の'], ['Silver', '銀の'], ['Diamond', '金剛石の'], ['Transparent', '透きとおる'], ['Moonlit', '月明かりの'], ['Glass', '硝子の']],
};
const HUES = Object.keys(COLOR) as BarHue[];

// ───────────── 時間（英語は前置詞の後にそのまま置ける形）
const TIME: Record<Season, readonly W[]> = {
  night: [['Midnight', '真夜中'], ['the Small Hours', '丑三つ時'], ['the Last Train', '終電のあと'], ['Nightfall', '夜の帳'], ['a Sleepless Night', '眠れぬ夜'], ['the Thirteenth Hour', '十三時']],
  dusk: [['Dusk', '黄昏'], ['Sundown', '日没'], ['Twilight', '薄明'], ['the Blue Hour', '逢魔が時'], ['Eventide', '宵']],
  dawn: [['Dawn', '夜明け'], ['Daybreak', '暁'], ['First Light', '曙'], ['Sunrise', '日の出'], ['the Waking Hour', '目覚めの刻']],
  day: [['High Noon', '真昼'], ['a Lazy Afternoon', '昼下がり'], ['the Holiday', '休日'], ['Teatime', '三時']],
  spring: [['Spring', '春'], ['April', '四月'], ['the First Bloom', '初花の頃']],
  summer: [['Summer', '夏'], ['August', '八月'], ['Midsummer', '夏至'], ['the Rainy Season', '梅雨']],
  autumn: [['Autumn', '秋'], ['October', '十月'], ['Harvest', '収穫の頃'], ['the Long Night', '夜長']],
  winter: [['Winter', '冬'], ['December', '十二月'], ['the First Snow', '初雪の日'], ['Midwinter', '真冬']],
};

// ───────────── 自然（色の決まった物は、その色のときだけ「色 ＋ 自然」の型に使う）
const NATURE: readonly WH[] = [
  ['Rose', '薔薇', ['red', 'pink', 'white', 'gold', 'black', 'blue', 'violet']],
  ['Orchid', '蘭', ['violet', 'pink', 'white', 'black', 'gold']],
  ['Lotus', '蓮', ['pink', 'white', 'blue', 'gold']],
  ['Camellia', '椿', ['red', 'pink', 'white']],
  ['Peony', '牡丹', ['red', 'pink', 'white', 'black']],
  ['Lily', '百合', ['white', 'gold', 'orange', 'pink', 'black']],
  ['Iris', '菖蒲', ['violet', 'blue', 'white', 'gold']],
  ['Poppy', '芥子の花', ['red', 'orange', 'pink']],
  ['Moon', '月'],
  ['Star', '星'],
  ['Comet', '彗星'],
  ['River', '川'],
  ['Lagoon', '入り江', ['blue', 'green', 'clear', 'gold', 'violet']],
  ['Ocean', '海', ['blue', 'green', 'black', 'clear', 'gold', 'red']],
  ['Tide', '潮', ['blue', 'green', 'red', 'black', 'gold', 'clear']],
  ['Rain', '雨'],
  ['Mist', '霧'],
  ['Cloud', '雲'],
  ['Storm', '嵐'],
  ['Breeze', 'そよ風', ['blue', 'green', 'clear', 'white', 'gold', 'pink']],
  ['Snow', '雪', ['white', 'clear', 'blue', 'pink', 'red']],
  ['Aurora', 'オーロラ', ['green', 'blue', 'violet', 'pink', 'red']],
  ['Desert', '砂漠', ['gold', 'orange', 'brown', 'red', 'white', 'pink']],
  ['Forest', '森', ['green', 'black', 'gold', 'brown', 'white', 'blue']],
  ['Meadow', '草原', ['green', 'gold', 'violet', 'pink']],
  ['Garden', '庭'],
  ['Falcon', '隼'],
  ['Swallow', '燕', ['black', 'blue', 'gold', 'red', 'white']],
  ['Butterfly', '蝶'],
  ['Koi', '錦鯉', ['red', 'orange', 'gold', 'white', 'black']],
  ['Tiger', '虎', ['gold', 'orange', 'white', 'black', 'brown']],
  ['Fox', '狐', ['red', 'orange', 'white', 'gold', 'brown', 'black']],
  ['Wolf', '狼', ['black', 'white', 'clear', 'blue', 'brown']],
  ['Coral Reef', '珊瑚礁', ['red', 'pink', 'blue', 'orange', 'violet']],
  ['Volcano', '火山', ['red', 'orange', 'black']],
  ['Horizon', '地平線'],
  ['Feather', '羽根'],
  ['Thorn', '棘', ['red', 'black', 'green', 'clear', 'gold', 'violet']],
];

// ───────────── 高級感（作品の点が高いほど出やすい）
const LUXURY: readonly W[] = [
  ['Imperial', '皇帝の'],
  ['Royal', '王家の'],
  ['Velvet', '天鵞絨の'],
  ['Gilded', '金箔の'],
  ['Silken', '絹の'],
  ['Grand', '大いなる'],
  ['Opulent', '豪奢な'],
  ['Noble', '気高き'],
  ['Priceless', '値の付かない'],
  ['Majestic', '威風堂々の'],
  ['Platinum', '白金の'],
  ['Satin', '繻子の'],
  ['Aristocratic', '貴族の'],
  ['Marble', '大理石の'],
];

// ───────────── 神秘性（薬草・すみれ・アブサン・濁りの深い酒）
const MYSTIC: readonly W[] = [
  ['Enchanted', '魔法の'],
  ['Forgotten', '忘れられた'],
  ['Secret', '秘密の'],
  ['Phantom', '幻の'],
  ['Whispering', 'ささやく'],
  ['Forbidden', '禁じられた'],
  ['Haunted', '憑かれた'],
  ['Sacred', '聖なる'],
  ['Hidden', '隠された'],
  ['Arcane', '秘術の'],
  ['Dreaming', '夢見る'],
  ['Silent', '沈黙の'],
  ['Nameless', '名もなき'],
  ['Eternal', '永遠の'],
];

// ───────────── 装飾・物（色・時間・人の後ろに付く名詞）
const THING: readonly WH[] = [
  ['Veil', 'ヴェール'],
  ['Whisper', 'ささやき'],
  ['Echo', 'こだま'],
  ['Mirage', '蜃気楼'],
  ['Crown', '王冠'],
  ['Lantern', '灯籠'],
  ['Mirror', '鏡'],
  ['Serenade', '小夜曲'],
  ['Waltz', '円舞曲'],
  ['Nocturne', '夜想曲'],
  ['Oath', '誓い'],
  ['Reverie', '夢想'],
  ['Masquerade', '仮面舞踏会'],
  ['Jackpot', '大当たり'],
  ['Wager', '賭け'],
  ['Roulette', 'ルーレット'],
  ['Alibi', 'アリバイ'],
  ['Letter', '手紙'],
  ['Kiss', '口づけ'],
  ['Promise', '約束'],
  ['Farewell', '別れ'],
  ['Encore', 'アンコール'],
  ['Chandelier', 'シャンデリア'],
  ['Ribbon', 'リボン'],
  ['Necklace', '首飾り'],
  ['Brooch', 'ブローチ'],
  ['Curtain', '緞帳'],
  ['Compass', '羅針盤'],
  ['Hourglass', '砂時計'],
  ['Labyrinth', '迷宮'],
  ['Paradox', '逆説'],
  ['Overture', '序曲'],
  ['Tango', 'タンゴ'],
  ['Embers', '残り火', ['red', 'orange', 'gold', 'brown', 'black']],
  ['Flame', '炎', ['red', 'orange', 'gold', 'blue', 'violet', 'green']],
  ['Ice Palace', '氷の宮殿', ['blue', 'clear', 'white', 'violet']],
];

// ───────────── 人（The ～・～'s）
const PERSON: readonly W[] = [
  ['Duchess', '公爵夫人'],
  ['Countess', '伯爵夫人'],
  ['Baron', '男爵'],
  ['Gambler', '賭博師'],
  ['Alchemist', '錬金術師'],
  ['Dealer', 'ディーラー'],
  ['Magician', '手品師'],
  ['Pianist', 'ピアニスト'],
  ['Traveler', '旅人'],
  ['Widow', '未亡人'],
  ['Detective', '探偵'],
  ['Phantom Thief', '怪盗'],
  ['Diva', '歌姫'],
  ['Captain', '船長'],
  ['Astronomer', '天文学者'],
  ['Poet', '詩人'],
  ['Emperor', '皇帝'],
  ['Mermaid', '人魚'],
  ['Matador', '闘牛士'],
  ['Fortune Teller', '占い師'],
];

// ───────────── 場所（～ in the ～）
const PLACE: readonly WH[] = [
  ['Orchard', '果樹園'],
  ['Casino', 'カジノ'],
  ['Cellar', '酒蔵'],
  ['Harbor', '波止場'],
  ['Library', '図書室'],
  ['Observatory', '天文台'],
  ['Greenhouse', '温室'],
  ['Alley', '路地裏'],
  ['Ballroom', '舞踏室'],
  ['Cathedral', '大聖堂'],
  ['Old Town', '旧市街'],
  ['Underground', '地下'],
  ['Atelier', '工房'],
  ['Lighthouse', '灯台'],
  ['Opera House', '歌劇場'],
  ['Rose Garden', '薔薇園'],
  ['Ruins', '遺跡'],
  ['Teahouse', '茶屋'],
];

// ───────────── 味・香り（名詞・形容詞）
const TASTE: Record<BarFlavorKey, readonly W[]> = {
  sweet: [['Honey', '蜜'], ['Sugar', '砂糖'], ['Caramel', '飴'], ['Nectar', '花蜜'], ['Candy', '砂糖菓子']],
  sour: [['Citrus', '柑橘'], ['Zest', '果皮'], ['Lemon Peel', 'レモンの皮'], ['Lightning', '稲妻'], ['Sherbet', '氷菓']],
  bitter: [['Bitterness', '苦み'], ['Tears', '涙'], ['Dark Leaves', '黒い葉'], ['Regret', '後悔'], ['Iron', '鉄']],
  fruit: [['Orchard Fruit', '果実'], ['Berries', '野いちご'], ['Peach Skin', '桃の肌'], ['Ripe Plums', '熟れた李'], ['Grapes', '葡萄']],
  herb: [['Wild Herbs', '野の草'], ['Juniper', '杜松'], ['Thyme', 'タイム'], ['Wormwood', 'ニガヨモギ'], ['Sage', 'セージ']],
  rich: [['Smoke', '煙'], ['Oak', '樫'], ['Leather', '革'], ['Velvet', '天鵞絨'], ['Cocoa', 'カカオ']],
  spice: [['Spice', '香辛料'], ['Pepper', '胡椒'], ['Cinders', '熾火'], ['Ginger', '生姜'], ['Gunpowder', '火薬']],
  fresh: [['Mint', '薄荷'], ['Sea Breeze', '潮風'], ['Dew', '朝露'], ['Bubbles', '泡'], ['Frost', '霜']],
};
const TASTE_ADJ: Record<BarFlavorKey, readonly W[]> = {
  sweet: [['Honeyed', '甘き'], ['Sugared', '砂糖をまとう']],
  sour: [['Electric', '弾ける'], ['Sharp-Tongued', '辛口の']],
  bitter: [['Bitter', 'ほろ苦い'], ['Bittersweet', '甘く苦い']],
  fruit: [['Luscious', '瑞々しい'], ['Ripened', '熟れた']],
  herb: [['Wild', '野生の'], ['Botanical', '草いきれの']],
  rich: [['Smoky', '煙る'], ['Mellow', '円熟の']],
  spice: [['Fiery', '火のような'], ['Spiced', '香辛料の香る']],
  fresh: [['Frosted', '霜の降りた'], ['Breezy', '風薫る']],
};

// ───────────── 作品の特徴

export interface BarTraits {
  hue: BarHue;
  /** 強い順の風味 */
  taste: BarFlavorKey[];
  seasons: Season[];
  mystic: boolean;
  /** 0〜100 */
  score: number;
}

export function barHue(color: string, cloud: number): BarHue {
  const n = parseInt(color.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const chroma = max - min;
  if (light < 0.2) return 'black';
  if (chroma < 0.13) return light > 0.72 ? (cloud >= 0.3 ? 'white' : 'clear') : light > 0.5 ? 'white' : 'brown';
  let h = max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  h = (h * 60 + 360) % 360;
  if (light > 0.86 && chroma < 0.22) return cloud >= 0.3 ? 'white' : 'clear';
  if (h < 14 || h >= 338) return light > 0.62 ? 'pink' : 'red';
  // くすんだ茶（コーヒー牛乳・カカオと生クリーム）
  if (h < 66 && chroma < 0.3 && light < 0.66) return 'brown';
  if (h < 40) return light < 0.36 ? 'brown' : light > 0.76 ? 'pink' : 'orange';
  if (h < 66) return light < 0.33 ? 'brown' : 'gold';
  if (h < 172) return 'green';
  if (h < 252) return 'blue';
  if (h < 292) return 'violet';
  return light > 0.6 ? 'pink' : 'violet';
}

export function barTraits(res: CraftResult, score: number): BarTraits {
  const hue = barHue(res.color, res.cloud);
  const taste = BAR_FLAVORS.map((k, i) => [k, res.flavor[i]!] as const).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const seasons = new Set<Season>();
  if (res.abv >= 0.24 || hue === 'black' || hue === 'blue' || hue === 'violet') seasons.add('night');
  if (hue === 'red' || hue === 'orange' || hue === 'brown' || hue === 'violet') seasons.add('dusk');
  if (hue === 'pink' || hue === 'white' || hue === 'clear' || res.abv < 0.1) seasons.add('dawn');
  if (res.style === 'long' || res.style === 'sparkle' || hue === 'gold') seasons.add('day');
  if (hue === 'pink' || hue === 'green') seasons.add('spring');
  if (res.style === 'tropical' || taste.slice(0, 2).includes('fresh')) seasons.add('summer');
  if (taste.slice(0, 2).includes('rich') || taste.slice(0, 3).includes('spice') || hue === 'brown' || hue === 'orange') seasons.add('autumn');
  if (res.temp <= -4.5 || hue === 'white') seasons.add('winter');
  const mystic = taste[0] === 'herb' || hue === 'violet' || hue === 'black' || res.parts.some(([id]) => id === 'absinthe' || id === 'herbliq' || id === 'violet' || id === 'matcha');
  return { hue, taste, seasons: [...seasons].sort(), mystic, score };
}

// ───────────── 文の型

export type NameTemplate = 'colorThing' | 'thingTime' | 'timePlace' | 'colorPerson' | 'tastes' | 'luxNature' | 'personThing' | 'mysticNature' | 'colorNatureTime' | 'tasteThing' | 'luxTime' | 'beyond';
export const NAME_TEMPLATES: readonly NameTemplate[] = ['colorThing', 'thingTime', 'timePlace', 'colorPerson', 'tastes', 'luxNature', 'personThing', 'mysticNature', 'colorNatureTime', 'tasteThing', 'luxTime', 'beyond'];

const allows = (w: WH, hue: BarHue): boolean => !w[2] || w[2].includes(hue);
const bare = (t: string): boolean => !/^(the|a|an) /i.test(t);
/** 日本語で「～の」が 3 つ続く名前・同じ言葉が 2 度出る名前は使わない */
const okName = (en: string, ja: string): boolean => {
  const words = en.toLowerCase().replace(/[^a-z ]/g, ' ').split(' ').filter((w) => w.length > 3 && w !== 'beyond');
  if (new Set(words).size !== words.length) return false;
  return (ja.match(/の/g) ?? []).length <= 2 && ja.length <= 16 && en.length <= 34;
};

/** その型で作れる名前をすべて並べる（英語, 日本語）。特徴に合う言葉だけを使う */
export function namesOf(tpl: NameTemplate, t: BarTraits): [string, string][] {
  const colors = COLOR[t.hue];
  const times = t.seasons.flatMap((s) => TIME[s]);
  const things = THING.filter((w) => allows(w, t.hue));
  const nature = NATURE.filter((w) => allows(w, t.hue));
  const out: [string, string][] = [];
  const add = (en: string, ja: string) => void (okName(en, ja) && out.push([en, ja]));
  switch (tpl) {
    case 'colorThing':
      for (const c of colors) for (const n of things) add(`${c[0]} ${n[0]}`, `${c[1]}${n[1]}`);
      break;
    case 'thingTime':
      for (const n of things) for (const h of times) add(`${n[0]} of ${h[0]}`, `${h[1]}の${n[1]}`);
      break;
    case 'timePlace':
      for (const h of times) for (const p of PLACE) if (bare(h[0])) add(`${h[0]} in the ${p[0]}`, `${p[1]}の${h[1]}`);
      break;
    case 'colorPerson':
      for (const c of colors) for (const p of PERSON) add(`The ${c[0]} ${p[0]}`, `${c[1]}${p[1]}`);
      break;
    case 'tastes':
      for (const a of TASTE[t.taste[0]!]) for (const b of TASTE[t.taste[1]!]) add(`${a[0]} & ${b[0]}`, `${a[1]}と${b[1]}`);
      break;
    case 'luxNature':
      for (const l of LUXURY) for (const n of NATURE) add(`${l[0]} ${n[0]}`, `${l[1]}${n[1]}`);
      break;
    case 'personThing':
      for (const p of PERSON) for (const n of things) add(`The ${p[0]}'s ${n[0]}`, `${p[1]}の${n[1]}`);
      break;
    case 'mysticNature':
      for (const m of MYSTIC) for (const n of [...NATURE, ...PLACE]) add(`${m[0]} ${n[0]}`, `${m[1]}${n[1]}`);
      break;
    case 'colorNatureTime':
      for (const c of colors) for (const n of nature) for (const h of times) if (bare(h[0])) add(`${c[0]} ${n[0]} at ${h[0]}`.replace(/ at (Spring|April|Summer|August|Midsummer|Autumn|October|Winter|December|Midwinter)$/, ' in $1'), `${h[1]}、${c[1]}${n[1]}`);
      break;
    case 'tasteThing':
      for (const a of TASTE_ADJ[t.taste[0]!]) for (const n of things) add(`${a[0]} ${n[0]}`, `${a[1]}${n[1]}`);
      break;
    case 'luxTime':
      for (const l of LUXURY) for (const h of times) if (bare(h[0])) add(`${l[0]} ${h[0]}`, `${l[1]}${h[1]}`);
      break;
    case 'beyond':
      for (const c of colors) for (const p of PLACE) add(`Beyond the ${c[0]} ${p[0]}`, `${c[1]}${p[1]}の向こう`);
      break;
  }
  return out;
}

/** 特徴に合う型と、その出やすさ */
function weights(t: BarTraits): [NameTemplate, number][] {
  const lux = t.score >= 90 ? 3 : t.score >= 80 ? 1.6 : t.score >= 70 ? 0.7 : 0;
  const myst = t.mystic ? 2.2 : 0.3;
  return [
    ['colorThing', 2],
    ['thingTime', 1.6],
    ['timePlace', 1.4],
    ['colorPerson', 1.2],
    ['tastes', 1.3],
    ['luxNature', lux],
    ['personThing', 1.2],
    ['mysticNature', myst],
    ['colorNatureTime', 1.8],
    ['tasteThing', 0.9],
    ['luxTime', lux * 0.7],
    ['beyond', 0.7],
  ];
}

/** 記録から決まる乱数の列 */
function roller(r: CraftRecord, salt: number): () => number {
  let a = hashString(`${JSON.stringify([r.seed, r.tech, r.parts, r.tilts, r.beats, r.glass, r.ice, r.chill, r.strain, r.deco, r.serve])}#${salt}`);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BarNaming {
  en: string;
  name: string;
  say: string;
}

/** 作品に名前と説明を付ける。salt を変えると別の名前になる（自分の作品と同じ名前になったときだけ使う） */
export function nameCraft(r: CraftRecord, score: number, salt = 0): BarNaming {
  const res = craftResult(r);
  const t = barTraits(res, score);
  const rnd = roller(r, salt);
  const ws = weights(t).filter(([, w]) => w > 0);
  let k = rnd() * ws.reduce((s, [, w]) => s + w, 0);
  let tpl = ws[ws.length - 1]![0];
  for (const [n, w] of ws) {
    k -= w;
    if (k < 0) {
      tpl = n;
      break;
    }
  }
  const list = namesOf(tpl, t);
  const from = list.length > 0 ? list : namesOf('colorThing', t);
  const [en, name] = from[Math.min(from.length - 1, Math.floor(rnd() * from.length))]!;
  return { en, name, say: describe(r, res, t, rnd) };
}

// ───────────── 説明文（2 文）

const HUE_SAY: Record<BarHue, readonly string[]> = {
  red: ['燃えるような紅を', '夕焼けの底のような赤を', '宝石のような深紅を'],
  pink: ['ほのかに染まる桜色を', '朝焼けのような淡い紅を', '薔薇の花びらの色を'],
  orange: ['傾いた陽の色を', '琥珀に溶けた橙を', '焚き火のあかりの色を'],
  gold: ['蜜のような金色を', '灯りを閉じ込めた黄金を', '麦の穂のような黄を'],
  green: ['森の奥の緑を', '翡翠のような緑を', '若葉を透かした光の色を'],
  blue: ['夜の海のような青を', '深い湖の青を', '晴れた空の高みの色を'],
  violet: ['宵闇の紫を', '紫水晶のかけらの色を', '藤の花の色を'],
  brown: ['磨かれた木の色を', '古い革のような褐色を', '落ち葉の色を'],
  black: ['月のない夜の黒を', '艶やかな漆黒を', '底の見えない闇の色を'],
  white: ['雪あかりのような白を', '真珠のような乳白を', '霧の朝の白を'],
  clear: ['澄みきった水の色を', '硝子のような透明を', '月光のような淡さを'],
};
const TASTE_SAY: Record<BarFlavorKey, readonly string[]> = {
  sweet: ['やわらかな甘み', '蜜のような甘さ'],
  sour: ['きりりとした酸味', '弾けるような酸っぱさ'],
  bitter: ['ほろ苦さ', '大人びた苦み'],
  fruit: ['熟れた果実の香り', '瑞々しい果実味'],
  herb: ['草木の香り', '薬草の深い香り'],
  rich: ['まろやかなこく', '樽を思わせる厚み'],
  spice: ['ぴりりとした刺激', '香辛料の熱'],
  fresh: ['涼やかな風味', '吹き抜けるような清涼感'],
};
const STYLE_SAY: Record<BarStyle, readonly string[]> = {
  short: ['冷たいうちに、三口で飲み干したい', '小さな杯に、夜のすべてが入っている'],
  rocks: ['氷の音を聴きながら、ゆっくりと', '溶けてゆく氷が、味をほどいていく'],
  long: ['長い夜の、よき話し相手になる', '喉をうるおしながら、会話の続きを'],
  sparkle: ['立ちのぼる泡が、祝いの夜を告げる', '泡の数だけ、よい知らせがありそう'],
  tropical: ['地下にいることを、しばし忘れる', '目を閉じれば、南の島の波の音'],
};

function describe(r: CraftRecord, res: CraftResult, t: BarTraits, rnd: () => number): string {
  const pick = <T>(l: readonly T[]): T => l[Math.min(l.length - 1, Math.floor(rnd() * l.length))]!;
  const glass = barGlass(r.glass)?.name ?? 'グラス';
  const base = [...res.parts].filter(([id]) => (barLiquid(id)?.abv ?? 0) > 0).sort((a, b) => b[1] - a[1])[0];
  const strong = res.abv >= 0.3 ? 'かなり強いので、ご用心。' : '';
  const lead = base ? `${barLiquid(base[0])!.name}を土台に、` : '';
  return `${pick(HUE_SAY[t.hue])}${glass}に湛えた一杯。${lead}${pick(TASTE_SAY[t.taste[0]!])}と${pick(TASTE_SAY[t.taste[1]!])}が重なる。${strong || `${pick(STYLE_SAY[res.style])}。`}`;
}

/** 作れる名前の数（試験・表の見直しに使う）。あり得る特徴の組み合わせを数え上げる */
export function countBarNames(): { total: number; byTemplate: Record<string, number> } {
  const all = new Set<string>();
  const byTemplate: Record<string, number> = {};
  const keys = [...BAR_FLAVORS];
  const seasons = Object.keys(TIME) as Season[];
  for (const tpl of NAME_TEMPLATES) {
    const mine = new Set<string>();
    for (const hue of HUES) {
      if (tpl === 'tastes' || tpl === 'tasteThing') {
        for (const a of keys) for (const b of keys) if (a !== b) for (const [en] of namesOf(tpl, { hue, taste: [a, b], seasons, mystic: true, score: 100 })) mine.add(en);
      } else for (const [en] of namesOf(tpl, { hue, taste: keys, seasons, mystic: true, score: 100 })) mine.add(en);
    }
    byTemplate[tpl] = mine.size;
    for (const n of mine) all.add(n);
  }
  return { total: all.size, byTemplate };
}
