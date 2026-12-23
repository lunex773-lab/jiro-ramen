// SELECTION POKER と会社のお金（計画 docs/SELECTION_POKER_PLAN.md 3-2）: 上限は max(使える所持金, 純資産)。
// 締めで全員分を一度に引き、足りない分はツケ（未払金）。同じ鍵では一度だけ。端末は差分で追いつき、次の日も受け取られる
import { describe, expect, it } from 'vitest';
import {
  NZ_CHARGE,
  SP_TSUKE_REASON,
  applyServerOp,
  autoPlayDay,
  casinoMoney,
  checkMoney,
  commitDay,
  createMarket,
  joinMarket,
  marketCatchUp,
  moneyBase,
  nzMarketLimits,
  playerCompany,
  spMarketCharge,
  spMarketLimit,
  startDay,
  ugAssets,
  ugEnter,
  ugLeave,
  type GameState,
  type MarketState,
} from '../src';
import { clone } from './helpers';

const M = 1_000_000;
const T0 = Date.UTC(2026, 11, 22, 1, 0, 0);

function day(m: MarketState, owner: string, dev: GameState, token: string, version: number, now: number) {
  const t = startDay(m, owner, now, token, version);
  if (!t.ok) throw new Error(`${t.code}: ${t.reason}`);
  autoPlayDay(dev, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
  return commitDay(m, owner, now + 1000, token, clone(dev));
}

/** 2 社が 1 日営業して、地下にいる市場 */
function mk() {
  const m = createMarket({ id: 'm', name: 'お金の市場', seed: 11, now: T0, settings: { aiFill: false }, creator: { ownerId: 'u1', companyName: '一号店' } });
  joinMarket(m, 'u2', '二号店', T0);
  const dev: Record<string, GameState> = {};
  const version: Record<string, number> = {};
  for (const u of ['u1', 'u2']) {
    const c = playerCompany(m, u)!;
    dev[u] = clone(c.state);
    const r = day(m, u, dev[u]!, `t-${u}`, c.progress.stateVersion, T0);
    if (!r.ok) throw new Error(JSON.stringify(r));
    version[u] = r.stateVersion!;
    expect(ugEnter(m, u, T0 + 3000, dev[u]!.money).ok).toBe(true);
  }
  return { m, dev, version, c1: playerCompany(m, 'u1')!, c2: playerCompany(m, 'u2')! };
}

const NOW = T0 + 3100;

describe('SELECTION POKER のお金', () => {
  it('上限は、使える所持金と純資産の大きい方。地下にいない・会社がないなら断る', () => {
    const { m, c1 } = mk();
    casinoMoney(m, 'u1', 300 * M, 'x', 'テスト', NOW);
    const r = spMarketLimit(m, 'u1', NOW);
    expect(r).toEqual({ ok: true, cash: c1.state.money, limit: Math.max(c1.state.money, Math.floor(ugAssets(m, c1))) });
    expect(spMarketLimit(m, 'zz', NOW).ok).toBe(false);
    ugLeave(m, c1.id);
    expect(spMarketLimit(m, 'u1', NOW).ok).toBe(false);
  });

  it('現金から先に引き、足りない分はツケ（期限はその日・利息なし）。ツケは「現金を出したあとの純資産」まで', () => {
    const { m, c1, c2 } = mk();
    casinoMoney(m, 'u1', 40 * M, 'x', 'テスト', NOW);
    casinoMoney(m, 'u2', 40 * M, 'x', 'テスト', NOW);
    const before = { a: c1.state.money, b: c2.state.money };
    const base = [moneyBase(c1.state), moneyBase(c2.state)];
    const lim = spMarketLimit(m, 'u1', NOW);
    if (!lim.ok) throw new Error(lim.reason);
    const over = lim.limit + 5 * M;
    const r = spMarketCharge(m, 'sp:gsp1:1:k', [{ ownerId: 'u1', amount: over }, { ownerId: 'u2', amount: 15 * M }, { ownerId: 'zz', amount: 15 * M }], NOW);
    // 上限を超えた分は引かない
    expect(r.rows[0]).toEqual({ pid: 'u1', paid: lim.limit, owed: lim.limit - lim.cash, money: 0 });
    expect(r.rows[1]).toEqual({ pid: 'u2', paid: 15 * M, owed: 0, money: before.b - 15 * M });
    expect(r.rows[2]).toEqual({ pid: 'zz', paid: 0, owed: 0, money: 0 });
    expect(r.changed).toEqual([c1.id, c2.id]);
    const owed = lim.limit - lim.cash;
    expect(c1.state.arrears).toEqual(owed > 0 ? [{ id: 'ug:sp:gsp1:1:k:u1:ar', amount: owed, reason: SP_TSUKE_REASON, sinceDay: c1.state.day, dueDay: c1.state.day }] : []);
    expect(owed).toBeGreaterThan(0);
    // 引いたあとの純資産は 0（それより下にはならない）
    expect(Math.abs(ugAssets(m, c1))).toBeLessThanOrEqual(1);
    // 送り直し: 何も動かさず、同じ額を返す
    const again = spMarketCharge(m, 'sp:gsp1:1:k', [{ ownerId: 'u1', amount: over }, { ownerId: 'u2', amount: 15 * M }], NOW + 500);
    expect(again).toEqual({ rows: [r.rows[0], r.rows[1]], changed: [] });
    expect(c1.state.arrears.length).toBe(1);
    // 残高と台帳の合計は食い違わない（ツケになった分は、払うときに台帳へ入る）
    expect([moneyBase(c1.state), moneyBase(c2.state)]).toEqual(base);
  });

  it('ニム零式: 同じ締めを、ニム零式の名前とツケの理由で使う。ラウンドの前に 4 人の上限をまとめて調べる（出せない人は 0）', () => {
    const { m, c1, c2 } = mk();
    casinoMoney(m, 'u1', 40 * M, 'x', 'テスト', NOW);
    const lim = spMarketLimit(m, 'u1', NOW);
    if (!lim.ok) throw new Error(lim.reason);
    ugLeave(m, c2.id);
    expect(nzMarketLimits(m, ['u1', 'u2', 'zz'], NOW)).toEqual([{ pid: 'u1', limit: lim.limit, cash: lim.cash }, { pid: 'u2', limit: 0, cash: 0 }, { pid: 'zz', limit: 0, cash: 0 }]);
    const r = spMarketCharge(m, 'nz:gnz1:a:1', [{ ownerId: 'u1', amount: lim.limit }], NOW, NZ_CHARGE);
    expect(r.rows[0]).toEqual({ pid: 'u1', paid: lim.limit, owed: lim.limit - lim.cash, money: 0 });
    expect(c1.state.arrears.map((a) => a.reason)).toEqual(['地下のニム零式のツケ']);
    expect(c1.state.transactions.find((t) => t.key === 'ug:nz:gnz1:a:1:u1')!.memo).toContain('ニム零式: 拠出金');
    // 2 ラウンド目は別の鍵。払いの鍵も人とラウンドごとに 1 つ
    expect(spMarketCharge(m, 'nz:gnz1:a:1', [{ ownerId: 'u1', amount: lim.limit }], NOW, NZ_CHARGE)).toEqual({ rows: [r.rows[0]], changed: [] });
    const pay = () => casinoMoney(m, 'u1', 5 * M, 'nz:gnz1:a:1:pay:u1', 'ニム零式', NOW);
    expect(pay()).toEqual({ ok: true, money: 5 * M });
    expect(pay()).toMatchObject({ ok: true, money: 5 * M, duplicate: true });
  });

  it('賭けた額に足りなくても、出せる分は引く（資産を逃がして降りられないように）', () => {
    const { m, c1 } = mk();
    casinoMoney(m, 'u1', -c1.state.money, 'y', 'テスト', NOW, undefined, true);
    casinoMoney(m, 'u1', 3 * M, 'z', 'テスト', NOW);
    c1.state.arrears.push({ id: 'old', amount: 900 * M, reason: '別の未払い', sinceDay: 1, dueDay: 99 });
    expect(spMarketLimit(m, 'u1', NOW)).toEqual({ ok: true, limit: 3 * M, cash: 3 * M });
    expect(spMarketCharge(m, 'k', [{ ownerId: 'u1', amount: 80 * M }], NOW).rows[0]).toEqual({ pid: 'u1', paid: 3 * M, owed: 0, money: 0 });
  });

  it('お金も資産もない・賭けられない会社からは引かない', () => {
    const { m, c1, c2 } = mk();
    casinoMoney(m, 'u2', 40 * M, 'x', 'テスト', NOW);
    casinoMoney(m, 'u1', -c1.state.money, 'y', 'テスト', NOW, undefined, true);
    c1.state.arrears.push({ id: 'old', amount: 900 * M, reason: '別の未払い', sinceDay: 1, dueDay: 99 });
    const v = c1.progress.stateVersion;
    ugLeave(m, c2.id);
    const r = spMarketCharge(m, 'k', [{ ownerId: 'u1', amount: 20 * M }, { ownerId: 'u2', amount: 20 * M }], NOW);
    expect(r.rows.map((x) => x.paid)).toEqual([0, 0]);
    expect(r.changed).toEqual([]);
    expect(c1.progress.stateVersion).toBe(v);
  });

  it('端末は差分で追いつき（所持金・未払金がサーバーと同じ）、次の日も受け取られる。勝ってもツケは消えない', () => {
    const { m, c1, dev, version } = mk();
    const lim = spMarketLimit(m, 'u1', NOW);
    if (!lim.ok) throw new Error(lim.reason);
    // 参加費なしの小さな額で確かめる（会社の始めの資産は参加費より小さいことがある）
    const r = spMarketCharge(m, 'k', [{ ownerId: 'u1', amount: lim.limit }], NOW);
    expect(r.rows[0]!.owed).toBe(lim.limit - lim.cash);
    expect(casinoMoney(m, 'u1', lim.limit * 2, 'k:win:u1', 'SELECTION POKER: 勝ち（総取り）', NOW + 10).ok).toBe(true);
    expect(c1.state.arrears.reduce((a, x) => a + x.amount, 0)).toBe(lim.limit - lim.cash);
    ugLeave(m, c1.id);
    const sync = marketCatchUp(m, 'u1', version.u1!);
    if (!sync || 'reload' in sync) throw new Error('つながらない');
    for (const op of sync.ops) applyServerOp(dev.u1!, op);
    for (const op of sync.ops) applyServerOp(dev.u1!, op);
    expect(dev.u1!.money).toBe(c1.state.money);
    expect(dev.u1!.arrears).toEqual(c1.state.arrears);
    expect(dev.u1!.ledger).toEqual(c1.state.ledger);
    checkMoney(c1);
    const d2 = day(m, 'u1', dev.u1!, 't2', sync.version, T0 + 5000);
    expect(d2.ok, JSON.stringify(d2)).toBe(true);
    expect(checkMoney(c1)).toBe(0);
    // 次の日の支払いで、ツケは払われている
    expect(dev.u1!.arrears).toEqual([]);
  });
});
