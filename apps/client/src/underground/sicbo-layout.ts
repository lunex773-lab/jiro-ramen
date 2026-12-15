// シックボーの盤の並び（統合カジノ G7 2026-12-15）。台の画面の盤（sicbo-ui.ts）と、部屋の台の羅紗の印刷・当たりの明かり（sicbo-corner.ts）で同じ並びを使う。
// 盤の座標は 1 マス = 1（横 14・縦 5.1）。上がディーラーの側（奥）、下が席の側（手前）。
//   1 段目: 左に小（4〜10）と奇数、右に大（11〜17）と偶数。そのあいだの上にペア 6、下にゾロ目の指定 3・どれかのゾロ目・ゾロ目の指定 3
//   2 段目: 合計 4〜17（14）
//   3 段目: 2 つの目の組み合わせ（15）
//   4 段目: 1 つの目（6）
// 羅紗は台の a（席から見て右）・b（ディーラーの方）の m で、盤は台の席の側に置き、奥の真ん中に電動シェーカーを置く

import { SB_SPOTS, SB_TOTAL_MULT, UG_SB_SHAKER } from '@jiro/core';

export interface SbZone {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const SB_BOARD = { w: 14, h: 5.1 } as const;

function makeZones(): SbZone[] {
  const z: SbZone[] = [];
  const add = (id: string, x: number, y: number, w: number, h: number) => z.push({ id, x, y, w, h });
  add('small', 0, 0, 2.5, 1.3);
  add('odd', 0, 1.3, 2.5, 0.7);
  add('big', 11.5, 0, 2.5, 1.3);
  add('even', 11.5, 1.3, 2.5, 0.7);
  for (let n = 1; n <= 6; n++) add(`d${n}`, 2.5 + (n - 1) * 1.5, 0, 1.5, 1);
  for (let n = 1; n <= 3; n++) add(`tr${n}`, 2.5 + (n - 1) * 1.2, 1, 1.2, 1);
  add('tra', 6.1, 1, 1.8, 1);
  for (let n = 4; n <= 6; n++) add(`tr${n}`, 7.9 + (n - 4) * 1.2, 1, 1.2, 1);
  for (let n = 4; n <= 17; n++) add(`t${n}`, n - 4, 2, 1, 1.1);
  let i = 0;
  for (let a = 1; a <= 6; a++) for (let b = a + 1; b <= 6; b++) add(`c${a}${b}`, (i++ * 14) / 15, 3.1, 14 / 15, 1.1);
  for (let n = 1; n <= 6; n++) add(`s${n}`, ((n - 1) * 14) / 6, 4.2, 14 / 6, 0.9);
  return z;
}

/** 賭ける所の四角（52。SB_SPOTS と同じ） */
export const SB_ZONES: readonly SbZone[] = makeZones();
export const SB_ZONE_BY_ID: ReadonlyMap<string, SbZone> = new Map(SB_ZONES.map((z) => [z.id, z]));

/** 台の上の羅紗（台の中心からの a・b の m）と、その中の盤の位置（盤の 1 マスの m） */
export const SB_FELT = { a0: -1.42, a1: 1.42, b0: -0.5, b1: 0.66 } as const;
export const SB_LAYOUT = { u: 2.16 / SB_BOARD.w, a0: -1.08, b0: -0.47 } as const;
/** 盤の座標（x・y）を台の a・b に */
export function sbBoardToTable(x: number, y: number): { a: number; b: number } {
  return { a: SB_LAYOUT.a0 + x * SB_LAYOUT.u, b: SB_LAYOUT.b0 + (SB_BOARD.h - y) * SB_LAYOUT.u };
}
/** 電動シェーカーの台座の半径（ガラスのドームの外の縁） */
export const SB_BASE_R = 0.112;
export const SB_SHAKER_AT = UG_SB_SHAKER;

/** 配当の書き方（賭け金を含めて戻る額） */
export function sbPayText(id: string): string {
  const s = SB_SPOTS.get(id);
  if (!s) return '';
  if (s.kind === 'single') return '2・3・4倍';
  if (s.kind === 'total') return `${SB_TOTAL_MULT[s.nums[0]!]}倍`;
  return `${s.mult}倍`;
}

/** サイコロの目の位置（-1〜1） */
const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};
/** 中国のサイコロ: 1 と 4 の目は赤（1 は大きい） */
export const pipRed = (n: number) => n === 1 || n === 4;

