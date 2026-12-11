// 地下 2 階の部屋のルーレットのホイール（統合カジノ G5 2026-12-11）。台（羅紗・台座）は grand-scene.ts、ここは動く物だけ。
// 歩いている人にも、台の様子（締め切り → 玉が回る → 止まる）に合わせて同じ数字に玉が落ちるのが見える。
// 座った人は台の画面（roulette-stage.ts）の近くの眺めを見る（部屋は描かない）

import * as THREE from 'three';
import { RL, UG_MAP, UG_RL_WHEEL_A, type RlView } from '@jiro/core';
import { RouletteWheel, rlSeed } from './roulette-wheel';

interface Entry {
  wheel: RouletteWheel;
  /** 玉を回した勝負 */
  round: number;
  phase: RlView['phase'] | null;
}

export class RouletteCorner {
  /** 地下 2 階の入れ物に入れる */
  readonly group = new THREE.Group();
  private wheels = new Map<string, Entry>();

  constructor() {
    for (const t of UG_MAP.tables) {
      if (t.game !== 'roulette') continue;
      const wheel = new RouletteWheel({ seg: 64 });
      const fx = Math.sin(t.yaw);
      const fz = Math.cos(t.yaw);
      const a = UG_RL_WHEEL_A;
      wheel.group.position.set(t.pos.x - fz * a, 0.74, t.pos.z + fx * a);
      this.group.add(wheel.group);
      this.wheels.set(t.id, { wheel, round: -1, phase: null });
    }
  }

  /** 台の様子が届いた: 締め切った勝負なら、同じ数字に向かって玉を回す（途中から見たら残りの時間から） */
  setView(v: RlView): void {
    const e = this.wheels.get(v.id);
    if (!e) return;
    const first = e.phase === null;
    const live = !first && e.phase === 'betting' && v.phase === 'spinning';
    e.phase = v.phase;
    if ((v.phase === 'spinning' || v.phase === 'settle') && v.result !== null && e.round !== v.round) {
      e.round = v.round;
      const elapsed = v.phase === 'settle' ? 99 : live ? 0 : Math.max(0, (RL.spinMs - (v.deadline - Date.now())) / 1000);
      e.wheel.spin(v.result, rlSeed(`${v.id}:${v.round}`), elapsed);
    } else if (first && v.history.length > 0) e.wheel.rest(v.history[0]!);
  }

  update(dt: number): void {
    for (const e of this.wheels.values()) e.wheel.update(dt);
  }

  dispose(): void {
    for (const e of this.wheels.values()) e.wheel.dispose();
    this.wheels.clear();
    this.group.clear();
  }
}
