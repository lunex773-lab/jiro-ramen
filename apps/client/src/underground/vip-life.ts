// VIP HIGH ROLLER の人の動き（統合カジノ G9 2026-12-15。docs/GRAND_CASINO_PLAN.md 17 章）。
// 専属ディーラー: 座った人に会社名で挨拶しておじぎ・大きく勝つと拍手（頭の上に吹き出し）。
// ウェイター: ラウンジの席に座った人の所へ、銀のトレーでシャンパンを運ぶ（地図の道すじ UG_MAP.vip.lounge[i].route を歩く）。
// どちらも見た目だけで、お金・勝ち負けは動かない。座っている人の様子（サーバーの members）から、どの画面でも同じ順に動く。
// 部屋に入る前から座っていた人は、ウェイターを待たずに最初からグラスを持つ

import * as THREE from 'three';
import { UG_MAP, VIP_HOST, vipHostLine, type UgNpcDef, type UgTableDef, type Vec2 } from '@jiro/core';
import type { CharacterAct, CharacterModel } from '../render/models/character';
import { canvasTexture, JP_FONT } from '../render/models/textures';

/** 専属ディーラーの反応 */
export type VipReaction = 'greet' | 'bye' | 'clap' | 'nod';

const ACT: Record<VipReaction, [CharacterAct, number]> = { greet: ['bow', 1.7], bye: ['bow', 1.4], clap: ['clap', 2.8], nod: ['nod', 1.4] };

/** ウェイターの歩く速さ（m/秒）と、席の前でトレーを差し出してからおじぎを終えるまでの秒数 */
export const WAITER = { speed: 1.1, serveSec: 1.8, handAt: 0.7, aside: 0.6 } as const;

interface Host {
  def: UgTableDef;
  model: CharacterModel;
  bubble: THREE.Sprite | null;
  /** 吹き出しの残りの秒数 */
  say: number;
  /** 動き（おじぎ・拍手）の残りの秒数 */
  act: number;
}

/** VIP の客（統合修正 v2.0 VIP-004）: 話しかけると吹き出し。立ち話の 2 人はときどき身ぶり・笑う */
interface Guest {
  def: UgNpcDef;
  model: CharacterModel;
  bubble: THREE.Sprite | null;
  say: number;
  act: number;
  /** 次の立ち話の身ぶりまでの秒数 */
  idle: number;
}

type WaiterState =
  | { k: 'home' }
  | { k: 'go'; seat: number; pid: string; path: Vec2[]; i: number }
  | { k: 'serve'; seat: number; pid: string; path: Vec2[]; t: number; handed: boolean }
  | { k: 'back'; path: Vec2[]; i: number };

/** 吹き出しの文字を折り返す（句読点の後ろで切りやすく。最大 4 行） */
function wrap(c: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const ch of text) {
    if (c.measureText(line + ch).width > maxW && line) {
      // 行頭に句読点が来ないように、前の行へ寄せる
      if ('、。！？」'.includes(ch)) {
        out.push(line + ch);
        line = '';
        continue;
      }
      out.push(line);
      line = ch;
    } else line += ch;
  }
  if (line) out.push(line);
  if (out.length > 4) {
    out.length = 4;
    out[3] = out[3]!.slice(0, -1) + '…';
  }
  return out;
}

