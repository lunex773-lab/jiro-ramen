// 地下 2 階の 3D（統合カジノの計画 docs/GRAND_CASINO_PLAN.md）: 高級カジノ「JIRO GRAND CASINO」と VIP HIGH ROLLER。
// 床・壁・天井の形は scene.ts の buildShell（core の UG_MAP から）。ここでは素材と、飾り（シャンデリア・柱・バー・大型モニター・
// VIP の扉と看板・ソファ）を作る。iPhone の重さを考え、光は光る素材で見せ、点光源は scene.ts の 6 個を使い回す。
// G4（2026-12-11）: 高額テーブル（BJ 2 台・ポーカー 1 卓。羅紗に金の印刷・金の縁・革の椅子・真ちゅうの吊り灯と看板・卓上の札）、
// 台の下の敷物、壁の絵と壁付け灯、鉢植え。スロットの台は slot-scene.ts

import * as THREE from 'three';
import { rlColor, UG_B2_Z, UG_BC_BOARD, UG_MAP, UG_RL_WHEEL_A, ugLevelOf, type UgArea, type UgRect, type UgTableDef, type Vec2 } from '@jiro/core';
import { cached, GeoBuilder, meshesFromMerged } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { RLW } from './roulette-wheel';
import { BC_BOARD_SCREEN } from './baccarat-corner';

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
  lampGlow: () => std('lampGlow', { color: '#fff1d0', emissive: '#ffe2a8', emissiveIntensity: 1.7, roughness: 0.5 }),
  lacquer: () => std('lacquer', { color: '#0b0908', roughness: 0.18, metalness: 0.25 }),
  leatherBrown: () => std('leatherBrown', { color: '#2a160c', roughness: 0.45 }),
  leaf: () => std('leaf', { color: '#1f4a22', roughness: 0.7 }),
  leafLight: () => std('leafLight', { color: '#2f6a2a', roughness: 0.7 }),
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

// ───────────────────────── 高額テーブル（G4） ─────────────────────────

/** 羅紗の色（台ごと。¥100,000 は深い緑、¥1,000,000 はボルドー、ポーカーは濃紺） */
const FELT: Record<string, string> = { gbj1: '#0d4a33', gbj2: '#5a0f1e', gpk1: '#102a4c', gbc1: '#0b4f47' };
const PRINT = '#d8b45a';

/** 円弧に沿って文字を置く（a0 → a1 の向きに、上が円の中心を向く） */
function arcText(c: CanvasRenderingContext2D, text: string, cx: number, cy: number, r: number, mid: number, font: string, spacing = 1): void {
  c.font = font;
  const widths = [...text].map((ch) => c.measureText(ch).width * spacing);
  const total = widths.reduce((a, w) => a + w, 0);
  // 下側の弧（mid = π/2）は左から右へ読む: 角度は大きい方から小さい方へ
  let a = mid + total / r / 2;
  for (const [i, ch] of [...text].entries()) {
    const w = widths[i]!;
    const at = a - w / r / 2;
    c.save();
    c.translate(cx + Math.cos(at) * r, cy + Math.sin(at) * r);
    c.rotate(at - Math.PI / 2);
    c.fillText(ch, 0, 0);
    c.restore();
    a -= w / r;
  }
}

/**
 * ブラックジャックの羅紗（半円の天板の上面に貼る）。CylinderGeometry の天板の UV では、半円は絵の上半分・丸い縁が上になる。
 * プレイヤーは丸い縁の側から読むので、下半分に普通に描いてから 180° 回す
 */
function bjFeltMat(id: string, minBet: number): THREE.MeshStandardMaterial {
  return cached('uggfelt:' + id, () => {
    const tex = canvasTexture(
      512,
      512,
      (c, S) => {
        c.fillStyle = FELT[id] ?? '#0d4a33';
        c.fillRect(0, 0, S, S);
        // 布目
        for (let i = 0; i < 1400; i++) {
          c.fillStyle = `rgba(0,0,0,${0.03 + ((i * 7) % 5) * 0.01})`;
          c.fillRect((i * 53) % S, (i * 97) % S, 2, 2);
        }
        c.translate(S, S);
        c.rotate(Math.PI);
        const cx = S / 2;
        const cy = S / 2;
        const R = S / 2;
        c.strokeStyle = PRINT;
        c.fillStyle = PRINT;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        // 縁の金の線（2 本）
        c.lineWidth = 3;
        c.beginPath();
        c.arc(cx, cy, R * 0.95, 0, Math.PI);
        c.stroke();
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(cx, cy, R * 0.92, 0, Math.PI);
        c.stroke();
        // 賭ける所（4 つの金の輪。席の前）
        for (const da of [-0.98, -0.34, 0.34, 0.98]) {
          const a = Math.PI / 2 + da;
          const x = cx + Math.cos(a) * R * 0.79;
          const y = cy + Math.sin(a) * R * 0.79;
          c.lineWidth = 3;
          c.beginPath();
          c.arc(x, y, R * 0.085, 0, Math.PI * 2);
          c.stroke();
          c.lineWidth = 1;
          c.beginPath();
          c.arc(x, y, R * 0.065, 0, Math.PI * 2);
          c.stroke();
        }
        // 保険の帯
        c.lineWidth = 1.5;
        for (const rr of [0.56, 0.66]) {
          c.beginPath();
          c.arc(cx, cy, R * rr, Math.PI * 0.18, Math.PI * 0.82);
          c.stroke();
        }
        arcText(c, 'INSURANCE PAYS 2 TO 1', cx, cy, R * 0.61, Math.PI / 2, "700 17px Georgia, 'Times New Roman', serif", 1.05);
        arcText(c, 'BLACKJACK PAYS 3 TO 2', cx, cy, R * 0.46, Math.PI / 2, "700 26px Georgia, 'Times New Roman', serif", 1.04);
        arcText(c, 'DEALER MUST STAND ON ALL 17s', cx, cy, R * 0.34, Math.PI / 2, "600 14px Georgia, 'Times New Roman', serif", 1.05);
        // ディーラーの側: 紋章と最低賭け金
        c.font = "700 20px Georgia, 'Times New Roman', serif";
        c.fillText('♛  JIRO GRAND CASINO  ♛', cx, cy + R * 0.12);
        c.font = "600 15px Georgia, 'Times New Roman', serif";
        c.fillText(`MINIMUM ¥${minBet.toLocaleString('en-US')}`, cx, cy + R * 0.21);
      },
      { mipmaps: true },
    );
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
  });
}

