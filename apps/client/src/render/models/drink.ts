// カクテルのグラス（地下のバー。docs/BAR_PLAN.md 2026-12-24）: 8 種のグラス・液・氷・飾り・縁。
// 一人称の手もと、ほかの人の手、バーの展示で同じ物を使う。形と素材はすべて共有（呼び出し側の片付けはいらない）。
// 原点はグラスの底の中心。大きさは本物の寸法（m）

import * as THREE from 'three';
import { barGarnish, decodeLook, glassLevel, type BarLook } from '@jiro/core';
import { cached, GeoBuilder } from './common';
import { texEnv } from './textures';

export type P = readonly [number, number];

/** 反射する面が多いので、映り込みつきの素材で作る（色ごとに 1 つ） */
export function std(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('dmat:' + key, () => new THREE.MeshStandardMaterial({ envMap: texEnv(), envMapIntensity: 0.9, ...p }));
}
interface GlassShape {
  /** 内側の輪郭（底 → 口。[半径, 高さ]） */
  cup: readonly P[];
  /** 脚と台（無ければ底の厚いグラス） */
  stem?: { r: number; foot: number };
  /** 満たしたときの液の高さ */
  full: number;
  /** 金属のグラス（中は上からだけ見える） */
  metal?: boolean;
  handle?: boolean;
}

const SHAPES: Record<string, GlassShape> = {
  martini: { cup: [[0.003, 0.088], [0.02, 0.107], [0.052, 0.152]], stem: { r: 0.0035, foot: 0.036 }, full: 0.142 },
  coupe: { cup: [[0.004, 0.088], [0.026, 0.093], [0.042, 0.106], [0.049, 0.124], [0.05, 0.138]], stem: { r: 0.0035, foot: 0.035 }, full: 0.129 },
  rocks: { cup: [[0.034, 0.014], [0.037, 0.018], [0.041, 0.092]], full: 0.07 },
  highball: { cup: [[0.026, 0.012], [0.028, 0.016], [0.032, 0.152]], full: 0.132 },
  flute: { cup: [[0.004, 0.09], [0.017, 0.11], [0.024, 0.15], [0.022, 0.215]], stem: { r: 0.0032, foot: 0.032 }, full: 0.194 },
  wine: { cup: [[0.005, 0.085], [0.03, 0.1], [0.041, 0.13], [0.038, 0.17], [0.031, 0.2]], stem: { r: 0.0036, foot: 0.036 }, full: 0.156 },
  hurricane: { cup: [[0.012, 0.034], [0.024, 0.046], [0.034, 0.08], [0.028, 0.125], [0.03, 0.155], [0.041, 0.205]], stem: { r: 0.008, foot: 0.036 }, full: 0.178 },
  mug: { cup: [[0.034, 0.006], [0.042, 0.016], [0.044, 0.05], [0.041, 0.09]], full: 0.076, metal: true, handle: true },
};

const shapeOf = (id: string): GlassShape => SHAPES[id] ?? SHAPES.rocks!;

/** 口の高さと半径（飾り・縁を付ける所） */
export function glassLip(id: string): { r: number; y: number } {
  const c = shapeOf(id).cup;
  const [r, y] = c[c.length - 1]!;
  return { r, y };
}

/** その高さの内側の半径 */
function radiusAt(cup: readonly P[], y: number): number {
  for (let i = 1; i < cup.length; i++) {
    const [r0, y0] = cup[i - 1]!;
    const [r1, y1] = cup[i]!;
    if (y <= y1) return r0 + ((r1 - r0) * Math.max(0, y - y0)) / Math.max(1e-6, y1 - y0);
  }
  return cup[cup.length - 1]![0];
}

const SEG = 28;
export const lathe = (pts: readonly P[], seg = SEG): THREE.LatheGeometry => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), seg);

/**
 * ガラスのような透け方: 正面はほとんど透きとおり、縁（面がななめに見える所）と光の映り込みだけがはっきり見える。
 * lo = 正面の濃さ、hi = 縁の濃さ
 */
