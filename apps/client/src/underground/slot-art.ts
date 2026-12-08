// スロットの図柄の絵（オリジナル。実在機種の図柄は使わない）。Canvas 2D で描き、台の画面（3D）と遊ぶ画面の両方で使う。
// 赤7・青7・BAR・ベル・チェリー・スイカ・リプレイ
import { SLOT, SLOT_REELS, type SlotSym } from '@jiro/core';

type Ctx = CanvasRenderingContext2D;

function seven(c: Ctx, x: number, y: number, w: number, h: number, fill: string, edge: string): void {
  const s = Math.min(w, h);
  c.save();
  c.translate(x + w / 2, y + h / 2);
  c.font = `900 ${s * 0.9}px Georgia, 'Times New Roman', serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = s * 0.13;
  c.strokeStyle = '#1a1208';
  c.strokeText('7', 0, s * 0.04);
  c.lineWidth = s * 0.07;
  c.strokeStyle = edge;
  c.strokeText('7', 0, s * 0.04);
  const g = c.createLinearGradient(0, -s * 0.4, 0, s * 0.4);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.25, fill);
  g.addColorStop(1, fill);
  c.fillStyle = g;
  c.fillText('7', 0, s * 0.04);
  c.restore();
}

function bar(c: Ctx, x: number, y: number, w: number, h: number): void {
  const bw = w * 0.86;
  const bh = h * 0.42;
  const bx = x + (w - bw) / 2;
  const by = y + (h - bh) / 2;
  c.save();
  c.fillStyle = '#151515';
  c.strokeStyle = '#d9b35a';
  c.lineWidth = Math.max(1.5, h * 0.05);
  c.beginPath();
  c.roundRect(bx, by, bw, bh, bh * 0.22);
  c.fill();
  c.stroke();
  c.fillStyle = '#f5e7c0';
  c.font = `900 ${bh * 0.78}px Impact, 'Arial Black', sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('BAR', x + w / 2, by + bh / 2 + bh * 0.04);
  c.restore();
}

function bell(c: Ctx, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w, h);
  const cx = x + w / 2;
  const cy = y + h / 2;
  c.save();
  const g = c.createRadialGradient(cx - s * 0.12, cy - s * 0.18, s * 0.04, cx, cy, s * 0.48);
  g.addColorStop(0, '#fff6b0');
  g.addColorStop(0.5, '#f2c02a');
  g.addColorStop(1, '#a8740c');
  c.fillStyle = g;
  c.strokeStyle = '#5a3a06';
  c.lineWidth = Math.max(1.2, s * 0.04);
  c.beginPath();
  c.moveTo(cx - s * 0.36, cy + s * 0.22);
  c.quadraticCurveTo(cx - s * 0.32, cy - s * 0.36, cx, cy - s * 0.38);
  c.quadraticCurveTo(cx + s * 0.32, cy - s * 0.36, cx + s * 0.36, cy + s * 0.22);
  c.quadraticCurveTo(cx, cy + s * 0.3, cx - s * 0.36, cy + s * 0.22);
  c.fill();
  c.stroke();
  // 縁と舌
  c.fillStyle = '#d99a14';
  c.fillRect(cx - s * 0.4, cy + s * 0.18, s * 0.8, s * 0.09);
  c.beginPath();
  c.arc(cx, cy + s * 0.33, s * 0.08, 0, Math.PI * 2);
  c.fillStyle = '#7a520a';
  c.fill();
  c.restore();
}

