// クラップスの台の形と盤の並び（統合カジノ G8 2026-12-15）。
// 台の 3D（craps-table.ts）・サイコロの動き（craps-physics.ts）・台の画面の盤（craps-ui.ts）・部屋の台（craps-corner.ts）で同じ値を使う。
//
// ■ 台の座標（m）: a は席から見て右（台の長い向き）、b はディーラーの側（奥）、y は羅紗の面から上。
//   3D では x = a・z = −b（ディーラーの側が奥〔−z〕）。部屋では台の中心に置いて yaw + π だけ回す（シックボーの羅紗と同じ向き）
// ■ 台は長い桶の形: 羅紗の床（角の丸い長方形）を、高さ CR_TUB.h の壁が囲む。両端の壁はゴムのピラミッド（ダイヤ）で、サイコロはそこに当てる。
//   壁の上は木の縁と革の肘掛け（外の大きさが地図の UG_CR_TABLE と同じ）
// ■ 羅紗の印刷: 両端に同じ盤（左右に映した形）。奥の帯に数の箱（4・5・6・8・9・10）、その手前にドントカム・カム、フィールド、ドントパス・バー、
//   いちばん手前（席の側）にパスライン。真ん中は台の名前と最低額。ポイントの目印（パック）は数の箱に、ポイントがなければドントカムの所に置く
// ■ 台の画面の盤（1 マス = 1。横 14・縦 6.9。上が数の箱、下がパスライン）: 数の箱は 3 段（上の段がドントカムが動いた所とそのオッズ、
//   真ん中がプレイス、下の段がカムが動いた所とそのオッズ）

import { CR_POINTS, CR_SPOTS, UG_CR_TABLE, type CrFx } from '@jiro/core';

/** 羅紗の床の半分の大きさ（a・b）・角の丸み・壁の高さ（m） */
export const CR_TUB = { a: 1.62, b: 0.56, r: 0.26, h: 0.18 } as const;
/** 台の外の縁（半分の大きさ・角の丸み）。地図の UG_CR_TABLE と同じ大きさ */
export const CR_OUT = { a: UG_CR_TABLE.w / 2, b: UG_CR_TABLE.d / 2, r: 0.4 } as const;
/** 部屋の台の羅紗の面の高さ（床から） */
export const CR_FELT_Y = 0.72;
/** 席の a（地図の crapsTable と同じ。左の 2 席は右の端へ、右の 2 席は左の端へ投げる） */
export const CR_SEAT_A = [-1.3, -0.45, 0.45, 1.3] as const;

/** 席から投げる向き（+1 は右の端へ） */
export function crThrowDir(seat: number): 1 | -1 {
  const a = CR_SEAT_A[seat] ?? -0.45;
  return a < 0 ? 1 : -1;
}

// ───────────────────────── 羅紗の印刷（両端の盤） ─────────────────────────

/** 片側の盤（真ん中からの距離 d と b。右の端の形。左の端は a = −d） */
export const CR_HALF = {
  d0: 0.38,
  d1: 1.4,
  /** ドントカムの所の右の端（その右がカム） */
  dcome: 0.6,
  /** 帯の b（奥から）: 数の箱・カム・フィールド・ドントパス・パスライン */
  num: [0.22, 0.5],
  come: [-0.02, 0.22],
  field: [-0.25, -0.02],
  dpass: [-0.36, -0.25],
  pass: [-0.52, -0.36],
} as const;

/** 数の箱の d（真ん中） */
export function crNumD(n: number): number {
  const i = CR_POINTS.indexOf(n as (typeof CR_POINTS)[number]);
  const w = (CR_HALF.d1 - CR_HALF.d0) / 6;
  return CR_HALF.d0 + (Math.max(0, i) + 0.5) * w;
}

/** パックを置く所（side: +1 は右の端・−1 は左の端。point が null なら OFF の所） */
export function crPuckAt(side: 1 | -1, point: number | null): { a: number; b: number } {
  if (point === null) return { a: side * ((CR_HALF.d0 + CR_HALF.dcome) / 2), b: (CR_HALF.come[0] + CR_HALF.come[1]) / 2 };
  return { a: side * crNumD(point), b: CR_HALF.num[1] - 0.075 };
}

const NUM_WORD: Record<number, string> = { 4: '4', 5: '5', 6: 'SIX', 8: '8', 9: 'NINE', 10: '10' };

/**
 * 台の羅紗の絵（深い青に白と金の印刷）。canvas の上がディーラーの側（+b）、左が −a。
 * 端の盤は真ん中から外へ: 数の箱は 4 が真ん中の側
 */