/**
 * ポーカーの羅紗（楕円の天板。円の絵を楕円に伸ばして貼る）。長い軸は絵の縦。プレイヤーは南（絵の左）から読むので、
 * 文字は 90° 回し、伸びる分だけ横を縮める
 */
function pokerFeltMat(id: string): THREE.MeshStandardMaterial {
  return cached('uggfelt:' + id, () => {
    const tex = canvasTexture(
      512,
      512,
      (c, S) => {
        c.fillStyle = FELT[id] ?? '#102a4c';
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 1400; i++) {
          c.fillStyle = `rgba(0,0,0,${0.03 + ((i * 7) % 5) * 0.01})`;
          c.fillRect((i * 53) % S, (i * 97) % S, 2, 2);
        }
        const cx = S / 2;
        const cy = S / 2;
        c.strokeStyle = PRINT;
        c.lineWidth = 3;
        c.beginPath();
        c.arc(cx, cy, S * 0.44, 0, Math.PI * 2);
        c.stroke();
        c.lineWidth = 1.2;
        c.beginPath();
        c.arc(cx, cy, S * 0.41, 0, Math.PI * 2);
        c.stroke();
        c.save();
        c.translate(cx, cy);
        c.rotate(Math.PI / 2);
        c.scale(0.5, 1);
        c.fillStyle = PRINT;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = "700 64px Georgia, 'Times New Roman', serif";
        c.fillText('JIRO GRAND CASINO', 0, -6);
        c.font = "600 30px Georgia, 'Times New Roman', serif";
        c.fillText('♠  ♥  POT LIMIT HOLD’EM  ♦  ♣', 0, 44);
        c.restore();
      },
      { mipmaps: true },
    );
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
  });
}

/** ルーレットの羅紗の範囲（台の向きでの a: 左右・b: 手前 − / 奥 +）。ホイールの側（a の小さい方）が 0 */
export const RL_FELT = { a0: -0.64, a1: 1.72, b0: -0.39, b1: 0.58 } as const;

/**
 * ルーレットの羅紗（賭けの盤を印刷）。手前（プレイヤーの側）から普通に読める向きで描く。
 * 盤の並びは台の画面（roulette-ui.ts）と同じ: 0 が左（ホイールの側）、上の段が 3・6・9…、下に 1st 12 と赤黒など
 */
function rouletteFeltMat(id: string, minBet: number): THREE.MeshStandardMaterial {
  return cached('uggfelt:' + id, () => {
    // 羅紗の縦横の比（2.36 m × 0.97 m）に合わせた絵
    const tex = canvasTexture(
      1024,
      420,
      (c, W, H) => {
        c.fillStyle = FELT[id] ?? '#0d4a33';
        c.fillRect(0, 0, W, H);
        for (let i = 0; i < 2600; i++) {
          c.fillStyle = `rgba(0,0,0,${0.03 + ((i * 7) % 5) * 0.01})`;
          c.fillRect((i * 53) % W, (i * 97) % H, 2, 2);
        }
        const u = (W - 40) / 14;
        const ox = 20;
        const oy = H - 22 - u * 4.5;
        const X = (x: number) => ox + x * u;
        const Y = (y: number) => oy + y * u;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        // 数字のマス（赤・黒の色の札）
        for (let n = 1; n <= 36; n++) {
          const col = Math.floor((n - 1) / 3);
          const row = 2 - ((n - 1) % 3);
          c.fillStyle = rlColor(n) === 'red' ? '#a3191a' : '#141210';
          c.fillRect(X(1 + col) + 4, Y(row) + 4, u - 8, u - 8);
          c.fillStyle = '#f4ead2';
          c.font = `700 ${Math.round(u * 0.42)}px Georgia, 'Times New Roman', serif`;
          c.fillText(String(n), X(1.5 + col), Y(row + 0.52));
        }
        // 0（緑）
        c.fillStyle = '#167a3c';
        c.beginPath();
        c.moveTo(X(1) - 4, Y(0) + 4);
        c.lineTo(X(0.35), Y(0) + 4);
        c.lineTo(X(0) + 6, Y(1.5));
        c.lineTo(X(0.35), Y(3) - 4);
        c.lineTo(X(1) - 4, Y(3) - 4);
        c.closePath();
        c.fill();
        c.fillStyle = '#f4ead2';
        c.font = `700 ${Math.round(u * 0.5)}px Georgia, 'Times New Roman', serif`;
        c.fillText('0', X(0.55), Y(1.5));
        // 金の線（マスの枠・外側の枠）
        c.strokeStyle = PRINT;
        c.lineWidth = 2;
        for (let x = 1; x <= 13; x++) {
          c.beginPath();
          c.moveTo(X(x), Y(0));
          c.lineTo(X(x), Y(x === 1 || x === 13 ? 4.5 : 3));
          c.stroke();
        }
        for (const y of [0, 1, 2, 3]) {
          c.beginPath();
          c.moveTo(X(1), Y(y));
          c.lineTo(X(14), Y(y));
          c.stroke();
        }
        c.strokeRect(X(13), Y(0), u, u * 3);
        c.beginPath();
        c.moveTo(X(1), Y(3.75));
        c.lineTo(X(13), Y(3.75));
        c.moveTo(X(1), Y(4.5));
        c.lineTo(X(13), Y(4.5));
        for (const x of [5, 9]) {
          c.moveTo(X(x), Y(3));
          c.lineTo(X(x), Y(3.75));
        }
        for (const x of [3, 5, 7, 9, 11]) {
          c.moveTo(X(x), Y(3.75));
          c.lineTo(X(x), Y(4.5));
        }
        c.stroke();
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(X(1), Y(0));
        c.lineTo(X(0.35), Y(0));
        c.lineTo(X(0), Y(1.5));
        c.lineTo(X(0.35), Y(3));
        c.lineTo(X(1), Y(3));
        c.stroke();
        // 外側の字
        c.fillStyle = PRINT;
        c.font = `700 ${Math.round(u * 0.3)}px Georgia, 'Times New Roman', serif`;
        for (let r = 0; r < 3; r++) c.fillText('2 to 1', X(13.5), Y(r + 0.5));
        c.font = `700 ${Math.round(u * 0.36)}px Georgia, 'Times New Roman', serif`;
        ['1st 12', '2nd 12', '3rd 12'].forEach((t, i) => c.fillText(t, X(3 + i * 4), Y(3.38)));
        c.font = `700 ${Math.round(u * 0.32)}px Georgia, 'Times New Roman', serif`;
        ['1 - 18', 'EVEN', '', '', 'ODD', '19 - 36'].forEach((t, i) => t && c.fillText(t, X(2 + i * 2), Y(4.13)));
        // 赤と黒のひし形
        for (const [i, col] of [[2, '#a3191a'], [3, '#141210']] as const) {
          const cx = X(2 + i * 2);
          const cy = Y(4.13);
          c.fillStyle = col;
          c.beginPath();
          c.moveTo(cx - u * 0.42, cy);
          c.lineTo(cx, cy - u * 0.24);
          c.lineTo(cx + u * 0.42, cy);
          c.lineTo(cx, cy + u * 0.24);
          c.closePath();
          c.fill();
          c.strokeStyle = PRINT;
          c.lineWidth = 1.5;
          c.stroke();
        }
        // 奥（ディーラーの側）: 紋章と最低額
        c.fillStyle = PRINT;
        c.font = "700 28px Georgia, 'Times New Roman', serif";
        c.fillText('♛  JIRO GRAND CASINO  ♛', W * 0.62, oy * 0.36);
        c.font = "600 18px Georgia, 'Times New Roman', serif";
        c.fillText(`EUROPEAN ROULETTE  ·  MINIMUM ¥${minBet.toLocaleString('en-US')}`, W * 0.62, oy * 0.36 + 28);
      },
      { mipmaps: true },
    );
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
  });
}

