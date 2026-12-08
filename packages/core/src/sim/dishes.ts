// 下げた丼の置き場所（洗い場・食洗機）を選ぶ。
//
// 以前は「最初の洗い場」「最初の空いている食洗機」だけを見ていたため、
//   - 洗い場が 2 つあっても 1 つ目にしか置かない（2 つ目は使われない）
//   - 食洗機が回っている間に着いた店員は、丼を持ったまま片付け先を洗い場だけから探し、
//     洗い場がない・いっぱいだと、食洗機の洗浄が終わっても丼を入れに行かない
// という不具合があった（オーナーの報告 2026-12-08）。置ける場所を全部見て、空きと近さで選ぶ。

import { EQUIPMENT } from '../data/equipment';
import { equipmentCenter } from '../geometry';
import type { Equipment, GameState, Vec2 } from '../types';
import { dist } from '../util';

const roleOf = (e: Equipment) => EQUIPMENT[e.type]?.role;
const usable = (e: Equipment) => e.status !== 'broken' && e.status !== 'repairing';

/** 洗い場に置いてある丼の数（洗う前も、置いたまま洗われていないものも数える。置ける数の判定と同じ） */
export function bowlsAtSink(s: GameState, sinkId: string): number {
  let n = 0;
  for (const b of s.bowls) if (b.loc.at === 'sink' && b.loc.stationId === sinkId) n++;
  return n;
}

/** 洗い場・食洗機が今受け取れる丼の数（回っている食洗機・壊れている設備は 0） */
export function dishRoom(s: GameState, e: Equipment): number {
  if (!e.placed || !usable(e)) return 0;
  const cap = EQUIPMENT[e.type]?.capacity ?? 0;
  const role = roleOf(e);
  if (role === 'dishwasher') return e.washElapsed > 0 ? 0 : Math.max(0, cap - e.washing.length);
  if (role === 'sink') return Math.max(0, cap - bowlsAtSink(s, e.id));
  return 0;
}

/**
 * 下げた丼をどこに置くか。空いている食洗機を優先し（手で洗わなくてよい）、洗い場は待っている丼の少ないところへ
 * （2 つあれば両方に分かれて、2 人で同時に洗える）。どちらも同じくらいなら近いところ。置ける場所がなければ null
 */
export function bestDishDrop(s: GameState, from: Vec2 | null, except: string | null = null): Equipment | null {
  let best: Equipment | null = null;
  let bestCost = Infinity;
  for (const e of s.equipment) {
    if (e.id === except) continue;
    const role = roleOf(e);
    if (role !== 'sink' && role !== 'dishwasher') continue;
    if (dishRoom(s, e) <= 0) continue;
    const d = from ? dist(from, equipmentCenter(e)) : 0;
    const cost = role === 'dishwasher' ? d : d + 4 + bowlsAtSink(s, e.id) * 1.5;
    if (cost < bestCost) {
      bestCost = cost;
      best = e;
    }
  }
  return best;
}

/**
 * 運べなくなった丼（故障した食洗機の中身・切断した人が持っていた丼）を置く洗い場。
 * 使える洗い場のうち丼の少ないところ。使える洗い場がなければ置いてある洗い場のうち少ないところ（直れば洗える）
 */
export function spillSink(s: GameState): Equipment | null {
  let best: Equipment | null = null;
  let bestKey = Infinity;
  for (const e of s.equipment) {
    if (!e.placed || roleOf(e) !== 'sink') continue;
    const key = (usable(e) ? 0 : 10_000) + bowlsAtSink(s, e.id);
    if (key < bestKey) {
      bestKey = key;
      best = e;
    }
  }
  return best;
}
