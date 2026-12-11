// 地下 2 階の 3D（統合カジノの計画 docs/GRAND_CASINO_PLAN.md。G1 のブロックアウト）: 高級カジノ「JIRO GRAND CASINO」と VIP HIGH ROLLER。
// 床・壁・天井の形は scene.ts の buildShell（core の UG_MAP から）。ここでは素材と、飾り（シャンデリア・柱・バー・大型モニター・
// VIP の扉と看板・ソファ）を作る。台はまだ置かない（G4 以降）。iPhone の重さを考え、光は光る素材で見せ、点光源は scene.ts の 6 個を使い回す

import * as THREE from 'three';
import { UG_B2_Z, UG_MAP, type UgArea, type UgRect } from '@jiro/core';
import { cached, GeoBuilder, meshesFromMerged } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';

const B2 = UG_B2_Z;

function std(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('uggmat:' + key, () => new THREE.MeshStandardMaterial(p));
}

/** 大理石（地の色と筋の色。筋はゆるい曲線） */
function marbleTex(key: string, base: string, vein: string, veinAlpha: number): THREE.CanvasTexture {
  return cached('uggtex:marble' + key, () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        c.fillStyle = base;
        c.fillRect(0, 0, w, h);
        // 石目のまだら
        for (let i = 0; i < 900; i++) {
          const v = (i * 97) % 40;
          c.fillStyle = `rgba(${v + 90},${v + 80},${v + 70},0.05)`;
          c.fillRect((i * 53) % w, (i * 131) % h, 6, 6);
        }
        c.strokeStyle = vein;
        c.globalAlpha = veinAlpha;
        for (let k = 0; k < 7; k++) {
          c.lineWidth = 0.6 + (k % 3) * 0.7;
          c.beginPath();
          let x = ((k * 61) % w) - 20;
          let y = (k * 37) % h;
          c.moveTo(x, y);
          for (let j = 0; j < 12; j++) {
            x += 22 + ((j * k * 7) % 9);
            y += Math.sin(j * 0.9 + k) * 14 + 6;
            c.lineTo(x, y % (h + 40));
          }
          c.stroke();
        }
        c.globalAlpha = 1;
        // 石の目地（1m ごとに細い金の線）
        c.fillStyle = 'rgba(201,162,74,0.55)';
        c.fillRect(0, 0, w, 2);
        c.fillRect(0, 0, 2, h);
      },
      { repeat: true },
    ),
  );
}

/** 壁の布張り（ダマスク柄。地の色と柄の色） */
function damaskTex(key: string, base: string, pattern: string): THREE.CanvasTexture {
  return cached('uggtex:damask' + key, () =>
    canvasTexture(
      128,
      128,
      (c, w, h) => {
        c.fillStyle = base;
        c.fillRect(0, 0, w, h);
        c.fillStyle = pattern;
        const motif = (cx: number, cy: number, s: number) => {
          c.beginPath();
          c.moveTo(cx, cy - s);
          c.quadraticCurveTo(cx + s * 0.8, cy - s * 0.2, cx, cy + s);
          c.quadraticCurveTo(cx - s * 0.8, cy - s * 0.2, cx, cy - s);
          c.fill();
          c.beginPath();
          c.arc(cx, cy - s * 1.2, s * 0.18, 0, Math.PI * 2);
          c.fill();
        };
        motif(w / 2, h / 2, 26);
        motif(0, 0, 26);
        motif(w, 0, 26);
        motif(0, h, 26);
        motif(w, h, 26);
      },
      { repeat: true },
    ),
  );
}

/** 赤いじゅうたん（金の縁取り。通路の敷物） */
function runnerTex(): THREE.CanvasTexture {
  return cached('uggtex:runner', () =>
    canvasTexture(
      128,
      256,
      (c, w, h) => {
        c.fillStyle = '#5a0a12';
        c.fillRect(0, 0, w, h);
        c.fillStyle = '#c9a24a';
        c.fillRect(6, 0, 4, h);
        c.fillRect(w - 10, 0, 4, h);
        c.strokeStyle = 'rgba(201,162,74,0.45)';
        c.lineWidth = 2;
        for (let y = 16; y < h; y += 32) {
          c.beginPath();
          c.moveTo(w / 2, y - 10);
          c.lineTo(w / 2 + 14, y);
          c.lineTo(w / 2, y + 10);
          c.lineTo(w / 2 - 14, y);
          c.closePath();
          c.stroke();
        }
      },
      { repeat: true },
    ),
  );
}

