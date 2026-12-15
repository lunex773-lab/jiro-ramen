// BGM の和音・音階・ボイシング・ウォーキングベース・旋律の作り方（オリジナルの曲を毎回少しずつ違う形で作る）

import { chance, pick, type Rand } from './kit';

export type Quality = 'maj7' | 'm7' | '7' | '7b9' | '7alt' | 'm7b5' | '7sus' | 'madd9' | 'm6' | 'sus2' | 'm' | '9' | '7s9';

export interface Chord {
  /** 根音（0 = C … 11 = B） */
  root: number;
  q: Quality;
}

interface QualityDef {
  /** 和音の音（根音からの半音） */
  tones: number[];
  /** 旋律に使う音階 */
  scale: number[];
  /** 根音なしのボイシング（2 つの形。手の位置が近い方を使う） */
  a: number[];
  b: number[];
}

export const QUALITY: Record<Quality, QualityDef> = {
  maj7: { tones: [0, 4, 7, 11], scale: [0, 2, 4, 7, 9, 11, 6], a: [4, 7, 11, 14], b: [11, 14, 16, 19] },
  m7: { tones: [0, 3, 7, 10], scale: [0, 2, 3, 5, 7, 9, 10], a: [3, 7, 10, 14], b: [10, 14, 15, 19] },
  '7': { tones: [0, 4, 7, 10], scale: [0, 2, 4, 5, 7, 9, 10], a: [4, 9, 10, 14], b: [10, 14, 16, 21] },
  '7b9': { tones: [0, 4, 7, 10], scale: [0, 1, 4, 5, 7, 8, 10], a: [4, 8, 10, 13], b: [10, 13, 16, 20] },
  '7alt': { tones: [0, 4, 10], scale: [0, 1, 3, 4, 6, 8, 10], a: [4, 8, 10, 15], b: [10, 15, 16, 20] },
  m7b5: { tones: [0, 3, 6, 10], scale: [0, 2, 3, 5, 6, 8, 10], a: [3, 6, 10, 12], b: [10, 12, 15, 18] },
  '7sus': { tones: [0, 5, 7, 10], scale: [0, 2, 4, 5, 7, 9, 10], a: [5, 7, 10, 14], b: [10, 14, 17, 19] },
  madd9: { tones: [0, 3, 7, 14], scale: [0, 2, 3, 5, 7, 8, 10], a: [3, 7, 12, 14], b: [7, 14, 15, 19] },
  m6: { tones: [0, 3, 7, 9], scale: [0, 2, 3, 5, 7, 9, 10], a: [3, 7, 9, 14], b: [9, 14, 15, 19] },
  sus2: { tones: [0, 2, 7], scale: [0, 2, 3, 5, 7, 8, 10], a: [2, 7, 12, 14], b: [7, 12, 14, 19] },
  // 短三和音（タンゴの主和音）。旋律は和声的短音階（導音へ半音で寄る）
  m: { tones: [0, 3, 7], scale: [0, 2, 3, 5, 7, 8, 11], a: [3, 7, 12, 15], b: [7, 12, 15, 19] },
  // ファンクの属七（クラップスの曲。統合カジノ G8）: 9 の和音（E9）と、♯9 の和音（E7♯9。長 3 度と短 3 度がぶつかる濁った響き）
  '9': { tones: [0, 4, 7, 10], scale: [0, 2, 4, 5, 7, 9, 10], a: [4, 10, 14, 19], b: [10, 14, 16, 19] },
  '7s9': { tones: [0, 4, 7, 10], scale: [0, 3, 4, 7, 9, 10], a: [4, 10, 15, 19], b: [10, 16, 19, 27] },
};

