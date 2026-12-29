// 特例の一括の自動営業（market-skip.ts。オーナーの指示 2026-12-23 の 1000 日と 2026-12-30 の 3000 日）
import { describe, expect, it } from 'vitest';
import {
  auditBank,
  autoPlayDay,
  addDays,
  bankOp,
  commitDay,
  createMarket,
  enterpriseValue,
  finishSync,
  joinMarket,
  jstMidnight,
  marketCredit,
  marketView,
  nextSyncAt,
  periodSummary,
  playerCompany,
  runSync,
  startDay,
  startSkip,
  syncPending,
  type MarketState,
} from '../src';
import { clone } from './helpers';

const P0 = '2026-11-04';
const at = (day: string, h: number, min = 0) => jstMidnight(day) + h * 3_600_000 + min * 60_000;
const T7 = at(P0, 7);

/** 2 人の会社だけの市場。a が days 日営業して先に進んでいる */
function market(days = 0): MarketState {
  const m = createMarket({ id: 'sk', name: 'sk', seed: 7, now: T7 - 3_600_000, settings: { aiFill: false, maxCompanies: 4 }, creator: { ownerId: 'a', companyName: 'あ亭' } });
  expect(joinMarket(m, 'b', 'い軒', T7 - 3_600_000).ok).toBe(true);
  for (const o of ['a', 'b']) {
    const s = playerCompany(m, o)!.state;
    s.money += 50_000_000; // 途中で破産しないように
    s.transactions = [];
    delete playerCompany(m, o)!.moneyBase;
  }
  for (let i = 0; i < days; i++) play(m, 'a', T7 - 1_800_000);
  return m;
}
let tok = 0;
function play(m: MarketState, owner: string, now: number) {
  const c = playerCompany(m, owner)!;
  const t = startDay(m, owner, now, `t${++tok}`, c.progress.stateVersion);
  if (!t.ok) throw new Error(t.reason);
  const s = clone(c.state);
  autoPlayDay(s, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
  const r = commitDay(m, owner, now + 1000, t.ticket.token, s);
  expect(r.ok).toBe(true);
}
function run(m: MarketState, now: number, budget?: number, each?: () => void) {
  for (let i = 0; i < 100_000; i++) {
    const r = runSync(m, now, budget);
    each?.();
    if (r.status === 'more') continue;
    if (r.status !== 'ranking') return { status: r.status, summary: [] };
    const summary = periodSummary(m, r.periodId);
    finishSync(m, now);
    return { status: 'done' as const, summary };
  }
  throw new Error('終わらない');
}
const last = (m: MarketState, o: string) => playerCompany(m, o)!.progress.lastProcessedGameDate;

describe('特例の一括の自動営業', () => {
  it('いちばん進んだ会社の日付から数えて、全社がそろって先へ進む。遅れの分だけを順位に数え、その先は数えない', () => {
    const m = market(3);
    const base = last(m, 'a');
    expect(last(m, 'b')).toBe(base - 3);
    expect(startSkip(m, 'x', 120, T7)).toBe('started');
    expect(syncPending(m, T7)).toBe(true);
    expect(nextSyncAt(m, T7)).toBe(T7);
    expect(run(m, T7, 4).status).toBe('done');
    for (const o of ['a', 'b']) {
      const c = playerCompany(m, o)!;
      expect(last(m, o)).toBe(base + 120);
      expect(c.state.day).toBe(base + 121);
      expect(c.days.every((r) => r.gameDate <= base)).toBe(true);
      expect(c.days).toHaveLength(3);
      expect(c.valueSkip!.amount).toBeCloseTo(enterpriseValue(c.state) - c.valueSkip!.from, 0);
      expect(c.valueSkip!.amount).not.toBe(0);
    }
    expect(m.commonMarketDate).toBe(base + 120);
    expect(Object.keys(m.ledger)).toHaveLength(0);
    // 市場の出来事に、始まりと終わりが残る
    const v = marketView(m, 'a', T7);
    expect(v.decisions.filter((d) => d.companyId === '' && d.text.includes('120日先')).length).toBe(2);
    expect(v.sync).toBeNull();
    // 終わればすぐ次の日を始められる
    expect(syncPending(m, T7)).toBe(false);
    play(m, 'a', T7 + 3_600_000);

    // その日の 0 時: 先に進めた会社の 4 日と、遅れていた会社の 3 日＋1 日だけを数える
    const midnight = at(addDays(P0, 1), 0, 1);
    expect(syncPending(m, midnight)).toBe(true);
    const gap = playerCompany(m, 'a')!.valueSkip!.amount;
    const r = run(m, midnight, 4);
    const line = (o: string) => r.summary.find((x) => x.ownerId === o)!;
    expect(line('a')).toMatchObject({ days: 4, manualDays: 4, autoDays: 0, valueSkip: gap });
    expect(line('b')).toMatchObject({ days: 4, manualDays: 0, autoDays: 4 });
    // 企業価値の伸びから、数えない日の分を除く（1 日あたりの伸びが、普段の日と同じくらい）
    const grow = line('a').valueEnd - line('a').valueStart - line('a').valueSkip!;
    expect(Math.abs(grow)).toBeLessThan(Math.abs(gap) / 5);
    expect(playerCompany(m, 'a')!.valueSkip).toBeUndefined();
  });

  it('その日に営業しなかった会社は、次に数える日の集計で企業価値の始まりを直す', () => {
    const m = market(0);
    startSkip(m, 'x', 60, T7);
    run(m, T7);
    const c = playerCompany(m, 'a')!;
    const { from, amount } = c.valueSkip!;
    // その日は誰も営業しない: 0 時の同期では集計がなく、控えは残る
    const r0 = run(m, at(addDays(P0, 1), 0, 1));
    expect(r0.summary).toHaveLength(0);
    expect(c.valueSkip).toBeDefined();
    const day2 = addDays(P0, 1);
    play(m, 'a', at(day2, 9));
    const r = run(m, at(addDays(day2, 1), 0, 1));
    const line = r.summary.find((x) => x.ownerId === 'a')!;
    expect(line.valueSkip).toBe(amount);
    // 始まりは「数えない日の前」の値（貸し借りなどの動きがないので、ほぼ同じ）
    expect(Math.abs(line.valueStart - from)).toBeLessThan(1);
    expect(playerCompany(m, 'a')!.valueSkip).toBeUndefined();
  });

  it('何回に分けても、途中で保存して読み直しても、同じ結果になる', () => {
    const a = market(2);
    const b = clone(a);
    startSkip(a, 'x', 70, T7);
    startSkip(b, 'x', 70, T7);
    run(a, T7);
    let cur = b;
    for (;;) {
      const r = runSync(cur, T7, 3);
      cur = JSON.parse(JSON.stringify(cur)) as MarketState;
      if (r.status === 'ranking') break;
    }
    finishSync(cur, T7);
    expect(JSON.stringify(cur)).toBe(JSON.stringify(a));
  });

  it('営業中の人を 30 分まで待つ。待つ間も、進めている間も、新しい日は始められない', () => {
    const m = market(1);
    const c = playerCompany(m, 'a')!;
    const t = startDay(m, 'a', T7 - 60_000, 'open', c.progress.stateVersion);
    expect(t.ok).toBe(true);
    startSkip(m, 'x', 30, T7);
    expect(runSync(m, T7)).toMatchObject({ status: 'waiting', until: T7 + 30 * 60_000 });
    const b = playerCompany(m, 'b')!;
    const ng = startDay(m, 'b', T7 + 1000, 'b1', b.progress.stateVersion);
    expect(ng).toMatchObject({ ok: false, code: 'sync_pending' });
    expect(!ng.ok && ng.reason).toContain('30日先');
    // 届けば、その日を数えてから進める
    const s = clone(c.state);
    if (!t.ok) return;
    autoPlayDay(s, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
    expect(commitDay(m, 'a', T7 + 5 * 60_000, 'open', s).ok).toBe(true);
    const base = last(m, 'a');
    expect(runSync(m, T7 + 5 * 60_000, 2).status).toBe('more');
    expect(startDay(m, 'b', T7 + 5 * 60_000, 'b2', b.progress.stateVersion)).toMatchObject({ ok: false, code: 'syncing' });
    run(m, T7 + 5 * 60_000);
    expect(last(m, 'a')).toBe(base + 30);
    // 届かなければ、その日は無効にして進める
    const n = market(1);
    startDay(n, 'a', T7 - 60_000, 'open2', playerCompany(n, 'a')!.progress.stateVersion);
    startSkip(n, 'x', 5, T7);
    expect(run(n, T7 + 30 * 60_000).status).toBe('done');
    expect(last(n, 'a')).toBe(last(n, 'b'));
    expect(n.syncLog.at(-1)).toMatchObject({ expiredDays: 1 });
  });

  it('同じ印では 1 度しか動かない。0 時の計算が残っている間は始めない', () => {
    const m = market(1);
    expect(startSkip(m, 'x', 5, at(addDays(P0, 1), 7))).toBe('busy');
    expect(m.sync).toBeNull();
    run(m, at(addDays(P0, 1), 7));
    const now = at(addDays(P0, 1), 7, 10);
    expect(startSkip(m, 'x', 5, now)).toBe('started');
    expect(startSkip(m, 'x', 5, now)).toBe('running');
    run(m, now);
    const day = m.commonMarketDate;
    expect(startSkip(m, 'x', 5, now)).toBe('done');
    // 0 時の同期が済んだあとでも、もう動かない
    run(m, at(addDays(P0, 2), 0, 1));
    expect(startSkip(m, 'x', 5, at(addDays(P0, 2), 7))).toBe('done');
    expect(m.commonMarketDate).toBe(day);
  });

  it('会社どうしの貸し借りは、期限の日に自動で返す（進め終わるまで延滞の利息がつかない）', () => {
    const m = market(0);
    const o = marketCredit(m, 'a', { op: 'offer', borrowerId: playerCompany(m, 'b')!.id, amount: 100_000, days: 7, dailyRate: 0.005 }, T7);
    expect(o.ok).toBe(true);
    const id = m.credits![0]!.id;
    expect(marketCredit(m, 'b', { op: 'accept', creditId: id } as never, T7).ok).toBe(true);
    const cr = () => m.credits!.find((x) => x.id === id)!;
    expect(cr().status).toBe('active');
    startSkip(m, 'x', 80, T7);
    run(m, T7, 5);
    expect(cr().status).toBe('repaid');
    expect(cr().events.some((e) => e.kind === 'overdue')).toBe(false);
    expect(cr().accruedTo).toBe(cr().dueDay);
  });

  it('前の特例の控えが残っている会社（そのあと営業していない）も、2 回分を順位から除く。間に営業した日だけは数える', () => {
    for (const between of [0, 2]) {
      const m = market(0);
      startSkip(m, 'x1', 40, T7);
      run(m, T7);
      const first = { ...playerCompany(m, 'a')!.valueSkip! };
      const day2 = addDays(P0, 1);
      expect(run(m, at(day2, 0, 1)).summary).toHaveLength(0);
      for (let i = 0; i < between; i++) play(m, 'a', at(day2, 6));
      expect(startSkip(m, 'x2', 60, at(day2, 7))).toBe('started');
      run(m, at(day2, 7), 4);
      const c = playerCompany(m, 'a')!;
      expect(last(m, 'a')).toBe(100 + between);
      expect(c.valueSkip).toMatchObject({ day: 40 + between, run: 'x2', before: { day: first.day, amount: first.amount } });
      const total = c.valueSkip!.amount + first.amount;
      // 進めたあとに 1 日営業した日の 0 時: 伸びは数えた日の分だけ
      const after = clone(m);
      play(after, 'a', at(day2, 9));
      const line = run(after, at(addDays(day2, 1), 0, 1)).summary.find((x) => x.ownerId === 'a')!;
      expect(line).toMatchObject({ days: between + 1, valueSkip: total });
      expect(Math.abs(line.valueEnd - line.valueStart - total)).toBeLessThan(first.amount / 5);
      expect(Math.abs(line.valueStart - first.from)).toBeLessThan(1);
      expect(playerCompany(after, 'a')!.valueSkip).toBeUndefined();
      // 進めたあとに営業しなかった日の 0 時: 間に営業した会社は前の分だけを除き、今回の分は次に残す
      const quiet = run(m, at(addDays(day2, 1), 0, 1)).summary.find((x) => x.ownerId === 'a');
      if (between === 0) {
        expect(quiet).toBeUndefined();
        expect(playerCompany(m, 'a')!.valueSkip!.before).toBeDefined();
      } else {
        expect(quiet).toMatchObject({ days: between, valueSkip: first.amount });
        expect(Math.abs(quiet!.valueEnd - quiet!.valueStart - first.amount)).toBeLessThan(first.amount / 5);
        expect(playerCompany(m, 'a')!.valueSkip).toMatchObject({ day: 40 + between });
        expect(playerCompany(m, 'a')!.valueSkip!.before).toBeUndefined();
      }
    }
  });

  it('JIRO BANK: 日を進めても利息は実際の時間の分だけ。預金は減らず、足りない支払いのときだけ引き出す', () => {
    const m = market(0);
    const a = playerCompany(m, 'a')!;
    const b = playerCompany(m, 'b')!;
    for (const c of [a, b]) {
      expect(bankOp(m, c, { k: 'open' }, T7).ok).toBe(true);
      expect(bankOp(m, c, { k: 'deposit', amount: 20_000_000 }, T7).ok).toBe(true);
    }
    b.state.money = 1000;
    b.state.company.policy = { allowLoan: false, allowExpansion: false, deficit: 'none' };
    startSkip(m, 'x', 200, T7);
    run(m, T7, 4);
    expect(m.bank!.accounts[a.id]!.bal).toBe(20_000_000);
    expect(b.status).toBe('active');
    expect(m.bank!.accounts[b.id]!.bal).toBeLessThan(20_000_000);
    expect(m.bankLog!.tx[b.id]!.some((t) => t.k === 'cover')).toBe(true);
    expect(auditBank(m.bank!)).toEqual([]);
  });

  it('お金の尽きた会社は、普段の 0 時と同じように破産する。残りの会社は最後まで進む', () => {
    const m = market(0);
    const b = playerCompany(m, 'b')!;
    b.state.money = 1000;
    b.state.company.policy = { allowLoan: false, allowExpansion: false, deficit: 'none' };
    startSkip(m, 'x', 40, T7);
    run(m, T7);
    expect(b.status).toBe('bankrupt');
    expect(last(m, 'a')).toBe(40);
  });
});