function cherry(c: Ctx, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w, h);
  const cx = x + w / 2;
  const cy = y + h / 2;
  c.save();
  c.strokeStyle = '#2f7a26';
  c.lineWidth = Math.max(1.5, s * 0.06);
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(cx + s * 0.1, cy - s * 0.38);
  c.quadraticCurveTo(cx - s * 0.1, cy - s * 0.15, cx - s * 0.18, cy + s * 0.12);
  c.moveTo(cx + s * 0.1, cy - s * 0.38);
  c.quadraticCurveTo(cx + s * 0.18, cy - s * 0.1, cx + s * 0.2, cy + s * 0.14);
  c.stroke();
  c.fillStyle = '#3f9a2f';
  c.beginPath();
  c.ellipse(cx + s * 0.22, cy - s * 0.34, s * 0.13, s * 0.06, -0.4, 0, Math.PI * 2);
  c.fill();
  for (const [ox, oy] of [
    [-0.18, 0.2],
    [0.2, 0.22],
  ] as const) {
    const g = c.createRadialGradient(cx + s * (ox - 0.06), cy + s * (oy - 0.07), s * 0.02, cx + s * ox, cy + s * oy, s * 0.17);
    g.addColorStop(0, '#ff9a9a');
    g.addColorStop(0.45, '#e2141e');
    g.addColorStop(1, '#7a0610');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx + s * ox, cy + s * oy, s * 0.16, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

function melon(c: Ctx, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w, h);
  const cx = x + w / 2;
  const cy = y + h / 2 - s * 0.12;
  c.save();
  // 皮（緑）→ 白 → 赤い実
  c.beginPath();
  c.arc(cx, cy, s * 0.42, 0, Math.PI);
  c.closePath();
  c.fillStyle = '#1f7a2a';
  c.fill();
  c.beginPath();
  c.arc(cx, cy, s * 0.36, 0, Math.PI);
  c.closePath();
  c.fillStyle = '#e9f5d8';
  c.fill();
  c.beginPath();
  c.arc(cx, cy, s * 0.32, 0, Math.PI);
  c.closePath();
  c.fillStyle = '#ef2f3c';
  c.fill();
  c.fillStyle = '#1a1010';
  for (const [ox, oy] of [
    [-0.16, 0.08],
    [0, 0.14],
    [0.16, 0.08],
    [-0.07, 0.22],
    [0.08, 0.22],
  ] as const) {
    c.beginPath();
    c.ellipse(cx + s * ox, cy + s * oy, s * 0.025, s * 0.04, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

function replay(c: Ctx, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w, h);
  c.save();
  c.fillStyle = '#1d5fd6';
  c.strokeStyle = '#0b2a66';
  c.lineWidth = Math.max(1, s * 0.03);
  c.font = `900 ${s * 0.27}px 'Arial Black', Impact, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.strokeText('REPLAY', x + w / 2, y + h / 2);
  c.fillText('REPLAY', x + w / 2, y + h / 2);
  // まわる矢印
  c.strokeStyle = '#1d5fd6';
  c.lineWidth = Math.max(1.5, s * 0.05);
  c.beginPath();
  c.arc(x + w / 2, y + h / 2, s * 0.36, Math.PI * 1.1, Math.PI * 1.9);
  c.stroke();
  c.restore();
}

/** 図柄を 1 つ描く（x, y, w, h の箱の中） */
export function drawSym(c: Ctx, sym: SlotSym, x: number, y: number, w: number, h: number): void {
  switch (sym) {
    case 'R7':
      return seven(c, x, y, w, h, '#e8121c', '#ffd35a');
    case 'B7':
      return seven(c, x, y, w, h, '#1b4fe0', '#cfe3ff');
    case 'BAR':
      return bar(c, x, y, w, h);
    case 'BELL':
      return bell(c, x, y, w, h);
    case 'CHERRY':
      return cherry(c, x, y, w, h);
    case 'MELON':
      return melon(c, x, y, w, h);
    case 'REPLAY':
      return replay(c, x, y, w, h);
  }
}

const mod = (n: number) => ((n % SLOT.reelLen) + SLOT.reelLen) % SLOT.reelLen;

/**
 * リールを 1 本描く（pos は中段のコマの位置。小数で回転の途中。大きくなるほど図柄は下へ動く）。
 * rows は見えている段の数（3 なら上・中・下）
 */
export function drawReel(c: Ctx, reel: number, pos: number, x: number, y: number, w: number, h: number, blur = false): void {
  const rows = 3;
  const ch = h / rows;
  const cy = y + h / 2;
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  const g = c.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, '#b9b2a2');
  g.addColorStop(0.18, '#f7f3e8');
  g.addColorStop(0.82, '#f7f3e8');
  g.addColorStop(1, '#b9b2a2');
  c.fillStyle = g;
  c.fillRect(x, y, w, h);
  const base = Math.floor(pos);
  const frac = pos - base;
  // 回っている間は縦にぶれる（同じ図柄を少しずつずらして薄く重ねる。オーナーの判断 2026-12-03）
  const ghosts = blur ? [-0.22, -0.11, 0, 0.11, 0.22] : [0];
  c.globalAlpha = blur ? 0.26 : 1;
  for (const g of ghosts) {
    for (let k = -2; k <= 2; k++) {
      const i = base + k;
      const sy = cy - (k - frac) * ch - ch / 2 + g * ch;
      drawSym(c, SLOT_REELS[reel]![mod(i)]!, x + w * 0.08, sy + ch * 0.08, w * 0.84, ch * 0.84);
    }
  }
  c.globalAlpha = 1;
  // 上下の影
  const sh = c.createLinearGradient(x, y, x, y + h);
  sh.addColorStop(0, 'rgba(0,0,0,0.45)');
  sh.addColorStop(0.2, 'rgba(0,0,0,0)');
  sh.addColorStop(0.8, 'rgba(0,0,0,0)');
  sh.addColorStop(1, 'rgba(0,0,0,0.45)');
  c.fillStyle = sh;
  c.fillRect(x, y, w, h);
  c.restore();
}