const NAMES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 'Fmaj7' 'Bbm7' 'C7b9' 'Em7b5' 'D7alt' 'G7sus' 'Cmadd9' 'Dm' 'E9' 'B7s9'（7♯9）のような名前から */
export function chord(name: string): Chord {
  const mm = /^([A-G])([#b]?)(.*)$/.exec(name);
  if (!mm) throw new Error(`bad chord ${name}`);
  let root = NAMES[mm[1]!]!;
  if (mm[2] === '#') root += 1;
  if (mm[2] === 'b') root += 11;
  const q = (mm[3] || 'maj7') as Quality;
  if (!QUALITY[q]) throw new Error(`bad quality ${name}`);
  return { root: root % 12, q };
}

/** 小節ごとの和音（1 小節に 1 つか 2 つ） */
export type Form = Chord[][];

export function form(bars: string[]): Form {
  return bars.map((b) => b.split(/\s+/).filter(Boolean).map(chord));
}

/** 小節の中の拍（0 始まり）の和音 */
export function chordAt(f: Form, bar: number, beat: number, beats = 4): Chord {
  const cs = f[((bar % f.length) + f.length) % f.length]!;
  return cs[Math.min(cs.length - 1, Math.floor((beat / beats) * cs.length))]!;
}

/** pc（音名）のうち、m にいちばん近い高さ */
export function nearest(pc: number, m: number): number {
  const base = m - (((m - pc) % 12) + 12) % 12;
  return m - base > 6 ? base + 12 : base;
}

/** 範囲に入るよう、オクターブで動かす */
export function fold(m: number, lo: number, hi: number): number {
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
}

/** 根音なしのボイシング: 前の和音から手があまり動かない形を選ぶ（center のあたり） */
export function voicing(c: Chord, center: number, prev: number[] | null): number[] {
  const d = QUALITY[c.q];
  let best: number[] = [];
  let score = Infinity;
  for (const shape of [d.a, d.b]) {
    for (let oct = -2; oct <= 2; oct++) {
      const base = nearest(c.root, center - 7) + oct * 12;
      const v = shape.map((x) => base + x);
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      let s = Math.abs(mean - center) * 1.2;
      if (prev) s += prev.reduce((acc, p, i) => acc + Math.abs(p - (v[i] ?? p)), 0) * 0.5;
      if (s < score) {
        score = s;
        best = v;
      }
    }
  }
  return best;
}

export function scaleNotes(c: Chord, lo: number, hi: number): number[] {
  const out: number[] = [];
  const pcs = new Set(QUALITY[c.q].scale.map((x) => (c.root + x) % 12));
  for (let m = lo; m <= hi; m++) if (pcs.has(((m % 12) + 12) % 12)) out.push(m);
  return out;
}

export function chordTones(c: Chord, lo: number, hi: number): number[] {
  const out: number[] = [];
  const pcs = new Set(QUALITY[c.q].tones.map((x) => (c.root + x) % 12));
  for (let m = lo; m <= hi; m++) if (pcs.has(((m % 12) + 12) % 12)) out.push(m);
  return out;
}

/**
 * ウォーキングベース（1 小節 4 拍）: 和音の頭は根音、途中は和音の音と音階で次の根音へ向かい、
 * 次の和音の前の拍は半音で寄る（または 5 度）。返すのは 4 つの高さ
 */
export function walkBar(r: Rand, cur: Chord[], next: Chord, prev: number, lo = 31, hi = 50): number[] {
  const out: number[] = [];
  const per = 4 / cur.length;
  let p = prev;
  for (let k = 0; k < cur.length; k++) {
    const c = cur[k]!;
    const nx = k + 1 < cur.length ? cur[k + 1]! : next;
    const root = fold(nearest(c.root, p), lo, hi);
    // 次の根音は、寄る音（半音上・下）が範囲に入るオクターブで
    let target = nearest(nx.root, root);
    if (target + 1 > hi) target -= 12;
    if (target - 1 < lo) target += 12;
    for (let b = 0; b < per; b++) {
      let m: number;
      if (b === 0) m = root;
      else if (b === per - 1) {
        // 次の根音に寄る: 半音下・半音上（多め）、または 5 度（上か下）。跳びすぎない方
        const opts = [target - 1, target + 1, target + 7, target - 5].filter((x) => x >= lo && x <= hi && x !== p && Math.abs(x - p) <= 9);
        const s = r();
        m = opts.length === 0 ? target - 1 : s < 0.45 ? opts[0]! : s < 0.8 ? (opts[1] ?? opts[0]!) : opts[opts.length - 1]!;
      } else {
        // 和音の音・音階の音で次の根音へ向かう（近い音だけ）
        const pool = (chance(r, 0.6) ? chordTones(c, lo, hi) : scaleNotes(c, lo, hi)).filter((x) => x !== p && Math.abs(x - p) <= 7);
        const dir = Math.sign(target - p) || (chance(r, 0.5) ? 1 : -1);
        const cand = pool.filter((x) => (x - p) * dir > 0);
        // 近い方から 2 つのどちらか（上へ向かうなら下から、下へ向かうなら上から）
        const j = Math.floor(r() * Math.min(2, cand.length));
        m = cand.length ? (dir > 0 ? cand[j]! : cand[cand.length - 1 - j]!) : pool.length ? pick(r, pool) : p + (dir > 0 ? 2 : -2);
      }
      m = fold(m, lo, hi);
      out.push(m);
      p = m;
    }
  }
  return out;
}

/** 旋律の 1 音（拍は句の始めからの 4 分音符の数） */
export interface MNote {
  beat: number;
  dur: number;
  m: number;
  vel: number;
}

export interface PhraseOpt {
  /** 何小節（4 拍） */
  bars: number;
  /** 句の中の拍の和音 */
  chordAt: (beat: number) => Chord;
  lo: number;
  hi: number;
  /** 前の音（なければ真ん中） */
  start?: number;
  /** 細かさ（0〜1。大きいほど 8 分音符が多い） */
  density: number;
  /** 最後の何拍は休む */
  restEnd?: number;
}

/**
 * 旋律の句: 拍ごとの型（4 分・8 分 2 つ・付点・休み・2 分）でリズムを作り、
 * 強い拍は和音の音、ほかは音階を順に動く（向きはときどき変わり、端では折り返す）。最後は和音の音で伸ばす
 */
export function phrase(r: Rand, o: PhraseOpt): MNote[] {
  const total = o.bars * 4 - (o.restEnd ?? 1);
  const out: MNote[] = [];
  const onsets: { beat: number; dur: number }[] = [];
  let b = chance(r, 0.5) ? 0 : chance(r, 0.5) ? 0.5 : 1;
  while (b < total - 0.01) {
    const left = total - b;
    const x = r();
    if (x < 0.12 && b > 0) {
      b += chance(r, 0.5) ? 0.5 : 1;
      continue;
    }
    if (x < 0.12 + o.density * 0.55 && left >= 1) {
      onsets.push({ beat: b, dur: 0.5 }, { beat: b + 0.5, dur: 0.5 });
      b += 1;
    } else if (x < 0.8 && left >= 1) {
      onsets.push({ beat: b, dur: 1 });
      b += 1;
    } else if (left >= 2) {
      onsets.push({ beat: b, dur: chance(r, 0.5) ? 1.5 : 2 });
      b += 2;
    } else {
      onsets.push({ beat: b, dur: left });
      b += left;
    }
  }
  if (!onsets.length) return out;
  // 最後の音は長めに
  const last = onsets[onsets.length - 1]!;
  last.dur = Math.max(last.dur, Math.min(2, total - last.beat + (o.restEnd ?? 1) * 0.5));
  let p = o.start ?? Math.round((o.lo + o.hi) / 2);
  let dir = chance(r, 0.5) ? 1 : -1;
  onsets.forEach((on, i) => {
    const c = o.chordAt(on.beat);
    const strong = on.beat % 1 === 0 && (on.beat % 2 === 0 || on.dur >= 1);
    const isLast = i === onsets.length - 1;
    let m: number;
    if (strong || isLast) {
      const ct = chordTones(c, o.lo, o.hi);
      const cand = ct.filter((x) => Math.abs(x - p) <= 5 && x !== p);
      m = cand.length ? pick(r, cand) : ct.reduce((a, x) => (Math.abs(x - p) < Math.abs(a - p) ? x : a), ct[0] ?? p);
    } else {
      if (chance(r, 0.22)) dir = -dir;
      const sc = scaleNotes(c, o.lo, o.hi);
      const idx = sc.findIndex((x) => x >= p);
      const step = chance(r, 0.75) ? 1 : 2;
      let j = (idx < 0 ? sc.length - 1 : idx) + dir * step;
      if (j < 0 || j >= sc.length) {
        dir = -dir;
        j = (idx < 0 ? sc.length - 1 : idx) + dir * step;
      }
      m = sc[Math.max(0, Math.min(sc.length - 1, j))] ?? p;
    }
    if (m >= o.hi - 1) dir = -1;
    if (m <= o.lo + 1) dir = 1;
    out.push({ beat: on.beat, dur: on.dur, m, vel: (strong ? 0.85 : 0.7) + r() * 0.15 });
    p = m;
  });
  return out;
}

/** タンゴの旋律の 1 小節の型（拍・長さ）: 3-3-2・付点・伸ばして次へ寄る・8 分で駆け込む など */
const TANGO_CELLS: [number, number][][] = [
  [[0, 1.5], [1.5, 1.5], [3, 1]],
  [[0, 2], [2, 1], [3, 1]],
  [[0, 1], [1, 0.5], [1.5, 0.5], [2, 2]],
  [[0, 3], [3, 0.5], [3.5, 0.5]],
  [[0, 0.75], [0.75, 0.25], [1, 1], [2, 0.75], [2.75, 0.25], [3, 1]],
  [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1.5], [3.5, 0.5]],
];
/** 句の最後の小節（伸ばして終わる） */
const TANGO_ENDS: [number, number][][] = [
  [[0, 3]],
  [[0, 1.5], [1.5, 2]],
  [[0, 1], [1, 2.5]],
];

export interface TangoPhraseOpt {
  bars: number;
  chordAt: (beat: number) => Chord;
  lo: number;
  hi: number;
  start?: number;
}

/**
 * タンゴの旋律の句（ルーレットの曲。統合カジノ G5）: 小節ごとに型を選び、最後の小節は伸ばして終わる。
 * 強い拍は和音の音で、ときどき 6 度くらい大きく跳んで、そのあとは逆へ戻る。ほかは音階を順に動く
 * （短調の主和音は和声的短音階なので、導音から主音へ半音で寄る）
 */
export function tangoPhrase(r: Rand, o: TangoPhraseOpt): MNote[] {
  return cellPhrase(r, o, TANGO_CELLS, TANGO_ENDS, false);
}

/** ボサノバの旋律の 1 小節の型（バカラの曲。統合カジノ G6）: 付点・裏拍の連なり・4 拍目の裏で次の小節の和音へ食い込む・頭を休む */
const BOSSA_CELLS: [number, number][][] = [
  [[0, 1.5], [1.5, 2.5]],
  [[0.5, 1], [1.5, 1], [2.5, 1.5]],
  [[0, 1], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]],
  [[0, 3], [3.5, 0.5]],
  [[0, 0.5], [0.5, 1], [1.5, 0.5], [2, 1.5], [3.5, 0.5]],
  [[1, 0.5], [1.5, 2]],
  [[0, 1.5], [1.5, 1], [2.5, 1], [3.5, 0.5]],
];
/** 句の最後の小節（伸ばして終わる。-0.5 は前の小節の 4 拍目の裏から食い込んで伸ばす） */
const BOSSA_ENDS: [number, number][][] = [
  [[0, 3.5]],
  [[0, 1.5], [1.5, 2]],
  [[-0.5, 3.5]],
];

