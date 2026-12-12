// バカラの罫線を描く（統合カジノ G6 2026-12-12）。座った人の画面と、部屋の台の電光掲示板（3D の絵）で同じ絵を使う。
// 並び（本物の掲示板と同じ形）:
//   上の 6 段: 左に珠盤路（塗りの丸に B・P・T）、右に大路（輪。タイは緑の斜線と数）
//   その下: 大眼仔（小さな輪）、いちばん下: 左に小路（小さな塗りの丸）・右に曱甴路（斜線）
// マス目の大きさは高さで決める（上の 6 段 + 下の小さなマスの 6 段 = 大きなマス 12 段分）。入りきらないときは新しい方を見せる

import { BC_DERIVED, BC_ROAD_ROWS, bcBeadPlate, bcBigLens, bcBigRoad, bcColumns, bcDerived, bcLayout, type BcPlaced, type BcResult } from '@jiro/core';

export const ROAD_COLOR = { B: '#d0202a', P: '#1f5fd0', T: '#16944a' } as const;

export interface RoadTheme {
  bg: string;
  grid: string;
  grid2: string;
}

/** 白い紙の罫線（座った人の画面） */
export const ROAD_PAPER: RoadTheme = { bg: '#fbfaf6', grid: 'rgba(40, 40, 60, 0.2)', grid2: 'rgba(40, 40, 60, 0.08)' };
/** 光る掲示板（部屋の 3D。少し暗い白） */
export const ROAD_BOARD: RoadTheme = { bg: '#f3f1ea', grid: 'rgba(40, 40, 60, 0.26)', grid2: 'rgba(40, 40, 60, 0.1)' };

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 入りきらないときに、右の端に空けておく列 */
function offsetOf<T>(cells: readonly BcPlaced<T>[], cols: number): number {
  let max = -1;
  for (const c of cells) max = Math.max(max, c.x);
  return max + 1 >= cols ? max + 2 - cols : 0;
}

function grid(ctx: CanvasRenderingContext2D, b: Box, cell: number, th: RoadTheme, major: number): void {
  ctx.fillStyle = th.bg;
  ctx.fillRect(b.x, b.y, b.w, b.h);
  const cols = Math.floor(b.w / cell + 1e-6);
  const rows = Math.round(b.h / cell);
  ctx.lineWidth = 1;
  for (let i = 0; i <= cols; i++) {
    ctx.strokeStyle = i % major === 0 ? th.grid : th.grid2;
    ctx.beginPath();
    ctx.moveTo(Math.round(b.x + i * cell) + 0.5, b.y);
    ctx.lineTo(Math.round(b.x + i * cell) + 0.5, b.y + rows * cell);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    ctx.strokeStyle = j % major === 0 ? th.grid : th.grid2;
    ctx.beginPath();
    ctx.moveTo(b.x, Math.round(b.y + j * cell) + 0.5);
    ctx.lineTo(b.x + cols * cell, Math.round(b.y + j * cell) + 0.5);
    ctx.stroke();
  }
}