/** ルーレットの台（長い台。席から見て左の端にホイールの台座。ホイールそのものは動くので roulette-corner.ts） */
function rouletteTableGeo(b: GeoBuilder, t: UgTableDef, ceil: number): void {
  const fx = Math.sin(t.yaw);
  const fz = Math.cos(t.yaw);
  const at = (a: number, bb: number) => ({ x: t.pos.x + fx * bb - fz * a, z: t.pos.z + fz * bb + fx * a });
  // 台の向きの箱（a の長さ w・b の長さ d）。ry = yaw + π で、箱の x が a の向き（(-fz, fx)）・z が b の向きになる（羅紗と同じ）
  const ry = t.yaw + Math.PI;
  const box = (m: THREE.Material, a: number, bb: number, la: number, ld: number, y: number, hgt: number) => {
    const p = at(a, bb);
    b.box(m, la, hgt, ld, { x: p.x, y, z: p.z, ry });
  };
  // 黒い漆の土台と金の帯（y は箱のまん中）
  box(G.lacquer(), 0, 0, t.w - 0.3, t.d - 0.32, 0.38, 0.72);
  box(G.gold(), 0, 0, t.w - 0.27, t.d - 0.29, 0.6, 0.04);
  // 天板: 手前の茶の革の縁と、奥の木（羅紗の下）。ホイールの所は丸く抜く（ホイールを沈めるため）
  const WA = UG_RL_WHEEL_A;
  const cut = WA + 0.6;
  const half = t.w / 2;
  const b0 = -0.39;
  const b1 = b0 + (t.d - 0.26);
  box(G.leatherBrown(), 0, -0.52, t.w, 0.26, 0.775, 0.1);
  box(G.darkWood(), (cut + half) / 2, (b0 + b1) / 2, half - cut, b1 - b0, 0.77, 0.1);
  {
    // 形の (x, y) が台の (a, b)（ホイールのまん中から）。押し出して上へ 0.1
    const s = new THREE.Shape();
    s.moveTo(-half - WA, b0);
    s.lineTo(cut - WA, b0);
    s.lineTo(cut - WA, b1);
    s.lineTo(-half - WA, b1);
    s.closePath();
    const hole = new THREE.Path();
    hole.absarc(0, 0, RLW.rim + 0.002, 0, Math.PI * 2, true);
    s.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false, curveSegments: 40 });
    // 寝かせると形の y は -z になり、ry（yaw + π）で回すと -z が b の向きになる
    g.rotateX(-Math.PI / 2);
    const p = at(WA, 0);
    b.add(G.darkWood(), g, { x: p.x, y: 0.72, z: p.z, ry });
  }
  box(G.gold(), (cut + half - 0.01) / 2, -0.392, half - 0.01 - cut, 0.012, 0.826, 0.006);
  // 羅紗（盤の印刷）
  const fa = (RL_FELT.a0 + RL_FELT.a1) / 2;
  const fb = (RL_FELT.b0 + RL_FELT.b1) / 2;
  const fp = at(fa, fb);
  const felt = new THREE.PlaneGeometry(RL_FELT.a1 - RL_FELT.a0, RL_FELT.b1 - RL_FELT.b0);
  felt.rotateX(-Math.PI / 2);
  b.add(rouletteFeltMat(t.id, t.minBet ?? 0), felt, { x: fp.x, y: 0.822, z: fp.z, ry: t.yaw + Math.PI });
  // ホイールの台座（木の輪と金の縁。まん中は空けてホイールを沈める。ホイールは roulette-corner.ts）
  const wp = at(UG_RL_WHEEL_A, 0);
  b.cyl(G.darkWood(), 0.58, 0.6, 0.12, 40, { x: wp.x, y: 0.71, z: wp.z, open: true });
  b.add(G.darkWood(), new THREE.RingGeometry(0.445, 0.58, 40).rotateX(-Math.PI / 2), { x: wp.x, y: 0.83, z: wp.z });
  b.add(G.gold(), new THREE.TorusGeometry(0.585, 0.012, 6, 48).rotateX(Math.PI / 2), { x: wp.x, y: 0.83, z: wp.z });
  // 奥のチップの台（色ごとの山。ディーラーの前）
  const colors = ['#b8262a', '#1f4fd0', '#1d7a3c', '#6a2aa8', '#e8e2d4', '#c9a24a'];
  colors.forEach((col, i) => {
    const p = at(-0.42 + i * 0.12, 0.47);
    const m = std('rlchip:' + col, { color: col, roughness: 0.45 });
    b.cyl(m, 0.038, 0.038, 0.05 + (i % 3) * 0.02, 14, { x: p.x, y: 0.822, z: p.z });
  });
  box(G.gold(), -0.12, 0.47, 0.8, 0.11, 0.824, 0.006);
  limitSign(b, t, [{ text: 'ROULETTE', size: 74 }, { text: `MIN ¥${(t.minBet ?? 0).toLocaleString('en-US')}`, size: 60, color: '#fff0c8' }, { text: '上限なし', size: 46 }], 1.58, 0.45, 0.822);
  tableLamp(b, t, ceil, 'ROULETTE', `¥${(t.minBet ?? 0).toLocaleString('ja-JP')}〜`);
}

