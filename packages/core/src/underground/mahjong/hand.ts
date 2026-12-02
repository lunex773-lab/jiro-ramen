// 麻雀の手の形: 和了の形（4 面子 1 雀頭・七対子・国士無双）の分け方と、テンパイの待ち。
// counts は手の中（鳴いていない部分）の種類ごとの数

import { isTermOrHonor, KINDS } from './tiles';

export interface Block {
  type: 'seq' | 'tri';
  /** 順子は一番小さい牌の種類 */
  kind: number;
}

export interface Decomp {
  pair: number;
  sets: Block[];
}

const TERM_HONOR = Array.from({ length: KINDS }, (_, k) => k).filter(isTermOrHonor);

/** 4 面子 1 雀頭の分け方（すべて。鳴いた面子は含まない手の中だけ） */
export function decompose(counts: readonly number[]): Decomp[] {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total % 3 !== 2) return [];
  const out: Decomp[] = [];
  const seen = new Set<string>();
  const c = [...counts];
  const sets: Block[] = [];
  const rec = (pair: number) => {
    let i = 0;
    while (i < KINDS && c[i] === 0) i++;
    if (i === KINDS) {
      const d = { pair, sets: [...sets].sort((a, b) => a.kind - b.kind || (a.type < b.type ? -1 : 1)) };
      const key = JSON.stringify(d);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(d);
      }
      return;
    }
    if (c[i]! >= 3) {
      c[i]! -= 3;
      sets.push({ type: 'tri', kind: i });
      rec(pair);
      sets.pop();
      c[i]! += 3;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1]! > 0 && c[i + 2]! > 0) {
      c[i]! -= 1;
      c[i + 1]! -= 1;
      c[i + 2]! -= 1;
      sets.push({ type: 'seq', kind: i });
      rec(pair);
      sets.pop();
      c[i]! += 1;
      c[i + 1]! += 1;
      c[i + 2]! += 1;
    }
  };
  for (let p = 0; p < KINDS; p++) {
    if (c[p]! < 2) continue;
    c[p]! -= 2;
    rec(p);
    c[p]! += 2;
  }
  return out;
}

/** 七対子（7 種類の対子。同じ牌 4 枚は 2 対子にならない） */
export function isChiitoi(counts: readonly number[]): boolean {
  let pairs = 0;
  for (const n of counts) {
    if (n === 2) pairs++;
    else if (n !== 0) return false;
  }
  return pairs === 7;
}

/** 国士無双（么九牌 13 種がすべてあり、どれか 1 つが対子） */
export function isKokushi(counts: readonly number[]): boolean {
  let pair = false;
  for (let k = 0; k < KINDS; k++) {
    const n = counts[k]!;
    if (!isTermOrHonor(k)) {
      if (n !== 0) return false;
      continue;
    }
    if (n === 0) return false;
    if (n === 2) {
      if (pair) return false;
      pair = true;
    } else if (n !== 1) return false;
  }
  return pair;
}

/** 和了の形か（手の中の数が 3n+2） */
export function isWinShape(counts: readonly number[]): boolean {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 14 && (isChiitoi(counts) || isKokushi(counts))) return true;
  return decompose(counts).length > 0;
}

/** テンパイの待ち（あと 1 枚で和了になる牌の種類）。手の中で 4 枚使っている種類は待ちにならない */
export function waitsOf(counts: readonly number[]): number[] {
  const out: number[] = [];
  const c = [...counts];
  for (let k = 0; k < KINDS; k++) {
    if (c[k]! >= 4) continue;
    c[k]! += 1;
    if (isWinShape(c)) out.push(k);
    c[k]! -= 1;
  }
  return out;
}

/** 国士無双の 13 面待ち（么九牌 13 種を 1 枚ずつ） */
export function isKokushi13Wait(counts13: readonly number[]): boolean {
  return TERM_HONOR.every((k) => counts13[k] === 1);
}
