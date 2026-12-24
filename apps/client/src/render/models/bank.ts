// JIRO BANK の店構え（docs/BANK_PLAN.md 9 章。オーナーの判断 2026-12-25: まんぷく証券だった、店の左隣の建物の表通り側）。
// 黒い大理石の壁・金の柱と縁・金の文字の看板（夜は光る）・真鍮の扉・金色の灯りの店内（窓の奥の絵）。
// 静的な物なので区画の建物と一緒に 1 つの形にまとめる（描く回数を増やさない）。看板の年利は金利の表の幅（通信しない）

import * as THREE from 'three';
import { BANK, BANK_DOOR_H, BANK_DOOR_W, bankDoorPos, blockRect, type StageDef } from '@jiro/core';
import { cached, type GeoBuilder } from './common';
import { glow } from './materials';
import { canvasTexture, JP_FONT } from './textures';

const GOLD = '#d9b25a';
const INK = '#0b0a09';
const SERIF = `'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP',Georgia,'Times New Roman',serif`;

function std(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('bankmat:' + key, () => new THREE.MeshStandardMaterial(p));
}
function texMat(key: string, tex: THREE.Texture, emissive: number): THREE.MeshStandardMaterial {
  return std(key, { map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: emissive, roughness: 0.4 });
}

const M = {
  marble: () => std('marble', { map: marbleTexture(), roughness: 0.22, metalness: 0.05 }),
  black: () => std('black', { color: '#141210', roughness: 0.3, metalness: 0.3 }),
  gold: () => std('gold', { color: '#e2b456', roughness: 0.3, metalness: 0.35, emissive: '#5a3d0c', emissiveIntensity: 0.6 }),
  brass: () => std('brass', { color: '#b98d3c', roughness: 0.35, metalness: 0.4, emissive: '#3a270a', emissiveIntensity: 0.55 }),
  glass: () => std('glass', { color: '#ffe2a8', roughness: 0.05, metalness: 0.5, transparent: true, opacity: 0.1, depthWrite: false }),
  carpet: () => std('carpet', { color: '#4a0f14', roughness: 0.95 }),
  sign: () => texMat('sign', signTexture(), 0.8),
  strip: () => texMat('strip', stripTexture(), 0.85),
  inside: () => texMat('inside', interiorTexture(), 0.6),
  plate: () => texMat('plate', plateTexture(), 0.3),
};

function goldFill(c: CanvasRenderingContext2D, y0: number, y1: number): CanvasGradient {
  const g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#fbeab8');
  g.addColorStop(0.45, '#dcb055');
  g.addColorStop(0.55, '#b98a34');
  g.addColorStop(1, '#f0d48c');
  return g;
}

/** 黒い大理石（金と白の細い筋） */
function marbleTexture(): THREE.CanvasTexture {
  return cached('banktex:marble', () =>
    canvasTexture(512, 512, (c, w, h) => {
      c.fillStyle = '#2b2620';
      c.fillRect(0, 0, w, h);
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 26; i++) {
        c.strokeStyle = i % 4 === 0 ? `rgba(226,180,92,${0.35 + rnd() * 0.35})` : `rgba(235,228,214,${0.1 + rnd() * 0.16})`;
        c.lineWidth = 0.6 + rnd() * 1.8;
        c.beginPath();
        let x = rnd() * w;
        let y = rnd() * h;
        c.moveTo(x, y);
        for (let k = 0; k < 6; k++) {
          x += (rnd() - 0.35) * 130;
          y += (rnd() - 0.4) * 110;
          c.lineTo(x, y);
        }
        c.stroke();
      }
    }),
  );
}

/** 銀行の紋章（二重の輪・丼と柱の神殿） */
function emblem(c: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  c.save();
  c.translate(x, y);
  c.scale(r / 29, r / 29);
  c.strokeStyle = c.fillStyle = goldFill(c, -29, 29);
  c.lineWidth = 2;
  c.lineJoin = c.lineCap = 'round';
  for (const rr of [29, 25]) {
    c.beginPath();
    c.arc(0, 0, rr, 0, Math.PI * 2);
    c.stroke();
    c.lineWidth = 0.9;
  }
  c.beginPath();
  c.moveTo(-15, -6);
  c.lineTo(0, -16);
  c.lineTo(15, -6);
  c.closePath();
  c.fill();
  for (const px of [-12, -5.3, 5.3, 12]) c.fillRect(px - 1.3, -5, 2.6, 12);
  c.beginPath();
  c.moveTo(-16.5, 9);
  c.lineTo(16.5, 9);
  c.quadraticCurveTo(15, 18, 6, 19);
  c.lineTo(-6, 19);
  c.quadraticCurveTo(-15, 18, -16.5, 9);
  c.fill();
  c.restore();
}