/** 文字の看板（金の文字・黒地）。光る素材にする */
function signMat(key: string, lines: { text: string; size: number; color?: string }[], w = 1024, h = 256, bg = '#0b0806'): THREE.MeshStandardMaterial {
  return cached('uggsign:' + key, () => {
    const tex = canvasTexture(
      w,
      h,
      (c) => {
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, bg);
        g.addColorStop(1, '#000');
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);
        c.strokeStyle = '#c9a24a';
        c.lineWidth = 6;
        c.strokeRect(10, 10, w - 20, h - 20);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        const total = lines.reduce((a, l) => a + l.size * 1.25, 0);
        let y = h / 2 - total / 2;
        for (const l of lines) {
          y += (l.size * 1.25) / 2;
          c.font = `700 ${l.size}px "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif`;
          c.fillStyle = l.color ?? '#f2d27a';
          c.shadowColor = 'rgba(255,200,90,0.8)';
          c.shadowBlur = 18;
          c.fillText(l.text, w / 2, y);
          y += (l.size * 1.25) / 2;
        }
        c.shadowBlur = 0;
      },
      { mipmaps: true },
    );
    return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.9, roughness: 0.4 });
  });
}

export const G = {
  gold: () => std('gold', { color: '#c9a24a', roughness: 0.28, metalness: 0.9 }),
  goldDark: () => std('goldDark', { color: '#8a6a2a', roughness: 0.35, metalness: 0.85 }),
  goldGlow: () => std('goldGlow', { color: '#ffd98a', emissive: '#ffc35a', emissiveIntensity: 1.5, roughness: 0.4 }),
  marble: () => std('marble', { map: marbleTex('cream', '#e9e1d2', '#7d6a55', 0.5), roughness: 0.16, metalness: 0.05 }),
  marbleBlack: () => std('marbleBlack', { map: marbleTex('black', '#0d0c0d', '#c9a24a', 0.35), roughness: 0.14, metalness: 0.1 }),
  marbleWall: () => std('marbleWall', { map: marbleTex('wall', '#d8cfbd', '#6e5c48', 0.4), roughness: 0.22, metalness: 0.05 }),
  damask: () => std('damask', { map: damaskTex('red', '#3c0a10', 'rgba(150,100,40,0.35)'), roughness: 0.85 }),
  velvet: () => std('velvet', { map: damaskTex('navy', '#0d1226', 'rgba(170,130,60,0.28)'), roughness: 0.95 }),
  runner: () => std('runner', { map: runnerTex(), roughness: 1 }),
  feltIsland: () => std('feltIsland', { color: '#0e2b22', roughness: 1 }),
  crystal: () => std('crystal', { color: '#fff6e0', emissive: '#ffe0a8', emissiveIntensity: 2.2, roughness: 0.05, metalness: 0.2 }),
  darkWood: () => std('darkWood', { color: '#22130b', roughness: 0.4, metalness: 0.05 }),
  doorWood: () => std('doorWood', { color: '#2e170c', roughness: 0.32, metalness: 0.08 }),
  leatherRed: () => std('leatherRed', { color: '#5a1018', roughness: 0.5 }),
  black: () => std('black', { color: '#080808', roughness: 0.5 }),
  ceiling: () => std('ceiling', { color: '#140d08', roughness: 0.9 }),
  mirror: () => std('mirror', { color: '#40362c', roughness: 0.05, metalness: 1 }),
  bottle: (i: number) =>
    std('bottle' + (i % 4), { color: ['#6a3a0a', '#1f4a2a', '#7a5a12', '#5a1a1a'][i % 4]!, emissive: ['#4a2406', '#0e2a14', '#5a3a06', '#4a0a0a'][i % 4]!, emissiveIntensity: 0.8, roughness: 0.1, transparent: true, opacity: 0.9 }),
};

/** 地下 2 階の床の素材（高級カジノは白い大理石、VIP は黒い大理石） */
export function grandFloorMat(area: UgArea): THREE.Material | null {
  if (area === 'grand') return G.marble();
  if (area === 'vip') return G.marbleBlack();
  return null;
}