/**
 * ボサノバの旋律の句: 小節ごとに型を選ぶ。付点や裏拍から伸ばす音も和音の音にし、4 拍目の裏の音は次の小節の和音で選ぶ（食い込み）。
 * 弱い音はときどき前と同じ高さを続ける（和音が変わっても同じ音が色を変えて残る、ボサノバらしい旋律）
 */
export function bossaPhrase(r: Rand, o: TangoPhraseOpt): MNote[] {
  return cellPhrase(r, o, BOSSA_CELLS, BOSSA_ENDS, true);
}

/** 小節ごとの型で作る旋律の句（タンゴとボサノバ。bossa のときだけ、食い込み・同じ音を続ける・長い裏拍を強い音にする） */
function cellPhrase(r: Rand, o: TangoPhraseOpt, cells: [number, number][][], ends: [number, number][][], bossa: boolean): MNote[] {
  let on: { beat: number; dur: number }[] = [];
  for (let b = 0; b < o.bars; b++)
    for (const [x, d] of pick(r, b === o.bars - 1 ? ends : cells)) {
      const beat = b * 4 + x;
      if (beat < 0) continue;
      // 食い込みの音より後ろ（前の小節の型の最後）は消し、前の音はそこで止める
      on = on.filter((n) => n.beat < beat);
      const prev = on[on.length - 1];
      if (prev) prev.dur = Math.min(prev.dur, beat - prev.beat);
      on.push({ beat, dur: d });
    }
  const out: MNote[] = [];
  let p = o.start ?? Math.round((o.lo + o.hi) / 2);
  let dir = chance(r, 0.5) ? 1 : -1;
  let back = 0;
  on.forEach((n, i) => {
    // 4 拍目の裏は次の小節の和音（ボサノバの食い込み）
    const c = o.chordAt(bossa && n.beat % 4 === 3.5 ? n.beat + 0.5 : n.beat);
    const isLast = i === on.length - 1;
    const strong = isLast || (n.beat % 1 === 0 && (n.beat % 2 === 0 || n.dur >= 1.5)) || (bossa && n.dur >= 1.5);
    let m: number;
    if (bossa && !strong && chance(r, 0.25) && scaleNotes(c, o.lo, o.hi).includes(p)) {
      m = p;
    } else if (strong) {
      const ct = chordTones(c, o.lo, o.hi);
      let cand: number[] = [];
      if (back === 0 && !isLast && chance(r, 0.2)) {
        // 大きく跳ぶ（端に近ければ逆向き）。そのあと 2 音は戻る向き
        const d = p + dir * 8 > o.hi ? -1 : p + dir * 8 < o.lo ? 1 : dir;
        cand = ct.filter((x) => (x - p) * d >= 7 && (x - p) * d <= 10);
        if (cand.length) {
          dir = -d;
          back = 3;
        }
      }
      // 跳んだあとは戻る向きの和音の音へ
      if (!cand.length && back > 0) cand = ct.filter((x) => (x - p) * dir > 0 && Math.abs(x - p) <= 5);
      if (!cand.length) cand = ct.filter((x) => x !== p && Math.abs(x - p) <= 5);
      m = cand.length ? pick(r, cand) : ct.reduce((a, x) => (Math.abs(x - p) < Math.abs(a - p) ? x : a), ct[0] ?? p);
    } else {
      if (back === 0 && chance(r, 0.2)) dir = -dir;
      const sc = scaleNotes(c, o.lo, o.hi);
      const idx = sc.findIndex((x) => x >= p);
      const step = chance(r, 0.8) ? 1 : 2;
      let j = (idx < 0 ? sc.length - 1 : idx) + dir * step;
      if (j < 0 || j >= sc.length) {
        dir = -dir;
        j = (idx < 0 ? sc.length - 1 : idx) + dir * step;
      }
      m = sc[Math.max(0, Math.min(sc.length - 1, j))] ?? p;
    }
    if (back > 0) back--;
    if (m >= o.hi - 1) dir = -1;
    if (m <= o.lo + 1) dir = 1;
    out.push({ beat: n.beat, dur: n.dur, m, vel: (strong ? 0.86 : 0.72) + r() * 0.14 });
    p = m;
  });
  return out;
}

