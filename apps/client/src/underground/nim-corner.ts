// 地下 2 階の部屋のニム零式の台（2026-12-23。docs/NIM_ZERO_PLAN.md。オーナーの設計書: 黒×金の 4 人卓・中央に合計）。
//   ・八角の台（黒い漆の脚と天板・金の象嵌・0〜10 の目盛りの輪）、黒革の椅子 4 つ、吊り灯と看板、参加費の札。ディーラーはいない
//   ・まん中に金の柱と、四方のどこからでも読める合計の表示。合計が増えるたびに輪が光り、8・9 は赤く脈打つ
//   ・動く物: 席の前の 4 枚の札（出した札は表・残りは裏）と、賭けた額の分のチップ
// 点光源は増やさない（iPhone の重さ）。札は席ごとに 1 枚の板、合計の表示と輪はそれぞれ 1 枚の絵（変わったときだけ描き直す）。
// 残りの手札の数字は、だれのものもここには出ない（自分の手札も、横で見ている人の画面と同じように裏のまま）

import * as THREE from 'three';
import { NZ, UG_MAP, ugLevelOf, type NzView, type UgTableDef } from '@jiro/core';
import { cached, GeoBuilder, meshesFromMerged } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { G, grandChair, limitSign, rug, std, tableLamp } from './grand-scene';
import { nzRunning, NZ_TENSE } from './nim-logic';
import { pfGlowTex } from './pitfall-art';

/** 天板の高さ */
const TOP = 0.846;
const CHIPS = 16;
const CHIP_H = 0.0075;
const CHIP_COL = ['#1a1613', '#d9ae4d', '#3a3128', '#f0dca6'];
const SERIF = "Georgia, 'Times New Roman', serif";
/** 1 席の札の絵（4 枚分） */
const CW = 256;
const CH = 96;
/** 八角形の、辺までの長さ → 角までの長さ */
const OCT = 1 / Math.cos(Math.PI / 8);

const M = {
  chair: () => std('nzChair', { color: '#0d0c0d', roughness: 0.4 }),
  rug: () => std('nzRug', { color: '#0f0d0c', roughness: 0.98 }),
  top: () =>
    cached('nztop', () => {
      const tex = canvasTexture(1024, 1024, (c, w) => {
        const o = w / 2;
        const g = c.createRadialGradient(o, o, 40, o, o, o);
        g.addColorStop(0, '#2c2620');
        g.addColorStop(0.55, '#14110f');
        g.addColorStop(1, '#080707');
        c.fillStyle = g;
        c.fillRect(0, 0, w, w);
        // 漆の細かい金粉
        for (let i = 0; i < 1500; i++) {
          c.fillStyle = `rgba(226,189,107,${0.04 + ((i * 7) % 6) * 0.02})`;
          c.fillRect((i * 353) % w, (i * 911) % w, 1 + (i % 2), 1 + (i % 2));
        }
        c.strokeStyle = '#d9b25f';
        c.fillStyle = '#d9b25f';
        const oct = (r: number, lw: number) => {
          c.lineWidth = lw;
          c.beginPath();
          for (let i = 0; i <= 8; i++) {
            const a = ((i + 0.5) * Math.PI) / 4;
            c[i ? 'lineTo' : 'moveTo'](o + Math.sin(a) * r, o - Math.cos(a) * r);
          }
          c.stroke();
        };
        oct(o * 0.955, 7);
        oct(o * 0.915, 2);
        // 角へ向かう線（席の区切り）
        c.lineWidth = 2.5;
        for (let i = 0; i < 4; i++) {
          const a = ((i + 0.5) * Math.PI) / 2;
          c.beginPath();
          c.moveTo(o + Math.sin(a) * o * 0.47, o - Math.cos(a) * o * 0.47);
          c.lineTo(o + Math.sin(a) * o * 0.84, o - Math.cos(a) * o * 0.84);
          c.stroke();
        }
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = `700 37px ${SERIF}`;
        for (let i = 0; i < 4; i++) {
          c.save();
          c.translate(o, o);
          c.rotate((i * Math.PI) / 2);
          c.fillText('NIM  ZERO', 0, o * 0.79);
          c.restore();
        }
      });
      return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.34, metalness: 0.2 });
    }),
};

interface Lay {
  mesh: THREE.Mesh;
  c: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  key: string;
  home: THREE.Vector3;
  t: number;
  want: boolean;
}