/** 看板: 黒の地に金の縁・紋章・JIRO BANK */
function signTexture(): THREE.CanvasTexture {
  return cached('banktex:sign', () =>
    canvasTexture(2048, 256, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#1d1914');
      g.addColorStop(1, '#070605');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      c.strokeStyle = goldFill(c, 0, h);
      c.lineWidth = 7;
      c.strokeRect(10, 10, w - 20, h - 20);
      c.lineWidth = 2;
      c.strokeRect(24, 24, w - 48, h - 48);
      emblem(c, w / 2 - 640, h / 2, 82);
      c.textBaseline = 'middle';
      c.textAlign = 'center';
      c.fillStyle = goldFill(c, h * 0.2, h * 0.75);
      c.font = `700 150px ${SERIF}`;
      const text = 'JIRO BANK';
      const gap = 26;
      const widths = [...text].map((ch) => c.measureText(ch).width + gap);
      let x = w / 2 + 60 - (widths.reduce((a, b) => a + b, 0) - gap) / 2;
      c.textAlign = 'left';
      [...text].forEach((ch, i) => {
        c.fillText(ch, x, h / 2 + 4);
        x += widths[i]!;
      });
      c.fillStyle = 'rgba(247,232,196,0.85)';
      c.font = `500 34px ${JP_FONT}`;
      c.textAlign = 'right';
      c.fillText('次郎銀行', w - 60, h / 2 - 24);
      c.fillText('本店営業部', w - 60, h / 2 + 28);
    }),
  );
}

/** 窓の上の帯: 金の細い文字（年利の幅は金利の表から） */
function stripTexture(): THREE.CanvasTexture {
  return cached('banktex:strip', () =>
    canvasTexture(2048, 48, (c, w, h) => {
      c.fillStyle = INK;
      c.fillRect(0, 0, w, h);
      const bps = BANK.rates.map((r) => r.bp);
      const pct = (bp: number) => `${(bp / 100).toFixed(1)}%`;
      c.fillStyle = goldFill(c, 8, h - 8);
      c.textBaseline = 'middle';
      c.textAlign = 'center';
      c.font = `600 32px ${SERIF}`;
      ['PRIVATE BANKING', `普通預金 年利 ${pct(Math.min(...bps))} 〜 ${pct(Math.max(...bps))}`, '預け入れ・引き出し・送金'].forEach((t, i) => c.fillText(t, w * (0.18 + i * 0.32), h / 2 + 2));
    }),
  );
}

/** 窓の奥の店内（金色の灯り・大理石の床・受付のカウンター・奥の金庫の丸い扉） */
function interiorTexture(): THREE.CanvasTexture {
  return cached('banktex:inside', () =>
    canvasTexture(1024, 512, (c, w, h) => {
      const wall = c.createLinearGradient(0, 0, 0, h * 0.64);
      wall.addColorStop(0, '#2a1e10');
      wall.addColorStop(1, '#5b4120');
      c.fillStyle = wall;
      c.fillRect(0, 0, w, h * 0.64);
      const floor = c.createLinearGradient(0, h * 0.64, 0, h);
      floor.addColorStop(0, '#3a2c1a');
      floor.addColorStop(1, '#17110a');
      c.fillStyle = floor;
      c.fillRect(0, h * 0.64, w, h * 0.36);
      // 壁の羽目板と柱
      c.strokeStyle = 'rgba(226,184,98,0.35)';
      c.lineWidth = 3;
      for (let x = 20; x < w; x += 122) c.strokeRect(x, h * 0.1, 96, h * 0.42);
      for (const x of [0.2, 0.4, 0.6, 0.8]) {
        const g = c.createLinearGradient(w * x - 16, 0, w * x + 16, 0);
        g.addColorStop(0, '#5e4318');
        g.addColorStop(0.4, '#f0d08a');
        g.addColorStop(1, '#6b4d1d');
        c.fillStyle = g;
        c.fillRect(w * x - 13, h * 0.04, 26, h * 0.6);
      }
      // 奥の金庫の丸い扉
      const vx = w / 2;
      const vy = h * 0.31;
      const vg = c.createRadialGradient(vx - 20, vy - 24, 10, vx, vy, 104);
      vg.addColorStop(0, '#f7e9c4');
      vg.addColorStop(0.6, '#a7853f');
      vg.addColorStop(1, '#4b3713');
      c.fillStyle = vg;
      c.beginPath();
      c.arc(vx, vy, 100, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#2b1f0a';
      c.lineWidth = 5;
      for (const r of [84, 34]) {
        c.beginPath();
        c.arc(vx, vy, r, 0, Math.PI * 2);
        c.stroke();
      }
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        c.beginPath();
        c.moveTo(vx + Math.cos(a) * 14, vy + Math.sin(a) * 14);
        c.lineTo(vx + Math.cos(a) * 58, vy + Math.sin(a) * 58);
        c.stroke();
      }
      // シャンデリアの灯り
      for (const x of [0.1, 0.3, 0.7, 0.9]) {
        const lg = c.createRadialGradient(w * x, 30, 2, w * x, 30, 110);
        lg.addColorStop(0, 'rgba(255,241,200,1)');
        lg.addColorStop(0.18, 'rgba(255,214,130,0.75)');
        lg.addColorStop(1, 'rgba(255,190,90,0)');
        c.fillStyle = lg;
        c.fillRect(w * x - 110, 0, 220, 150);
      }
      // 受付のカウンター（黒と金）と、受付の人の影
      c.fillStyle = '#120d08';
      for (const x of [0.3, 0.7]) {
        c.beginPath();
        c.arc(w * x, h * 0.44, 18, 0, Math.PI * 2);
        c.fill();
        c.fillRect(w * x - 25, h * 0.465, 50, h * 0.08);
      }
      c.fillStyle = '#0d0a07';
      c.fillRect(w * 0.12, h * 0.54, w * 0.76, h * 0.19);
      c.fillStyle = GOLD;
      c.fillRect(w * 0.12, h * 0.535, w * 0.76, 8);
      c.fillRect(w * 0.12, h * 0.715, w * 0.76, 4);
      // 床に映る灯り
      c.fillStyle = 'rgba(255,214,130,0.1)';
      for (const x of [0.1, 0.3, 0.5, 0.7, 0.9]) c.fillRect(w * x - 26, h * 0.76, 52, h * 0.24);
    }),
  );
}