/** 地下 2 階の壁の素材（高級カジノは深い赤の布張り、VIP は紺の布張り。エレベーターホールは大理石） */
export function grandWallMat(area: UgArea, hall: boolean): THREE.Material | null {
  if (area === 'grand') return hall ? G.marbleWall() : G.damask();
  if (area === 'vip') return G.velvet();
  return null;
}

export interface GrandParts {
  /** 動く物（扉）。地下 2 階のグループに入れる */
  group: THREE.Group;
  /** VIP の扉（外の 2 枚は高級カジノの側、中の 2 枚は VIP の側）。開く角度は scene.ts の update で動かす（sign は開く向き） */
  vipOuter: { g: THREE.Group; sign: number }[];
  vipInner: { g: THREE.Group; sign: number }[];
}

const rectC = (r: UgRect) => ({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, w: r.x1 - r.x0, d: r.z1 - r.z0 });

/** シャンデリア（金の輪 2 段・水晶の粒・まん中の光る玉・天井からの鎖） */
function chandelier(b: GeoBuilder, x: number, z: number, ceil: number, r: number): void {
  const y = ceil - 1.4;
  b.cyl(G.gold(), 0.015, 0.015, 1.1, 6, { x, y: ceil - 1.1, z });
  b.add(G.gold(), new THREE.TorusGeometry(r, 0.035, 8, 40), { x, y, z, rx: Math.PI / 2 });
  b.add(G.gold(), new THREE.TorusGeometry(r * 0.62, 0.03, 8, 32), { x, y: y - 0.28, z, rx: Math.PI / 2 });
  b.add(G.crystal(), new THREE.SphereGeometry(0.16, 16, 12), { x, y: y - 0.2, z });
  const drop = new THREE.OctahedronGeometry(0.055);
  const n = Math.round(r * 26);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    b.add(G.crystal(), drop, { x: x + Math.cos(a) * r, y: y - 0.12 - (i % 2) * 0.08, z: z + Math.sin(a) * r, sy: 1.8 });
  }
  const m = Math.round(r * 16);
  for (let i = 0; i < m; i++) {
    const a = (i / m) * Math.PI * 2 + 0.2;
    b.add(G.crystal(), drop, { x: x + Math.cos(a) * r * 0.62, y: y - 0.4 - (i % 2) * 0.06, z: z + Math.sin(a) * r * 0.62, sy: 1.6 });
  }
  // 腕（輪と中心をつなぐ金の棒）
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.box(G.gold(), r, 0.025, 0.025, { x: x + (Math.cos(a) * r) / 2, y, z: z + (Math.sin(a) * r) / 2, ry: -a });
  }
}

/** 大理石の柱（金の台座と柱頭・金の壁付け灯） */
function pillar(b: GeoBuilder, x: number, z: number, h: number): void {
  // GeoBuilder.cyl の y は円柱の下の端
  b.cyl(G.marbleWall(), 0.4, 0.4, h, 24, { x, y: 0, z, uv: 1.2 });
  b.cyl(G.gold(), 0.48, 0.5, 0.28, 24, { x, y: 0, z });
  b.cyl(G.gold(), 0.5, 0.44, 0.3, 24, { x, y: h - 0.3, z });
  b.cyl(G.gold(), 0.43, 0.43, 0.06, 24, { x, y: 2.37, z });
  for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const sx = Math.sin(a);
    const sz = Math.cos(a);
    b.box(G.gold(), 0.12, 0.34, 0.12, { x: x + sx * 0.46, y: 3.1, z: z + sz * 0.46 });
    b.box(G.goldGlow(), 0.08, 0.26, 0.08, { x: x + sx * 0.52, y: 3.1, z: z + sz * 0.52 });
  }
}

/** 金の縁取りの敷物（床の上に薄く） */
function rug(b: GeoBuilder, mat: THREE.Material, r: UgRect, edge = 0.08): void {
  const c = rectC(r);
  b.box(G.gold(), c.w, 0.008, c.d, { x: c.x, y: 0.004, z: c.z });
  b.box(mat, c.w - edge * 2, 0.012, c.d - edge * 2, { x: c.x, y: 0.006, z: c.z, uv: 2 });
}

