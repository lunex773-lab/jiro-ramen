// ルーレットの台に座った人の 3D（統合カジノ G5 2026-12-11）: ホイールの近くの眺め。
// 地下の部屋の代わりにこの小さな場面だけを描く（チンチロの丼と同じ。端末を重くしない）。
// 賭けている間は盤の空いた所にホイールを置き、玉が回り始めると寄って少し回り込み、止まったら出た数字のポケットへ寄る。
// どこにホイールを置くか（画面の四角）は台の画面（roulette-ui.ts）が決める（横長は左、縦長は上）

import * as THREE from 'three';
import { cached } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { RLW, RouletteWheel, type BallEvent, type BallPlan } from './roulette-wheel';

export type StageMode = 'bet' | 'spin' | 'result';

/** 画面の中の四角（CSS の px） */
export interface FocusRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CamParams {
  dist: number;
  elev: number;
  azim: number;
  /** 見る点（ホイールの中心からのずれ） */
  lx: number;
  lz: number;
  /** 四角に収める半径（m） */
  fitR: number;
  fx: number;
  fy: number;
  fw: number;
  fh: number;
}

function feltTexture(): THREE.CanvasTexture {
  return cached('rls:felt', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        c.fillStyle = '#0e4a31';
        c.fillRect(0, 0, w, h);
        // 布目（でたらめな点。規則的に並べると線に見える）
        let x = 12345;
        const rnd = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296);
        for (let i = 0; i < 2600; i++) {
          c.fillStyle = rnd() < 0.5 ? `rgba(0,0,0,${0.05 + rnd() * 0.06})` : `rgba(255,255,255,${0.015 + rnd() * 0.02})`;
          c.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
        }
      },
      { repeat: true },
    ),
  );
}

