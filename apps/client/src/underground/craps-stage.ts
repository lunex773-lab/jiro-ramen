// クラップスの台に座った人の 3D（統合カジノ G8 2026-12-15）: 桶の形の台の近くの眺め。
// 地下の部屋の代わりにこの小さな場面だけを描く（シックボー・ルーレットと同じ。端末を重くしない）。
// 賭けている間はシューターの肩ごしに、手前のサイコロと投げる先の端（ピラミッドの壁）を眺め、投げるとサイコロを後ろから追い、
// 止まると上から 2 つの出目を見下ろす（離れて止まっても両方が入る）。どこに描くか（画面の四角）は台の画面（craps-ui.ts）が決める（横長は左、縦長は上）

import * as THREE from 'three';
import { CrapsDice } from './craps-dice';
import { CrapsTable } from './craps-table';
import { CR_SEAT_A, crThrowDir } from './craps-layout';

export type CrStageMode = 'bet' | 'roll' | 'result';

export interface FocusRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Cam {
  px: number;
  py: number;
  pz: number;
  lx: number;
  ly: number;
  lz: number;
  /** 四角に収める半分の幅・高さ（m。見る点のまわり） */
  fw: number;
  fh: number;
}

export class CrapsStage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.01, 14);
  readonly table: CrapsTable;
  readonly dice = new CrapsDice('high');
  private owned: { dispose(): void }[] = [];
  private mode: CrStageMode = 'bet';
  private focus: FocusRect = { x: 0, y: 0, w: 1, h: 1 };
  private cur: Cam | null = null;
  private time = 0;
  /** 投げる向き（+1 は右の端へ。シューター・投げた人の席から）、追っているサイコロの真ん中（なめらかに）と 2 つの離れ（a・b の向き） */
  private dir = 1;
  private track = new THREE.Vector3();
  private sepX = 0.05;
  private sepZ = 0.05;
  private tmp = new THREE.Vector3();
  private look = new THREE.Vector3();

  constructor(
    private renderer: THREE.WebGLRenderer,
    minBet: number,
  ) {
    const sc = this.scene;
    sc.background = new THREE.Color('#0c0708');
    sc.fog = new THREE.Fog('#0c0708', 2.6, 7);
    this.table = new CrapsTable({ detail: 'high', minBet, feltW: 2048 });
    sc.add(this.table.group);
    this.table.group.add(this.dice.group);
    // 床（深い赤の絨毯）
    const floorGeo = new THREE.PlaneGeometry(12, 12);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({ color: '#2a0c10', roughness: 0.95 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.72;
    sc.add(floor);
    this.owned.push(floorGeo, floorMat);
    // 明かり: 台の上の長い吊り灯（暖かい）・手前の柔らかい光
    sc.add(new THREE.HemisphereLight('#ffe9c8', '#1a0c10', 0.85));
    for (const x of [-0.9, 0.9]) {
      const lamp = new THREE.SpotLight('#ffe6bc', 7, 4, 0.75, 0.6, 1.2);
      lamp.position.set(x, 2.2, 0.1);
      lamp.target.position.set(x, 0, 0);
      sc.add(lamp, lamp.target);
    }
    const key = new THREE.DirectionalLight('#fff1dc', 0.7);
    key.position.set(-0.6, 1.6, 1.4);
    sc.add(key);
    this.track.set(0, 0, 0.36);
  }

  /** seat: 賭けている間はシューター、投げたあとは投げた人の席（いなければ −1） */
  setFocus(rect: FocusRect, mode: CrStageMode, seat: number): void {
    this.focus = rect;
    this.mode = mode;
    const s = seat >= 0 && seat < CR_SEAT_A.length ? seat : 1;
    this.dir = crThrowDir(s);
  }

  private target(): Cam {
    const t = this.track;
    const d = this.dir;
    if (this.mode === 'result') {
      // 真上から少し手前に倒して、2 つの出目が入る広さ（横は a の離れ、縦は b の離れ）。
      // 出目の大きな表示（上）に重ならないよう、サイコロは四角の真ん中より下に（その分だけ縦を広く）
      const fw = Math.max(0.075, this.sepX * 0.5 + 0.045);
      const fz = Math.max(0.05, this.sepZ * 0.5 + 0.04);
      const up = fz * 0.4;
      const fh = fz + up;
      return { px: t.x, py: 0.08 + Math.max(fw, fh) * 2.4, pz: t.z + fh * 0.3, lx: t.x, ly: 0, lz: t.z - up, fw, fh };
    }
    if (this.mode === 'roll') return { px: t.x - d * 0.75, py: 0.62, pz: t.z + 0.62, lx: t.x + d * 0.12, ly: 0, lz: t.z - 0.04, fw: 0.42, fh: 0.3 };
    // シューターの肩ごし: 真ん中にシューターの前のサイコロ、奥に投げる先の端の壁（投げると、そのまま後ろから追う）
    const sway = Math.sin(this.time * 0.15) * 0.02;
    return { px: t.x - d * 0.58, py: 0.5 + sway, pz: t.z + 0.2, lx: t.x + d * 0.08, ly: 0, lz: t.z - 0.05, fw: 0.24, fh: 0.2 };
  }

  update(dt: number): void {
    this.time += dt;
    this.dice.update(dt);
    this.table.update(dt);
    // サイコロの真ん中を追う（転がる間は速く、ほかはゆっくり）
    this.dice.center(this.tmp);
    this.track.lerp(this.tmp, Math.min(1, dt * (this.mode === 'roll' ? 7 : 3)));
    const [d0, d1] = this.dice.dice;
    const k = Math.min(1, dt * 4);
    this.sepX += (Math.abs(d0!.position.x - d1!.position.x) - this.sepX) * k;
    this.sepZ += (Math.abs(d0!.position.z - d1!.position.z) - this.sepZ) * k;
    const tg = this.target();
    if (!this.cur) this.cur = { ...tg };
    else {
      const k = Math.min(1, dt * (this.mode === 'roll' ? 3.2 : 2.2));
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
    cam.position.set(c.px, c.py, c.pz);
    this.look.set(c.lx, c.ly, c.lz);
    cam.lookAt(this.look);
    // 四角に収める: 縦は fh、横は fw が入る画角（広い方）
    const dist = cam.position.distanceTo(this.look);
    const fw = Math.max(40, f.w);
    const fh = Math.max(40, f.h);
    const halfV = Math.atan((c.fh / dist) * (H / fh));
    const halfH = Math.atan((c.fw / dist) * (H / fw));
    cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.max(halfV, halfH) * 2), 8, 90);
    cam.setViewOffset(W, H, W / 2 - (f.x + f.w / 2), H / 2 - (f.y + f.h / 2), W, H);
    cam.updateProjectionMatrix();
    this.renderer.render(this.scene, cam);
  }

  dispose(): void {
    this.dice.dispose();
    this.table.dispose();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.scene.clear();
  }
}
