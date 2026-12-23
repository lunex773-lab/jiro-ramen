// 地下 2 階の部屋の SELECTION POKER の台（2026-12-22。docs/SELECTION_POKER_PLAN.md。オーナーの指示書: 黒・深紅・金の 6 人卓）。
//   ・楕円の台（黒い漆の脚・黒革の縁・金の線・深紅の羅紗に印刷）、黒革の椅子 6 つ、吊り灯と看板、最低額の札
//   ・動く物: 席の前の 5 枚の札（公開で表になる）・参加費の分のチップ（店舗の卓は、持ち込んだ店の数だけ小さな店の模型。賭けた額は結果まで伏せる）・まん中の王冠の印（STRONGER は金、WEAKER は逆さの銀）と光
// 点光源は増やさない（iPhone の重さ）。札は席ごとに 1 枚の板（絵が変わったときだけ描き直す）、チップは 1 つのインスタンス。
// 手札は公開の段階までサーバーから届かないので、ここにも出ない

import * as THREE from 'three';
import { heCardLabel, UG_MAP, ugLevelOf, type SpView, type UgTableDef } from '@jiro/core';
import { cached, GeoBuilder, meshesFromMerged } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { G, grandChair, limitSign, rug, std, tableLamp } from './grand-scene';
import { pfGlowTex } from './pitfall-art';
import { spMoved, spStarted } from './selection-logic';

/** 羅紗の高さ */
const TOP = 0.846;
/** 1 席のチップの最大の枚数 */
const CHIPS = 18;
const CHIP_H = 0.0075;
/** 1 席の店の模型の最大の数（店舗の卓。これより多くても増やさない） */
const SHOPS = 10;
const CHIP_COL = ['#7d6a4c', '#1c3f6e', '#a5142a', '#17120f', '#d9ae4d'];

const M = {
  leatherBlack: () => std('spLeather', { color: '#0e0a0b', roughness: 0.42 }),
  chair: () => std('spChair', { color: '#16090c', roughness: 0.46 }),
  /** 台の下の敷物（黒に近い深紅） */
  rug: () => std('spRug', { color: '#22070d', roughness: 0.98 }),
  felt: () =>
    cached('spfelt', () => {
      const tex = canvasTexture(1024, 512, (c, w, hgt) => {
        const g = c.createRadialGradient(w / 2, hgt / 2, 20, w / 2, hgt / 2, w * 0.52);
        g.addColorStop(0, '#8d1429');
        g.addColorStop(1, '#4a0713');
        c.fillStyle = g;
        c.fillRect(0, 0, w, hgt);
        // 布目
        for (let i = 0; i < 2400; i++) {
          c.fillStyle = `rgba(0,0,0,${0.03 + ((i * 7) % 5) * 0.01})`;
          c.fillRect((i * 53) % w, (i * 97) % hgt, 2, 2);
        }
        c.strokeStyle = '#d9b25f';
        c.fillStyle = '#d9b25f';
        for (const [k, lw] of [[0.92, 4], [0.86, 1.6]] as const) {
          c.lineWidth = lw;
          c.beginPath();
          c.ellipse(w / 2, hgt / 2, (w / 2) * k, (hgt / 2) * k, 0, 0, Math.PI * 2);
          c.stroke();
        }
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = "700 52px Georgia, 'Times New Roman', serif";
        const word = 'STRONGER  ◆  WEAKER';
        c.fillText(word, w / 2, hgt * 0.79);
        c.save();
        c.translate(w / 2, hgt * 0.21);
        c.rotate(Math.PI);
        c.fillText(word, 0, 0);
        c.restore();
      });
      return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 });
    }),
  crown: () =>
    cached('spcrown', () => {
      const tex = canvasTexture(256, 256, (c, w) => {
        c.clearRect(0, 0, w, w);
        c.strokeStyle = '#fff';
        c.fillStyle = '#fff';
        c.lineWidth = 6;
        c.beginPath();
        c.arc(w / 2, w / 2, w * 0.45, 0, Math.PI * 2);
        c.stroke();
        c.lineWidth = 2;
        c.beginPath();
        c.arc(w / 2, w / 2, w * 0.4, 0, Math.PI * 2);
        c.stroke();
        // 王冠（SELECTION の印。画面の spEmblem と同じ形）
        const k = 2.1;
        const X = (x: number) => w / 2 + (x - 32) * k;
        const Y = (y: number) => w / 2 + (y - 26) * k;
        c.beginPath();
        [[9, 38], [4, 13], [19, 23], [32, 5], [45, 23], [60, 13], [55, 38]].forEach(([x, y], i) => (i ? c.lineTo(X(x!), Y(y!)) : c.moveTo(X(x!), Y(y!))));
        c.closePath();
        c.fill();
        c.fillRect(X(9), Y(41), 46 * k, 6 * k);
        for (const [x, y] of [[4, 11], [32, 4], [60, 11]] as const) {
          c.beginPath();
          c.arc(X(x), Y(y), 3.8 * k, 0, Math.PI * 2);
          c.fill();
        }
      });
      return tex;
    }),
};