export function clearish(key: string, lo: number, hi: number, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('dmat:' + key, () => {
    const m = new THREE.MeshStandardMaterial({ envMap: texEnv(), envMapIntensity: 1.1, transparent: true, depthWrite: false, ...p });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <opaque_fragment>',
        `float fz = 1.0 - abs(dot(normalize(vViewPosition), normalize(normal)));
        float shine = dot(reflectedLight.directSpecular + reflectedLight.indirectSpecular, vec3(0.3333));
        diffuseColor.a = clamp(mix(${lo.toFixed(3)}, ${hi.toFixed(3)}, fz * fz) + shine * 0.55, 0.0, 1.0);
        #include <opaque_fragment>`,
      );
    };
    m.customProgramCacheKey = () => `clearish:${lo}:${hi}`;
    return m;
  });
}

export const GLASS_MAT = () => clearish('drink-glass', 0.035, 0.6, { color: '#e8f2f6', roughness: 0.05, metalness: 0.1, side: THREE.DoubleSide });
export const GLASS_RIM = () => clearish('drink-rim', 0.14, 0.85, { color: '#f4fafc', roughness: 0.05, metalness: 0.15 });
export const ICE_MAT = () => clearish('drink-ice', 0.2, 0.8, { color: '#f2faff', roughness: 0.14, metalness: 0.05, flatShading: true });
const COPPER = () => std('drink-copper', { color: '#c87848', roughness: 0.24, metalness: 0.75 });

const FIZZ = () => std('drink-fizz', { color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.35, roughness: 0.2, transparent: true, opacity: 0.75 });

/** グラスだけ */
function glassMeshes(id: string): { geo: THREE.BufferGeometry; mat: THREE.Material }[] {
  return cached(`drink:glass:${id}`, () => {
    const s = shapeOf(id);
    const b = new GeoBuilder();
    const wall = 0.0016;
    const outer = s.cup.map(([r, y]) => [r + wall, y] as P);
    const lip = s.cup[s.cup.length - 1]!;
    if (s.metal) {
      b.add(COPPER(), lathe([[0, 0], [outer[0]![0], 0], ...outer.slice(1), [lip[0] - 0.001, lip[1]], ...[...s.cup].reverse(), [0, s.cup[0]![1]]]));
      if (s.handle) b.add(COPPER(), new THREE.TorusGeometry(0.024, 0.0045, 8, 20, Math.PI), { x: lip[0] + 0.002, y: 0.05, rz: -Math.PI / 2 });
      return b.merged();
    }
    b.add(GLASS_MAT(), lathe(outer));
    b.add(GLASS_RIM(), new THREE.TorusGeometry(lip[0] + wall * 0.5, 0.0011, 6, SEG), { y: lip[1], rx: Math.PI / 2 });
    if (s.stem) {
      const y0 = s.cup[0]![1];
      b.add(GLASS_RIM(), new THREE.CylinderGeometry(s.stem.r, s.stem.r * 1.15, y0 - 0.004, 8), { y: (y0 + 0.004) / 2 });
      b.add(GLASS_RIM(), lathe([[0, 0], [s.stem.foot, 0], [s.stem.foot, 0.0018], [s.stem.r * 1.8, 0.0055], [0, 0.007]]));
    } else {
      // 厚い底
      const [r0, y0] = s.cup[0]!;
      b.add(GLASS_RIM(), new THREE.CylinderGeometry(r0 + 0.002, r0, y0, SEG), { y: y0 / 2 });
    }
    return b.merged();
  });
}

/** 色を少し粗くする（作品の色が無数にあっても、素材の数が増えすぎないように） */
export function coarse(hex: string): string {
  const v = parseInt(hex.slice(1), 16);
  const q = (n: number) => Math.min(255, Math.round(n / 12) * 12);
  return `#${[(v >> 16) & 255, (v >> 8) & 255, v & 255].map((n) => q(n).toString(16).padStart(2, '0')).join('')}`;
}

