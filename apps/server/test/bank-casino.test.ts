// JIRO BANK（docs/BANK_PLAN.md 6 章・指示書 PART 12）: 地下のサーバーがカジノの決済を届ける所。
// 台の結果と一緒に保存してから送る・返事が来るまで消さない・お金の通信に相乗りする・止まっても二重にも抜けもなく届く・開業のときに今週の実績を引き継ぐ
import { RL, auditBank, bankIngest, csNewRow, csRecord, newBank, newBankLog, type BankOutbox, type RlTable } from '@jiro/core';
import { describe, expect, it } from 'vitest';
import { UgCasino, type BankBatch } from '../src/ug-casino';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  const s = {
    data,
    puts: 0,
    async get(k: string) {
      return data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) : undefined;
    },
    async put(k: string | Record<string, unknown>, v?: unknown) {
      s.puts += 1;
      if (typeof k === 'string') data.set(k, JSON.parse(JSON.stringify(v)));
      else for (const [kk, vv] of Object.entries(k)) data.set(kk, JSON.parse(JSON.stringify(vv)));
    },
    async list(o: { prefix: string }) {
      return new Map([...data].filter(([k]) => k.startsWith(o.prefix)));
    },
  };
  return s;
}
type Store = ReturnType<typeof fakeStorage>;
const M = 1_000_000;

/** 市場のサーバーの代わり: お金と銀行。mode は銀行の通信の様子（ok・届かない・届いたが返事がない） */
function market(casinoOf: () => UgCasino | null, ride: boolean) {
  const seen = new Set<string>();
  const w = {
    money: {} as Record<string, number>,
    b: newBank(0),
    log: newBankLog(),
    now: 0,
    mode: 'ok' as 'ok' | 'down' | 'lost',
    sends: 0,
    rides: 0,
    hooks: {
      money: async (pid: string, delta: number, key: string) => {
        if (seen.has(key)) return { ok: true, money: w.money[pid], duplicate: true };
        if (delta < 0 && (w.money[pid] ?? 0) + delta < 0) return { ok: false, reason: 'お金が足りません' };
        const batch = ride ? (casinoOf()?.bankTake() ?? null) : null;
        if (batch) {
          w.rides += 1;
          casinoOf()!.bankDone(take(batch));
        }
        seen.add(key);
        w.money[pid] = (w.money[pid] ?? 0) + delta;
        return { ok: true, money: w.money[pid] };
      },
      bank: async (batch: BankBatch) => {
        w.sends += 1;
        return take(batch);
      },
      onTable() {},
      onMoney() {},
      onUnseat() {},
    },
  };
  const take = (batch: BankBatch) => {
    if (w.mode === 'down') return null;
    const r = bankIngest(w.b, w.log, batch.e, JSON.parse(JSON.stringify(batch.ev)) as unknown[], w.now);
    return w.mode === 'lost' ? null : { e: batch.e, n: r.ack };
  };
  return w;
}

const op = (c: UgCasino, pid: string, o: any, now: () => number) => c.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, 'grl1', o, now, true);
const table = (c: UgCasino): RlTable => (c as any).recs.get('grl1').t as RlTable;
const outbox = (c: UgCasino): BankOutbox => (c as any).bank as BankOutbox;
const saved = (s: Store) => (s.data.get('casino') as { bank: BankOutbox }).bank;

/** 1 勝負（出る数字を決める）。最後は精算の直後 */
async function round(c: UgCasino, clock: { now: number }, w: { now: number }, bets: Record<string, number>, result: number): Promise<void> {
  const step = async () => {
    clock.now += 250;
    w.now = clock.now;
    await c.tick(clock.now);
  };
  const t = table(c);
  for (let i = 0; i < 400 && t.phase !== 'idle' && t.phase !== 'betting'; i++) await step();
  const r = await op(c, 'a', { k: 'roulette', action: { k: 'bet', bets } }, () => clock.now);
  expect(r.ok, r.reason).toBe(true);
  for (let i = 0; i < 200 && t.phase === 'betting'; i++) await step();
  t.result = result;
  for (let i = 0; i < 100 && t.phase === 'spinning'; i++) await step();
  expect(t.phase).toBe('settle');
}

