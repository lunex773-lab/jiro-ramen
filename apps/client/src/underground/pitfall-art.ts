// ピットフォール（2026-12-15。docs/PITFALL_PLAN.md）の絵: 洞窟の岩・盤の石畳・罠の印・穴・足あとの光。
// 台の画面の 3D（pitfall-stage.ts）と、地下 2 階の部屋に置く台（grand-scene.ts）で同じ絵を使う（1 回だけ作ってしまっておく）

import * as THREE from 'three';
import { cached } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';

/** 決まった種の乱数（同じ絵になる） */
function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ひびの線（ぎざぎざに伸びて、ときどき枝分かれ） */
function crack(c: CanvasRenderingContext2D, r: () => number, x: number, y: number, len: number, ang: number, width: number, depth = 0): void {
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(x, y);
  let px = x;
  let py = y;
  let a = ang;
  const steps = 6 + Math.floor(r() * 5);
  for (let i = 0; i < steps; i++) {
    a += (r() - 0.5) * 0.9;
    px += (Math.cos(a) * len) / steps;
    py += (Math.sin(a) * len) / steps;
    c.lineTo(px, py);
    if (depth < 2 && r() < 0.18) {
      c.stroke();
      crack(c, r, px, py, len * 0.45, a + (r() < 0.5 ? -1 : 1) * (0.6 + r() * 0.6), width * 0.6, depth + 1);
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(px, py);
    }
  }
  c.stroke();
}

/** 洞窟の岩（壁・床・天井。くり返して貼る） */
export function pfRockTex(): THREE.CanvasTexture {
  return cached('pftex:rock', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        const r = rng(7);
        c.fillStyle = '#3a2e25';
        c.fillRect(0, 0, w, h);
        // 大きなまだら（色の違う岩のかたまり）
        for (let i = 0; i < 70; i++) {
          const x = r() * w;
          const y = r() * h;
          const rad = 14 + r() * 46;
          const g = c.createRadialGradient(x, y, 0, x, y, rad);
          const v = Math.floor(r() * 30);
          g.addColorStop(0, `rgba(${60 + v},${48 + v},${38 + v},0.55)`);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          c.fillStyle = g;
          for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) c.fillRect(x - rad + ox, y - rad + oy, rad * 2, rad * 2);
        }
        // 細かい粒
        for (let i = 0; i < 2600; i++) {
          const v = Math.floor(r() * 70);
          c.fillStyle = `rgba(${v + 20},${v + 14},${v + 8},${0.12 + r() * 0.2})`;
          c.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
        }
        // 割れ目
        c.strokeStyle = 'rgba(10,6,4,0.55)';
        for (let i = 0; i < 9; i++) crack(c, r, r() * w, r() * h, 40 + r() * 70, r() * Math.PI * 2, 1.4);
      },
      { repeat: true },
    ),
  );
}

/** 盤の石（1 マス。縁が欠けた平たい石・すり減った上面） */
export function pfStoneTex(): THREE.CanvasTexture {
  return cached('pftex:stone', () =>
    canvasTexture(256, 256, (c, w, h) => {
      const r = rng(23);
      const g = c.createRadialGradient(w * 0.45, h * 0.4, 10, w / 2, h / 2, w * 0.75);
      g.addColorStop(0, '#8b7d6b');
      g.addColorStop(0.7, '#6c5f50');
      g.addColorStop(1, '#3e342b');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 1800; i++) {
        const v = Math.floor(r() * 60);
        c.fillStyle = `rgba(${v + 60},${v + 52},${v + 42},${0.1 + r() * 0.2})`;
        c.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3);
      }
      // 苔のしみ
      for (let i = 0; i < 6; i++) {
        const x = r() * w;
        const y = r() * h;
        const rad = 10 + r() * 22;
        const m = c.createRadialGradient(x, y, 0, x, y, rad);
        m.addColorStop(0, 'rgba(60,78,40,0.35)');
        m.addColorStop(1, 'rgba(60,78,40,0)');
        c.fillStyle = m;
        c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      c.strokeStyle = 'rgba(20,14,10,0.45)';
      for (let i = 0; i < 3; i++) crack(c, r, r() * w, r() * h, 50 + r() * 60, r() * Math.PI * 2, 1.2);
      // 縁の影（面取り）
      const e = 14;
      for (let k = 0; k < e; k++) {
        c.strokeStyle = `rgba(15,10,6,${0.32 * (1 - k / e)})`;
        c.lineWidth = 1;
        c.strokeRect(k + 0.5, k + 0.5, w - 2 * k - 1, h - 2 * k - 1);
      }
    }),
  );
}