/** 液の素材。画面の階調（ACES）で鮮やかさが落ちるので、階調を通さず、自分の色で少し光らせる */
function liquidMat(l: BarLook, top: boolean): THREE.Material {
  const c = coarse(l.color);
  const cloud = Math.round(l.cloud * 4) / 4;
  const col = new THREE.Color(c);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  // ほとんど色のない酒は、水のように透きとおらせる（色の濃さ = いちばん強い色と弱い色の差）
  const chroma = Math.max(col.r, col.g, col.b) - Math.min(col.r, col.g, col.b);
  if (chroma < 0.2 && hsl.l > 0.6 && cloud < 0.3) return clearish(`liq-clear:${c}:${top ? 1 : 0}`, top ? 0.32 : 0.1, 0.42, { color: c, roughness: 0.06 });
  col.setHSL(hsl.h, Math.min(1, hsl.s * 1.18 + 0.04), hsl.l * (1 - 0.12 * (1 - cloud)));
  const see = Math.min(0.86, 0.42 + Math.max(chroma * 0.75, (0.75 - hsl.l) * 0.75));
  const opacity = see + (1 - see) * Math.min(1, cloud * 1.6);
  return std(`liq:${c}:${cloud}:${top ? 1 : 0}`, {
    color: col,
    emissive: col,
    emissiveIntensity: top ? 0.5 : 0.36,
    roughness: 0.16 + cloud * 0.4,
    envMapIntensity: 0.35,
    toneMapped: false,
    vertexColors: !top,
    transparent: opacity < 0.99,
    opacity: top ? Math.min(1, opacity + 0.1) : opacity,
  });
}

