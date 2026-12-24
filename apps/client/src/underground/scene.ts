// 地下の 3D（地下の計画 2026-12-01。オーナーの設計書 3 章）: 大人向けの、ダークで落ち着いた高級な地下バー。
// 基調色は黒とダークブラウン。床はダークウッドと石、壁はレンガとコンクリート、明かりは暖色の間接照明。
// 形は core の UG_MAP（床・壁・台・NPC）から作る。描画はお店と同じ WebGLRenderer を使い、別の Scene に描く。
// iPhone の重さを考え、点光源は少なくし、明かりは光る帯（間接照明）と環境光で表す

import * as THREE from 'three';
import {
  BAR,
  drunkPower,
  SLOT,
  SLOT_MODELS,
  UG_GESTURES,
  UG_MAP,
  ugAreaAt,
  ugLevelOf,
  ugLoungeSeatAt,
  ugWalls,
  type UgFloor,
  type UgGateId,
  type UgLevel,
  type UgRect,
  type UgGesture,
  type UgMemberView,
  type UgNpcDef,
  type UgTableDef,
  type Vec2,
  type BigWin,
} from '@jiro/core';
import { createCharacter, type CharacterAct, type CharacterModel } from '../render/models/character';
import { createDemon } from '../render/models/demon';
import { createHeldItem, type HeldKind } from '../render/models/props';
import { cached, GeoBuilder, meshesFromMerged } from '../render/models/common';
import { canvasTexture, JP_FONT } from '../render/models/textures';
import { createWeapon } from '../render/models/weapons';
import { SlotCorner } from './slot-scene';
import { BigWinBoard } from './bigwin-board';
import { bigWinPlace } from './bigwin-fx';
import { buildGrand, G, grandFloorMat, grandWallMat } from './grand-scene';
import { RouletteCorner } from './roulette-corner';
import { BaccaratCorner } from './baccarat-corner';
import { SicboCorner } from './sicbo-corner';
import { CrapsCorner } from './craps-corner';
import { PitfallCorner } from './pitfall-corner';
import { SelectionCorner } from './selection-corner';
import { NimCorner } from './nim-corner';
import { VipLife } from './vip-life';
import { BarShowcase } from './bar-show';
import { DrunkFx, drunkCamera, sway } from './drunk-fx';
import { buildVipRoom } from './vip-room';

const HORIZONTAL_FOV = 100;

/** 1 口飲む動きの秒数 */
const SIP_SEC = 1.6;
/** 画面の時計（秒）。酔いの残りの時間を数える */
const clock = (): number => performance.now() / 1000;

