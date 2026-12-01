// 地下にいる間の画面と操作（地下の計画 2026-12-01）。お店の画面（HUD）は隠し、地下の画面を出す。
// 移動はお店と同じ操作（スティック・キーボード）。近づいた物（エレベーター・台・商人・バーテンダー）に操作のボタンを出す。
// ゲーム台に近づくと、台の案内（ゲーム名・参加人数・参加条件・賭け金）を出す（設計書 6-3）。

import * as THREE from 'three';
import {
  BALANCE,
  tableRect,
  UG_GESTURE_IDS,
  UG_GESTURES,
  UG_MAP,
  UG_MAX_MEMBERS,
  ugMove,
  type UgGesture,
  type UgMemberView,
  type UgServerMsg,
  type UgTableDef,
  type Vec2,
} from '@jiro/core';
import type { Controls } from '../game/controls';
import { rayBox, type Box } from '../game/targeting';
import { h, toast } from '../ui/dom';
import { UgConnection } from './net';
import { tableInfo, UgScene } from './scene';

type TargetKind = 'elevator' | 'table' | 'merchant' | 'bartender';

interface UgTarget {
  id: string;
  kind: TargetKind;
  name: string;
  box: Box;
  /** 手の届く距離（箱の縁から） */
  reach: number;
  table?: UgTableDef;
}

const EYE = 1.58;

function targets(): UgTarget[] {
  const out: UgTarget[] = [];
  const car = UG_MAP.elevator.car;
  out.push({ id: 'elevator', kind: 'elevator', name: 'エレベーター', box: { id: 'elevator', min: [car.x0 - 0.1, 0, car.z1 - 0.15], max: [car.x1 + 0.45, 2.2, car.z1 + 0.1] }, reach: 1.4 });
  for (const t of UG_MAP.tables) {
    const r = tableRect(t);
    out.push({ id: t.id, kind: 'table', name: t.name, box: { id: t.id, min: [r.x0 - 0.1, 0, r.z0 - 0.1], max: [r.x1 + 0.1, 1.0, r.z1 + 0.1] }, reach: 1.6, table: t });
  }
  const mc = UG_MAP.market.counter;
  const mp = UG_MAP.market.merchant;
  out.push({ id: 'merchant', kind: 'merchant', name: '商人（闇取引所）', box: { id: 'merchant', min: [mc.x0, 0, mc.z0 - 0.05], max: [mc.x1, 1.9, mp.z + 0.4] }, reach: 1.4 });
  const bc = UG_MAP.bar.counter;
  out.push({ id: 'bartender', kind: 'bartender', name: 'バーテンダー', box: { id: 'bartender', min: [bc.x0, 0, bc.z0], max: [bc.x1, 1.9, bc.z1] }, reach: 1.2 });
  return out;
}

/** 箱の縁までの水平の距離 */
function distToBox(p: Vec2, b: Box): number {
  const dx = Math.max(b.min[0] - p.x, 0, p.x - b.max[0]);
  const dz = Math.max(b.min[2] - p.z, 0, p.z - b.max[2]);
  return Math.hypot(dx, dz);
}

export interface UgModeOptions {
  root: HTMLElement;
  renderer: THREE.WebGLRenderer;
  controls: Controls;
  url: string;
  companyName: string;
  money: number;
  /** 地上へ戻る（reason は出された理由。自分で戻ったときは null） */
  onExit(reason: string | null): void;
}

export class UndergroundMode {
  readonly scene: UgScene;
  private conn: UgConnection;
  private el: HTMLElement;
  private fade: HTMLElement;
  private topCount: HTMLElement;
  private crosshair: HTMLElement;
  private focusLabel: HTMLElement;
  private card: HTMLElement;
  private actBtn: HTMLButtonElement;
  private gestPanel: HTMLElement;
  private members = new Map<string, UgMemberView>();
  private myId = '';
  private pos: Vec2 = { ...UG_MAP.elevator.spawn };
  private welcomed = false;
  private leaving = false;
  private exited = false;
  private fadeLevel = 1;
  private fadeTarget = 1;
  private doorTimer = 0;
  private focus: UgTarget | null = null;
  private focusAcc = 0;
  private readonly targets = targets();
  private cardFor: string | null = null;

