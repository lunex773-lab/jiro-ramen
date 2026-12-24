// 自分で作るカクテルの 3D の場面（docs/BAR_PLAN.md 2 回目 2026-12-24）: バーテンダーの目から見たカウンターの内側。
// 後ろを向くと酒とグラスの棚、前を向くと黒い石のカウンター、左を向くと客席のコースター。
// 地下の部屋とは別の場面を、同じ WebGL の画面に描く（pitfall-stage.ts と同じやり方）。
// 量・拍子・点の計算は知らない。画面（craft-ui.ts）が言うとおりに見せるだけ

import * as THREE from 'three';
import { barLiquid, type BarLook, type BarTech } from '@jiro/core';
import { bottleGrip, bottleNeck, BLENDER_H, createBlender, createBottle, createHand, createMeasure, createSpoon, createVessel, JIG, VESSEL, type VesselKind } from '../render/models/barware';
import { createDrink, createGarnish, createShaker, frostGeometry, FROST_ROWS, FROST_SEG, glassLip, glassRim, liquidY, std } from '../render/models/drink';
import { canvasTexture } from '../render/models/textures';
import type { Grid } from './craft-logic';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** どこを見ているか */
export type CraftPose = 'shelf' | 'pour' | 'shake' | 'stir' | 'build' | 'blend' | 'ice' | 'strain' | 'deco' | 'serve';

interface View {
  yaw: number;
  pitch: number;
  dist: number;
  cx: number;
  cy: number;
  cz: number;
  /** この幅と高さ（m。まん中の奥行きで）が、画面の四角に収まる */
  w: number;
  h: number;
}

/** 棚の面（カメラからの奥行きのまん中）と高さ */
const SHELF_Z = 1.7;
const SHELF_Y = 0.42;
/** 棚の 1 つ分の高さと、名札の高さ */
export const CELL = { bottle: { h: 0.42, base: 0.092 }, glass: { h: 0.315, base: 0.072 } } as const;
/** 計量グラスと、混ぜる器の置き場所 */
const JIG_AT = new THREE.Vector3(0.015, 0, 0.02);
const POT_AT = new THREE.Vector3(-0.115, 0, -0.035);
/** すべらせる長さ: 力 0〜1 → 手もとからの距離（m） */
const SLIDE = { from: -0.02, min: 0.18, span: 1.05 } as const;
export const slideX = (power: number): number => SLIDE.from - SLIDE.min - SLIDE.span * power;

const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const V = new THREE.Vector3();

interface Tween {
  t: number;
  d: number;
  f(k: number): void;
  done?(): void;
}

