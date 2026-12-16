// VIP HIGH ROLLER の部屋の 3D（統合カジノ G9 2026-12-15。docs/GRAND_CASINO_PLAN.md 17 章）。24m × 14m、天井 4.5m。
// 西: ラウンジ（ボルドーのベルベットのソファ・ひじ掛け椅子・黒い大理石の低いテーブル・北西のシャンパンバー）。
// 中央から東: 専用の台（ルーレット・BJ・ポーカー。台そのものは grand-scene.ts の buildGrandTables）と、将来の台の敷物。
// 東の壁: 後ろから光るワインの棚。床は黒い大理石、壁は紺の布張りに木の腰板。iPhone の重さを考え、瓶の列は絵（テクスチャ）で描き、
// 光は光る素材で見せる（点光源は scene.ts の VIP 用の 6 個）。家具の形と座る所は core の UG_MAP.vip（試験で歩ける・座れるを確かめている）

import * as THREE from 'three';
import { UG_MAP, type UgRect } from '@jiro/core';
import { cached, GeoBuilder } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { chandelier, G, painting, plant, rectC, rug, std } from './grand-scene';

/** ソファの座面の高さ（台の椅子より 0.1m 低い。座った人は scene.ts の LOUNGE_SINK だけ下げる） */
export const VIP_SOFA = { seat: 0.5 } as const;

/** 敷物の柄（地の色に金の菱形の格子と、まん中のメダリオン） */
function vipRugTex(key: string, base: string, line: string, medal: string): THREE.CanvasTexture {
  return cached('uggtex:viprug' + key, () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        c.fillStyle = base;
        c.fillRect(0, 0, w, h);
        // 毛足のむら
        for (let i = 0; i < 700; i++) {
          c.fillStyle = `rgba(0,0,0,${0.03 + (i % 4) * 0.012})`;
          c.fillRect((i * 71) % w, (i * 113) % h, 3, 3);
        }
        c.strokeStyle = line;
        c.lineWidth = 1.5;
        c.globalAlpha = 0.32;
        for (let k = -2; k <= 2; k++) {
          c.beginPath();
          c.moveTo((k * w) / 2, 0);
          c.lineTo((k * w) / 2 + w, h);
          c.moveTo((k * w) / 2 + w, 0);
          c.lineTo((k * w) / 2, h);
          c.stroke();
        }
        c.globalAlpha = 1;
        const medallion = (cx: number, cy: number, r: number) => {
          c.fillStyle = medal;
          c.beginPath();
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            const rr = i % 2 ? r * 0.62 : r;
            c.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
          }
          c.closePath();
          c.fill();
          c.fillStyle = base;
          c.beginPath();
          c.arc(cx, cy, r * 0.34, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = medal;
          c.beginPath();
          c.arc(cx, cy, r * 0.14, 0, Math.PI * 2);
          c.fill();
        };
        c.globalAlpha = 0.85;
        medallion(w / 2, h / 2, 28);
        for (const [x, y] of [
          [0, 0],
          [w, 0],
          [0, h],
          [w, h],
        ] as const)
          medallion(x, y, 16);
        c.globalAlpha = 1;
      },
      { repeat: true },
    ),
  );
}