  constructor(private o: UgModeOptions) {
    this.scene = new UgScene(o.renderer);
    o.controls.yaw = UG_MAP.elevator.yaw;
    o.controls.pitch = 0;
    this.topCount = h('span', { class: 'ug-count' }, `👥 1/${UG_MAX_MEMBERS}`);
    this.crosshair = h('div', { class: 'crosshair' });
    this.focusLabel = h('div', { class: 'focus-label' });
    this.card = h('div', { class: 'ug-card', hidden: true });
    this.actBtn = h('button', { class: 'act primary ug-act', type: 'button', hidden: true }) as HTMLButtonElement;
    this.actBtn.addEventListener('click', () => this.press());
    this.gestPanel = h(
      'div',
      { class: 'ug-gestures', hidden: true },
      ...UG_GESTURE_IDS.map((g) => {
        const b = h('button', { class: 'ug-gesture', type: 'button', 'data-ug-gesture': g }, h('span', { class: 'act-icon' }, UG_GESTURES[g].emoji), h('span', { class: 'act-label' }, UG_GESTURES[g].label));
        b.addEventListener('click', () => this.gesture(g));
        return b;
      }),
    );
    const gestBtn = h('button', { class: 'act ug-gest-btn', type: 'button', 'aria-label': 'ジェスチャー' }, h('span', { class: 'act-icon' }, '🙋'), h('span', { class: 'act-label' }, '動作'));
    gestBtn.addEventListener('click', () => (this.gestPanel.hidden = !this.gestPanel.hidden));
    this.fade = h('div', { class: 'ug-fade' });
    this.el = h(
      'div',
      { class: 'ug-ui', 'data-underground': '1' },
      h(
        'div',
        { class: 'ug-top' },
        h('span', { class: 'ug-title' }, `🥃 地下 · ${o.companyName}`),
        this.topCount,
        h('span', { class: 'ug-money' }, `¥${o.money.toLocaleString('ja-JP')}`),
      ),
      this.crosshair,
      this.focusLabel,
      this.card,
      h('div', { class: 'ug-actions' }, this.gestPanel, gestBtn, this.actBtn),
      this.fade,
    );
    o.root.append(this.el);
    o.root.classList.add('ug-mode');
    this.conn = new UgConnection(o.url, { onMessage: (m) => this.onMessage(m), onClosed: (r) => this.onClosed(r) });
    this.conn.open();
  }

  private onMessage(m: UgServerMsg): void {
    switch (m.t) {
      case 'welcome':
        this.myId = m.you;
        this.members.clear();
        for (const v of m.members) this.members.set(v.pid, v);
        this.pos = { x: m.spawn.x, z: m.spawn.z };
        this.o.controls.yaw = m.spawn.yaw;
        this.welcomed = true;
        // 着いたらエレベーターの扉が開き、明るくなる
        this.fadeTarget = 0;
        this.scene.elevatorOpen = true;
        this.doorTimer = 2.5;
        this.syncMembers();
        break;
      case 'members':
        for (const v of m.m) this.members.set(v.pid, v);
        this.syncMembers();
        break;
      case 'part':
        this.members.delete(m.pid);
        this.syncMembers();
        break;
      case 'correct':
        this.pos = { x: m.x, z: m.z };
        this.conn.corrected(m.x, m.z);
        break;
      case 'bye':
        // 理由は onClosed で出す
        break;
    }
  }

  private syncMembers(): void {
    this.scene.syncMembers(this.members.values(), this.myId);
    this.topCount.textContent = `👥 ${Math.max(1, this.members.size)}/${UG_MAX_MEMBERS}`;
  }

  private onClosed(reason: string | null): void {
    if (this.exited) return;
    if (this.leaving) {
      this.finish(null);
      return;
    }
    this.finish(reason ?? (this.welcomed ? '地下との通信が切れました。地上に戻ります' : '地下につながりませんでした'));
  }

  private finish(reason: string | null): void {
    if (this.exited) return;
    this.exited = true;
    this.o.onExit(reason);
  }

  /** エレベーターで地上へ戻る（暗くしてから） */
  leave(): void {
    if (this.leaving || this.exited) return;
    this.leaving = true;
    this.scene.elevatorOpen = true;
    this.fadeTarget = 1;
    this.gestPanel.hidden = true;
    window.setTimeout(() => {
      this.conn.leave();
      // 応答が来なくても戻る
      window.setTimeout(() => this.finish(null), 1200);
    }, 700);
  }

  private gesture(g: UgGesture): void {
    this.gestPanel.hidden = true;
    this.conn.gesture(g);
    // 自分の動きは画面に出ない（一人称）ので、何をしたかを小さく知らせる
    toast(this.o.root, `${UG_GESTURES[g].emoji} ${UG_GESTURES[g].label}`, 'info', 1200);
  }

  /** 操作のボタン（キーボードの E・決定も） */
  primary(down: boolean): void {
    if (down) this.press();
  }

