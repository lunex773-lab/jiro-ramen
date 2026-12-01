// 店の周りの集客施設の見た目（じろ8。core の data/amenities.ts）。今いる店に建ててある施設だけを、店の前の歩道と車道の手前に置く。
// 店の正面の壁は z = 0、入口は x ∈ [0.4, 1.4]、券売機の順番待ちは入口の左、行列は x ≥ 2 の歩道（z ≈ −0.9・−1.45）。
// 歩道は z ∈ [−4.5, 0]、車道は z < −4.5（パトカーは店の右の車道）。どれも架空の看板（実在の店・商品の名前は使わない）。

import * as THREE from 'three';
import { cached, GeoBuilder } from './common';
import { glow, plastic } from './materials';
import { canvasTexture, JP_FONT } from './textures';

function std(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('amen:' + key, () => new THREE.MeshStandardMaterial(p));
}

/** 文字の板（看板・のぼり） */
function textMat(key: string, w: number, h: number, bg: string, fg: string, text: string, vertical: boolean, emissive = 0): THREE.MeshStandardMaterial {
  return cached('amen:text:' + key, () => {
    const map = canvasTexture(w, h, (c, cw, ch) => {
      c.fillStyle = bg;
      c.fillRect(0, 0, cw, ch);
      c.fillStyle = fg;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      if (vertical) {
        const size = Math.floor(cw * 0.62);
        c.font = `900 ${size}px ${JP_FONT}`;
        const chars = [...text];
        const step = ch / (chars.length + 0.6);
        chars.forEach((t, i) => c.fillText(t, cw / 2, step * (i + 0.8)));
      } else {
        c.font = `900 ${Math.floor(ch * 0.5)}px ${JP_FONT}`;
        c.fillText(text, cw / 2, ch / 2);
      }
    });
    return new THREE.MeshStandardMaterial({ map, roughness: 0.6, side: THREE.DoubleSide, ...(emissive > 0 ? { emissive: '#ffffff', emissiveMap: map, emissiveIntensity: emissive } : {}) });
  });
}

const M = {
  pole: () => std('pole', { color: '#c9c9c4', roughness: 0.5, metalness: 0.5 }),
  dark: () => std('dark', { color: '#2a2a2c', roughness: 0.6, metalness: 0.2 }),
  line: () => std('line', { color: '#f1efe6', roughness: 0.8 }),
  wood: () => std('wood', { color: '#8a6440', roughness: 0.8 }),
  stripeRed: () => std('stripeRed', { color: '#b8322b', roughness: 0.85, side: THREE.DoubleSide }),
  stripeWhite: () => std('stripeWhite', { color: '#f2ede2', roughness: 0.85, side: THREE.DoubleSide }),
  car: (i: number) => std('car' + i, { color: ['#3c5f8a', '#c9c9c4', '#8a2f2f'][i % 3]!, roughness: 0.35, metalness: 0.4 }),
  glass: () => std('carglass', { color: '#1d2730', roughness: 0.1, metalness: 0.6 }),
  vend: () => std('vend', { color: '#c8342c', roughness: 0.4, metalness: 0.2 }),
};

/** 駐車場: 入口の左の車道の手前に3台分の枠と「P」の看板、止まっている車2台 */
function parking(b: GeoBuilder): void {
  const z0 = -4.6;
  const depth = 2.5;
  for (let i = 0; i <= 3; i++) b.box(M.line(), 0.1, 0.012, depth, { x: -5.4 + i * 2.3, y: 0.012, z: z0 - depth / 2 });
  b.box(M.line(), 2.3 * 3 + 0.1, 0.012, 0.1, { x: -5.4 + 3.45, y: 0.012, z: z0 - depth });
  // 「P」の看板（歩道）
  b.cyl(M.pole(), 0.04, 0.04, 2.3, 8, { x: -5.9, z: -4.2 });
  b.box(textMat('P', 128, 128, '#1f4fa8', '#ffffff', 'P', false), 0.55, 0.55, 0.03, { x: -5.9, y: 2.45, z: -4.2 });
  // 止まっている車（簡単な形）
  for (const [i, x] of [[0, -4.25], [2, 0.35]] as const) {
    b.box(M.car(i), 1.7, 0.6, 3.6 * 0.6, { x, y: 0.45, z: z0 - depth / 2 });
    b.box(M.glass(), 1.5, 0.45, 1.2, { x, y: 0.95, z: z0 - depth / 2 + 0.1 });
    b.box(M.car(i), 1.55, 0.08, 1.25, { x, y: 1.2, z: z0 - depth / 2 + 0.1 });
    for (const dx of [-0.75, 0.75]) for (const dz of [-0.65, 0.65]) b.cyl(M.dark(), 0.28, 0.28, 0.18, 12, { x: x + dx, y: 0.28, z: z0 - depth / 2 + dz, rz: Math.PI / 2 });
  }
}