/** 後ろから光るワインの棚の絵（木の升目に瓶の底。升目のすき間から琥珀色の光） */
function wineRackTex(): THREE.CanvasTexture {
  return cached('uggtex:winerack', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        // 奥の琥珀色の光（まん中ほど明るい）
        const bg = c.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.75);
        bg.addColorStop(0, '#ffc277');
        bg.addColorStop(1, '#b8642a');
        c.fillStyle = bg;
        c.fillRect(0, 0, w, h);
        // 瓶の底（4 × 4。濃い色のガラスに光る縁）
        const n = 4;
        const cs = w / n;
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++) {
            const cx = i * cs + cs / 2;
            const cy = j * cs + cs / 2;
            const k = (i * 5 + j * 3) % 4;
            const g = c.createRadialGradient(cx - cs * 0.08, cy - cs * 0.08, 2, cx, cy, cs * 0.3);
            g.addColorStop(0, ['#2f4a2c', '#4a1c1c', '#3e3a1a', '#1c2a3a'][k]!);
            g.addColorStop(1, '#030303');
            c.fillStyle = g;
            c.beginPath();
            c.arc(cx, cy, cs * 0.3, 0, Math.PI * 2);
            c.fill();
            c.strokeStyle = 'rgba(255,226,170,0.8)';
            c.lineWidth = 2.5;
            c.beginPath();
            c.arc(cx, cy, cs * 0.3, Math.PI * 1.05, Math.PI * 1.65);
            c.stroke();
            c.fillStyle = 'rgba(0,0,0,0.7)';
            c.beginPath();
            c.arc(cx, cy, cs * 0.1, 0, Math.PI * 2);
            c.fill();
          }
        // 斜めの格子（濃い木の桟。菱形の升目の交点に瓶）
        c.strokeStyle = '#1e0f07';
        c.lineWidth = 9;
        // 桟は升目の半分ずらす（瓶が菱形の中に入る）
        const o = cs / 2;
        for (let k = -n; k <= n * 2; k++) {
          c.beginPath();
          c.moveTo(k * cs + o, 0);
          c.lineTo(k * cs + o + h, h);
          c.moveTo(k * cs + o, 0);
          c.lineTo(k * cs + o - h, h);
          c.stroke();
        }
        c.strokeStyle = 'rgba(201,162,74,0.55)';
        c.lineWidth = 1.5;
        for (let k = -n; k <= n * 2; k++) {
          c.beginPath();
          c.moveTo(k * cs + o + 5, 0);
          c.lineTo(k * cs + o + 5 + h, h);
          c.stroke();
        }
      },
      { repeat: true, mipmaps: true },
    ),
  );
}