/** 入口の横の銘板 */
function plateTexture(): THREE.CanvasTexture {
  return cached('banktex:plate', () =>
    canvasTexture(256, 320, (c, w, h) => {
      c.fillStyle = goldFill(c, 0, h);
      c.fillRect(0, 0, w, h);
      c.fillStyle = INK;
      c.fillRect(9, 9, w - 18, h - 18);
      emblem(c, w / 2, 86, 50);
      c.fillStyle = goldFill(c, 150, 300);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = `700 34px ${SERIF}`;
      c.fillText('JIRO BANK', w / 2, 176, w - 40);
      c.font = `500 22px ${JP_FONT}`;
      c.fillText('年中無休', w / 2, 222);
      c.font = `500 18px ${JP_FONT}`;
      c.fillText('共通市場の会社さま専用', w / 2, 262, w - 36);
    }),
  );
}

/**
 * 左隣の建物の表通り側に、JIRO BANK の店構えを作る。nbH は建物の高さ（看板はその中に収める）。
 * 表の面は店の正面の壁の外側と同じ（z = −壁の厚み − 0.05）
 */
export function buildBankFront(b: GeoBuilder, stage: StageDef, wallT: number, nbH: number): void {
  const blk = blockRect(stage);
  const x0 = blk.x0;
  const x1 = -wallT;
  const W = x1 - x0;
  const cx = (x0 + x1) / 2;
  const door = bankDoorPos(stage);
  const zf = door.z;
  const dw = BANK_DOOR_W;
  const dh = BANK_DOOR_H;
  const top = Math.min(3.35, nbH - 0.05);
  const signH = Math.min(0.62, top - 2.62);
  const signY = top - signH / 2;
  // 店先の壁（黒い大理石）と、腰の高さの大理石・窓の上の帯
  b.box(M.black(), W, top, 0.04, { x: cx, y: top / 2, z: -0.02 });
  b.box(M.black(), W, 0.14, 0.2, { x: cx, y: 2.55, z: zf + 0.06 });
  // 窓の奥の店内（金色の灯り）
  b.add(M.inside(), new THREE.PlaneGeometry(W - 0.2, 2.38), { x: cx, y: 1.31, z: -0.06, ry: Math.PI });
  const winL = { a: x0 + 0.1, b: door.x - dw / 2 - 0.2 };
  const winR = { a: door.x + dw / 2 + 0.2, b: x1 - 0.1 };
  for (const wv of [winL, winR]) {
    const ww = wv.b - wv.a;
    if (ww < 0.2) continue;
    const wx = (wv.a + wv.b) / 2;
    b.box(M.marble(), ww, 0.62, 0.16, { x: wx, y: 0.31, z: zf + 0.06 });
    b.box(M.gold(), ww, 0.035, 0.19, { x: wx, y: 0.635, z: zf + 0.055 });
    b.box(M.glass(), ww, 1.84, 0.02, { x: wx, y: 1.56, z: zf + 0.05 });
    // 窓の金の格子
    const n = Math.max(1, Math.round(ww / 0.8));
    for (let i = 1; i < n; i++) b.box(M.brass(), 0.022, 1.84, 0.03, { x: wv.a + (ww * i) / n, y: 1.56, z: zf + 0.04 });
    b.box(M.brass(), ww, 0.022, 0.03, { x: wx, y: 2.06, z: zf + 0.04 });
  }
  // 金の柱（入口の両わきと両端）: 台座・溝のある柱・柱頭
  for (const px of [x0 + 0.1, door.x - dw / 2 - 0.12, door.x + dw / 2 + 0.12, x1 - 0.1]) {
    b.box(M.marble(), 0.2, 0.2, 0.2, { x: px, y: 0.1, z: zf + 0.03 });
    b.box(M.brass(), 0.12, 2.18, 0.1, { x: px, y: 1.29, z: zf + 0.03 });
    for (const dx of [-0.04, 0, 0.04]) b.box(M.gold(), 0.018, 2.18, 0.02, { x: px + dx, y: 1.29, z: zf - 0.028 });
    b.box(M.gold(), 0.19, 0.09, 0.17, { x: px, y: 2.42, z: zf + 0.03 });
  }
  // 真鍮の枠の両開きの扉（閉じている）
  for (const s of [-1, 1]) {
    const lx = door.x + (s * dw) / 4;
    const lw = dw / 2 - 0.02;
    b.box(M.glass(), lw, dh - 0.06, 0.02, { x: lx, y: dh / 2 + 0.03, z: zf + 0.03 });
    b.box(M.brass(), lw, 0.34, 0.045, { x: lx, y: 0.2, z: zf + 0.02 });
    b.box(M.brass(), lw, 0.07, 0.045, { x: lx, y: dh - 0.04, z: zf + 0.02 });
    for (const e of [-1, 1]) b.box(M.brass(), 0.05, dh - 0.04, 0.045, { x: lx + (e * (lw - 0.05)) / 2, y: dh / 2, z: zf + 0.02 });
    // 縦長の金の取っ手
    b.box(M.gold(), 0.03, 0.74, 0.05, { x: door.x + s * 0.085, y: 1.12, z: zf - 0.03 });
  }
  b.box(M.gold(), dw + 0.06, 0.05, 0.14, { x: door.x, y: dh + 0.035, z: zf + 0.01 });
  b.add(M.strip(), new THREE.PlaneGeometry(W - 0.3, 0.115), { x: cx, y: 2.55, z: zf - 0.045, ry: Math.PI });
  // 看板（黒・金の文字・夜は光る）と、照らす小さな灯り
  if (signH > 0.2) {
    b.box(M.black(), W - 0.04, signH + 0.06, 0.14, { x: cx, y: signY, z: zf - 0.02 });
    b.add(M.sign(), new THREE.PlaneGeometry(W - 0.12, signH), { x: cx, y: signY, z: zf - 0.092, ry: Math.PI });
    for (const x of [x0 + W * 0.2, cx, x1 - W * 0.2]) {
      b.box(M.brass(), 0.03, 0.03, 0.22, { x, y: signY + signH / 2 + 0.04, z: zf - 0.2 });
      b.box(glow('#ffe0a0', 1.2), 0.1, 0.03, 0.05, { x, y: signY + signH / 2 + 0.03, z: zf - 0.3 });
    }
  }
  // 入口の両わきの灯り（金の箱の壁掛け灯）・銘板・赤いじゅうたん
  for (const s of [-1, 1]) {
    const lx = door.x + s * (dw / 2 + 0.12);
    b.box(glow('#ffd98a', 1.1), 0.07, 0.2, 0.05, { x: lx, y: 1.86, z: zf - 0.07 });
    for (const dy of [-0.12, 0.12]) b.box(M.gold(), 0.1, 0.025, 0.08, { x: lx, y: 1.86 + dy, z: zf - 0.07 });
  }
  b.add(M.plate(), new THREE.PlaneGeometry(0.24, 0.3), { x: door.x + dw / 2 + 0.38, y: 1.5, z: zf - 0.01, ry: Math.PI });
  b.box(M.carpet(), dw + 0.1, 0.012, 0.8, { x: door.x, y: 0.006, z: zf - 0.45 });
  for (const s of [-1, 1]) b.box(M.gold(), 0.03, 0.013, 0.8, { x: door.x + (s * (dw + 0.02)) / 2, y: 0.007, z: zf - 0.45 });
}
