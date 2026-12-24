// 地下のバーの道具（docs/BAR_PLAN.md 2 回目 2026-12-24）: 瓶 10 種の形・計量グラス・ミキシンググラス・ミキサー・バースプーン・手。
// 自分で作る場面（underground/craft-stage.ts）だけが使う。形と素材は共有（呼び出し側の片付けはいらない）。
// 原点は底の中心（手は、握る棒の軸）。大きさは本物の寸法（m）

import * as THREE from 'three';
import { barLiquid, type BarBottle, type BarLiquid } from '@jiro/core';
import { cached, GeoBuilder } from './common';
import { clearish, coarse, GLASS_MAT, GLASS_RIM, lathe, std, type P } from './drink';
import { JP_FONT, sharedTexture } from './textures';

interface BottleShape {
  /** 外側の輪郭（底 → 口） */
  pts: readonly P[];
  /** 肩より下の、四角さ（0 = 丸い、4 以上で四角く）と奥行きの割合 */
  sq?: number;
  flat?: number;
  /** 肩の高さ（ここから上は丸い首） */
  shoulder: number;
  /** ラベルの下・上の高さ */
  label: readonly [number, number];
  /** 中が見える（ガラス） */
  glass?: boolean;
  /** 口に栓がある */
  cap?: 'metal' | 'cork' | 'plastic';
  open?: boolean;
}

const SHAPE: Record<BarBottle, BottleShape> = {
  tall: { pts: [[0.034, 0], [0.037, 0.006], [0.037, 0.17], [0.031, 0.2], [0.015, 0.226], [0.0138, 0.286]], shoulder: 0.17, label: [0.045, 0.14], glass: true, cap: 'metal' },
  square: { pts: [[0.034, 0], [0.037, 0.006], [0.037, 0.15], [0.033, 0.168], [0.0152, 0.182], [0.0142, 0.232]], sq: 5, shoulder: 0.15, label: [0.035, 0.125], glass: true, cap: 'cork' },
  round: { pts: [[0.038, 0], [0.045, 0.01], [0.048, 0.06], [0.045, 0.108], [0.026, 0.146], [0.0148, 0.166], [0.0138, 0.232]], shoulder: 0.108, label: [0.028, 0.096], glass: true, cap: 'cork' },
  slim: { pts: [[0.024, 0], [0.027, 0.006], [0.027, 0.19], [0.021, 0.216], [0.0115, 0.238], [0.0108, 0.298]], shoulder: 0.19, label: [0.05, 0.15], glass: true, cap: 'metal' },
  flask: { pts: [[0.044, 0], [0.048, 0.007], [0.048, 0.125], [0.041, 0.152], [0.0165, 0.17], [0.0148, 0.222]], sq: 4, flat: 0.62, shoulder: 0.125, label: [0.03, 0.105], glass: true, cap: 'cork' },
  can: { pts: [[0.026, 0], [0.031, 0.006], [0.031, 0.11], [0.0275, 0.119], [0.0265, 0.122], [0.0245, 0.1195], [0, 0.1195]], shoulder: 0.11, label: [0.006, 0.11], open: true },
  carton: { pts: [[0.038, 0], [0.038, 0.16], [0.004, 0.2], [0.004, 0.214]], sq: 14, shoulder: 0.214, label: [0.02, 0.145], open: true },
  jug: { pts: [[0.034, 0], [0.041, 0.012], [0.041, 0.1], [0.033, 0.135], [0.036, 0.162]], shoulder: 0.1, label: [0.03, 0.085], glass: true, open: true },
  dasher: { pts: [[0.018, 0], [0.0205, 0.004], [0.0205, 0.075], [0.0135, 0.092], [0.0092, 0.1], [0.0088, 0.128]], shoulder: 0.075, label: [0.006, 0.085], glass: true, cap: 'plastic' },
  egg: { pts: [[0.018, 0], [0.026, 0.006], [0.032, 0.035], [0.029, 0.062], [0.031, 0.072]], shoulder: 0.035, label: [0.012, 0.05], open: true },
};

/** 口の高さと半径（注ぐときの支点） */
export function bottleNeck(b: BarBottle): { y: number; r: number } {
  const p = SHAPE[b].pts;
  if (b === 'can') return { y: 0.12, r: 0.02 };
  if (b === 'carton') return { y: 0.2, r: 0.012 };
  const [r, y] = p[p.length - 1]!;
  return { y, r };
}
/** 握る所の高さと半径 */
export function bottleGrip(b: BarBottle): { y: number; r: number } {
  const s = SHAPE[b];
  const y = b === 'can' || b === 'egg' || b === 'dasher' ? s.shoulder * 0.45 : s.shoulder * 0.62;
  let r = s.pts[0]![0];
  for (const [pr, py] of s.pts) if (py <= y) r = pr;
  return { y, r: r * (s.flat ? 0.8 : 1) };
}