/** 画面のサイコロの絵（SVG の文字列。決まった中身だけなので innerHTML に入れてよい） */
export function dieSvg(n: number): string {
  const red = pipRed(n);
  const r = n === 1 ? 3.6 : 2.1;
  const dots = (PIPS[n] ?? [])
    .map(([x, y]) => `<circle cx="${12 + x * 5.6}" cy="${12 + y * 5.6}" r="${r}" fill="${red ? '#d3202a' : '#1b1715'}"/>`)
    .join('');
  return `<svg viewBox="0 0 24 24" class="sbx-die" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="5" fill="#fbf7ee" stroke="#b9ab8a" stroke-width="1"/>${dots}</svg>`;
}

/** canvas にサイコロを描く（中心 x・y、1 辺 s） */
export function drawDie(c: CanvasRenderingContext2D, x: number, y: number, s: number, n: number, lit = false): void {
  const r = s * 0.2;
  c.save();
  c.fillStyle = lit ? '#fffbe8' : '#f4eedf';
  c.strokeStyle = lit ? '#ffe08a' : '#b9ab8a';
  c.lineWidth = Math.max(1, s * 0.05);
  c.beginPath();
  c.roundRect(x - s / 2, y - s / 2, s, s, r);
  c.fill();
  c.stroke();
  const red = pipRed(n);
  c.fillStyle = red ? '#c81c25' : '#1b1715';
  const pr = n === 1 ? s * 0.15 : s * 0.088;
  for (const [px, py] of PIPS[n] ?? []) {
    c.beginPath();
    c.arc(x + px * s * 0.24, y + py * s * 0.24, pr, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/** 盤の 1 つの所の中身の描き方（羅紗の印刷） */
function drawZone(c: CanvasRenderingContext2D, z: SbZone, px: (x: number) => number, py: (y: number) => number, U: number, lit: boolean, PRINT: string): void {
  const x0 = px(z.x);
  const y0 = py(z.y);
  const w = z.w * U;
  const hh = z.h * U;
  const cx = x0 + w / 2;
  const cy = y0 + hh / 2;
  if (lit) {
    // 当たり: 羅紗の下から光る（中が明るく、縁が金に光る）
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, hh) * 0.75);
    g.addColorStop(0, 'rgba(255,236,160,0.95)');
    g.addColorStop(1, 'rgba(255,170,40,0.55)');
    c.fillStyle = g;
    c.fillRect(x0 + 2, y0 + 2, w - 4, hh - 4);
  }
  c.strokeStyle = lit ? '#fff2b0' : PRINT;
  c.lineWidth = lit ? Math.max(3, U * 0.05) : Math.max(1.5, U * 0.025);
  c.strokeRect(x0 + 1, y0 + 1, w - 2, hh - 2);
  const s = SB_SPOTS.get(z.id)!;
  const ink = lit ? '#3a1600' : PRINT;
  const pay = sbPayText(z.id);
  c.fillStyle = ink;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const font = (wt: number, size: number) => `${wt} ${Math.round(size)}px 'Hiragino Mincho ProN', 'Noto Serif JP', Georgia, serif`;
  const payLine = (y: number) => {
    c.fillStyle = lit ? '#5a2600' : '#f3d27a';
    c.font = font(700, U * 0.2);
    c.fillText(pay, cx, y);
    c.fillStyle = ink;
  };
  const ds = Math.min(U * 0.3, (w * 0.8) / 3.4);
  switch (s.kind) {
    case 'bigsmall': {
      c.font = font(900, U * 0.62);
      c.fillText(z.id === 'big' ? '大' : '小', cx, cy - U * 0.2);
      c.font = font(700, U * 0.19);
      c.fillText(z.id === 'big' ? 'BIG 11–17' : 'SMALL 4–10', cx, cy + U * 0.22);
      payLine(cy + U * 0.45);
      break;
    }
    case 'oddeven':
      c.font = font(800, U * 0.3);
      c.fillText(z.id === 'odd' ? '奇数 ODD' : '偶数 EVEN', cx, cy - U * 0.08);
      payLine(cy + U * 0.2);
      break;
    case 'total':
      c.font = font(900, U * 0.46);
      c.fillText(String(s.nums[0]), cx, cy - U * 0.16);
      payLine(cy + U * 0.28);
      break;
    case 'double':
      drawDie(c, cx - ds * 0.58, cy - U * 0.14, ds, s.nums[0]!, lit);
      drawDie(c, cx + ds * 0.58, cy - U * 0.14, ds, s.nums[0]!, lit);
      payLine(cy + U * 0.3);
      break;
    case 'triple':
      for (let k = -1; k <= 1; k++) drawDie(c, cx + k * ds * 1.08, cy - U * 0.14, ds * 0.92, s.nums[0]!, lit);
      payLine(cy + U * 0.3);
      break;
    case 'anytriple':
      c.font = font(800, U * 0.22);
      c.fillText('ゾロ目 ANY', cx, cy - U * 0.27);
      for (let k = 0; k < 3; k++) drawDie(c, cx + (k - 1) * ds * 1.15, cy + U * 0.02, ds * 0.8, [1, 3, 6][k]!, lit);
      payLine(cy + U * 0.32);
      break;
    case 'combo':
      drawDie(c, cx, cy - U * 0.3, ds * 0.95, s.nums[0]!, lit);
      drawDie(c, cx, cy + U * 0.02, ds * 0.95, s.nums[1]!, lit);
      payLine(cy + U * 0.38);
      break;
    case 'single':
      drawDie(c, cx, cy - U * 0.12, Math.min(U * 0.46, hh * 0.5), s.nums[0]!, lit);
      payLine(cy + U * 0.3);
      break;
  }
}

/**
 * 台の羅紗の絵（深い赤に金の印刷）。lit の所は下から光る（当たりの所）。canvas の上がディーラーの側、左が席から見て左
 */
export function drawSicboFelt(c: CanvasRenderingContext2D, W: number, H: number, minBet: number, lit: ReadonlySet<string> | null): void {
  const PRINT = '#d8b45a';
  const FW = SB_FELT.a1 - SB_FELT.a0;
  const FH = SB_FELT.b1 - SB_FELT.b0;
  const X = (a: number) => ((a - SB_FELT.a0) / FW) * W;
  const Y = (b: number) => ((SB_FELT.b1 - b) / FH) * H;
  const g = c.createRadialGradient(W / 2, H * 0.2, 0, W / 2, H * 0.4, W * 0.6);
  g.addColorStop(0, '#7a1520');
  g.addColorStop(1, '#4a0a10');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < 3000; i++) {
    c.fillStyle = `rgba(0,0,0,${0.03 + ((i * 7) % 5) * 0.012})`;
    c.fillRect((i * 53) % W, (i * 97) % H, 2, 2);
  }
  // 盤
  const U = (SB_LAYOUT.u / FW) * W;
  const tl = sbBoardToTable(0, 0);
  const ox = X(tl.a);
  const oy = Y(tl.b);
  const px = (x: number) => ox + x * U;
  const py = (y: number) => oy + y * U;
  c.strokeStyle = PRINT;
  c.lineWidth = Math.max(3, U * 0.05);
  c.strokeRect(px(-0.12), py(-0.12), (SB_BOARD.w + 0.24) * U, (SB_BOARD.h + 0.24) * U);
  for (const z of SB_ZONES) drawZone(c, z, px, py, U, !!lit?.has(z.id), PRINT);
  // 奥（電動シェーカーの両わき）: 紋章と名前・最低額
  const sy = Y(SB_SHAKER_AT.b);
  c.fillStyle = PRINT;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = `900 ${Math.round(U * 0.62)}px 'Hiragino Mincho ProN', 'Noto Serif JP', Georgia, serif`;
  c.fillText('骰 寶', X(-0.62), sy - U * 0.12);
  c.font = `700 ${Math.round(U * 0.24)}px Georgia, 'Times New Roman', serif`;
  c.fillText('SIC BO', X(-0.62), sy + U * 0.36);
  c.font = `700 ${Math.round(U * 0.22)}px Georgia, 'Times New Roman', serif`;
  c.fillText('♛  JIRO GRAND CASINO  ♛', X(0.62), sy - U * 0.16);
  c.font = `600 ${Math.round(U * 0.19)}px Georgia, 'Times New Roman', serif`;
  c.fillText(`MINIMUM ¥${minBet.toLocaleString('en-US')} EACH`, X(0.62), sy + U * 0.18);
  // シェーカーの台座の下の金の輪
  c.strokeStyle = PRINT;
  c.lineWidth = Math.max(2, U * 0.04);
  c.beginPath();
  c.arc(X(SB_SHAKER_AT.a), sy, (((SB_BASE_R + 0.03) / FW) * W), 0, Math.PI * 2);
  c.stroke();
}
