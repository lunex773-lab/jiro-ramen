// シックボーの台に座った人の 3D（統合カジノ G7 2026-12-15）: 電動シェーカーの近くの眺め。
// 地下の部屋の代わりにこの小さな場面だけを描く（ルーレット・チンチロと同じ。端末を重くしない）。
// 羅紗には部屋の台と同じ盤を印刷し、結果を見せる間は当たりの所が下から光る。
// 賭けている間は斜め上からドームを眺め、震え始めると寄って少し回り込み、止まると上から出目を見下ろす。
// どこにシェーカーを置くか（画面の四角）は台の画面（sicbo-ui.ts）が決める（横長は左、縦長は上）

import * as THREE from 'three';
import { canvasTexture } from '../render/models/textures';
import { drawSicboFelt, SB_FELT, SB_SHAKER_AT } from './sicbo-layout';
import { SicboShaker } from './sicbo-shaker';

export type SbStageMode = 'bet' | 'shake' | 'result';

export interface FocusRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Cam {
  dist: number;
  elev: number;
  azim: number;
  /** 四角に収める半径（m） */
  fitR: number;
  /** 見る点の高さ */
  ly: number;
}

const FELT_W = 1536;
const FELT_H = Math.round((FELT_W * (SB_FELT.b1 - SB_FELT.b0)) / (SB_FELT.a1 - SB_FELT.a0));

export class SicboStage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.01, 12);
  readonly shaker = new SicboShaker({ detail: 'high' });
  private owned: { dispose(): void }[] = [];
  private feltTex: THREE.CanvasTexture;
  private feltCanvas: HTMLCanvasElement;
  private litKey = '';
  private minBet = 0;
  private mode: SbStageMode = 'bet';
  private focus: FocusRect = { x: 0, y: 0, w: 1, h: 1 };
  private cur: Cam | null = null;
  private time = 0;
  private look = new THREE.Vector3();
  private glow: THREE.PointLight;

  constructor(private renderer: THREE.WebGLRenderer) {
    const sc = this.scene;
    sc.background = new THREE.Color('#0d0607');
    sc.fog = new THREE.Fog('#0d0607', 1.4, 4.2);
    // 羅紗（盤の印刷。シェーカーが原点、ディーラーの側が奥〔-z〕、席から見て右が +x）
    this.feltTex = canvasTexture(FELT_W, FELT_H, () => {}, { mipmaps: true });
    this.feltCanvas = this.feltTex.image as HTMLCanvasElement;
    const fw = SB_FELT.a1 - SB_FELT.a0;
    const fh = SB_FELT.b1 - SB_FELT.b0;
    const feltGeo = new THREE.PlaneGeometry(fw, fh);
    feltGeo.rotateX(-Math.PI / 2);
    const feltMat = new THREE.MeshStandardMaterial({ map: this.feltTex, roughness: 0.92, color: '#ffffff' });
    const felt = new THREE.Mesh(feltGeo, feltMat);
    felt.position.set((SB_FELT.a0 + SB_FELT.a1) / 2 - SB_SHAKER_AT.a, -0.05, -((SB_FELT.b0 + SB_FELT.b1) / 2 - SB_SHAKER_AT.b));
    sc.add(felt);
    // 羅紗の外（木の縁）
    const woodGeo = new THREE.PlaneGeometry(8, 8);
    woodGeo.rotateX(-Math.PI / 2);
    const woodMat = new THREE.MeshStandardMaterial({ color: '#1c0d07', roughness: 0.5 });
    const wood = new THREE.Mesh(woodGeo, woodMat);
    wood.position.y = -0.052;
    sc.add(wood);
    this.owned.push(feltGeo, feltMat, this.feltTex, woodGeo, woodMat);
    this.shaker.group.position.set(0, 0, 0);
    sc.add(this.shaker.group);
    // 明かり: 真上の吊り灯（暖かい）・手前の柔らかい光・ドームの中の光（震える間に赤く明るく）
    sc.add(new THREE.HemisphereLight('#ffe9c8', '#2a1012', 0.9));
    const lamp = new THREE.SpotLight('#ffe2b0', 6, 3, 0.7, 0.6, 1.2);
    lamp.position.set(0.05, 1.3, 0.25);
    lamp.target.position.set(0, 0, 0);
    sc.add(lamp, lamp.target);
    const key = new THREE.DirectionalLight('#fff1dc', 0.8);
    key.position.set(-0.5, 1.0, 0.9);
    sc.add(key);
    this.glow = new THREE.PointLight('#ff6a3a', 0, 0.5, 2);
    this.glow.position.set(0, 0.04, 0);
    sc.add(this.glow);
  }

  /** 羅紗の印刷（最低額・光らせる所）。変わったときだけ描き直す */
  setFelt(minBet: number, lit: readonly string[] | null): void {
    const key = `${minBet}:${lit ? [...lit].sort().join(',') : ''}`;
    if (key === this.litKey) return;
    this.litKey = key;
    this.minBet = minBet;
    const c = this.feltCanvas.getContext('2d');
    if (!c) return;
    drawSicboFelt(c, FELT_W, FELT_H, this.minBet, lit ? new Set(lit) : null);
    this.feltTex.needsUpdate = true;
  }

  setFocus(rect: FocusRect, mode: SbStageMode): void {
    this.focus = rect;
    this.mode = mode;
  }

  private target(): Cam {
    if (this.mode === 'result') return { dist: 0.36, elev: 1.25, azim: 0, fitR: 0.125, ly: 0.005 };
    if (this.mode === 'shake') return { dist: 0.42, elev: 0.62, azim: Math.sin(this.time * 0.6) * 0.32, fitR: 0.12, ly: 0.035 };
    return { dist: 0.6, elev: 0.72, azim: Math.sin(this.time * 0.15) * 0.1, fitR: 0.16, ly: 0.03 };
  }

  update(dt: number): void {
    this.time += dt;
    this.shaker.update(dt);
    this.glow.intensity = this.shaker.busy() ? 0.5 + 0.3 * Math.abs(Math.sin(this.time * 18)) : 0;
    const tg = this.target();
    if (!this.cur) this.cur = { ...tg };
    else {
      const k = Math.min(1, dt * 2.2);
      for (const key of Object.keys(tg) as (keyof Cam)[]) this.cur[key] += (tg[key] - this.cur[key]) * k;
    }
  }

  render(): void {
    const el = this.renderer.domElement;
    const W = el.clientWidth || window.innerWidth;
    const H = el.clientHeight || window.innerHeight;
    const c = this.cur ?? this.target();
    const f = this.focus;
    const cam = this.camera;
    cam.aspect = W / Math.max(1, H);
    this.look.set(0, c.ly, 0);
    cam.position.set(Math.sin(c.azim) * Math.cos(c.elev) * c.dist, c.ly + Math.sin(c.elev) * c.dist, Math.cos(c.azim) * Math.cos(c.elev) * c.dist);
    cam.lookAt(this.look);
    const side = Math.max(40, Math.min(f.w, f.h));
    const half = Math.atan((c.fitR / c.dist) * (H / side));
    cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(half * 2), 8, 85);
    cam.setViewOffset(W, H, W / 2 - (f.x + f.w / 2), H / 2 - (f.y + f.h / 2), W, H);
    cam.updateProjectionMatrix();
    this.renderer.render(this.scene, cam);
  }

  dispose(): void {
    this.shaker.dispose();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.scene.clear();
  }
}