/** 肩より下を四角くした回転体 */
function body(s: BottleShape, pts: readonly P[], seg = 28): THREE.BufferGeometry {
  // 四角い瓶は、肩の角の陰影が出るように間の点を足す
  const g = lathe(pts, s.sq ? 40 : seg);
  if (!s.sq && !s.flat) return g;
  const p = g.getAttribute('position');
  const n = s.sq ?? 2;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-6) continue;
    const k = y <= s.shoulder ? 1 : Math.max(0, 1 - (y - s.shoulder) / 0.02);
    const c = Math.abs(x / r);
    const q = Math.abs(z / r);
    const f = 1 + (1 / (c ** n + q ** n) ** (1 / n) - 1) * k * 0.86;
    p.setXYZ(i, x * f, y, z * f * (1 + ((s.flat ?? 1) - 1) * k));
  }
  g.computeVertexNormals();
  return g;
}

/** ラベルの絵（紙の地・縁取り・日本語の名前・英語の名前） */
function labelTex(l: BarLiquid): THREE.Texture {
  const [a, b] = SHAPE[l.bottle].label;
  const w = 256;
  const h = Math.round((w * (b - a)) / 0.1);
  return sharedTexture(`barlabel:${l.id}`, w, h, (c) => {
    const col = new THREE.Color(l.label);
    const lum = col.r * 0.3 + col.g * 0.59 + col.b * 0.11;
    c.fillStyle = l.label;
    c.fillRect(0, 0, w, h);
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0.22)');
    g.addColorStop(0.5, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.22)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    // 名前の帯（クリーム色の紙）
    const ink = '#2a1a10';
    c.fillStyle = '#f4e8cc';
    c.fillRect(0, h * 0.2, w, h * 0.6);
    c.strokeStyle = lum > 0.5 ? '#8a6a2a' : '#d8b45a';
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(0, h * 0.2);
    c.lineTo(w, h * 0.2);
    c.moveTo(0, h * 0.8);
    c.lineTo(w, h * 0.8);
    c.stroke();
    c.fillStyle = ink;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    // 「レモン」＋「リキュール」のように、名前と種類を 2 行に分ける。横から見えなくなる端には書かない
    const m = /^(.+?)の?(リキュール|果汁|シロップ|果肉ジュース)$/.exec(l.name);
    const name = m ? m[1]! : l.name;
    const see = l.bottle === 'can' ? 0.44 : SHAPE[l.bottle].sq ? 0.84 : 0.66;
    let px = Math.min(54, h * 0.3);
    c.font = `800 ${px}px ${JP_FONT}`;
    const tw = c.measureText(name).width;
    if (tw > w * see) c.font = `800 ${(px *= (w * see) / tw)}px ${JP_FONT}`;
    c.fillText(name, w / 2, h * 0.43);
    c.font = m ? `700 ${Math.min(22, h * 0.13)}px ${JP_FONT}` : `600 ${Math.min(19, h * 0.11)}px Georgia, 'Times New Roman', serif`;
    c.fillText(m ? m[2]! : l.en.toUpperCase(), w / 2, h * 0.67, w * see);
  });
}

const CAP: Record<'metal' | 'cork' | 'plastic', () => THREE.Material> = {
  metal: () => std('cap-metal', { color: '#c9a24a', metalness: 0.7, roughness: 0.32 }),
  cork: () => std('cap-cork', { color: '#6a4428', roughness: 0.7 }),
  plastic: () => std('cap-plastic', { color: '#e8c838', roughness: 0.5 }),
};
const CAN = () => std('can-metal', { color: '#cfd4d8', metalness: 0.75, roughness: 0.3 });

/** 瓶の中の液（画面の階調で鮮やかさが落ちないように、少し自分の色で光らせる） */
function insideMat(l: BarLiquid): THREE.Material {
  const c = coarse(l.color);
  const col = new THREE.Color(c);
  const pale = l.tint < 0.12 && l.cloud < 0.3;
  if (pale) return clearish(`inside-pale:${c}`, 0.12, 0.4, { color: c, roughness: 0.08 });
  return std(`inside:${c}`, { color: col, emissive: col, emissiveIntensity: 0.28, roughness: 0.25, envMapIntensity: 0.4 });
}