/** 吹き出しの絵（クリーム色の角の丸い札・下に小さな尾・上に金の名前） */
function bubbleSprite(name: string, text: string): THREE.Sprite {
  const W = 512;
  const H = 256;
  const tex = canvasTexture(
    W,
    H,
    (c) => {
      c.clearRect(0, 0, W, H);
      c.font = `600 30px ${JP_FONT}`;
      const lines = wrap(c, text, W - 64);
      const lh = 38;
      const boxH = 54 + lines.length * lh + 16;
      const top = H - 26 - boxH;
      const r = 22;
      c.fillStyle = 'rgba(252,248,238,0.96)';
      c.strokeStyle = '#c9a24a';
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(12 + r, top);
      c.lineTo(W - 12 - r, top);
      c.quadraticCurveTo(W - 12, top, W - 12, top + r);
      c.lineTo(W - 12, top + boxH - r);
      c.quadraticCurveTo(W - 12, top + boxH, W - 12 - r, top + boxH);
      c.lineTo(W / 2 + 18, top + boxH);
      c.lineTo(W / 2, H - 4);
      c.lineTo(W / 2 - 18, top + boxH);
      c.lineTo(12 + r, top + boxH);
      c.quadraticCurveTo(12, top + boxH, 12, top + boxH - r);
      c.lineTo(12, top + r);
      c.quadraticCurveTo(12, top, 12 + r, top);
      c.closePath();
      c.fill();
      c.stroke();
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillStyle = '#9a7420';
      c.font = `700 26px ${JP_FONT}`;
      c.fillText(`♛ ${name}`, 34, top + 30);
      c.fillStyle = '#1c1712';
      c.font = `600 30px ${JP_FONT}`;
      lines.forEach((l, i) => c.fillText(l, 34, top + 54 + lh / 2 + i * lh));
    },
    { mipmaps: false },
  );
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.9, 0.95, 1);
  sp.renderOrder = 31;
  return sp;
}

function disposeSprite(sp: THREE.Sprite): void {
  sp.removeFromParent();
  sp.material.map?.dispose();
  sp.material.dispose();
}

export class VipLife {
  private hosts = new Map<string, Host>();
  private guests = new Map<string, Guest>();
  private waiter: CharacterModel | null = null;
  private wPos: Vec2 = { ...UG_MAP.vip.waiter.home };
  private wYaw: number = UG_MAP.vip.waiter.yaw;
  private wMoving = false;
  private ws: WaiterState = { k: 'home' };
  /** 前のコマの時刻（秒）。ウェイターを実際の時間で進めるため */
  private lastT: number | null = null;
  /** 運ぶのを待っている席（座った順） */
  private queue: { seat: number; pid: string }[] = [];
  /** グラスを受け取った人（席 → その人） */
  private served = new Map<number, string>();
  /** 今座っている人（席 → その人） */
  private occ = new Map<number, string>();
  /** グラスを渡した（自分なら画面に知らせる） */
  onServed: ((seat: number, pid: string) => void) | null = null;

  /** 専属ディーラー（台の名前つきの NPC） */
  addHost(def: UgTableDef, model: CharacterModel): void {
    this.hosts.set(def.id, { def, model, bubble: null, say: 0, act: 0 });
  }

  /** VIP の客（統合修正 v2.0 VIP-004） */
  addGuest(def: UgNpcDef, model: CharacterModel): void {
    this.guests.set(def.id, { def, model, bubble: null, say: 0, act: 0, idle: 1.5 + (def.id.length % 4) });
  }

  /** 客が話す（頭の上に名前つきの吹き出しと、うなずき・手を振る） */
  guestSay(id: string, line: string, act: CharacterAct = 'nod'): void {
    const g = this.guests.get(id);
    if (!g) return;
    g.model.setAct(act);
    g.act = 1.5;
    if (g.bubble) disposeSprite(g.bubble);
    g.bubble = bubbleSprite(g.def.name, line);
    g.bubble.position.set(0, 2.2, 0);
    g.model.group.add(g.bubble);
    g.say = VIP_HOST.lineSec;
  }

  setWaiter(model: CharacterModel): void {
    this.waiter = model;
    model.setHeld('tray');
    model.group.position.set(this.wPos.x, 0, this.wPos.z);
    model.group.rotation.y = this.wYaw;
  }

  /** ディーラーの反応（吹き出しとおじぎ・拍手・うなずき）。言った言葉を返す（うなずきは null） */
  react(tableId: string, kind: VipReaction, name: string, seed = 0): string | null {
    const h = this.hosts.get(tableId);
    if (!h) return null;
    const [act, sec] = ACT[kind];
    h.model.setAct(act);
    h.act = sec;
    if (kind === 'nod') return null;
    const line = vipHostLine(h.def.host?.name ?? '', kind, name, seed);
    if (h.bubble) disposeSprite(h.bubble);
    h.bubble = bubbleSprite(h.def.host?.name ?? 'ディーラー', line);
    h.bubble.position.set(0, 2.52, 0);
    h.model.group.add(h.bubble);
    h.say = VIP_HOST.lineSec;
    return line;
  }