/** VIP の扉（2 枚の開き戸。蝶番は外側。sign は開く向き） */
function vipLeaf(group: THREE.Group, hingeX: number, z: number, w: number, h: number, sign: number, facing: number): { g: THREE.Group; sign: number } {
  const g = new THREE.Group();
  const lb = new GeoBuilder();
  const dir = hingeX < 0 ? 1 : -1;
  lb.box(G.doorWood(), w, h, 0.06, { x: (dir * w) / 2, y: h / 2 });
  // 金の飾り（枠と取っ手）
  for (const [yy, hh] of [
    [h * 0.72, h * 0.36],
    [h * 0.28, h * 0.4],
  ] as const) {
    lb.box(G.gold(), w * 0.7, 0.025, 0.07, { x: (dir * w) / 2, y: yy + hh / 2 - 0.02 });
    lb.box(G.gold(), w * 0.7, 0.025, 0.07, { x: (dir * w) / 2, y: yy - hh / 2 + 0.02 });
    lb.box(G.gold(), 0.025, hh, 0.07, { x: (dir * w) / 2 - w * 0.35, y: yy });
    lb.box(G.gold(), 0.025, hh, 0.07, { x: (dir * w) / 2 + w * 0.35, y: yy });
  }
  lb.box(G.gold(), 0.04, 0.4, 0.1, { x: dir * (w - 0.1), y: 1.05, z: facing * 0.05 });
  g.add(meshesFromMerged(lb.merged()));
  g.position.set(hingeX, 0, z);
  group.add(g);
  return { g, sign };
}