export function drawCrapsFelt(c: CanvasRenderingContext2D, W: number, H: number, minBet: number): void {
  const A = CR_TUB.a;
  const B = CR_TUB.b;
  const X = (a: number) => ((a + A) / (2 * A)) * W;
  const Y = (b: number) => ((B - b) / (2 * B)) * H;
  const U = W / (2 * A);
  const g = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.55);
  g.addColorStop(0, '#1d4796');
  g.addColorStop(1, '#0c2257');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < 6000; i++) {
    c.fillStyle = `rgba(0,0,0,${0.03 + ((i * 7) % 5) * 0.012})`;
    c.fillRect((i * 53) % W, (i * 97) % H, 2, 2);
  }
  const WHITE = '#f3f0e4';
  const GOLD = '#f1cd6b';
  const font = (wt: number, m: number, serif = true) => `${wt} ${Math.round(m * U)}px ${serif ? "Georgia, 'Times New Roman', serif" : "'Hiragino Sans', 'Noto Sans JP', sans-serif"}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const box = (a0: number, a1: number, b0: number, b1: number, lw = 0.006) => {
    c.lineWidth = Math.max(2, lw * U);
    c.strokeRect(Math.min(X(a0), X(a1)), Y(b1), Math.abs(X(a1) - X(a0)), Y(b0) - Y(b1));
  };
  for (const side of [1, -1] as const) {
    const L = CR_HALF;
    const a = (d: number) => side * d;
    const mid = (d0: number, d1: number) => X(a((d0 + d1) / 2));
    c.strokeStyle = WHITE;
    // 数の箱
    const w = (L.d1 - L.d0) / 6;
    CR_POINTS.forEach((n, i) => {
      const d0 = L.d0 + i * w;
      box(a(d0), a(d0 + w), L.num[0], L.num[1]);
      c.fillStyle = WHITE;
      c.font = font(800, NUM_WORD[n]!.length > 2 ? 0.05 : 0.085);
      c.fillText(NUM_WORD[n]!, mid(d0, d0 + w), Y(L.num[0] + 0.12));
      // ドントカムの印の帯（上の細い所）
      c.lineWidth = Math.max(1, 0.003 * U);
      c.beginPath();
      c.moveTo(Math.min(X(a(d0)), X(a(d0 + w))), Y(L.num[1] - 0.055));
      c.lineTo(Math.max(X(a(d0)), X(a(d0 + w))), Y(L.num[1] - 0.055));
      c.stroke();
    });
    // ドントカム・カム
    box(a(L.d0), a(L.dcome), L.come[0], L.come[1]);
    box(a(L.dcome), a(L.d1), L.come[0], L.come[1]);
    c.fillStyle = WHITE;
    c.font = font(700, 0.032);
    c.fillText("DON'T", mid(L.d0, L.dcome), Y(0.16));
    c.fillText('COME', mid(L.d0, L.dcome), Y(0.125));
    c.fillText('BAR', mid(L.d0, L.dcome), Y(0.035));
    c.fillStyle = '#e8483c';
    c.font = font(900, 0.05);
    c.fillText('COME', mid(L.dcome, L.d1), Y(0.1));
    // フィールド（2 と 12 は丸で囲んで 3 倍）
    c.strokeStyle = WHITE;
    box(a(L.d0), a(L.d1), L.field[0], L.field[1]);
    c.fillStyle = GOLD;
    c.font = font(900, 0.04);
    c.fillText('FIELD', mid(L.d0, L.d1), Y(-0.06));
    const nums = [2, 3, 4, 9, 10, 11, 12];
    nums.forEach((n, i) => {
      const d = L.d0 + 0.08 + (i * (L.d1 - L.d0 - 0.16)) / 6;
      const x = X(a(d));
      const y = Y(-0.155);
      c.fillStyle = WHITE;
      c.font = font(800, 0.042);
      c.fillText(String(n), x, y);
      if (n === 2 || n === 12) {
        c.strokeStyle = GOLD;
        c.lineWidth = Math.max(1.5, 0.004 * U);
        c.beginPath();
        c.arc(x, y, 0.034 * U, 0, Math.PI * 2);
        c.stroke();
        c.fillStyle = GOLD;
        c.font = font(700, 0.018);
        c.fillText('TRIPLE', x, y + 0.05 * U);
      }
    });
    // ドントパス・バー（12 は引き分け）とパスライン
    c.strokeStyle = WHITE;
    box(a(L.d0), a(L.d1), L.dpass[0], L.dpass[1]);
    c.fillStyle = WHITE;
    c.font = font(700, 0.038);
    c.fillText("DON'T PASS BAR  ·  12 PUSH", mid(L.d0, L.d1), Y((L.dpass[0] + L.dpass[1]) / 2));
    box(a(L.d0), a(L.d1), L.pass[0], L.pass[1], 0.008);
    c.fillStyle = GOLD;
    c.font = font(900, 0.07);
    c.fillText('PASS LINE', mid(L.d0, L.d1), Y((L.pass[0] + L.pass[1]) / 2));
  }
  // 真ん中: 台の名前と最低額
  c.fillStyle = GOLD;
  c.font = font(900, 0.11);
  c.fillText('CRAPS', X(0), Y(0.16));
  c.fillStyle = WHITE;
  c.font = font(700, 0.034);
  c.fillText('♛  JIRO GRAND CASINO  ♛', X(0), Y(0.04));
  c.font = font(600, 0.026);
  c.fillText(`MINIMUM ¥${minBet.toLocaleString('en-US')} EACH`, X(0), Y(-0.03));
  c.fillText('ODDS 2X  ·  FIELD 2 & 12 PAY TRIPLE', X(0), Y(-0.08));
  c.strokeStyle = GOLD;
  c.lineWidth = Math.max(2, 0.004 * U);
  c.strokeRect(X(-0.33), Y(0.27), X(0.33) - X(-0.33), Y(-0.15) - Y(0.27));
  // 端（ダイヤの壁の前）: 投げる所の印
  for (const side of [1, -1]) {
    c.save();
    c.translate(X(side * 1.51), Y(0));
    c.rotate(side * Math.PI / 2);
    c.fillStyle = 'rgba(243,240,228,0.55)';
    c.font = font(700, 0.03);
    c.fillText('◆ HIT THE BACK WALL ◆', 0, 0);
    c.restore();
  }
}

// ───────────────────────── 台の画面の盤 ─────────────────────────

export type CrZoneKind = 'dcPt' | 'place' | 'comePt' | 'dcome' | 'come' | 'field' | 'dpass' | 'dpo' | 'pass' | 'po';

export interface CrZone {
  /** 押したときに賭ける所（CR_SPOTS の ID） */
  id: string;
  kind: CrZoneKind;
  num: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const CR_BOARD = { w: 14, h: 6.9 } as const;

function makeZones(): CrZone[] {
  const z: CrZone[] = [];
  const add = (id: string, kind: CrZoneKind, num: number | null, x: number, y: number, w: number, h: number) => z.push({ id, kind, num, x, y, w, h });
  const bw = CR_BOARD.w / 6;
  CR_POINTS.forEach((n, i) => {
    add(`dco${n}`, 'dcPt', n, i * bw, 0, bw, 0.7);
    add(`p${n}`, 'place', n, i * bw, 0.7, bw, 1.25);
    add(`co${n}`, 'comePt', n, i * bw, 1.95, bw, 0.7);
  });
  add('dcome', 'dcome', null, 0, 2.65, 2.6, 1.3);
  add('come', 'come', null, 2.6, 2.65, 11.4, 1.3);
  add('field', 'field', null, 0, 3.95, 14, 1.2);
  add('dpass', 'dpass', null, 0, 5.15, 10.4, 0.8);
  add('dpo', 'dpo', null, 10.4, 5.15, 3.6, 0.8);
  add('pass', 'pass', null, 0, 5.95, 10.4, 0.95);
  add('po', 'po', null, 10.4, 5.95, 3.6, 0.95);
  return z;
}

/** 盤の所（30。押すとその所に賭ける） */
export const CR_ZONES: readonly CrZone[] = makeZones();
export const CR_ZONE_BY_ID: ReadonlyMap<string, CrZone> = new Map(CR_ZONES.map((z) => [z.id, z]));

/** 賭けのチップを置く所（盤の所と、その中の位置 0〜1）。数に動いたカム・ドントカムは、そのオッズの所の左に置く */
export function crChipAt(spot: string): { zone: CrZone; fx: number; fy: number } | null {
  const sp = CR_SPOTS.get(spot);
  if (!sp) return null;
  const n = sp.num;
  switch (sp.kind) {
    case 'comePt':
      return { zone: CR_ZONE_BY_ID.get(`co${n}`)!, fx: 0.3, fy: 0.55 };
    case 'comeOdds':
      return { zone: CR_ZONE_BY_ID.get(`co${n}`)!, fx: 0.72, fy: 0.55 };
    case 'dcomePt':
      return { zone: CR_ZONE_BY_ID.get(`dco${n}`)!, fx: 0.3, fy: 0.55 };
    case 'dcomeOdds':
      return { zone: CR_ZONE_BY_ID.get(`dco${n}`)!, fx: 0.72, fy: 0.55 };
    case 'place':
      return { zone: CR_ZONE_BY_ID.get(`p${n}`)!, fx: 0.5, fy: 0.68 };
    default: {
      const z = CR_ZONE_BY_ID.get(spot);
      return z ? { zone: z, fx: 0.5, fy: 0.62 } : null;
    }
  }
}

/** その盤の所に置かれる賭けの所（チップを下げるとき） */
export function crSpotsInZone(zoneId: string): string[] {
  return [...CR_SPOTS.keys()].filter((k) => crChipAt(k)?.zone.id === zoneId);
}

/** 配当の書き方（盤の所の下の小さな字） */
export function crPayText(z: CrZone): string {
  switch (z.kind) {
    case 'place':
      return z.num === 4 || z.num === 10 ? '儲け 9:5' : z.num === 5 || z.num === 9 ? '儲け 7:5' : '儲け 7:6';
    case 'comePt':
    case 'dcPt':
      return 'オッズ';
    case 'field':
      return '2倍・2と12は3倍';
    case 'po':
    case 'dpo':
      return '本当の確率（2倍まで）';
    default:
      return '2倍';
  }
}

/** オッズの戻り（賭け金を含む。画面の説明） */
export function crOddsText(n: number, lay: boolean): string {
  const r: Record<number, [string, string]> = { 4: ['3倍', '1.5倍'], 10: ['3倍', '1.5倍'], 5: ['2.5倍', '約1.67倍'], 9: ['2.5倍', '約1.67倍'], 6: ['2.2倍', '約1.83倍'], 8: ['2.2倍', '約1.83倍'] };
  return r[n]?.[lay ? 1 : 0] ?? '';
}

// ───────────────────────── サイコロの絵 ─────────────────────────

const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};
export const CR_PIPS = PIPS;

/** 画面のサイコロの絵（カジノの赤い透きとおったサイコロに白い目。決まった中身だけなので innerHTML に入れてよい） */
export function crDieSvg(n: number): string {
  const dots = (PIPS[n] ?? []).map(([x, y]) => `<circle cx="${12 + x * 5.4}" cy="${12 + y * 5.4}" r="2.15" fill="#fffaf2"/>`).join('');
  return `<svg viewBox="0 0 24 24" class="crx-die" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="3.4" fill="#c4121c" stroke="#ff8a8a" stroke-width="0.8"/><rect x="3" y="2.4" width="18" height="6" rx="3" fill="rgba(255,255,255,0.16)"/>${dots}</svg>`;
}

/** 出目の色分け（履歴）: 7・2/3/12・11・数 */
export function crRollClass(sum: number): string {
  if (sum === 7) return 'c-seven';
  if (sum === 2 || sum === 3 || sum === 12) return 'c-craps';
  if (sum === 11) return 'c-yo';
  return 'c-num';
}

/**
 * はじいた指の動き（画面の px と、指が動いた時刻 ms）から投げ方を決める。dir: 投げる端（+1 は右）。
 * 強さ: 離す前の指の速さ。向き: 投げる端へ斜め上（45°）が奥の壁の真ん中、上へ立てるほど奥（ディーラーの側）、横へ寝かせるほど手前。
 * 短い動き（押しただけ）は 'tap'、投げる端と反対へ動かしたら 'back'（投げない）。離す前に止めても、全体の向きと速さで投げる
 */
export function crFlick(pts: readonly { x: number; y: number; t: number }[], dir: 1 | -1): CrFx | 'tap' | 'back' {
  const p0 = pts[0];
  const last = pts[pts.length - 1];
  if (!p0 || !last || Math.hypot(last.x - p0.x, last.y - p0.y) < 30) return 'tap';
  // 離す前の動き: 最後の 0.12 秒か、最後の 3 点の長い方
  let i = Math.max(0, pts.length - 3);
  while (i > 0 && last.t - pts[i - 1]!.t <= 120) i--;
  let first = pts[i]!;
  if (Math.hypot(last.x - first.x, last.y - first.y) < 12) first = p0;
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  if (-dy + dx * dir <= 0) return 'back';
  const speed = Math.hypot(dx, dy) / Math.max(16, last.t - first.t);
  const ang = Math.atan2(-dy, dx * dir);
  const p = Math.min(1, Math.max(0, (speed - 0.4) / 2.2));
  const a = Math.min(1, Math.max(-1, (ang - Math.PI / 4) / (Math.PI / 4)));
  return { p: Math.round(p * 1000) / 1000, a: Math.round(a * 1000) / 1000 };
}