interface Entry {
  def: UgTableDef;
  lays: Lay[];
  chips: THREE.InstancedMesh;
  stack: number[];
  goal: number[];
  spots: THREE.Vector3[];
  face: { c: CanvasRenderingContext2D; tex: THREE.CanvasTexture; key: string };
  ring: { c: CanvasRenderingContext2D; tex: THREE.CanvasTexture; mat: THREE.MeshBasicMaterial; key: string };
  glow: THREE.Mesh;
  crystal: THREE.Mesh;
  view: NzView | null;
}

export class NimCorner {
  readonly group = new THREE.Group();
  private tables = new Map<string, Entry>();
  private owned: { dispose(): void }[] = [];
  private time = 0;
  private dummy = new THREE.Object3D();

  constructor() {
    const grand = UG_MAP.floors.find((f) => f.id === 'grand');
    if (!grand) return;
    for (const t of UG_MAP.tables) if (t.game === 'nimzero' && ugLevelOf(t.pos) === 2) this.tables.set(t.id, this.build(t, grand.h));
  }

  private own<T extends { dispose(): void }>(o: T): T {
    this.owned.push(o);
    return o;
  }

  private canvas(w: number, hgt: number): { c: CanvasRenderingContext2D; tex: THREE.CanvasTexture } {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = hgt;
    const tex = this.own(new THREE.CanvasTexture(cv));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return { c: cv.getContext('2d')!, tex };
  }

  private build(t: UgTableDef, ceil: number): Entry {
    const b = new GeoBuilder();
    const P = t.pos;
    const put = { x: P.x, z: P.z, ry: t.yaw };
    // 八角の柱（平らな辺が席を向く）
    const oct = (r0: number, r1: number, hgt: number, open = false) => new THREE.CylinderGeometry(r0 * OCT, r1 * OCT, hgt, 8, 1, open).rotateY(Math.PI / 8);
    rug(b, M.rug(), { x0: P.x - 2.1, z0: P.z - 2.4, x1: P.x + 2.1, z1: P.z + 2.4 }, 0.06);
    const R = t.w / 2;
    // ── 脚（黒い漆の八角・金の帯）→ 広がる受け → 天板 ──
    b.add(G.lacquer(), oct(0.44, 0.6, 0.1), { ...put, y: 0.05 });
    b.add(G.gold(), oct(0.452, 0.452, 0.02, true), { ...put, y: 0.108 });
    b.add(G.lacquer(), oct(0.34, 0.42, 0.5), { ...put, y: 0.36 });
    b.add(G.gold(), oct(0.352, 0.352, 0.03, true), { ...put, y: 0.6 });
    b.add(G.lacquer(), oct(R - 0.12, 0.36, 0.13), { ...put, y: 0.675 });
    b.add(G.lacquer(), oct(R, R - 0.03, 0.1), { ...put, y: 0.79 });
    b.add(G.gold(), oct(R + 0.006, R + 0.006, 0.022, true), { ...put, y: 0.79 });
    b.add(G.gold(), oct(R + 0.003, R + 0.003, 0.008, true), { ...put, y: 0.838 });
    // 角の向きは、形を回すのではなく作り始めの角度で決める（絵は台の向きのまま貼られる）
    b.add(M.top(), new THREE.CircleGeometry(R * OCT, 8, Math.PI / 8).rotateX(-Math.PI / 2), { ...put, y: TOP - 0.004 });
    // ── まん中の柱と、四方の表示の枠 ──
    b.add(G.gold(), oct(0.17, 0.2, 0.02), { ...put, y: TOP + 0.01 });
    b.add(G.lacquer(), oct(0.08, 0.12, 0.09), { ...put, y: TOP + 0.06 });
    const fy = TOP + 0.21;
    b.box(G.lacquer(), 0.29, 0.21, 0.29, { x: P.x, y: fy, z: P.z, ry: t.yaw });
    for (const k of [-1, 1]) b.box(G.gold(), 0.31, 0.014, 0.31, { x: P.x, y: fy + k * 0.108, z: P.z, ry: t.yaw });
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) b.box(G.gold(), 0.016, 0.21, 0.016, { x: P.x + sx * 0.147, y: fy, z: P.z + sz * 0.147 });
    b.add(G.gold(), oct(0.03, 0.1, 0.05), { ...put, y: fy + 0.14 });
    for (const s of t.seats) grandChair(b, s, P, M.chair());
    limitSign(b, t, [{ text: 'NIM ZERO', size: 72 }, { text: `ANTE ¥${(t.minBet ?? 0).toLocaleString('en-US')}`, size: 50, color: '#fff0c8' }, { text: '4 人・3 ラウンド', size: 44 }], 0.62, 0.62, TOP);
    tableLamp(b, t, ceil, 'ニム零式', `ANTE ¥${(t.minBet ?? 0).toLocaleString('ja-JP')}`);
    this.group.add(meshesFromMerged(b.merged()));

