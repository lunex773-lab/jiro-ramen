// まんぷく証券（docs/STOCK_PLAN.md 12 章。オーナーの判断: 店の左隣の建物の表通り側）の店構え。
// 紺の看板（金の文字・夜は光る）・電光の株価ボード・ガラス張りの店先・自動ドア・明るい店内（窓の奥の絵）。
// 静的な物なので区画の建物と一緒に 1 つの形にまとめる（描く回数を増やさない）。株価ボードの文字は飾り（通信しない）

import * as THREE from 'three';
import { blockRect, SECURITIES_DOOR_H, SECURITIES_DOOR_W, securitiesDoorPos, type StageDef } from '@jiro/core';
import { cached, type GeoBuilder } from './common';
import { glow, MAT } from './materials';
import { canvasTexture, JP_FONT } from './textures';

const NAVY = '#0f2440';
const GOLD = '#e8c766';

function std(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('secmat:' + key, () => new THREE.MeshStandardMaterial(p));
}

const M = {
  navy: () => std('navy', { color: NAVY, roughness: 0.55, metalness: 0.2 }),
  frame: () => std('frame', { color: '#c9ced3', roughness: 0.3, metalness: 0.75 }),
  dark: () => std('dark', { color: '#1b1e22', roughness: 0.7 }),
  glass: () => std('glass', { color: '#a9cde8', roughness: 0.05, metalness: 0.5, transparent: true, opacity: 0.22, depthWrite: false }),
  mat: () => std('doormat', { color: '#2b2f33', roughness: 0.95 }),
  sign: () => texMat('sign', signTexture(), 0.75),
  ticker: () => texMat('ticker', tickerTexture(), 1.1),
  inside: () => texMat('inside', interiorTexture(), 0.55),
  sticker: () => texMat('sticker', stickerTexture(), 0.25, true),
  plate: () => texMat('plate', plateTexture(), 0.2),
};

function texMat(key: string, tex: THREE.Texture, emissive: number, transparent = false): THREE.MeshStandardMaterial {
  return std(key, { map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: emissive, roughness: 0.45, transparent, alphaTest: transparent ? 0.1 : 0 });
}

/** 看板: 紺の地に金の縁・ロゴ（丼から伸びる上がりの矢印）・「まんぷく証券」 */
function signTexture(): THREE.CanvasTexture {
  return cached('sectex:sign', () =>
    canvasTexture(2048, 256, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#16345c');
      g.addColorStop(1, '#0b1b31');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      c.strokeStyle = GOLD;
      c.lineWidth = 8;
      c.strokeRect(10, 10, w - 20, h - 20);
      // ロゴ: 丼の上に右肩上がりの矢印
      const lx = 250;
      const ly = h / 2 + 10;
      c.fillStyle = GOLD;
      c.beginPath();
      c.moveTo(lx - 86, ly - 6);
      c.lineTo(lx + 86, ly - 6);
      c.quadraticCurveTo(lx + 80, ly + 70, lx, ly + 74);
      c.quadraticCurveTo(lx - 80, ly + 70, lx - 86, ly - 6);
      c.fill();
      c.fillRect(lx - 34, ly + 72, 68, 12);
      c.strokeStyle = '#ff5d5d';
      c.lineWidth = 14;
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(lx - 70, ly - 24);
      c.lineTo(lx - 22, ly - 62);
      c.lineTo(lx + 10, ly - 38);
      c.lineTo(lx + 66, ly - 92);
      c.stroke();
      c.fillStyle = '#ff5d5d';
      c.beginPath();
      c.moveTo(lx + 84, ly - 110);
      c.lineTo(lx + 40, ly - 98);
      c.lineTo(lx + 72, ly - 66);
      c.closePath();
      c.fill();
      // 名前
      c.fillStyle = '#ffffff';
      c.font = `900 150px ${JP_FONT}`;
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      c.fillText('まんぷく証券', 400, h / 2 + 4, 1180);
      c.fillStyle = GOLD;
      c.font = `700 46px ${JP_FONT}`;
      c.textAlign = 'right';
      c.fillText('MANPUKU SECURITIES', w - 70, h / 2 - 34);
      c.fillStyle = 'rgba(255,255,255,0.75)';
      c.font = `500 40px ${JP_FONT}`;
      c.fillText('株式・公開買付け・ご相談', w - 70, h / 2 + 40);
    }),
  );
}