/** 踏んだ石のひび（落ちる前・フェイクが沈むとき。透明な地に重ねる） */
export function pfCrackTex(): THREE.CanvasTexture {
  return cached('pftex:crack', () =>
    canvasTexture(256, 256, (c, w, h) => {
      const r = rng(91);
      c.strokeStyle = 'rgba(8,4,2,0.95)';
      c.lineCap = 'round';
      for (let i = 0; i < 7; i++) crack(c, r, w / 2 + (r() - 0.5) * 20, h / 2 + (r() - 0.5) * 20, 90 + r() * 40, (i / 7) * Math.PI * 2 + r() * 0.4, 3.2);
    }),
  );
}

/** 穴（落ちたマス・結果で見せる罠）。kind で縁の色を変える */
export function pfHoleTex(kind: 'normal' | 'stealth'): THREE.CanvasTexture {
  return cached('pftex:hole:' + kind, () =>
    canvasTexture(256, 256, (c, w, h) => {
      const r = rng(kind === 'normal' ? 5 : 6);
      c.beginPath();
      const n = 28;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const rad = w * (0.36 + r() * 0.08);
        const x = w / 2 + Math.cos(a) * rad;
        const y = h / 2 + Math.sin(a) * rad;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.closePath();
      const g = c.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w * 0.44);
      g.addColorStop(0, '#000000');
      g.addColorStop(0.75, '#050302');
      g.addColorStop(1, kind === 'normal' ? '#3a1408' : '#2a0c3a');
      c.fillStyle = g;
      c.fill();
      c.lineWidth = 6;
      c.strokeStyle = kind === 'normal' ? 'rgba(220,70,40,0.9)' : 'rgba(170,90,255,0.9)';
      c.stroke();
    }),
  );
}

/** 置いている間の罠の印（上から見て分かる絵。normal 赤い穴・stealth 紫の穴に目の印・fake 青い点線のひび） */
export function pfMarkTex(kind: 'normal' | 'stealth' | 'fake'): THREE.CanvasTexture {
  return cached('pftex:mark:' + kind, () =>
    canvasTexture(256, 256, (c, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      if (kind === 'fake') {
        c.setLineDash([16, 12]);
        c.lineWidth = 10;
        c.strokeStyle = 'rgba(110,200,255,0.95)';
        c.strokeRect(22, 22, w - 44, h - 44);
        c.setLineDash([]);
        const r = rng(44);
        c.strokeStyle = 'rgba(160,225,255,0.9)';
        for (let i = 0; i < 4; i++) crack(c, r, cx, cy, 70, (i / 4) * Math.PI * 2 + 0.4, 4);
        c.fillStyle = 'rgba(200,240,255,0.95)';
        c.font = 'bold 84px sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('?', cx, cy + 4);
        return;
      }
      const g = c.createRadialGradient(cx, cy, 6, cx, cy, w * 0.4);
      g.addColorStop(0, '#000');
      g.addColorStop(0.85, kind === 'normal' ? '#1a0604' : '#12061c');
      g.addColorStop(1, kind === 'normal' ? '#a8281a' : '#7a3ad0');
      c.fillStyle = g;
      c.beginPath();
      c.arc(cx, cy, w * 0.4, 0, Math.PI * 2);
      c.fill();
      c.lineWidth = 10;
      c.strokeStyle = kind === 'normal' ? 'rgba(255,90,60,0.95)' : 'rgba(190,120,255,0.95)';
      c.stroke();
      if (kind === 'stealth') {
        // 目に斜線（光らない）
        c.strokeStyle = 'rgba(220,190,255,0.95)';
        c.lineWidth = 8;
        c.beginPath();
        c.ellipse(cx, cy, 52, 30, 0, 0, Math.PI * 2);
        c.stroke();
        c.fillStyle = 'rgba(220,190,255,0.95)';
        c.beginPath();
        c.arc(cx, cy, 13, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(cx - 62, cy + 48);
        c.lineTo(cx + 62, cy - 48);
        c.stroke();
      }
    }),
  );
}

/** 光（警告の光・足あと・ゴール。加算で重ねる丸いぼかし） */
export function pfGlowTex(): THREE.CanvasTexture {
  return cached('pftex:glow', () =>
    canvasTexture(128, 128, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }),
  );
}