/**
 * バカラの羅紗（統合カジノ G6。半円の天板の上面。BJ と同じく下半分に普通に描いてから 180° 回す）。
 * 席の側から: いちばん外の帯に PLAYER、その内に BANKER、その内に TIE（席ごとの区切り）。ディーラーの前にカードを置く 2 つの枠
 * （席から見て左がプレイヤー・右がバンカー。baccarat-corner.ts の BC_CARD_SPOT と同じ位置）と紋章・最低額
 */
function baccaratFeltMat(id: string, minBet: number, radius: number): THREE.MeshStandardMaterial {
  return cached('uggfelt:' + id, () => {
    const tex = canvasTexture(
      1024,
      1024,
      (c, S) => {
        c.fillStyle = FELT[id] ?? '#0b4f47';
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 3200; i++) {
          c.fillStyle = `rgba(0,0,0,${0.03 + ((i * 7) % 5) * 0.01})`;
          c.fillRect((i * 53) % S, (i * 97) % S, 2, 2);
        }
        c.translate(S, S);
        c.rotate(Math.PI);
        const cx = S / 2;
        const cy = S / 2;
        const R = S / 2;
        /** 台の a・b（m）を絵の座標に（b は半円の中心から） */
        const X = (a: number) => cx + (a / radius) * R;
        const Y = (b: number) => cy + (b / radius) * R;
        c.strokeStyle = PRINT;
        c.fillStyle = PRINT;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 5;
        c.beginPath();
        c.arc(cx, cy, R * 0.95, 0, Math.PI);
        c.stroke();
        c.lineWidth = 2.5;
        c.beginPath();
        c.arc(cx, cy, R * 0.925, 0, Math.PI);
        c.stroke();
        // 帯（外から PLAYER・BANKER・TIE）と席の区切り
        const span = 0.98;
        const bands: [number, number, string, string][] = [
          [0.66, 0.86, 'PLAYER', '#9fbcff'],
          [0.5, 0.66, 'BANKER', '#ffaaa2'],
          [0.4, 0.5, 'TIE', '#98f2bb'],
        ];
        c.lineWidth = 3;
        for (const [r0, r1] of bands) {
          c.beginPath();
          c.arc(cx, cy, R * r1, Math.PI / 2 - span, Math.PI / 2 + span);
          c.stroke();
          c.beginPath();
          c.arc(cx, cy, R * r0, Math.PI / 2 - span, Math.PI / 2 + span);
          c.stroke();
        }
        const seatsAt = [-0.73, -0.27, 0.27, 0.73];
        for (const d of [-span, -0.5, 0, 0.5, span]) {
          const a = Math.PI / 2 + d;
          c.beginPath();
          c.moveTo(cx + Math.cos(a) * R * 0.4, cy + Math.sin(a) * R * 0.4);
          c.lineTo(cx + Math.cos(a) * R * 0.86, cy + Math.sin(a) * R * 0.86);
          c.stroke();
        }
        for (const [r0, r1, label, col] of bands) {
          // 字の大きさ: 内側の帯ほど弧が短いので、席の区切り（0.5 rad）の 8 割に収まるまで小さくする
          const r = R * ((r0 + r1) / 2 + (label === 'TIE' ? 0.012 : 0.02));
          let size = label === 'TIE' ? 24 : 30;
          c.font = `800 ${size}px Georgia, 'Times New Roman', serif`;
          const tw = [...label].reduce((a, ch) => a + c.measureText(ch).width * 1.12, 0);
          if (tw > r * 0.4) size = Math.floor((size * r * 0.4) / tw);
          for (const [i, d] of seatsAt.entries()) {
            c.fillStyle = col;
            arcText(c, label, cx, cy, r, Math.PI / 2 - d, `800 ${size}px Georgia, 'Times New Roman', serif`, 1.12);
            if (label === 'PLAYER') {
              c.fillStyle = PRINT;
              const a = Math.PI / 2 - d;
              c.font = "700 22px Georgia, 'Times New Roman', serif";
              c.fillText(String(i + 1), cx + Math.cos(a) * R * 0.9, cy + Math.sin(a) * R * 0.9);
            }
          }
        }
        // ディーラーの前: カードの枠（プレイヤー・バンカー）
        const cw = 0.075;
        const ch = 0.105;
        for (const [base, side, label, col] of [
          [-0.34, -1, 'PLAYER', '#9fbcff'],
          [0.34, 1, 'BANKER', '#ffaaa2'],
        ] as const) {
          const outer = base + side * (cw + 0.018 + ch);
          const inner = base - side * (cw + 0.012);
          const a0 = Math.min(outer, inner) - 0.015;
          const a1 = Math.max(outer, inner) + 0.015;
          const b0 = 0.38 - ch / 2 - 0.02 - 0.65;
          const b1 = 0.38 + ch / 2 + 0.02 - 0.65;
          c.strokeStyle = col;
          c.lineWidth = 3;
          c.strokeRect(X(a0), Y(-b1), X(a1) - X(a0), Y(-b0) - Y(-b1));
          c.fillStyle = col;
          c.font = "800 24px Georgia, 'Times New Roman', serif";
          c.fillText(label, X((a0 + a1) / 2), Y(-b1) - 18);
        }
        c.strokeStyle = PRINT;
        c.fillStyle = PRINT;
        c.font = "700 19px Georgia, 'Times New Roman', serif";
        c.fillText('TIE PAYS 8 TO 1', cx, Y(0.27) + 6);
        c.font = "600 15px Georgia, 'Times New Roman', serif";
        c.fillText('BANKER PAYS 0.95 TO 1', cx, Y(0.27) + 30);
        // 紋章と最低額（いちばんディーラーの側）
        c.font = "700 26px Georgia, 'Times New Roman', serif";
        c.fillText('♛  JIRO GRAND CASINO  ♛', cx, cy + R * 0.05);
        c.font = "600 17px Georgia, 'Times New Roman', serif";
        c.fillText(`BACCARAT  ·  MINIMUM ¥${minBet.toLocaleString('en-US')}`, cx, cy + R * 0.1);
      },
      { mipmaps: true },
    );
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
  });
}