export class RouletteStage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.02, 30);
  readonly wheel = new RouletteWheel({ seg: 128 });
  private owned: { dispose(): void }[] = [];
  private mode: StageMode = 'bet';
  private focus: FocusRect = { x: 0, y: 0, w: 1, h: 1 };
  private cur: CamParams | null = null;
  private time = 0;
  /** 今の眺め方になった時刻 */
  private modeAt = 0;
  /** 出た数字（寄るポケット） */
  private resultN: number | null = null;
  private look = new THREE.Vector3();
  /** 玉の動きの知らせ（音・読み上げ） */
  onBall: ((e: BallEvent, plan: BallPlan) => void) | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    const sc = this.scene;
    sc.background = new THREE.Color('#0b0705');
    sc.fog = new THREE.Fog('#0b0705', 2.2, 5.5);
    // 台（羅紗）と、ホイールを囲む木の台座・金の縁
    const feltMat = new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 0.95, color: '#ffffff' });
    (feltMat.map as THREE.Texture).repeat.set(10, 10);
    const felt = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), feltMat);
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = -0.002;
    sc.add(felt);
    const baseGeo = new THREE.CylinderGeometry(RLW.rim + 0.07, RLW.rim + 0.09, 0.03, 96);
    baseGeo.translate(0, -0.012, 0);
    const baseMat = new THREE.MeshStandardMaterial({ color: '#2a1208', roughness: 0.3, metalness: 0.05 });
    sc.add(new THREE.Mesh(baseGeo, baseMat));
    const ringGeo = new THREE.TorusGeometry(RLW.rim + 0.08, 0.006, 6, 96);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshStandardMaterial({ color: '#d4ad55', roughness: 0.25, metalness: 0.95 });
    sc.add(new THREE.Mesh(ringGeo, ringMat));
    this.owned.push(felt.geometry, feltMat, baseGeo, baseMat, ringGeo, ringMat);
    sc.add(this.wheel.group);
    // 明かり: 真上の吊り灯（暖かい）・手前からの柔らかい光・周りの暗い暖色
    sc.add(new THREE.HemisphereLight('#ffe9c8', '#2a1a10', 0.85));
    const lamp = new THREE.SpotLight('#ffe2b0', 9, 4, 0.75, 0.55, 1.2);
    lamp.position.set(0.1, 1.6, 0.2);
    lamp.target.position.set(0, 0, 0);
    sc.add(lamp, lamp.target);
    const key = new THREE.DirectionalLight('#fff1dc', 0.9);
    key.position.set(-0.6, 1.2, 1.1);
    sc.add(key);
    this.wheel.onEvent = (e, p) => this.onBall?.(e, p);
  }

  /** ホイールを置く四角と眺め方 */
  setFocus(rect: FocusRect, mode: StageMode, result: number | null): void {
    this.focus = rect;
    if (mode !== this.mode) this.modeAt = this.time;
    this.mode = mode;
    this.resultN = result;
  }

  private target(): CamParams {
    const f = this.focus;
    if (this.mode === 'result' && this.resultN !== null) {
      // 出た数字のポケットへ寄る（玉の上から、少し手前）
      // 玉の外側から見る（数字が正しい向きで読める）。回る中心と一緒にゆっくり回り込む
      const p = this.wheel.ball.position;
      return { dist: 0.5, elev: 1.0, azim: Math.atan2(p.x, p.z), lx: p.x * 0.92, lz: p.z * 0.92, fitR: 0.14, fx: f.x, fy: f.y, fw: f.w, fh: f.h };
    }
    if (this.mode === 'spin') {
      // 寄って、ゆっくり回り込む
      return { dist: 1.05, elev: 0.86, azim: Math.sin(this.time * 0.25) * 0.28, lx: 0, lz: 0, fitR: 0.52, fx: f.x, fy: f.y, fw: f.w, fh: f.h };
    }
    return { dist: 1.3, elev: 0.98, azim: Math.sin(this.time * 0.12) * 0.08, lx: 0, lz: 0, fitR: 0.56, fx: f.x, fy: f.y, fw: f.w, fh: f.h };
  }

  update(dt: number): void {
    this.time += dt;
    this.wheel.update(dt);
    const tg = this.target();
    if (!this.cur) this.cur = { ...tg };
    else {
      // 寄った後は玉（回る中心と一緒に動く）にしっかり付いていく
      const rate = this.mode === 'result' ? 1.6 + 6 * Math.min(1, Math.max(0, this.time - this.modeAt - 0.6) / 1.2) : 2.4;
      const k = Math.min(1, dt * rate);
      for (const key of Object.keys(tg) as (keyof CamParams)[]) {
        // 回り込みの角度は近い向きへ（-π と π をまたぐときに 1 周しないように）
        const d = key === 'azim' ? Math.atan2(Math.sin(tg.azim - this.cur.azim), Math.cos(tg.azim - this.cur.azim)) : tg[key] - this.cur[key];
        this.cur[key] += d * k;
      }
    }
  }

  render(): void {
    const el = this.renderer.domElement;
    const W = el.clientWidth || window.innerWidth;
    const H = el.clientHeight || window.innerHeight;
    const c = this.cur ?? this.target();
    const cam = this.camera;
    cam.aspect = W / Math.max(1, H);
    // 見る点の周りに置く（elev は水平からの角度、azim は手前からの回り込み）
    this.look.set(c.lx, 0.03, c.lz);
    cam.position.set(c.lx + Math.sin(c.azim) * Math.cos(c.elev) * c.dist, 0.03 + Math.sin(c.elev) * c.dist, c.lz + Math.cos(c.azim) * Math.cos(c.elev) * c.dist);
    cam.lookAt(this.look);
    // 四角に収まる画角（短い辺に半径 fitR が収まる）と、四角の中心に見る点が来るずらし
    const side = Math.max(40, Math.min(c.fw, c.fh));
    const half = Math.atan((c.fitR / c.dist) * (H / side));
    cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(half * 2), 8, 85);
    cam.setViewOffset(W, H, W / 2 - (c.fx + c.fw / 2), H / 2 - (c.fy + c.fh / 2), W, H);
    cam.updateProjectionMatrix();
    this.renderer.render(this.scene, cam);
  }

  dispose(): void {
    this.wheel.dispose();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.scene.clear();
  }
}
