// 麻雀の牌（地下の計画 2026-12-01。日本式リーチ麻雀）。
// 牌の種類（kind）は 34 種: 0〜8 萬子 1〜9、9〜17 筒子 1〜9、18〜26 索子 1〜9、27〜30 東南西北、31〜33 白發中。
// 牌（tile）は 136 枚: id = kind × 4 + 0〜3。赤ドラは五萬・五筒・五索の 1 枚ずつ（id 16・52・88）

export const KINDS = 34;
export const TILE_COUNT = 136;

export const RED_TILES: readonly number[] = [16, 52, 88];

export function kindOf(tile: number): number {
  return Math.floor(tile / 4);
}

export function isRed(tile: number): boolean {
  return RED_TILES.includes(tile);
}

export const isHonor = (k: number) => k >= 27;
export const isTerminal = (k: number) => k < 27 && (k % 9 === 0 || k % 9 === 8);
export const isTermOrHonor = (k: number) => isHonor(k) || isTerminal(k);
export const isSimple = (k: number) => !isTermOrHonor(k);
export const suitOf = (k: number) => (k < 27 ? Math.floor(k / 9) : 3);
export const numOf = (k: number) => (k < 27 ? (k % 9) + 1 : 0);
export const isDragon = (k: number) => k >= 31;
export const isWind = (k: number) => k >= 27 && k <= 30;

const SUIT_LABEL = ['萬', '筒', '索'];
const HONOR_LABEL = ['東', '南', '西', '北', '白', '發', '中'];

/** 牌の名前（例: 5萬・東）。赤なら「赤」をつける */
export function tileLabel(tile: number): string {
  const k = kindOf(tile);
  return `${isRed(tile) ? '赤' : ''}${kindLabel(k)}`;
}

export function kindLabel(k: number): string {
  return k < 27 ? `${numOf(k)}${SUIT_LABEL[suitOf(k)]}` : HONOR_LABEL[k - 27]!;
}

/** ドラ表示牌の次の牌（ドラ）の種類 */
export function doraFromIndicator(indicator: number): number {
  const k = kindOf(indicator);
  if (k < 27) return k % 9 === 8 ? k - 8 : k + 1;
  if (k <= 30) return k === 30 ? 27 : k + 1;
  return k === 33 ? 31 : k + 1;
}

/** 牌の並び（表示用: 種類の順、赤は同じ種類の中で先） */
export function sortTiles(tiles: number[]): number[] {
  return [...tiles].sort((a, b) => kindOf(a) - kindOf(b) || Number(isRed(b)) - Number(isRed(a)) || a - b);
}

/** 牌の山（136 枚を混ぜる） */
export function newWall(rand: (n: number) => number): number[] {
  const w = Array.from({ length: TILE_COUNT }, (_, i) => i);
  for (let i = w.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    const t = w[i]!;
    w[i] = w[j]!;
    w[j] = t;
  }
  return w;
}

/** 種類ごとの数 */
export function countsOf(tiles: readonly number[]): number[] {
  const c = new Array<number>(KINDS).fill(0);
  for (const t of tiles) c[kindOf(t)]! += 1;
  return c;
}