/** 下へ行くほど色を深くする（液の厚み） */
function deepen(g: THREE.BufferGeometry, y0: number, y1: number): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = 0.62 + 0.42 * Math.min(1, Math.max(0, (p.getY(i) - y0) / Math.max(1e-4, y1 - y0)));
    c.set([k, k, k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** 液の量の目もりの細かさ（1 杯分を 40 段。手で注ぐと、少しずつ上がって見える） */
export const DRINK_LEVELS = 40;
/** 液の面の高さ。液の量はほぼ容積なので、すぼまった形のグラスでは高さを少し高めに見せる。1〜1.1 は、ふつうの 1 杯の線から縁いっぱいまで */
export function liquidY(glass: string, fill: number): number {
  const s = shapeOf(glass);
  if (fill > 1) return s.full + (glassLip(glass).y - 0.0008 - s.full) * Math.min(1, (fill - 1) / 0.1);
  const y0 = s.cup[0]![1];
  return y0 + (s.full - y0) * Math.min(1, Math.max(0, fill)) ** (s.cup[0]![0] < 0.012 ? 0.6 : 1);
}

/** 液（口から下 fill の所まで） */
function liquid(l: BarLook, amount: number): THREE.Object3D | null {
  const s = shapeOf(l.glass);
  const fill = Math.max(1, Math.round(amount * DRINK_LEVELS)) / DRINK_LEVELS;
  const y0 = s.cup[0]![1];
  const y = liquidY(l.glass, fill);
  if (amount <= 0.01) return null;
  const key = `${l.glass}:${Math.round(fill * DRINK_LEVELS)}`;
  const inner = 0.965;
  const body = cached(`drink:liq:${key}`, () => {
    const pts: P[] = [[0, y0 + 0.0005]];
    for (const [r, h] of s.cup) if (h < y) pts.push([r * inner, h + 0.0005]);
    // 色の深さが高さでなめらかに変わるように、間に点を足す
    const from = pts[pts.length - 1]!;
    const end: P = [radiusAt(s.cup, y) * inner, y];
    for (let i = 1; i < 6; i++) pts.push([from[0] + ((end[0] - from[0]) * i) / 6, from[1] + ((end[1] - from[1]) * i) / 6]);
    pts.push(end);
    return deepen(lathe(pts), y0, y);
  });
  const topG = cached(`drink:top:${key}`, () => new THREE.CircleGeometry(radiusAt(s.cup, y) * inner, SEG));
  const g = new THREE.Group();
  if (!s.metal) g.add(new THREE.Mesh(body, liquidMat(l, false)));
  const top = new THREE.Mesh(topG, liquidMat(l, true));
  top.rotation.x = -Math.PI / 2;
  top.position.y = y;
  g.add(top);
  g.userData.y = y;
  // 炭酸の泡（内側に付いた細かい粒）
  if (l.fizz && !s.metal) {
    const geo = cached(`drink:fizz:${key}`, () => {
      const b = new GeoBuilder();
      const m = FIZZ();
      for (let i = 0; i < 34; i++) {
        const rnd = (k: number) => (Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
        const h = y0 + (y - y0) * (0.06 + 0.92 * Math.abs(rnd(1)));
        const r = radiusAt(s.cup, h) * inner * (i % 3 === 0 ? 0.6 : 0.985);
        const a = Math.abs(rnd(2)) * Math.PI * 2;
        b.add(m, new THREE.SphereGeometry(0.0006 + 0.0005 * ((i * 7) % 5) * 0.4, 5, 4), { x: Math.cos(a) * r, y: h, z: Math.sin(a) * r });
      }
      return b.merged();
    });
    for (const q of geo) g.add(new THREE.Mesh(q.geo, q.mat));
  }
  return g;
}

/** 氷（種類ごとの並べ方。液の上に少し出る） */
function ice(l: BarLook, y: number): THREE.Object3D | null {
  if (l.ice === 'none') return null;
  const s = shapeOf(l.glass);
  const g = new THREE.Group();
  const y0 = s.cup[0]![1];
  const at = (h: number) => radiusAt(s.cup, h);
  const put = (geo: THREE.BufferGeometry, x: number, h: number, z: number, rx: number, ry: number, rz: number) => {
    const m = new THREE.Mesh(geo, ICE_MAT());
    m.position.set(x, h, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
  };
  if (l.ice === 'sphere') {
    const r = Math.min(0.031, at(y) * 0.82);
    put(cached(`drink:ice:sphere:${r.toFixed(3)}`, () => new THREE.SphereGeometry(r, 20, 14)), 0, Math.max(y0 + r, y - r * 0.55), 0, 0, 0, 0);
  } else if (l.ice === 'rock') {
    const r = Math.min(0.026, at(y) * 0.66);
    const geo = cached(`drink:ice:rock:${r.toFixed(3)}`, () => new THREE.IcosahedronGeometry(r * 1.2, 0));
    put(geo, 0.002, Math.max(y0 + r, y - r * 0.5), -0.001, 0.4, 0.7, 0.2);
  } else {
    const n = l.ice === 'crushed' ? 14 : 4;
    const a = l.ice === 'crushed' ? 0.0095 : 0.0185;
    const geo = cached(`drink:ice:${l.ice}`, () => (l.ice === 'crushed' ? new THREE.IcosahedronGeometry(a * 0.62, 0) : new THREE.BoxGeometry(a, a, a)));
    for (let i = 0; i < n; i++) {
      const k = i / n;
      const h = l.ice === 'crushed' ? y - 0.012 + (i % 4) * 0.0062 : y - a * 0.35 - Math.floor(i / 2) * a * 1.02;
      if (h < y0 + a * 0.4) continue;
      const rr = Math.max(0, at(Math.min(h, s.cup[s.cup.length - 1]![1])) - a * 0.85) * (l.ice === 'crushed' ? 0.35 + 0.65 * ((i * 0.618) % 1) : 0.62);
      const th = i * 2.4 + k;
      put(geo, Math.cos(th) * rr, h, Math.sin(th) * rr, 0.3 + i, i * 1.7, 0.2 * i);
    }
  }
  return g;
}

/** 飾り。lip = 口、y = 液の高さ */
function garnish(id: string, glass: string, y: number, slot: number): THREE.Object3D | null {
  const def = barGarnish(id);
  if (!def) return null;
  const lip = glassLip(glass);
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, h = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, h, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
  };
  const mat = (name: string, color: string, rough = 0.5, extra: THREE.MeshStandardMaterialParameters = {}) => std(`garn-${name}`, { color, roughness: rough, ...extra });
  const geo = <T extends THREE.BufferGeometry>(name: string, make: () => T): T => cached(`drink:garn:${name}`, make);
  // 縁に付ける物は、口の輪に沿って
  if (def.rim) {
    add(geo(`rim:${lip.r}`, () => new THREE.TorusGeometry(lip.r + 0.0008, 0.0024, 6, SEG)), mat(`rim-${id}`, def.color, 0.95), 0, lip.y - 0.001, 0, Math.PI / 2);
    return g;
  }
  // 口に差す物は slot ごとに向きを変える
  const th = -0.7 + slot * 2.3;
  const ex = Math.cos(th) * lip.r;
  const ez = Math.sin(th) * lip.r;
  switch (id) {
    case 'lemonpeel':
      add(geo('peel', () => new THREE.TorusGeometry(0.011, 0.0022, 5, 18, Math.PI * 1.5)), mat('peel', def.color, 0.6), ex * 0.9, lip.y + 0.002, ez * 0.9, 0.5, -th, 0.6);
      break;
    case 'lime':
      add(geo('lime', () => new THREE.SphereGeometry(0.0135, 14, 8, 0, Math.PI * 0.62)), mat('lime', def.color, 0.55, { side: THREE.DoubleSide }), ex, lip.y + 0.003, ez, 0.2, -th + 1.2, 0);
      add(geo('limein', () => new THREE.CircleGeometry(0.012, 14, 0, Math.PI)), mat('limein', '#d4ec9a', 0.5, { side: THREE.DoubleSide }), ex, lip.y + 0.003, ez, 0.2, -th + 1.2, 0);
      break;
    case 'orangeslice':
      add(geo('orange', () => new THREE.CylinderGeometry(0.0215, 0.0215, 0.0035, 22)), mat('orange', def.color, 0.55), ex, lip.y + 0.006, ez, Math.PI / 2, 0, th + Math.PI / 2);
      add(geo('orangein', () => new THREE.CylinderGeometry(0.0185, 0.0185, 0.0041, 22)), mat('orangein', '#ffc061', 0.45, { emissive: '#ff9a20', emissiveIntensity: 0.18 }), ex, lip.y + 0.006, ez, Math.PI / 2, 0, th + Math.PI / 2);
      break;
    case 'cherry': {
      const cy = Math.max(y + 0.003, lip.y - 0.004);
      add(geo('cherry', () => new THREE.SphereGeometry(0.0085, 14, 10)), mat('cherry', def.color, 0.18, { emissive: '#600010', emissiveIntensity: 0.3 }), ex * 0.62, cy, ez * 0.62);
      add(geo('cherrystem', () => new THREE.CylinderGeometry(0.0005, 0.0005, 0.024, 4)), mat('stem', '#5a3a1c', 0.8), ex * 0.62, cy + 0.018, ez * 0.62, 0.35, 0, 0.3);
      break;
    }
    case 'olive':
      add(geo('pick', () => new THREE.CylinderGeometry(0.0006, 0.0006, lip.r * 2.3, 4)), mat('pick', '#d8c090', 0.6), 0, lip.y - 0.006, 0, 0, 0.6, Math.PI / 2 - 0.35);
      for (const k of [-1, 0.15]) add(geo('olive', () => new THREE.SphereGeometry(0.0072, 12, 9)), mat('olive', def.color, 0.35), Math.cos(-0.6) * k * 0.013, lip.y - 0.006 + k * 0.0045, Math.sin(-0.6) * -k * 0.013);
      break;
    case 'mint':
      for (let i = 0; i < 5; i++) {
        const m = add(geo('mint', () => new THREE.SphereGeometry(0.0095, 8, 6)), mat('mint', i % 2 ? def.color : '#48b460', 0.6), Math.cos(i * 1.26) * 0.009 + ex * 0.35, Math.max(y, lip.y - 0.012) + 0.012 + (i % 2) * 0.005, Math.sin(i * 1.26) * 0.009 + ez * 0.35, 0.5, i * 1.26, 0.7);
        m.scale.set(1, 0.22, 0.62);
      }
      break;
    case 'pine':
      add(geo('pine', () => new THREE.CylinderGeometry(0.024, 0.024, 0.008, 3)), mat('pine', def.color, 0.6, { emissive: '#a88010', emissiveIntensity: 0.16 }), ex, lip.y + 0.012, ez, Math.PI / 2, 0, th);
      for (let i = 0; i < 3; i++) add(geo('pineleaf', () => new THREE.ConeGeometry(0.0035, 0.036, 4)), mat('pineleaf', '#3a8a3c', 0.7), ex + (i - 1) * 0.005, lip.y + 0.042, ez, 0, 0, (1 - i) * 0.4);
      break;
    case 'cinnamon':
      add(geo('cinnamon', () => new THREE.CylinderGeometry(0.0032, 0.0032, 0.1, 9)), mat('cinnamon', def.color, 0.85), ex * 0.5, lip.y - 0.012, ez * 0.5, 0.18, 0, -0.3);
      break;
    case 'flower':
      for (let i = 0; i < 6; i++) {
        const m = add(geo('petal', () => new THREE.SphereGeometry(0.0068, 8, 6)), mat('petal', def.color, 0.6, { emissive: '#5a2a90', emissiveIntensity: 0.25 }), ex * 0.8 + Math.cos((i * Math.PI) / 3) * 0.0072, Math.max(y + 0.002, lip.y - 0.002), ez * 0.8 + Math.sin((i * Math.PI) / 3) * 0.0072, 0, (-i * Math.PI) / 3, 0.35);
        m.scale.set(1, 0.3, 0.66);
      }
      add(geo('pistil', () => new THREE.SphereGeometry(0.0034, 8, 6)), mat('pistil', '#f8d048', 0.5), ex * 0.8, Math.max(y + 0.004, lip.y), ez * 0.8);
      break;
    case 'beans':
      for (let i = 0; i < 3; i++) {
        const m = add(geo('bean', () => new THREE.SphereGeometry(0.0046, 9, 7)), mat('bean', def.color, 0.4), Math.cos(i * 2.1) * 0.007, y + 0.0016, Math.sin(i * 2.1) * 0.007, 0, i * 2.1, 0);
        m.scale.set(1.25, 0.55, 0.85);
      }
      break;
    case 'goldleaf':
      for (let i = 0; i < 7; i++) add(geo('leaf', () => new THREE.CircleGeometry(0.0038, 5)), mat('leaf', def.color, 0.22, { metalness: 0.7, emissive: '#c89020', emissiveIntensity: 0.5, side: THREE.DoubleSide }), Math.cos(i * 2.4) * lip.r * 0.14 * (1 + (i % 4)), y + 0.0014, Math.sin(i * 2.4) * lip.r * 0.14 * (1 + (i % 4)), -Math.PI / 2 + 0.15 * (i % 3), i * 0.3, i);
      break;
    default:
      return null;
  }
  return g;
}

/** 飾り 1 つ（まん中が原点。制作の場面で、置いた所に付ける）。縁に付ける物は glassRim */
export function createGarnish(id: string, glass = 'coupe'): THREE.Group {
  const g = new THREE.Group();
  const o = garnish(id, glass, glassLip(glass).y - 0.006, 0);
  if (!o) return g;
  const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  o.position.sub(c);
  g.add(o);
  return g;
}

/** 縁の塩・砂糖（arc = 付いた長さ。2π で 1 周）。形は呼び出し側が片付ける */
export function glassRim(id: string, glass: string, arc: number, thick = 1): THREE.Mesh | null {
  const def = barGarnish(id);
  if (!def?.rim) return null;
  const lip = glassLip(glass);
  const m = new THREE.Mesh(new THREE.TorusGeometry(lip.r + 0.0008, 0.0024 * thick, 6, 48, Math.max(0.02, arc)), std(`garn-rim-${id}`, { color: def.color, roughness: 0.95 }));
  m.rotation.x = Math.PI / 2;
  m.position.y = lip.y - 0.001;
  return m;
}

/** グラスの外側に沿う霜の殻。段は下から上へ並ぶので、setDrawRange で好きな高さまで見せられる */
export const FROST_ROWS = 48;
export const FROST_SEG = 28;
export function frostGeometry(glass: string): THREE.BufferGeometry {
  return cached(`drink:frost:${glass}`, () => {
    const cup = shapeOf(glass).cup;
    const y0 = cup[0]![1] - (cup[0]![0] > 0.02 ? 0.006 : 0);
    const y1 = cup[cup.length - 1]![1];
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= FROST_ROWS; j++) {
      const y = y0 + ((y1 - y0) * j) / FROST_ROWS;
      const r = radiusAt(cup, y) + 0.0024;
      for (let i = 0; i <= FROST_SEG; i++) {
        const a = (i / FROST_SEG) * Math.PI * 2;
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        uv.push((i / FROST_SEG) * 3, (y - y0) / 0.08);
      }
    }
    for (let j = 0; j < FROST_ROWS; j++)
      for (let i = 0; i < FROST_SEG; i++) {
        const a = j * (FROST_SEG + 1) + i;
        idx.push(a, a + FROST_SEG + 1, a + FROST_SEG + 2, a, a + FROST_SEG + 2, a + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  });
}

/** カクテル 1 杯。fill = 残り（0〜1） */
/** 液の量（0 = 空、1 = 縁）→ グラスの絵の量（1 = ふつうの 1 杯の線、1.1 = 縁いっぱい） */
export const shownFill = (level: number): number => (level <= 0.9 ? level / 0.9 : 1 + Math.min(1, (level - 0.9) / 0.1) * 0.1);
/** 作品の絵の量: 入っている ml のとおりに（分からなければ、ふつうの 1 杯） */
export const mlFill = (l: BarLook, ml?: number): number => (ml === undefined ? 1 : shownFill(glassLevel(l.glass, l.ice, ml)));

export function createDrink(l: BarLook, fill: number): THREE.Group {
  const g = new THREE.Group();
  for (const { geo, mat } of glassMeshes(l.glass)) g.add(new THREE.Mesh(geo, mat));
  const liq = liquid(l, fill);
  const y = (liq?.userData.y as number | undefined) ?? shapeOf(l.glass).cup[0]![1];
  if (liq) g.add(liq);
  const ic = ice(l, y);
  if (ic) g.add(ic);
  l.garnish.forEach((id, i) => {
    const o = garnish(id, l.glass, y, i);
    if (o) g.add(o);
  });
  // 透けた物の重なり: 液 → 氷 → グラスの順に描く
  g.traverse((o) => {
    o.castShadow = false;
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mt = m.material as THREE.Material;
    m.renderOrder = mt === GLASS_MAT() ? 4 : mt === ICE_MAT() ? 3 : mt.transparent ? 2 : 1;
  });
  return g;
}

/** 手に持つ物の名前（`drink:見た目:残りの口数`）から作る。読めなければ空 */
export function createDrinkFrom(kind: string): THREE.Group {
  const [, look, left] = kind.split(':');
  const l = look ? decodeLook(look) : null;
  return l ? createDrink(l, Math.min(1, Math.max(0, Number(left) / 3))) : new THREE.Group();
}

/** シェイカー（銀。バーテンダーの手・制作の場面） */
export function createShaker(): THREE.Group {
  const parts = cached('drink:shaker', () => {
    const b = new GeoBuilder();
    const silver = std('shaker-silver', { color: '#dfe3e8', metalness: 0.78, roughness: 0.2 });
    b.add(silver, lathe([[0, 0], [0.032, 0], [0.036, 0.01], [0.043, 0.12], [0.042, 0.124], [0.034, 0.15], [0.022, 0.168], [0.021, 0.172], [0.021, 0.196], [0.018, 0.202], [0, 0.204]]));
    b.add(silver, new THREE.TorusGeometry(0.0425, 0.0016, 6, SEG), { y: 0.122, rx: Math.PI / 2 });
    return b.merged();
  });
  // 両手で持つので、まん中を原点に
  const g = new THREE.Group();
  for (const { geo, mat } of parts) g.add(new THREE.Mesh(geo, mat)).children.at(-1)!.position.y = -0.1;
  return g;
}