  /**
   * ラウンジの席に座っている人（席 → pid）。fresh = 今はじめて見た人（部屋に入る前から座っていた人はウェイターを待たない）
   */
  setSeated(occ: Map<number, string>, fresh: ReadonlySet<string>): void {
    this.occ = occ;
    for (const [seat, pid] of this.served) if (occ.get(seat) !== pid) this.served.delete(seat);
    this.queue = this.queue.filter((q) => occ.get(q.seat) === q.pid);
    for (const [seat, pid] of occ) {
      if (this.served.get(seat) === pid) continue;
      if (fresh.has(pid)) {
        this.served.set(seat, pid);
        continue;
      }
      const busy = (this.ws.k === 'go' || this.ws.k === 'serve') && this.ws.seat === seat && this.ws.pid === pid;
      if (!busy && !this.queue.some((q) => q.seat === seat)) this.queue.push({ seat, pid });
    }
    // 運ぶ途中で席が空いたら引き返す
    if (this.ws.k === 'go' && occ.get(this.ws.seat) !== this.ws.pid) this.turnBack(this.ws.path, this.ws.i);
    if (this.ws.k === 'serve' && occ.get(this.ws.seat) !== this.ws.pid) this.turnBack(this.ws.path, this.ws.path.length);
  }

  /** グラスを持っているか（ウェイターから受け取って、まだ座っている人） */
  hasFlute(pid: string): boolean {
    for (const p of this.served.values()) if (p === pid) return true;
    return false;
  }

  /** 今、ウェイターがだれかの所へ向かっているか（試験用） */
  get waiterBusy(): boolean {
    return this.ws.k !== 'home';
  }

  /**
   * 席へ運ぶ道すじ。最後は席の前の立つ所から、来た側へ少し横にずれた所（座った人の正面をふさがない。斜めからトレーを差し出す）
   */
  private servePath(seat: number): Vec2[] {
    const ls = UG_MAP.vip.lounge[seat]!;
    const path = ls.route.slice();
    const st = ls.stand;
    const prev = path[path.length - 2] ?? UG_MAP.vip.waiter.home;
    const lx = Math.cos(ls.yaw);
    const lz = -Math.sin(ls.yaw);
    const sgn = (prev.x - st.x) * lx + (prev.z - st.z) * lz >= 0 ? 1 : -1;
    path[path.length - 1] = { x: st.x + lx * sgn * WAITER.aside, z: st.z + lz * sgn * WAITER.aside };
    return path;
  }

  /** 来た道を、今いる所から戻る（i = 次に向かっていた点の番号） */
  private turnBack(path: readonly Vec2[], i: number): void {
    const back = path.slice(0, Math.max(1, i)).reverse();
    this.ws = { k: 'back', path: back, i: 0 };
  }

