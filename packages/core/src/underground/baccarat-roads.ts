// バカラの罫線（統合カジノ G6 2026-12-11。オーナーの回答: 5 種すべてと「次が P/B なら」の予測）。
//
//   ・珠盤路（ビーズプレート）: 勝負の順に、上から下へ 6 段・左から右へ。タイも 1 マス
//   ・大路（ビッグロード）: 同じ側が続く間は下へ、勝ちが変わったら右の列へ。タイは列を作らず、直前のマスに印（数）を付ける。
//     6 段を超える・下がふさがっているときは右へ曲がる（ドラゴンテール）
//   ・大眼仔（ビッグアイボーイ）・小路（スモールロード）・曱甴路（コックローチ）: 大路の列の形から赤・青を出す（下の bcDerived）
//   ・予測: 次がバンカー・プレイヤーだったら、3 つの罫線にそれぞれ何色が付くか
// どれも罫線の記録（BcResult の並び）から決まる純粋な関数で、サーバーは記録だけを送る

import type { BcResult } from './baccarat';

/** 罫線の段の数 */
export const BC_ROAD_ROWS = 6;

/** 大路の 1 マス */
export interface BcBigCell {
  w: 'P' | 'B';
  /** このマスのあとのタイの数（最初のマスは、その前のタイも数える） */
  ties: number;
  p: number;
  b: number;
}

/** 大路の列（論理の列。ドラゴンテールで曲がる前の形）と、まだ P/B が出る前のタイの数 */
export function bcBigRoad(rs: readonly BcResult[]): { cols: BcBigCell[][]; leadTies: number } {
  const cols: BcBigCell[][] = [];
  let lead = 0;
  for (const r of rs) {
    if (r.w === 'T') {
      const last = cols[cols.length - 1];
      if (last) last[last.length - 1]!.ties += 1;
      else lead += 1;
      continue;
    }
    const cell: BcBigCell = { w: r.w, ties: 0, p: r.p, b: r.b };
    const last = cols[cols.length - 1];
    if (last && last[0]!.w === r.w) last.push(cell);
    else {
      if (cols.length === 0 && lead > 0) cell.ties = lead;
      cols.push([cell]);
    }
  }
  // 最初のマスが出たら、その前のタイは最初のマスに数えた
  return { cols, leadTies: cols.length === 0 ? lead : 0 };
}

/** 置いたマス（x: 横の位置・y: 段） */
export interface BcPlaced<T> {
  x: number;
  y: number;
  v: T;
}

/**
 * 列を罫線のマス目に置く（ドラゴンテール）。列は前の列の 1 つ右の上の段から始め、下へ進む。
 * 6 段目を超える・下のマスがふさがっているときは右へ曲がり、その列の残りは右へ並べる
 */
export function bcLayout<T>(cols: readonly (readonly T[])[], rows = BC_ROAD_ROWS): BcPlaced<T>[] {
  const out: BcPlaced<T>[] = [];
  const used = new Set<string>();
  const key = (x: number, y: number) => `${x},${y}`;
  let start = -1;
  for (const col of cols) {
    start += 1;
    while (used.has(key(start, 0))) start += 1;
    let x = start;
    let y = 0;
    let turned = false;
    col.forEach((v, j) => {
      if (j > 0) {
        if (!turned && y + 1 < rows && !used.has(key(x, y + 1))) y += 1;
        else {
          turned = true;
          x += 1;
        }
      }
      used.add(key(x, y));
      out.push({ x, y, v });
    });
  }
  return out;
}

/** 珠盤路: 勝負の順に、上から下へ 6 段・左から右へ */
export function bcBeadPlate(rs: readonly BcResult[], rows = BC_ROAD_ROWS): BcPlaced<BcResult>[] {
  return rs.map((v, i) => ({ x: Math.floor(i / rows), y: i % rows, v }));
}

/** 下の 3 つの罫線の色: R 赤・U 青 */
export type BcDerivedColor = 'R' | 'U';

/** 下の 3 つの罫線の何列前と比べるか: 大眼仔 1・小路 2・曱甴路 3 */
export const BC_DERIVED = [
  { k: 1, name: '大眼仔' },
  { k: 2, name: '小路' },
  { k: 3, name: '曱甴路' },
] as const;

/**
 * 大路の列の長さから、下の罫線の色の並びを出す（k: 何列前と比べるか）。大路のマスを順に見て:
 *   ・列の 1 段目（新しい列）: 1 つ前の列と、そのさらに k 列前の列の長さが同じなら赤、違えば青
 *   ・2 段目より下: k 列前の列の同じ段にマスがあれば赤。その段はないが 1 つ上の段があれば青（ちょうど止まった）。
 *     どちらもなければ赤
 *   比べる列がまだないマスは数えない（大眼仔は 2 列目の 2 段目か 3 列目の 1 段目から始まる）
 */
export function bcDerived(lens: readonly number[], k: number): BcDerivedColor[] {
  const out: BcDerivedColor[] = [];
  for (let c = 0; c < lens.length; c++) {
    for (let r = 0; r < lens[c]!; r++) {
      const col = derivedColor(lens, c, r, k);
      if (col) out.push(col);
    }
  }
  return out;
}

function derivedColor(lens: readonly number[], c: number, r: number, k: number): BcDerivedColor | null {
  if (r === 0) {
    if (c - 1 - k < 0) return null;
    return lens[c - 1] === lens[c - 1 - k] ? 'R' : 'U';
  }
  if (c - k < 0) return null;
  const l = lens[c - k]!;
  return l === r ? 'U' : 'R';
}

/** 色の並びを列にまとめる（同じ色が続く間は同じ列） */
export function bcColumns<T>(seq: readonly T[]): T[][] {
  const cols: T[][] = [];
  for (const v of seq) {
    const last = cols[cols.length - 1];
    if (last && last[0] === v) last.push(v);
    else cols.push([v]);
  }
  return cols;
}

/** 大路の列の長さ */
export function bcBigLens(rs: readonly BcResult[]): number[] {
  return bcBigRoad(rs).cols.map((c) => c.length);
}

/**
 * 予測: 次が w（バンカー B・プレイヤー P）だったら、3 つの罫線（大眼仔・小路・曱甴路）にそれぞれ何色が付くか。
 * まだ付かない罫線は null
 */
export function bcPredict(rs: readonly BcResult[], w: 'P' | 'B'): (BcDerivedColor | null)[] {
  const { cols } = bcBigRoad(rs);
  const lens = cols.map((c) => c.length);
  let c: number;
  let r: number;
  if (cols.length > 0 && cols[cols.length - 1]![0]!.w === w) {
    c = cols.length - 1;
    r = lens[c]!;
    lens[c] = r + 1;
  } else {
    c = cols.length;
    r = 0;
    lens.push(1);
  }
  return BC_DERIVED.map(({ k }) => derivedColor(lens, c, r, k));
}

/** 勝ちの数（このシュー）: バンカー・プレイヤー・タイ */
export function bcCounts(rs: readonly BcResult[]): { B: number; P: number; T: number } {
  const n = { B: 0, P: 0, T: 0 };
  for (const r of rs) n[r.w] += 1;
  return n;
}