/** 罫線をすべて描く。mark: いちばん新しいマスを光らせる（出たばかりのとき） */
export function drawRoads(ctx: CanvasRenderingContext2D, box: Box, rs: readonly BcResult[], th: RoadTheme = ROAD_PAPER, mark = false): void {
  const s = box.h / 12;
  const totalCols = Math.floor(box.w / s);
  const beadCols = Math.max(6, Math.round(totalCols * 0.3));
  const bigCols = totalCols - beadCols;
  const half = s / 2;
  const bead: Box = { x: box.x, y: box.y, w: beadCols * s, h: 6 * s };
  const big: Box = { x: box.x + beadCols * s, y: box.y, w: bigCols * s, h: 6 * s };
  const eye: Box = { x: box.x, y: box.y + 6 * s, w: totalCols * s, h: 3 * s };
  const halfCols = Math.floor((totalCols * 2) / 2);
  const small: Box = { x: box.x, y: box.y + 9 * s, w: (halfCols / 2) * s, h: 3 * s };
  const roach: Box = { x: box.x + (halfCols / 2) * s, y: box.y + 9 * s, w: (totalCols - halfCols / 2) * s, h: 3 * s };
  ctx.save();
  grid(ctx, bead, s, th, 1);
  grid(ctx, big, s, th, 1);
  grid(ctx, eye, half, th, 2);
  grid(ctx, small, half, th, 2);
  grid(ctx, roach, half, th, 2);
  // 区切りの太い線
  ctx.strokeStyle = 'rgba(30, 30, 50, 0.55)';
  ctx.lineWidth = Math.max(1.5, s * 0.08);
  ctx.beginPath();
  ctx.moveTo(big.x, box.y);
  ctx.lineTo(big.x, box.y + 6 * s);
  ctx.moveTo(box.x, eye.y);
  ctx.lineTo(box.x + totalCols * s, eye.y);
  ctx.moveTo(box.x, small.y);
  ctx.lineTo(box.x + totalCols * s, small.y);
  ctx.moveTo(roach.x, small.y);
  ctx.lineTo(roach.x, small.y + 3 * s);
  ctx.stroke();

  // 珠盤路
  const beads = bcBeadPlate(rs);
  const bo = offsetOf(beads, beadCols);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${s * 0.5}px Arial, 'Helvetica Neue', sans-serif`;
  beads.forEach((c, i) => {
    const cx = c.x - bo;
    if (cx < 0) return;
    const px = bead.x + (cx + 0.5) * s;
    const py = bead.y + (c.y + 0.5) * s;
    ctx.fillStyle = ROAD_COLOR[c.v.w];
    ctx.beginPath();
    ctx.arc(px, py, s * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(c.v.w, px, py + s * 0.02);
    if (mark && i === beads.length - 1) ring(ctx, px, py, s * 0.5);
  });

  // 大路（論理の列をドラゴンテールで置く）
  const { cols, leadTies } = bcBigRoad(rs);
  const bigCells = bcLayout(cols);
  const go = offsetOf(bigCells, bigCols);
  const lw = Math.max(1.5, s * 0.12);
  bigCells.forEach((c, i) => {
    const cx = c.x - go;
    if (cx < 0) return;
    const px = big.x + (cx + 0.5) * s;
    const py = big.y + (c.y + 0.5) * s;
    ctx.strokeStyle = ROAD_COLOR[c.v.w];
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(px, py, s * 0.36, 0, Math.PI * 2);
    ctx.stroke();
    if (c.v.ties > 0) tieMark(ctx, px, py, s, c.v.ties);
    if (mark && i === bigCells.length - 1 && rs[rs.length - 1]?.w !== 'T') ring(ctx, px, py, s * 0.5);
  });
  if (leadTies > 0) tieMark(ctx, big.x + 0.5 * s, big.y + 0.5 * s, s, leadTies);

  // 下の 3 つ
  const lens = bcBigLens(rs);
  const boxes = [eye, small, roach];
  BC_DERIVED.forEach(({ k }, n) => {
    const b = boxes[n]!;
    const seq = bcDerived(lens, k);
    const cells = bcLayout(bcColumns(seq));
    const cols2 = Math.floor(b.w / half + 1e-6);
    const o = offsetOf(cells, cols2);
    for (const c of cells) {
      const cx = c.x - o;
      if (cx < 0) continue;
      const px = b.x + (cx + 0.5) * half;
      const py = b.y + (c.y + 0.5) * half;
      derivedMark(ctx, n, c.v, px, py, half);
    }
  });
  ctx.restore();
}

/** 下の罫線の印（n: 0 大眼仔の輪・1 小路の塗りの丸・2 曱甴路の斜線）。予測の印にも使う */
export function derivedMark(ctx: CanvasRenderingContext2D, n: number, col: 'R' | 'U', px: number, py: number, cell: number): void {
  const color = col === 'R' ? ROAD_COLOR.B : ROAD_COLOR.P;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (n === 0) {
    ctx.lineWidth = Math.max(1.2, cell * 0.16);
    ctx.beginPath();
    ctx.arc(px, py, cell * 0.32, 0, Math.PI * 2);
    ctx.stroke();
  } else if (n === 1) {
    ctx.beginPath();
    ctx.arc(px, py, cell * 0.36, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.lineWidth = Math.max(1.4, cell * 0.2);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px - cell * 0.32, py + cell * 0.32);
    ctx.lineTo(px + cell * 0.32, py - cell * 0.32);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
}

/** 大路のタイの印（緑の斜線。2 回以上は数） */
function tieMark(ctx: CanvasRenderingContext2D, px: number, py: number, s: number, n: number): void {
  ctx.strokeStyle = ROAD_COLOR.T;
  ctx.lineWidth = Math.max(1.5, s * 0.12);
  ctx.beginPath();
  ctx.moveTo(px + s * 0.3, py - s * 0.3);
  ctx.lineTo(px - s * 0.3, py + s * 0.3);
  ctx.stroke();
  if (n > 1) {
    ctx.fillStyle = ROAD_COLOR.T;
    ctx.font = `900 ${s * 0.5}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), px, py + s * 0.02);
  }
}

function ring(ctx: CanvasRenderingContext2D, px: number, py: number, r: number): void {
  ctx.strokeStyle = 'rgba(255, 196, 40, 0.95)';
  ctx.lineWidth = Math.max(1.5, r * 0.2);
  ctx.beginPath();
  ctx.arc(px, py, r, 0, Math.PI * 2);
  ctx.stroke();
}

export { BC_ROAD_ROWS };