interface Fan {
  mesh: THREE.Mesh;
  c: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  /** 今描いてある札（同じなら描き直さない） */
  key: string;
  home: THREE.Vector3;
  /** 出入りの進み（0 = まん中にあって見えない、1 = 席の前） */
  t: number;
  want: boolean;
}

interface Entry {
  def: UgTableDef;
  fans: Fan[];
  chips: THREE.InstancedMesh;
  /** 席ごとの積む枚数（今・目標） */
  stack: number[];
  goal: number[];
  /** 店の模型（店舗の卓）と、席ごとの数（今・目標） */
  shops: THREE.InstancedMesh;
  shopN: number[];
  shopGoal: number[];
  /** 席の向き（模型の正面） */
  face: number[];
  spots: THREE.Vector3[];
  crown: THREE.Mesh;
  glow: THREE.Mesh;
  view: SpView | null;
  flip: number;
}

/** 店の小さな模型（白い壁・黒い屋根・赤いのれん・明るい窓）。1 つの形に色を付けて、1 回で描く */
function shopGeometry(): THREE.BufferGeometry {
  const part = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.translate(x, y, z);
    const c = new THREE.Color(color);
    const count = n.getAttribute('position').count;
    n.setAttribute('color', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, () => [c.r, c.g, c.b]).flat()), 3));
    n.deleteAttribute('uv');
    return n;
  };
  const roof = new THREE.CylinderGeometry(0.0245, 0.0245, 0.052, 3, 1).rotateZ(Math.PI / 2).rotateX(-Math.PI / 6);
  const list = [
    part(new THREE.BoxGeometry(0.046, 0.03, 0.036), '#efe3cd', 0, 0.015, 0),
    part(roof, '#1d1a1f', 0, 0.041, 0),
    part(new THREE.BoxGeometry(0.036, 0.009, 0.003), '#c3142e', 0, 0.0235, 0.0195),
    part(new THREE.BoxGeometry(0.03, 0.013, 0.002), '#ffd27a', 0, 0.0095, 0.0187),
    part(new THREE.BoxGeometry(0.054, 0.003, 0.044), '#d9ae4d', 0, 0.0015, 0),
  ];
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color'] as const) {
    const arr = list.flatMap((g) => [...(g.getAttribute(k).array as Float32Array)]);
    out.setAttribute(k, new THREE.BufferAttribute(new Float32Array(arr), 3));
  }
  for (const g of list) g.dispose();
  return out;
}

export class SelectionCorner {
  /** 地下 2 階の入れ物に入れる */
  readonly group = new THREE.Group();
  private tables = new Map<string, Entry>();
  private owned: { dispose(): void }[] = [];
  private time = 0;
  private dummy = new THREE.Object3D();