/** バカラの台（半円。平らな側の真ん中にディーラー・シュー・チップの台、角に罫線の電光掲示板の枠と柱。画面そのものは baccarat-corner.ts） */
function baccaratTableGeo(b: GeoBuilder, t: UgTableDef, ceil: number): void {
  const side = Math.abs(Math.sin(t.yaw)) > 0.5;
  const fx = Math.sin(t.yaw);
  const fz = Math.cos(t.yaw);
  const at = (a: number, bb: number) => ({ x: t.pos.x + fx * bb - fz * a, z: t.pos.z + fz * bb + fx * a });
  const ry = t.yaw + Math.PI / 2;
  const R = t.w / 2;
  const off = t.d / 2 - 0.05;
  const c0 = at(0, off);
  b.add(G.leatherBrown(), new THREE.CylinderGeometry(R + 0.02, R + 0.02, 0.09, 40, 1, false, 0, Math.PI), { x: c0.x, y: 0.775, z: c0.z, ry });
  b.add(G.gold(), new THREE.CylinderGeometry(R - 0.06, R - 0.06, 0.012, 40, 1, true, 0, Math.PI), { x: c0.x, y: 0.82, z: c0.z, ry });
  b.add(baccaratFeltMat(t.id, t.minBet ?? 0, R - 0.07), new THREE.CylinderGeometry(R - 0.07, R - 0.07, 0.06, 40, 1, false, 0, Math.PI), { x: c0.x, y: 0.8, z: c0.z, ry });
  b.add(G.lacquer(), new THREE.CylinderGeometry(R - 0.12, R - 0.2, 0.7, 40, 1, false, 0, Math.PI), { x: c0.x, y: 0.38, z: c0.z, ry });
  b.add(G.gold(), new THREE.CylinderGeometry(R - 0.115, R - 0.115, 0.05, 40, 1, true, 0, Math.PI), { x: c0.x, y: 0.6, z: c0.z, ry });
  b.box(G.lacquer(), side ? 0.04 : t.w - 0.24, 0.7, side ? t.w - 0.24 : 0.04, { x: c0.x, y: 0.38, z: c0.z });
  // ディーラーの前: シュー（右）・捨て札の箱（左）・金のチップの台
  const boxAt = (m: THREE.Material, a: number, bb: number, la: number, lb: number, y: number, hgt: number) => {
    const p = at(a, bb);
    b.box(m, la, hgt, lb, { x: p.x, y, z: p.z, ry: t.yaw + Math.PI });
  };
  boxAt(G.black(), 0.66, 0.5, 0.15, 0.24, 0.88, 0.1);
  boxAt(G.gold(), 0.66, 0.5, 0.16, 0.25, 0.83, 0.012);
  boxAt(G.black(), -0.66, 0.5, 0.15, 0.2, 0.86, 0.06);
  boxAt(G.gold(), 0, 0.56, 0.62, 0.13, 0.855, 0.045);
  // 罫線の電光掲示板の枠と柱（画面は baccarat-corner.ts。席の側を向く）
  const scr = BC_BOARD_SCREEN;
  const bp = at(UG_BC_BOARD.a, UG_BC_BOARD.b);
  b.cyl(G.gold(), 0.016, 0.016, scr.y - scr.h / 2 - 0.83, 8, { x: bp.x, y: 0.83, z: bp.z });
  b.cyl(G.gold(), 0.06, 0.07, 0.02, 16, { x: bp.x, y: 0.83, z: bp.z });
  b.box(G.lacquer(), scr.w + 0.05, scr.h + 0.05, 0.03, { x: bp.x, y: scr.y, z: bp.z, ry: t.yaw + Math.PI });
  const fp = at(UG_BC_BOARD.a, UG_BC_BOARD.b - 0.017);
  b.box(G.gold(), scr.w + 0.07, 0.014, 0.012, { x: fp.x, y: scr.y + scr.h / 2 + 0.026, z: fp.z, ry: t.yaw + Math.PI });
  b.box(G.gold(), scr.w + 0.07, 0.014, 0.012, { x: fp.x, y: scr.y - scr.h / 2 - 0.026, z: fp.z, ry: t.yaw + Math.PI });
  limitSign(b, t, [{ text: 'BACCARAT', size: 74 }, { text: `MIN ¥${(t.minBet ?? 0).toLocaleString('en-US')}`, size: 60, color: '#fff0c8' }, { text: 'TIE ¥' + Math.ceil((t.minBet ?? 0) / 10).toLocaleString('en-US') + '〜', size: 42 }], -1.0, 0.42, 0.83);
  tableLamp(b, t, ceil, 'BACCARAT', `¥${(t.minBet ?? 0).toLocaleString('ja-JP')}〜`);
}

/**
 * シックボーの台（統合カジノ G7。長方形: 手前に茶の革の縁、天板は木、奥にディーラーのチップの台と札）。
 * 盤を印刷した羅紗（当たりの所が光る）と電動シェーカーは動くので sicbo-corner.ts
 */
function sicboTableGeo(b: GeoBuilder, t: UgTableDef, ceil: number): void {
  const fx = Math.sin(t.yaw);
  const fz = Math.cos(t.yaw);
  const at = (a: number, bb: number) => ({ x: t.pos.x + fx * bb - fz * a, z: t.pos.z + fz * bb + fx * a });
  const ry = t.yaw + Math.PI;
  const box = (m: THREE.Material, a: number, bb: number, la: number, ld: number, y: number, hgt: number) => {
    const p = at(a, bb);
    b.box(m, la, hgt, ld, { x: p.x, y, z: p.z, ry });
  };
  // 黒い漆の土台と金の帯
  box(G.lacquer(), 0, 0, t.w - 0.3, t.d - 0.32, 0.38, 0.72);
  box(G.gold(), 0, 0, t.w - 0.27, t.d - 0.29, 0.6, 0.04);
  // 手前の革の縁（肘を置く所）と、木の天板（羅紗の下）・境目の金の線
  box(G.leatherBrown(), 0, -0.6, t.w, 0.2, 0.775, 0.1);
  box(G.darkWood(), 0, 0.1, t.w, 1.2, 0.77, 0.1);
  box(G.gold(), 0, -0.502, t.w - 0.02, 0.012, 0.826, 0.006);
  // 奥の左: ディーラーのチップの台（色ごとの山）
  const colors = ['#b8262a', '#1f4fd0', '#1d7a3c', '#6a2aa8', '#e8e2d4', '#c9a24a'];
  colors.forEach((col, i) => {
    const p = at(-1.32 + (i % 3) * 0.1, 0.5 + Math.floor(i / 3) * 0.1);
    const m = std('rlchip:' + col, { color: col, roughness: 0.45 });
    b.cyl(m, 0.038, 0.038, 0.05 + (i % 3) * 0.02, 14, { x: p.x, y: 0.823, z: p.z });
  });
  box(G.gold(), -1.22, 0.55, 0.36, 0.24, 0.824, 0.005);
  limitSign(b, t, [{ text: 'SIC BO 骰寶', size: 70 }, { text: `MIN ¥${(t.minBet ?? 0).toLocaleString('en-US')}`, size: 60, color: '#fff0c8' }, { text: 'どの賭けも 1 か所から', size: 40 }], 1.25, 0.48, 0.823);
  tableLamp(b, t, ceil, 'SIC BO 骰寶', `¥${(t.minBet ?? 0).toLocaleString('ja-JP')}〜`);
}