/** 中華風の旋律の 1 小節の型（シックボーの曲。統合カジノ G7）: 付点 4 分・付点 8 分と 16 分・8 分の連なり・16 分で駆け込む・頭を休む */
const PENTA_CELLS: [number, number][][] = [
  [[0, 1.5], [1.5, 0.5], [2, 2]],
  [[0, 0.75], [0.75, 0.25], [1, 1], [2, 2]],
  [[0, 0.5], [0.5, 0.5], [1, 1], [2, 1.5], [3.5, 0.5]],
  [[0, 1], [1, 0.5], [1.5, 0.5], [2, 1], [3, 1]],
  [[0, 2], [2, 0.75], [2.75, 0.25], [3, 1]],
  [[0.5, 0.5], [1, 1.5], [2.5, 0.5], [3, 1]],
  [[0, 0.25], [0.25, 0.25], [0.5, 0.5], [1, 1], [2, 2]],
];
/** 句の最後の小節（伸ばして終わる。前打ちの短い音から入ることも） */
const PENTA_ENDS: [number, number][][] = [
  [[0, 3.5]],
  [[0, 1], [1, 2.5]],
  [[0, 0.5], [0.5, 3]],
];

export interface PentaPhraseOpt extends TangoPhraseOpt {
  /** 使う音（五音音階の音名） */
  pcs: number[];
  /** 最後の音の音名（主音で終わる・属音で止める など） */
  endPcs: number[];
  /** 小節の型（なければ中華風の型。ファンクのリフは FUNK_CELLS） */
  cells?: [number, number][][];
  /** 最後の小節の型 */
  ends?: [number, number][][];
}

