// クラップスの台の 3D（統合カジノ G8 2026-12-15）: 長い桶の形。羅紗の床（両端に盤を印刷）、端の壁はゴムのピラミッド（ダイヤ）、
// 横の壁は布張り、その上に木の縁と革の肘掛け、下は黒い漆の土台と金の帯。奥（ディーラーの側）の縁にチップの台とスティック。
// 座った人の近くの眺め（craps-stage.ts）と、部屋の台（craps-corner.ts）で同じ物を使う（部屋は粗く）。
// 座標は craps-layout.ts の通り（x = a、z = −b、羅紗の面が y = 0）。ポイントの目印（パック）も同じ台の上に置く

import * as THREE from 'three';
import { cached } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { CR_OUT, CR_TUB, crPuckAt, drawCrapsFelt } from './craps-layout';

/** 角の丸い長方形のまわり（反時計回り。x = a・y = b） */
export function roundedRect(A: number, B: number, R: number, seg: number): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const corners: [number, number, number][] = [
    [A - R, B - R, 0],
    [-(A - R), B - R, Math.PI / 2],
    [-(A - R), -(B - R), Math.PI],
    [A - R, -(B - R), (Math.PI * 3) / 2],
  ];
  for (const [cx, cy, a0] of corners) for (let i = 0; i <= seg; i++) {
    const a = a0 + (i / seg) * (Math.PI / 2);
    pts.push(new THREE.Vector2(cx + Math.cos(a) * R, cy + Math.sin(a) * R));
  }
  return pts;
}

function shapeOf(pts: THREE.Vector2[]): THREE.Shape {
  return new THREE.Shape(pts);
}

/** 輪（外の形から内の形を抜く） */
function ringShape(outer: THREE.Vector2[], inner: THREE.Vector2[]): THREE.Shape {
  const s = shapeOf(outer);
  s.holes.push(new THREE.Path([...inner].reverse()));
  return s;
}

/** 押し出して寝かせる（形の x・y が a・b、押し出しが上へ。y0 から） */
function slab(shape: THREE.Shape, depth: number, y0: number, curve: number, bevel = 0): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: curve });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

/** ゴムのピラミッド（ダイヤ）の模様（1 枚が 6cm 四方・ピラミッド 2×2） */
function rubberTexture(): THREE.CanvasTexture {
  return cached('cr:rubber', () => {
    const t = canvasTexture(
      128,
      128,
      (c, w, h) => {
        c.fillStyle = '#17110f';
        c.fillRect(0, 0, w, h);
        const s = w / 2;
        for (let i = 0; i < 2; i++)
          for (let j = 0; j < 2; j++) {
            const x0 = i * s;
            const y0 = j * s;
            const cx = x0 + s / 2;
            const cy = y0 + s / 2;
            // 4 つの面（上は明るく、下は暗く。左右は中くらい）
            const face = (pts: [number, number][], col: string) => {
              c.fillStyle = col;
              c.beginPath();
              c.moveTo(pts[0]![0], pts[0]![1]);
              for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
              c.closePath();
              c.fill();
            };
            face([[x0, y0], [x0 + s, y0], [cx, cy]], '#4a3a32');
            face([[x0 + s, y0], [x0 + s, y0 + s], [cx, cy]], '#2c221e');
            face([[x0, y0 + s], [x0 + s, y0 + s], [cx, cy]], '#120c0a');
            face([[x0, y0], [x0, y0 + s], [cx, cy]], '#33271f');
          }
      },
      { repeat: true, mipmaps: true },
    );
    return t;
  });
}

/** 横の壁の布（細い縦の筋） */
function padTexture(): THREE.CanvasTexture {
  return cached('cr:pad', () =>
    canvasTexture(
      64,
      64,
      (c, w, h) => {
        c.fillStyle = '#2a1410';
        c.fillRect(0, 0, w, h);
        for (let x = 0; x < w; x += 8) {
          c.fillStyle = 'rgba(0,0,0,0.35)';
          c.fillRect(x, 0, 2, h);
        }
      },
      { repeat: true, mipmaps: true },
    ),
  );
}