/** 眠っている印（💤） */
function zzzSprite(): THREE.Sprite {
  const mat = cached('ugmat:zzz', () => {
    const tex = canvasTexture(
      128,
      96,
      (c) => {
        c.font = `900 60px ${JP_FONT}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 8;
        c.strokeStyle = 'rgba(20,16,40,0.9)';
        c.fillStyle = '#bcd2ff';
        [[30, 70, 34], [62, 48, 46], [100, 26, 58]].forEach(([x, y, s]) => {
          c.font = `900 ${s}px ${JP_FONT}`;
          c.strokeText('z', x!, y!);
          c.fillText('z', x!, y!);
        });
      },
      { mipmaps: false },
    );
    return new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.56, 0.42, 1);
  sp.renderOrder = 30;
  return sp;
}

/** チンチロの台の親（座布団に座る NPC） */
function chinDealer(def: UgNpcDef): boolean {
  return !!def.tableId && UG_MAP.tables.find((t) => t.id === def.tableId)?.game === 'chinchiro';
}
const EYE = 1.58;
/** ラウンジのソファ・ひじ掛け椅子に座った人を下げる量（座面は椅子より 0.1m 低い。grand-scene.ts の VIP_SOFA） */
const LOUNGE_SINK = -0.1;

function std(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('ugmat:' + key, () => new THREE.MeshStandardMaterial(p));
}

/** 木目の床（濃い茶の板張り） */
function woodFloorTex(): THREE.CanvasTexture {
  return cached('ugtex:wood', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        c.fillStyle = '#3a271a';
        c.fillRect(0, 0, w, h);
        const rows = 8;
        for (let i = 0; i < rows; i++) {
          const y = (i * h) / rows;
          const off = (i % 2) * (w / 3);
          c.fillStyle = i % 3 === 0 ? '#45301f' : i % 3 === 1 ? '#382517' : '#3f2b1c';
          c.fillRect(0, y, w, h / rows - 2);
          c.fillStyle = 'rgba(0,0,0,0.55)';
          c.fillRect(0, y + h / rows - 2, w, 2);
          for (let x = off; x < w + w; x += w / 1.5) c.fillRect(x % w, y, 2, h / rows);
          // 木目
          c.strokeStyle = 'rgba(80,52,32,0.35)';
          for (let k = 0; k < 3; k++) {
            c.beginPath();
            c.moveTo(0, y + 4 + k * 9);
            c.bezierCurveTo(w * 0.3, y + 2 + k * 9, w * 0.6, y + 8 + k * 9, w, y + 5 + k * 9);
            c.stroke();
          }
        }
      },
      { repeat: true },
    ),
  );
}

/** レンガ（暗い赤茶。目地は黒） */
function brickTex(): THREE.CanvasTexture {
  return cached('ugtex:brick', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        c.fillStyle = '#141010';
        c.fillRect(0, 0, w, h);
        const bh = 16;
        const bw = 48;
        for (let y = 0, row = 0; y < h; y += bh, row++) {
          for (let x = -bw; x < w + bw; x += bw) {
            const ox = row % 2 ? bw / 2 : 0;
            const r = 96 + ((x * 7 + y * 13) % 26);
            c.fillStyle = `rgb(${r},${Math.round(r * 0.55)},${Math.round(r * 0.42)})`;
            c.fillRect(x + ox + 2, y + 2, bw - 4, bh - 4);
          }
        }
      },
      { repeat: true },
    ),
  );
}

/** コンクリート（打ちっぱなしの濃い灰色） */
function concreteTex(): THREE.CanvasTexture {
  return cached('ugtex:concrete', () =>
    canvasTexture(
      128,
      128,
      (c, w, h) => {
        c.fillStyle = '#2b2a28';
        c.fillRect(0, 0, w, h);
        for (let i = 0; i < 500; i++) {
          const v = 30 + ((i * 37) % 30);
          c.fillStyle = `rgba(${v},${v},${v - 2},0.35)`;
          c.fillRect((i * 53) % w, (i * 91) % h, 2, 2);
        }
        c.fillStyle = 'rgba(0,0,0,0.4)';
        c.fillRect(0, h - 2, w, 2);
        c.fillRect(w - 2, 0, 2, h);
      },
      { repeat: true },
    ),
  );
}

/** 敷石（黒い石） */
function stoneTex(): THREE.CanvasTexture {
  return cached('ugtex:stone', () =>
    canvasTexture(
      128,
      128,
      (c, w, h) => {
        c.fillStyle = '#0e0e0f';
        c.fillRect(0, 0, w, h);
        for (const [x, y, ww, hh] of [
          [2, 2, 60, 60],
          [66, 2, 60, 60],
          [2, 66, 60, 60],
          [66, 66, 60, 60],
        ]) {
          c.fillStyle = '#232224';
          c.fillRect(x!, y!, ww!, hh!);
        }
      },
      { repeat: true },
    ),
  );
}

/** じゅうたん（カジノは深い赤、麻雀は深い緑） */
function carpetTex(base: string, pattern: string): THREE.CanvasTexture {
  return cached('ugtex:carpet' + base, () =>
    canvasTexture(
      128,
      128,
      (c, w, h) => {
        c.fillStyle = base;
        c.fillRect(0, 0, w, h);
        c.strokeStyle = pattern;
        c.lineWidth = 2;
        for (let i = -w; i < w * 2; i += 32) {
          c.beginPath();
          c.moveTo(i, 0);
          c.lineTo(i + h, h);
          c.moveTo(i + h, 0);
          c.lineTo(i, h);
          c.stroke();
        }
      },
      { repeat: true },
    ),
  );
}

/** 畳（い草の細い目と、黒い縁。1 枚 0.9×1.8 を縦横に敷く） */
function tatamiTex(): THREE.CanvasTexture {
  return cached('ugtex:tatami', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        // 2 枚（縦に 1 枚・横に 1 枚）で 1 区画。い草の目は細い横線
        const mat = (x: number, y: number, ww: number, hh: number, across: boolean) => {
          c.fillStyle = '#8f8a4e';
          c.fillRect(x, y, ww, hh);
          c.strokeStyle = 'rgba(60,58,24,0.28)';
          c.lineWidth = 1;
          if (across) {
            for (let i = x + 2; i < x + ww; i += 3) {
              c.beginPath();
              c.moveTo(i, y);
              c.lineTo(i, y + hh);
              c.stroke();
            }
          } else {
            for (let i = y + 2; i < y + hh; i += 3) {
              c.beginPath();
              c.moveTo(x, i);
              c.lineTo(x + ww, i);
              c.stroke();
            }
          }
          // 日焼けのむら
          const g = c.createLinearGradient(x, y, x + ww, y + hh);
          g.addColorStop(0, 'rgba(255,240,170,0.08)');
          g.addColorStop(1, 'rgba(40,30,0,0.12)');
          c.fillStyle = g;
          c.fillRect(x, y, ww, hh);
          // 縁（黒い布）
          c.fillStyle = '#2a241a';
          if (across) {
            c.fillRect(x, y, ww, 3);
            c.fillRect(x, y + hh - 3, ww, 3);
          } else {
            c.fillRect(x, y, 3, hh);
            c.fillRect(x + ww - 3, y, 3, hh);
          }
          c.strokeStyle = 'rgba(40,34,20,0.5)';
          c.strokeRect(x + 0.5, y + 0.5, ww - 1, hh - 1);
        };
        mat(0, 0, w / 2, h, false);
        mat(w / 2, 0, w / 2, h / 2, true);
        mat(w / 2, h / 2, w / 2, h / 2, true);
      },
      { repeat: true },
    ),
  );
}

/** ふすま（古びた生成りの紙に、薄い墨の山並みと、黒い縁・引き手） */
function fusumaTex(): THREE.CanvasTexture {
  return cached('ugtex:fusuma', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        c.fillStyle = '#c9b68f';
        c.fillRect(0, 0, w, h);
        // 紙のしみ
        for (let i = 0; i < 24; i++) {
          c.fillStyle = `rgba(110,80,40,${0.012 + (i % 5) * 0.006})`;
          const x = (i * 97) % w;
          const y = (i * 61) % h;
          c.beginPath();
          c.ellipse(x, y, 10 + (i % 7) * 4, 6 + (i % 4) * 3, 0, 0, Math.PI * 2);
          c.fill();
        }
        // 墨の山並み（下の方）
        c.fillStyle = 'rgba(40,36,30,0.16)';
        c.beginPath();
        c.moveTo(0, h * 0.72);
        for (let x = 0; x <= w; x += 16) c.lineTo(x, h * (0.62 + 0.1 * Math.sin(x * 0.045) + 0.05 * Math.sin(x * 0.13)));
        c.lineTo(w, h);
        c.lineTo(0, h);
        c.fill();
        // 縁と引き手（2 枚で 1 組）
        c.fillStyle = '#1a120c';
        c.fillRect(0, 0, 5, h);
        c.fillRect(w / 2 - 2, 0, 4, h);
        c.fillRect(w - 5, 0, 5, h);
        c.fillRect(0, 0, w, 6);
        c.fillStyle = '#2a1f16';
        for (const x of [w / 2 - 22, w / 2 + 22]) {
          c.beginPath();
          c.arc(x, h * 0.5, 7, 0, Math.PI * 2);
          c.fill();
        }
      },
      { repeat: true },
    ),
  );
}

const M = {
  wood: () => {
    const t = woodFloorTex();
    return std('woodFloor', { map: t, roughness: 0.55, metalness: 0.05 });
  },
  brick: () => std('brick', { map: brickTex(), roughness: 0.92 }),
  concrete: () => std('concrete', { map: concreteTex(), roughness: 0.95 }),
  stone: () => std('stone', { map: stoneTex(), roughness: 0.4, metalness: 0.1 }),
  carpetRed: () => std('carpetRed', { map: carpetTex('#3a0d10', 'rgba(140,96,40,0.25)'), roughness: 1 }),
  carpetGreen: () => std('carpetGreen', { map: carpetTex('#0f241c', 'rgba(140,120,60,0.18)'), roughness: 1 }),
  carpetDark: () => std('carpetDark', { map: carpetTex('#1a1412', 'rgba(110,80,40,0.2)'), roughness: 1 }),
  carpetSlots: () => std('carpetSlots', { map: carpetTex('#10122a', 'rgba(200,160,60,0.28)'), roughness: 1 }),
  tatami: () => std('tatami', { map: tatamiTex(), roughness: 0.95 }),
  fusuma: () => std('fusuma', { map: fusumaTex(), roughness: 0.9 }),
  zabuton: () => std('ugZabuton', { color: '#5a1622', roughness: 0.9 }),
  zabutonDealer: () => std('ugZabutonDealer', { color: '#1e2a48', roughness: 0.9 }),
  zataku: () => std('ugZataku', { color: '#4a2a16', roughness: 0.35, metalness: 0.03 }),
  ceramic: () => std('ugCeramic', { color: '#f3ede2', roughness: 0.25 }),
  bowlRed: () => std('ugBowlRed', { color: '#9e1a14', roughness: 0.3 }),
  bulb: () => std('ugBulb', { color: '#fff2c8', emissive: '#ffcf7a', emissiveIntensity: 2.4, roughness: 0.3 }),
  ceiling: () => std('ugCeiling', { color: '#0b0a0a', roughness: 1 }),
  wainscot: () => std('ugWainscot', { color: '#2a1a12', roughness: 0.5, metalness: 0.05 }),
  darkWood: () => std('ugDarkWood', { color: '#24150d', roughness: 0.45, metalness: 0.05 }),
  counterTop: () => std('ugCounterTop', { color: '#120b07', roughness: 0.25, metalness: 0.1 }),
  brass: () => std('ugBrass', { color: '#b08d57', roughness: 0.3, metalness: 0.85 }),
  leather: () => std('ugLeather', { color: '#3a1f14', roughness: 0.55 }),
  leatherDark: () => std('ugLeatherDark', { color: '#1d1412', roughness: 0.5 }),
  felt: () => std('ugFelt', { color: '#17603d', roughness: 0.95 }),
  feltBlue: () => std('ugFeltBlue', { color: '#1d4a70', roughness: 0.95 }),
  black: () => std('ugBlack', { color: '#0a0a0a', roughness: 0.6 }),
  steel: () => std('ugSteel', { color: '#3a3b3d', roughness: 0.4, metalness: 0.7 }),
  glow: () => std('ugGlow', { color: '#ffcf8a', emissive: '#ffb45a', emissiveIntensity: 1.6, roughness: 0.6 }),
  glowSoft: () => std('ugGlowSoft', { color: '#5a3a1a', emissive: '#ff9a3c', emissiveIntensity: 0.9, roughness: 0.8 }),
  glowRed: () => std('ugGlowRed', { color: '#3a0a0a', emissive: '#ff2a1a', emissiveIntensity: 1.1, roughness: 0.6 }),
  bottle: (i: number) => std('ugBottle' + (i % 5), { color: ['#5a2a0a', '#1f4a2a', '#6a4a12', '#2a2a5a', '#7a1a1a'][i % 5]!, emissive: ['#3a1806', '#0e2a14', '#4a2a06', '#141a3a', '#4a0a0a'][i % 5]!, emissiveIntensity: 0.6, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.88 }),
};

/** エレベーターのかご（歩けない床のうち、lift の付く物） */
const isCar = (f: UgFloor | undefined) => !!f && f.walk === false && f.id.startsWith('lift');

function floorMat(f: UgFloor): THREE.Material {
  if (isCar(f)) return M.darkWood();
  const g = grandFloorMat(f.area);
  if (g) return g;
  switch (f.area) {
    case 'hall':
    case 'lobby':
      return M.wood();
    case 'casino':
      return M.carpetRed();
    case 'mahjong':
      return M.carpetGreen();
    case 'lounge':
      return M.carpetDark();
    case 'slots':
      return M.carpetSlots();
    case 'chinchiro':
      return M.tatami();
    default:
      return M.stone();
  }
}

/** 壁のそばの床（少し外まで見る） */
function floorNear(x: number, z: number): UgFloor | undefined {
  return UG_MAP.floors.find((q) => x >= q.x0 - 0.2 && x <= q.x1 + 0.2 && z >= q.z0 - 0.2 && z <= q.z1 + 0.2);
}

/** 床の area の壁の素材（ホールとロビーはレンガ、チンチロの小部屋はふすま、ほかはコンクリート） */
function wallMatAt(x: number, z: number): THREE.Material {
  const f = floorNear(x, z);
  if (isCar(f)) return M.leather();
  const g = f ? grandWallMat(f.area, f.id === 'b2Hall') : null;
  if (g) return g;
  if (f?.area === 'chinchiro') return M.fusuma();
  return f && (f.area === 'hall' || f.area === 'lobby' || f.area === 'lounge') ? M.brick() : M.concrete();
}

type Rect = { x0: number; z0: number; x1: number; z1: number };

/** 長方形 a から b を除いた残り（最大 4 つの長方形） */
function subtractRect(a: Rect, b: Rect): Rect[] {
  if (b.x1 <= a.x0 || b.x0 >= a.x1 || b.z1 <= a.z0 || b.z0 >= a.z1) return [a];
  const out: Rect[] = [];
  if (b.z0 > a.z0) out.push({ x0: a.x0, z0: a.z0, x1: a.x1, z1: b.z0 });
  if (b.z1 < a.z1) out.push({ x0: a.x0, z0: b.z1, x1: a.x1, z1: a.z1 });
  const z0 = Math.max(a.z0, b.z0);
  const z1 = Math.min(a.z1, b.z1);
  if (b.x0 > a.x0) out.push({ x0: a.x0, z0, x1: b.x0, z1 });
  if (b.x1 < a.x1) out.push({ x0: b.x1, z0, x1: a.x1, z1 });
  return out.filter((r) => r.x1 - r.x0 > 0.01 && r.z1 - r.z0 > 0.01);
}

/** 床の重なる所を描かない順（部屋が先、通路はあと。先に置いた床の所はあとの床から切り取る） */
const FLOOR_ORDER = ['hall', 'casino', 'mahjong', 'market', 'lobby', 'lounge', 'slots', 'chinchiro'];

/** 部屋の形（床・天井・壁・間接照明の帯）を作る（地下 1 階は b1、地下 2 階は b2 へ） */
function buildShell(b1: GeoBuilder, b2: GeoBuilder): void {
  // 床どうしが同じ高さで重なると、ちらついて見える（オーナーの指摘 2026-12-02: 地下の床がバグって見える）。重なる所は 1 枚だけにする
  const floors = [...UG_MAP.floors].sort((p, q) => (FLOOR_ORDER.indexOf(p.id) + 99) % 99 - ((FLOOR_ORDER.indexOf(q.id) + 99) % 99));
  const placed: Rect[] = [];
  for (const f of floors) {
    const b = f.level === 2 ? b2 : b1;
    let pieces: Rect[] = [{ x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1 }];
    for (const p of placed) pieces = pieces.flatMap((r) => subtractRect(r, p));
    for (const r of pieces) {
      const w = r.x1 - r.x0;
      const d = r.z1 - r.z0;
      b.box(floorMat(f), w, 0.04, d, { x: (r.x0 + r.x1) / 2, y: -0.02, z: (r.z0 + r.z1) / 2, uv: f.area === 'grand' || f.area === 'vip' ? 1 : 1.6 });
      b.box(f.level === 2 ? G.ceiling() : M.ceiling(), w, 0.04, d, { x: (r.x0 + r.x1) / 2, y: f.h + 0.02, z: (r.z0 + r.z1) / 2 });
    }
    // エレベーターのかごの天井の明かり
    if (isCar(f)) b.box(M.glow(), (f.x1 - f.x0) * 0.6, 0.01, (f.z1 - f.z0) * 0.6, { x: (f.x0 + f.x1) / 2, y: f.h - 0.01, z: (f.z0 + f.z1) / 2 });
    placed.push({ x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1 });
  }
  const T = 0.2;
  const walkable = (x: number, z: number) => UG_MAP.floors.some((q) => q.walk !== false && x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1);
  for (const w0 of ugWalls()) {
    let wl = w0;
    // かご・通路（歩けない床）の横の壁は、開口の側の端を少し短くする（端の面が向こうの壁の面と重なってちらつかないように）
    if (floorNear((w0.x0 + w0.x1) / 2 + w0.nx * 0.3, (w0.z0 + w0.z1) / 2 + w0.nz * 0.3)?.walk === false) {
      const l0 = Math.hypot(w0.x1 - w0.x0, w0.z1 - w0.z0);
      const ux = (w0.x1 - w0.x0) / l0;
      const uz = (w0.z1 - w0.z0) / l0;
      const cut0 = walkable(w0.x0 - ux * 0.1 - w0.nx * 0.1, w0.z0 - uz * 0.1 - w0.nz * 0.1) ? 0.015 : 0;
      const cut1 = walkable(w0.x1 + ux * 0.1 - w0.nx * 0.1, w0.z1 + uz * 0.1 - w0.nz * 0.1) ? 0.015 : 0;
      wl = { ...w0, x0: w0.x0 + ux * cut0, z0: w0.z0 + uz * cut0, x1: w0.x1 - ux * cut1, z1: w0.z1 - uz * cut1 };
    }
    const len = Math.hypot(wl.x1 - wl.x0, wl.z1 - wl.z0);
    if (len < 0.05) continue;
    const b = ugLevelOf({ x: (wl.x0 + wl.x1) / 2, z: (wl.z0 + wl.z1) / 2 }) === 2 ? b2 : b1;
    const alongX = Math.abs(wl.z1 - wl.z0) < 1e-6;
    const cx = (wl.x0 + wl.x1) / 2 - wl.nx * (T / 2);
    const cz = (wl.z0 + wl.z1) / 2 - wl.nz * (T / 2);
    const mat = wallMatAt((wl.x0 + wl.x1) / 2 + wl.nx * 0.3, (wl.z0 + wl.z1) / 2 + wl.nz * 0.3);
    b.box(mat, alongX ? len : T, wl.h, alongX ? T : len, { x: cx, y: wl.h / 2, z: cz, uv: mat === M.fusuma() ? 1.8 : 1.4 });
    // エレベーターのかごの内張り（革）は飾りなし
    if (mat === M.leather()) continue;
    if (mat === M.fusuma()) {
      // 和室: 腰板の代わりに畳寄せ（黒い木）と、ふすまの上の長押（なげし）
      const jx = (wl.x0 + wl.x1) / 2 + wl.nx * 0.02;
      const jz = (wl.z0 + wl.z1) / 2 + wl.nz * 0.02;
      b.box(M.darkWood(), alongX ? len : 0.04, 0.05, alongX ? 0.04 : len, { x: jx, y: 0.025, z: jz });
      b.box(M.darkWood(), alongX ? len : 0.07, 0.09, alongX ? 0.07 : len, { x: jx, y: 1.9, z: jz });
      b.box(M.wainscot(), alongX ? len : 0.03, wl.h - 1.95, alongX ? 0.03 : len, { x: jx - wl.nx * 0.01, y: 1.95 + (wl.h - 1.95) / 2, z: jz - wl.nz * 0.01 });
      continue;
    }
    // 腰板（ダークウッド）と、天井の近くの間接照明の帯（上向きに光る細い棚）
    const ix = (wl.x0 + wl.x1) / 2 + wl.nx * 0.03;
    const iz = (wl.z0 + wl.z1) / 2 + wl.nz * 0.03;
    b.box(M.wainscot(), alongX ? len : 0.04, 0.95, alongX ? 0.04 : len, { x: ix, y: 0.475, z: iz });
    b.box(M.brass(), alongX ? len : 0.05, 0.02, alongX ? 0.05 : len, { x: ix + wl.nx * 0.01, y: 0.96, z: iz + wl.nz * 0.01 });
    if (len > 0.6) {
      const sx = (wl.x0 + wl.x1) / 2 + wl.nx * 0.09;
      const sz = (wl.z0 + wl.z1) / 2 + wl.nz * 0.09;
      b.box(M.darkWood(), alongX ? len : 0.16, 0.05, alongX ? 0.16 : len, { x: sx, y: wl.h - 0.42, z: sz });
      b.box(M.glowSoft(), alongX ? len - 0.1 : 0.03, 0.02, alongX ? 0.03 : len - 0.1, { x: sx + wl.nx * 0.06, y: wl.h - 0.385, z: sz + wl.nz * 0.06 });
    }
  }
  // 天井の高さが違う開口（隠しエレベーターのかご・地下 2 階のエレベーターのかご・VIP の通路）の上をふさぐ壁。
  // 高い側の壁と同じ仕上げで、面は境目にそろえる（扉の枠より上は見えないように）
  const fl = (id: string) => UG_MAP.floors.find((f) => f.id === id)!;
  const lift1 = fl('liftB1Car');
  const lift2 = fl('liftB2Car');
  const pass = fl('vipPass');
  /** 境目の線（x0,z0〜x1,z1）の上の y0〜y1 をふさぐ（面は 3mm だけ部屋の側。かごの天井の端と重ならないように）。n は部屋の側。上の端には壁と同じ間接照明の帯 */
  const patch = (b: GeoBuilder, x0: number, z0: number, x1: number, z1: number, nx: number, nz: number, y0: number, y1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const alongX = Math.abs(z1 - z0) < 1e-6;
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    b.box(wallMatAt(mx + nx * 0.3, mz + nz * 0.3), alongX ? len : 0.06, y1 - y0, alongX ? 0.06 : len, { x: mx - nx * 0.027, y: (y0 + y1) / 2, z: mz - nz * 0.027, uv: 1.4 });
    const sx = mx + nx * 0.09;
    const sz = mz + nz * 0.09;
    b.box(M.darkWood(), alongX ? len : 0.16, 0.05, alongX ? 0.16 : len, { x: sx, y: y1 - 0.42, z: sz });
    b.box(M.glowSoft(), alongX ? len : 0.03, 0.02, alongX ? 0.03 : len, { x: sx + nx * 0.06, y: y1 - 0.385, z: sz + nz * 0.06 });
  };
  patch(b1, lift1.x0, lift1.z0, lift1.x0, lift1.z1, -1, 0, 2.4, fl('market').h);
  patch(b2, lift2.x0, lift2.z1, lift2.x1, lift2.z1, 0, 1, 2.18, fl('b2Hall').h);
  patch(b2, pass.x0, pass.z0, pass.x1, pass.z0, 0, -1, 2.8, fl('grand').h);
  patch(b2, pass.x0, pass.z1, pass.x1, pass.z1, 0, 1, 2.76, fl('vip').h);
}

/** 中央の地下バー（島形のカウンター・奥の酒棚・スツール・ペンダントライト） */
function buildBar(b: GeoBuilder): void {
  const c = UG_MAP.bar.counter;
  const H = 1.08;
  const T = UG_MAP.bar.counterT;
  const cx = (c.x0 + c.x1) / 2;
  const cz = (c.z0 + c.z1) / 2;
  const w = c.x1 - c.x0;
  const d = c.z1 - c.z0;
  // 4 辺のカウンター（腰はダークウッド、天板は黒い石、縁は真ちゅう）
  for (const [x, z, ww, dd] of [
    [cx, c.z0 + T / 2, w, T],
    [cx, c.z1 - T / 2, w, T],
    [c.x0 + T / 2, cz, T, d - 2 * T],
    [c.x1 - T / 2, cz, T, d - 2 * T],
  ] as const) {
    b.box(M.darkWood(), ww, H - 0.05, dd, { x, y: (H - 0.05) / 2, z });
    b.box(M.counterTop(), ww + 0.12, 0.05, dd + 0.12, { x, y: H - 0.025, z });
  }
  b.box(M.brass(), w + 0.14, 0.04, 0.04, { x: cx, y: 0.18, z: c.z0 - 0.08 });
  b.box(M.brass(), w + 0.14, 0.04, 0.04, { x: cx, y: 0.18, z: c.z1 + 0.08 });
  b.box(M.brass(), 0.04, 0.04, d + 0.14, { x: c.x0 - 0.08, y: 0.18, z: cz });
  b.box(M.brass(), 0.04, 0.04, d + 0.14, { x: c.x1 + 0.08, y: 0.18, z: cz });
  // 中の酒棚（背の高い島。光る棚に瓶が並ぶ）
  const sh = UG_MAP.bar.shelf;
  const sw = sh.x1 - sh.x0;
  const sd = sh.z1 - sh.z0;
  b.box(M.darkWood(), sw, 2.6, sd, { x: cx, y: 1.3, z: cz });
  for (let k = 0; k < 3; k++) {
    const y = 1.2 + k * 0.45;
    for (const side of [-1, 1]) {
      b.box(M.glow(), 0.03, 0.02, sd - 0.1, { x: cx + side * (sw / 2 + 0.02), y: y - 0.02, z: cz });
      for (let i = 0; i < 8; i++) {
        const z = cz - sd / 2 + 0.15 + (i * (sd - 0.3)) / 7;
        b.cyl(M.bottle(i + k * 3 + (side > 0 ? 1 : 0)), 0.035, 0.04, 0.3, 8, { x: cx + side * (sw / 2 + 0.08), y: y + 0.15, z });
      }
    }
    for (const side of [-1, 1]) {
      b.box(M.glow(), sw - 0.1, 0.02, 0.03, { x: cx, y: y - 0.02, z: cz + side * (sd / 2 + 0.02) });
      for (let i = 0; i < 6; i++) {
        const x = cx - sw / 2 + 0.15 + (i * (sw - 0.3)) / 5;
        b.cyl(M.bottle(i + k * 2 + (side > 0 ? 2 : 0)), 0.035, 0.04, 0.3, 8, { x, y: y + 0.15, z: cz + side * (sd / 2 + 0.08) });
      }
    }
  }
  // スツール（カウンターの外周）
  const stool = (x: number, z: number) => {
    b.cyl(M.steel(), 0.03, 0.03, 0.7, 8, { x, y: 0.35, z });
    b.cyl(M.steel(), 0.2, 0.2, 0.02, 14, { x, y: 0.01, z });
    b.cyl(M.leather(), 0.2, 0.18, 0.08, 14, { x, y: 0.74, z });
  };
  for (let i = 0; i < 6; i++) {
    const x = c.x0 + 0.5 + (i * (w - 1)) / 5;
    stool(x, c.z0 - 0.45);
    stool(x, c.z1 + 0.45);
  }
  for (let i = 0; i < 4; i++) {
    const z = c.z0 + 0.8 + (i * (d - 1.6)) / 3;
    stool(c.x0 - 0.45, z);
    stool(c.x1 + 0.45, z);
  }
  // ペンダントライト（カウンターの上に一列）。まん中の 2 つは外す（大当たりの大型モニターの前をあける。統合カジノ G3）
  for (let i = 0; i < 5; i++) {
    if (i === 2) continue;
    const x = c.x0 + 0.6 + (i * (w - 1.2)) / 4;
    for (const z of [c.z0 + 0.25, c.z1 - 0.25]) {
      b.cyl(M.black(), 0.006, 0.006, 1.4, 4, { x, y: 4.6 - 0.7, z });
      b.cyl(M.brass(), 0.05, 0.16, 0.18, 14, { x, y: 4.6 - 1.45, z });
      b.cyl(M.glow(), 0.13, 0.13, 0.01, 14, { x, y: 4.6 - 1.545, z });
    }
  }
}

/** 地下 1 階のバーの上の大型モニター（統合カジノ G3。天井から 4 本の棒でつるした 4 面の箱。ペンダントライトの 2 列の間） */
const BAR_MON = { y: 3.62, w: 2.2, h: 1.02 };

function buildBarMonitor(b: GeoBuilder): void {
  const { x, z } = UG_MAP.bar.center;
  const { y, w, h } = BAR_MON;
  b.box(M.black(), w - 0.02, h + 0.1, w - 0.02, { x, y, z });
  b.box(M.brass(), w + 0.06, 0.04, w + 0.06, { x, y: y + h / 2 + 0.05, z });
  b.box(M.brass(), w + 0.06, 0.04, w + 0.06, { x, y: y - h / 2 - 0.05, z });
  const top = y + h / 2 + 0.07;
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const)
    b.cyl(M.brass(), 0.014, 0.014, 4.6 - top, 6, { x: x + sx * w * 0.36, y: top, z: z + sz * w * 0.36 });
}

/** 大当たりの板を貼る面（光に左右されない） */
function boardMesh(board: BigWinBoard, w: number, h: number): THREE.Mesh {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: board.tex }));
}

/** ホールの柱（黒いコンクリートに真ちゅうの壁付け灯） */
function buildPillars(b: GeoBuilder): void {
  for (const o of UG_MAP.obstacles) {
    const w = o.x1 - o.x0;
    const d = o.z1 - o.z0;
    if (Math.abs(w - 0.7) > 1e-3 || Math.abs(d - 0.7) > 1e-3) continue;
    const x = (o.x0 + o.x1) / 2;
    const z = (o.z0 + o.z1) / 2;
    b.box(M.concrete(), w, 4.6, d, { x, y: 2.3, z, uv: 1.2 });
    b.box(M.wainscot(), w + 0.04, 0.95, d + 0.04, { x, y: 0.475, z });
    for (const [nx, nz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      b.box(M.brass(), nx ? 0.04 : 0.16, 0.3, nz ? 0.04 : 0.16, { x: x + nx * (w / 2 + 0.03), y: 2.1, z: z + nz * (d / 2 + 0.03) });
      b.box(M.glow(), nx ? 0.03 : 0.12, 0.22, nz ? 0.03 : 0.12, { x: x + nx * (w / 2 + 0.06), y: 2.1, z: z + nz * (d / 2 + 0.06) });
    }
  }
}

/** 休憩・交流スペース（L 字の革のソファ・低いテーブル・フロアランプ） */
function buildLounge(b: GeoBuilder): void {
  const sofa = (x0: number, z0: number, x1: number, z1: number, backSide: 'z0' | 'x1') => {
    const w = x1 - x0;
    const d = z1 - z0;
    b.box(M.leatherDark(), w, 0.42, d, { x: (x0 + x1) / 2, y: 0.21, z: (z0 + z1) / 2 });
    if (backSide === 'z0') b.box(M.leatherDark(), w, 0.5, 0.22, { x: (x0 + x1) / 2, y: 0.67, z: z0 + 0.11 });
    else b.box(M.leatherDark(), 0.22, 0.5, d, { x: x1 - 0.11, y: 0.67, z: (z0 + z1) / 2 });
    b.box(M.leather(), backSide === 'z0' ? w - 0.1 : w - 0.3, 0.08, backSide === 'z0' ? d - 0.3 : d - 0.1, { x: (x0 + x1) / 2 - (backSide === 'x1' ? 0.1 : 0), y: 0.46, z: (z0 + z1) / 2 + (backSide === 'z0' ? 0.1 : 0) });
  };
  sofa(4, -5.6, 9.6, -4.7, 'z0');
  sofa(8.7, -4.7, 9.6, -1.2, 'x1');
  b.box(M.counterTop(), 2, 0.04, 1.3, { x: 6.6, y: 0.42, z: -3.25 });
  b.box(M.darkWood(), 1.8, 0.38, 1.1, { x: 6.6, y: 0.2, z: -3.25 });
  // グラスと灰皿
  b.cyl(M.bottle(3), 0.03, 0.03, 0.1, 8, { x: 6.2, y: 0.49, z: -3.4 });
  b.cyl(M.bottle(0), 0.03, 0.03, 0.1, 8, { x: 7.0, y: 0.49, z: -3.1 });
  // フロアランプ
  for (const [x, z] of [
    [4.4, -4.2],
    [9.2, -0.7],
  ] as const) {
    b.cyl(M.brass(), 0.015, 0.015, 1.5, 6, { x, y: 0.75, z });
    b.cyl(M.glowSoft(), 0.12, 0.2, 0.3, 12, { x, y: 1.6, z });
  }
}

/** 椅子（革張りの肘掛け椅子。卓に向く） */
function chair(b: GeoBuilder, p: Vec2, faceTo: Vec2): void {
  const yaw = Math.atan2(faceTo.x - p.x, faceTo.z - p.z);
  const bx = -Math.sin(yaw);
  const bz = -Math.cos(yaw);
  b.box(M.leather(), 0.5, 0.45, 0.5, { x: p.x, y: 0.225, z: p.z, ry: yaw });
  b.box(M.leather(), 0.5, 0.5, 0.1, { x: p.x + bx * 0.22, y: 0.7, z: p.z + bz * 0.22, ry: yaw });
}

/** チンチロの座卓（低い卓・4 本の脚・まん中の丼）と座布団・裸電球 */
function buildZataku(b: GeoBuilder, t: UgTableDef): void {
  const H = 0.33;
  b.box(M.zataku(), t.w, 0.045, t.d, { x: t.pos.x, y: H - 0.0225, z: t.pos.z });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(M.zataku(), 0.07, H - 0.045, 0.07, { x: t.pos.x + sx * (t.w / 2 - 0.09), y: (H - 0.045) / 2, z: t.pos.z + sz * (t.d / 2 - 0.09) });
  // 丼（白い器に赤い帯）
  b.cyl(M.ceramic(), 0.15, 0.065, 0.12, 20, { x: t.pos.x, y: H, z: t.pos.z });
  b.cyl(M.bowlRed(), 0.152, 0.148, 0.022, 20, { x: t.pos.x, y: H + 0.085, z: t.pos.z, open: true });
  // 座布団（子は臙脂、親は紺）
  for (const s of t.seats) b.box(M.zabuton(), 0.55, 0.08, 0.55, { x: s.x, y: 0.04, z: s.z, ry: Math.atan2(t.pos.x - s.x, t.pos.z - s.z) });
  if (t.dealer) b.box(M.zabutonDealer(), 0.6, 0.09, 0.6, { x: t.dealer.x, y: 0.045, z: t.dealer.z });
  // 裸電球（天井から 1 本のコードで下がる）
  const ceil = UG_MAP.floors.find((f) => f.area === 'chinchiro')?.h ?? 2.9;
  b.cyl(M.black(), 0.005, 0.005, ceil - 1.55, 4, { x: t.pos.x, y: 1.55, z: t.pos.z });
  b.cyl(M.brass(), 0.022, 0.022, 0.05, 8, { x: t.pos.x, y: 1.5, z: t.pos.z });
  b.add(M.bulb(), new THREE.SphereGeometry(0.05, 12, 9), { x: t.pos.x, y: 1.46, z: t.pos.z });
}

/** カジノと麻雀の台 */
function buildTables(b: GeoBuilder): void {
  for (const t of UG_MAP.tables) {
    // スロットの台は slot-scene.ts（画面が動くので別に作る）。地下 2 階の台は grand-scene.ts（高級カジノの素材で作る）
    if (t.game === 'slot' || ugLevelOf(t.pos) === 2) continue;
    if (t.game === 'chinchiro') {
      buildZataku(b, t);
      continue;
    }
    if (t.game === 'mahjong') {
      // 全自動卓（緑の羅紗・黒い縁・真ちゅうの角）
      b.box(M.black(), t.w, 0.7, t.d, { x: t.pos.x, y: 0.35, z: t.pos.z });
      b.box(M.felt(), t.w - 0.12, 0.02, t.d - 0.12, { x: t.pos.x, y: 0.71, z: t.pos.z });
      b.box(M.black(), 0.32, 0.03, 0.32, { x: t.pos.x, y: 0.73, z: t.pos.z });
      for (const s of t.seats) chair(b, s, t.pos);
      // 卓の上の吊り灯（四角い傘）
      b.cyl(M.black(), 0.006, 0.006, 1.6, 4, { x: t.pos.x, y: 3.6 - 0.8, z: t.pos.z });
      b.box(M.darkWood(), 0.9, 0.12, 0.9, { x: t.pos.x, y: 3.6 - 1.66, z: t.pos.z });
      b.box(M.glow(), 0.8, 0.01, 0.8, { x: t.pos.x, y: 3.6 - 1.725, z: t.pos.z });
      continue;
    }
    const side = Math.abs(Math.sin(t.yaw)) > 0.5;
    if (t.game === 'blackjack') {
      // 半円の台（平らな側がディーラー）。脚は黒、縁は革、天板は緑の羅紗
      const g = new THREE.CylinderGeometry(t.w / 2, t.w / 2, 0.06, 28, 1, false, 0, Math.PI);
      const base = new THREE.CylinderGeometry(t.w / 2 - 0.05, t.w / 2 - 0.05, 0.08, 28, 1, false, 0, Math.PI);
      const ry = t.yaw + Math.PI / 2;
      // 半円の中心は台の中心より少しディーラー寄り
      const dx = Math.sin(t.yaw) * (t.d / 2 - 0.05);
      const dz = Math.cos(t.yaw) * (t.d / 2 - 0.05);
      b.add(M.leather(), base, { x: t.pos.x + dx, y: 0.76, z: t.pos.z + dz, ry });
      b.add(t.id === 'bj2' ? M.feltBlue() : M.felt(), g, { x: t.pos.x + dx, y: 0.82, z: t.pos.z + dz, ry });
      b.box(M.black(), side ? 0.8 : 1.6, 0.72, side ? 1.6 : 0.8, { x: t.pos.x + dx * 0.3, y: 0.36, z: t.pos.z + dz * 0.3 });
      // カードの靴（シュー）とチップの台
      b.box(M.black(), 0.18, 0.1, 0.12, { x: t.pos.x + dx * 0.9 + (side ? 0 : 0.5), y: 0.9, z: t.pos.z + dz * 0.9 + (side ? 0.5 : 0) });
      b.box(M.brass(), side ? 0.15 : 0.5, 0.04, side ? 0.5 : 0.15, { x: t.pos.x + dx * 0.85, y: 0.87, z: t.pos.z + dz * 0.85 });
    } else {
      // 楕円の台（ポーカー）
      const rx = side ? t.d : t.w;
      const rz = side ? t.w : t.d;
      const sc = new THREE.Matrix4().makeScale(rx, 1, rz);
      const rail = new THREE.CylinderGeometry(0.5, 0.5, 0.1, 32).applyMatrix4(sc);
      const felt = new THREE.CylinderGeometry(0.46, 0.46, 0.02, 32).applyMatrix4(new THREE.Matrix4().makeScale(rx, 1, rz));
      b.add(M.leather(), rail, { x: t.pos.x, y: 0.78, z: t.pos.z });
      b.add(M.felt(), felt, { x: t.pos.x, y: 0.835, z: t.pos.z });
      b.box(M.black(), rx * 0.5, 0.74, rz * 0.5, { x: t.pos.x, y: 0.37, z: t.pos.z });
    }
    for (const s of t.seats) chair(b, s, t.pos);
    // 台の上の吊り灯（細長い傘）
    b.cyl(M.black(), 0.006, 0.006, 1.6, 4, { x: t.pos.x, y: 4.2 - 0.8, z: t.pos.z });
    b.box(M.darkWood(), side ? 0.5 : 1.6, 0.12, side ? 1.6 : 0.5, { x: t.pos.x, y: 4.2 - 1.66, z: t.pos.z });
    b.box(M.glow(), side ? 0.42 : 1.5, 0.01, side ? 1.5 : 0.42, { x: t.pos.x, y: 4.2 - 1.725, z: t.pos.z });
  }
}

/** 闇取引所（カウンター・両側の棚・奥の壁の武器・赤い明かり）。東の棚のまん中は隠しエレベーターの扉（下へ沈んで開く）を返す */
function buildMarket(b: GeoBuilder, group: THREE.Group): THREE.Group {
  const c = UG_MAP.market.counter;
  const cx = (c.x0 + c.x1) / 2;
  const cz = (c.z0 + c.z1) / 2;
  b.box(M.darkWood(), c.x1 - c.x0, 1.0, c.z1 - c.z0, { x: cx, y: 0.5, z: cz });
  b.box(M.counterTop(), c.x1 - c.x0 + 0.1, 0.05, c.z1 - c.z0 + 0.1, { x: cx, y: 1.02, z: cz });
  // 両側の棚（奥の板・棚板・柱の組み棚に木箱が積んである）。東の棚のまん中は隠しエレベーターの扉なので別に作る
  const hd = UG_MAP.hidden;
  const D = 0.8;
  /** 組み棚の 1 区画。x は棚の中心、sx は壁の側（+1: 東の壁）。z0〜z1 の長さ。dz はグループの中の位置に直すため */
  const unit = (bb: GeoBuilder, x: number, sx: number, z0: number, z1: number, dz = 0) => {
    const zc = (z0 + z1) / 2 - dz;
    bb.box(M.darkWood(), 0.05, 2.4, z1 - z0, { x: x + sx * (D / 2 - 0.025), y: 1.2, z: zc });
    for (const y of [0.05, 0.8, 1.55, 2.375]) bb.box(M.darkWood(), D, 0.05, z1 - z0, { x, y, z: zc });
    for (const ez of [z0 + 0.03, z1 - 0.03]) bb.box(M.darkWood(), D, 2.4, 0.06, { x, y: 1.2, z: ez - dz });
  };
  const crates = (bb: GeoBuilder, x: number, sx: number, zs: number[], dz = 0) => {
    for (const z of zs) for (let k = 0; k < 3; k++) bb.box(M.wainscot(), 0.6, 0.45, 0.8, { x: x - sx * 0.05, y: 0.3 + k * 0.75, z: z - dz });
  };
  const all = [0, 1, 2, 3, 4, 5].map((i) => 29.6 + i * 0.95);
  unit(b, -6.6, -1, 29, 32);
  unit(b, -6.6, -1, 32, 35);
  crates(b, -6.6, -1, all);
  unit(b, 6.6, 1, 29, hd.z0);
  unit(b, 6.6, 1, hd.z1, 35);
  crates(b, 6.6, 1, all.filter((z) => z < hd.z0 || z > hd.z1));
  // 隠しエレベーターの扉（ほかと同じ組み棚に見える。柱の真ちゅうの小さな板と赤い灯だけが目印）
  const door = new THREE.Group();
  const db = new GeoBuilder();
  const dzc = (hd.z0 + hd.z1) / 2;
  const half = (hd.z1 - hd.z0) / 2;
  unit(db, 0, 1, hd.z0 + 0.01, hd.z1 - 0.01, dzc);
  crates(db, 0, 1, all.filter((z) => z > hd.z0 && z < hd.z1), dzc);
  db.box(M.brass(), 0.012, 0.14, 0.05, { x: -D / 2 - 0.006, y: 1.25, z: half - 0.04 });
  db.add(M.glowRed(), new THREE.SphereGeometry(0.012, 8, 6), { x: -D / 2 - 0.014, y: 1.36, z: half - 0.04 });
  door.add(meshesFromMerged(db.merged()));
  door.position.set(6.6, 0, dzc);
  group.add(door);
  // 奥の壁の武器の板（暗い板に武器を掛ける）と赤い明かり
  b.box(M.black(), 6, 2.2, 0.06, { x: 0, y: 1.6, z: 35.9 });
  b.box(M.glowRed(), 6, 0.03, 0.04, { x: 0, y: 2.72, z: 35.85 });
  const ids = ['katana', 'knife', 'bat', 'pipe', 'pistol', 'shotgun', 'bomb'];
  ids.forEach((id, i) => {
    const m = createWeapon(id);
    m.position.set(-2.4 + i * 0.8, id === 'bomb' ? 1.0 : 1.7, 35.8);
    m.rotation.order = 'YXZ';
    m.rotation.set(id === 'bomb' ? 0 : Math.PI / 2, 0, 0);
    group.add(m);
  });
  // 吊り灯（裸電球）
  for (const x of [-2.5, 0, 2.5]) {
    b.cyl(M.black(), 0.006, 0.006, 1.2, 4, { x, y: 3.4 - 0.6, z: 33.8 });
    b.add(M.glow(), new THREE.SphereGeometry(0.07, 10, 8), { x, y: 3.4 - 1.25, z: 33.8 });
  }
  return door;
}

/** エレベーター（南の壁。扉は +z を向く）。interior: かごの中も作る（かごが床として地図にあるときは buildShell が作る） */
function buildElevator(b: GeoBuilder, car: UgRect = UG_MAP.elevator.car, interior = true): { leafL: THREE.Group; leafR: THREE.Group } & { group: THREE.Group } {
  const zDoor = car.z1;
  const cxm = (car.x0 + car.x1) / 2;
  const W = 1.1;
  const H = 2.1;
  // 枠
  b.box(M.brass(), 0.08, H + 0.08, 0.08, { x: cxm - W / 2 - 0.04, y: (H + 0.08) / 2, z: zDoor + 0.02 });
  b.box(M.brass(), 0.08, H + 0.08, 0.08, { x: cxm + W / 2 + 0.04, y: (H + 0.08) / 2, z: zDoor + 0.02 });
  b.box(M.brass(), W + 0.16, 0.08, 0.08, { x: cxm, y: H + 0.04, z: zDoor + 0.02 });
  b.box(M.glowRed(), 0.3, 0.06, 0.02, { x: cxm, y: H + 0.22, z: zDoor + 0.04 });
  // 呼び出しボタン
  b.box(M.brass(), 0.1, 0.22, 0.02, { x: cxm + W / 2 + 0.3, y: 1.15, z: zDoor + 0.02 });
  b.cyl(M.glow(), 0.018, 0.018, 0.012, 12, { x: cxm + W / 2 + 0.3, y: 1.15, z: zDoor + 0.035, rx: Math.PI / 2 });
  // かご（扉の開いた奥。地上と同じ内装）
  if (interior) {
    const cw = car.x1 - car.x0;
    const cd = car.z1 - car.z0;
    b.box(M.darkWood(), cw, 0.03, cd, { x: cxm, y: 0.015, z: (car.z0 + car.z1) / 2 });
    b.box(M.leather(), cw, H + 0.2, 0.03, { x: cxm, y: (H + 0.2) / 2, z: car.z0 });
    for (const sx of [-1, 1]) b.box(M.leather(), 0.03, H + 0.2, cd, { x: cxm + (sx * cw) / 2, y: (H + 0.2) / 2, z: (car.z0 + car.z1) / 2 });
    b.box(M.glow(), cw * 0.6, 0.01, cd * 0.6, { x: cxm, y: H + 0.19, z: (car.z0 + car.z1) / 2 });
    b.box(M.ceiling(), cw, 0.03, cd, { x: cxm, y: H + 0.2, z: (car.z0 + car.z1) / 2 });
  }
  const group = new THREE.Group();
  const leaf = (sx: number) => {
    const g = new THREE.Group();
    const lb = new GeoBuilder();
    lb.box(M.steel(), W / 2, H, 0.04, { x: (sx * W) / 4, y: H / 2 });
    g.add(meshesFromMerged(lb.merged()));
    g.position.set(cxm, 0, zDoor - 0.03);
    group.add(g);
    return g;
  };
  return { leafL: leaf(-1), leafR: leaf(1), group };
}

interface CharEntry {
  pid: string;
  model: CharacterModel;
  shown: THREE.Vector3;
  target: THREE.Vector3;
  yaw: number;
  mv: boolean;
  g: UgGesture | null;
  /** VIP のラウンジの席（座っていなければ -1） */
  lounge: number;
  /** 地下のバー（2026-12-24）: 最後に受け取った様子と、覚める・起き上がる時刻（画面の時計の秒）、手のグラス */
  view: UgMemberView | null;
  soberAt: number;
  downAt: number;
  glass: string | null;
  /** 飲んでいる途中（残りの秒数）と、そのときのグラス */
  sip: number;
  sipGlass: string | null;
  /** カクテルを作っている途中（シェイカーを振る姿） */
  making: boolean;
  /** 0 = 立っている、1 = 床に倒れている */
  fall: number;
  zzz: THREE.Sprite | null;
}

/** 点光源の置き場所（階ごと 6 個。x, y, z, 色, 強さ, 届く距離） */
const LIGHTS: Record<UgLevel, (readonly [number, number, number, string, number, number])[]> = {
  1: [
    [0, 3.4, 10, '#ffb866', 30, 18],
    [18.5, 3.0, 10, '#ffc27a', 22, 13],
    [27.5, 3.0, 10, '#ffc27a', 22, 13],
    [-21, 2.9, 10, '#ffd49a', 22, 13],
    [0, 2.7, 32, '#ff8a5a', 28, 13],
    [3, 2.6, -2.5, '#ffb070', 14, 10],
  ],
  // 地下 2 階: シャンデリアの下 2 つ・東西の壁ぞい・VIP・エレベーターホール
  2: [
    [0, 4.6, 110.5, '#ffe2b0', 42, 20],
    [0, 4.6, 122.5, '#ffe2b0', 42, 20],
    [-10.5, 4.2, 116.5, '#ffd49a', 26, 15],
    [10.5, 4.2, 113.5, '#ffd49a', 26, 15],
    [0, 3.6, 134, '#ffb27a', 30, 14],
    [0, 3.2, 103, '#ffdcae', 18, 10],
  ],
};

/** VIP の部屋にいる間の点光源（統合カジノ G9: まん中のシャンデリア・ルーレット・BJ・ポーカー・ラウンジ・シャンパンバー） */
const VIP_LIGHTS: (readonly [number, number, number, string, number, number])[] = (() => {
  const V = UG_MAP.floors.find((f) => f.id === 'vip')!.z0;
  const at = (id: string) => UG_MAP.tables.find((t) => t.id === id)!.pos;
  return [
    [0, 3.7, V + 7, '#ffe2b0', 30, 14],
    [at('vrl1').x, 3.3, at('vrl1').z, '#ffd9a0', 20, 8],
    [at('vbj1').x, 3.3, at('vbj1').z, '#ffd9a0', 20, 8],
    [at('vpk1').x, 3.3, at('vpk1').z, '#ffd9a0', 22, 9],
    [-9.4, 3.2, V + 6.8, '#ffb27a', 22, 10],
    [-10.3, 3.0, V + 12.2, '#ffc890', 14, 7],
  ] as const;
})();

/** VIP の客の見た目（統合修正 v2.0 VIP-004。闇商人は闇取引所の商人と同じ服） */
const GUEST_LOOK = { tycoon: 'tycoon', socialite: 'socialite', investor: 'investor', executive: 'executive', detective: 'detective', broker: 'merchant', demon: 'demon' } as const;

const GESTURE_ACT: Record<UgGesture, CharacterAct | null> = { greet: 'bow', wave: 'wave', clap: 'clap', yes: 'nod', no: 'shake', sit: null };

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return Math.abs(h);
}

export class UgScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(72, 1, 0.05, 80);
  private members = new Map<string, CharEntry>();
  private npcs: { def: UgNpcDef; model: CharacterModel }[] = [];
  /** VIP の専属ディーラーの挨拶・拍手と、ラウンジのウェイター（統合カジノ G9） */
  readonly vip = new VipLife();
  /** 今の点光源の置き場所（階ごと。地下 2 階は VIP の部屋の中だけ別） */
  private lightSet: UgLevel | 'vip' = 1;
  /** 自分の pid（ラウンジでウェイターから受け取ったグラスを、一人称の視点の右下に出す） */
  private myId = '';
  private leafL: THREE.Group;
  private leafR: THREE.Group;
  private slide = 0;
  /** エレベーターの扉を開けておく（降りた直後・乗るとき） */
  elevatorOpen = false;
  private bob = 0;
  private viewW = 0;
  private viewH = 0;
  /** スロットコーナー（台の画面・ジャックポットの演出） */
  readonly slots = new SlotCorner();
  /** ルーレットのホイール（地下 2 階。台の様子に合わせて玉を回す） */
  readonly roulette = new RouletteCorner();
  readonly baccarat = new BaccaratCorner();
  readonly sicbo = new SicboCorner();
  /** クラップスの台（統合カジノ G8。サイコロ・パック） */
  readonly craps = new CrapsCorner();
  readonly pitfall = new PitfallCorner();
  /** SELECTION POKER の台（2026-12-22。台・札・チップ・勝ち方の印） */
  readonly selection = new SelectionCorner();
  /** ニム零式の台（2026-12-23。八角の台・合計の表示・札・チップ） */
  readonly nim = new NimCorner();
  readonly showcase = new BarShowcase();
  private hemi: THREE.HemisphereLight;
  /** 階ごとの物（今いる階だけ描く。iPhone の重さ） */
  private levels: Record<UgLevel, THREE.Group> = { 1: new THREE.Group(), 2: new THREE.Group() };
  private level: UgLevel = 1;
  /** 点光源（6 個。階を移ると置き場所を変える。数を変えるとシェーダーを作り直すので、数は変えない） */
  private lights: THREE.PointLight[] = [];
  /** 階を移る扉を開けておく（乗るとき・着いたとき）。liftB1 = 棚の扉、liftB2 = 地下 2 階のエレベーター、vipIn = VIP の外の扉、vipOut = 中の扉 */
  readonly doors: Record<UgGateId, boolean> = { liftB1: false, liftB2: false, vipIn: false, vipOut: false };
  private doorT: Record<UgGateId, number> = { liftB1: 0, liftB2: 0, vipIn: 0, vipOut: 0 };
  private hidden: THREE.Group;
  private b2LeafL: THREE.Group;
  private b2LeafR: THREE.Group;
  private vipOuter: { g: THREE.Group; sign: number }[];
  private vipInner: { g: THREE.Group; sign: number }[];
  /** 大当たりの大型モニター（統合カジノ G3）。1 = 地下 1 階のバーの上、2 = 高級カジノの北の壁 */
  private boards: Record<UgLevel, BigWinBoard>;
  /** 地下 1 階のモニターの場所の言い方（地下 2 階を知らない人にはぼかす。UgMode が決める） */
  placeB1: (w: BigWin) => string = (w) => bigWinPlace(w, false);
  /** 高級カジノのシャンデリアが光る残りの秒数 */
  private bwGlow = 0;
  private time = 0;
  /** 自分の酔いの様子（強さ・倒れている・まぶた。地下の画面が毎フレーム入れる） */
  drunk = { power: 0, down: 0, lid: 0, falling: false };
  /** 目線のゆれの大きさ（端末の「視差効果を減らす」では小さく） */
  motion = 1;
  private fx: DrunkFx;
  private jolt = 0;
  private glass: { look: string; left: number } | null = null;
  private fpShown: { look: string; left: number } | null = null;
  private fpKey = '';
  private fpGlass: THREE.Object3D | null = null;
  private sipT = 0;
  private mixing: { model: CharacterModel; left: number } | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.fx = new DrunkFx(renderer);
    this.camera.rotation.order = 'YXZ';
    // 一人称の手もとの物（シャンパンのグラス）をカメラの子にするため、カメラも場面に入れる
    this.scene.add(this.camera);
    this.scene.background = new THREE.Color('#050404');
    this.scene.fog = new THREE.Fog('#050404', 18, 52);
    const b = new GeoBuilder();
    const b2 = new GeoBuilder();
    buildShell(b, b2);
    buildBar(b);
    buildPillars(b);
    buildLounge(b);
    buildTables(b);
    buildBarMonitor(b);
    const extra = new THREE.Group();
    this.hidden = buildMarket(b, extra);
    const el = buildElevator(b);
    this.leafL = el.leafL;
    this.leafR = el.leafR;
    const L1 = this.levels[1];
    L1.add(meshesFromMerged(b.merged()));
    L1.add(extra);
    L1.add(el.group);
    L1.add(this.slots.groups[1]);
    // 地下 2 階（高級カジノ・VIP）
    const L2 = this.levels[2];
    const grand = buildGrand(b2);
    buildVipRoom(b2);
    const car2 = UG_MAP.floors.find((f) => f.id === 'liftB2Car')!;
    const el2 = buildElevator(b2, car2, false);
    this.b2LeafL = el2.leafL;
    this.b2LeafR = el2.leafR;
    this.vipOuter = grand.vipOuter;
    this.vipInner = grand.vipInner;
    L2.add(meshesFromMerged(b2.merged()));
    L2.add(grand.group);
    L2.add(el2.group);
    L2.add(this.slots.groups[2]);
    L2.add(this.roulette.group);
    L2.add(this.baccarat.group);
    L2.add(this.sicbo.group);
    L2.add(this.craps.group);
    L2.add(this.pitfall.group);
    L2.add(this.selection.group);
    L2.add(this.nim.group);
    // 大当たりの大型モニター（統合カジノ G3）
    const mon = UG_MAP.grand.monitor;
    this.boards = {
      1: new BigWinBoard({ title: 'JIRO CASINO', sub: 'BIG WIN ¥1億〜', w: 768, h: 360, place: (w) => this.placeB1(w) }),
      2: new BigWinBoard({ title: 'JIRO GRAND CASINO', sub: 'BIG WIN ¥1億〜 ・ MEGA WIN ¥10億〜 ・ JACKPOT ¥100億〜', w: 1024, h: 296, place: (w) => bigWinPlace(w, true) }),
    };
    const gm = boardMesh(this.boards[2], mon.w, mon.h);
    gm.position.set(mon.x, mon.y, mon.z - 0.125);
    gm.rotation.y = Math.PI;
    L2.add(gm);
    const bc = UG_MAP.bar.center;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const m = boardMesh(this.boards[1], BAR_MON.w - 0.1, BAR_MON.h - 0.04);
      m.position.set(bc.x + Math.sin(a) * (BAR_MON.w / 2 + 0.002), BAR_MON.y, bc.z + Math.cos(a) * (BAR_MON.w / 2 + 0.002));
      m.rotation.y = a;
      L1.add(m);
    }
    // バーの展示（作品が届いたら並ぶ）
    L1.add(this.showcase.group);
    this.scene.add(L1, L2);
    // 明かり: 暖色の環境光と、少しの点光源（バー・カジノ・麻雀・闇取引所）
    this.hemi = new THREE.HemisphereLight('#ffd6a8', '#3a2418', 1.35);
    this.scene.add(this.hemi);
    this.scene.add(new THREE.AmbientLight('#ffe2c0', 0.35));
    // 点光源は 6 個まで（iPhone の重さ）。暖色で、場所ごとに 1 つ。階を移ると置き場所を変える
    for (let i = 0; i < LIGHTS[1].length; i++) {
      const l = new THREE.PointLight('#ffffff', 1, 10, 1.6);
      this.scene.add(l);
      this.lights.push(l);
    }
    // NPC（バーテンダー・ディーラー・商人・VIP の受付・VIP のウェイター）
    for (const def of UG_MAP.npcs) {
      // 高級カジノのディーラーはタキシード（統合カジノ G4）。VIP の専属ディーラーは白のジャケットで、名札は名前（G9）
      const host = def.role === 'dealer' ? UG_MAP.tables.find((t) => t.id === def.tableId && t.host) : undefined;
      const look = def.role === 'guest' && def.guest ? GUEST_LOOK[def.guest] : def.role === 'merchant' ? 'merchant' : host ? 'vip_dealer' : def.role === 'waiter' ? 'waiter' : def.role === 'dealer' && ugLevelOf(def.pos) === 2 ? 'croupier' : 'bartender';
      // 緑色の魔人（統合修正 v2.0 VIP-005）: ローブを着て立っているだけ（フードの影に光る目）
      const model = def.guest === 'demon' ? createDemon(hashId(def.id)).character : createCharacter({ kind: 'customer', seed: hashId(def.id), look, ...(host?.host ? { female: host.host.female } : {}) });
      model.setLabel(def.role === 'guest' ? def.name : def.role === 'merchant' ? '商人' : def.role === 'bartender' ? 'バーテンダー' : def.role === 'concierge' ? 'VIP 受付' : def.role === 'waiter' ? 'ウェイター' : host ? host.host!.name : null);
      if (host) this.vip.addHost(host, model);
      if (def.role === 'guest') this.vip.addGuest(def, model);
      if (def.role === 'waiter') {
        this.vip.setWaiter(model);
        this.levels[2].add(model.group);
        continue;
      }
      // チンチロの親は座布団に座る（座る形のまま床まで下げる。脚は卓と床に隠れる）
      model.group.position.set(def.pos.x, chinDealer(def) ? -0.34 : 0, def.pos.z);
      model.group.rotation.y = def.yaw;
      this.levels[ugLevelOf(def.pos)].add(model.group);
      this.npcs.push({ def, model });
    }
    this.applyLevel();
  }

  /** 最近の大当たり（入ったとき。大型モニターの一覧） */
  setBigWins(list: readonly BigWin[]): void {
    this.boards[1].setWins(list);
    this.boards[2].setWins(list);
  }

  /** 新しい大当たり: モニターに大きく出し、高級カジノのシャンデリアを光らせる */
  bigWin(w: BigWin): void {
    this.boards[1].push(w, this.time);
    this.boards[2].push(w, this.time);
    const sec = w.k === 'big' ? 4 : w.k === 'mega' ? 7 : w.k === 'jackpot' ? 10 : 6;
    this.bwGlow = Math.max(this.bwGlow, sec);
  }

  /** 今いる階（その階だけ描き、明かりをその階に置く） */
  setLevel(level: UgLevel): void {
    if (level === this.level) return;
    this.level = level;
    this.applyLevel();
  }

  private applyLevel(): void {
    const lv = this.level;
    this.levels[1].visible = lv === 1;
    this.levels[2].visible = lv === 2;
    this.placeLights(lv);
    (this.scene.fog as THREE.Fog).far = lv === 2 ? 62 : 52;
  }

  /** 点光源を置き直す（VIP の部屋は扉で仕切られているので、入ったら部屋の中の 6 か所に置く） */
  private placeLights(set: UgLevel | 'vip'): void {
    this.lightSet = set;
    (set === 'vip' ? VIP_LIGHTS : LIGHTS[set]).forEach(([x, y, z, color, intensity, dist], i) => {
      const l = this.lights[i]!;
      l.position.set(x, y, z);
      l.color.set(color);
      l.intensity = intensity;
      l.distance = dist;
    });
  }

  /** 画面の大きさに合わせる（お店の画面と同じ画角の決め方） */
  private fit(): void {
    const el = this.renderer.domElement;
    const w = el.clientWidth || window.innerWidth;
    const h = el.clientHeight || window.innerHeight;
    if (w === this.viewW && h === this.viewH) return;
    this.viewW = w;
    this.viewH = h;
    this.camera.aspect = w / Math.max(1, h);
    const halfH = Math.atan(Math.tan(THREE.MathUtils.degToRad(HORIZONTAL_FOV / 2)) / this.camera.aspect);
    this.camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(halfH * 2), 55, 75);
    this.camera.updateProjectionMatrix();
  }

  setCamera(x: number, z: number, yaw: number, pitch: number, moving: boolean, dt: number, eye: number = EYE): void {
    if (moving) this.bob += dt * 7;
    const bobY = moving ? Math.sin(this.bob * 2) * 0.025 : 0;
    const d = this.drunk;
    if (d.power < 0.004 && d.down < 0.004) {
      this.camera.position.set(x, eye + bobY, z);
      this.camera.rotation.set(pitch, yaw + Math.PI, 0);
      return;
    }
    // 酔い: 目線がゆれて傾く。倒れると、横に崩れて頬が床につく（最後に少しはずむ）
    const w = drunkCamera(d.power * this.motion, this.time);
    const f = d.down;
    const fall = d.falling ? (f < 0.72 ? (f / 0.72) ** 2 : 1 - 0.07 * Math.sin(((f - 0.72) / 0.28) * Math.PI)) : f * f * (3 - 2 * f);
    const lie = 0.17;
    const h = eye + bobY + w.y;
    // 体の重心は足の上から横へずれる（右へ倒れる）
    const side = 0.42 * fall;
    this.camera.position.set(x - Math.cos(yaw) * side * 0.4, h + (lie - h) * fall, z + Math.sin(yaw) * side * 0.4);
    // あお向けに近い横倒しで、天井の灯りがぐるぐる回って見える
    const still = this.motion < 1;
    const spin = still ? 0 : sway(this.time * 0.7, 21) * 0.22;
    this.camera.rotation.set(
      (pitch + w.pitch) * (1 - fall) + (0.62 + spin * 0.4) * fall,
      yaw + Math.PI + w.yaw * (1 - fall) + spin * fall,
      w.roll * (1 - fall) - ((still ? 0.4 : 0.92) + spin) * fall,
    );
    // しゃっくりで目線がはねる
    if (this.jolt > 0) {
      this.jolt = Math.max(0, this.jolt - dt);
      const j = Math.sin((this.jolt / 0.28) * Math.PI) * this.motion * (1 - fall);
      this.camera.position.y += j * 0.03;
      this.camera.rotation.x += j * 0.03;
    }
  }

  /** しゃっくり（目線が一瞬はねる） */
  hiccup(): void {
    this.jolt = 0.28;
  }

  /** 手に持っているグラス（見た目と残りの口数。null = 持っていない） */
  setGlass(g: { look: string; left: number } | null): void {
    this.glass = g;
  }

  /** 1 口飲む（グラスを口もとへ運んで傾ける。空になるときは、飲み終えてからグラスが消える） */
  sip(): void {
    this.sipT = SIP_SEC;
  }

  /** バーテンダーがシェイカーを振る（sec 秒） */
  mixDrink(level: UgLevel, sec: number): void {
    const n = this.npcs.find((x) => x.def.role === 'bartender' && ugLevelOf(x.def.pos) === level);
    if (!n) return;
    n.model.setHeld('shaker');
    n.model.setAct('mix');
    this.mixing = { model: n.model, left: sec };
  }

  viewDir(): [number, number, number] {
    const d = new THREE.Vector3();
    this.camera.getWorldDirection(d);
    return [d.x, d.y, d.z];
  }

  /** 地下にいるほかの人を合わせる（自分は描かない） */
  syncMembers(list: Iterable<UgMemberView & { rx?: number }>, myId: string): void {
    const seen = new Set<string>();
    // VIP のラウンジの席に座っている人（自分もふくむ。ウェイターが運ぶ順）。今はじめて見た人は、前から座っていた人
    const occ = new Map<number, string>();
    const fresh = new Set<string>();
    this.myId = myId;
    for (const m of list) {
      const ls = m.g === 'sit' ? ugLoungeSeatAt(m) : -1;
      if (ls >= 0) {
        occ.set(ls, m.pid);
        if (m.pid !== myId && !this.members.has(m.pid)) fresh.add(m.pid);
      }
      if (m.pid === myId) continue;
      seen.add(m.pid);
      let c = this.members.get(m.pid);
      if (!c) {
        const model = createCharacter({ kind: 'player', seed: hashId(m.pid) });
        model.setLabel(m.name);
        this.scene.add(model.group);
        c = { pid: m.pid, model, shown: new THREE.Vector3(m.x, 0, m.z), target: new THREE.Vector3(m.x, 0, m.z), yaw: m.yaw, mv: m.mv, g: m.g, lounge: -1, view: null, soberAt: 0, downAt: 0, glass: null, sipGlass: null, sip: 0, making: false, fall: (m.dn ?? 0) > 0 ? 1 : 0, zzz: null };
        model.group.position.copy(c.shown);
        this.members.set(m.pid, c);
      }
      c.target.set(m.x, 0, m.z);
      // 扉で移った（遠くへ飛んだ）ときは、間をつながずにそこへ置く
      if (c.shown.distanceTo(c.target) > 4) c.shown.copy(c.target);
      c.yaw = m.yaw;
      c.mv = m.mv;
      if (c.g !== m.g) c.model.setAct(m.g ? GESTURE_ACT[m.g] : null);
      c.g = m.g;
      // 地下のバー（2026-12-24）: 酔い・倒れている・手のグラス。様子が新しく届いたときだけ（残りの秒数はそのときの値）
      if (c.view !== m) {
        c.view = m;
        const at = m.rx ?? clock();
        // カクテルを作っている: シェイカーを振る（終わったら、いつもの姿へ）
        if (c.making !== !!m.mk) {
          c.making = !!m.mk;
          c.model.setAct(c.making ? 'mix' : m.g ? GESTURE_ACT[m.g] : null);
        }
        c.soberAt = at + (m.dk ?? 0);
        c.downAt = at + (m.dn ?? 0);
        const held = m.gl ? `drink:${m.gl[0]}:${m.gl[1]}` : null;
        const was = c.glass;
        c.glass = held;
        // 口数が減った・飲み干した（置いただけなら酔いは増えないが、見分けはつかなくてよい）
        if (was && was !== held && !m.g && !c.model.group.userData.lying && (!m.gl || (was.startsWith(`drink:${m.gl[0]}:`) && Number(was.split(':')[2]) > m.gl[1]))) {
          c.sip = SIP_SEC;
          c.sipGlass = was;
          c.model.setAct('sip');
        }
      }
      c.lounge = m.g === 'sit' ? ugLoungeSeatAt(m) : -1;
    }
    this.vip.setSeated(occ, fresh);
    for (const [pid, c] of this.members) {
      if (seen.has(pid)) continue;
      this.scene.remove(c.model.group);
      c.zzz?.removeFromParent();
      c.model.dispose();
      this.members.delete(pid);
    }
  }

  update(t: number, dt: number): void {
    this.fit();
    if (this.mixing && (this.mixing.left -= dt) <= 0) {
      this.mixing.model.setHeld(null);
      this.mixing.model.setAct(null);
      this.mixing = null;
    }
    // 地下 2 階の VIP の部屋は扉で仕切られた別の部屋。高級カジノとの間では、相手の部屋の人・NPC を描かない（名札が壁越しに見えないように）
    const room = this.level === 2 ? ugAreaAt({ x: this.camera.position.x, z: this.camera.position.z }) : null;
    const sameRoom = (p: Vec2): boolean => {
      if (!room) return true;
      const a = ugAreaAt(p);
      return !a || (a === 'vip') === (room === 'vip');
    };
    for (const c of this.members.values()) {
      c.model.group.visible = sameRoom({ x: c.target.x, z: c.target.z });
      // 4Hz で届く位置の間をなめらかにつなぐ
      c.shown.lerp(c.target, Math.min(1, dt * 8));
      c.model.group.position.copy(c.shown);
      // ラウンジのソファは椅子より低い（深く沈む）。体は席の向きのまま（見回しても体は回さない）。グラスはウェイターから受け取ってから
      const seat = c.lounge >= 0 ? UG_MAP.vip.lounge[c.lounge] : undefined;
      if (seat) c.model.group.position.y = LOUNGE_SINK;
      if (c.sip > 0 && (c.sip -= dt) <= 0) {
        c.sipGlass = null;
        c.model.setAct(c.g ? GESTURE_ACT[c.g] : null);
      }
      const down = c.downAt > clock();
      c.model.setHeld(down ? null : c.making ? 'shaker' : ((c.sip > 0 ? c.sipGlass : c.glass) as HeldKind | null) ?? (seat && this.vip.hasFlute(c.pid) ? 'flute' : null));
      const goal = seat ? seat.yaw : c.yaw;
      const cur = c.model.group.rotation.y;
      const d = Math.atan2(Math.sin(goal - cur), Math.cos(goal - cur));
      c.model.group.rotation.y = cur + d * Math.min(1, dt * 10);
      const walking = c.mv || c.shown.distanceTo(c.target) > 0.05;
      // 倒れる 0.7 秒・起き上がる 1.6 秒
      c.fall = down ? Math.min(1, c.fall + dt / 0.7) : Math.max(0, c.fall - dt / 1.6);
      const lying = c.fall > 0.3;
      c.model.group.userData.lying = lying;
      c.model.update(lying ? 'down' : c.g === 'sit' && !walking ? 'sit' : walking ? 'walk' : 'stand', t, dt);
      this.drunkBody(c, t, lying);
    }
    for (const n of this.npcs) {
      if (ugLevelOf(n.def.pos) !== this.level) continue;
      n.model.group.visible = sameRoom(n.def.pos);
      if (n.model.group.visible) n.model.update(n.def.role === 'bartender' ? 'work' : chinDealer(n.def) ? 'sit' : 'stand', t, dt);
    }
    // VIP: ディーラーの吹き出し・ウェイター（統合カジノ G9）。点光源は VIP の部屋に入ったら部屋の中へ
    this.vip.update(t, dt, room === 'vip');
    // 自分がグラスを受け取ったら、視点の右下にグラス（飲むと口もとへ運ぶ）
    this.handGlass(t, dt);
    const set = room === 'vip' ? 'vip' : this.level;
    if (set !== this.lightSet) this.placeLights(set);
    // スロットの台の画面・ジャックポットの演出（当たると地下じゅうの照明が金色に脈打つ）
    this.slots.update(t, dt);
    this.roulette.update(dt);
    this.sicbo.update(dt);
    this.craps.update(dt);
    this.pitfall.update(dt);
    this.selection.update(dt);
    this.nim.update(dt);
    if (this.level === 1) this.showcase.update(dt, this.camera.position);
    const glow = this.slots.jpGlow;
    // 地下 2 階は少し明るい金色の環境光（大理石と金が映えるように）
    const base = this.level === 2 ? '#fff0d6' : '#ffd6a8';
    const baseI = this.level === 2 ? 1.5 : 1.35;
    this.hemi.color.set(glow > 0 ? (Math.sin(t * 8) > 0 ? '#ffd54a' : '#fff0c0') : base);
    this.hemi.intensity = glow > 0 ? baseI + 0.9 * Math.max(0, Math.sin(t * 8)) * Math.min(1, glow / 2) : baseI;
    // 大当たり（統合カジノ G3）: 今いる階のモニターだけ描き直す。高級カジノではシャンデリアと金の帯が脈打ち、環境光も金色に
    this.time = t;
    this.boards[this.level].update(t);
    if (this.bwGlow > 0) {
      this.bwGlow = Math.max(0, this.bwGlow - dt);
      const fade = Math.min(1, this.bwGlow / 1.5);
      const pulse = this.bwGlow > 0 ? (0.5 + 0.5 * Math.sin(t * 6)) * fade : 0;
      G.crystal().emissiveIntensity = 2.2 + 2.6 * pulse;
      G.goldGlow().emissiveIntensity = 1.5 + 1.8 * pulse;
      if (this.level === 2 && glow <= 0) {
        this.hemi.color.set(pulse > 0.5 ? '#ffe08a' : base);
        this.hemi.intensity = baseI + 0.5 * pulse;
      }
    }
    const target = this.elevatorOpen ? 0.53 : 0;
    const dd = target - this.slide;
    this.slide += Math.sign(dd) * Math.min(Math.abs(dd), dt * 0.7);
    this.leafL.position.x = -this.slide;
    this.leafR.position.x = this.slide;
    // 階を移る扉（0 = 閉じている、1 = 開いている）
    for (const id of Object.keys(this.doorT) as UgGateId[]) {
      const goal = this.doors[id] ? 1 : 0;
      const d = goal - this.doorT[id];
      this.doorT[id] += Math.sign(d) * Math.min(Math.abs(d), dt * (id === 'liftB1' ? 0.75 : 1.1));
    }
    // 棚の扉: 少し奥へ引っ込んでから、床の下へ沈む
    const h = this.doorT.liftB1;
    const hz = (UG_MAP.hidden.z0 + UG_MAP.hidden.z1) / 2;
    this.hidden.position.set(6.6 + Math.min(1, h * 5) * 0.06, -Math.max(0, h * 1.1 - 0.1) * 2.45, hz);
    const s2 = this.doorT.liftB2 * 0.53;
    this.b2LeafL.position.x = -s2;
    this.b2LeafR.position.x = s2;
    const ease = (v: number) => v * v * (3 - 2 * v);
    for (const l of this.vipOuter) l.g.rotation.y = l.sign * ease(this.doorT.vipIn) * 1.35;
    for (const l of this.vipInner) l.g.rotation.y = l.sign * ease(this.doorT.vipOut) * 1.35;
  }

  render(dt = 0): void {
    this.renderer.render(this.scene, this.camera);
    // 酔いの歪み（しらふのときは何もしない）
    this.fx.apply({ power: this.drunk.power * (this.motion < 1 ? 0.35 : 1), down: this.drunk.down, lid: this.drunk.lid }, dt);
  }

  /** ほかの場面（カクテルの制作）を描いたあとに、同じ酔いの歪みをかける */
  renderOther(draw: () => void, dt: number): void {
    draw();
    this.fx.apply({ power: this.drunk.power * (this.motion < 1 ? 0.35 : 1), down: this.drunk.down, lid: this.drunk.lid }, dt);
  }

  /** 手もとのグラス（一人称。バーの酒・ラウンジのシャンパン） */
  private handGlass(t: number, dt: number): void {
    if (this.sipT > 0) this.sipT = Math.max(0, this.sipT - dt);
    // 飲み終わる手前（いちばん傾けたとき）までは、前の量のまま見せる
    if (this.sipT < SIP_SEC * 0.45 && this.fpShown !== this.glass) {
      this.fpShown = this.glass;
      const key = this.glass ? `drink:${this.glass.look}:${this.glass.left}` : '';
      if (key !== this.fpKey) {
        this.fpKey = key;
        this.fpGlass?.removeFromParent();
        this.fpGlass = key ? createHeldItem(key as HeldKind) : null;
        if (this.fpGlass) {
          // 注文した酒の液が透けて見えるように、少し手前から見下ろす形に置く
          this.camera.add(this.fpGlass);
        }
      }
    }
    const g = this.fpGlass;
    if (!g) return;
    g.visible = this.drunk.down < 0.25;
    const k = this.sipT > 0 ? Math.sin((1 - this.sipT / SIP_SEC) * Math.PI) ** 0.8 : 0;
    const wob = this.drunk.power * this.motion;
    // 画面の下の端から、グラスの底が少し見える高さに（横長の画面では縦の画角が狭いので、画角から決める）
    const low = -Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 0.5 + 0.035;
    g.position.set(0.2 - k * 0.16 + Math.sin(t * 1.7) * 0.012 * wob, low + k * 0.19 + Math.sin(t * 1.1) * 0.004 + Math.sin(t * 2.3) * 0.009 * wob, -0.5 + k * 0.22);
    g.rotation.set(0.1 + k * 0.95, 0.3, 0.05 + k * 0.1 + Math.sin(t * 1.3) * 0.09 * wob);
  }

  /** ほかの人の体: 酔うと左右にゆれ、倒れるときは後ろへ崩れる。寝ている間は 💤 */
  private drunkBody(c: CharEntry, t: number, lying: boolean): void {
    const g = c.model.group;
    const p = drunkPower((Math.max(0, c.soberAt - clock()) / 60) * BAR.gramsPerMin);
    const seed = (hashId(c.pid) % 100) / 7;
    if (lying) {
      const k = Math.min(1, (c.fall - 0.3) / 0.7);
      const e = k * k;
      g.rotation.x = -1.48 * e;
      g.position.y = 0.13 * e;
      g.rotation.z = 0;
    } else {
      const s = Math.min(1, p) ** 1.5;
      g.rotation.z = sway(t * 1.1, seed) * 0.17 * s;
      // 起き上がる途中は、上体が大きくゆれる
      if (c.fall > 0) g.rotation.z += Math.sin(t * 5) * 0.12 * c.fall;
    }
    const want = c.fall >= 1;
    if (want && !c.zzz) {
      c.zzz = zzzSprite();
      this.scene.add(c.zzz);
    } else if (!want && c.zzz) {
      c.zzz.removeFromParent();
      c.zzz = null;
    }
    if (c.zzz) {
      c.zzz.visible = g.visible;
      c.zzz.position.set(g.position.x - Math.sin(g.rotation.y) * 1.4, 0.66 + Math.sin(t * 1.4) * 0.06, g.position.z - Math.cos(g.rotation.y) * 1.4);
    }
  }

  dispose(): void {
    this.fx.dispose();
    this.slots.dispose();
    this.roulette.dispose();
    this.baccarat.dispose();
    this.sicbo.dispose();
    this.craps.dispose();
    this.pitfall.dispose();
    this.selection.dispose();
    this.nim.dispose();
    this.showcase.dispose();
    this.boards[1].dispose();
    this.boards[2].dispose();
    for (const c of this.members.values()) c.model.dispose();
    for (const n of this.npcs) n.model.dispose();
    this.vip.dispose();
    this.members.clear();
    this.scene.clear();
  }
}

/** 台の案内（近づいたときに出す。設計書 6-3） */
export function tableInfo(t: UgTableDef): { title: string; lines: string[] } {
  if (t.game === 'blackjack') return { title: t.name, lines: [ugLevelOf(t.pos) === 2 ? 'ディーラー: 高級カジノのディーラー' : 'ディーラー: バーテンダー', `最低賭け金 ¥${(t.minBet ?? 0).toLocaleString('ja-JP')}（上限なし）`, '勝ちは賭け金の2倍、ブラックジャックは2.5倍を返す', '8デッキ・ディーラーはソフト17で止まる・スプリットは1回（Aは1枚ずつ）・サレンダーなし'] };
  if (t.game === 'holdem') {
    const [sb, bb] = t.blinds ?? [0, 0];
    return { title: t.name, lines: ['テキサスホールデム（ポットリミット）・最大6人', `ブラインド ¥${sb.toLocaleString('ja-JP')} / ¥${bb.toLocaleString('ja-JP')}`, `持ち込み ¥${(bb * 20).toLocaleString('ja-JP')} 以上（上限なし）・2人そろえば始まる`] };
  }
  if (t.game === 'slot') {
    const m = SLOT_MODELS[t.slotModel ?? 'standard'];
    const coin = t.coinYen ?? SLOT.coinYen;
    const grand = ugLevelOf(t.pos) === 2;
    return {
      title: `スロット ${t.name}`,
      lines: [
        `1ゲーム ${m.bet}〜${m.bet * 3}枚（1〜3BET・¥${(m.bet * coin).toLocaleString('ja-JP')}〜）・3ライン・1枚 = ¥${coin.toLocaleString('ja-JP')}・${m.note}`,
        `BIG ${m.bigCap.toLocaleString('ja-JP')}枚・REG ${m.regCap.toLocaleString('ja-JP')}枚まで（1BET。当てたゲームが 2・3BET なら 2・3 倍。ボーナス中もBETを使う）・JIRO! が光ったら 7・BAR を目押し`,
        grand ? '座るときにコインを買い、立つときに残りを円に戻す・この階だけのジャックポットあり' : '座るときにコインを買い、立つときに残りを円に戻す・共通のジャックポットあり',
      ],
    };
  }
  if (t.game === 'roulette') {
    const mb = t.minBet ?? 1_000_000;
    return {
      title: t.name,
      lines: [
        'ヨーロピアン（0 が 1 つ）・4 席・ディーラー: 高級カジノのディーラー',
        `数字は 1 か所 ¥${Math.ceil(mb / 10).toLocaleString('ja-JP')}〜・合計 ¥${mb.toLocaleString('ja-JP')}〜／外側は 1 か所 ¥${mb.toLocaleString('ja-JP')}〜（上限なし）`,
        '1目36倍・2目18倍・3目12倍・4目9倍・6目6倍・ダース/列3倍・赤黒/偶奇/前後半2倍（賭け金を含む）',
      ],
    };
  }
  if (t.game === 'baccarat') {
    const mb = t.minBet ?? 1_000_000;
    return {
      title: t.name,
      lines: [
        '8 デッキ・標準の 3 枚目の決まり・4 席・賭けた側のカードは自分の画面で絞る',
        `プレイヤー・バンカーは ¥${mb.toLocaleString('ja-JP')}〜・タイは ¥${Math.ceil(mb / 10).toLocaleString('ja-JP')}〜（両方には賭けられない・上限なし）`,
        'プレイヤー 2倍・バンカー 1.95倍（コミッション 5%）・タイ 9倍（賭け金を含む）。罫線 5 種の電光掲示板',
      ],
    };
  }
  if (t.game === 'sicbo') {
    const mb = t.minBet ?? 1_000_000;
    return {
      title: t.name,
      lines: [
        'サイコロ 3 個・電動シェーカー・4 席。大小・奇数偶数・合計・ゾロ目・ペア・2 つの目・1 つの目',
        `どの賭けも 1 か所 ¥${mb.toLocaleString('ja-JP')}〜（上限なし）`,
        '大小/奇偶 2倍（ゾロ目は負け）・合計 7〜61倍・ゾロ目の指定 181倍・どれかのゾロ目 31倍・ペア 11倍・2 つの目 6倍・1 つの目 2〜4倍（賭け金を含む）',
      ],
    };
  }
  if (t.game === 'craps') {
    const mb = t.minBet ?? 1_000_000;
    return {
      title: t.name,
      lines: [
        'サイコロ 2 個・4 席・シューターは席の人が順番に（画面をはじいて投げる。10 秒で自動）',
        `どの賭けも 1 か所 ¥${mb.toLocaleString('ja-JP')}〜（上限なし）・オッズは元の賭けの 2 倍まで`,
        'パスライン・ドントパス・カム・ドントカム 2倍・フィールド 2倍（2 と 12 は 3倍）・プレイス・オッズは本当の確率',
      ],
    };
  }
  if (t.game === 'pitfall') {
    const mb = t.minBet ?? 100_000;
    return {
      title: t.name,
      lines: [
        '2 人対戦・横 8・縦 10 の洞窟の盤。相手が進む盤に罠（通常 5・ステルス 1・フェイク 1）を 60 秒で置く',
        '自分は相手が置いた盤を 1 マスずつ進み、先にゴールした方の勝ち（120 秒）。光ったマスの上下左右に穴がある',
        `賭け金は 2 人同じ（最初に座った人が決める・¥${mb.toLocaleString('ja-JP')}〜・上限なし）・勝てば 2 人分・手数料なし`,
      ],
    };
  }
  if (t.game === 'selection') {
    const mb = t.minBet ?? 10_000_000;
    return {
      title: t.name,
      lines: [
        '2〜6 人対戦・5 枚・交換 1 回。いちばん多く賭けた人が、強い手が勝つ STRONGER か弱い手が勝つ WEAKER を決める',
        `参加費 ¥${mb.toLocaleString('ja-JP')}・全員同時のベット・フォールドなし・勝った人が総取り（同じ強さは等分）`,
        '最初に座った人が、賭けるもの（お金・店舗）を選ぶ。所持金で足りない分はツケ（次の営業日の支払い）',
      ],
    };
  }
  if (t.game === 'nimzero') {
    const mb = t.minBet ?? 10_000_000;
    return {
      title: t.name,
      lines: [
        '4 人対戦・3 ラウンド。0〜3 の札を 1 枚ずつ出し、合計を 10 以上にした人が負け。残った人で賞金を分ける',
        `参加費 ¥${mb.toLocaleString('ja-JP')} × 3 ラウンド・上乗せ（RAISE）と降りる（FOLD）あり・4 人そろうと始まる`,
        '所持金で足りない分はツケ（次の営業日の支払い）。途中で席を立つと、残りも参加費を払って自動で FOLD',
      ],
    };
  }
  if (t.game === 'chinchiro') {
    const mb = t.minBet ?? 1000;
    return {
      title: t.name,
      lines: [
        '親はディーラー。子は 4 人まで・1 人ずつ親と勝負（目が出るまで 3 回まで振る）',
        '子が全員振ってから親が最後に振る・ピンゾロ 5倍・ゾロ目 3倍・シゴロ 2倍・目は数で勝負・ヒフミで負けると2倍（最大10倍）',
        `最低賭け金 ¥${mb.toLocaleString('ja-JP')}・払えない負けはツケ（次の日の支払い）・勝ちから寺銭5%`,
      ],
    };
  }
  const rate = t.mjRate ?? 1000;
  return { title: t.name, lines: [`${t.length === 'hanchan' ? '半荘戦' : '東風戦'}・人間4人で打つ（赤ドラ・裏ドラあり）`, '25,000点持ち・30,000点返し・ウマ10-20', `1,000点 = ¥${rate.toLocaleString('ja-JP')}（参加に預かり金 ¥${(rate * 100).toLocaleString('ja-JP')}）`] };
}

export { UG_GESTURES };