async function start(s: Store, w: ReturnType<typeof market>, clock: { now: number }, set: (c: UgCasino) => void): Promise<UgCasino> {
  const c = new UgCasino(s as unknown as DurableObjectStorage, w.hooks);
  set(c);
  await c.load(clock.now);
  return c;
}

describe('カジノの決済を銀行へ届ける', () => {
  it('台の結果と同じ保存に入れてから送る。まとめて送り、届いたら消える。純利益はお金の動きと同じ', async () => {
    let c: UgCasino | null = null;
    const w = market(() => c, false);
    w.money.a = 500 * M;
    const s = fakeStorage();
    const clock = { now: 1_800_000_000_000 };
    w.b = newBank(clock.now);
    c = await start(s, w, clock, (x) => (c = x));
    await op(c, 'a', { k: 'sit' }, () => clock.now);
    // 届かない間: 保存した一覧に残る（送った数は少ない = 間を空けて試す）
    w.mode = 'down';
    await round(c, clock, w, { red: 2 * M }, 0);
    expect(saved(s).q).toMatchObject([{ n: 1, g: 'roulette', tb: 'grl1', bet: 2 * M, pay: 0, ref: 0, net: 2 * M }]);
    await round(c, clock, w, { red: 2 * M }, 1); // 赤の 1: 2 倍で戻る
    expect(saved(s).q.map((x) => x.net)).toEqual([2 * M, -2 * M]);
    expect(w.sends).toBeLessThan(12);
    expect(w.b.totals.n).toBe(0);
    // つながったら全部届いて、空になる
    w.mode = 'ok';
    const n = w.sends;
    await round(c, clock, w, { '17': M }, 17); // 36 倍
    await round(c, clock, w, { '17': M }, 5);
    for (let i = 0; i < 400; i++) {
      clock.now += 250;
      w.now = clock.now;
      await c.tick(clock.now);
    }
    expect(outbox(c).q).toEqual([]);
    expect(w.sends - n).toBeLessThanOrEqual(3);
    expect(w.b.totals).toMatchObject({ n: 4, bet: 6 * M, pay: 40 * M, ref: 0, net: -34 * M });
    expect(w.money.a! - 500 * M).toBe(-w.b.totals.net);
    expect(auditBank(w.b)).toEqual([]);
  });

  it('お金の通信に相乗りすれば、単独の通信は増えない', async () => {
    let c: UgCasino | null = null;
    const w = market(() => c, true);
    w.money.a = 500 * M;
    const clock = { now: 1_800_000_000_000 };
    w.b = newBank(clock.now);
    c = await start(fakeStorage(), w, clock, (x) => (c = x));
    await op(c, 'a', { k: 'sit' }, () => clock.now);
    // 勝った勝負は、配当の通信に相乗りする
    for (let i = 0; i < 6; i++) await round(c, clock, w, { red: 2 * M, black: 2 * M }, 1);
    clock.now += 250;
    await c.tick(clock.now);
    expect(w.rides).toBeGreaterThanOrEqual(6);
    expect(w.sends).toBe(0);
    expect(w.b.totals.n).toBe(6);
  });

  it('返事がなくなる・サーバーが止まる（保存から戻る）が重なっても、1 件も抜けず、二重に数えない', async () => {
    let c: UgCasino | null = null;
    const w = market(() => c, true);
    w.money.a = 900 * M;
    const s = fakeStorage();
    const clock = { now: 1_800_000_000_000 };
    w.b = newBank(clock.now);
    c = await start(s, w, clock, (x) => (c = x));
    await op(c, 'a', { k: 'sit' }, () => clock.now);
    const modes = ['lost', 'down', 'ok', 'lost', 'ok', 'down'] as const;
    for (let i = 0; i < 18; i++) {
      w.mode = modes[i % modes.length]!;
      await round(c, clock, w, { red: 2 * M }, i % 3 === 0 ? 1 : 2);
      // 精算の直後に止まり、保存した所から起き直す
      if (i % 2 === 1) {
        c = await start(s, w, clock, (x) => (c = x));
        c.away('a', false, clock.now);
      }
    }
    w.mode = 'ok';
    for (let i = 0; i < 600; i++) {
      clock.now += 250;
      w.now = clock.now;
      await c.tick(clock.now);
    }
    expect(outbox(c).q).toEqual([]);
    expect(w.b.totals.n).toBe(18);
    expect(w.money.a! - 900 * M).toBe(-w.b.totals.net);
    expect(auditBank(w.b)).toEqual([]);
  });

  it('開業: 前の版の保存から起きたとき 1 回だけ、今週の実績を入れる。もう一度起きても増えない', async () => {
    let c: UgCasino | null = null;
    const w = market(() => c, false);
    const s = fakeStorage();
    const clock = { now: 1_800_000_000_000 };
    w.b = newBank(clock.now);
    w.now = clock.now;
    // 前の版の保存（bank がない）と、人ごとの収支の記録
    c = await start(s, w, clock, (x) => (c = x));
    await op(c, 'z', { k: 'sit' }, () => clock.now);
    await c.save();
    const old = s.data.get('casino') as Record<string, unknown>;
    delete old.bank;
    const row = csNewRow('z', 'Z', clock.now);
    csRecord(row, { pid: 'z', name: 'Z', game: 'baccarat', table: 'gbc1', net: -30 * M, n: 1, at: clock.now - 3_600_000 });
    csRecord(row, { pid: 'z', name: 'Z', game: 'holdem', table: 'he1', net: 5 * M, n: 1, at: clock.now - 1_800_000 });
    csRecord(row, { pid: 'z', name: 'Z', game: 'holdem', table: 'he1', net: -5 * M, n: 1, at: clock.now - 1_700_000 });
    s.data.set('cs:z', JSON.parse(JSON.stringify(row)));

    w.mode = 'down';
    c = await start(s, w, clock, (x) => (c = x));
    expect(c.bankPeek().ev.map((x) => [x.g, x.net])).toEqual([['baccarat', 30 * M]]);
    const e = outbox(c).e;
    c = await start(s, w, clock, (x) => (c = x));
    expect([outbox(c).e, outbox(c).n]).toEqual([e, 1]);
    // 市場のサーバーが取りに来たあとで、いつもの送り方でも届く: 一度だけ数える
    bankIngest(w.b, w.log, e, c.bankPeek().ev, clock.now);
    w.mode = 'ok';
    for (let i = 0; i < 300; i++) {
      clock.now += 250;
      w.now = clock.now;
      await c.tick(clock.now);
    }
    expect(outbox(c).q).toEqual([]);
    expect([w.b.sum, w.b.reserve + w.b.owed, w.b.totals.n]).toEqual([30 * M, 6 * M, 1]);
  });

  it('クラップス・スロットなど、銀行の送り先がない台のままでも、これまで通り動く（送り先がなければ待たない）', async () => {
    let c: UgCasino | null = null;
    const w = market(() => c, false);
    w.money.a = 100 * M;
    const clock = { now: 1_800_000_000_000 };
    const { bank: _bank, ...hooks } = w.hooks;
    c = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, hooks);
    await c.load(clock.now);
    await op(c, 'a', { k: 'sit' }, () => clock.now);
    await round(c, clock, w, { red: 2 * M }, 0);
    clock.now += RL.spinMs;
    await c.tick(clock.now);
    expect(c.owes()).toBe(false);
    expect(outbox(c).q).toHaveLength(1);
  });
});
