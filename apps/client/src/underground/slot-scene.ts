// 地下のスロットコーナー（オーナーの指示 2026-12-02）の 3D: 台 9 台（機種ごとの色）・椅子・天井の明かり・奥の壁のジャックポットの表示。
// 台の画面（リール・JIRO! ランプ）と上の看板（データカウンター）は Canvas のテクスチャ。様子が変わったときだけ描き直す
// （回っている台は、ぼかしたリールを出す。毎フレームは描かない）。
// ジャックポット: 当たった台から光の柱が立ち、金色の紙吹雪が舞い、奥の壁の表示が点滅する（ほかの人からも見える）
// 統合カジノ G4（2026-12-11）: 地下 2 階の高級カジノの東の壁ぞいに高額台 3 台（台の前は西向き）と、地下 2 階だけの基金の表示
import * as THREE from 'three';
import { SLOT_MODELS, UG_MAP, ugLevelOf, type SlotModelId, type SlotView, type UgLevel, type UgTableDef } from '@jiro/core';
import { cached, GeoBuilder, meshesFromMerged } from '../render/models/common';
import { drawReel } from './slot-art';

const STYLE: Record<SlotModelId, { body: string; accent: string; sign: string; signText: string }> = {
  standard: { body: '#1a1a1f', accent: '#d8202a', sign: '#3a070b', signText: '#ffe7a0' },
  premium: { body: '#1d1030', accent: '#c9a35a', sign: '#2a1846', signText: '#f2d9ff' },
  high_roller: { body: '#0b0b0b', accent: '#e8c25a', sign: '#3a2a06', signText: '#fff1b8' },
};

function mat(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('slotmat:' + key, () => new THREE.MeshStandardMaterial(p));
}

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

interface Board {
  level: UgLevel;
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  /** 出している基金（円） */
  yen: number;
}

interface Machine {
  def: UgTableDef;
  level: UgLevel;
  model: SlotModelId;
  screen: { cv: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture };
  sign: { cv: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture };
  lamp: THREE.Mesh;
  view: SlotView | null;
}

function canvas(w: number, h: number): { cv: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture } {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { cv, ctx, tex };
}

export class SlotCorner {
  /** 階ごとの物（UgScene が階の入れ物に入れる。今いる階だけ描く） */
  readonly groups: Record<UgLevel, THREE.Group> = { 1: new THREE.Group(), 2: new THREE.Group() };
  private machines = new Map<string, Machine>();
  /** ジャックポットの基金の表示（1 = スロットコーナーの奥の壁、2 = 高級カジノの東の壁。基金は階ごとに別） */
  private boards: Record<UgLevel, Board>;
  private lampOn: THREE.Material;
  private lampOff: THREE.Material;
  private fx: { at: number; pillar: THREE.Mesh; confetti: THREE.Points; vel: Float32Array; origin: THREE.Vector3; board: Board } | null = null;
  /** ジャックポットの演出の残り（秒）。部屋の照明を金色にする（UgScene が読む） */
  jpGlow = 0;
  private t = 0;