/** 革張りの椅子（金の脚・ボルドーの座面と背もたれ・金の縁）。卓に向く */
function grandChair(b: GeoBuilder, p: Vec2, faceTo: Vec2): void {
  const yaw = Math.atan2(faceTo.x - p.x, faceTo.z - p.z);
  const bx = -Math.sin(yaw);
  const bz = -Math.cos(yaw);
  b.cyl(G.gold(), 0.2, 0.24, 0.04, 16, { x: p.x, y: 0, z: p.z });
  b.cyl(G.gold(), 0.045, 0.045, 0.46, 10, { x: p.x, y: 0.04, z: p.z });
  b.box(G.leatherRed(), 0.5, 0.11, 0.48, { x: p.x, y: 0.555, z: p.z, ry: yaw });
  b.box(G.gold(), 0.52, 0.025, 0.5, { x: p.x, y: 0.495, z: p.z, ry: yaw });
  b.box(G.leatherRed(), 0.48, 0.5, 0.08, { x: p.x + bx * 0.22, y: 0.86, z: p.z + bz * 0.22, ry: yaw });
  b.box(G.gold(), 0.5, 0.03, 0.1, { x: p.x + bx * 0.22, y: 1.12, z: p.z + bz * 0.22, ry: yaw });
}

/** 台の上の吊り灯（真ちゅうの竿・黒い漆の傘・光る下面）と、傘の両側の看板 */
function tableLamp(b: GeoBuilder, t: UgTableDef, ceil: number, title: string, sub: string): void {
  const side = Math.abs(Math.sin(t.yaw)) > 0.5;
  const len = t.game === 'holdem' ? 2.3 : t.game === 'roulette' ? 3.0 : t.game === 'baccarat' ? 2.3 : t.game === 'sicbo' ? 2.6 : t.game === 'craps' ? 3.2 : 1.9;
  const y = 3.05;
  const w = side ? 0.56 : len;
  const d = side ? len : 0.56;
  b.box(G.lacquer(), w, 0.3, d, { x: t.pos.x, y, z: t.pos.z });
  b.box(G.gold(), w + 0.04, 0.035, d + 0.04, { x: t.pos.x, y: y - 0.15, z: t.pos.z });
  b.box(G.gold(), w + 0.04, 0.035, d + 0.04, { x: t.pos.x, y: y + 0.15, z: t.pos.z });
  b.box(G.lampGlow(), w - 0.08, 0.01, d - 0.08, { x: t.pos.x, y: y - 0.17, z: t.pos.z });
  for (const k of [-1, 1]) {
    const ox = side ? 0 : k * (len / 2 - 0.2);
    const oz = side ? k * (len / 2 - 0.2) : 0;
    b.cyl(G.gold(), 0.012, 0.012, ceil - y - 0.15, 6, { x: t.pos.x + ox, y: y + 0.15, z: t.pos.z + oz });
  }
  b.cyl(G.gold(), 0.08, 0.08, 0.04, 12, { x: t.pos.x, y: ceil - 0.04, z: t.pos.z });
  // 看板（傘の両側。薄い箱なので外から見ればどちらの面も読める）
  const sign = signMat('lamp:' + t.id, [{ text: title, size: 92 }, { text: sub, size: 58, color: '#fff0c8' }], 1024, 256);
  for (const k of [-1, 1]) {
    if (side) b.box(sign, len - 0.1, 0.27, 0.012, { x: t.pos.x + k * (w / 2 + 0.008), y, z: t.pos.z, ry: Math.PI / 2 });
    else b.box(sign, len - 0.1, 0.27, 0.012, { x: t.pos.x, y, z: t.pos.z + k * (d / 2 + 0.008) });
  }
}

/** 卓上の札（ディーラーの右に立てる。最低額） */
function limitSign(b: GeoBuilder, t: UgTableDef, lines: { text: string; size: number; color?: string }[], a: number, back: number, topY: number): void {
  const fx = Math.sin(t.yaw);
  const fz = Math.cos(t.yaw);
  // 台の向きでの位置（a: 左右、back: ディーラーの方へ）
  const x = t.pos.x + fx * back - fz * a;
  const z = t.pos.z + fz * back + fx * a;
  const ry = t.yaw + Math.PI;
  b.box(G.gold(), 0.34, 0.025, 0.1, { x, y: topY + 0.012, z, ry });
  b.box(signMat('limit:' + t.id, lines, 512, 300), 0.3, 0.18, 0.012, { x, y: topY + 0.115, z, ry, rx: -0.2 });
}