/** 材料の瓶・缶・紙パック。capless = 栓を抜いた形 */
export function createBottle(id: string, capless = false): THREE.Group {
  const l = barLiquid(id);
  const g = new THREE.Group();
  if (!l) return g;
  const s = SHAPE[l.bottle];
  const parts = cached(`bottle:${id}:${capless ? 1 : 0}`, () => {
    const b = new GeoBuilder();
    if (l.bottle === 'can') b.add(CAN(), body(s, s.pts));
    else if (l.bottle === 'carton') {
      const paper = std(`carton:${l.label}`, { color: l.label, roughness: 0.62, envMapIntensity: 0.35 });
      b.add(paper, body(s, s.pts));
      b.add(paper, new THREE.BoxGeometry(0.066, 0.016, 0.004), { y: 0.206 });
      b.add(CAP.plastic(), new THREE.CylinderGeometry(0.0095, 0.0095, 0.012, 14), { x: 0.012, y: 0.186, z: 0.022, rx: 0.7 });
    } else if (l.bottle === 'egg') {
      const china = std('egg-china', { color: '#f7f2e8', roughness: 0.3 });
      b.add(china, lathe([...s.pts, [0.028, 0.072], [0.026, 0.06], [0, 0.03]]));
      b.add(std('egg-shell', { color: '#e8c8a0', roughness: 0.6 }), new THREE.SphereGeometry(0.018, 18, 12), { x: 0, y: 0.074, z: 0, sy: 1.28 });
    } else {
      // ガラスの瓶: 中の液 → 外のガラス → 栓
      const fill = l.bottle === 'jug' ? 0.92 : 0.97;
      const top = l.bottle === 'jug' ? 0.12 : s.shoulder + 0.012;
      const inner: P[] = [[0, 0.004]];
      for (const [r, y] of s.pts) if (y < top) inner.push([r * fill - 0.001, y + 0.004]);
      inner.push([inner[inner.length - 1]![0] * (l.bottle === 'jug' ? 1 : 0.94), top], [0, top]);
      b.add(insideMat(l), body(s, inner));
      b.add(BOTTLE_GLASS(), body(s, [[0, 0], ...s.pts]));
      if (l.bottle === 'jug') {
        b.add(GLASS_RIM(), new THREE.TorusGeometry(0.036, 0.0016, 6, 28), { y: 0.162, rx: Math.PI / 2 });
        b.add(GLASS_RIM(), new THREE.TorusGeometry(0.034, 0.0052, 8, 20, Math.PI), { x: 0.036, y: 0.082, rz: -Math.PI / 2 });
      }
      const [nr, ny] = s.pts[s.pts.length - 1]!;
      if (s.cap && !capless) b.add(CAP[s.cap](), new THREE.CylinderGeometry(nr * 1.18, nr * 1.18, 0.024, 16), { y: ny + 0.004 });
      if (!s.open) b.add(GLASS_RIM(), new THREE.TorusGeometry(nr, 0.0016, 6, 18), { y: ny, rx: Math.PI / 2 });
    }
    return b.merged();
  });
  for (const { geo, mat } of parts) g.add(new THREE.Mesh(geo, mat));
  // ラベル（正面が +z。瓶の胴に沿わせる）
  if (l.bottle !== 'egg') {
    const lab = cached(`bottle:label:${l.bottle}`, () => {
      const [y0, y1] = s.label;
      const at = (y: number) => {
        for (let i = 1; i < s.pts.length; i++) {
          const [r0, h0] = s.pts[i - 1]!;
          const [r1, h1] = s.pts[i]!;
          if (y <= h1) return r0 + ((r1 - r0) * (y - h0)) / Math.max(1e-6, h1 - h0);
        }
        return s.pts[0]![0];
      };
      const N = 24;
      const M = 6;
      const wrap = l.bottle === 'can' ? Math.PI * 1.4 : s.sq ? 1.42 : 2.3;
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (let j = 0; j <= M; j++)
        for (let i = 0; i <= N; i++) {
          const y = y0 + ((y1 - y0) * j) / M;
          const a = (i / N - 0.5) * wrap;
          const r = at(y) + 0.0007;
          const cx = Math.sin(a);
          const cz = Math.cos(a);
          const n = s.sq ?? 2;
          const f = 1 + (1 / (Math.abs(cx) ** n + Math.abs(cz) ** n) ** (1 / n) - 1) * (s.sq ? 0.86 : 0);
          pos.push(cx * r * f, y, cz * r * f * (s.flat ?? 1) + (s.flat ? 0.0022 : 0));
          uv.push(i / N, j / M);
        }
      for (let j = 0; j < M; j++)
        for (let i = 0; i < N; i++) {
          const a = j * (N + 1) + i;
          idx.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1);
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    });
    const m = new THREE.Mesh(lab, cached(`bottle:labelmat:${id}`, () => new THREE.MeshStandardMaterial({ map: labelTex(l), roughness: 0.6 })));
    g.add(m);
  }
  order(g);
  return g;
}