/** 行列の屋根（ひさし）: 行列の上に赤白の縞の布と細い柱 */
function awning(b: GeoBuilder, queueLen: number): void {
  const x0 = 1.8;
  const n = Math.max(6, Math.round(queueLen / 0.6));
  const w = 0.6;
  for (let i = 0; i < n; i++) {
    b.box(i % 2 === 0 ? M.stripeRed() : M.stripeWhite(), w, 0.02, 2.0, { x: x0 + w * (i + 0.5), y: 2.45, z: -1.0, rx: -0.12 });
  }
  // 前の垂れ（フリル）
  for (let i = 0; i < n; i++) b.box(i % 2 === 0 ? M.stripeRed() : M.stripeWhite(), w, 0.22, 0.02, { x: x0 + w * (i + 0.5), y: 2.22, z: -2.0 });
  for (const x of [x0 + 0.05, x0 + (n * w) / 2, x0 + n * w - 0.05]) b.cyl(M.pole(), 0.025, 0.025, 2.2, 8, { x, z: -1.98 });
}

/** 電飾の立て看板: 入口の左の歩道に、光る「ラーメン」の A 型看板 */
function signboard(b: GeoBuilder): void {
  const x = -0.55;
  const z = -1.6;
  const lit = textMat('sign', 128, 256, '#fff4d6', '#b3261e', 'ラーメン', true, 0.9);
  b.box(M.dark(), 0.62, 1.15, 0.05, { x, y: 0.62, z: z - 0.18, rx: 0.22 });
  b.box(M.dark(), 0.62, 1.15, 0.05, { x, y: 0.62, z: z + 0.18, rx: -0.22 });
  b.box(lit, 0.5, 1.0, 0.01, { x, y: 0.64, z: z - 0.215, rx: 0.22 });
  b.box(lit, 0.5, 1.0, 0.01, { x, y: 0.64, z: z + 0.215, rx: -0.22 });
  b.box(glow('#ffcf7a', 1.2), 0.56, 0.05, 0.05, { x, y: 1.22, z });
}

/** のぼり旗: 歩道の車道側に3本 */
function banners(b: GeoBuilder): void {
  const colors: [string, string][] = [['#c0392b', '#fff6dc'], ['#f1c40f', '#7a1f12'], ['#c0392b', '#fff6dc']];
  [2.4, 5.4, 8.4].forEach((x, i) => {
    const [bg, fg] = colors[i]!;
    b.cyl(M.pole(), 0.022, 0.022, 2.6, 8, { x, z: -4.1 });
    b.cyl(M.dark(), 0.12, 0.14, 0.12, 10, { x, z: -4.1 });
    // 旗は歩道を歩く人に向ける（店の正面と直角）
    b.cyl(M.pole(), 0.015, 0.015, 0.5, 6, { x, y: 2.5, z: -4.1 + 0.25, rx: Math.PI / 2 });
    b.box(textMat(`nobori${i}`, 64, 256, bg, fg, 'ラーメン', true), 0.45, 1.8, 0.01, { x, y: 1.55, z: -4.1 + 0.24, ry: Math.PI / 2 });
  });
}

/** 自販機: 入口の左、券売機の順番待ちの奥の壁ぎわ */
function vending(b: GeoBuilder): void {
  const x = -1.6;
  const z = -0.42;
  b.box(M.vend(), 0.9, 1.8, 0.7, { x, y: 0.9, z });
  b.box(glow('#f6f3e6', 0.9), 0.7, 0.75, 0.02, { x, y: 1.35, z: z - 0.36 });
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
    b.cyl(plastic(['#2f7d4a', '#e67e22', '#3c5f8a', '#e8e3d3', '#8e44ad'][(r + c) % 5]!, 0.4), 0.04, 0.04, 0.16, 8, { x: x - 0.28 + c * 0.14, y: 1.06 + r * 0.24, z: z - 0.34 });
  }
  b.box(M.dark(), 0.5, 0.18, 0.05, { x, y: 0.35, z: z - 0.36 });
  b.box(glow('#7ad0ff', 1.0), 0.18, 0.06, 0.02, { x: x + 0.25, y: 0.75, z: z - 0.37 });
}

/** 待ちのベンチ: 行列の後ろの壁ぎわに長いベンチ */
function bench(b: GeoBuilder): void {
  const x0 = 2.6;
  const len = 3.0;
  b.box(M.wood(), len, 0.06, 0.38, { x: x0 + len / 2, y: 0.44, z: -0.3 });
  b.box(M.wood(), len, 0.32, 0.05, { x: x0 + len / 2, y: 0.66, z: -0.13, rx: 0.12 });
  for (const dx of [0.15, len / 2, len - 0.15]) b.box(M.dark(), 0.06, 0.42, 0.34, { x: x0 + dx, y: 0.21, z: -0.3 });
}

/** 建ててある施設の見た目（ids: data/amenities.ts の AmenityId）。queueLen: 屋根をかける行列の長さ（m） */
export function createAmenities(ids: readonly string[], queueLen: number): THREE.Group {
  const b = new GeoBuilder();
  const has = new Set(ids);
  if (has.has('parking')) parking(b);
  if (has.has('awning')) awning(b, queueLen);
  if (has.has('signboard')) signboard(b);
  if (has.has('banner')) banners(b);
  if (has.has('vending')) vending(b);
  if (has.has('bench')) bench(b);
  const g = b.build({ cast: true, receive: true });
  g.name = 'amenities';
  return g;
}
