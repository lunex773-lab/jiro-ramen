// JIRO BANK（docs/BANK_PLAN.md・指示書 PART 12）: 銀行の中心。168 時間の集計・金利の表と境目・準備金・利息・二重の計上・遅れて届いた決済・保存と復元
import { describe, expect, it } from 'vitest';
import {
  BANK,
  INTEREST_DIV,
  allocateProfit,
  appliedRate,
  auditBank,
  bankAdvance,
  bankIngest,
  interest24h,
  jstMidnight,
  newBank,
  newBankLog,
  nextRate,
  payableRate,
  refreshRate,
  settleInterest,
  tableRate,
  validSettle,
  type BankAccount,
  type BankLog,
  type BankState,
  type CasinoSettle,
} from '../src';

const H = 3_600_000;
const D = 24 * H;
const OKU = 100_000_000;
/** 日本時間 2026-12-25 12:00 */
const T0 = jstMidnight('2026-12-25') + 12 * H;

const ev = (n: number, net: number, at = T0, over: Partial<CasinoSettle> = {}): CasinoSettle => {
  const bet = Math.max(net, 0) + 1_000;
  return { n, id: `bj1:${n}`, g: 'blackjack', tb: 'bj1', at, bet, pay: bet - net, ref: 0, net, ...over };
};
/** 利息の試験用: 口座を 1 つ置く（残高は「預けた」ことにする） */
const account = (b: BankState, id: string, bal: number, at = b.at): BankAccount => {
  const a: BankAccount = { id, no: id, openedAt: at, joined: at, bal, idx: b.idx, rem: 0, due: 0, cum: 0, x: 0, h: [] };
  b.accounts[id] = a;
  b.dep += bal;
  b.totals.in += bal;
  refreshRate(b, b.at);
  return a;
};
const fresh = (now = T0): { b: BankState; log: BankLog } => {
  const b = newBank(now);
  refreshRate(b, now);
  return { b, log: newBankLog() };
};
const ok = (b: BankState) => expect(auditBank(b)).toEqual([]);