const BOTTLE_GLASS = () => clearish('bottle-glass', 0.05, 0.62, { color: '#eaf3f2', roughness: 0.06, metalness: 0.1 });

/** 透けた物の重なり: 中身 → ガラス */
function order(g: THREE.Object3D): void {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mt = m.material as THREE.Material;
    m.renderOrder = mt === BOTTLE_GLASS() || mt === GLASS_MAT() ? 4 : mt.transparent ? 2 : 1;
  });
}

// ───────────────────────── 道具 ─────────────────────────

/** 計量グラス: 内側の半径・底・口の高さと、金の線の高さ（線 = 狙いの量） */
export const JIG = { r: 0.027, y0: 0.012, top: 0.112, line: 0.076 } as const;

export function createMeasure(): THREE.Group {
  const parts = cached('bar:measure', () => {
    const b = new GeoBuilder();
    b.add(GLASS_MAT(), lathe([[JIG.r - 0.002, JIG.y0], [JIG.r + 0.0016, JIG.y0 + 0.004], [JIG.r + 0.0018, JIG.top]]));
    b.add(GLASS_RIM(), new THREE.CylinderGeometry(JIG.r + 0.003, JIG.r + 0.006, JIG.y0, 28), { y: JIG.y0 / 2 });
    b.add(GLASS_RIM(), new THREE.TorusGeometry(JIG.r + 0.001, 0.0012, 6, 28), { y: JIG.top, rx: Math.PI / 2 });
    // 目盛り（細い白い線）と、狙いの金の線
    const thin = std('measure-line', { color: '#e8f0f2', emissive: '#a8b8bc', emissiveIntensity: 0.3, roughness: 0.6 });
    for (const k of [0.25, 0.5, 0.75]) b.add(thin, new THREE.TorusGeometry(JIG.r + 0.0022, 0.00045, 4, 24, 0.9), { y: JIG.y0 + (JIG.line - JIG.y0) * k, rx: Math.PI / 2, rz: 0 });
    const gold = std('measure-gold', { color: '#ffcf4a', emissive: '#ffb020', emissiveIntensity: 0.9, metalness: 0.4, roughness: 0.3 });
    b.add(gold, new THREE.TorusGeometry(JIG.r + 0.0024, 0.0011, 6, 32), { y: JIG.line, rx: Math.PI / 2 });
    return b.merged();
  });
  const g = new THREE.Group();
  for (const { geo, mat } of parts) g.add(new THREE.Mesh(geo, mat));
  order(g);
  return g;
}

/** 混ぜる器の内側（中の液を描くための半径と高さ） */
export const VESSEL = {
  shake: { r: 0.038, y0: 0.012, top: 0.122 },
  stir: { r: 0.044, y0: 0.014, top: 0.142 },
  blend: { r: 0.045, y0: 0.01, top: 0.158 },
} as const;
export type VesselKind = keyof typeof VESSEL;

const SILVER = () => std('bar-silver', { color: '#dfe3e8', metalness: 0.78, roughness: 0.2 });