/** 文字の板（盤の縁の A〜H・1〜8、START・GOAL） */
export function pfLabelTex(text: string, color = '#f3dcae', size = 96): THREE.CanvasTexture {
  return cached(`pftex:label:${text}:${color}:${size}`, () =>
    canvasTexture(256, 128, (c, w, h) => {
      c.font = `900 ${size}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
      // 長い字（START）は幅に収まる大きさに縮める（はみ出すと端が切れる）
      const tw = c.measureText(text).width;
      if (tw > w - 24) c.font = `900 ${Math.floor((size * (w - 24)) / tw)}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 10;
      c.strokeStyle = 'rgba(0,0,0,0.75)';
      c.strokeText(text, w / 2, h / 2 + 4);
      c.fillStyle = color;
      c.fillText(text, w / 2, h / 2 + 4);
    }),
  );
}

/** 洞窟の入口の奥（地下 2 階の東の壁のアーチの中）: 岩の輪が奥へ小さくなり、階段が闇へ下り、いちばん奥がほのかに赤く光る。アーチの外は透明 */
export function pfGateTex(): THREE.CanvasTexture {
  return cached('pftex:gate', () =>
    canvasTexture(256, 314, (c, w, h) => {
      const r = rng(23);
      const R = w / 2;
      const arch = (s: number, cx: number, cy: number, jit: number) => {
        // アーチ（下が四角・上が半円）を s 倍して、消える点（cx, cy）へ寄せた形
        c.beginPath();
        const pts: [number, number][] = [];
        for (let i = 0; i <= 24; i++) {
          const a = Math.PI + (i / 24) * Math.PI;
          pts.push([R + Math.cos(a) * R, R + Math.sin(a) * R]);
        }
        pts.unshift([0, h]);
        pts.push([w, h]);
        pts.forEach(([x, y], i) => {
          const jx = (r() - 0.5) * jit;
          const jy = (r() - 0.5) * jit;
          const px = cx + (x - cx) * s + jx;
          const py = cy + (y - cy) * s + jy;
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        });
        c.closePath();
      };
      c.save();
      arch(1, R, h, 0);
      c.clip();
      c.fillStyle = '#0a0605';
      c.fillRect(0, 0, w, h);
      // 奥へ小さくなる岩の輪（外から内へ、だんだん暗く）
      const vx = R;
      const vy = h * 0.64;
      for (let i = 0; i < 9; i++) {
        const s = 1 - i * 0.105;
        const lum = Math.max(0, 70 - i * 8);
        arch(s, vx, vy, 10 * s);
        c.fillStyle = `rgb(${lum + 18},${lum + 8},${lum})`;
        c.fill();
        arch(s * 0.95, vx, vy, 8 * s);
        c.fillStyle = `rgb(${Math.round((lum + 18) * 0.55)},${Math.round((lum + 8) * 0.55)},${Math.round(lum * 0.55)})`;
        c.fill();
      }
      // 闇へ下りる階段（手前ほど広い）
      for (let i = 0; i < 9; i++) {
        const t = i / 9;
        const y = h - t * (h - vy) * 0.92;
        const half = (1 - t) * R * 0.82 + 6;
        c.fillStyle = `rgba(${120 - i * 11},${96 - i * 9},${78 - i * 7},0.9)`;
        c.fillRect(vx - half, y - (1 - t) * 10 - 2, half * 2, (1 - t) * 4 + 1.5);
      }
      // いちばん奥のほのかな赤い光
      const g = c.createRadialGradient(vx, vy, 0, vx, vy, R * 0.85);
      g.addColorStop(0, 'rgba(255,150,60,0.85)');
      g.addColorStop(0.25, 'rgba(200,80,20,0.35)');
      g.addColorStop(1, 'rgba(120,40,10,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      // 縁の暗がり
      const e = c.createRadialGradient(vx, vy, R * 0.6, vx, vy, R * 1.6);
      e.addColorStop(0, 'rgba(0,0,0,0)');
      e.addColorStop(1, 'rgba(0,0,0,0.75)');
      c.fillStyle = e;
      c.fillRect(0, 0, w, h);
      c.restore();
    }),
  );
}

/** ゴールの宝物庫の金貨の山（重なった金貨。くり返して貼る） */
export function pfCoinPileTex(): THREE.CanvasTexture {
  return cached('pftex:coinPile', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        const r = rng(41);
        c.fillStyle = '#5a3a0c';
        c.fillRect(0, 0, w, h);
        // 奥の金貨ほど暗く、手前ほど明るく（同じ所に何枚も重ねる）。端をまたぐ金貨は反対の端にも描く（つなぎ目を見せない）
        for (let layer = 0; layer < 3; layer++) {
          for (let i = 0; i < 90; i++) {
            const x = r() * w;
            const y = r() * h;
            const rad = 9 + r() * 8;
            const sq = 0.55 + r() * 0.45;
            const ang = r() * Math.PI;
            const lum = 0.55 + layer * 0.2 + r() * 0.15;
            for (const [dx, dy] of [
              [0, 0],
              [w, 0],
              [-w, 0],
              [0, h],
              [0, -h],
            ] as const) {
              const px = x + dx;
              const py = y + dy;
              if (px < -rad || px > w + rad || py < -rad || py > h + rad) continue;
              c.save();
              c.translate(px, py);
              c.rotate(ang);
              c.scale(1, sq);
              const g = c.createRadialGradient(-rad * 0.3, -rad * 0.3, 0, 0, 0, rad);
              g.addColorStop(0, `rgb(${Math.round(255 * lum)},${Math.round(236 * lum)},${Math.round(150 * lum)})`);
              g.addColorStop(0.55, `rgb(${Math.round(230 * lum)},${Math.round(170 * lum)},${Math.round(50 * lum)})`);
              g.addColorStop(1, `rgb(${Math.round(150 * lum)},${Math.round(92 * lum)},${Math.round(16 * lum)})`);
              c.fillStyle = g;
              c.beginPath();
              c.arc(0, 0, rad, 0, Math.PI * 2);
              c.fill();
              c.lineWidth = 1.6;
              c.strokeStyle = `rgba(90,52,6,${0.7 - layer * 0.15})`;
              c.stroke();
              c.beginPath();
              c.arc(0, 0, rad * 0.68, 0, Math.PI * 2);
              c.strokeStyle = `rgba(120,74,10,0.45)`;
              c.lineWidth = 1;
              c.stroke();
              c.restore();
            }
          }
        }
      },
      { repeat: true },
    ),
  );
}