    // ── 合計の表示（四方とも同じ絵） ──
    const face = this.canvas(256, 192);
    const faceMat = this.own(new THREE.MeshBasicMaterial({ map: face.tex }));
    const plate = this.own(new THREE.PlaneGeometry(0.272, 0.2));
    for (let k = 0; k < 4; k++) {
      const m = new THREE.Mesh(plate, faceMat);
      const a = (k * Math.PI) / 2 + t.yaw;
      m.position.set(P.x + Math.sin(a) * 0.1462, fy, P.z + Math.cos(a) * 0.1462);
      m.rotation.y = a;
      this.group.add(m);
    }
    // ── 天板の 10 の目盛りの輪と光 ──
    const flat = (size: number, mat: THREE.Material, y: number) => {
      const m = new THREE.Mesh(this.own(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2)), mat);
      m.position.set(P.x, y, P.z);
      m.rotation.y = t.yaw;
      this.group.add(m);
      return m;
    };
    const glow = flat(1.5, this.own(new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#ffcf6a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })), TOP + 0.002);
    const ring = this.canvas(512, 512);
    const ringMat = this.own(new THREE.MeshBasicMaterial({ map: ring.tex, transparent: true, depthWrite: false }));
    flat(0.92, ringMat, TOP + 0.004);
    // 柱の上の水晶（ゆっくり回る）
    const crystal = new THREE.Mesh(this.own(new THREE.OctahedronGeometry(0.036)), this.own(new THREE.MeshStandardMaterial({ color: '#ffe9b8', emissive: '#e2a63a', emissiveIntensity: 1.1, roughness: 0.15, metalness: 0.2 })));
    crystal.position.set(P.x, fy + 0.205, P.z);
    this.group.add(crystal);

    // ── 席の前の札とチップ ──
    const lays: Lay[] = [];
    const spots: THREE.Vector3[] = [];
    for (const s of t.seats) {
      const d = Math.hypot(P.x - s.x, P.z - s.z);
      const ux = (P.x - s.x) / d;
      const uz = (P.z - s.z) / d;
      const home = new THREE.Vector3(P.x - ux * 0.66, TOP + 0.006, P.z - uz * 0.66);
      const cv = this.canvas(CW, CH);
      const mesh = new THREE.Mesh(this.own(new THREE.PlaneGeometry(0.4, 0.15).rotateX(-Math.PI / 2)), this.own(new THREE.MeshStandardMaterial({ map: cv.tex, transparent: true, alphaTest: 0.05, roughness: 0.55 })));
      mesh.position.copy(home);
      mesh.rotation.y = Math.atan2(-ux, -uz);
      mesh.visible = false;
      this.group.add(mesh);
      lays.push({ mesh, ...cv, key: '', home, t: 0, want: false });
      spots.push(new THREE.Vector3(home.x - uz * 0.27, TOP, home.z + ux * 0.27));
    }
    const chips = new THREE.InstancedMesh(this.own(new THREE.CylinderGeometry(0.021, 0.021, CHIP_H * 0.92, 14)), this.own(new THREE.MeshStandardMaterial({ roughness: 0.45 })), t.seats.length * CHIPS);
    const col = new THREE.Color();
    for (let i = 0; i < t.seats.length * CHIPS; i++) {
      chips.setColorAt(i, col.set(CHIP_COL[Math.floor((i % CHIPS) / 4) % CHIP_COL.length]!));
      chips.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    }
    chips.frustumCulled = false;
    this.group.add(chips);
    const e: Entry = { def: t, lays, chips, stack: t.seats.map(() => 0), goal: t.seats.map(() => 0), spots, face: { ...face, key: '' }, ring: { ...ring, mat: ringMat, key: '' }, glow, crystal, view: null };
    this.paintFace(e);
    this.paintRing(e);
    return e;
  }

  setView(v: NzView): void {
    const e = this.tables.get(v.id);
    if (!e) return;
    e.view = v;
    const run = nzRunning(v) && v.phase !== 'prep';
    v.seats.forEach((s, i) => {
      const l = e.lays[i];
      if (!l) return;
      const on = run && !!s?.inRound && !s.fold && !s.out;
      l.want = on;
      if (on) this.paintLay(l, v.plays.filter((p) => p.s === i).map((p) => p.v), s!.n);
      const row = v.result?.rows.find((r) => r.seat === i);
      const n = v.phase === 'result' ? (row?.won ?? 0) : run && s?.inRound ? s.bet : 0;
      e.goal[i] = n <= 0 ? 0 : Math.min(CHIPS, 3 + Math.round(Math.log2(n / v.ante + 1) * 2));
    });
    this.paintFace(e);
    this.paintRing(e);
  }

  /** 席の前の 4 枚（出した札は表・残りは裏） */
  private paintLay(l: Lay, played: number[], left: number): void {
    const key = `${played.join('')}/${left}`;
    if (l.key === key) return;
    l.key = key;
    const c = l.c;
    c.clearRect(0, 0, CW, CH);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let k = 0; k < played.length + left && k < NZ.hand; k++) {
      const v = played[k];
      const x = 3 + k * 63;
      c.beginPath();
      c.roundRect(x, 3, 58, 90, 7);
      c.fillStyle = v === undefined ? '#100d0b' : '#f7f0dd';
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = '#cfa550';
      c.stroke();
      if (v === undefined) {
        c.lineWidth = 2;
        c.beginPath();
        c.arc(x + 29, 48, 17, 0, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.moveTo(x + 17, 60);
        c.lineTo(x + 41, 36);
        c.stroke();
        continue;
      }
      c.fillStyle = v === 0 ? '#8a6420' : v === 3 ? '#a3142b' : '#17120c';
      c.font = `700 62px ${SERIF}`;
      c.fillText(String(v), x + 29, 51);
    }
    l.tex.needsUpdate = true;
  }

  /** まん中の表示: 札の番は合計、ほかはラウンドや空席 */
  private paintFace(e: Entry): void {
    const v = e.view;
    const run = !!v && nzRunning(v);
    const count = run && (v.phase === 'play' || v.phase === 'fall' || v.phase === 'result');
    const n = v ? v.seats.filter((s) => s).length : 0;
    const [small, big] = count ? ['TOTAL', String(v.total)] : run ? ['ROUND', `${Math.max(1, v.round)}/${NZ.rounds}`] : v?.phase === 'final' ? ['FINAL', '零'] : n > 0 ? ['PLAYERS', `${n}/${NZ.seats}`] : ['NIM ZERO', '零'];
    const heat = count && v.total >= NZ.bust ? 2 : count && v.total >= NZ_TENSE ? 1 : 0;
    const key = `${small}|${big}|${heat}`;
    if (e.face.key === key) return;
    e.face.key = key;
    const c = e.face.c;
    const g = c.createLinearGradient(0, 0, 0, 192);
    g.addColorStop(0, heat === 2 ? '#5a0a14' : heat === 1 ? '#321008' : '#1a1510');
    g.addColorStop(1, '#060505');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 192);
    c.strokeStyle = heat === 2 ? '#ff6a5a' : '#d9b25f';
    c.lineWidth = 4;
    c.strokeRect(9, 9, 238, 174);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = heat === 2 ? '#ffb4a4' : '#d9b25f';
    c.font = `700 25px ${SERIF}`;
    c.fillText(small!, 128, 33);
    c.fillStyle = heat === 2 ? '#ff7a66' : heat === 1 ? '#ffb347' : '#ffe6a8';
    c.font = `700 ${big!.length > 2 ? 92 : 128}px ${SERIF}`;
    c.fillText(big!, 128, 114);
    e.face.tex.needsUpdate = true;
  }

  /** 天板の 10 の目盛り */
  private paintRing(e: Entry): void {
    const v = e.view;
    const on = v && nzRunning(v) && (v.phase === 'play' || v.phase === 'fall' || v.phase === 'result') ? Math.min(NZ.bust, v.total) : 0;
    const key = String(on);
    if (e.ring.key === key) return;
    e.ring.key = key;
    const c = e.ring.c;
    c.clearRect(0, 0, 512, 512);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 30px ${SERIF}`;
    for (let i = 0; i < NZ.bust; i++) {
      const a0 = -Math.PI / 2 + (i * Math.PI) / 5 + 0.04;
      const a1 = a0 + Math.PI / 5 - 0.08;
      const lit = i < on;
      c.strokeStyle = lit ? (i >= 9 ? '#ff4a3a' : i >= 7 ? '#ff9a3a' : '#ffd97a') : 'rgba(217,178,95,0.28)';
      c.lineWidth = lit ? 20 : 8;
      c.beginPath();
      c.arc(256, 256, 226, a0, a1);
      c.stroke();
      const m = (a0 + a1) / 2;
      c.fillStyle = lit ? '#ffe9b0' : 'rgba(217,178,95,0.55)';
      c.save();
      c.translate(256 + Math.cos(m) * 188, 256 + Math.sin(m) * 188);
      c.rotate(m + Math.PI / 2);
      c.fillText(String(i + 1), 0, 0);
      c.restore();
    }
    e.ring.tex.needsUpdate = true;
  }

  update(dt: number): void {
    this.time += dt;
    for (const e of this.tables.values()) {
      const v = e.view;
      e.lays.forEach((l, i) => {
        const to = l.want ? 1 : 0;
        if (l.t === to) return;
        l.t = to > l.t ? Math.min(1, l.t + dt * (2 - i * 0.15)) : Math.max(0, l.t - dt * 3);
        const k = 1 - (1 - l.t) ** 3;
        l.mesh.visible = l.t > 0.02;
        l.mesh.position.set(e.def.pos.x + (l.home.x - e.def.pos.x) * k, l.home.y + Math.sin(k * Math.PI) * 0.05, e.def.pos.z + (l.home.z - e.def.pos.z) * k);
      });
      let dirty = false;
      for (let i = 0; i < e.stack.length; i++) {
        const a = e.stack[i]!;
        const g = e.goal[i]!;
        if (a === g) continue;
        const n = a < g ? Math.min(g, a + dt * 24) : Math.max(g, a - dt * 40);
        if (Math.floor(n) !== Math.floor(a) || n === g) dirty = true;
        e.stack[i] = n;
      }
      if (dirty) {
        const o = this.dummy;
        for (let i = 0; i < e.stack.length; i++) {
          const n = Math.floor(e.stack[i]!);
          const p = e.spots[i]!;
          for (let k = 0; k < CHIPS; k++) {
            o.position.set(p.x + (k % 2) * 0.046 + ((k * 37) % 5) * 0.0006, p.y + (Math.floor(k / 2) + 0.5) * CHIP_H, p.z + ((k * 53) % 5) * 0.0006);
            o.scale.setScalar(k < n ? 1 : 0);
            o.updateMatrix();
            e.chips.setMatrixAt(i * CHIPS + k, o.matrix);
          }
        }
        e.chips.instanceMatrix.needsUpdate = true;
      }
      const live = !!v && nzRunning(v);
      const total = v && (v.phase === 'play' || v.phase === 'fall' || v.phase === 'result') ? v.total : 0;
      const tense = live && total >= NZ_TENSE;
      const beat = 0.5 + 0.5 * Math.sin(this.time * (total >= 9 ? 9 : tense ? 6 : 1.8));
      const gm = e.glow.material as THREE.MeshBasicMaterial;
      gm.color.set(total >= NZ.bust ? '#ff3a2a' : tense ? '#ff8a3a' : '#ffcf6a');
      gm.opacity = live ? (tense ? 0.35 + beat * 0.4 : 0.2 + beat * 0.12) : 0.08 + beat * 0.05;
      e.ring.mat.opacity = live ? 1 : 0.7;
      e.crystal.rotation.y = this.time * (tense ? 2.6 : 0.7);
      const cm = e.crystal.material as THREE.MeshStandardMaterial;
      cm.emissive.set(tense ? '#ff4a1e' : '#e2a63a');
      cm.emissiveIntensity = tense ? 1.2 + beat * 1.6 : live ? 1.3 : 0.9;
    }
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    for (const e of this.tables.values()) e.chips.dispose();
    this.owned = [];
    this.tables.clear();
    this.group.clear();
  }
}