/** パックの上の面（ON は白・OFF は黒） */
function puckTexture(on: boolean): THREE.CanvasTexture {
  return cached(`cr:puck:${on ? 'on' : 'off'}`, () =>
    canvasTexture(128, 128, (c, w, h) => {
      c.fillStyle = on ? '#f6f3ea' : '#141414';
      c.beginPath();
      c.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = on ? '#c9a24a' : '#d9d4c8';
      c.lineWidth = 6;
      c.beginPath();
      c.arc(w / 2, h / 2, w / 2 - 8, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = on ? '#111' : '#f6f3ea';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = "900 46px Georgia, 'Times New Roman', serif";
      c.fillText(on ? 'ON' : 'OFF', w / 2, h / 2 + 2);
    }),
  );
}

export interface CrapsTableOpts {
  detail: 'high' | 'low';
  minBet: number;
  /** 羅紗の絵の横の画素 */
  feltW: number;
}

/** ポイントの目印（両端に 1 つずつ。ポイントが変わると滑って動く） */
class Pucks {
  readonly meshes: THREE.Mesh[] = [];
  private mats: THREE.MeshStandardMaterial[] = [];
  private on = false;
  private from: THREE.Vector3[] = [];
  private to: THREE.Vector3[] = [];
  private k = 1;
  private hop = 0;
  constructor(owned: { dispose(): void }[]) {
    const geo = new THREE.CylinderGeometry(0.03, 0.03, 0.01, 28);
    owned.push(geo);
    for (const side of [1, -1] as const) {
      const top = new THREE.MeshStandardMaterial({ map: puckTexture(false), roughness: 0.4 });
      const rim = new THREE.MeshStandardMaterial({ color: '#2a2a2a', roughness: 0.5 });
      owned.push(top, rim);
      const m = new THREE.Mesh(geo, [rim, top, rim]);
      const p = crPuckAt(side, null);
      m.position.set(p.a, 0.005, -p.b);
      // 文字が席の側から読めるように（円柱の上の面の絵は、右が +z・上が +x）
      m.rotation.y = Math.PI / 2;
      this.meshes.push(m);
      this.mats.push(top);
      this.from.push(m.position.clone());
      this.to.push(m.position.clone());
    }
  }

  /** ポイント（null は OFF）。now が偽なら動かさずにその所へ */
  set(point: number | null, animate: boolean): boolean {
    const on = point !== null;
    const changed = on !== this.on || this.to.some((t, i) => {
      const p = crPuckAt(i === 0 ? 1 : -1, point);
      return Math.abs(t.x - p.a) > 1e-4 || Math.abs(t.z + p.b) > 1e-4;
    });
    if (!changed) return false;
    this.on = on;
    this.meshes.forEach((m, i) => {
      const p = crPuckAt(i === 0 ? 1 : -1, point);
      this.from[i]!.copy(m.position);
      this.to[i]!.set(p.a, 0.005, -p.b);
      this.mats[i]!.map = puckTexture(on);
      this.mats[i]!.needsUpdate = true;
      if (!animate) m.position.copy(this.to[i]!);
    });
    this.k = animate ? 0 : 1;
    this.hop = animate ? 1 : 0;
    return true;
  }

  update(dt: number): void {
    if (this.k >= 1) return;
    this.k = Math.min(1, this.k + dt / 0.55);
    const e = this.k * this.k * (3 - 2 * this.k);
    this.meshes.forEach((m, i) => {
      m.position.lerpVectors(this.from[i]!, this.to[i]!, e);
      // ディーラーが持ち上げて置く（少し上がって下りる）
      m.position.y = 0.005 + Math.sin(e * Math.PI) * 0.05 * this.hop;
    });
  }
}

export class CrapsTable {
  readonly group = new THREE.Group();
  readonly pucks: Pucks;
  readonly felt: THREE.CanvasTexture;
  private owned: { dispose(): void }[] = [];

  constructor(o: CrapsTableOpts) {
    const seg = o.detail === 'high' ? 12 : 6;
    const A = CR_TUB.a;
    const B = CR_TUB.b;
    const R = CR_TUB.r;
    const H = CR_TUB.h;
    const own = <T extends { dispose(): void }>(x: T): T => {
      this.owned.push(x);
      return x;
    };
    // 羅紗（両端の盤の印刷）
    const fh = Math.round((o.feltW * B) / A);
    this.felt = own(canvasTexture(o.feltW, fh, (c, w, h) => drawCrapsFelt(c, w, h, o.minBet), { mipmaps: true }));
    this.felt.anisotropy = 8;
    const inner = roundedRect(A, B, R, seg);
    const feltGeo = own(new THREE.ShapeGeometry(shapeOf(inner), seg));
    const uv = feltGeo.getAttribute('uv') as THREE.BufferAttribute;
    const pos = feltGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + A) / (2 * A), (pos.getY(i) + B) / (2 * B));
    feltGeo.rotateX(-Math.PI / 2);
    const feltMat = own(new THREE.MeshStandardMaterial({ map: this.felt, roughness: 0.95, color: '#ffffff' }));
    this.group.add(new THREE.Mesh(feltGeo, feltMat));
    // 内の壁: 端と角はゴムのピラミッド、長い横は布張り（壁に沿って 1 枚ずつ。内を向く）
    this.group.add(this.wall(inner, H));
    // 木の縁（壁の上から外の縁まで）・革の肘掛け・金の線
    const T = 0.03;
    const wallOut = roundedRect(A + T, B + T, R + T, seg);
    const outer = roundedRect(CR_OUT.a, CR_OUT.b, CR_OUT.r, seg);
    const wood = own(new THREE.MeshStandardMaterial({ color: '#2b160b', roughness: 0.45, metalness: 0.05 }));
    const leather = own(new THREE.MeshStandardMaterial({ color: '#4a2416', roughness: 0.55 }));
    const gold = own(new THREE.MeshStandardMaterial({ color: '#d4ad55', roughness: 0.25, metalness: 0.95 }));
    const lacquer = own(new THREE.MeshStandardMaterial({ color: '#120a08', roughness: 0.25, metalness: 0.15 }));
    const railGeo = own(slab(ringShape(outer, wallOut), H + 0.1, -0.1, seg));
    this.group.add(new THREE.Mesh(railGeo, wood));
    const armIn = roundedRect(CR_OUT.a - 0.11, CR_OUT.b - 0.11, CR_OUT.r - 0.11, seg);
    const armGeo = own(slab(ringShape(roundedRect(CR_OUT.a - 0.012, CR_OUT.b - 0.012, CR_OUT.r - 0.012, seg), armIn), 0.04, H, seg, 0.012));
    this.group.add(new THREE.Mesh(armGeo, leather));
    const lineGeo = own(slab(ringShape(roundedRect(CR_OUT.a - 0.112, CR_OUT.b - 0.112, CR_OUT.r - 0.112, seg), roundedRect(CR_OUT.a - 0.124, CR_OUT.b - 0.124, CR_OUT.r - 0.124, seg)), 0.006, H, seg));
    this.group.add(new THREE.Mesh(lineGeo, gold));
    const capGeo = own(slab(ringShape(wallOut, inner), 0.008, H, seg));
    this.group.add(new THREE.Mesh(capGeo, gold));
    // 黒い漆の土台と金の帯
    const baseGeo = own(slab(shapeOf(roundedRect(CR_OUT.a - 0.12, CR_OUT.b - 0.12, CR_OUT.r - 0.12, seg)), 0.62, -0.72, seg));
    this.group.add(new THREE.Mesh(baseGeo, lacquer));
    const bandGeo = own(slab(ringShape(roundedRect(CR_OUT.a - 0.1, CR_OUT.b - 0.1, CR_OUT.r - 0.1, seg), roundedRect(CR_OUT.a - 0.125, CR_OUT.b - 0.125, CR_OUT.r - 0.125, seg)), 0.04, -0.2, seg));
    this.group.add(new THREE.Mesh(bandGeo, gold));
    // 奥の縁: ディーラーのチップの台（色ごとの山）と、羅紗の上のスティック
    const colors = ['#b8262a', '#1f4fd0', '#1d7a3c', '#6a2aa8', '#e8e2d4', '#c9a24a'];
    const chipGeo = own(new THREE.CylinderGeometry(0.016, 0.016, 1, o.detail === 'high' ? 16 : 10));
    colors.forEach((col, i) => {
      const m = own(new THREE.MeshStandardMaterial({ color: col, roughness: 0.45 }));
      for (const side of [-1, 1]) {
        const hgt = 0.03 + ((i + (side > 0 ? 1 : 0)) % 3) * 0.012;
        const c = new THREE.Mesh(chipGeo, m);
        c.scale.y = hgt;
        c.position.set(side * (0.2 + i * 0.04), H + hgt / 2, -(B + T + 0.025));
        this.group.add(c);
      }
    });
    const trayGeo = own(new THREE.BoxGeometry(0.92, 0.004, 0.044));
    const tray = new THREE.Mesh(trayGeo, gold);
    tray.position.set(0, H + 0.006, -(B + T + 0.025));
    this.group.add(tray);
    const stickGeo = own(new THREE.CylinderGeometry(0.005, 0.005, 0.7, 8));
    const stickMat = own(new THREE.MeshStandardMaterial({ color: '#c9a36a', roughness: 0.5 }));
    const stick = new THREE.Mesh(stickGeo, stickMat);
    stick.rotation.z = Math.PI / 2;
    stick.position.set(0, 0.006, -(B - 0.025));
    this.group.add(stick);
    const hookGeo = own(new THREE.TorusGeometry(0.03, 0.005, 6, 12, Math.PI));
    const hook = new THREE.Mesh(hookGeo, stickMat);
    hook.rotation.x = -Math.PI / 2;
    hook.position.set(0.35, 0.006, -(B - 0.025) + 0.03);
    this.group.add(hook);
    // パック
    this.pucks = new Pucks(this.owned);
    for (const m of this.pucks.meshes) this.group.add(m);
  }

  /** 内の壁（端と角はゴムのピラミッド、横は布張り） */
  private wall(inner: THREE.Vector2[], H: number): THREE.Mesh {
    const P: number[] = [];
    const N: number[] = [];
    const U: number[] = [];
    const rubberIdx: number[] = [];
    const padIdx: number[] = [];
    let len = 0;
    const n = inner.length;
    for (let i = 0; i < n; i++) {
      const p = inner[i]!;
      const q = inner[(i + 1) % n]!;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      // 内向きの法線（反時計回りなので左）。3D は z = −b
      const nx = -dy / l;
      const nb = dx / l;
      const base = P.length / 3;
      for (const [pt, u] of [[p, len], [q, len + l]] as const) {
        for (const y of [0, H]) {
          P.push(pt.x, y, -pt.y);
          N.push(nx, 0, -nb);
          U.push(u, y);
        }
      }
      const tri = [base, base + 1, base + 2, base + 1, base + 3, base + 2];
      const mid = Math.abs((p.x + q.x) / 2);
      (mid > CR_TUB.a - CR_TUB.r - 0.001 ? rubberIdx : padIdx).push(...tri);
      len += l;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setIndex([...rubberIdx, ...padIdx]);
    g.addGroup(0, rubberIdx.length, 0);
    g.addGroup(rubberIdx.length, padIdx.length, 1);
    const rub = rubberTexture().clone();
    rub.repeat.set(1 / 0.06, 1 / 0.06);
    rub.needsUpdate = true;
    const pad = padTexture().clone();
    pad.repeat.set(1 / 0.08, 1 / 0.18);
    pad.needsUpdate = true;
    const rm = new THREE.MeshStandardMaterial({ map: rub, roughness: 0.75 });
    const pm = new THREE.MeshStandardMaterial({ map: pad, roughness: 0.9 });
    this.owned.push(g, rub, pad, rm, pm);
    return new THREE.Mesh(g, [rm, pm]);
  }

  /** ポイントの目印を置く（変わったら true。animate: ディーラーが持ち上げて置く） */
  setPoint(point: number | null, animate: boolean): boolean {
    return this.pucks.set(point, animate);
  }

  update(dt: number): void {
    this.pucks.update(dt);
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.group.clear();
  }
}
