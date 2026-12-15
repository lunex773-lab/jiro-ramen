// 地下 2 階の部屋のクラップスの台（統合カジノ G8 2026-12-15）: 桶の形の台（craps-table.ts）・2 つのサイコロ・ポイントの目印（パック）。
// 椅子・吊り灯は grand-scene.ts。歩いている人にも、台の様子（シューターの前のサイコロ → 投げて奥の壁に当たる → 止まる → パックが動く）が見える。
// 座った人は台の画面（craps-stage.ts）の近くの眺めを見る（部屋は描かない）

import * as THREE from 'three';
import { CR, UG_MAP, type CrView } from '@jiro/core';
import { CrapsDice } from './craps-dice';
import { CrapsTable } from './craps-table';
import { CR_FELT_Y } from './craps-layout';
import { crSeed } from './craps-physics';

interface Entry {
  table: CrapsTable;
  dice: CrapsDice;
  round: number;
  phase: CrView['phase'] | null;
  shooter: number;
}

export class CrapsCorner {
  /** 地下 2 階の入れ物に入れる */
  readonly group = new THREE.Group();
  private tables = new Map<string, Entry>();
  /** サイコロを投げた・奥の壁に当たった・止まった（部屋の音） */
  onRoll: ((id: string, kind: 'release' | 'wall' | 'settled') => void) | null = null;

  constructor() {
    for (const t of UG_MAP.tables) {
      if (t.game !== 'craps') continue;
      const table = new CrapsTable({ detail: 'low', minBet: t.minBet ?? CR.minBetDefault, feltW: 1024 });
      table.group.position.set(t.pos.x, CR_FELT_Y, t.pos.z);
      table.group.rotation.y = t.yaw + Math.PI;
      const dice = new CrapsDice('low');
      table.group.add(dice.group);
      this.group.add(table.group);
      dice.onPhase = (p) => this.onRoll?.(t.id, p);
      this.tables.set(t.id, { table, dice, round: -1, phase: null, shooter: -2 });
    }
  }

  /** 台の様子が届いた: 投げた番なら、同じ出目に向かってサイコロを転がす（途中から見たら残りの時間から） */
  setView(v: CrView): void {
    const e = this.tables.get(v.id);
    if (!e) return;
    const first = e.phase === null;
    const live = !first && e.phase === 'betting' && v.phase === 'rolling';
    if ((v.phase === 'rolling' || v.phase === 'settle') && v.dice && e.round !== v.round) {
      e.round = v.round;
      const elapsed = v.phase === 'settle' ? 99 : live ? 0 : Math.max(0, (CR.rollMs - (v.deadline - Date.now())) / 1000);
      e.dice.start({ dice: v.dice, seat: v.thrower, fx: v.fx, seed: crSeed(v.id, v.round, v.fx) }, elapsed);
    } else if (v.phase === 'betting' || v.phase === 'idle') {
      // 次の投げ: スティックでシューターの前へ（最初に見たときは、その所に置く）
      if (first || e.phase !== v.phase || e.shooter !== v.shooter) e.dice.rest(v.shooter, v.history[0] ?? null, !first);
    }
    e.table.setPoint(v.point, !first);
    e.phase = v.phase;
    e.shooter = v.shooter;
  }

  update(dt: number): void {
    for (const e of this.tables.values()) {
      e.dice.update(dt);
      e.table.update(dt);
    }
  }

  dispose(): void {
    for (const e of this.tables.values()) {
      e.dice.dispose();
      e.table.dispose();
    }
    this.tables.clear();
    this.group.clear();
  }
}
