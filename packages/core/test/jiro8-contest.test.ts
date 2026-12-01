// じろ8: 月間ラーメン大賞（出品と投票。docs/JIRO8_PLAN.md）
import { describe, expect, it } from 'vitest';
import {
  awardActive,
  CONTEST,
  contestEnter,
  contestPhase,
  contestView,
  contestVote,
  createMarket,
  demandFor,
  ensureContests,
  joinMarket,
  jstMidnight,
  playerCompany,
  startDay,
  type MarketState,
} from '../src';

const at = (day: string, h = 10) => jstMidnight(day) + h * 3_600_000;
const mk = (): MarketState =>
  createMarket({ id: 'm', name: 'テスト市場', seed: 7, now: at('2026-12-01'), settings: { aiFill: true, maxCompanies: 4 }, creator: { ownerId: 'u1', companyName: 'テスト亭' } });
const call = { yasai: 2, ninniku: 1, abura: 1, karame: 0, ichimi: 0 };

describe('月間ラーメン大賞', () => {
  it('1〜24日は出品、25日〜月末は投票（日本時間）', () => {
    expect(contestPhase(at('2026-12-01'))).toBe('entry');
    expect(contestPhase(at('2026-12-24', 23))).toBe('entry');
    expect(contestPhase(at('2026-12-25', 0))).toBe('vote');
    expect(contestPhase(at('2026-12-31', 23))).toBe('vote');
  });

  it('AI 企業も出品する。プレイヤーは1社1杯（出し直すと入れ替わる）。投票の期間は出品できない', () => {
    const m = mk();
    ensureContests(m, at('2026-12-02'));
    const ais = m.companies.filter((c) => c.kind === 'ai');
    expect(ais.length).toBeGreaterThan(0);
    const v0 = contestView(m, 'u1', playerCompany(m, 'u1')!.id, at('2026-12-02'));
    expect(v0.entries.filter((e) => e.ai)).toHaveLength(ais.length);
    const me = playerCompany(m, 'u1')!;
    expect(contestEnter(m, me, { menuId: 'small', call, comment: '豚が自慢です' }, at('2026-12-03')).ok).toBe(true);
    expect(contestEnter(m, me, { menuId: 'small', call: { ...call, yasai: 3 }, comment: '出し直し' }, at('2026-12-04')).ok).toBe(true);
    const v1 = contestView(m, 'u1', me.id, at('2026-12-04'));
    expect(v1.entries.filter((e) => e.companyId === me.id)).toHaveLength(1);
    expect(v1.mine?.comment).toBe('出し直し');
    expect(v1.mine?.price).toBe(me.state.prices.small);
    expect(contestEnter(m, me, { menuId: 'nope', call, comment: '' }, at('2026-12-05')).ok).toBe(false);
    expect(contestEnter(m, me, { menuId: 'small', call: { ...call, yasai: 99 }, comment: '' }, at('2026-12-05')).ok).toBe(false);
    expect(contestEnter(m, me, { menuId: 'small', call, comment: '' }, at('2026-12-26')).ok).toBe(false);
  });

  it('投票はプレイヤーだけ・1人1票（変えられる）・自分には入れられない。翌月1日に発表し、大賞の会社はその月の間 来客+5%', () => {
    const m = mk();
    expect(joinMarket(m, 'u2', '二号店', at('2026-12-02')).ok).toBe(true);
    const a = playerCompany(m, 'u1')!;
    const b = playerCompany(m, 'u2')!;
    expect(contestEnter(m, a, { menuId: 'small', call, comment: 'A' }, at('2026-12-03')).ok).toBe(true);
    expect(contestEnter(m, b, { menuId: 'small', call, comment: 'B' }, at('2026-12-04')).ok).toBe(true);
    expect(contestVote(m, 'u1', a.id, b.id, at('2026-12-20')).ok).toBe(false);
    expect(contestVote(m, 'u1', a.id, a.id, at('2026-12-26')).ok).toBe(false);
    expect(contestVote(m, 'u1', a.id, b.id, at('2026-12-26')).ok).toBe(true);
    expect(contestVote(m, 'u2', b.id, a.id, at('2026-12-27')).ok).toBe(true);
    // 同票（1票ずつ）: 先に出品した A
    ensureContests(m, at('2027-01-01', 1));
    const v = contestView(m, 'u1', a.id, at('2027-01-01', 1));
    expect(v.last?.winnerId).toBe(a.id);
    expect(v.last?.tally).toEqual({ [a.id]: 1, [b.id]: 1 });
    expect(v.awardNow).toBe(true);
    expect(awardActive(m, a.id, '2027-01-15')).toBe(true);
    expect(awardActive(m, a.id, '2027-02-01')).toBe(false);
    expect(awardActive(m, b.id, '2027-01-15')).toBe(false);
    // 日の条件（客の取り合いの倍率）に +5%
    const day = a.progress.lastProcessedGameDate + 1;
    const base = demandFor(m, a, day);
    const r = startDay(m, 'u1', at('2027-01-01', 9), 'tok-1', a.progress.stateVersion);
    expect(r.ok).toBe(true);
    if (r.ok) for (const [k, x] of Object.entries(base)) expect(r.ticket.demand[k]).toBeCloseTo(x * (1 + CONTEST.bonus), 6);
  });

  it('票が0なら大賞なし', () => {
    const m = mk();
    const a = playerCompany(m, 'u1')!;
    expect(contestEnter(m, a, { menuId: 'small', call, comment: '' }, at('2026-12-03')).ok).toBe(true);
    ensureContests(m, at('2027-01-02'));
    const v = contestView(m, 'u1', a.id, at('2027-01-02'));
    expect(v.last?.winnerId).toBeNull();
    expect(v.awardNow).toBe(false);
  });
});