export class CraftStage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.03, 12);
  private owned: { dispose(): void }[] = [];
  private focus: Rect = { x: 0, y: 0, w: 100, h: 100 };
  private pose: CraftPose = 'shelf';
  private from: View | null = null;
  private to: View;
  private move = 1;
  private moveSec = 0.8;
  private tweens: Tween[] = [];
  private t = 0;

  // 棚
  private shelf = new THREE.Group();
  private shelfItems = new Map<string, THREE.Group>();
  private shelfView = { w: 1, h: 1 };
  private picked = new Set<string>();
  // 手もと
  private work = new THREE.Group();
  private measure = createMeasure();
  private jigLiquid: THREE.Mesh;
  private jigTop: THREE.Mesh;
  private jigLevel = 0;
  private bottle: THREE.Group | null = null;
  private bottleId = '';
  private hand: THREE.Group | null = null;
  private stream: THREE.Mesh;
  private streamOn = 0;
  private splash: THREE.Mesh;
  private tilt = 0;
  private tiltShown = 0;
  private bottleIn = 1;
  private row = new THREE.Group();
  // 混ぜる器
  private pot = new THREE.Group();
  private potKind: VesselKind | 'glass' = 'shake';
  private layers: { mesh: THREE.Mesh; color: THREE.Color; h: number }[] = [];
  private potTop: THREE.Mesh;
  private layerK = 0;
  private mixColor = new THREE.Color('#ffffff');
  private shaker = new THREE.Group();
  private frostShaker: THREE.Mesh;
  private shakeAt = 0;
  private shakeTo = 0;
  private spoon = new THREE.Group();
  private turn = 0;
  private turnTo = 0;
  private blender = createBlender();
  private spin = 0;
  // グラス
  private glassAt = new THREE.Group();
  private glass = 'rocks';
  private look: BarLook = { glass: 'rocks', color: '#ffffff', cloud: 0, ice: 'none', garnish: [], fizz: false };
  private fill = 0;
  private drink: THREE.Group | null = null;
  private drinkKey = '';
  private frost: THREE.Mesh;
  private goal: THREE.Mesh;
  private drops = new THREE.Group();
  private mist: { s: THREE.Sprite; v: number }[] = [];
  private mistOn = 0;
  private deco = new THREE.Group();
  private rim: THREE.Mesh | null = null;
  private carry: THREE.Group | null = null;
  private mark: THREE.Group;
  private markAt = new THREE.Vector3();
  // 提供
  private coaster: THREE.Group;

  constructor(private renderer: THREE.WebGLRenderer) {
    const own = <T extends { dispose(): void }>(x: T): T => (this.owned.push(x), x);
    this.scene.background = new THREE.Color('#0b0604');
    this.scene.add(new THREE.HemisphereLight('#ffe9cc', '#2c1a10', 1.45));
    const key = new THREE.DirectionalLight('#fff0d8', 2.3);
    key.position.set(0.6, 1.2, 0.9);
    const back = new THREE.DirectionalLight('#ffb870', 1.5);
    back.position.set(-0.8, 0.7, -1.2);
    // 棚を向いたときの正面の明かり
    const wall = new THREE.DirectionalLight('#ffe2b8', 1.7);
    wall.position.set(0.3, 0.9, -1.4);
    this.scene.add(key, back, wall);
    this.backdrop(own);
    this.counter(own);
    this.scene.add(this.shelf, this.work, this.glassAt);

    // 計量グラスと中の液
    const liq = own(new THREE.MeshStandardMaterial({ roughness: 0.2, transparent: true, opacity: 0.9, toneMapped: false }));
    this.jigLiquid = new THREE.Mesh(own(new THREE.CylinderGeometry(JIG.r - 0.0012, JIG.r - 0.003, 1, 28, 1).translate(0, 0.5, 0)), liq);
    this.jigTop = new THREE.Mesh(own(new THREE.CircleGeometry(JIG.r - 0.0012, 28).rotateX(-Math.PI / 2)), own(new THREE.MeshStandardMaterial({ roughness: 0.12, toneMapped: false })));
    this.jigLiquid.renderOrder = 2;
    this.jigTop.renderOrder = 3;
    this.measure.add(this.jigLiquid, this.jigTop);
    this.measure.position.copy(JIG_AT);
    const shade = this.shadow(own, 0.1);
    shade.position.set(JIG_AT.x, 0.0006, JIG_AT.z);
    this.work.add(shade, this.measure, this.row);

    // 注ぐ流れ（傾くほど太い。少し前へ飛んで落ちる）
    this.stream = new THREE.Mesh(own(new THREE.BufferGeometry()), own(new THREE.MeshStandardMaterial({ roughness: 0.08, transparent: true, opacity: 0.86, toneMapped: false })));
    this.stream.frustumCulled = false;
    this.stream.renderOrder = 3;
    const rows = 14;
    const pos = new THREE.BufferAttribute(new Float32Array((rows + 1) * 9 * 3), 3);
    pos.setUsage(THREE.DynamicDrawUsage);
    this.stream.geometry.setAttribute('position', pos);
    this.stream.geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((rows + 1) * 9 * 3), 3));
    const ix: number[] = [];
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < 8; i++) {
        const a = j * 9 + i;
        ix.push(a, a + 9, a + 10, a, a + 10, a + 1);
      }
    this.stream.geometry.setIndex(ix);
    this.splash = new THREE.Mesh(own(new THREE.TorusGeometry(0.006, 0.0014, 6, 18).rotateX(Math.PI / 2)), this.stream.material);
    this.splash.renderOrder = 4;
    this.scene.add(this.stream, this.splash);

    // 混ぜる器
    this.pot.position.copy(POT_AT);
    this.work.add(this.pot);
    this.potTop = new THREE.Mesh(own(new THREE.CircleGeometry(1, 30).rotateX(-Math.PI / 2)), own(new THREE.MeshStandardMaterial({ roughness: 0.14, toneMapped: false })));
    this.potTop.renderOrder = 3;
    this.shaker.add(createShaker());
    const hr = createHand(0.041, 1, 0.55, 0.75);
    hr.position.y = 0.022;
    const hl = createHand(0.038, -1, 0.55, 0.75);
    hl.position.y = -0.058;
    this.shaker.add(hr, hl);
    this.frostShaker = new THREE.Mesh(own(new THREE.CylinderGeometry(0.0445, 0.0375, 0.108, 30, 1, true).translate(0, -0.034, 0)), own(new THREE.MeshStandardMaterial({ color: '#eef6fa', roughness: 0.95, transparent: true, opacity: 0, alphaMap: this.frostTex(own), depthWrite: false })));
    this.frostShaker.renderOrder = 5;
    this.shaker.add(this.frostShaker);
    this.scene.add(this.shaker);
    // バースプーンと、つまむ手
    this.spoon.add(createSpoon());
    const sh = createHand(0.004, 1, 0.9, 0.3);
    sh.position.y = -0.012;
    this.spoon.add(sh);
    this.scene.add(this.spoon, this.blender.base);

    // グラスの霜・水滴・冷気
    this.frost = new THREE.Mesh(frostGeometry('rocks'), own(new THREE.MeshStandardMaterial({ color: '#f6fbff', emissive: '#9fb4c0', emissiveIntensity: 0.55, roughness: 1, transparent: true, opacity: 0.8, side: THREE.DoubleSide, alphaMap: this.frostTex(own), depthWrite: false })));
    this.frost.renderOrder = 6;
    this.frost.visible = false;
    this.glassAt.add(this.frost, this.drops, this.deco);
    const gs = this.shadow(own, 0.16);
    gs.position.y = 0.0006;
    this.glassAt.add(gs);
    const soft = own(
      canvasTexture(64, 64, (c, w) => {
        const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
        g.addColorStop(0, 'rgba(255,255,255,0.8)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, w, w);
      }),
    );
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Sprite(own(new THREE.SpriteMaterial({ map: soft, color: '#dcecf6', transparent: true, opacity: 0, depthWrite: false })));
      s.scale.setScalar(0.05);
      s.visible = false;
      s.renderOrder = 8;
      this.scene.add(s);
      this.mist.push({ s, v: -1 });
    }

    // 冷やす目当て: 縁の金の輪（霜がここまで上がったら、ちょうどよい）
    this.goal = new THREE.Mesh(own(new THREE.TorusGeometry(1, 0.035, 8, 48).rotateX(Math.PI / 2)), own(new THREE.MeshBasicMaterial({ color: '#ffc840', transparent: true, opacity: 0.9, toneMapped: false })));
    this.goal.renderOrder = 7;
    this.glassAt.add(this.goal);

    // 飾りを置く目印（金の輪と点）
    this.mark = new THREE.Group();
    const gold = own(new THREE.MeshBasicMaterial({ color: '#ffd45a', transparent: true, opacity: 0.95, depthTest: false, toneMapped: false }));
    const ring = new THREE.Mesh(own(new THREE.TorusGeometry(1, 0.09, 8, 30).rotateX(Math.PI / 2)), gold);
    const dot = new THREE.Mesh(own(new THREE.CircleGeometry(0.22, 18).rotateX(-Math.PI / 2)), gold);
    ring.renderOrder = dot.renderOrder = 9;
    this.mark.add(ring, dot);
    this.mark.visible = false;
    this.glassAt.add(this.mark);

    // コースター（黒い革に金の輪）
    this.coaster = new THREE.Group();
    this.coaster.add(
      new THREE.Mesh(own(new THREE.CylinderGeometry(0.062, 0.062, 0.004, 36).translate(0, 0.002, 0)), std('coaster', { color: '#2a1710', roughness: 0.7 })),
      new THREE.Mesh(own(new THREE.TorusGeometry(0.055, 0.0016, 6, 40).rotateX(Math.PI / 2).translate(0, 0.0044, 0)), own(new THREE.MeshBasicMaterial({ color: '#ffcc50', toneMapped: false }))),
      new THREE.Mesh(own(new THREE.TorusGeometry(0.02, 0.0011, 6, 30).rotateX(Math.PI / 2).translate(0, 0.0044, 0)), own(new THREE.MeshBasicMaterial({ color: '#c08a2a', toneMapped: false }))),
    );
    this.coaster.visible = false;
    this.scene.add(this.coaster);

    this.to = this.viewOf('shelf');
    this.show();
  }

  // ───────────────────────── 背景 ─────────────────────────

  private shadow(own: <T extends { dispose(): void }>(x: T) => T, size: number): THREE.Mesh {
    const tex = own(
      canvasTexture(64, 64, (c, w) => {
        const g = c.createRadialGradient(w / 2, w / 2, w * 0.1, w / 2, w / 2, w / 2);
        g.addColorStop(0, 'rgba(0,0,0,0.6)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, w, w);
      }),
    );
    const m = new THREE.Mesh(own(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2)), own(new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })));
    m.renderOrder = -1;
    return m;
  }

  private frostTexCache: THREE.Texture | null = null;
  private frostTex(own: <T extends { dispose(): void }>(x: T) => T): THREE.Texture {
    return (this.frostTexCache ??= own(
      canvasTexture(
        128,
        128,
        (c, w, h) => {
          const im = c.createImageData(w, h);
          let s = 7;
          for (let i = 0; i < w * h; i++) {
            s = (s * 16807) % 2147483647;
            const v = 176 + (s % 80);
            im.data.set([v, v, v, 255], i * 4);
          }
          c.putImageData(im, 0, 0);
        },
        { repeat: true, srgb: false },
      ),
    ));
  }

  /** ぼけた灯りの並ぶ、夜のラウンジ */
  private backdrop(own: <T extends { dispose(): void }>(x: T) => T): void {
    const tex = own(
      canvasTexture(
        1536,
        512,
        (c, w, h) => {
          const g = c.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, '#0a0503');
          g.addColorStop(0.42, '#2c180d');
          g.addColorStop(0.6, '#3a2011');
          g.addColorStop(0.74, '#1a0e08');
          g.addColorStop(1, '#090402');
          c.fillStyle = g;
          c.fillRect(0, 0, w, h);
          let s = 11;
          const r = () => ((s = (s * 48271) % 2147483647) % 10000) / 10000;
          // 柱と卓の影
          for (let i = 0; i < 16; i++) {
            c.fillStyle = `rgba(6,3,2,${0.25 + r() * 0.3})`;
            const x = r() * w;
            const bw = 20 + r() * 60;
            c.fillRect(x, h * 0.3, bw, h * 0.45);
          }
          const cols = ['255,190,104', '255,150,72', '255,214,150', '255,120,74', '196,214,255', '255,176,88'];
          for (let i = 0; i < 46; i++) {
            const x = r() * w;
            const y = h * (0.26 + r() * 0.42);
            const rad = 7 + r() ** 2 * 34;
            const a = 0.16 + r() * 0.42;
            const col = cols[Math.floor(r() * cols.length)]!;
            // 端で切れないように、左右の端をまたいで描く
            for (const o of [-w, 0, w]) {
              const b = c.createRadialGradient(x + o, y, 0, x + o, y, rad);
              b.addColorStop(0, `rgba(${col},${a})`);
              b.addColorStop(0.8, `rgba(${col},${a * 0.7})`);
              b.addColorStop(1, `rgba(${col},0)`);
              c.fillStyle = b;
              c.beginPath();
              c.arc(x + o, y, rad, 0, Math.PI * 2);
              c.fill();
            }
          }
        },
        { mipmaps: false, repeat: true },
      ),
    );
    tex.repeat.set(2, 1);
    const m = new THREE.Mesh(own(new THREE.CylinderGeometry(5, 5, 4.4, 48, 1, true)), own(new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, toneMapped: false })));
    m.position.y = 0.5;
    this.scene.add(m);
  }

  /** 磨いた黒い石のカウンター（金の縁取りと、道具を置く革の敷物） */
  private counter(own: <T extends { dispose(): void }>(x: T) => T): void {
    const stone = own(
      canvasTexture(1024, 256, (c, w, h) => {
        c.fillStyle = '#1b100b';
        c.fillRect(0, 0, w, h);
        let s = 5;
        const r = () => ((s = (s * 48271) % 2147483647) % 10000) / 10000;
        for (let i = 0; i < 90; i++) {
          c.strokeStyle = `rgba(${170 + r() * 60},${120 + r() * 50},${70 + r() * 40},${0.015 + r() * 0.04})`;
          c.lineWidth = 0.6 + r() * 2.6;
          c.beginPath();
          let x = r() * w;
          let y = r() * h;
          c.moveTo(x, y);
          for (let k = 0; k < 7; k++) {
            x += (r() - 0.3) * 90;
            y += (r() - 0.5) * 60;
            c.lineTo(x, y);
          }
          c.stroke();
        }
        // 灯りの映り込み
        for (let i = 0; i < 9; i++) {
          const x = r() * w;
          const g = c.createRadialGradient(x, h * 0.35, 0, x, h * 0.35, 80);
          g.addColorStop(0, 'rgba(255,190,110,0.13)');
          g.addColorStop(1, 'rgba(255,190,110,0)');
          c.fillStyle = g;
          c.fillRect(x - 80, 0, 160, h);
        }
      }),
    );
    const topM = own(new THREE.MeshStandardMaterial({ map: stone, roughness: 0.72, metalness: 0 }));
    const top = new THREE.Mesh(own(new THREE.BoxGeometry(4.2, 0.05, 0.86)), topM);
    top.position.set(-0.9, -0.0255, -0.04);
    const brass = std('bar-brass', { color: '#c9a24a', metalness: 0.7, roughness: 0.3 });
    for (const z of [-0.475, 0.395]) {
      const e = new THREE.Mesh(own(new THREE.BoxGeometry(4.2, 0.012, 0.012)), brass);
      e.position.set(-0.9, -0.006, z);
      this.scene.add(e);
    }
    const mat = new THREE.Mesh(own(new THREE.BoxGeometry(0.62, 0.003, 0.34)), std('bar-mat', { color: '#241410', roughness: 0.85, envMapIntensity: 0.2 }));
    mat.position.set(0.03, -0.0012, 0.02);
    mat.name = 'mat';
    const wood = new THREE.Mesh(own(new THREE.BoxGeometry(4.2, 1, 0.8)), std('bar-front', { color: '#2a160c', roughness: 0.6 }));
    wood.position.set(-0.9, -0.56, -0.04);
    this.scene.add(top, mat, wood);
  }

  // ───────────────────────── 目線 ─────────────────────────

  setFocus(r: Rect): void {
    this.focus = r;
  }

  private viewOf(p: CraftPose): View {
    const lip = glassLip(this.glass);
    switch (p) {
      case 'shelf':
        return { yaw: Math.PI, pitch: 0, dist: 1.5, cx: 0, cy: SHELF_Y, cz: SHELF_Z, w: this.shelfView.w, h: this.shelfView.h };
      case 'pour':
        return { yaw: 0, pitch: -0.2, dist: 0.7, cx: 0.065, cy: 0.115, cz: 0, w: 0.46, h: 0.33 };
      case 'shake':
        return { yaw: 0, pitch: -0.1, dist: 0.72, cx: 0, cy: 0.17, cz: 0, w: 0.4, h: 0.38 };
      case 'stir':
        return { yaw: 0, pitch: -0.34, dist: 0.68, cx: 0.01, cy: 0.115, cz: 0, w: 0.34, h: 0.33 };
      case 'build':
        return { yaw: 0, pitch: -0.34, dist: 0.68, cx: 0.01, cy: Math.max(0.105, lip.y * 0.72), cz: 0, w: 0.34, h: Math.max(0.3, lip.y * 1.7) };
      case 'blend':
        return { yaw: 0, pitch: -0.14, dist: 0.76, cx: 0, cy: 0.14, cz: 0, w: 0.36, h: 0.36 };
      case 'ice':
        return { yaw: 0, pitch: -0.26, dist: 0.66, cx: 0, cy: lip.y * 0.5, cz: 0, w: 0.26, h: Math.max(0.17, lip.y * 1.45) };
      case 'strain':
        return { yaw: 0, pitch: -0.24, dist: 0.8, cx: 0.06, cy: (lip.y + 0.2) / 2, cz: 0, w: 0.42, h: lip.y + 0.26 };
      case 'deco':
        return { yaw: 0, pitch: -0.82, dist: 0.5, cx: 0, cy: lip.y, cz: 0, w: lip.r * 5.6, h: lip.r * 4.4 };
      case 'serve':
        return { yaw: -Math.PI / 2, pitch: -0.32, dist: 1.05, cx: -0.62, cy: 0.05, cz: 0, w: 0.62, h: 0.56 };
    }
  }

  /** 見る所を変える（棚と手もとの間は、体ごと振り向く） */
  go(p: CraftPose, instant = false): void {
    const v = this.viewOf(p);
    const turn = Math.abs(v.yaw - this.to.yaw) > 0.5;
    this.from = this.current();
    this.pose = p;
    this.to = v;
    this.move = instant ? 1 : 0;
    this.moveSec = turn ? 0.9 : 0.65;
    this.show();
  }

  get moving(): boolean {
    return this.move < 1;
  }
  get at(): CraftPose {
    return this.pose;
  }

  private current(): View {
    if (!this.from || this.move >= 1) return this.to;
    const k = ease(this.move);
    const a = this.from;
    const b = this.to;
    const m = (x: number, y: number) => x + (y - x) * k;
    return { yaw: m(a.yaw, b.yaw), pitch: m(a.pitch, b.pitch), dist: m(a.dist, b.dist), cx: m(a.cx, b.cx), cy: m(a.cy, b.cy), cz: m(a.cz, b.cz), w: m(a.w, b.w), h: m(a.h, b.h) };
  }

  /** 工程ごとに、見せる物を変える */
  private show(): void {
    const p = this.pose;
    this.work.visible = p === 'pour' || p === 'stir' || p === 'shake' || p === 'blend' || p === 'build' || p === 'strain';
    this.measure.visible = p === 'pour';
    this.work.children[0]!.visible = p === 'pour';
    this.row.visible = p === 'pour';
    this.shaker.visible = p === 'shake';
    this.spoon.visible = p === 'stir' || p === 'build';
    this.blender.base.visible = p === 'blend';
    if (this.bottle) this.bottle.visible = p === 'pour';
    this.coaster.visible = p === 'serve';
    this.goal.visible = p === 'ice';
    const lip = glassLip(this.glass);
    this.goal.position.y = lip.y;
    this.goal.scale.setScalar(lip.r + 0.003);
    const g = this.potKind === 'glass';
    this.pot.visible = !g && p !== 'shake';
    this.glassAt.visible = p === 'ice' || p === 'strain' || p === 'deco' || p === 'serve' || p === 'build' || (p === 'pour' && g);
    this.pot.position.copy(p === 'pour' ? POT_AT : V.set(0, p === 'blend' ? BLENDER_H : 0, 0));
    this.glassAt.position.copy(p === 'pour' ? POT_AT : V.set(0, 0, 0));
    if (p === 'blend') {
      if (!this.blender.lid.parent) this.pot.add(this.blender.lid);
      this.blender.lid.visible = true;
    } else this.blender.lid.visible = false;
  }

  // ───────────────────────── 棚 ─────────────────────────

  /** 棚に並べる。画面の四角と同じ割り方なので、上に重ねた押す所とぴったり合う */
  setShelf(kind: 'bottle' | 'glass', ids: readonly string[], g: Grid, rect: Rect): void {
    this.shelf.clear();
    this.shelfItems.clear();
    const C = CELL[kind];
    const cw = (C.h * (rect.w / g.cols)) / Math.max(1, rect.h / g.rows);
    const W = cw * g.cols;
    const H = C.h * g.rows;
    this.shelfView = { w: W, h: H };
    if (this.pose === 'shelf') {
      this.to = this.viewOf('shelf');
      if (this.move >= 1) this.from = null;
    }
    const bw = 9;
    const wood = std('shelf-wood', { color: '#4a2814', roughness: 0.5, envMapIntensity: 0.35 });
    const dark = std('shelf-back', { color: '#2a150b', roughness: 0.42, envMapIntensity: 0.5 });
    const glow = this.glowMat();
    const add = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
      const o = new THREE.Mesh(this.boxGeo(), m);
      o.scale.set(w, h, d);
      o.position.set(x, y, z);
      this.shelf.add(o);
    };
    const top = SHELF_Y + H / 2;
    add(bw, H + 1.6, 0.03, 0, SHELF_Y, SHELF_Z + 0.16, dark);
    for (let r = -1; r <= g.rows; r++) {
      const y = top - (r + 1) * C.h + C.base;
      add(bw, 0.016, 0.24, 0, y - 0.008, SHELF_Z + 0.03, wood);
      // 名札の付く前の板と、板の下の灯り
      add(bw, C.base * 0.92, 0.012, 0, y - C.base * 0.46 - 0.004, SHELF_Z - 0.088, wood);
      add(bw, 0.006, 0.012, 0, y - C.base - 0.002, SHELF_Z + 0.12, glow);
      const halo = new THREE.Mesh(this.boxGeo(), this.haloMat());
      halo.scale.set(bw, C.h * 0.9, 0.001);
      halo.position.set(0, y + C.h * 0.4, SHELF_Z + 0.143);
      halo.renderOrder = -2;
      this.shelf.add(halo);
    }
    ids.forEach((id, i) => {
      const c = i % g.cols;
      const r = Math.floor(i / g.cols);
      // 最後の段が半端なら、左から詰める（押す所の並びと同じ）
      const x = ((g.cols - 1) / 2 - c) * cw;
      const y = top - (r + 1) * C.h + C.base;
      const o = new THREE.Group();
      o.add(kind === 'bottle' ? createBottle(id) : createDrink({ glass: id, color: '#ffffff', cloud: 0, ice: 'none', garnish: [], fizz: false }, 0));
      o.rotation.y = Math.PI;
      o.position.set(x, y, SHELF_Z + 0.005);
      o.userData.y = y;
      this.shelf.add(o);
      this.shelfItems.set(id, o);
    });
    this.setPicked(this.picked);
  }

  private box: THREE.BoxGeometry | null = null;
  private boxGeo(): THREE.BoxGeometry {
    if (!this.box) this.owned.push((this.box = new THREE.BoxGeometry(1, 1, 1)));
    return this.box;
  }
  private glowM: THREE.MeshBasicMaterial | null = null;
  private glowMat(): THREE.Material {
    if (!this.glowM) this.owned.push((this.glowM = new THREE.MeshBasicMaterial({ color: '#ffcf86', toneMapped: false })));
    return this.glowM;
  }
  private haloM: THREE.MeshBasicMaterial | null = null;
  private haloMat(): THREE.Material {
    if (!this.haloM) {
      const tex = canvasTexture(8, 128, (c, w, h) => {
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, 'rgba(255,190,110,0.75)');
        g.addColorStop(0.5, 'rgba(255,160,80,0.22)');
        g.addColorStop(1, 'rgba(255,150,70,0.04)');
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);
      });
      this.owned.push(tex, (this.haloM = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
    }
    return this.haloM;
  }

  /** 選んだ物は、棚の前へ出す */
  setPicked(ids: ReadonlySet<string>): void {
    this.picked = new Set(ids);
  }

  // ───────────────────────── 注ぐ ─────────────────────────

  /** 使う器を置く（ビルドはグラスの中で作る） */
  setPot(tech: BarTech): void {
    this.potKind = tech === 'build' ? 'glass' : tech;
    this.pot.clear();
    this.layers = [];
    if (this.potKind !== 'glass') {
      this.pot.add(createVessel(this.potKind));
      this.pot.add(this.potTop);
    }
    this.potTop.visible = false;
    this.show();
  }

  /** 使う瓶を奥に並べておく */
  setRow(ids: readonly string[]): void {
    this.row.clear();
    ids.forEach((id, i) => {
      const b = createBottle(id);
      b.position.set(-0.24 + i * 0.09 + (ids.length < 5 ? 0.045 * (5 - ids.length) : 0), 0, -0.38);
      b.rotation.y = 0.12 * Math.sin(i * 2.1);
      b.name = id;
      this.row.add(b);
    });
  }

  /** 次の瓶を手に取る */
  takeBottle(id: string): void {
    if (this.bottle) this.scene.remove(this.bottle);
    const l = barLiquid(id);
    if (!l) return;
    this.bottleId = id;
    const b = new THREE.Group();
    b.add(createBottle(id, true));
    const gr = bottleGrip(l.bottle);
    this.hand = createHand(Math.max(0.02, gr.r), 1, 0.7, 0.55);
    this.hand.position.y = gr.y;
    b.add(this.hand);
    this.bottle = b;
    this.scene.add(b);
    this.tilt = this.tiltShown = 0;
    this.bottleIn = 0;
    for (const o of this.row.children) o.visible = o.name !== id;
    const c = new THREE.Color(l.color);
    for (const m of [this.jigLiquid.material, this.jigTop.material, this.stream.material] as THREE.MeshStandardMaterial[]) {
      m.color.copy(c);
      m.emissive.copy(c);
      m.emissiveIntensity = l.tint < 0.12 && l.cloud < 0.3 ? 0.12 : 0.34;
      m.opacity = m === this.jigTop.material ? 1 : l.cloud > 0.3 || l.tint > 0.3 ? 0.95 : 0.5;
    }
    this.setJig(0);
    this.show();
  }

  /** 傾き（0〜1）と、入った量（狙いの線を 1 とする） */
  setPour(tilt: number, level: number): void {
    this.tilt = tilt;
    this.setJig(level);
  }

  private setJig(level: number): void {
    this.jigLevel = level;
    const h = Math.min(JIG.top - JIG.y0 - 0.001, (JIG.line - JIG.y0) * level);
    const on = h > 0.0004;
    this.jigLiquid.visible = this.jigTop.visible = on;
    this.jigLiquid.position.y = JIG.y0;
    this.jigLiquid.scale.y = Math.max(0.0004, h);
    this.jigTop.position.y = JIG.y0 + h;
  }

  /** 計量グラスから器へ移す（sec 秒）。layer = 積もる 1 層、after = グラスで作るときの見た目 */
  dump(layer: { color: string; share: number }, after: { look: BarLook; fill: number } | null, done: () => void): void {
    const from = this.jigLevel;
    const topY = this.potKind === 'glass' ? glassLip(this.glass).y : VESSEL[this.potKind].top;
    const to = V.set(POT_AT.x + 0.062, topY + 0.02, POT_AT.z).clone();
    const fill0 = this.fill;
    let poured = false;
    this.tweens.push({
      t: 0,
      d: 0.95,
      f: (k) => {
        const a = ease(clamp01(k / 0.36));
        const z = ease(clamp01((k - 0.74) / 0.26));
        const p = clamp01((k - 0.3) / 0.4);
        this.measure.position.lerpVectors(JIG_AT, to, a * (1 - z));
        this.measure.position.y += Math.sin(Math.PI * a * (1 - z)) * 0.02;
        this.measure.rotation.z = 1.75 * ease(clamp01((k - 0.2) / 0.22)) * (1 - z);
        this.setJig(from * (1 - p));
        // 傾いた計量グラスの中では、液は見せない（面がずれて見えるため）
        if (this.measure.rotation.z > 0.5) this.jigTop.visible = false;
        if (after) this.setDrink(after.look, fill0 + (after.fill - fill0) * p);
        else if (p > 0 && !poured) {
          poured = true;
          this.addLayer(layer.color, layer.share);
        }
        if (!after) this.growLayer(p);
      },
      done: () => {
        this.measure.position.copy(JIG_AT);
        this.measure.rotation.z = 0;
        this.setJig(0);
        done();
      },
    });
  }

  private addLayer(color: string, share: number): void {
    const c = new THREE.Color(color);
    const m = new THREE.Mesh(this.cylGeo(), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.3, roughness: 0.25, toneMapped: false, transparent: true, opacity: 0.93 }));
    m.renderOrder = 2;
    this.layers.push({ mesh: m, color: c.clone(), h: share });
    this.layerK = 0;
    if (this.potKind !== 'shake') this.pot.add(m);
    this.layoutLayers();
  }
  private cyl: THREE.CylinderGeometry | null = null;
  private cylGeo(): THREE.CylinderGeometry {
    if (!this.cyl) this.owned.push((this.cyl = new THREE.CylinderGeometry(1, 1, 1, 30, 1).translate(0, 0.5, 0)));
    return this.cyl;
  }
  private growLayer(k: number): void {
    this.layerK = k;
    this.layoutLayers();
  }
  /** 今までの材料を、入れた順に積む。k = 混ざった割合で、色が 1 つになる */
  private layoutLayers(mixed = 0): void {
    if (this.potKind === 'glass') return;
    const v = VESSEL[this.potKind];
    let y: number = v.y0;
    const H = v.top - v.y0;
    this.layers.forEach((l, i) => {
      const h = Math.max(0.0005, l.h * H * (i === this.layers.length - 1 ? this.layerK : 1));
      const r = v.r - 0.002 + (this.potKind === 'blend' ? (y - v.y0) * 0.05 : 0);
      l.mesh.position.y = y;
      l.mesh.scale.set(r, h, r);
      const m = l.mesh.material as THREE.MeshStandardMaterial;
      m.color.copy(l.color).lerp(this.mixColor, mixed);
      m.emissive.copy(m.color);
      y += h;
    });
    const last = this.layers[this.layers.length - 1];
    this.potTop.visible = !!last;
    if (!last) return;
    this.potTop.position.y = y;
    this.potTop.scale.setScalar(v.r - 0.0015);
    const tm = this.potTop.material as THREE.MeshStandardMaterial;
    tm.color.copy((last.mesh.material as THREE.MeshStandardMaterial).color);
    tm.emissive.copy(tm.color);
    tm.emissiveIntensity = 0.4;
  }

  /** 器の中が減る（1 = 今の量、0 = 空） */
  private drainPot(k: number): void {
    for (const l of this.layers) l.mesh.scale.y = Math.max(0.0005, l.mesh.scale.y * (k > 0 ? 1 : 0));
    this.pot.children.forEach((o) => {
      if (this.layers.some((l) => l.mesh === o) || o === this.potTop) o.visible = k > 0.35;
    });
  }

  /** 続きから: もう入っている材料を、動きなしで入れる */
  setLayers(list: readonly { color: string; share: number }[], mix: string): void {
    for (const l of this.layers) this.pot.remove(l.mesh), (l.mesh.material as THREE.Material).dispose();
    this.layers = [];
    for (const l of list) {
      this.addLayer(l.color, l.share);
      this.layerK = 1;
    }
    this.setMixColor(mix);
    this.layoutLayers();
  }
  setMixColor(c: string): void {
    this.mixColor.set(c);
  }

  // ───────────────────────── 混ぜる ─────────────────────────

  /** 1 回振る・回す。指の動きに合わせて見せるときは drag で位置を渡す */
  beat(): void {
    this.shakeTo = this.shakeTo > 0 ? -1 : 1;
    this.turnTo = Math.max(this.turnTo, Math.round(this.turn / (Math.PI * 2)) * Math.PI * 2) + Math.PI * 2;
  }
  /** 進み具合（0〜1 でちょうどよい）: 霜・色の混ざり方 */
  setMixed(k: number): void {
    const f = this.frostShaker.material as THREE.MeshStandardMaterial;
    f.opacity = 0.62 * clamp01(k);
    this.layoutLayers(clamp01(k * 1.1));
  }
  /** ミキサーが回っている */
  setSpin(on: boolean): void {
    this.spin = on ? 1 : 0;
  }

  // ───────────────────────── グラス ─────────────────────────

  setGlass(id: string): void {
    this.glass = id;
    this.frost.geometry = frostGeometry(id);
    this.drinkKey = '';
  }
  setDrink(l: BarLook, fill: number): void {
    this.look = l;
    this.fill = fill;
    if (l.glass !== this.glass) this.setGlass(l.glass);
    const key = `${l.glass}|${l.color}|${l.cloud.toFixed(1)}|${l.ice}|${l.fizz ? 1 : 0}|${Math.round(fill * 12)}`;
    if (key === this.drinkKey) return;
    this.drinkKey = key;
    if (this.drink) this.glassAt.remove(this.drink);
    this.drink = createDrink({ ...l, garnish: [] }, Math.min(1, fill));
    this.glassAt.add(this.drink);
  }
  get glassFill(): number {
    return this.fill;
  }

  /** 霜（1 = ちょうど縁まで）。行きすぎると水滴になる */
  setFrost(k: number, blowing: boolean): void {
    this.mistOn = blowing ? 1 : 0;
    this.frost.visible = k > 0.01;
    this.frost.geometry.setDrawRange(0, Math.round(FROST_ROWS * clamp01(k)) * FROST_SEG * 6);
    const over = clamp01((k - 1) / 0.5);
    (this.frost.material as THREE.MeshStandardMaterial).opacity = 0.85 - 0.5 * over;
    if (over > 0 && this.drops.children.length === 0) {
      const lip = glassLip(this.glass);
      const m = std('drop', { color: '#dff0f8', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.7 });
      const g = new THREE.SphereGeometry(0.0016, 8, 6);
      this.owned.push(g);
      for (let i = 0; i < 34; i++) {
        const o = new THREE.Mesh(g, m);
        const a = i * 2.399;
        const y = lip.y * (0.35 + 0.6 * ((i * 0.618) % 1));
        const r = lip.r * (0.86 + 0.14 * (y / lip.y)) + 0.0035;
        o.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
        o.scale.y = 1.5;
        this.drops.add(o);
      }
    }
    this.drops.visible = over > 0;
    this.drops.children.forEach((o, i) => (o.visible = i / 34 < over));
  }

  private straining = false;
  /** 混ぜた酒をグラスへ注ぐ */
  strain(l: BarLook, fill: number, done: () => void): void {
    if (this.potKind === 'glass') {
      this.setDrink(l, fill);
      done();
      return;
    }
    this.straining = true;
    const lip = glassLip(this.glass);
    const h = VESSEL[this.potKind].top;
    const c = new THREE.Color(l.color);
    const sm = this.stream.material as THREE.MeshStandardMaterial;
    sm.color.copy(c);
    sm.emissive.copy(c);
    sm.opacity = 0.92;
    this.tweens.push({
      t: 0,
      d: 1.7,
      f: (k) => {
        const a = ease(clamp01(k / 0.3));
        const z = ease(clamp01((k - 0.82) / 0.18));
        const ang = 1.85 * ease(clamp01((k - 0.14) / 0.24)) * (1 - z);
        // 器の口の左の縁を、グラスのまん中の上に
        const r = 0.043;
        const tx = 0.004;
        const ty = lip.y + 0.05;
        this.pot.position.set(tx + Math.cos(ang) * r + Math.sin(ang) * h + (1 - a + z) * 0.24, ty + Math.sin(ang) * r - Math.cos(ang) * h + 0.02 * (1 - a), 0);
        this.pot.rotation.z = ang;
        const p = clamp01((k - 0.36) / 0.44);
        this.setDrink(l, fill * p);
        this.drainPot(1 - p);
        this.streamOn = p > 0 && p < 1 ? 0.9 : 0;
        this.streamFrom.set(tx, ty, 0);
        this.streamTo = liquidY(this.glass, fill * p);
      },
      done: () => {
        this.straining = false;
        this.streamOn = 0;
        this.pot.rotation.z = 0;
        this.pot.visible = false;
        done();
      },
    });
  }

  // ───────────────────────── 飾り ─────────────────────────

  /** 目印の所（グラスの縁の角度）。null で消す */
  setMark(angle: number | null): void {
    this.mark.visible = angle !== null;
    if (angle === null) return;
    const lip = glassLip(this.glass);
    this.markAt.set(Math.cos(angle) * lip.r, lip.y, Math.sin(angle) * lip.r);
    this.mark.position.copy(this.markAt);
    this.mark.scale.setScalar(lip.r * 0.2);
  }

  /** 飾りを指先に持つ */
  carryDeco(id: string | null): void {
    if (this.carry) this.glassAt.remove(this.carry);
    this.carry = id ? createGarnish(id, this.glass) : null;
    if (this.carry) {
      this.carry.position.copy(this.markAt).add(V.set(glassLip(this.glass).r * 1.6, 0.02, glassLip(this.glass).r * 0.8));
      this.glassAt.add(this.carry);
    }
  }
  /** 画面の点（CSS の画素）が指す、縁の高さの面の上へ動かす。戻り値は目印からのずれ（1 = グラスの半径 1 つ分） */
  moveCarry(px: number, py: number): { x: number; y: number } | null {
    if (!this.carry) return null;
    const el = this.renderer.domElement;
    const lip = glassLip(this.glass);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((px / el.clientWidth) * 2 - 1, 1 - (py / el.clientHeight) * 2), this.camera);
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(lip.y + this.glassAt.position.y)), new THREE.Vector3());
    if (!p) return null;
    p.sub(this.glassAt.position);
    this.carry.position.set(p.x, lip.y + 0.012, p.z);
    return { x: (p.x - this.markAt.x) / lip.r, y: (p.z - this.markAt.z) / lip.r };
  }
  /** 目印の、画面の上の位置（CSS の画素）。試験と、指の案内に使う */
  markScreen(): { x: number; y: number } {
    const el = this.renderer.domElement;
    const p = this.markAt.clone().add(this.glassAt.position).project(this.camera);
    return { x: ((p.x + 1) / 2) * el.clientWidth, y: ((1 - p.y) / 2) * el.clientHeight };
  }
  /** 今の所に置く */
  dropCarry(): void {
    if (!this.carry) return;
    const o = this.carry;
    this.carry = null;
    this.glassAt.remove(o);
    this.deco.add(o);
    const y = glassLip(this.glass).y;
    const from = o.position.y;
    this.tweens.push({ t: 0, d: 0.18, f: (k) => (o.position.y = from + (y - from) * k * k) });
  }
  /** 縁の塩・砂糖（1 = ちょうど 1 周） */
  setRim(id: string | null, k: number): void {
    if (this.rim) {
      this.deco.remove(this.rim);
      this.rim.geometry.dispose();
      this.rim = null;
    }
    if (!id || k <= 0) return;
    // 1 周を超えると、だまになって厚くなる
    this.rim = glassRim(id, this.glass, Math.min(1, k) * Math.PI * 2, 1 + clamp01((k - 1) / 0.4) * 1.1);
    if (this.rim) this.deco.add(this.rim);
  }
  clearDeco(): void {
    this.setRim(null, 0);
    this.carryDeco(null);
    this.deco.clear();
  }

  // ───────────────────────── 提供 ─────────────────────────

  setCoaster(target: number): void {
    this.coaster.position.set(slideX(target), 0, 0);
  }
  /** 押している間、グラスを少し引く */
  setPull(power: number): void {
    if (this.pose === 'serve') this.glassAt.position.x = SLIDE.from + 0.09 * power;
  }
  slide(power: number, done: () => void): void {
    const from = this.glassAt.position.x;
    const to = slideX(power);
    this.tweens.push({
      t: 0,
      d: 0.75 + power * 0.65,
      f: (k) => {
        this.glassAt.position.x = from + (to - from) * (1 - (1 - k) ** 2.6);
        this.glassAt.rotation.z = Math.sin(k * 24) * 0.035 * (1 - k);
        this.glassAt.rotation.y = k * 0.5;
      },
      done: () => {
        this.glassAt.rotation.z = 0;
        done();
      },
    });
  }

  // ───────────────────────── 毎フレーム ─────────────────────────

  private streamFrom = new THREE.Vector3();
  private streamTo = 0;

  update(dt: number): void {
    this.t += dt;
    if (this.move < 1) this.move = Math.min(1, this.move + dt / this.moveSec);
    for (const w of this.tweens) {
      w.t += dt;
      w.f(Math.min(1, w.t / w.d));
    }
    const done = this.tweens.filter((w) => w.t >= w.d);
    if (done.length > 0) {
      this.tweens = this.tweens.filter((w) => w.t < w.d);
      for (const w of done) w.done?.();
    }
    // 棚: 選んだ物が前へ出る
    for (const [id, o] of this.shelfItems) {
      const on = this.picked.has(id) ? 1 : 0;
      const k = ((o.userData.k as number | undefined) ?? on) + (on - ((o.userData.k as number | undefined) ?? on)) * Math.min(1, dt * 9);
      o.userData.k = k;
      o.position.z = SHELF_Z + 0.005 - k * 0.055;
      o.position.y = (o.userData.y as number) + k * 0.012;
      o.scale.setScalar(1 + k * 0.07);
    }
    if (this.pose === 'pour') this.updateBottle(dt);
    else if (!this.straining) this.streamOn = 0;
    this.updateStream();
    this.updateMix(dt);
    this.updateMist(dt);
    if (this.mark.visible) {
      const k = 0.5 + 0.5 * Math.sin(this.t * 5);
      this.mark.children[0]!.scale.setScalar(1 + 0.22 * k);
    }
  }

  private updateBottle(dt: number): void {
    const l = barLiquid(this.bottleId);
    if (!this.bottle || !l) return;
    this.bottleIn = Math.min(1, this.bottleIn + dt / 0.45);
    this.tiltShown += (this.tilt - this.tiltShown) * Math.min(1, dt * 22);
    const neck = bottleNeck(l.bottle);
    // 口の広い物（缶・ピッチャー）は、浅い傾きで出る
    const wide = l.bottle === 'can' || l.bottle === 'jug' || l.bottle === 'egg' || l.bottle === 'carton';
    const a = (wide ? 0.62 : 0.95) + (wide ? 0.95 : 0.86) * this.tiltShown;
    const inK = ease(this.bottleIn);
    // 口（傾けた側の縁）が、計量グラスのまん中の上に来るように
    const tipX = JIG_AT.x + 0.004;
    const tipY = JIG.top + 0.034 + (1 - this.tiltShown) * 0.012;
    const lx = -neck.r;
    const x = tipX - (Math.cos(a) * lx - Math.sin(a) * neck.y);
    const y = tipY - (Math.sin(a) * lx + Math.cos(a) * neck.y);
    this.bottle.rotation.z = a;
    // 腕は、瓶を傾けても手前の右下から伸びたまま
    if (this.hand) (this.hand.userData.arm as THREE.Group).rotation.z = -a;
    this.bottle.position.set(x + (1 - inK) * 0.3, y + (1 - inK) * 0.02 + Math.sin(this.t * 1.7) * 0.0008, JIG_AT.z);
    this.streamOn = this.tiltShown > 0.04 ? Math.sqrt(this.tiltShown) : 0;
    this.streamFrom.set(tipX, tipY, JIG_AT.z);
    this.streamTo = JIG.y0 + Math.min(JIG.top - JIG.y0, (JIG.line - JIG.y0) * this.jigLevel);
  }

  private updateStream(): void {
    const on = this.streamOn > 0;
    this.stream.visible = this.splash.visible = on;
    if (!on) return;
    const pos = this.stream.geometry.getAttribute('position') as THREE.BufferAttribute;
    const nor = this.stream.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const f = this.streamFrom;
    const fall = Math.max(0.002, f.y - this.streamTo);
    const T = Math.sqrt((2 * fall) / 9.8);
    const vx = -0.045 * this.streamOn;
    for (let j = 0; j <= 14; j++) {
      const t = (T * j) / 14;
      const y = f.y - 4.9 * t * t;
      const x = f.x + vx * t;
      // 落ちるほど細くなり、少しゆらぐ
      const r = 0.0031 * this.streamOn * (1 - 0.4 * (j / 14)) * (1 + 0.1 * Math.sin(this.t * 34 + j * 1.3));
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        pos.setXYZ(j * 9 + i, x + Math.cos(a) * r, y, f.z + Math.sin(a) * r);
        nor.setXYZ(j * 9 + i, Math.cos(a), 0, Math.sin(a));
      }
    }
    pos.needsUpdate = nor.needsUpdate = true;
    this.splash.position.set(f.x + vx * T, this.streamTo + 0.0012, f.z);
    this.splash.scale.setScalar(0.7 + 0.5 * ((this.t * 5) % 1));
  }

  private updateMix(dt: number): void {
    if (this.pose === 'shake') {
      this.shakeAt += (this.shakeTo - this.shakeAt) * Math.min(1, dt * 17);
      const k = this.shakeAt;
      this.shaker.position.set(0.012 * k, 0.175 + 0.052 * k, 0.03 * k);
      this.shaker.rotation.set(0.24 * k + 0.12, 0, -0.38 - 0.16 * k);
    } else if (this.pose === 'stir' || this.pose === 'build') {
      this.turn += (this.turnTo - this.turn) * Math.min(1, dt * 7);
      const inner = this.pose === 'stir' ? VESSEL.stir.r - 0.014 : glassLip(this.glass).r * 0.42;
      const topY = this.pose === 'stir' ? VESSEL.stir.top : glassLip(this.glass).y;
      const bottom = this.pose === 'stir' ? VESSEL.stir.y0 + 0.012 : Math.max(0.03, glassLip(this.glass).y * 0.32);
      const a = this.turn;
      // 柄の上は手もとに置き、先だけが底で円を描く（ビルドは、そっと持ち上げる）
      const lift = this.pose === 'build' ? (0.5 - 0.5 * Math.cos(a)) * topY * 0.32 : 0;
      const tip = V.set(Math.cos(a) * inner, bottom + lift, Math.sin(a) * inner * 0.9);
      const dir = new THREE.Vector3(0.03 + Math.cos(a) * 0.006, topY + 0.12, 0.012).sub(tip).normalize();
      this.spoon.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      this.spoon.position.copy(tip).addScaledVector(dir, 0.252);
    } else if (this.pose === 'blend') {
      const j = this.spin * 0.0011;
      this.pot.position.set(Math.sin(this.t * 91) * j, BLENDER_H, Math.cos(this.t * 83) * j);
      this.blender.base.position.set(Math.sin(this.t * 77) * j * 0.6, 0, 0);
      // 渦: 上の面がくぼんで回る
      this.potTop.rotation.y += dt * 26 * this.spin;
    }
  }

  private updateMist(dt: number): void {
    const lip = glassLip(this.glass);
    this.mist.forEach((m, i) => {
      if (m.v < 0) {
        if (this.mistOn > 0 && this.pose === 'ice' && Math.random() < dt * 4) {
          m.v = 0;
          const a = Math.random() * Math.PI * 2;
          m.s.position.set(Math.cos(a) * lip.r, lip.y * (0.2 + Math.random() * 0.8), Math.sin(a) * lip.r * 0.8 + 0.02);
          m.s.visible = true;
        } else return;
      }
      m.v += dt / 1.4;
      if (m.v >= 1) {
        m.v = -1;
        m.s.visible = false;
        return;
      }
      m.s.position.y -= dt * 0.022;
      m.s.position.x += dt * 0.02 * Math.sin(i);
      m.s.scale.setScalar(0.03 + 0.06 * m.v);
      m.s.material.opacity = 0.3 * Math.sin(Math.PI * m.v);
    });
  }

  render(): void {
    const el = this.renderer.domElement;
    const W = el.clientWidth || window.innerWidth;
    const H = el.clientHeight || window.innerHeight;
    const v = this.current();
    const f = this.focus;
    const cam = this.camera;
    const cp = Math.cos(v.pitch);
    const dx = Math.sin(v.yaw) * cp;
    const dy = Math.sin(v.pitch);
    const dz = -Math.cos(v.yaw) * cp;
    cam.position.set(v.cx - dx * v.dist, v.cy - dy * v.dist, v.cz - dz * v.dist);
    cam.up.set(0, 1, 0);
    cam.lookAt(v.cx, v.cy, v.cz);
    const px = Math.min(Math.max(40, f.w) / v.w, Math.max(40, f.h) / v.h) * v.dist;
    cam.aspect = W / Math.max(1, H);
    cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(H / 2 / px)), 5, 130);
    cam.setViewOffset(W, H, W / 2 - (f.x + f.w / 2), H / 2 - (f.y + f.h / 2), W, H);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.renderer.render(this.scene, cam);
  }

  /** いま見えている絵を 1 枚（出来上がりの写真などに使わない。試験用） */
  get debug(): { pose: CraftPose; fill: number; layers: number } {
    return { pose: this.pose, fill: this.fill, layers: this.layers.length };
  }

  dispose(): void {
    for (const l of this.layers) (l.mesh.material as THREE.Material).dispose();
    if (this.rim) this.rim.geometry.dispose();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.tweens = [];
    this.scene.clear();
  }
}
