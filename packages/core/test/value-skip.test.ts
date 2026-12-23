// 順位に数えない日（2026-12-24 に 1 回だけ、2 つの市場を無人で 1000 日先へ進めた。オーナーの判断: 順位には数えない）:
// その間に増えた企業価値（valueSkip）を、その後に初めて数える日の集計で 1 度だけ成長率から除く
import { describe, expect, it } from 'vitest';
import { addDays, autoPlayDay, commitDay, createMarket, enterpriseValue, finishSync, jstMidnight, joinMarket, periodSummary, playerCompany, runSync, startDay, type MarketState } from '../src';
import { clone } from './helpers';

const P0 = '2026-12-24';
const at = (day: string, h: number, min = 0) => jstMidnight(day) + h * 3_600_000 + min * 60_000;
let tok = 0;
function play(m: MarketState, owner: string, now: number) {
  const c = playerCompany(m, owner)!;
  const t = startDay(m, owner, now, `v${++tok}`, c.progress.stateVersion);
  if (!t.ok) throw new Error(t.reason);
  const s = clone(c.state);
  autoPlayDay(s, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
  expect(commitDay(m, owner, now + 1000, t.ticket.token, s).ok).toBe(true);
}
function midnight(m: MarketState, now: number) {
  for (let i = 0; i < 1000; i++) {
    const r = runSync(m, now);
    if (r.status === 'more') continue;
    if (r.status !== 'ranking') return [];
    const summary = periodSummary(m, r.periodId);
    finishSync(m, now);
    return summary;
  }
  throw new Error('終わらない');
}

/** 2 社の市場。a は beforeDays 日営業したあと、記録に残らないまま企業価値が gap 増えた（一括の自動営業のあとの形） */
function market(beforeDays: number, gap: number): MarketState {
  const m = createMarket({ id: 'vs', name: 'vs', seed: 7, now: at(P0, 5), settings: { aiFill: false, maxCompanies: 4 }, creator: { ownerId: 'a', companyName: 'あ亭' } });
  expect(joinMarket(m, 'b', 'い軒', at(P0, 5)).ok).toBe(true);
  for (let i = 0; i < beforeDays; i++) play(m, 'a', at(P0, 6));
  const c = playerCompany(m, 'a')!;
  const from = enterpriseValue(c.state);
  c.state.money += gap;
  delete c.moneyBase;
  c.valueSkip = { day: c.progress.lastProcessedGameDate, from, amount: gap };
  return m;
}
const GAP = 80_000_000;

describe('順位に数えない日の企業価値の伸び', () => {
  it('同じ日に、前の営業と後の営業がある: 伸びから 1 度だけ除き、次の日からは普段どおり', () => {
    const m = market(2, GAP);
    play(m, 'a', at(P0, 9));
    const line = midnight(m, at(addDays(P0, 1), 0, 1)).find((x) => x.ownerId === 'a')!;
    expect(line).toMatchObject({ days: 3, valueSkip: GAP });
    expect(line.valueEnd - line.valueStart).toBeGreaterThan(GAP * 0.9);
    expect(Math.abs(line.valueEnd - line.valueStart - line.valueSkip!)).toBeLessThan(GAP / 10);
    expect(playerCompany(m, 'a')!.valueSkip).toBeUndefined();
    const day2 = addDays(P0, 1);
    play(m, 'a', at(day2, 9));
    expect(midnight(m, at(addDays(day2, 1), 0, 1)).find((x) => x.ownerId === 'a')!.valueSkip).toBeUndefined();
  });

  it('その日に営業しなければ控えは残り、次に数える日の集計で始まりの値を直して除く', () => {
    const m = market(0, GAP);
    const from = playerCompany(m, 'a')!.valueSkip!.from;
    expect(midnight(m, at(addDays(P0, 1), 0, 1))).toHaveLength(0);
    expect(playerCompany(m, 'a')!.valueSkip).toBeDefined();
    const day2 = addDays(P0, 1);
    play(m, 'a', at(day2, 9));
    const line = midnight(m, at(addDays(day2, 1), 0, 1)).find((x) => x.ownerId === 'a')!;
    expect(line.valueSkip).toBe(GAP);
    expect(Math.abs(line.valueStart - from)).toBeLessThan(1);
    expect(Math.abs(line.valueEnd - line.valueStart - GAP)).toBeLessThan(GAP / 10);
    expect(playerCompany(m, 'a')!.valueSkip).toBeUndefined();
  });

  it('ふつうの会社の集計には付かない', () => {
    const m = market(1, GAP);
    play(m, 'b', at(P0, 9));
    expect(midnight(m, at(addDays(P0, 1), 0, 1)).find((x) => x.ownerId === 'b')!.valueSkip).toBeUndefined();
  });
});