/** 電光の株価ボード（黒地に赤・青・橙の点の文字） */
function tickerTexture(): THREE.CanvasTexture {
  return cached('sectex:ticker', () =>
    canvasTexture(2048, 96, (c, w, h) => {
      c.fillStyle = '#050505';
      c.fillRect(0, 0, w, h);
      const items: [string, string, string][] = [
        ['ラーメン株価指数', '▲ 1.84%', '#ff5d5d'],
        ['麺類', '▲ 0.92%', '#ff5d5d'],
        ['外食', '▼ 0.31%', '#4aa3ff'],
        ['豚・野菜', '▲ 2.10%', '#ff5d5d'],
        ['次の成立 9・12・15・18・21時', '', '#ffb84a'],
      ];
      c.font = `700 52px ${JP_FONT}`;
      c.textBaseline = 'middle';
      let x = 30;
      for (const [name, v, col] of items) {
        c.fillStyle = '#ffb84a';
        c.fillText(name, x, h / 2 + 2);
        x += c.measureText(name).width + 18;
        if (v) {
          c.fillStyle = col;
          c.fillText(v, x, h / 2 + 2);
          x += c.measureText(v).width + 60;
        } else x += 60;
      }
      // 点の並び（電光の粒）
      c.fillStyle = 'rgba(0,0,0,0.45)';
      for (let y = 0; y < h; y += 6) c.fillRect(0, y, w, 2);
      for (let xx = 0; xx < w; xx += 6) c.fillRect(xx, 0, 2, h);
    }),
  );
}

/** 窓の奥の店内（明るい床・受付のカウンター・壁の大きな株価の画面・観葉植物） */
function interiorTexture(): THREE.CanvasTexture {
  return cached('sectex:inside', () =>
    canvasTexture(1024, 512, (c, w, h) => {
      // 壁と床
      const wall = c.createLinearGradient(0, 0, 0, h * 0.62);
      wall.addColorStop(0, '#dfe6ee');
      wall.addColorStop(1, '#f4f6f8');
      c.fillStyle = wall;
      c.fillRect(0, 0, w, h * 0.62);
      const floor = c.createLinearGradient(0, h * 0.62, 0, h);
      floor.addColorStop(0, '#b9c2cb');
      floor.addColorStop(1, '#8d97a1');
      c.fillStyle = floor;
      c.fillRect(0, h * 0.62, w, h * 0.38);
      // 天井の照明
      c.fillStyle = 'rgba(255,255,255,0.9)';
      for (let x = 60; x < w; x += 180) c.fillRect(x, 10, 110, 10);
      // 壁の大きな株価の画面（ローソク足の絵）
      const sx = w * 0.08;
      const sy = h * 0.08;
      const sw = w * 0.4;
      const sh = h * 0.34;
      c.fillStyle = '#0c1724';
      c.fillRect(sx, sy, sw, sh);
      c.strokeStyle = '#3a4a5c';
      c.lineWidth = 6;
      c.strokeRect(sx, sy, sw, sh);
      let p = sh * 0.65;
      for (let i = 0; i < 18; i++) {
        const o = p;
        p = Math.max(sh * 0.12, Math.min(sh * 0.88, p + Math.sin(i * 1.7) * 18 - 6));
        const up = p < o;
        c.fillStyle = up ? '#ff5d5d' : '#4aa3ff';
        const x = sx + 16 + i * ((sw - 32) / 18);
        c.fillRect(x, sy + Math.min(o, p), 9, Math.max(3, Math.abs(o - p)));
      }
      // 右の壁の銘柄の表
      c.fillStyle = '#0c1724';
      c.fillRect(w * 0.56, h * 0.1, w * 0.36, h * 0.3);
      c.font = `700 22px ${JP_FONT}`;
      for (let i = 0; i < 5; i++) {
        c.fillStyle = '#ffb84a';
        c.fillText(['麺屋', '豚山', '堅実', '大盛', '百年'][i]!, w * 0.58, h * 0.16 + i * 28);
        c.fillStyle = i % 2 ? '#4aa3ff' : '#ff5d5d';
        c.fillText(i % 2 ? '▼0.4%' : '▲1.2%', w * 0.8, h * 0.16 + i * 28);
      }
      // 受付のカウンター
      c.fillStyle = '#20406a';
      c.fillRect(w * 0.18, h * 0.5, w * 0.64, h * 0.2);
      c.fillStyle = '#e8c766';
      c.fillRect(w * 0.18, h * 0.5, w * 0.64, 8);
      // 受付の人（影絵）
      c.fillStyle = '#2c3440';
      for (const x of [0.32, 0.5, 0.68]) {
        c.beginPath();
        c.arc(w * x, h * 0.42, 18, 0, Math.PI * 2);
        c.fill();
        c.fillRect(w * x - 24, h * 0.44, 48, h * 0.07);
      }
      // 観葉植物
      for (const x of [0.06, 0.94]) {
        c.fillStyle = '#7a5a3a';
        c.fillRect(w * x - 22, h * 0.72, 44, 50);
        c.fillStyle = '#2f7d4a';
        for (let i = 0; i < 6; i++) {
          c.beginPath();
          c.ellipse(w * x + Math.cos(i) * 22, h * 0.62 + Math.sin(i * 2) * 26, 18, 34, i, 0, Math.PI * 2);
          c.fill();
        }
      }
    }),
  );
}