  constructor() {
    const grand = UG_MAP.floors.find((f) => f.id === 'grand');
    if (!grand) return;
    for (const t of UG_MAP.tables) if (t.game === 'selection' && ugLevelOf(t.pos) === 2) this.tables.set(t.id, this.build(t, grand.h));
  }

  private own<T extends { dispose(): void }>(o: T): T {
    this.owned.push(o);
    return o;
  }

  private build(t: UgTableDef, ceil: number): Entry {
    const b = new GeoBuilder();
    const P = t.pos;
    const scale = (r: number) => new THREE.Matrix4().makeScale(t.w * r, 1, t.d * r);
    const put = { x: P.x, z: P.z, ry: t.yaw };
    // 敷物: 手前のルーレット・シックボーの敷物と通路の側の線をそろえる（台は通路と平行に長い）
    rug(b, M.rug(), { x0: P.x - 2.1, z0: P.z - 2.45, x1: P.x + 2.1, z1: P.z + 2.45 }, 0.06);
    // ── 台（黒い漆の脚・金の帯・黒革の縁・金の線・深紅の羅紗） ──
    b.add(G.lacquer(), new THREE.CylinderGeometry(0.31, 0.39, 0.7, 40).applyMatrix4(scale(1)), { ...put, y: 0.37 });
    b.add(G.gold(), new THREE.CylinderGeometry(1, 1, 0.035, 40, 1, true).applyMatrix4(scale(0.375)), { ...put, y: 0.06 });
    b.add(G.gold(), new THREE.CylinderGeometry(1, 1, 0.045, 40, 1, true).applyMatrix4(scale(0.322)), { ...put, y: 0.63 });
    b.add(M.leatherBlack(), new THREE.CylinderGeometry(0.5, 0.49, 0.12, 56).applyMatrix4(scale(1)), { ...put, y: 0.78 });
    b.add(G.gold(), new THREE.CylinderGeometry(1, 1, 0.02, 56, 1, true).applyMatrix4(scale(0.503)), { ...put, y: 0.775 });
    b.add(G.gold(), new THREE.CylinderGeometry(1, 1, 0.012, 56, 1, true).applyMatrix4(scale(0.447)), { ...put, y: 0.843 });
    b.add(M.felt(), new THREE.CircleGeometry(0.445, 56).rotateX(-Math.PI / 2).applyMatrix4(scale(1)), { ...put, y: TOP - 0.003 });
    // カードの靴（シュー。限度額の札と反対の側に置く。同じ側だと札が隠れる）
    const at = (a: number, back: number) => ({ x: P.x + Math.cos(t.yaw) * a + Math.sin(t.yaw) * back, z: P.z - Math.sin(t.yaw) * a + Math.cos(t.yaw) * back });
    const shoe = at(0.5, 0.52);
    b.box(G.black(), 0.13, 0.09, 0.2, { x: shoe.x, y: TOP + 0.045, z: shoe.z, ry: t.yaw });
    b.box(G.gold(), 0.135, 0.01, 0.205, { x: shoe.x, y: TOP + 0.094, z: shoe.z, ry: t.yaw });
    for (const s of t.seats) grandChair(b, s, P, M.chair());
    limitSign(b, t, [{ text: 'SELECTION', size: 72 }, { text: `ANTE ¥${(t.minBet ?? 0).toLocaleString('en-US')}`, size: 50, color: '#fff0c8' }, { text: '総取り・フォールドなし', size: 40 }], 0.62, 0.5, TOP);
    tableLamp(b, t, ceil, 'SELECTION POKER', `ANTE ¥${(t.minBet ?? 0).toLocaleString('ja-JP')}`);
    this.group.add(meshesFromMerged(b.merged()));

    // ── まん中の王冠の印と光 ──
    const mark = (size: number, mat: THREE.Material, y: number) => {
      const m = new THREE.Mesh(this.own(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2)), mat);
      m.position.set(P.x, y, P.z);
      m.rotation.y = t.yaw + Math.PI;
      this.group.add(m);
      return m;
    };
    const glow = mark(1.5, this.own(new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#ffcf6a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })), TOP + 0.002);
    const crown = mark(0.42, this.own(new THREE.MeshBasicMaterial({ map: M.crown(), color: '#d9b25f', transparent: true, opacity: 0.75, depthWrite: false })), TOP + 0.004);

    // ── 席の前の札とチップ ──
    const fans: Fan[] = [];
    const spots: THREE.Vector3[] = [];
    for (const s of t.seats) {
      // 席から台のまん中へ向かって、羅紗の縁の少し内側
      const dx = P.x - s.x;
      const dz = P.z - s.z;
      const d = Math.hypot(dx, dz);
      const ux = dx / d;
      const uz = dz / d;
      // 楕円の縁までの距離（席の向き。台の軸で計る）
      const la = -(ux * Math.cos(t.yaw) - uz * Math.sin(t.yaw));
      const lb = -(ux * Math.sin(t.yaw) + uz * Math.cos(t.yaw));
      const edge = 1 / Math.hypot(la / (t.w * 0.445), lb / (t.d * 0.445));
      const home = new THREE.Vector3(P.x - ux * (edge - 0.15), TOP + 0.006, P.z - uz * (edge - 0.15));
      const cv = document.createElement('canvas');
      cv.width = 320;
      cv.height = 112;
      const tex = this.own(new THREE.CanvasTexture(cv));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const mesh = new THREE.Mesh(this.own(new THREE.PlaneGeometry(0.4, 0.14).rotateX(-Math.PI / 2)), this.own(new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.05, roughness: 0.6 })));
      mesh.position.copy(home);
      mesh.rotation.y = Math.atan2(-ux, -uz);
      mesh.visible = false;
      this.group.add(mesh);
      fans.push({ mesh, c: cv.getContext('2d')!, tex, key: '', home, t: 0, want: false });
      // チップは札の右わき（席から見て）・少し内側
      spots.push(new THREE.Vector3(home.x + ux * 0.13 - uz * 0.16, TOP, home.z + uz * 0.13 + ux * 0.16));
    }
    const chips = new THREE.InstancedMesh(this.own(new THREE.CylinderGeometry(0.021, 0.021, CHIP_H * 0.92, 14)), this.own(new THREE.MeshStandardMaterial({ roughness: 0.5 })), t.seats.length * CHIPS);
    const col = new THREE.Color();
    for (let i = 0; i < t.seats.length * CHIPS; i++) {
      chips.setColorAt(i, col.set(CHIP_COL[Math.floor((i % CHIPS) / 4) % CHIP_COL.length]!));
      chips.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    }
    chips.frustumCulled = false;
    this.group.add(chips);
    const shops = new THREE.InstancedMesh(this.own(shopGeometry()), this.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 })), t.seats.length * SHOPS);
    for (let i = 0; i < t.seats.length * SHOPS; i++) shops.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    shops.frustumCulled = false;
    // 店舗の卓でないときは描かない
    shops.visible = false;
    this.group.add(shops);
    return { def: t, fans, chips, stack: t.seats.map(() => 0), goal: t.seats.map(() => 0), spots, shops, shopN: t.seats.map(() => 0), shopGoal: t.seats.map(() => 0), face: fans.map((f) => f.mesh.rotation.y + Math.PI), crown, glow, view: null, flip: 0 };
  }

  setView(v: SpView): void {
    const e = this.tables.get(v.id);
    if (!e) return;
    e.view = v;
    const play = spStarted(v);
    const store = v.mode === 'store';
    v.seats.forEach((s, i) => {
      const f = e.fans[i];
      if (!f) return;
      f.want = play && !!s?.inRound;
      if (f.want) this.paint(f, s!.hand);
      // 勝負の間のチップは、だれの前にも参加費の分だけ（賭けた額は結果まで伏せる。自分の額だけ積むと、横で見ている人の画面と食い違う）
      // 店舗の卓: 持ち込んだ店の数の模型。結果では賭けた店が勝った人の前に集まる（共同勝利は自分の分）
      const won = v.phase === 'result' && !!v.result?.winners.includes(i);
      const joint = (v.result?.winners.length ?? 0) > 1;
      e.shopGoal[i] = !store || !play || !s?.inRound ? 0 : v.phase !== 'result' ? Math.min(SHOPS, s.brought?.n ?? 0) : joint ? Math.min(SHOPS, s.bid ?? 0) : won ? Math.min(SHOPS, (s.bid ?? 0) + spMoved(v.result!)) : 0;
      const m = play && s?.inRound ? (store ? 1 : v.ante / v.unit) : 0;
      e.goal[i] = v.phase === 'result' ? (v.result?.winners.includes(i) ? CHIPS : 0) : m <= 0 ? 0 : Math.min(CHIPS, 2 + Math.round(Math.log2(m + 1) * 1.7));
    });
  }

  /** 5 枚の札の絵（null は裏） */
  private paint(f: Fan, hand: readonly number[] | null): void {
    const key = hand ? hand.join(',') : 'back';
    if (f.key === key) return;
    f.key = key;
    const c = f.c;
    c.clearRect(0, 0, 320, 112);
    for (let k = 0; k < 5; k++) {
      const x = 4 + k * 62;
      c.fillStyle = hand ? '#fbf8f0' : '#16090b';
      c.beginPath();
      c.roundRect(x, 4, 60, 104, 7);
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = hand ? '#b9ad94' : '#d3ad5c';
      c.stroke();
      if (!hand) {
        c.fillStyle = '#a5142a';
        c.beginPath();
        c.moveTo(x + 30, 26);
        c.lineTo(x + 48, 56);
        c.lineTo(x + 30, 86);
        c.lineTo(x + 12, 56);
        c.closePath();
        c.fill();
        c.stroke();
        continue;
      }
      const label = heCardLabel(hand[k]!);
      const suit = label.slice(0, 1);
      c.fillStyle = suit === '♥' || suit === '♦' ? '#c8102e' : '#141414';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = '900 40px Arial, sans-serif';
      c.fillText(label.slice(1), x + 30, 34);
      c.font = '44px Arial, sans-serif';
      c.fillText(suit, x + 30, 78);
    }
    f.tex.needsUpdate = true;
  }

  update(dt: number): void {
    this.time += dt;
    for (const e of this.tables.values()) {
      const v = e.view;
      // 札: まん中から席の前へすべって来る・終わったら戻る
      e.fans.forEach((f, i) => {
        const to = f.want ? 1 : 0;
        if (f.t === to) return;
        f.t = to > f.t ? Math.min(1, f.t + dt * (2.2 - i * 0.12)) : Math.max(0, f.t - dt * 3);
        const k = 1 - (1 - f.t) ** 3;
        f.mesh.visible = f.t > 0.02;
        f.mesh.position.set(e.def.pos.x + (f.home.x - e.def.pos.x) * k, f.home.y + Math.sin(k * Math.PI) * 0.05, e.def.pos.z + (f.home.z - e.def.pos.z) * k);
      });
      // チップ: 目標の枚数まで 1 枚ずつ積む（減るときも 1 枚ずつ）
      let dirty = false;
      for (let i = 0; i < e.stack.length; i++) {
        const a = e.stack[i]!;
        const g = e.goal[i]!;
        if (a === g) continue;
        const n = a < g ? Math.min(g, a + dt * 26) : Math.max(g, a - dt * 40);
        if (Math.floor(n) !== Math.floor(a) || n === g) dirty = true;
        e.stack[i] = n;
      }
      if (dirty) {
        const o = this.dummy;
        for (let i = 0; i < e.stack.length; i++) {
          const n = Math.floor(e.stack[i]!);
          const p = e.spots[i]!;
          for (let k = 0; k < CHIPS; k++) {
            // 2 山に分けて積む
            const pile = k % 2;
            o.position.set(p.x + pile * 0.046 + ((k * 37) % 5) * 0.0006, p.y + (Math.floor(k / 2) + 0.5) * CHIP_H, p.z + ((k * 53) % 5) * 0.0006);
            o.scale.setScalar(k < n ? 1 : 0);
            o.updateMatrix();
            e.chips.setMatrixAt(i * CHIPS + k, o.matrix);
          }
        }
        e.chips.instanceMatrix.needsUpdate = true;
      }
      // 店の模型: 1 店ずつ台の上に置かれる（上から降りて来る）
      let moved = false;
      for (let i = 0; i < e.shopN.length; i++) {
        const a = e.shopN[i]!;
        const g = e.shopGoal[i]!;
        if (a === g) continue;
        e.shopN[i] = a < g ? Math.min(g, a + dt * 5) : Math.max(g, a - dt * 14);
        moved = true;
      }
      if (moved) {
        const o = this.dummy;
        let any = false;
        for (let i = 0; i < e.shopN.length; i++) {
          const p = e.spots[i]!;
          const ry = e.face[i]!;
          const c = Math.cos(ry);
          const s = Math.sin(ry);
          for (let k = 0; k < SHOPS; k++) {
            const f = Math.max(0, Math.min(1, e.shopN[i]! - k));
            // 席の右・台の内側に、横 2 列で奥へ並べる（チップの山の隣）
            const lx = -0.075 - (k % 2) * 0.062;
            const lz = 0.005 - Math.floor(k / 2) * 0.05;
            o.position.set(p.x + lx * c + lz * s, p.y + (1 - f) * 0.09, p.z - lx * s + lz * c);
            o.rotation.set(0, ry, 0);
            o.scale.setScalar(f > 0 ? 0.6 + f * 0.4 : 0);
            o.updateMatrix();
            e.shops.setMatrixAt(i * SHOPS + k, o.matrix);
            if (f > 0) any = true;
          }
        }
        o.rotation.set(0, 0, 0);
        e.shops.visible = any;
        e.shops.instanceMatrix.needsUpdate = true;
      }
      // 王冠の印: 勝ち方が決まると、STRONGER は金に、WEAKER は半回転して銀に
      const choice = v && (v.phase === 'reveal' || v.phase === 'result') ? v.choice : null;
      const want = choice === 'weak' ? 1 : 0;
      e.flip += (want - e.flip) * Math.min(1, dt * 5);
      e.crown.rotation.y = e.def.yaw + Math.PI + e.flip * Math.PI;
      const cm = e.crown.material as THREE.MeshBasicMaterial;
      const gm = e.glow.material as THREE.MeshBasicMaterial;
      const live = !!v && spStarted(v);
      if (choice === 'strong') cm.color.set('#ffd76a'), gm.color.set('#ff5a4a');
      else if (choice === 'weak') cm.color.set('#dfe7f7'), gm.color.set('#8fa6d8');
      else cm.color.set(live ? '#f0c866' : '#c79f52'), gm.color.set('#ffcf6a');
      cm.opacity = choice ? 1 : live ? 0.85 : 0.6;
      const beat = v?.phase === 'choice' || v?.phase === 'tie' ? 0.5 + 0.5 * Math.sin(this.time * 5) : 0.5 + 0.5 * Math.sin(this.time * 1.8);
      gm.opacity = choice ? 0.55 + beat * 0.25 : live ? 0.22 + beat * (v?.phase === 'choice' ? 0.5 : 0.15) : 0;
      e.glow.visible = gm.opacity > 0.01;
    }
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    for (const e of this.tables.values()) {
      e.chips.dispose();
      e.shops.dispose();
    }
    this.owned = [];
    this.tables.clear();
    this.group.clear();
  }
}