/** きらめき（4 本の光の筋の星。加算で重ねる） */
export function pfStarTex(): THREE.CanvasTexture {
  return cached('pftex:star', () =>
    canvasTexture(64, 64, (c, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, w * 0.22);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      for (const [lx, ly] of [
        [1, 0.09],
        [0.09, 1],
      ] as const) {
        const s = c.createRadialGradient(cx, cy, 0, cx, cy, w / 2);
        s.addColorStop(0, 'rgba(255,255,255,1)');
        s.addColorStop(0.5, 'rgba(255,255,255,0.35)');
        s.addColorStop(1, 'rgba(255,255,255,0)');
        c.save();
        c.translate(cx, cy);
        c.scale(lx, ly);
        c.fillStyle = s;
        c.beginPath();
        c.arc(0, 0, w / 2, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
    }),
  );
}

/** 共有の素材 */
export const PFM = {
  rock: () => cached('pfmat:rock', () => new THREE.MeshStandardMaterial({ map: pfRockTex(), roughness: 0.95, color: '#ffffff' })),
  rockDark: () => cached('pfmat:rockDark', () => new THREE.MeshStandardMaterial({ map: pfRockTex(), roughness: 1, color: '#6a5a4c' })),
  /** 部屋の床に敷く岩（暗すぎると床の穴に見えるので明るめ） */
  rockFloor: () => cached('pfmat:rockFloor', () => new THREE.MeshStandardMaterial({ map: pfRockTex(), roughness: 0.96, color: '#c4b098' })),
  stone: () => cached('pfmat:stone', () => new THREE.MeshStandardMaterial({ map: pfStoneTex(), roughness: 0.82 })),
  stoneDark: () => cached('pfmat:stoneDark', () => new THREE.MeshStandardMaterial({ map: pfStoneTex(), roughness: 0.85, color: '#9a8c7c' })),
  wood: () => cached('pfmat:wood', () => new THREE.MeshStandardMaterial({ color: '#4a2f1a', roughness: 0.8 })),
  iron: () => cached('pfmat:iron', () => new THREE.MeshStandardMaterial({ color: '#2b2622', roughness: 0.55, metalness: 0.7 })),
  // 炎は発光を強くしすぎると白く飛ぶので、橙が残る強さに
  flame: () => cached('pfmat:flame', () => new THREE.MeshStandardMaterial({ color: '#c2410c', emissive: '#ff6a10', emissiveIntensity: 1.35, roughness: 1 })),
  flameCore: () => cached('pfmat:flameCore', () => new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: '#ffc04a', emissiveIntensity: 1.5, roughness: 1 })),
  ice: () => cached('pfmat:ice', () => new THREE.MeshStandardMaterial({ color: '#b9c6cf', roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.88 })),
  deep: () => cached('pfmat:deep', () => new THREE.MeshBasicMaterial({ color: '#050302' })),
  gateGlow: () => cached('pfmat:gateGlow', () => new THREE.MeshStandardMaterial({ color: '#1a0c05', emissive: '#5a2808', emissiveIntensity: 0.9, roughness: 1 })),
  /** 洞窟の入口の奥の絵（明かりに関係なく見える） */
  gate: () => cached('pfmat:gate', () => new THREE.MeshBasicMaterial({ map: pfGateTex(), transparent: true, alphaTest: 0.4 })),
  /** ゴールの金の石 */
  goal: () => cached('pfmat:goal', () => new THREE.MeshStandardMaterial({ color: '#c99a3a', emissive: '#ffb640', emissiveIntensity: 0.8, roughness: 0.45, metalness: 0.5 })),
  /** 宝物庫の金（金の延べ棒・宝箱の金具・王冠・金貨。暗い洞窟でも金に見えるように少し光らせる） */
  gold: () => cached('pfmat:gold', () => new THREE.MeshStandardMaterial({ color: '#f0b640', emissive: '#a8660c', emissiveIntensity: 0.75, roughness: 0.32, metalness: 0.55, side: THREE.DoubleSide })),
  /** 宝物庫の金貨の山 */
  goldPile: () =>
    cached('pfmat:goldPile', () => {
      // 山の大きさに合わせて金貨が細かく見えるように、くり返して貼る
      const tex = pfCoinPileTex().clone();
      tex.repeat.set(3, 1.2);
      tex.needsUpdate = true;
      return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.4, roughness: 0.45, metalness: 0.3 });
    }),
  /** 宝箱の木（金具の間の赤茶） */
  chest: () => cached('pfmat:chest', () => new THREE.MeshStandardMaterial({ color: '#6a2f16', roughness: 0.75 })),
};