  private press(): void {
    const t = this.focus;
    if (!t || this.leaving || !this.welcomed) return;
    switch (t.kind) {
      case 'elevator':
        this.leave();
        return;
      case 'table':
        toast(this.o.root, `${t.name}は準備中です（まもなく遊べるようになります）`, 'info', 2600);
        return;
      case 'merchant':
        toast(this.o.root, '商人「……闇取引所は準備中だ。また来な」', 'info', 2800);
        return;
      case 'bartender':
        toast(this.o.root, 'バーテンダー「いらっしゃいませ。ごゆっくりどうぞ」', 'info', 2600);
        return;
    }
  }

  frame(dt: number, t: number): void {
    const c = this.o.controls;
    c.enabled = this.welcomed && !this.leaving;
    c.update();
    let moving = false;
    if (c.enabled) {
      const speed = BALANCE.player.walkSpeed;
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      const rx = -Math.cos(c.yaw);
      const rz = Math.sin(c.yaw);
      const dx = (fx * c.forward + rx * c.strafe) * speed * dt;
      const dz = (fz * c.forward + rz * c.strafe) * speed * dt;
      if (Math.abs(dx) + Math.abs(dz) > 1e-5) {
        moving = true;
        this.pos = ugMove(this.pos, dx, dz, BALANCE.player.radius);
      }
    }
    if (this.welcomed && !this.leaving) this.conn.updatePos(dt, this.pos.x, this.pos.z, c.yaw, moving);
    if (this.doorTimer > 0) {
      this.doorTimer -= dt;
      if (this.doorTimer <= 0) this.scene.elevatorOpen = false;
    }
    this.scene.setCamera(this.pos.x, this.pos.z, c.yaw, c.pitch, moving, dt);
    this.scene.update(t, dt);
    this.scene.render();
    // 注視している物（1 秒に 10 回）
    this.focusAcc += dt;
    if (this.focusAcc >= 0.1) {
      this.focusAcc = 0;
      this.updateFocus();
    }
    // 暗転
    const d = this.fadeTarget - this.fadeLevel;
    this.fadeLevel += Math.sign(d) * Math.min(Math.abs(d), dt * 1.6);
    this.fade.style.opacity = this.fadeLevel.toFixed(3);
    this.fade.hidden = this.fadeLevel <= 0.001;
  }

  private updateFocus(): void {
    const eye: [number, number, number] = [this.pos.x, EYE, this.pos.z];
    const dir = this.scene.viewDir();
    let best: UgTarget | null = null;
    let bestD = Infinity;
    for (const tg of this.targets) {
      const d = rayBox(eye, dir, tg.box);
      if (d < bestD && d < 6) {
        bestD = d;
        best = tg;
      }
    }
    // 視線が当たっていなくても、台のすぐそばなら台を選ぶ（スマホで狙いやすく）
    if (!best) {
      for (const tg of this.targets) {
        if (tg.kind !== 'table') continue;
        if (distToBox(this.pos, tg.box) < 0.7) best = tg;
      }
    }
    const inReach = !!best && distToBox(this.pos, best.box) <= best.reach;
    this.focus = inReach ? best : null;
    this.crosshair.className = `crosshair${best ? (inReach ? ' active' : ' far') : ''}`;
    this.focusLabel.textContent = best ? best.name : '';
    const f = this.focus;
    if (!f || this.leaving) {
      this.actBtn.hidden = true;
    } else {
      this.actBtn.hidden = false;
      const [icon, label] = f.kind === 'elevator' ? ['🛗', '地上へ'] : f.kind === 'table' ? ['🎲', '参加'] : f.kind === 'merchant' ? ['💼', '取引'] : ['🥃', '話す'];
      this.actBtn.replaceChildren(h('span', { class: 'act-icon' }, icon), h('span', { class: 'act-label' }, label));
      this.actBtn.setAttribute('aria-label', label);
    }
    // 台の案内
    const tbl = f?.kind === 'table' ? f.table! : null;
    if (!tbl) {
      this.card.hidden = true;
      this.cardFor = null;
    } else if (this.cardFor !== tbl.id) {
      this.cardFor = tbl.id;
      const info = tableInfo(tbl);
      this.card.replaceChildren(
        h('div', { class: 'ug-card-title' }, info.title),
        h('div', { class: 'ug-card-seats' }, `参加 0 / 4 人`),
        ...info.lines.map((l) => h('div', { class: 'ug-card-line' }, l)),
        h('div', { class: 'ug-card-note' }, '準備中（まもなく遊べるようになります）'),
      );
      this.card.hidden = false;
    }
  }

  dispose(): void {
    this.conn.close();
    this.scene.dispose();
    this.el.remove();
    this.o.root.classList.remove('ug-mode');
  }
}