/** 地下 2 階の飾りを作る（動かない物は b に、扉は group に） */
export function buildGrand(b: GeoBuilder): GrandParts {
  const group = new THREE.Group();
  const grandFloor = UG_MAP.floors.find((f) => f.id === 'grand')!;
  const hallFloor = UG_MAP.floors.find((f) => f.id === 'b2Hall')!;
  const vipFloor = UG_MAP.floors.find((f) => f.id === 'vip')!;
  const H = grandFloor.h;

  // ── 高級カジノ ──
  // 格天井（金の梁）
  for (let x = grandFloor.x0 + 5; x < grandFloor.x1 - 0.1; x += 5) b.box(G.goldDark(), 0.14, 0.18, grandFloor.z1 - grandFloor.z0, { x, y: H - 0.09, z: (grandFloor.z0 + grandFloor.z1) / 2 });
  for (let z = grandFloor.z0 + 5.5; z < grandFloor.z1 - 0.1; z += 5.5) b.box(G.goldDark(), grandFloor.x1 - grandFloor.x0, 0.18, 0.14, { x: 0, y: H - 0.09, z });
  // 天井の縁の金の帯（間接照明）
  for (const [x, z, w, d] of [
    [0, grandFloor.z0 + 0.3, 29.4, 0.06],
    [0, grandFloor.z1 - 0.3, 29.4, 0.06],
    [grandFloor.x0 + 0.3, (grandFloor.z0 + grandFloor.z1) / 2, 0.06, 21.4],
    [grandFloor.x1 - 0.3, (grandFloor.z0 + grandFloor.z1) / 2, 0.06, 21.4],
  ] as const)
    b.box(G.goldGlow(), w, 0.03, d, { x, y: H - 0.5, z });
  for (const c of UG_MAP.grand.chandeliers) chandelier(b, c.x, c.z, H, 1.25);
  for (const p of UG_MAP.grand.pillars) pillar(b, p.x, p.z, H);
  // 中央の赤いじゅうたん（エレベーターから VIP の扉まで）
  rug(b, G.runner(), { x0: -1.5, z0: hallFloor.z0 + 0.6, x1: 1.5, z1: grandFloor.z1 - 0.05 });
  // これから台を置く所の敷物（G4 以降。今は敷物だけ）
  for (const r of [
    { x0: -13.6, z0: B2 + 7.5, x1: -9.4, z1: B2 + 15.5 },
    { x0: -13.6, z0: B2 + 17.5, x1: -9.4, z1: B2 + 25.5 },
    { x0: 9.4, z0: B2 + 7.5, x1: 13.6, z1: B2 + 15.5 },
    { x0: 9.4, z0: B2 + 17.2, x1: 13.6, z1: B2 + 23.4 },
    { x0: -5.6, z0: B2 + 9, x1: -2.4, z1: B2 + 24 },
    { x0: 2.4, z0: B2 + 9, x1: 5.6, z1: B2 + 24 },
  ])
    rug(b, G.feltIsland(), r, 0.06);
  // バー（北東の角）: カウンター・奥の酒棚と鏡・スツール
  const bar = rectC(UG_MAP.grand.bar);
  b.box(G.darkWood(), bar.w, 1.02, bar.d, { x: bar.x, y: 0.51, z: bar.z });
  b.box(G.marbleBlack(), bar.w + 0.14, 0.06, bar.d + 0.14, { x: bar.x, y: 1.05, z: bar.z, uv: 1.5 });
  b.box(G.gold(), bar.w + 0.16, 0.03, 0.04, { x: bar.x, y: 0.2, z: bar.z - bar.d / 2 - 0.12 });
  b.box(G.goldGlow(), bar.w - 0.1, 0.02, 0.02, { x: bar.x, y: 0.95, z: bar.z - bar.d / 2 - 0.01 });
  // 奥の酒棚: 下は戸棚、上は鏡の壁に金の棚板を 3 段、瓶を並べる
  const wallZ = grandFloor.z1;
  b.box(G.darkWood(), bar.w + 0.4, 1.1, 0.45, { x: bar.x, y: 0.55, z: wallZ - 0.225 });
  b.box(G.marbleBlack(), bar.w + 0.44, 0.04, 0.49, { x: bar.x, y: 1.12, z: wallZ - 0.245 });
  b.box(G.mirror(), bar.w, 1.85, 0.02, { x: bar.x, y: 1.14 + 1.85 / 2, z: wallZ - 0.01 });
  b.box(G.gold(), bar.w + 0.12, 0.06, 0.05, { x: bar.x, y: 3.02, z: wallZ - 0.025 });
  for (const sx of [-1, 1]) b.box(G.gold(), 0.06, 1.9, 0.05, { x: bar.x + sx * (bar.w / 2 + 0.03), y: 1.14 + 0.95, z: wallZ - 0.025 });
  for (let k = 0; k < 3; k++) {
    const y = 1.55 + k * 0.5;
    b.box(G.gold(), bar.w, 0.025, 0.26, { x: bar.x, y, z: wallZ - 0.15 });
    for (let i = 0; i < 16; i++) b.cyl(G.bottle(i + k), 0.035, 0.04, 0.3, 8, { x: bar.x - bar.w / 2 + 0.25 + (i * (bar.w - 0.5)) / 15, y: y + 0.0125, z: wallZ - 0.15 });
  }
  for (let i = 0; i < 6; i++) {
    const sx = bar.x - bar.w / 2 + 0.5 + i * ((bar.w - 1) / 5);
    const sz = bar.z - bar.d / 2 - 0.55;
    b.cyl(G.gold(), 0.03, 0.05, 0.72, 8, { x: sx, y: 0, z: sz });
    b.cyl(G.gold(), 0.16, 0.18, 0.03, 16, { x: sx, y: 0, z: sz });
    b.cyl(G.leatherRed(), 0.2, 0.2, 0.08, 16, { x: sx, y: 0.72, z: sz });
  }
  // 大型モニター（北の壁の西。大当たりの知らせを出す所。G3）
  const mon = UG_MAP.grand.monitor;
  b.box(G.black(), mon.w + 0.3, mon.h + 0.3, 0.12, { x: mon.x, y: mon.y, z: mon.z - 0.06 });
  b.box(G.gold(), mon.w + 0.36, 0.05, 0.14, { x: mon.x, y: mon.y + mon.h / 2 + 0.17, z: mon.z - 0.06 });
  b.box(G.gold(), mon.w + 0.36, 0.05, 0.14, { x: mon.x, y: mon.y - mon.h / 2 - 0.17, z: mon.z - 0.06 });
  b.box(
    signMat('monitor', [
      { text: 'JIRO GRAND CASINO', size: 96 },
      { text: 'WIN 1,000万 ・ BIG WIN 1億 ・ MEGA WIN 10億 ・ JACKPOT 100億', size: 34, color: '#e8dcc0' },
    ]),
    mon.w,
    mon.h,
    0.02,
    { x: mon.x, y: mon.y, z: mon.z - 0.13 },
  );
  // VIP の入口: 金のアーチの枠・看板・ベルベットのロープ
  const vd = rectC(UG_MAP.grand.vipDoor);
  const doorH = 2.6;
  const fz = grandFloor.z1 - 0.02;
  for (const sx of [-1, 1]) {
    b.box(G.gold(), 0.18, doorH + 0.2, 0.18, { x: sx * (vd.w / 2 + 0.09), y: (doorH + 0.2) / 2, z: fz - 0.06 });
    b.box(G.marbleBlack(), 0.7, doorH + 0.6, 0.1, { x: sx * (vd.w / 2 + 0.53), y: (doorH + 0.6) / 2, z: fz - 0.04 });
  }
  b.box(G.gold(), vd.w + 0.36, 0.22, 0.2, { x: 0, y: doorH + 0.11, z: fz - 0.06 });
  b.box(signMat('vip', [{ text: '♛ VIP HIGH ROLLER ♛', size: 110 }], 1024, 200), 3.6, 0.7, 0.04, { x: 0, y: doorH + 0.75, z: fz - 0.06 });
  for (const sx of [-1, 1]) {
    const px = sx * 1.8;
    const pz = B2 + 26.9;
    b.cyl(G.gold(), 0.05, 0.05, 0.95, 12, { x: px, y: 0, z: pz });
    b.cyl(G.gold(), 0.16, 0.18, 0.05, 16, { x: px, y: 0, z: pz });
    b.add(G.gold(), new THREE.SphereGeometry(0.07, 12, 8), { x: px, y: 0.98, z: pz });
    // ロープ（柱から扉の枠へ。たるみは 3 つに分けて表す）
    const ex = sx * (vd.w / 2 + 0.2);
    for (let k = 0; k < 3; k++) {
      const t0 = k / 3;
      const t1 = (k + 1) / 3;
      const sag = (t: number) => 0.88 - Math.sin(t * Math.PI) * 0.14;
      const x0 = px + (ex - px) * t0;
      const x1 = px + (ex - px) * t1;
      const z0 = pz + (fz - 0.1 - pz) * t0;
      const z1 = pz + (fz - 0.1 - pz) * t1;
      const len = Math.hypot(x1 - x0, z1 - z0, sag(t1) - sag(t0));
      b.box(G.leatherRed(), 0.05, 0.05, len, { x: (x0 + x1) / 2, y: (sag(t0) + sag(t1)) / 2, z: (z0 + z1) / 2, ry: Math.atan2(x1 - x0, z1 - z0) });
    }
  }
  // エレベーターホール: 高級カジノの入口の看板（ホールの北の口の上）
  b.box(G.marbleWall(), hallFloor.x1 - hallFloor.x0, grandFloor.h - hallFloor.h, 0.2, { x: 0, y: hallFloor.h + (grandFloor.h - hallFloor.h) / 2, z: grandFloor.z0 - 0.1 });
  b.box(signMat('entry', [{ text: 'JIRO GRAND CASINO', size: 104 }], 1024, 180), 4.8, 0.84, 0.04, { x: 0, y: hallFloor.h - 0.55, z: grandFloor.z0 + 0.12, ry: Math.PI });
  b.box(G.gold(), 5.0, 0.04, 0.06, { x: 0, y: hallFloor.h - 0.1, z: grandFloor.z0 + 0.12 });
  for (const sx of [-1, 1]) b.box(G.goldGlow(), 0.06, 2.4, 0.06, { x: sx * (hallFloor.x1 - 0.12), y: 1.6, z: hallFloor.z0 + 2.6 });

  // ── VIP HIGH ROLLER ──
  const vH = vipFloor.h;
  chandelier(b, 0, (vipFloor.z0 + vipFloor.z1) / 2, vH, 0.9);
  b.add(G.goldGlow(), new THREE.TorusGeometry(2.6, 0.03, 6, 48), { x: 0, y: vH - 0.08, z: (vipFloor.z0 + vipFloor.z1) / 2, rx: Math.PI / 2 });
  // 大きな敷物（VIP の台を置く所。G9）
  rug(b, G.runner(), { x0: -2.6, z0: vipFloor.z0 + 2, x1: 6.6, z1: vipFloor.z1 - 1.6 }, 0.1);
  // L 字のソファ（ボルドーの革・金の脚）と黒い大理石の低いテーブル
  for (const [i, r] of UG_MAP.vip.sofas.entries()) {
    const c = rectC(r);
    b.box(G.leatherRed(), c.w, 0.42, c.d, { x: c.x, y: 0.21, z: c.z });
    if (i === 0) b.box(G.leatherRed(), 0.22, 0.5, c.d, { x: r.x0 + 0.11, y: 0.67, z: c.z });
    else b.box(G.leatherRed(), c.w, 0.5, 0.22, { x: c.x, y: 0.67, z: r.z1 - 0.11 });
    b.box(G.gold(), c.w + 0.02, 0.04, c.d + 0.02, { x: c.x, y: 0.02, z: c.z });
  }
  const tb = rectC(UG_MAP.vip.table);
  b.box(G.marbleBlack(), tb.w, 0.05, tb.d, { x: tb.x, y: 0.42, z: tb.z, uv: 1.2 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl(G.gold(), 0.025, 0.025, 0.395, 8, { x: tb.x + sx * (tb.w / 2 - 0.1), y: 0, z: tb.z + sz * (tb.d / 2 - 0.1) });
  b.cyl(G.crystal(), 0.06, 0.08, 0.22, 10, { x: tb.x, y: 0.445, z: tb.z });
  // 東の壁の酒棚（金の棚板・光る瓶）
  const sh = rectC(UG_MAP.vip.shelf);
  b.box(G.darkWood(), sh.w, 2.8, sh.d, { x: sh.x, y: 1.4, z: sh.z });
  for (let k = 0; k < 4; k++) {
    b.box(G.gold(), 0.3, 0.03, sh.d, { x: sh.x - sh.w / 2 - 0.1, y: 0.7 + k * 0.55, z: sh.z });
    for (let i = 0; i < 12; i++) b.cyl(G.bottle(i * 3 + k), 0.035, 0.04, 0.3, 8, { x: sh.x - sh.w / 2 - 0.12, y: 0.715 + k * 0.55, z: sh.z - sh.d / 2 + 0.25 + (i * (sh.d - 0.5)) / 11 });
  }
  // 北の壁の紋章（金の王冠と看板）
  b.box(signMat('vipWall', [{ text: '♛', size: 120 }, { text: 'VIP HIGH ROLLER', size: 64 }], 512, 384, '#0d1226'), 2.4, 1.8, 0.04, { x: 0, y: 2.6, z: vipFloor.z1 - 0.04, ry: Math.PI });
  b.box(G.gold(), 2.6, 0.05, 0.06, { x: 0, y: 3.55, z: vipFloor.z1 - 0.05 });
  b.box(G.gold(), 2.6, 0.05, 0.06, { x: 0, y: 1.65, z: vipFloor.z1 - 0.05 });
  // VIP の中の扉の枠
  const vin = rectC(UG_MAP.grand.vipDoorIn);
  for (const sx of [-1, 1]) b.box(G.gold(), 0.16, doorH + 0.16, 0.16, { x: sx * (vin.w / 2 + 0.08), y: (doorH + 0.16) / 2, z: vipFloor.z0 + 0.06 });
  b.box(G.gold(), vin.w + 0.32, 0.16, 0.16, { x: 0, y: doorH + 0.08, z: vipFloor.z0 + 0.06 });

  // VIP の扉（外の 2 枚は北へ、中の 2 枚は南へ開く。通路の中で開くので、人には当たらない。外と中は同時には開けない）
  const vipOuter = [vipLeaf(group, -vd.w / 2, grandFloor.z1 + 0.04, vd.w / 2, doorH, -1, -1), vipLeaf(group, vd.w / 2, grandFloor.z1 + 0.04, vd.w / 2, doorH, 1, -1)];
  const vipInner = [vipLeaf(group, -vin.w / 2, vipFloor.z0 - 0.04, vin.w / 2, doorH, 1, 1), vipLeaf(group, vin.w / 2, vipFloor.z0 - 0.04, vin.w / 2, doorH, -1, 1)];
  return { group, vipOuter, vipInner };
}