describe('金利の表と境目', () => {
  it('仕様書の表のとおり（境目の額は上の段・負と 0 は一番下の段）', () => {
    const cases: [number, number][] = [
      [-50 * OKU, 50],
      [-1, 50],
      [0, 50],
      [OKU - 1, 50],
      [OKU, 100],
      [5 * OKU - 1, 100],
      [5 * OKU, 200],
      [10 * OKU - 1, 200],
      [10 * OKU, 300],
      [50 * OKU - 1, 300],
      [50 * OKU, 400],
      [100 * OKU - 1, 400],
      [100 * OKU, 500],
      [1_000 * OKU, 500],
    ];
    for (const [sum, bp] of cases) expect([sum, tableRate(sum)]).toEqual([sum, bp]);
  });

  it('次の段までの額', () => {
    expect(nextRate(0)).toEqual({ bp: 100, need: OKU });
    expect(nextRate(-OKU)).toEqual({ bp: 100, need: 2 * OKU });
    expect(nextRate(60 * OKU)).toEqual({ bp: 500, need: 40 * OKU });
    expect(nextRate(100 * OKU)).toBeNull();
  });

  it('準備金でこの先 7 日分を払える金利が上限。準備金がなければ 0%', () => {
    expect(payableRate(0, OKU)).toBe(0);
    expect(payableRate(1, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(appliedRate(200 * OKU, 0, 0)).toBe(0);
    expect(appliedRate(200 * OKU, 20 * OKU, 0)).toBe(500);
    // 100 億円・年 5% × 10 倍 の 7 日分 = 95,890,411 円
    expect(appliedRate(200 * OKU, 95_890_410, 100 * OKU)).toBe(495);
    expect(appliedRate(200 * OKU, 95_890_411, 100 * OKU)).toBe(500);
    // 刻み: 0.5% 以上は 0.05%、それより下は 0.01%
    for (const r of [1_000, 12_345, 777_777, 9_999_999, 55_555_555]) {
      const bp = appliedRate(200 * OKU, r, 100 * OKU);
      if (bp >= 50) expect(bp % 5).toBe(0);
      // その金利で 7 日分を払っても、準備金を超えない。1 刻み上なら超える
      const cost = (x: number) => (BigInt(100 * OKU) * BigInt(x) * BigInt(7 * D)) / BigInt(INTEREST_DIV);
      expect(cost(bp) <= BigInt(r)).toBe(true);
      expect(cost(bp + (bp >= 50 ? 5 : 1)) >= BigInt(r)).toBe(true);
    }
  });
});

describe('カジノの純利益の計上', () => {
  it('賭け金 − 払戻金 − 返金 が純利益と合わない・形が違う決済は受け取らない', () => {
    expect(validSettle(ev(1, 500))).toBe(true);
    expect(validSettle({ ...ev(1, 500), net: 501 })).toBe(false);
    expect(validSettle({ ...ev(1, 500), g: 'holdem' })).toBe(false);
    expect(validSettle({ ...ev(1, 500), bet: -1 })).toBe(false);
    expect(validSettle({ ...ev(1, 500), at: NaN })).toBe(false);
    expect(validSettle(null)).toBe(false);
  });

  it('利益は 20% が準備金・残りが運営資金と内部留保。返金は純利益に入らない', () => {
    const { b, log } = fresh();
    const r = bankIngest(b, log, 'e', [{ ...ev(1, 0), bet: 15_000, pay: 4_000, ref: 1_000, net: 10_000 }], T0);
    expect(r).toMatchObject({ ack: 1, added: 1, dup: 0, bad: 0 });
    expect([b.reserve, b.retained, b.house, b.sum]).toEqual([2_000, 3_000, 5_000, 10_000]);
    expect(b.totals).toMatchObject({ bet: 15_000, pay: 4_000, ref: 1_000, net: 10_000, n: 1 });
    ok(b);
  });

  it('カジノの赤字: 区分は 0 円より下がらず、足りない分は繰り越して次の利益で先に埋める', () => {
    const { b, log } = fresh();
    bankIngest(b, log, 'e', [ev(1, 1_000), ev(2, -10_000)], T0);
    expect([b.house, b.retained, b.reserve, b.debtOwn, b.debtReserve]).toEqual([0, 0, 0, 7_200, 1_800]);
    expect(b.sum).toBe(-9_000);
    expect([b.tb, b.bp]).toEqual([50, 0]);
    ok(b);
    bankIngest(b, log, 'e', [ev(3, 20_000)], T0);
    expect([b.debtOwn, b.debtReserve, b.reserve, b.house + b.retained]).toEqual([0, 0, 2_200, 8_800]);
    ok(b);
  });

  it('同じ決済を何度受け取っても一度だけ数える（まとめて・ばらばらに・順番が違っても・送り直し）', () => {
    const list = Array.from({ length: 30 }, (_, i) => ev(i + 1, (i % 3 === 0 ? -1 : 1) * (i + 1) * 1_000));
    const { b, log } = fresh();
    const r1 = bankIngest(b, log, 'e', [...list.slice(0, 20)].reverse(), T0);
    expect(r1).toMatchObject({ ack: 20, added: 20 });
    // 返事が届かず、同じものと続きをまとめて送り直した
    const r2 = bankIngest(b, log, 'e', list, T0 + 5_000);
    expect(r2).toMatchObject({ ack: 30, added: 10, dup: 20 });
    expect(bankIngest(b, log, 'e', list, T0 + 9_000)).toMatchObject({ ack: 30, added: 0, dup: 30 });
    expect(b.totals.net).toBe(list.reduce((a, e) => a + e.net, 0));
    expect(b.totals.n).toBe(30);
    // 送り元が作り直されて番号が 1 に戻っても、同じ id は数えない
    expect(bankIngest(b, log, 'e2', [{ ...list[29]!, n: 1 }, ev(2, 777, T0, { id: 'new' })], T0 + 9_000)).toMatchObject({ added: 1, dup: 1, ack: 2 });
    ok(b);
  });

  it('形の違う決済は捨てて、続きは受け取る', () => {
    const { b, log } = fresh();
    expect(bankIngest(b, log, 'e', [ev(1, 100), { ...ev(2, 100), net: 5 }, 'x', null, ev(3, 100)], T0)).toMatchObject({ ack: 3, added: 2, bad: 3 });
    expect(b.sum).toBe(200);
  });
});

describe('1 時間ごと 168 個の集計', () => {
  it('168 時間が過ぎた時間だけが外れる（ちょうどの境目・時間が替わる前後）', () => {
    const { b, log } = fresh();
    const h0 = Math.floor(T0 / H) * H;
    bankIngest(b, log, 'e', [ev(1, OKU, h0)], h0);
    bankIngest(b, log, 'e', [ev(2, 3 * OKU, h0 + H - 1)], h0 + H - 1);
    bankIngest(b, log, 'e', [ev(3, 7 * OKU, h0 + H)], h0 + H);
    expect(b.hours).toEqual([
      [h0 / H, 4 * OKU, 2],
      [h0 / H + 1, 7 * OKU, 1],
    ]);
    bankAdvance(b, log, h0 + 168 * H - 1);
    expect(b.sum).toBe(11 * OKU);
    expect(b.tb).toBe(300);
    bankAdvance(b, log, h0 + 168 * H);
    expect(b.sum).toBe(7 * OKU);
    expect(b.tb).toBe(200);
    bankAdvance(b, log, h0 + 169 * H - 1);
    expect(b.sum).toBe(7 * OKU);
    bankAdvance(b, log, h0 + 169 * H);
    expect([b.sum, b.hours.length, b.tb]).toEqual([0, 0, 50]);
    ok(b);
  });

  it('遅れて届いた決済は確定した時刻の時間に入る。7 日より古ければ資金の区分にだけ入る。先の時刻は今の時間に入る', () => {
    const { b, log } = fresh();
    const now = T0 + 30 * 60_000;
    bankIngest(b, log, 'e', [ev(1, 10, now), ev(2, 20, now - 5 * H), ev(3, 30, now - 167 * H), ev(4, 40, now - 168 * H), ev(5, 50, now + 3 * H)], now);
    const cur = Math.floor(now / H);
    expect(b.hours).toEqual([
      [cur - 167, 30, 1],
      [cur - 5, 20, 1],
      [cur, 60, 2],
    ]);
    expect(b.sum).toBe(110);
    expect(b.totals).toMatchObject({ net: 150, late: 1, n: 5 });
    ok(b);
  });
});

describe('利息', () => {
  const rich = (profit = 200 * OKU) => {
    const f = fresh();
    bankIngest(f.b, f.log, 'e', [ev(1, profit)], T0);
    return f;
  };

  it('100 億円・年利 5% は 1 日で約 1,370 万円（10 倍の速さ）。準備金から出る', () => {
    const { b, log } = rich();
    const a = account(b, 'c1', 100 * OKU);
    expect(b.bp).toBe(500);
    const reserve = b.reserve;
    bankAdvance(b, log, T0 + 12 * H); // 日本時間 0 時
    expect(a.bal - 100 * OKU).toBe(6_849_315);
    bankAdvance(b, log, T0 + 24 * H);
    settleInterest(b, a);
    expect(a.cum).toBeGreaterThanOrEqual(13_698_630);
    expect(a.cum).toBeLessThan(13_710_000);
    expect(reserve - b.reserve).toBe(b.totals.accrued);
    ok(b);
  });

  it('1 円未満は切り捨てて端数を持ち越す。細かく動かしても 1 回で動かしても 1 円も変わらない', () => {
    const run = (step: number) => {
      const { b, log } = rich();
      const a = account(b, 'c1', 12_345_678);
      account(b, 'c2', 9);
      for (let t = T0 + step; t < T0 + 3 * D; t += step) bankAdvance(b, log, t);
      bankAdvance(b, log, T0 + 3 * D);
      settleInterest(b, a);
      ok(b);
      return JSON.stringify([b, log]);
    };
    const one = run(3 * D);
    expect(run(7_777_777)).toBe(one);
    expect(run(61_001)).toBe(one);
  });

  it('金利が途中で変わっても、前後の期間を正しく分ける', () => {
    const { b, log } = rich(100 * OKU);
    const a = account(b, 'c1', 10 * OKU);
    expect(b.bp).toBe(500);
    bankAdvance(b, log, T0 + 2 * H);
    // 赤字で表の金利が 4% に下がる
    bankIngest(b, log, 'e', [ev(2, -OKU, T0 + 2 * H)], T0 + 2 * H);
    expect(b.bp).toBe(400);
    bankAdvance(b, log, T0 + 5 * H);
    settleInterest(b, a);
    const num = BigInt(10 * OKU) * (500n * BigInt(2 * H) + 400n * BigInt(3 * H));
    expect(a.due).toBe(Number(num / BigInt(INTEREST_DIV)));
    expect(b.rates.map((r) => r.bp)).toEqual([0, 500, 400]);
    ok(b);
  });

  it('日本時間 0 時に口座へ入る（利息の付与）。まとめて進めても毎日 1 回ずつ', () => {
    const { b, log } = rich();
    account(b, 'c1', OKU);
    bankAdvance(b, log, T0 + 3 * D);
    const l = log.interest['c1']!;
    expect(l.map((t) => t.at)).toEqual([T0 + 12 * H, T0 + 36 * H, T0 + 60 * H]);
    expect(l[2]!.bal).toBe(OKU + l.reduce((a, t) => a + t.amt, 0));
    ok(b);
  });

  it('準備金の不足: 準備金は 0 円より下がらず、金利が少しずつ下がって払える分だけ付く', () => {
    const { b, log } = rich(100 * OKU);
    // 準備金 20 億円に対して、7 日分では足りない大きな預金
    const a = account(b, 'c1', 10_000 * OKU);
    const start = b.reserve;
    const seen: number[] = [b.bp];
    for (let h = 1; h <= 24 * 60; h++) {
      const before = b.reserve;
      const bp = b.bp;
      bankAdvance(b, log, T0 + h * H);
      expect(b.reserve).toBeGreaterThanOrEqual(0);
      // 1 時間に減る額は、残りの 1/168 まで
      expect(before - b.reserve).toBeLessThanOrEqual(Math.ceil(before / 168) + 1);
      if (b.bp !== bp) seen.push(b.bp);
      expect(auditBank(b)).toEqual([]);
    }
    expect(seen[0]).toBeLessThan(500);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeLessThan(seen[i - 1]!);
    settleInterest(b, a);
    expect(a.cum + b.reserve).toBeGreaterThanOrEqual(start - 1);
    expect(a.cum).toBeLessThanOrEqual(start);
  });

  it('直近 24 時間に獲得した利息', () => {
    const { b, log } = rich();
    const a = account(b, 'c1', 100 * OKU);
    bankAdvance(b, log, T0 + 5 * H);
    settleInterest(b, a);
    expect(interest24h(b, a, T0 + 5 * H)).toBe(a.cum);
    const now = T0 + 4 * D + 20 * 60_000;
    bankAdvance(b, log, now);
    settleInterest(b, a);
    const day = interest24h(b, a, now);
    // 複利のぶん少し多い
    expect(day).toBeGreaterThan(13_698_630);
    expect(day).toBeLessThan(13_698_630 * 1.02);
  });

  it('金利の記録は、増えすぎない', () => {
    const { b, log } = rich(100 * OKU);
    account(b, 'c1', 10_000 * OKU);
    bankAdvance(b, log, T0 + 400 * D);
    expect(b.rates.length).toBeLessThanOrEqual(BANK.keepRates);
    expect(log.interest['c1']!.length).toBeLessThanOrEqual(BANK.keepInterest);
    ok(b);
  });
});

describe('負荷と保存', () => {
  it('たくさんの決済・預金・時間の経過を混ぜても、お金は作られも消えもしない（保存と復元をはさんでも同じ）', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff);
    let { b, log } = fresh();
    let b2 = JSON.parse(JSON.stringify(b)) as BankState;
    let l2 = newBankLog();
    let now = T0;
    let n = 0;
    for (const id of ['c1', 'c2', 'c3']) {
      account(b, id, 1_000_000);
      account(b2, id, 1_000_000);
    }
    for (let i = 0; i < 1_500; i++) {
      now += Math.floor(rnd() * 3 * H);
      const batch = Array.from({ length: Math.floor(rnd() * 5) }, () => ev(++n, Math.round((rnd() - 0.4) * 5 * OKU), now - Math.floor(rnd() * 2 * D)));
      bankIngest(b, log, 'e', batch, now);
      // もう一方は、1 件ずつ・同じものを 2 回・毎回保存して読み直す
      for (const e of batch) {
        bankIngest(b2, l2, 'e', [e], now);
        bankIngest(b2, l2, 'e', [e], now);
      }
      b2 = JSON.parse(JSON.stringify(b2)) as BankState;
      l2 = JSON.parse(JSON.stringify(l2)) as BankLog;
      if (i % 50 === 0) ok(b);
    }
    ok(b);
    ok(b2);
    expect(b2.totals).toEqual(b.totals);
    expect(b2.hours).toEqual(b.hours);
    expect([b2.reserve + b2.owed + b2.dep, b2.sum]).toEqual([b.reserve + b.owed + b.dep, b.sum]);
    expect(b.hours.length).toBeLessThanOrEqual(168);
  });

  it('1 万件の決済をまとめて受け取っても速い', () => {
    const { b, log } = fresh();
    const list = Array.from({ length: 10_000 }, (_, i) => ev(i + 1, (i % 7) * 1_000 - 2_500, T0 + i));
    const t = Date.now();
    for (let i = 0; i < list.length; i += 50) bankIngest(b, log, 'e', list.slice(i, i + 50), T0 + 20_000);
    expect(Date.now() - t).toBeLessThan(2_000);
    expect(b.totals.n).toBe(10_000);
    ok(b);
  });

  it('資金の分け方は 1 円も余らない', () => {
    for (const net of [1, 2, 3, 4, 9, 11, 101, 999_999_999, -1, -7, -123_456_789]) {
      const { b } = fresh();
      b.house = b.retained = b.reserve = 10 ** 10;
      allocateProfit(b, net);
      expect(b.house + b.retained + b.reserve - 3 * 10 ** 10).toBe(net);
    }
  });
});