/**
 * ファンクの金管のリフ・ソロの型（クラップスの曲。統合カジノ G8）: 16 分の裏から食って入る、短く切った音の組み合わせ（拍・長さ）
 */
export const FUNK_CELLS: [number, number][][] = [
  [[0, 0.25], [0.5, 0.25], [0.75, 0.5], [1.5, 0.5], [2.5, 0.25], [2.75, 0.75]],
  [[0.75, 0.25], [1, 0.25], [1.5, 0.5], [2.25, 0.25], [2.5, 1]],
  [[0, 0.5], [0.75, 0.25], [1.25, 0.25], [1.5, 0.5], [3, 0.25], [3.25, 0.5]],
  [[0.5, 0.25], [0.75, 0.25], [1, 0.5], [2, 0.25], [2.25, 0.25], [2.5, 0.25], [2.75, 0.75]],
  [[0, 0.75], [1, 0.25], [1.25, 0.25], [1.5, 0.25], [1.75, 1]],
  [[0, 0.25], [0.25, 0.25], [0.5, 0.5], [1.25, 0.25], [1.5, 0.5], [2.5, 0.5], [3, 0.5]],
];
/** リフの最後の小節（短く 1〜2 音で弾みをつけて、2 拍以上伸ばす） */
export const FUNK_ENDS: [number, number][][] = [
  [[0, 0.25], [0.25, 0.25], [0.5, 2]],
  [[0.75, 0.25], [1, 2]],
  [[0, 0.5], [0.5, 0.25], [0.75, 2.25]],
];