/** 地下 2 階の BJ・ポーカーの台（地下 1 階の台と同じ形・大きさ。素材を高級に） */
function buildGrandTables(b: GeoBuilder): void {
  const ceil = UG_MAP.floors.find((f) => f.id === 'grand')!.h;
  for (const t of UG_MAP.tables) {
    if (ugLevelOf(t.pos) !== 2 || (t.game !== 'blackjack' && t.game !== 'holdem' && t.game !== 'roulette' && t.game !== 'baccarat' && t.game !== 'sicbo' && t.game !== 'craps')) continue;
    const side = Math.abs(Math.sin(t.yaw)) > 0.5;
    if (t.game === 'craps') {
      // クラップス（統合カジノ G8）: 桶の形の台・サイコロ・パックは動くので craps-corner.ts。ここは椅子と吊り灯
      const fx = Math.sin(t.yaw);
      const fz = Math.cos(t.yaw);
      for (const s of t.seats) grandChair(b, s, { x: s.x + fx * 2, z: s.z + fz * 2 });
      tableLamp(b, t, ceil, 'CRAPS', `¥${(t.minBet ?? 0).toLocaleString('ja-JP')}〜`);
      continue;
    }
    if (t.game === 'sicbo') {
      sicboTableGeo(b, t, ceil);
      const fx = Math.sin(t.yaw);
      const fz = Math.cos(t.yaw);
      for (const s of t.seats) grandChair(b, s, { x: s.x + fx * 2, z: s.z + fz * 2 });
      continue;
    }
    if (t.game === 'roulette') {
      rouletteTableGeo(b, t, ceil);
      // 椅子は台に向ける（席の正面の台の縁）
      const fx = Math.sin(t.yaw);
      const fz = Math.cos(t.yaw);
      for (const s of t.seats) grandChair(b, s, { x: s.x + fx * 2, z: s.z + fz * 2 });
      continue;
    }
    if (t.game === 'baccarat') {
      baccaratTableGeo(b, t, ceil);
      // 椅子は半円の中心に向ける
      const c = { x: t.pos.x + Math.sin(t.yaw) * (t.d / 2 - 0.05), z: t.pos.z + Math.cos(t.yaw) * (t.d / 2 - 0.05) };
      for (const s of t.seats) grandChair(b, s, c);
      continue;
    }
    if (t.game === 'blackjack') {
      // 半円の台（平らな側がディーラー）: 黒い漆の土台・金の帯・茶の革の縁・印刷した羅紗
      const ry = t.yaw + Math.PI / 2;
      const dx = Math.sin(t.yaw) * (t.d / 2 - 0.05);
      const dz = Math.cos(t.yaw) * (t.d / 2 - 0.05);
      const cx = t.pos.x + dx;
      const cz = t.pos.z + dz;
      b.add(G.leatherBrown(), new THREE.CylinderGeometry(t.w / 2 + 0.02, t.w / 2 + 0.02, 0.09, 36, 1, false, 0, Math.PI), { x: cx, y: 0.775, z: cz, ry });
      b.add(G.gold(), new THREE.CylinderGeometry(t.w / 2 - 0.06, t.w / 2 - 0.06, 0.012, 36, 1, true, 0, Math.PI), { x: cx, y: 0.82, z: cz, ry });
      b.add(bjFeltMat(t.id, t.minBet ?? 0), new THREE.CylinderGeometry(t.w / 2 - 0.07, t.w / 2 - 0.07, 0.06, 36, 1, false, 0, Math.PI), { x: cx, y: 0.8, z: cz, ry });
      b.add(G.lacquer(), new THREE.CylinderGeometry(t.w / 2 - 0.12, t.w / 2 - 0.2, 0.7, 36, 1, false, 0, Math.PI), { x: cx, y: 0.38, z: cz, ry });
      b.add(G.gold(), new THREE.CylinderGeometry(t.w / 2 - 0.115, t.w / 2 - 0.115, 0.05, 36, 1, true, 0, Math.PI), { x: cx, y: 0.6, z: cz, ry });
      // 平らな側の板（ディーラーの前）
      b.box(G.lacquer(), side ? 0.04 : t.w - 0.24, 0.7, side ? t.w - 0.24 : 0.04, { x: cx, y: 0.38, z: cz });
      // カードの靴（シュー）と金のチップの台
      b.box(G.black(), 0.18, 0.1, 0.12, { x: t.pos.x + dx * 0.9 + (side ? 0 : 0.5), y: 0.88, z: t.pos.z + dz * 0.9 + (side ? 0.5 : 0) });
      b.box(G.gold(), side ? 0.15 : 0.55, 0.045, side ? 0.55 : 0.15, { x: t.pos.x + dx * 0.85, y: 0.855, z: t.pos.z + dz * 0.85 });
      limitSign(b, t, [{ text: 'BLACKJACK', size: 74 }, { text: `MIN ¥${(t.minBet ?? 0).toLocaleString('en-US')}`, size: 60, color: '#fff0c8' }, { text: '上限なし', size: 46 }], 0.85, 0.42, 0.83);
      tableLamp(b, t, ceil, 'BLACKJACK', `¥${(t.minBet ?? 0).toLocaleString('ja-JP')}〜`);
    } else {
      // 楕円の台（ポーカー）: 茶の革の縁・金の線・印刷した羅紗・黒い漆の脚
      const rx = side ? t.d : t.w;
      const rz = side ? t.w : t.d;
      const sc = (r: number) => new THREE.Matrix4().makeScale(rx * r, 1, rz * r);
      b.add(G.leatherBrown(), new THREE.CylinderGeometry(0.5, 0.5, 0.11, 40).applyMatrix4(new THREE.Matrix4().makeScale(rx, 1, rz)), { x: t.pos.x, y: 0.78, z: t.pos.z });
      b.add(G.gold(), new THREE.CylinderGeometry(1, 1, 0.012, 40, 1, true).applyMatrix4(sc(0.455)), { x: t.pos.x, y: 0.84, z: t.pos.z });
      b.add(pokerFeltMat(t.id), new THREE.CylinderGeometry(0.45, 0.45, 0.02, 40).applyMatrix4(new THREE.Matrix4().makeScale(rx, 1, rz)), { x: t.pos.x, y: 0.835, z: t.pos.z });
      b.add(G.lacquer(), new THREE.CylinderGeometry(0.3, 0.38, 0.72, 32).applyMatrix4(new THREE.Matrix4().makeScale(rx, 1, rz)), { x: t.pos.x, y: 0.37, z: t.pos.z });
      b.add(G.gold(), new THREE.CylinderGeometry(1, 1, 0.04, 32, 1, true).applyMatrix4(sc(0.31)), { x: t.pos.x, y: 0.62, z: t.pos.z });
      const [sb, bb] = t.blinds ?? [0, 0];
      limitSign(b, t, [{ text: 'POKER', size: 74 }, { text: `¥${sb.toLocaleString('en-US')} / ${bb.toLocaleString('en-US')}`, size: 52, color: '#fff0c8' }, { text: 'POT LIMIT', size: 44 }], 0.75, 0.55, 0.85);
      tableLamp(b, t, ceil, 'POKER', `¥${sb.toLocaleString('ja-JP')} / ¥${bb.toLocaleString('ja-JP')}`);
    }
    for (const s of t.seats) grandChair(b, s, t.pos);
  }
}