/** シェイカーの本体（ふたを外した形）・ミキシンググラス・ミキサー */
export function createVessel(kind: VesselKind): THREE.Group {
  const parts = cached(`bar:vessel:${kind}`, () => {
    const b = new GeoBuilder();
    if (kind === 'shake') {
      const m = cached('bar:tin', () => {
        const x = SILVER().clone() as THREE.MeshStandardMaterial;
        x.side = THREE.DoubleSide;
        return x;
      });
      b.add(m, lathe([[0, 0], [0.032, 0], [0.036, 0.01], [0.043, 0.124]]));
      b.add(SILVER(), new THREE.TorusGeometry(0.043, 0.0014, 6, 28), { y: 0.124, rx: Math.PI / 2 });
    } else if (kind === 'stir') {
      b.add(GLASS_MAT(), lathe([[0.044, 0.012], [0.0465, 0.016], [0.0465, 0.144]]));
      b.add(GLASS_RIM(), new THREE.CylinderGeometry(0.047, 0.045, 0.012, 28), { y: 0.006 });
      b.add(GLASS_RIM(), new THREE.TorusGeometry(0.0462, 0.0016, 6, 28), { y: 0.144, rx: Math.PI / 2 });
      // 切り子の模様（細い斜めの線）
      const cut = GLASS_RIM();
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        for (const s of [-1, 1]) b.add(cut, new THREE.BoxGeometry(0.0011, 0.05, 0.0011), { x: Math.cos(a) * 0.0468, y: 0.042, z: Math.sin(a) * 0.0468, ry: -a, rx: s * 0.42 });
      }
    } else {
      b.add(BLACK(), new THREE.CylinderGeometry(0.041, 0.044, 0.01, 28), { y: 0.005 });
      b.add(GLASS_MAT(), lathe([[0.038, 0.008], [0.042, 0.014], [0.054, 0.162]]));
      b.add(GLASS_RIM(), new THREE.TorusGeometry(0.054, 0.0018, 6, 28), { y: 0.162, rx: Math.PI / 2 });
      b.add(GLASS_RIM(), new THREE.TorusGeometry(0.042, 0.006, 8, 20, Math.PI), { x: 0.05, y: 0.085, rz: -Math.PI / 2 });
    }
    return b.merged();
  });
  const g = new THREE.Group();
  for (const { geo, mat } of parts) g.add(new THREE.Mesh(geo, mat));
  order(g);
  return g;
}

const BLACK = () => std('blend-base', { color: '#2a2320', metalness: 0.35, roughness: 0.35 });
/** ミキサーの台の高さ（この上にジャーを載せる） */
export const BLENDER_H = 0.1;
/** ミキサーの台（lid = ジャーのふた） */
export function createBlender(): { base: THREE.Group; lid: THREE.Group } {
  const make = (key: string, f: (b: GeoBuilder) => void) => {
    const g = new THREE.Group();
    for (const { geo, mat } of cached(key, () => {
      const b = new GeoBuilder();
      f(b);
      return b.merged();
    }))
      g.add(new THREE.Mesh(geo, mat));
    return g;
  };
  return {
    base: make('bar:blender', (b) => {
      b.add(BLACK(), lathe([[0, 0], [0.068, 0], [0.07, 0.01], [0.056, 0.09], [0.046, BLENDER_H], [0, BLENDER_H]]));
      b.add(std('bar-brass', { color: '#c9a24a', metalness: 0.7, roughness: 0.3 }), new THREE.TorusGeometry(0.0575, 0.0022, 6, 28), { y: 0.088, rx: Math.PI / 2 });
      b.add(std('blend-knob', { color: '#e8c060', emissive: '#a06a10', emissiveIntensity: 0.4, metalness: 0.5, roughness: 0.3 }), new THREE.CylinderGeometry(0.012, 0.012, 0.012, 18), { y: 0.045, z: 0.063, rx: Math.PI / 2 - 0.16 });
    }),
    lid: make('bar:blender-lid', (b) => {
      b.add(BLACK(), new THREE.CylinderGeometry(0.056, 0.055, 0.016, 28), { y: 0.17 });
      b.add(BLACK(), new THREE.CylinderGeometry(0.018, 0.022, 0.014, 18), { y: 0.185 });
    }),
  };
}

/** バースプーン（らせんの柄。原点は柄の上の端、先は −y） */
export function createSpoon(): THREE.Group {
  const parts = cached('bar:spoon', () => {
    const b = new GeoBuilder();
    b.add(SILVER(), new THREE.CylinderGeometry(0.0016, 0.0016, 0.24, 8), { y: -0.12 });
    for (let i = 0; i < 16; i++) b.add(SILVER(), new THREE.TorusGeometry(0.0019, 0.0006, 4, 10), { y: -0.05 - i * 0.009, rx: Math.PI / 2 + 0.5 });
    b.add(SILVER(), new THREE.SphereGeometry(0.0085, 14, 10), { y: -0.245, sz: 0.32, sy: 1.35 });
    b.add(SILVER(), new THREE.SphereGeometry(0.0042, 12, 8));
    return b.merged();
  });
  const g = new THREE.Group();
  for (const { geo, mat } of parts) g.add(new THREE.Mesh(geo, mat));
  return g;
}