  /** 道すじに沿って歩く（着いたら true） */
  private walk(path: readonly Vec2[], st: { i: number }, dt: number): boolean {
    let step = WAITER.speed * dt;
    while (st.i < path.length) {
      const p = path[st.i]!;
      const dx = p.x - this.wPos.x;
      const dz = p.z - this.wPos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-3) this.turnTo(Math.atan2(dx, dz), dt);
      if (d <= step) {
        this.wPos = { x: p.x, z: p.z };
        step -= d;
        st.i++;
        continue;
      }
      this.wPos = { x: this.wPos.x + (dx / d) * step, z: this.wPos.z + (dz / d) * step };
      return false;
    }
    return true;
  }

  private turnTo(yaw: number, dt: number): void {
    const d = Math.atan2(Math.sin(yaw - this.wYaw), Math.cos(yaw - this.wYaw));
    this.wYaw += d * Math.min(1, dt * 8);
  }

  update(t: number, dt: number, visible: boolean): void {
    // ディーラー（吹き出しは少しずつ薄く・動きは時間で止める）
    for (const h of this.hosts.values()) {
      if (h.act > 0) {
        h.act -= dt;
        if (h.act <= 0) h.model.setAct(null);
      }
      if (h.bubble) {
        h.say -= dt;
        if (h.say <= 0) {
          disposeSprite(h.bubble);
          h.bubble = null;
        } else h.bubble.material.opacity = Math.min(1, h.say / 0.6, (VIP_HOST.lineSec - h.say) / 0.25 + 0.2);
      }
    }
    // VIP の客: 動き・吹き出しは時間で止める。立ち話の 2 人は、部屋にいる間ときどき話す身ぶり・笑う
    for (const g of this.guests.values()) {
      if (g.act > 0) {
        g.act -= dt;
        if (g.act <= 0) g.model.setAct(null);
      } else if (g.def.chat && visible) {
        g.idle -= dt;
        if (g.idle <= 0) {
          g.model.setAct(Math.random() < 0.7 ? 'talk' : 'laugh');
          g.act = 2.2;
          g.idle = 3.5 + Math.random() * 5;
        }
      }
      if (g.bubble) {
        g.say -= dt;
        if (g.say <= 0) {
          disposeSprite(g.bubble);
          g.bubble = null;
        } else g.bubble.material.opacity = Math.min(1, g.say / 0.6, (VIP_HOST.lineSec - g.say) / 0.25 + 0.2);
      }
    }
    // ウェイター: dt は 1 コマ 0.1 秒までなので、重い端末（1 秒に数コマ）では実際の時刻の差で進めて遅れないようにする（画面を離れていたときは 2 秒まで）
    const wdt = this.lastT === null ? dt : Math.max(dt, Math.min(2, t - this.lastT));
    this.lastT = t;
    const w = this.ws;
    this.wMoving = false;
    if (w.k === 'home') {
      this.turnTo(UG_MAP.vip.waiter.yaw, wdt);
      const next = this.queue.shift();
      if (next) this.ws = { k: 'go', seat: next.seat, pid: next.pid, path: this.servePath(next.seat), i: 0 };
    } else if (w.k === 'go') {
      this.wMoving = true;
      if (this.walk(w.path, w, wdt)) {
        this.ws = { k: 'serve', seat: w.seat, pid: w.pid, path: w.path, t: 0, handed: false };
        this.waiter?.setAct('bow');
      }
    } else if (w.k === 'serve') {
      const seat = UG_MAP.vip.lounge[w.seat]!;
      this.turnTo(Math.atan2(seat.x - this.wPos.x, seat.z - this.wPos.z), wdt);
      w.t += wdt;
      if (!w.handed && w.t >= WAITER.handAt) {
        w.handed = true;
        this.served.set(w.seat, w.pid);
        this.onServed?.(w.seat, w.pid);
      }
      if (w.t >= WAITER.serveSec) {
        this.waiter?.setAct(null);
        this.turnBack(w.path, w.path.length);
      }
    } else {
      this.wMoving = true;
      if (this.walk(w.path, w, wdt)) this.ws = { k: 'home' };
    }
    const m = this.waiter;
    if (!m) return;
    m.group.position.set(this.wPos.x, 0, this.wPos.z);
    m.group.rotation.y = this.wYaw;
    m.group.visible = visible;
    if (visible) m.update(this.wMoving ? 'walk' : 'stand', t, dt);
  }

  /** ウェイターの今の位置（話しかける的・試験用） */
  get waiterPos(): Vec2 {
    return this.wPos;
  }

  dispose(): void {
    for (const h of this.hosts.values()) if (h.bubble) disposeSprite(h.bubble);
    this.hosts.clear();
    for (const g of this.guests.values()) if (g.bubble) disposeSprite(g.bubble);
    this.guests.clear();
    this.waiter?.dispose();
    this.waiter = null;
  }
}