/** 抽象画（オリジナル。金と深い色の筆の跡） */
function paintingMat(k: number): THREE.MeshStandardMaterial {
  return cached('uggpaint:' + k, () => {
    const tex = canvasTexture(
      320,
      220,
      (c, w, h) => {
        const pal = [
          ['#1b0e0a', '#7a1420', '#c9a24a', '#e8d7b0'],
          ['#0c1424', '#1f4a6a', '#c9a24a', '#d9c8a0'],
          ['#120a12', '#4a1a3a', '#d8b45a', '#f0e2c0'],
        ][k % 3]!;
        const g = c.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, pal[0]!);
        g.addColorStop(1, pal[1]!);
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);
        c.lineCap = 'round';
        for (let i = 0; i < 9; i++) {
          c.strokeStyle = i % 3 === 0 ? pal[2]! : i % 3 === 1 ? pal[3]! : 'rgba(0,0,0,0.35)';
          c.globalAlpha = 0.35 + (i % 4) * 0.15;
          c.lineWidth = 3 + ((i * 7 + k * 3) % 14);
          c.beginPath();
          const y0 = ((i * 37 + k * 53) % h) * 0.9 + 10;
          c.moveTo(-10, y0);
          c.bezierCurveTo(w * 0.3, y0 - 60 + ((i * 29) % 120), w * 0.6, y0 + 50 - ((i * 41) % 100), w + 10, y0 + ((i * 13) % 40) - 20);
          c.stroke();
        }
        c.globalAlpha = 0.85;
        c.fillStyle = pal[2]!;
        c.beginPath();
        c.arc(w * (0.25 + (k % 3) * 0.22), h * 0.38, 18 + k * 4, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = 1;
      },
      { mipmaps: true },
    );
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 });
  });
}

/** 金の額縁の絵と、両わきの壁付け灯。ry は絵の向き（0: +z を向く） */
function painting(b: GeoBuilder, x: number, z: number, y: number, w: number, h: number, ry: number, k: number): void {
  const nx = Math.sin(ry);
  const nz = Math.cos(ry);
  b.box(G.gold(), w + 0.16, h + 0.16, 0.06, { x: x + nx * 0.03, y, z: z + nz * 0.03, ry });
  b.box(paintingMat(k), w, h, 0.02, { x: x + nx * 0.07, y, z: z + nz * 0.07, ry });
  const tx = Math.cos(ry);
  const tz = -Math.sin(ry);
  for (const sgn of [-1, 1]) {
    const sx = x + tx * sgn * (w / 2 + 0.45);
    const sz = z + tz * sgn * (w / 2 + 0.45);
    b.box(G.gold(), 0.14, 0.3, 0.05, { x: sx + nx * 0.025, y: y + 0.1, z: sz + nz * 0.025, ry });
    b.box(G.gold(), 0.05, 0.05, 0.16, { x: sx + nx * 0.1, y: y + 0.12, z: sz + nz * 0.1, ry });
    b.cyl(G.lampGlow(), 0.07, 0.05, 0.16, 10, { x: sx + nx * 0.18, y: y + 0.13, z: sz + nz * 0.18 });
  }
}

/** 鉢植え（金の鉢・濃い緑の葉） */
function plant(b: GeoBuilder, p: Vec2): void {
  b.cyl(G.gold(), 0.3, 0.22, 0.55, 16, { x: p.x, y: 0, z: p.z });
  b.cyl(G.black(), 0.27, 0.27, 0.02, 16, { x: p.x, y: 0.54, z: p.z });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const r = 0.12 + (i % 3) * 0.05;
    b.add(i % 2 ? G.leaf() : G.leafLight(), new THREE.ConeGeometry(0.1, 0.9 + (i % 3) * 0.25, 5), {
      x: p.x + Math.cos(a) * r,
      y: 1.0 + (i % 3) * 0.12,
      z: p.z + Math.sin(a) * r,
      rx: Math.sin(a) * 0.45,
      rz: -Math.cos(a) * 0.45,
    });
  }
  b.add(G.leaf(), new THREE.SphereGeometry(0.28, 10, 8), { x: p.x, y: 0.82, z: p.z, sy: 0.7 });
}

/** 壁の絵・壁付け灯・鉢植え（G4 の仕上げ） */
function buildGrandDecor(b: GeoBuilder, grandFloor: { x0: number; z0: number; x1: number; z1: number }): void {
  // 西の壁: BJ・ポーカーの台の間に 2 枚（ディーラーの背中の側）
  painting(b, grandFloor.x0 + 0.01, B2 + 13, 2.7, 1.5, 1.05, Math.PI / 2, 0);
  painting(b, grandFloor.x0 + 0.01, B2 + 19.8, 2.7, 1.5, 1.05, Math.PI / 2, 1);
  // 南の壁（入口の両側）: 大きな絵
  painting(b, -9.5, grandFloor.z0 + 0.01, 3.0, 2.2, 1.4, 0, 2);
  painting(b, 7.8, grandFloor.z0 + 0.01, 3.0, 2.2, 1.4, 0, 0);
  for (const p of UG_MAP.grand.plants) plant(b, p);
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
  // 台の下の敷物（G4）: 西の列（BJ 2 台・ポーカー）は 1 枚の長い敷物、東の壁ぞいのスロットは赤い敷物。
  // これから台を置く所（G5〜G8: 中央の 2 列と東の中段）にも敷物だけ先に敷いておく
  rug(b, G.feltIsland(), { x0: -14.2, z0: B2 + 7.2, x1: -8.6, z1: B2 + 25.6 }, 0.08);
  rug(b, G.runner(), { x0: 12.4, z0: B2 + 6.9, x1: 14.95, z1: B2 + 13.1 }, 0.07);
  for (const p of UG_MAP.grand.spots) rug(b, G.feltIsland(), { x0: p.x - 2.1, z0: p.z - 2.4, x1: p.x + 2.1, z1: p.z + 2.4 }, 0.06);
  // 置いた台（ルーレット・バカラ・シックボー）の下にも同じ敷物（G5 で置き場所から外したときに敷物も消えていたのを戻す）
  for (const t of UG_MAP.tables) if (ugLevelOf(t.pos) === 2 && (t.game === 'roulette' || t.game === 'baccarat' || t.game === 'sicbo' || t.game === 'craps')) rug(b, G.feltIsland(), { x0: t.pos.x - 2.1, z0: t.pos.z - 2.4, x1: t.pos.x + 2.1, z1: t.pos.z + 2.4 }, 0.06);
  buildGrandTables(b);
  buildGrandDecor(b, grandFloor);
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
  // 大型モニター（北の壁の西。大当たりの知らせを出す所。G3）。枠だけここで作り、画面は動く板（bigwin-board.ts）を UgScene で貼る
  const mon = UG_MAP.grand.monitor;
  b.box(G.black(), mon.w + 0.3, mon.h + 0.3, 0.12, { x: mon.x, y: mon.y, z: mon.z - 0.06 });
  b.box(G.gold(), mon.w + 0.36, 0.05, 0.14, { x: mon.x, y: mon.y + mon.h / 2 + 0.17, z: mon.z - 0.06 });
  b.box(G.gold(), mon.w + 0.36, 0.05, 0.14, { x: mon.x, y: mon.y - mon.h / 2 - 0.17, z: mon.z - 0.06 });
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