  constructor() {
    const b = new GeoBuilder();
    const tables = UG_MAP.tables.filter((t) => t.game === 'slot');
    this.lampOn = new THREE.MeshBasicMaterial({ map: lampTexture(true) });
    this.lampOff = new THREE.MeshBasicMaterial({ map: lampTexture(false) });
    // 台は「前が +z」の形で作る。向きの違う台（地下 2 階は前が −x）は、向きごとの入れ物を回し、入れ物の中の座標で作る
    const frames = new Map<number, { b: GeoBuilder; g: THREE.Group; ry: number }>();
    const frameOf = (def: UgTableDef) => {
      const ry = Math.round((def.yaw - Math.PI) * 1000) / 1000;
      const lv = ugLevelOf(def.pos);
      const key = lv * 100 + ry;
      let f = frames.get(key);
      if (!f) {
        const g = new THREE.Group();
        g.rotation.y = ry;
        this.groups[lv].add(g);
        f = { b: ry === 0 && lv === 1 ? b : new GeoBuilder(), g, ry };
        frames.set(key, f);
      }
      return f;
    };
    // 世界の座標 → 回した入れ物の中の座標
    const toLocal = (ry: number, p: { x: number; z: number }) => ({ x: p.x * Math.cos(ry) - p.z * Math.sin(ry), z: p.x * Math.sin(ry) + p.z * Math.cos(ry) });
    for (const def of tables) {
      const fr = frameOf(def);
      const b = fr.b;
      const model = def.slotModel ?? 'standard';
      const st = STYLE[model];
      const body = mat('body' + model, { color: st.body, roughness: 0.35, metalness: 0.4 });
      const accent = mat('accent' + model, { color: st.accent, emissive: st.accent, emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.6 });
      const chrome = mat('chrome', { color: '#b8bcc4', roughness: 0.2, metalness: 0.9 });
      const black = mat('black', { color: '#0a0a0a', roughness: 0.5 });
      const { x, z } = toLocal(fr.ry, def.pos);
      const fz = z + def.d / 2; // 台座の前の面（+z）
      const fb = z - 0.02 + 0.25; // 本体の前の面
      // 台座・本体・上の看板の箱・側面の光る帯
      b.box(black, 0.8, 0.78, 0.6, { x, y: 0.39, z });
      b.box(body, 0.76, 1.22, 0.5, { x, y: 1.39, z: z - 0.02 });
      b.box(body, 0.76, 0.34, 0.36, { x, y: 2.17, z: z - 0.08 });
      for (const sx of [-1, 1]) b.box(accent, 0.03, 1.2, 0.04, { x: x + sx * 0.37, y: 1.4, z: fb });
      b.box(accent, 0.76, 0.03, 0.04, { x, y: 2.0, z: fb });
      // ボタンの台（BET・STOP×3・レバー）と、コインの受け皿
      b.box(body, 0.74, 0.08, 0.16, { x, y: 1.02, z: fz + 0.05 });
      for (let i = 0; i < 3; i++) b.cyl(mat('stopbtn', { color: '#ff5a3a', emissive: '#ff3a1a', emissiveIntensity: 0.7 }), 0.03, 0.03, 0.025, 12, { x: x - 0.12 + i * 0.12, y: 1.06, z: fz + 0.08 });
      b.cyl(chrome, 0.012, 0.012, 0.2, 8, { x: x + 0.3, y: 1.05, z: fz + 0.08, rx: -0.5 });
      b.add(mat('leverball', { color: '#e02020', roughness: 0.3 }), new THREE.SphereGeometry(0.035, 12, 10), { x: x + 0.3, y: 1.22, z: fz + 0.17 });
      b.box(chrome, 0.5, 0.06, 0.14, { x, y: 0.82, z: fz + 0.06 });
      // 椅子（丸い座面と脚）
      const s = toLocal(fr.ry, def.seats[0]!);
      b.cyl(chrome, 0.03, 0.05, 0.42, 10, { x: s.x, y: 0, z: s.z });
      b.cyl(mat('stool', { color: '#5a0d12', roughness: 0.5 }), 0.2, 0.2, 0.08, 18, { x: s.x, y: 0.42, z: s.z });
      // 画面（リール）と看板（データカウンター）とランプ
      const screen = canvas(256, 200);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.48), new THREE.MeshBasicMaterial({ map: screen.tex }));
      scr.position.set(x, 1.5, fb + 0.003);
      const sign = canvas(256, 104);
      const sg = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.29), new THREE.MeshBasicMaterial({ map: sign.tex }));
      sg.position.set(x, 2.17, z + 0.1 + 0.002);
      const lamp = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), this.lampOff);
      lamp.position.set(x - 0.2, 1.18, fb + 0.004);
      fr.g.add(scr, sg, lamp);
      const m: Machine = { def, level: ugLevelOf(def.pos), model, screen, sign, lamp, view: null };
      this.machines.set(def.id, m);
      this.drawScreen(m);
      this.drawSign(m);
    }
    // 天井の明かり（光る帯）と、入口の上の「SLOTS」の看板
    const glow = mat('ceilglow', { color: '#ffe2b0', emissive: '#ffd08a', emissiveIntensity: 1.4 });
    for (const zz of [-3, -5.5, -8]) b.box(glow, 9, 0.03, 0.18, { x: 23, y: 3.76, z: zz });
    const entry = canvas(256, 64);
    entry.ctx.fillStyle = '#120808';
    entry.ctx.fillRect(0, 0, 256, 64);
    entry.ctx.font = "900 44px Impact, 'Arial Black', sans-serif";
    entry.ctx.textAlign = 'center';
    entry.ctx.textBaseline = 'middle';
    entry.ctx.shadowColor = '#ff3a6a';
    entry.ctx.shadowBlur = 16;
    entry.ctx.fillStyle = '#ff8ab0';
    entry.ctx.fillText('SLOTS', 128, 34);
    for (const [zz, ry] of [
      [-1.62, 0],
      [-1.38, Math.PI],
    ] as const) {
      const e = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.45), new THREE.MeshBasicMaterial({ map: entry.tex }));
      e.position.set(23, 2.75, zz);
      e.rotation.y = ry;
      this.groups[1].add(e);
    }
    // 奥の壁のジャックポットの表示
    const bd = UG_MAP.slots.board;
    const frame = mat('boardframe', { color: '#b08d57', roughness: 0.3, metalness: 0.85 });
    b.box(frame, bd.w + 0.16, bd.h + 0.16, 0.06, { x: bd.x, y: bd.y, z: bd.z - 0.03 });
    const board1: Board = { level: 1, ...canvas(1024, 192), yen: -1 };
    const bm = new THREE.Mesh(new THREE.PlaneGeometry(bd.w, bd.h), new THREE.MeshBasicMaterial({ map: board1.tex }));
    bm.position.set(bd.x, bd.y, bd.z + 0.01);
    this.groups[1].add(bm);
    // 高級カジノの東の壁の表示（地下 2 階の高額台の基金。台の上。真ちゅうの太い枠）
    const gb = UG_MAP.grand.slotBoard;
    const b2 = new GeoBuilder();
    b2.box(frame, 0.08, gb.h + 0.22, gb.w + 0.22, { x: gb.x - 0.04, y: gb.y, z: gb.z });
    b2.box(mat('boardframeDark', { color: '#0b0906', roughness: 0.4, metalness: 0.5 }), 0.1, gb.h + 0.08, gb.w + 0.08, { x: gb.x - 0.06, y: gb.y, z: gb.z });
    const board2: Board = { level: 2, ...canvas(1024, 192), yen: -1 };
    const gm = new THREE.Mesh(new THREE.PlaneGeometry(gb.w, gb.h), new THREE.MeshBasicMaterial({ map: board2.tex }));
    gm.position.set(gb.x - 0.115, gb.y, gb.z);
    gm.rotation.y = -Math.PI / 2;
    this.groups[2].add(gm);
    this.boards = { 1: board1, 2: board2 };
    this.drawBoard(board1, 1_000_000, false);
    this.drawBoard(board2, 100_000_000, false);
    this.groups[1].add(meshesFromMerged(b.merged()));
    this.groups[2].add(meshesFromMerged(b2.merged()));
    for (const f of frames.values()) if (f.b !== b) f.g.add(meshesFromMerged(f.b.merged()));
  }

  /** 台の様子（届くたびに） */
  setView(v: SlotView): void {
    const m = this.machines.get(v.id);
    if (!m) return;
    m.view = v;
    this.drawScreen(m);
    this.drawSign(m);
    m.lamp.material = v.lamp ? this.lampOn : this.lampOff;
    const bd = this.boards[m.level];
    const jpYen = v.jp.yen ?? v.jp.coins * (v.coin ?? 100);
    if (jpYen !== bd.yen && this.fx?.board !== bd) this.drawBoard(bd, jpYen, false);
  }

  /** ジャックポット（yen は当たった額）: 当たった台から光の柱と紙吹雪。その階の基金の表示が点滅する（10 秒） */
  jackpot(machine: string, yen: number): void {
    const m = this.machines.get(machine);
    if (!m) return;
    this.clearFx();
    const origin = new THREE.Vector3(m.def.pos.x, 0, m.def.pos.z);
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 3.8, 24, 1, true),
      new THREE.MeshBasicMaterial({ color: '#ffd54a', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    pillar.position.set(origin.x, 1.9, origin.z);
    const n = 320;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const vel = new Float32Array(n * 3);
    const palette = [new THREE.Color('#ffd54a'), new THREE.Color('#fff4c0'), new THREE.Color('#ff3a4a'), new THREE.Color('#ffffff')];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = origin.x + (Math.random() - 0.5) * 5;
      pos[i * 3 + 1] = 1 + Math.random() * 2.8;
      pos[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 5;
      vel[i * 3] = (Math.random() - 0.5) * 0.6;
      vel[i * 3 + 1] = -0.6 - Math.random() * 0.8;
      vel[i * 3 + 2] = (Math.random() - 0.5) * 0.6;
      const c = palette[i % palette.length]!;
      col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const confetti = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.07, vertexColors: true, transparent: true, opacity: 1, depthWrite: false }));
    this.groups[m.level].add(pillar, confetti);
    const board = this.boards[m.level];
    this.fx = { at: this.t, pillar, confetti, vel, origin, board };
    this.jpGlow = 10;
    this.drawBoard(board, yen, true);
  }

  private clearFx(): void {
    if (!this.fx) return;
    this.fx.pillar.parent?.remove(this.fx.pillar);
    this.fx.confetti.parent?.remove(this.fx.confetti);
    this.fx.pillar.geometry.dispose();
    (this.fx.pillar.material as THREE.Material).dispose();
    this.fx.confetti.geometry.dispose();
    (this.fx.confetti.material as THREE.Material).dispose();
    this.fx = null;
  }

  update(t: number, dt: number): void {
    this.t = t;
    // 光っているランプはゆっくり明滅
    const blink = Math.sin(t * 6) > -0.6;
    for (const m of this.machines.values()) if (m.view?.lamp) m.lamp.material = blink ? this.lampOn : this.lampOff;
    if (this.jpGlow > 0) this.jpGlow = Math.max(0, this.jpGlow - dt);
    const fx = this.fx;
    if (!fx) return;
    const age = t - fx.at;
    const pm = fx.pillar.material as THREE.MeshBasicMaterial;
    pm.opacity = Math.max(0, 0.55 * (1 - age / 10)) * (0.7 + 0.3 * Math.sin(t * 14));
    fx.pillar.scale.setScalar(1 + 0.15 * Math.sin(t * 5));
    fx.pillar.rotation.y += dt * 0.8;
    const p = fx.confetti.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = p.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i] = arr[i]! + fx.vel[i]! * dt + Math.sin(t * 3 + i) * 0.004;
      arr[i + 1] = arr[i + 1]! + fx.vel[i + 1]! * dt;
      arr[i + 2] = arr[i + 2]! + fx.vel[i + 2]! * dt;
      if (arr[i + 1]! < 0.05 && age < 8) arr[i + 1] = 3.6;
    }
    p.needsUpdate = true;
    (fx.confetti.material as THREE.PointsMaterial).opacity = age < 8 ? 1 : Math.max(0, 1 - (age - 8) / 2);
    // 基金の表示の点滅
    const bd = fx.board;
    if (Math.floor(age * 6) % 2 === 0) this.drawBoard(bd, bd.yen, true);
    else this.drawBoard(bd, bd.yen, false, true);
    if (age > 10) {
      this.clearFx();
      this.drawBoard(bd, bd.yen, false);
    }
  }

  private drawScreen(m: Machine): void {
    const { ctx: c, cv, tex } = m.screen;
    const v = m.view;
    const st = STYLE[m.model];
    c.fillStyle = '#0c0c10';
    c.fillRect(0, 0, cv.width, cv.height);
    c.fillStyle = st.accent;
    c.fillRect(0, 0, cv.width, 6);
    const rw = 70;
    const rh = 150;
    const x0 = (cv.width - rw * 3 - 8) / 2;
    const y0 = 16;
    for (let r = 0; r < 3; r++) {
      const spinning = !!v?.spin && v.spin.stops[r] === null;
      const pos = v ? (v.spin ? (v.spin.stops[r] ?? v.spin.from[r]! + 0.5) : v.reels[r]!) : r * 7;
      drawReel(c, r, pos, x0 + r * (rw + 4), y0, rw, rh, spinning);
    }
    // 中段のライン
    c.strokeStyle = 'rgba(255,60,60,0.85)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x0 - 4, y0 + rh / 2);
    c.lineTo(x0 + rw * 3 + 12, y0 + rh / 2);
    c.stroke();
    // 下の帯: ボーナス中・座っている人
    c.font = "800 16px 'Hiragino Sans', sans-serif";
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (v?.bonus) {
      c.fillStyle = v.bonus.kind === 'big' ? '#ff3a4a' : '#3a8aff';
      c.fillRect(0, cv.height - 30, cv.width, 30);
      c.fillStyle = '#fff';
      c.fillText(`${v.bonus.kind === 'big' ? 'BIG' : 'REG'} BONUS  ${v.bonus.paid}/${v.bonus.cap}`, cv.width / 2, cv.height - 15);
    } else {
      c.fillStyle = '#9aa0b0';
      c.fillText(v?.seat ? `${v.seat.name}` : '空き台', cv.width / 2, cv.height - 15);
    }
    tex.needsUpdate = true;
  }

  private drawSign(m: Machine): void {
    const { ctx: c, cv, tex } = m.sign;
    const st = STYLE[m.model];
    const g = c.createLinearGradient(0, 0, 0, cv.height);
    g.addColorStop(0, st.sign);
    g.addColorStop(1, '#050505');
    c.fillStyle = g;
    c.fillRect(0, 0, cv.width, cv.height);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = st.signText;
    c.font = "900 30px Impact, 'Arial Black', sans-serif";
    c.fillText(SLOT_MODELS[m.model].name, cv.width / 2, 30);
    const d = m.view?.cur;
    c.font = "800 22px 'Courier New', monospace";
    c.fillStyle = '#7fffb0';
    c.fillText(`G ${d?.games ?? 0}  B ${d?.big ?? 0}  R ${d?.reg ?? 0}`, cv.width / 2, 76);
    tex.needsUpdate = true;
  }

  private drawBoard(bd: Board, amount: number, flash: boolean, dim = false): void {
    const { ctx: c, cv, tex } = bd;
    bd.yen = amount;
    c.fillStyle = flash ? '#3a2600' : '#0a0604';
    c.fillRect(0, 0, cv.width, cv.height);
    c.textBaseline = 'middle';
    c.shadowColor = '#ffb000';
    if (bd.level === 2) {
      // 高級カジノ: 金の細い枠・2 段（上に名前、下に金額。¥1億を超える桁でも入るように）
      c.strokeStyle = flash ? '#fff2c0' : 'rgba(214,178,94,0.85)';
      c.lineWidth = 4;
      c.strokeRect(10, 10, cv.width - 20, cv.height - 20);
      c.textAlign = 'center';
      c.font = "700 40px Georgia, 'Times New Roman', serif";
      c.fillStyle = flash ? '#ffffff' : dim ? '#8a6a20' : '#e8c878';
      c.shadowBlur = flash ? 24 : 8;
      c.fillText('JIRO GRAND JACKPOT', cv.width / 2, 52);
      c.font = "900 84px 'Courier New', monospace";
      c.fillStyle = flash ? '#fff6b0' : dim ? '#8a7a40' : '#ffe8a0';
      c.fillText(yen(amount), cv.width / 2, 128);
    } else {
      c.textAlign = 'left';
      c.font = "900 64px Impact, 'Arial Black', sans-serif";
      c.fillStyle = flash ? '#ffffff' : dim ? '#8a6a20' : '#ffd54a';
      c.shadowBlur = flash ? 30 : 12;
      c.fillText('JIRO JACKPOT', 40, 96);
      c.textAlign = 'right';
      c.font = "900 92px 'Courier New', monospace";
      c.fillStyle = flash ? '#fff6b0' : dim ? '#8a7a40' : '#ffe8a0';
      c.fillText(yen(amount), cv.width - 40, 100);
    }
    c.shadowBlur = 0;
    tex.needsUpdate = true;
  }

  dispose(): void {
    this.clearFx();
    for (const m of this.machines.values()) {
      m.screen.tex.dispose();
      m.sign.tex.dispose();
    }
    this.boards[1].tex.dispose();
    this.boards[2].tex.dispose();
  }
}

/** JIRO! ランプ（光っている・消えている） */
function lampTexture(on: boolean): THREE.CanvasTexture {
  return cached('slotlamp:' + on, () => {
    const { ctx: c, tex } = canvas(128, 64);
    c.fillStyle = on ? '#2a0606' : '#120808';
    c.fillRect(0, 0, 128, 64);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = "900 40px Impact, 'Arial Black', sans-serif";
    if (on) {
      c.shadowColor = '#ffcc00';
      c.shadowBlur = 18;
    }
    c.fillStyle = on ? '#ffe14a' : '#3a2a2a';
    c.fillText('JIRO!', 64, 34);
    tex.needsUpdate = true;
    return tex;
  });
}