/**
 * 中華風の旋律の句（シックボーの曲。統合カジノ G7）: 五音音階の音だけを使う。小節ごとに型を選び、3 小節目は 1 小節目の型を繰り返すことが多い
 * （呼びかけと答え）。強い拍は和音の音（五音音階に入っているもの）で、ときどき 4 度・5 度跳んで、そのあとは逆へ戻る。
 * ほかは音階を隣へ動き（ときどき同じ音を続ける）、最後は決めた音名で伸ばして終わる。
 * 型を渡せばファンクのリフ・ソロにも使う（クラップスの曲。E のブルース音階 E G A B♭ B D と 16 分の型。統合カジノ G8）
 */
export function pentaPhrase(r: Rand, o: PentaPhraseOpt): MNote[] {
  const on: { beat: number; dur: number }[] = [];
  let first: [number, number][] | null = null;
  for (let b = 0; b < o.bars; b++) {
    const cell: [number, number][] = b === o.bars - 1 ? pick(r, o.ends ?? PENTA_ENDS) : b === 2 && first && chance(r, 0.6) ? first : pick(r, o.cells ?? PENTA_CELLS);
    if (b === 0) first = cell;
    for (const [x, d] of cell) on.push({ beat: b * 4 + x, dur: d });
  }
  const inPcs = (m: number) => o.pcs.includes(((m % 12) + 12) % 12);
  const sc: number[] = [];
  for (let m = o.lo; m <= o.hi; m++) if (inPcs(m)) sc.push(m);
  const near = (x: number) => sc.reduce((a, y) => (Math.abs(y - x) < Math.abs(a - x) ? y : a), sc[0]!);
  const out: MNote[] = [];
  let p = near(o.start ?? Math.round((o.lo + o.hi) / 2));
  let dir = chance(r, 0.5) ? 1 : -1;
  let back = 0;
  on.forEach((n, i) => {
    const c = o.chordAt(n.beat);
    const isLast = i === on.length - 1;
    const strong = isLast || (n.beat % 1 === 0 && (n.beat % 2 === 0 || n.dur >= 1.5));
    const ct = chordTones(c, o.lo, o.hi).filter(inPcs);
    let m: number;
    if (isLast) {
      // 決めた音名のうち、和音の音を先に
      const all = sc.filter((x) => o.endPcs.includes(x % 12));
      const inChord = all.filter((x) => ct.includes(x));
      const ends = inChord.length ? inChord : all;
      const close = ends.filter((x) => Math.abs(x - p) <= 7);
      m = close.length ? pick(r, close) : ends.reduce((a, x) => (Math.abs(x - p) < Math.abs(a - p) ? x : a), ends[0] ?? p);
    } else if (strong && ct.length) {
      let cand: number[] = [];
      if (back === 0 && chance(r, 0.18)) {
        // 4 度・5 度跳ぶ（端に近ければ逆向き）。そのあと 2 音は戻る向き
        const d = p + dir * 6 > o.hi ? -1 : p + dir * 6 < o.lo ? 1 : dir;
        cand = ct.filter((x) => (x - p) * d >= 5 && (x - p) * d <= 7);
        if (cand.length) {
          dir = -d;
          back = 3;
        }
      }
      if (!cand.length && back > 0) cand = ct.filter((x) => (x - p) * dir > 0 && Math.abs(x - p) <= 5);
      if (!cand.length) cand = ct.filter((x) => x !== p && Math.abs(x - p) <= 5);
      m = cand.length ? pick(r, cand) : ct.reduce((a, x) => (Math.abs(x - p) < Math.abs(a - p) ? x : a), ct[0]!);
    } else if (!strong && chance(r, 0.1)) {
      m = p;
    } else {
      if (back === 0 && chance(r, 0.25)) dir = -dir;
      const idx = sc.indexOf(p);
      const step = chance(r, 0.75) ? 1 : 2;
      let j = idx + dir * step;
      if (j < 0 || j >= sc.length) {
        dir = -dir;
        j = idx + dir * step;
      }
      m = sc[Math.max(0, Math.min(sc.length - 1, j))]!;
    }
    if (back > 0) back--;
    if (m >= o.hi - 2) dir = -1;
    if (m <= o.lo + 2) dir = 1;
    out.push({ beat: n.beat, dur: n.dur, m, vel: (strong ? 0.86 : 0.72) + r() * 0.14 });
    p = m;
  });
  return out;
}

/** スイング: 8 分音符の裏をどれだけ遅らせるか（0.5 = 跳ねない、0.66 = 3 連） */
export function swingBeat(beat: number, swing: number): number {
  const q = Math.floor(beat + 1e-6);
  const f = beat - q;
  if (Math.abs(f - 0.5) < 1e-6) return q + swing;
  return beat;
}