export const V_MAT = {
  sofa: () => std('vipSofa', { color: '#561022', roughness: 0.92 }),
  sofaDark: () => std('vipSofaDark', { color: '#2c0710', roughness: 0.9 }),
  silver: () => std('vipSilver', { color: '#dfe3ea', roughness: 0.14, metalness: 1 }),
  glass: () => std('vipGlass', { color: '#e9f4ff', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }),
  champagne: () => std('vipChampagne', { color: '#f2d06a', emissive: '#8a6414', emissiveIntensity: 0.6, roughness: 0.2, transparent: true, opacity: 0.88 }),
  bottle: () => std('vipBottle', { color: '#10261a', roughness: 0.12, metalness: 0.3 }),
  foil: () => std('vipFoil', { color: '#d8b45a', roughness: 0.3, metalness: 0.9 }),
  rugNavy: () => std('vipRugNavy', { map: vipRugTex('navy', '#121a36', '#c9a24a', '#b8913e'), roughness: 1 }),
  rugIvory: () => std('vipRugIvory', { map: vipRugTex('ivory', '#d8ccb2', '#9a7a3a', '#8a6a2a'), roughness: 1 }),
  wainscot: () => std('vipWainscot', { color: '#1d110a', roughness: 0.35, metalness: 0.05 }),
  rack: () => {
    const tex = wineRackTex();
    return std('vipRack', { map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.45, roughness: 0.6 });
  },
  candle: () => std('vipCandle', { color: '#fff1d0', emissive: '#ffb860', emissiveIntensity: 2.2, roughness: 0.5 }),
  // 魔人の隅（北東の角）: 黒い鉄の燭台と緑の炎・床の緑の光（2026-12-16。点光源を増やさずに隅を見えるようにする）
  iron: () => std('vipIron', { color: '#1c1d1a', roughness: 0.45, metalness: 0.7 }),
  greenFlame: () => std('vipGreenFlame', { color: '#5cff1e', emissive: '#38ff0c', emissiveIntensity: 1.5, roughness: 0.4 }),
  demonEye: () => std('vipDemonEye', { color: '#0e2a08', emissive: '#46e01c', emissiveIntensity: 1.1, roughness: 0.6 }),
  greenWax: () => std('vipGreenWax', { color: '#2e3a22', emissive: '#16300c', emissiveIntensity: 0.6, roughness: 0.7 }),
  demonGlow: () =>
    cached(
      'vipDemonGlow',
      () =>
        new THREE.MeshBasicMaterial({
          map: demonGlowTex(),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
    ),
};

/** 魔人の隅の床の光（まん中が明るい緑の丸いぼかし） */
function demonGlowTex(): THREE.Texture {
  return cached('vipDemonGlowTex', () => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(32, 32, 1, 32, 32, 31);
    grd.addColorStop(0, 'rgba(120,255,80,0.55)');
    grd.addColorStop(0.4, 'rgba(60,180,40,0.28)');
    grd.addColorStop(1, 'rgba(10,40,10,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

/** 黒い鉄の燭台（床置き。3 本の緑のろうそく）。x・z は足元 */
function candelabra(b: GeoBuilder, x: number, z: number): void {
  b.cyl(V_MAT.iron(), 0.16, 0.2, 0.05, 12, { x, y: 0, z });
  b.cyl(V_MAT.iron(), 0.025, 0.035, 1.45, 8, { x, y: 0.05, z });
  b.box(V_MAT.iron(), 0.5, 0.03, 0.03, { x, y: 1.42, z });
  for (const dx of [-0.24, 0, 0.24]) {
    const h = dx === 0 ? 0.2 : 0.14;
    const y0 = 1.44 + (dx === 0 ? 0.08 : 0);
    if (dx === 0) b.cyl(V_MAT.iron(), 0.012, 0.012, 0.08, 6, { x, y: 1.44, z });
    b.cyl(V_MAT.iron(), 0.05, 0.035, 0.03, 10, { x: x + dx, y: y0, z });
    b.cyl(V_MAT.greenWax(), 0.026, 0.026, h, 8, { x: x + dx, y: y0 + 0.03, z });
    b.add(V_MAT.greenFlame(), cached('vipFlameGeo', () => new THREE.ConeGeometry(0.02, 0.07, 8).translate(0, 0.035, 0)), { x: x + dx, y: y0 + 0.03 + h + 0.005, z });
  }
}

/**
 * ソファ・ひじ掛け椅子（r は床の上の範囲、yaw は座った人の向き、n は座る所の数）。背もたれは後ろ、両わきにひじ掛け。
 * 箱の ry = yaw で、箱の x が横・z が前（座る人の向き）
 */
function sofa(b: GeoBuilder, r: UgRect, yaw: number, n: number, arm = 0.18): void {
  const c = rectC(r);
  const facesX = Math.abs(Math.sin(yaw)) > 0.5;
  const W = facesX ? c.d : c.w;
  const D = facesX ? c.w : c.d;
  const ux = Math.cos(yaw);
  const uz = -Math.sin(yaw);
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const P = (u: number, v: number) => ({ x: c.x + ux * u + fx * v, z: c.z + uz * u + fz * v });
  const box = (m: THREE.Material, u: number, v: number, w: number, hgt: number, d: number, y: number, rx = 0) => {
    const p = P(u, v);
    b.box(m, w, hgt, d, { x: p.x, y, z: p.z, ry: yaw, rx });
  };
  const seat = VIP_SOFA.seat;
  const back = 0.2;
  // 金の脚（4 本）と台座
  for (const su of [-1, 1])
    for (const sv of [-1, 1]) {
      const p = P(su * (W / 2 - 0.08), sv * (D / 2 - 0.08));
      b.cyl(G.gold(), 0.025, 0.018, 0.08, 8, { x: p.x, y: 0, z: p.z });
    }
  box(V_MAT.sofaDark(), 0, 0, W, 0.2, D, 0.18);
  box(G.gold(), 0, D / 2 - 0.004, W - 0.02, 0.02, 0.012, 0.09);
  // 座面のクッション（n 個）
  const inner = W - arm * 2;
  const cw = inner / n;
  for (let i = 0; i < n; i++) {
    const u = -inner / 2 + cw * (i + 0.5);
    box(V_MAT.sofa(), u, back / 2, cw - 0.03, seat - 0.28, D - back - 0.02, 0.28 + (seat - 0.28) / 2);
    // 背のクッション（少し後ろへ傾ける）
    box(V_MAT.sofa(), u, -D / 2 + back + 0.07, cw - 0.05, 0.4, 0.13, seat + 0.22, -0.14);
  }
  // 背もたれ（ボタン留めの飾り）とひじ掛け
  box(V_MAT.sofa(), 0, -D / 2 + back / 2, W, 0.7, back, 0.28 + 0.35);
  box(G.gold(), 0, -D / 2 + back / 2, W + 0.01, 0.02, back + 0.01, 0.985);
  const cols = Math.max(2, Math.round(W / 0.22));
  for (let i = 0; i < cols; i++)
    for (const y of [0.74, 0.88]) {
      const u = -W / 2 + 0.11 + (i * (W - 0.22)) / (cols - 1) + (y > 0.8 ? 0.05 : 0);
      if (Math.abs(u) > W / 2 - 0.1) continue;
      const p = P(u, -D / 2 + back + 0.002);
      b.add(V_MAT.sofaDark(), new THREE.SphereGeometry(0.014, 6, 4), { x: p.x, y, z: p.z });
    }
  for (const su of [-1, 1]) {
    box(V_MAT.sofa(), su * (W / 2 - arm / 2), 0.0, arm, 0.36, D, 0.28 + 0.18);
    // 丸いひじ掛けの上（円柱を横に）
    const p = P(su * (W / 2 - arm / 2), 0);
    b.add(V_MAT.sofa(), new THREE.CylinderGeometry(arm / 2 + 0.01, arm / 2 + 0.01, D, 12), { x: p.x, y: 0.66, z: p.z, ry: yaw, rx: Math.PI / 2 });
  }
}

/** シャンパンのグラス（細長いフルート。y は台の上の高さ） */
function flute(b: GeoBuilder, x: number, z: number, y: number): void {
  b.cyl(V_MAT.glass(), 0.028, 0.028, 0.004, 10, { x, y, z });
  b.cyl(V_MAT.glass(), 0.004, 0.004, 0.08, 6, { x, y, z });
  b.cyl(V_MAT.glass(), 0.026, 0.016, 0.12, 10, { x, y: y + 0.08, z, open: true });
  b.cyl(V_MAT.champagne(), 0.022, 0.015, 0.08, 10, { x, y: y + 0.082, z });
}

/** クープのグラス（浅い皿の形。シャンパンタワー用） */
function coupe(b: GeoBuilder, x: number, z: number, y: number): void {
  b.cyl(V_MAT.glass(), 0.03, 0.03, 0.004, 10, { x, y, z });
  b.cyl(V_MAT.glass(), 0.004, 0.004, 0.06, 6, { x, y, z });
  b.cyl(V_MAT.glass(), 0.058, 0.025, 0.035, 12, { x, y: y + 0.06, z, open: true });
  b.cyl(V_MAT.champagne(), 0.052, 0.026, 0.026, 12, { x, y: y + 0.062, z });
}

/** 銀のアイスバケツとシャンパンの瓶（y は台の上の高さ） */
function iceBucket(b: GeoBuilder, x: number, z: number, y: number): void {
  b.cyl(V_MAT.silver(), 0.12, 0.09, 0.22, 16, { x, y, z });
  b.add(V_MAT.silver(), new THREE.TorusGeometry(0.12, 0.008, 6, 20), { x, y: y + 0.22, z, rx: Math.PI / 2 });
  // 氷（白い粒）と、斜めに挿した瓶の首
  b.cyl(std('vipIce', { color: '#eef6ff', roughness: 0.1, transparent: true, opacity: 0.8 }), 0.11, 0.11, 0.02, 12, { x, y: y + 0.19, z });
  b.cyl(V_MAT.bottle(), 0.04, 0.04, 0.2, 10, { x: x + 0.02, y: y + 0.08, z, rz: -0.25 });
  b.cyl(V_MAT.foil(), 0.016, 0.022, 0.12, 8, { x: x + 0.07, y: y + 0.27, z, rz: -0.25 });
}

/** VIP の部屋の家具と飾り（動かない物。b は地下 2 階のまとめ） */
export function buildVipRoom(b: GeoBuilder): void {
  const vf = UG_MAP.floors.find((f) => f.id === 'vip')!;
  const V = vf.z0;
  const H = vf.h;
  const vip = UG_MAP.vip;

  // ── 天井: 金の梁の格天井・縁の間接照明・まん中の光の輪 ──
  for (const x of [-8, -4, 4, 8]) b.box(G.goldDark(), 0.12, 0.14, vf.z1 - vf.z0, { x, y: H - 0.07, z: V + 7 });
  for (const z of [V + 3.5, V + 10.5]) b.box(G.goldDark(), vf.x1 - vf.x0, 0.14, 0.12, { x: 0, y: H - 0.07, z });
  for (const [x, z, w, d] of [
    [0, V + 0.25, 23.4, 0.05],
    [0, vf.z1 - 0.25, 23.4, 0.05],
    [vf.x0 + 0.25, V + 7, 0.05, 13.4],
    [vf.x1 - 0.25, V + 7, 0.05, 13.4],
  ] as const)
    b.box(G.goldGlow(), w, 0.03, d, { x, y: H - 0.32, z });
  b.add(G.goldGlow(), new THREE.TorusGeometry(2.4, 0.03, 6, 48), { x: 0, y: H - 0.08, z: V + 7, rx: Math.PI / 2 });
  for (const ch of vip.chandeliers) chandelier(b, ch.x, ch.z, H, 0.9 * ch.s);

  // ── 壁: 木の腰板（金の笠木）。扉・バーの棚・ワインの棚の所は空ける ──
  const wain = (x0: number, z0: number, x1: number, z1: number) => {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const len = alongX ? x1 - x0 : z1 - z0;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    b.box(V_MAT.wainscot(), alongX ? len : 0.04, 1.05, alongX ? 0.04 : len, { x: cx, y: 0.525, z: cz });
    b.box(G.gold(), alongX ? len : 0.06, 0.04, alongX ? 0.06 : len, { x: cx, y: 1.07, z: cz });
    b.box(G.black(), alongX ? len : 0.05, 0.12, alongX ? 0.05 : len, { x: cx, y: 0.06, z: cz });
    // 腰板の枠（金の細い線。1.2m ごと）
    const n = Math.max(1, Math.round(len / 1.2));
    for (let i = 0; i < n; i++) {
      const t = -len / 2 + (len / n) * (i + 0.5);
      const px = alongX ? cx + t : cx;
      const pz = alongX ? cz : cz + t;
      const pw = len / n - 0.18;
      for (const y of [0.24, 0.9]) b.box(G.goldDark(), alongX ? pw : 0.05, 0.015, alongX ? 0.05 : pw, { x: px, y, z: pz });
    }
  };
  wain(vf.x0 + 0.02, V, vf.x0 + 0.02, vf.z1);
  wain(vip.barShelf.x1, vf.z1 - 0.02, vf.x1, vf.z1 - 0.02);
  wain(vf.x0, V + 0.02, -1.3, V + 0.02);
  wain(1.3, V + 0.02, vf.x1, V + 0.02);
  wain(vf.x1 - 0.02, V, vf.x1 - 0.02, vip.shelf.z0);
  wain(vf.x1 - 0.02, vip.shelf.z1, vf.x1 - 0.02, vf.z1);

  // ── 床: 扉から紋章までの赤いじゅうたん・台の下の紺の敷物・ラウンジのアイボリーの敷物 ──
  rug(b, G.runner(), { x0: -1.2, z0: V + 0.05, x1: 1.2, z1: vf.z1 - 1.0 }, 0.08);
  rug(b, V_MAT.rugNavy(), { x0: 3.8, z0: V + 1.4, x1: 9.6, z1: V + 12.8 }, 0.1);
  rug(b, V_MAT.rugNavy(), { x0: -6.3, z0: V + 2.6, x1: -1.7, z1: V + 13.0 }, 0.1);
  rug(b, V_MAT.rugIvory(), { x0: -11.0, z0: V + 3.15, x1: -7.3, z1: V + 10.3 }, 0.08);

  // ── ラウンジ: ソファ（西の壁ぞいの 3 人がけ・南の 2 人がけ）とひじ掛け椅子 2 脚 ──
  sofa(b, vip.sofas[0]!, Math.PI / 2, 3);
  sofa(b, vip.sofas[1]!, 0, 2);
  for (const a of vip.armchairs) sofa(b, a, -Math.PI / 2, 1, 0.14);
  // 低いテーブル（黒い大理石・金の縁と脚）。アイスバケツとシャンパン・グラス・キャンドル
  const tb = rectC(vip.table);
  const top = 0.42;
  b.box(G.marbleBlack(), tb.w, 0.05, tb.d, { x: tb.x, y: top - 0.025, z: tb.z, uv: 1.2 });
  b.box(G.gold(), tb.w + 0.02, 0.012, tb.d + 0.02, { x: tb.x, y: top - 0.05, z: tb.z });
  for (const sz of [-1, 1]) {
    b.box(G.gold(), tb.w - 0.2, 0.03, 0.03, { x: tb.x, y: 0.04, z: tb.z + sz * (tb.d / 2 - 0.15) });
    for (const sx of [-1, 1]) b.box(G.gold(), 0.03, top - 0.06, 0.03, { x: tb.x + sx * (tb.w / 2 - 0.12), y: (top - 0.06) / 2 + 0.01, z: tb.z + sz * (tb.d / 2 - 0.15) });
  }
  iceBucket(b, tb.x, tb.z, top);
  flute(b, tb.x + 0.35, tb.z - 0.55, top);
  flute(b, tb.x - 0.3, tb.z - 0.75, top);
  flute(b, tb.x + 0.3, tb.z + 0.7, top);
  for (const dz of [-1.25, 1.25]) {
    b.cyl(V_MAT.glass(), 0.045, 0.045, 0.1, 10, { x: tb.x, y: top, z: tb.z + dz, open: true });
    b.cyl(V_MAT.candle(), 0.025, 0.025, 0.06, 8, { x: tb.x, y: top, z: tb.z + dz });
  }

  // ── シャンパンバー（北西の角）: カウンター・奥の鏡と瓶の棚・シャンパンタワー ──
  const bar = rectC(vip.bar);
  b.box(G.darkWood(), bar.w, 1.02, bar.d, { x: bar.x, y: 0.51, z: bar.z });
  b.box(G.marbleBlack(), bar.w + 0.12, 0.05, bar.d + 0.12, { x: bar.x, y: 1.045, z: bar.z, uv: 1.4 });
  b.box(G.gold(), bar.w + 0.14, 0.03, 0.04, { x: bar.x, y: 0.18, z: bar.z - bar.d / 2 - 0.1 });
  b.box(G.goldGlow(), bar.w - 0.1, 0.02, 0.02, { x: bar.x, y: 0.97, z: bar.z - bar.d / 2 - 0.01 });
  for (let i = 0; i < 4; i++) b.box(G.gold(), 0.03, 0.8, 0.02, { x: bar.x - bar.w / 2 + 0.4 + i * ((bar.w - 0.8) / 3), y: 0.5, z: bar.z - bar.d / 2 - 0.005 });
  const bs = rectC(vip.barShelf);
  b.box(G.darkWood(), bs.w, 1.05, bs.d, { x: bs.x, y: 0.525, z: bs.z });
  b.box(G.marbleBlack(), bs.w + 0.04, 0.04, bs.d + 0.04, { x: bs.x, y: 1.07, z: bs.z });
  b.box(G.mirror(), bs.w - 0.1, 1.7, 0.02, { x: bs.x, y: 1.09 + 0.85, z: vf.z1 - 0.012 });
  for (let k = 0; k < 3; k++) {
    const y = 1.45 + k * 0.48;
    b.box(G.gold(), bs.w - 0.1, 0.02, 0.24, { x: bs.x, y, z: vf.z1 - 0.13 });
    for (let i = 0; i < 12; i++) {
      const x = bs.x - bs.w / 2 + 0.25 + (i * (bs.w - 0.5)) / 11;
      b.cyl(V_MAT.bottle(), 0.04, 0.04, 0.24, 8, { x, y: y + 0.01, z: vf.z1 - 0.13 });
      b.cyl(V_MAT.foil(), 0.014, 0.034, 0.1, 8, { x, y: y + 0.25, z: vf.z1 - 0.13 });
    }
  }
  b.box(G.gold(), bs.w, 0.06, 0.05, { x: bs.x, y: 2.9, z: vf.z1 - 0.03 });
  b.box(G.goldGlow(), bs.w - 0.2, 0.02, 0.02, { x: bs.x, y: 2.85, z: vf.z1 - 0.07 });
  // シャンパンタワー（クープを 3 段に積む）・アイスバケツ
  const tx = bar.x - 0.55;
  const tz = bar.z;
  const ty = 1.07;
  b.cyl(V_MAT.silver(), 0.24, 0.26, 0.015, 20, { x: tx, y: ty, z: tz });
  for (const [lv, n] of [
    [0, 3],
    [1, 2],
    [2, 1],
  ] as const) {
    const sp = 0.115;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) coupe(b, tx + (i - (n - 1) / 2) * sp, tz + (j - (n - 1) / 2) * sp, ty + 0.015 + lv * 0.096);
  }
  iceBucket(b, bar.x + 0.75, bar.z, ty);
  flute(b, bar.x + 0.35, bar.z - 0.2, ty);
  flute(b, bar.x + 0.45, bar.z - 0.05, ty);

  // ── 東の壁: 後ろから光るワインの棚（4 つの区画・金の縦枠） ──
  const sh = rectC(vip.shelf);
  const rackH = 3.3;
  b.box(G.darkWood(), sh.w, rackH + 0.1, sh.d + 0.1, { x: sh.x, y: (rackH + 0.1) / 2, z: sh.z });
  const bays = 4;
  const bayD = (sh.d - 0.1) / bays;
  for (let i = 0; i < bays; i++) {
    const z = sh.z - sh.d / 2 + 0.05 + bayD * (i + 0.5);
    b.box(V_MAT.rack(), 0.02, rackH - 0.5, bayD - 0.12, { x: sh.x - sh.w / 2 - 0.012, y: 0.3 + (rackH - 0.5) / 2, z, uv: 0.6 });
  }
  for (let i = 0; i <= bays; i++) {
    const z = sh.z - sh.d / 2 + 0.05 + bayD * i;
    b.box(G.gold(), 0.06, rackH, 0.06, { x: sh.x - sh.w / 2 - 0.03, y: rackH / 2 + 0.05, z });
  }
  b.box(G.gold(), 0.07, 0.06, sh.d + 0.1, { x: sh.x - sh.w / 2 - 0.03, y: rackH + 0.08, z: sh.z });
  b.box(G.gold(), 0.07, 0.06, sh.d + 0.1, { x: sh.x - sh.w / 2 - 0.03, y: 0.28, z: sh.z });
  b.box(G.goldGlow(), 0.03, 0.02, sh.d - 0.1, { x: sh.x - sh.w / 2 - 0.05, y: rackH + 0.02, z: sh.z });

  // ── 魔人の隅（北東の角。ローブ姿の客が立つ）: 燭台 2 つの緑の炎・床の緑の光・北の壁の鉄の飾り ──
  const dm = UG_MAP.npcs.find((n) => n.guest === 'demon');
  if (dm) {
    candelabra(b, dm.pos.x - 1.05, vf.z1 - 0.35);
    candelabra(b, vf.x1 - 0.35, dm.pos.z - 1.15);
    b.add(V_MAT.demonGlow(), cached('vipDemonGlowGeo', () => new THREE.PlaneGeometry(2.6, 2.6)), { x: dm.pos.x, y: 0.015, z: dm.pos.z, rx: -Math.PI / 2 });
    // 北の壁: 鉄の円の飾りと、その中の緑の光
    b.add(V_MAT.iron(), cached('vipDemonRingGeo', () => new THREE.TorusGeometry(0.32, 0.025, 6, 28)), { x: dm.pos.x, y: 2.35, z: vf.z1 - 0.03 });
    b.add(V_MAT.demonEye(), cached('vipDemonEyeGeo', () => new THREE.CircleGeometry(0.07, 16)), { x: dm.pos.x, y: 2.35, z: vf.z1 - 0.035, ry: Math.PI });
  }

  // ── 絵と壁付け灯・鉢植え ──
  painting(b, vf.x0 + 0.01, (vip.sofas[0]!.z0 + vip.sofas[0]!.z1) / 2, 2.35, 2.2, 1.25, Math.PI / 2, 1);
  painting(b, -3.8, vf.z1 - 0.01, 2.55, 1.6, 1.1, Math.PI, 2);
  painting(b, 4.8, vf.z1 - 0.01, 2.55, 1.6, 1.1, Math.PI, 0);
  painting(b, 6.4, V + 0.01, 2.5, 1.8, 1.1, 0, 1);
  painting(b, -8.6, V + 0.01, 2.5, 1.8, 1.1, 0, 2);
  for (const p of vip.plants) plant(b, p);
}