/** 自動ドアの貼り紙 */
function stickerTexture(): THREE.CanvasTexture {
  return cached('sectex:sticker', () =>
    canvasTexture(256, 96, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      c.fillStyle = 'rgba(255,255,255,0.92)';
      c.fillRect(0, 0, w, h);
      c.fillStyle = NAVY;
      c.font = `800 46px ${JP_FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('自動ドア', w / 2, h / 2 + 2);
    }),
  );
}

/** 入口の横の銘板（営業時間） */
function plateTexture(): THREE.CanvasTexture {
  return cached('sectex:plate', () =>
    canvasTexture(256, 320, (c, w, h) => {
      c.fillStyle = '#d9dde1';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = '#8c949c';
      c.lineWidth = 8;
      c.strokeRect(4, 4, w - 8, h - 8);
      c.fillStyle = NAVY;
      c.textAlign = 'center';
      c.font = `900 40px ${JP_FONT}`;
      c.fillText('まんぷく証券', w / 2, 70, w - 30);
      c.font = `700 26px ${JP_FONT}`;
      c.fillText('取引の成立', w / 2, 140);
      c.font = `800 34px ${JP_FONT}`;
      c.fillText('9・12・15', w / 2, 190);
      c.fillText('18・21 時', w / 2, 236);
      c.font = `500 20px ${JP_FONT}`;
      c.fillText('共通市場の会社さま専用', w / 2, 290, w - 20);
    }),
  );
}

/**
 * 左隣の建物の表通り側に、まんぷく証券の店構えを作る（前はシャッター）。nbH は建物の高さ（看板はその中に収める）。
 * 表の面は店の正面の壁の外側と同じ（z = −壁の厚み − 0.05）
 */
export function buildSecuritiesFront(b: GeoBuilder, stage: StageDef, wallT: number, nbH: number): void {
  const blk = blockRect(stage);
  const x0 = blk.x0;
  const x1 = -wallT;
  const W = x1 - x0;
  const cx = (x0 + x1) / 2;
  const door = securitiesDoorPos(stage);
  const zf = door.z;
  const dw = SECURITIES_DOOR_W;
  const dh = SECURITIES_DOOR_H;
  const top = Math.min(3.35, nbH - 0.05);
  const signH = Math.min(0.62, top - 2.62);
  const signY = top - signH / 2;
  // 店先の壁（紺。窓・入口の周り）と、建物の表の面までのふさぎ
  b.box(M.navy(), W, top, 0.04, { x: cx, y: top / 2, z: 0.0 - 0.02 });
  b.box(M.navy(), W, 0.12, 0.2, { x: cx, y: 2.56, z: zf + 0.06 });
  b.box(M.dark(), W, 0.12, 0.2, { x: cx, y: 0.06, z: zf + 0.06 });
  // 窓の奥の店内（明るい）
  const inZ = -0.06;
  b.add(M.inside(), new THREE.PlaneGeometry(W - 0.2, 2.38), { x: cx, y: 1.31, z: inZ, ry: Math.PI });
  // ガラス（入口の左右の窓・自動ドア）
  const winL = { a: x0 + 0.1, b: door.x - dw / 2 - 0.12 };
  const winR = { a: door.x + dw / 2 + 0.12, b: x1 - 0.1 };
  for (const wv of [winL, winR]) {
    if (wv.b - wv.a < 0.2) continue;
    b.box(M.glass(), wv.b - wv.a, 2.38, 0.02, { x: (wv.a + wv.b) / 2, y: 1.31, z: zf + 0.04 });
  }
  // 自動ドア（2 枚の引き戸。閉じている）
  for (const s of [-1, 1]) {
    const lx = door.x + (s * dw) / 4;
    b.box(M.glass(), dw / 2 - 0.03, dh - 0.06, 0.02, { x: lx, y: dh / 2 + 0.03, z: zf + 0.02 });
    // 戸の枠
    b.box(M.frame(), 0.04, dh - 0.06, 0.04, { x: lx - (s * (dw / 2 - 0.05)) / 2, y: dh / 2 + 0.03, z: zf + 0.02 });
    b.box(M.frame(), dw / 2 - 0.03, 0.05, 0.04, { x: lx, y: 0.06 + 0.025, z: zf + 0.02 });
    b.box(M.frame(), dw / 2 - 0.03, 0.05, 0.04, { x: lx, y: dh - 0.05, z: zf + 0.02 });
  }
  b.add(M.sticker(), new THREE.PlaneGeometry(0.34, 0.13), { x: door.x - dw / 4, y: 1.18, z: zf - 0.002, ry: Math.PI });
  b.add(M.sticker(), new THREE.PlaneGeometry(0.34, 0.13), { x: door.x + dw / 4, y: 1.18, z: zf - 0.002, ry: Math.PI });
  // 入口の枠（ドアの上の箱は自動ドアの機械）
  b.box(M.frame(), 0.08, dh + 0.1, 0.12, { x: door.x - dw / 2 - 0.06, y: (dh + 0.1) / 2, z: zf + 0.02 });
  b.box(M.frame(), 0.08, dh + 0.1, 0.12, { x: door.x + dw / 2 + 0.06, y: (dh + 0.1) / 2, z: zf + 0.02 });
  b.box(M.frame(), dw + 0.2, 0.18, 0.16, { x: door.x, y: dh + 0.09, z: zf + 0.02 });
  // 窓の縦の桟
  for (const x of [x0 + 0.06, x1 - 0.06, (winL.a + winL.b) / 2, (winR.a + winR.b) / 2]) b.box(M.frame(), 0.05, 2.38, 0.06, { x, y: 1.31, z: zf + 0.04 });
  // 電光の株価ボード（入口と窓の上）
  b.add(M.ticker(), new THREE.PlaneGeometry(W - 0.3, 0.1), { x: cx, y: 2.56, z: zf - 0.045, ry: Math.PI });
  // 看板（紺・金の文字・夜は光る）
  if (signH > 0.2) {
    b.box(M.navy(), W - 0.04, signH + 0.06, 0.14, { x: cx, y: signY, z: zf - 0.02 });
    b.add(M.sign(), new THREE.PlaneGeometry(W - 0.12, signH), { x: cx, y: signY, z: zf - 0.092, ry: Math.PI });
    // 看板を照らす小さな灯り
    for (const x of [x0 + W * 0.2, cx, x1 - W * 0.2]) {
      b.box(MAT.steelDark(), 0.03, 0.03, 0.22, { x, y: signY + signH / 2 + 0.04, z: zf - 0.2 });
      b.box(glow('#fff4d8', 1.2), 0.1, 0.03, 0.05, { x, y: signY + signH / 2 + 0.03, z: zf - 0.3 });
    }
  }
  // 入口の横の銘板と、足もとのマット
  b.add(M.plate(), new THREE.PlaneGeometry(0.26, 0.32), { x: door.x + dw / 2 + 0.3, y: 1.5, z: zf - 0.01, ry: Math.PI });
  b.box(M.mat(), dw + 0.2, 0.012, 0.7, { x: door.x, y: 0.006, z: zf - 0.4 });
  b.box(glow('#e8c766', 0.5), dw - 0.1, 0.013, 0.05, { x: door.x, y: 0.007, z: zf - 0.6 });
}