/**
 * 握った手（白いシャツの袖口と黒い袖）。原点を通る縦の棒（半径 r）を握る形。side = 1 で右手。
 * 腕は手首から手前へ伸びる別の部品（userData.arm）。out = 外へ、down = 下へ開く量。瓶を傾けるときは、腕だけ逆に回して向きを保つ
 */
export function createHand(r: number, side: 1 | -1, out = 0.3, down = 0.35): THREE.Group {
  const t = 0.0088;
  const R = r + t * 0.82;
  const px = side * (R + 0.007);
  const skin = () => std('hand-skin', { color: '#e2b08c', roughness: 0.62, envMapIntensity: 0.25 });
  const hand = cached(`bar:hand:${r.toFixed(3)}:${side}`, () => {
    const b = new GeoBuilder();
    const nail = std('hand-nail', { color: '#f0cdb6', roughness: 0.4, envMapIntensity: 0.3 });
    // 手のひらは外側（side の向き）、指は手前を通って反対側へ回り込む
    const from = side > 0 ? 0.35 : Math.PI - 0.35;
    for (let k = 0; k < 4; k++) {
      const y = (1.5 - k) * 0.0182;
      const rr = R + (k === 3 ? -0.0008 : 0);
      const th = k === 3 ? t * 0.86 : t;
      const arc = Math.min(2.7, 0.062 / Math.max(0.012, rr));
      // 円の一部を、手前（+z）まわりに置く
      const seg = new THREE.TorusGeometry(rr, th, 10, 22, arc);
      seg.rotateX(Math.PI / 2);
      if (side < 0) seg.rotateY(Math.PI + arc);
      seg.rotateY(-0.35 * side);
      b.add(skin(), seg, { y });
      const a = side > 0 ? from + arc : from - arc;
      b.add(skin(), new THREE.SphereGeometry(th, 10, 8), { x: Math.cos(a) * rr, y, z: Math.sin(a) * rr });
      b.add(nail, new THREE.SphereGeometry(th * 0.62, 8, 6), { x: Math.cos(a) * (rr + th * 0.55), y, z: Math.sin(a) * (rr + th * 0.55), sy: 0.8 });
      b.add(skin(), new THREE.SphereGeometry(th * 1.12, 10, 8), { x: Math.cos(from) * rr, y, z: Math.sin(from) * rr });
    }
    // 親指（奥を回る）
    const thumb = new THREE.TorusGeometry(R + 0.001, t * 1.12, 10, 16, Math.min(1.9, 0.05 / Math.max(0.012, R)));
    thumb.rotateX(-Math.PI / 2);
    if (side < 0) thumb.scale(-1, 1, 1);
    b.add(skin(), thumb, { y: 0.021, rz: 0.12 * side });
    // 手のひら
    b.add(skin(), new THREE.SphereGeometry(0.036, 18, 14), { x: px, y: -0.004, z: 0.012, sx: 0.5, sy: 1.1, sz: 0.92 });
    return b.merged();
  });
  // 腕: −y の向きへ伸びる形で作り、手前・外・下へ向ける
  const arm = cached('bar:arm', () => {
    const b = new GeoBuilder();
    const cuff = std('hand-cuff', { color: '#f6f3ec', roughness: 0.75, envMapIntensity: 0.3 });
    const sleeve = std('hand-sleeve', { color: '#120d0b', roughness: 0.95, envMapIntensity: 0.08 });
    b.add(skin(), new THREE.SphereGeometry(0.0225, 14, 10));
    b.add(skin(), new THREE.CylinderGeometry(0.0215, 0.0235, 0.05, 16), { y: -0.025 });
    b.add(cuff, new THREE.CylinderGeometry(0.0275, 0.0285, 0.028, 20), { y: -0.052 });
    b.add(std('bar-brass', { color: '#c9a24a', metalness: 0.7, roughness: 0.3 }), new THREE.SphereGeometry(0.0042, 10, 8), { x: 0, y: -0.052, z: -0.0285 });
    b.add(sleeve, new THREE.CylinderGeometry(0.0315, 0.044, 0.4, 20), { y: -0.262 });
    return b.merged();
  });
  const g = new THREE.Group();
  for (const { geo, mat } of hand) g.add(new THREE.Mesh(geo, mat));
  const ag = new THREE.Group();
  const aim = new THREE.Group();
  for (const { geo, mat } of arm) aim.add(new THREE.Mesh(geo, mat));
  aim.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(side * out, -down, 1).normalize());
  ag.add(aim);
  ag.position.set(px + side * 0.002, -0.006, 0.036);
  g.add(ag);
  g.userData.arm = ag;
  return g;
}
