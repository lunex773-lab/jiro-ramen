// ニム零式（2026-12-23。docs/NIM_ZERO_PLAN.md）のサーバー: 賭け金の確定で全員分を 1 回で引き、ラウンドごとに決済する。
// 二重に引かない・払わない、手札は本人だけ、切断・席を立つ・戻る、止まって戻ったときの続き、観戦の人数、対局の記録（D1）
import { NZ, UG_B2_Z, UG_PROTOCOL, nzVerify, playerCompany, ugTable, type NzGameRecord, type NzTable, type NzView, type UgServerMsg } from '@jiro/core';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import type { MarketRoom } from '../src/market';
import { ensureSchema } from '../src/schema';
import { readNimGames, SP_LOG_KEEP_MS, writeNimGame } from '../src/selection-log';
import { UgCasino, type CasinoHooks } from '../src/ug-casino';
import { parseTableOp } from '../src/underground';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const M = 1_000_000;
const ID = 'gnz1';
const P4 = ['a', 'b', 'c', 'd'];

function fakeStorage() {
  const data = new Map<string, unknown>();
  const s = {
    data,
    casinoPuts: 0,
    async get(k: string) {
      const v = data.get(k);
      return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
    },
    async put(k: string | Record<string, unknown>, v?: unknown) {
      if (k === 'casino') s.casinoPuts += 1;
      if (typeof k === 'string') data.set(k, JSON.parse(JSON.stringify(v)));
      else for (const [kk, vv] of Object.entries(k)) data.set(kk, JSON.parse(JSON.stringify(vv)));
    },
    async list(o: { prefix: string }) {
      return new Map([...data].filter(([k]) => k.startsWith(o.prefix)));
    },
  };
  return s;
}

/** 市場の代わり: 上限は money + assets。締めは現金から、足りない分は owed。同じ鍵は一度だけ */
function bank(money: Record<string, number>, assets: Record<string, number> = {}) {
  const seen = new Set<string>();
  const charged = new Map<string, any[]>();
  const owed: Record<string, number> = {};
  const recorded: NzGameRecord[] = [];
  const ctl = { failCharge: 0, dropReply: 0, failCredit: false, dropCredit: 0, failRecord: 0, failLimits: 0, charges: 0, limits: 0, credits: 0 };
  const sent: string[] = [];
  const left: string[] = [];
  const limitOf = (p: string) => Math.max(money[p] ?? 0, (money[p] ?? 0) + (assets[p] ?? 0) - (owed[p] ?? 0));
  const hooks: CasinoHooks = {
    money: async (pid, delta, key) => {
      if (seen.has(key)) return { ok: true, money: money[pid], duplicate: true };
      if (delta > 0 && ctl.failCredit) return { ok: false, reason: '市場につながりませんでした' };
      seen.add(key);
      ctl.credits += 1;
      money[pid] = (money[pid] ?? 0) + delta;
      if (ctl.dropCredit > 0) {
        ctl.dropCredit -= 1;
        throw new Error('reply lost');
      }
      return { ok: true, money: money[pid] };
    },
    spLimit: async (pid) => ({ ok: true, cash: money[pid] ?? 0, limit: limitOf(pid) }),
    nzLimits: async (pids) => {
      ctl.limits += 1;
      if (ctl.failLimits > 0) {
        ctl.failLimits -= 1;
        throw new Error('down');
      }
      return pids.map((pid) => ({ pid, limit: limitOf(pid), cash: money[pid] ?? 0 }));
    },
    nzCharge: async (key, rows) => {
      ctl.charges += 1;
      if (ctl.failCharge > 0) {
        ctl.failCharge -= 1;
        throw new Error('down');
      }
      let out = charged.get(key);
      if (!out) {
        out = rows.map((r) => {
          const cash = money[r.ownerId] ?? 0;
          const total = Math.min(r.amount, limitOf(r.ownerId));
          const pay = Math.min(total, cash);
          money[r.ownerId] = cash - pay;
          owed[r.ownerId] = (owed[r.ownerId] ?? 0) + total - pay;
          return { pid: r.ownerId, paid: total, owed: total - pay, money: cash - pay };
        });
        charged.set(key, out);
      }
      if (ctl.dropReply > 0) {
        ctl.dropReply -= 1;
        throw new Error('reply lost');
      }
      return out;
    },
    nzRecord: async (g) => {
      if (ctl.failRecord > 0) {
        ctl.failRecord -= 1;
        return false;
      }
      recorded.push(g);
      return true;
    },
    onTable: (id) => sent.push(id),
    onMoney() {},
    onUnseat: (pid) => left.push(pid),
  };
  return { hooks, ctl, owed, recorded, sent, money, left };
}
const rich = () => bank({ a: 1000 * M, b: 1000 * M, c: 1000 * M, d: 1000 * M });
const sum = (o: Record<string, number>) => Object.values(o).reduce((x, y) => x + y, 0);

const recOf = (c: UgCasino) => (c as any).recs.get(ID) as { t: NzTable; hist: NzGameRecord[]; mark?: string };
const op = (c: UgCasino, pid: string, o: any, now: () => number, near = true) => c.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, ID, o, now, near);
const act = (c: UgCasino, pid: string, action: any, now: () => number) => op(c, pid, { k: 'nim', action }, now);
const viewOf = (c: UgCasino, pid: string | null) => c.viewFor(ID, pid) as NzView;

type Clock = { now: number; f: () => number };
function clockAt(): Clock {
  const c = { now: Date.now(), f: () => c.now };
  return c;
}

/** 締め切りまで時計を進めて tick（prep・closing は少し進めてやり直しの時間を待つ） */
async function due(c: UgCasino, clock: Clock) {
  const t = recOf(c).t;
  clock.now = t.deadline > 0 ? Math.max(clock.now, t.deadline) : clock.now + 1000;
  await c.tick(clock.now);
}
/** この段階になるまで時間で進める */
async function to(c: UgCasino, clock: Clock, phase: string, round?: number) {
  for (let i = 0; i < 200; i++) {
    const t = recOf(c).t;
    if (t.phase === phase && (round === undefined || t.round === round)) return t;
    await due(c, clock);
  }
  throw new Error(`${phase} にならない: ${recOf(c).t.phase}`);
}
const turnPid = (t: NzTable) => t.seats[t.turn]!.pid;
async function bet(c: UgCasino, clock: Clock, a: 'raise' | 'call' | 'fold', amount?: number) {
  const t = recOf(c).t;
  expect(await act(c, turnPid(t), { k: 'bet', a, seq: t.seq, ...(amount ? { to: amount } : {}) }, clock.f)).toEqual({ ok: true });
}
async function sitAll(c: UgCasino, clock: Clock) {
  for (const p of P4) expect(await op(c, p, { k: 'sit' }, clock.f)).toMatchObject({ ok: true });
}
async function mk(b = rich(), st = fakeStorage()) {
  const c = new UgCasino(st as any, b.hooks);
  await c.load(Date.now());
  return { c, b, st, clock: clockAt() };
}
/** 全員 CALL して札の番へ */
async function calls(c: UgCasino, clock: Clock) {
  while (recOf(c).t.phase === 'bet') await bet(c, clock, 'call');
  expect(recOf(c).t.phase).toBe('play');
}

beforeAll(() => ensureSchema(env.DB));

describe('ニム零式のサーバー', () => {
  it('通信の形を確かめる（おかしな形は捨てる）', () => {
    const p = (action: unknown) => parseTableOp({ k: 'nim', action });
    for (const a of [{ k: 'bet', a: 'raise', to: 20 * M, seq: 3 }, { k: 'bet', a: 'call', seq: 3 }, { k: 'bet', a: 'fold', seq: 0 }, { k: 'play', p: 39, seq: 9 }, { k: 'again', on: true }, { k: 'watch', on: false }]) expect(p(a)).toEqual({ k: 'nim', action: a });
    for (const bad of [null, {}, { k: 'bet', a: 'raise', seq: 1 }, { k: 'bet', a: 'raise', to: -M, seq: 1 }, { k: 'bet', a: 'raise', to: 1.5, seq: 1 }, { k: 'bet', a: 'check', seq: 1 }, { k: 'bet', a: 'call' }, { k: 'bet', a: 'call', seq: -1 }, { k: 'bet', a: 'call', seq: 1.5 }, { k: 'play', p: 40, seq: 1 }, { k: 'play', p: -1, seq: 1 }, { k: 'play', p: 0.5, seq: 1 }, { k: 'play', p: 3 }, { k: 'again' }, { k: 'watch', on: 1 }, { k: 'win' }]) expect(p(bad), JSON.stringify(bad)).toBeNull();
    expect(ugTable(ID)!.pos).toEqual({ x: 4.5, z: UG_B2_Z + 23 });
  });

  it('1 対局: ラウンドごとに、4 人分を 1 回で引いて決済する。お金の合計は変わらず、収支・成績・対局の記録に残る', async () => {
    const { c, b, st, clock } = await mk(bank({ a: 1000 * M, b: 15 * M, c: 1000 * M, d: 1000 * M }, { b: 200 * M }));
    await sitAll(c, clock);
    expect(c.playLock('a')).toBeNull();
    const puts = st.casinoPuts;
    let t = await to(c, clock, 'bet', 1);
    expect(c.playLock('a')).toContain('ニム零式');
    expect(b.ctl).toMatchObject({ charges: 0, limits: 1 });
    await bet(c, clock, 'raise', 30 * M);
    expect(sum(b.money)).toBe(3015 * M);
    await calls(c, clock);
    // 賭け金の確定で 1 回だけ引く。足りない b の分はツケ
    expect(b.ctl.charges).toBe(1);
    expect(b.money).toEqual({ a: 970 * M, b: 0, c: 970 * M, d: 970 * M });
    expect(b.owed.b).toBe(15 * M);
    expect(viewOf(c, 'b').owed).toBe(15 * M);
    expect(viewOf(c, 'a').owed).toBe(0);
    t = await to(c, clock, 'result', 1);
    const r1 = t.rounds[0]!;
    expect(t.payouts).toEqual([]);
    expect(sum(b.money)).toBe(3015 * M + 15 * M);
    for (const x of r1.rows) expect(b.money[x.pid]).toBe((x.pid === 'b' ? 0 : 970 * M) + x.won);
    for (const n of [2, 3]) {
      await to(c, clock, 'bet', n);
      await calls(c, clock);
      await to(c, clock, 'result', n);
    }
    await to(c, clock, 'final');
    expect(b.ctl).toMatchObject({ charges: 3, limits: 3 });
    expect(c.playLock('a')).toBeNull();
    // 総合結果は、実際に動いたお金と同じ
    for (const p of P4) {
      const v = viewOf(c, p);
      const start = p === 'b' ? 15 * M : 1000 * M;
      expect(v.mine).toEqual({ cash: b.money[p]! - start, debt: b.owed[p] ?? 0 });
      const row = v.totals.find((x) => x.pid === p)!;
      expect(row.net).toBe(v.mine!.cash - v.mine!.debt);
      const me = await c.me(p, p.toUpperCase(), clock.now);
      expect(me).toMatchObject({ net: row.net, games: 3 });
      expect(me.nz).toMatchObject({ m: 1, r: 3, bet: row.paid, got: row.won, wNet: row.net });
      expect(me.hist[0]).toMatchObject({ g: 'nimzero', n: 3 });
    }
    expect(b.recorded).toHaveLength(1);
    expect(b.recorded[0]).toMatchObject({ players: P4.map((p) => ({ name: p.toUpperCase(), pid: p })), rounds: [{ n: 1 }, { n: 2 }, { n: 3 }] });
    // 1 対局の台の保存は 1 ラウンド 21 回（札 16 枚のとき）まで
    expect(st.casinoPuts - puts).toBeLessThanOrEqual(3 * 21 + 4);
    // 「もう一度」を押さなければ、総合結果のあとで席が空く
    await due(c, clock);
    expect(recOf(c).t.phase).toBe('idle');
    expect(b.left.sort()).toEqual(P4);
  });

  it('同じ操作が 2 度届いても 1 度だけ。手番の外・古い番号・他人の札・時間切れの遅れた操作は断る', async () => {
    const { c, clock } = await mk();
    await sitAll(c, clock);
    const t = await to(c, clock, 'bet', 1);
    const p = turnPid(t);
    const seq = t.seq;
    const same = { k: 'bet', a: 'raise', to: 20 * M, seq };
    const [x, y] = await Promise.all([act(c, p, same, clock.f), act(c, p, same, clock.f)]);
    expect([x.ok, y.ok].sort()).toEqual([false, true]);
    expect(t.raises).toBe(1);
    expect((await act(c, turnPid(t), { k: 'bet', a: 'call', seq }, clock.f)).ok).toBe(false);
    expect((await act(c, 'zz', { k: 'bet', a: 'call', seq: t.seq }, clock.f)).ok).toBe(false);
    await calls(c, clock);
    const q = turnPid(t);
    const card = t.seats[t.turn]!.hand[0]!.p;
    const other = t.seats[(t.turn + 1) % 4]!.hand[0]!.p;
    expect((await act(c, q, { k: 'play', p: other, seq: t.seq }, clock.f)).ok).toBe(false);
    const play = { k: 'play', p: card, seq: t.seq };
    const rs = await Promise.all([act(c, q, play, clock.f), act(c, q, play, clock.f), act(c, q, play, clock.f)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(t.plays).toHaveLength(1);
    // 番が時間切れで進んだあとに届いた操作
    const late = { pid: turnPid(t), p: t.seats[t.turn]!.hand[0]!.p, seq: t.seq };
    await due(c, clock);
    expect((await act(c, late.pid, { k: 'play', p: late.p, seq: late.seq }, clock.f)).ok).toBe(false);
    expect(t.plays).toHaveLength(2);
  });

  it('市場が落ちている: 上限・引く・払うのどこで止まっても、やり直して続く。返事が届かなくても二重に動かない', async () => {
    const { c, b, clock } = await mk();
    await sitAll(c, clock);
    b.ctl.failLimits = 2;
    const t = await to(c, clock, 'bet', 1);
    expect(b.ctl.limits).toBe(3);
    b.ctl.failCharge = 1;
    b.ctl.dropReply = 1;
    while (t.phase === 'bet') await bet(c, clock, 'call');
    expect(t.phase).toBe('closing');
    // 引けたことが届くまで、札の番は始まらない
    expect(viewOf(c, 'a')).toMatchObject({ settling: true, turn: -1 });
    await to(c, clock, 'play');
    expect(b.ctl.charges).toBe(3);
    expect(b.money).toEqual({ a: 990 * M, b: 990 * M, c: 990 * M, d: 990 * M });
    // 払いの返事が届かない・払えない: 払い終わるまで次のラウンドに進まない
    b.ctl.dropCredit = 1;
    b.ctl.failCredit = true;
    await to(c, clock, 'result', 1);
    expect(t.payouts.length).toBeGreaterThan(1);
    clock.now = t.deadline;
    await c.tick(clock.now);
    expect(t.phase).toBe('prep');
    for (let i = 0; i < 5; i++) {
      clock.now += 5000;
      await c.tick(clock.now);
    }
    expect(t).toMatchObject({ phase: 'prep', round: 2 });
    expect(b.ctl.limits).toBe(3);
    // 払えるようになった（1 つ目は、入ったのに返事が届かない）
    b.ctl.failCredit = false;
    for (let i = 0; i < 3; i++) {
      clock.now += 120_000;
      await c.tick(clock.now);
    }
    expect(t.payouts).toEqual([]);
    await to(c, clock, 'bet', 2);
    expect(sum(b.money)).toBe(4000 * M);
  });

  it('手札・上限・ツケ・封印の種・山は、本人のほかに送らない。観戦の人にも様子は届き、人数が出る', async () => {
    const { c, b, clock } = await mk(bank({ a: 1000 * M, b: 12 * M, c: 1000 * M, d: 1000 * M }, { b: 100 * M }));
    await sitAll(c, clock);
    const n = b.sent.length;
    expect(await act(c, 'w1', { k: 'watch', on: true }, clock.f)).toEqual({ ok: true });
    expect(await act(c, 'w1', { k: 'watch', on: true }, clock.f)).toEqual({ ok: true });
    expect(await act(c, 'w2', { k: 'watch', on: true }, clock.f)).toEqual({ ok: true });
    // 座っている人は観戦に数えない
    await act(c, 'a', { k: 'watch', on: true }, clock.f);
    expect(viewOf(c, 'a').watchers).toBe(2);
    expect(b.sent.length - n).toBe(2);
    c.unwatch('w2');
    expect(viewOf(c, null).watchers).toBe(1);
    const t = await to(c, clock, 'bet', 1);
    const check = () => {
      const seal = t.seals.at(-1)!;
      for (const who of [...P4, 'w1', null]) {
        const v = viewOf(c, who);
        const text = JSON.stringify(v);
        expect(text).not.toContain(seal.seed);
        expect(text).not.toMatch(/"deck"|"seed"|"seals"|"dealt"/);
        const i = P4.indexOf(who ?? '');
        if (i < 0) expect(v).toMatchObject({ me: -1, hand: null, limit: 0, cash: 0, owed: 0, cap: 0, mine: null });
        else expect(v.hand).toEqual(t.seats[i]!.hand);
        expect(JSON.stringify(v.seats)).not.toMatch(/hand|limit|cash|owed|"p"/);
        // 観戦の人にも、席・枚数・賭け・場の合計は見える
        expect(v.seats.map((s) => s!.n)).toEqual(t.seats.map((s) => s!.hand.length));
        expect(v.total).toBe(t.total);
      }
    };
    check();
    await bet(c, clock, 'raise', 40 * M);
    await calls(c, clock);
    check();
    await due(c, clock);
    await due(c, clock);
    check();
    await to(c, clock, 'result', 1);
    check();
    // 検証: 明かすのは場に出た札と本人の手札だけ
    const p = c.nimProof(ID, 1, 'a')!;
    expect(nzVerify(p, viewOf(c, 'a').root, viewOf(c, 'a').plays, [])).toEqual([]);
    expect(c.nimProof(ID, 2, 'a')).toBeNull();
    expect(c.nimProof('gsp1', 1, 'a')).toBeNull();
    expect(JSON.stringify(p)).not.toContain(t.seals[0]!.seed);
  });

  it('地下から出ても対局は続く（参加費を払って自動 FOLD）。離れた所からでも自分の席に戻れて、続きから操作できる。ほかの台には座れない', async () => {
    const { c, b, clock } = await mk();
    await sitAll(c, clock);
    const t = await to(c, clock, 'bet', 1);
    const gone = turnPid(t);
    expect(await c.forceLeave(gone, clock.now)).toBe('ニム零式');
    expect(c.leftSeat(gone)).toBe(true);
    expect(c.isSeated(gone)).toBe(true);
    expect(b.left).toEqual([]);
    // 戻る前の操作は受け付けない
    expect((await act(c, gone, { k: 'bet', a: 'call', seq: t.seq }, clock.f)).reason).toContain('席に戻って');
    await due(c, clock);
    expect(t.bets[0]).toMatchObject({ a: 'fold', auto: true });
    expect((await c.op(gone, 'G', 'c', 'r1', 'gsp1', { k: 'sit', mode: 'money' }, clock.f, true)).reason).toContain('ニム零式');
    await calls(c, clock);
    await to(c, clock, 'bet', 2);
    while (turnPid(t) !== gone) await bet(c, clock, 'call');
    // 自分の番に戻ってきた
    const seat = t.turn;
    expect(await op(c, gone, { k: 'sit' }, clock.f, false)).toEqual({ ok: true, seat });
    expect(c.leftSeat(gone)).toBe(false);
    await bet(c, clock, 'raise', 20 * M);
    expect(t.seats[seat]!.fold).toBe(false);
    // 席のない人は、離れた所からは座れない
    expect((await op(c, 'zz', { k: 'sit' }, clock.f, false)).reason).toContain('近づいて');
    // もう一度出て、そのまま終わる: 総合結果で席が空き、会社の札を外せる
    await c.forceLeave(gone, clock.now);
    await to(c, clock, 'final');
    expect(t.rounds).toHaveLength(3);
    expect(b.left).toEqual([gone]);
    expect(sum(b.money)).toBe(4000 * M);
    expect(viewOf(c, null).totals.find((x) => x.pid === gone)!.nets.every((x) => x !== null)).toBe(true);
  });

  it('切断: 30 秒より前に戻れば続きから、過ぎたら自動で FOLD', async () => {
    const { c, clock } = await mk();
    await sitAll(c, clock);
    const t = await to(c, clock, 'bet', 1);
    const p = turnPid(t);
    clock.now = t.startAt + 28_000;
    c.away(p, true, clock.now);
    clock.now += 29_000;
    await c.tick(clock.now);
    expect(turnPid(t)).toBe(p);
    c.away(p, false, clock.now);
    await bet(c, clock, 'call');
    const q = turnPid(t);
    c.away(q, true, clock.now);
    clock.now += 30_000;
    await c.tick(clock.now);
    expect(t.bets.at(-1)).toMatchObject({ a: 'fold', auto: true });
    expect(t.seats.find((s) => s!.pid === q)!.fold).toBe(true);
  });

  it('サーバーが止まった: 賭けの途中は同じ手札でやり直し、確定の途中・札の途中・払う前は続きから。二重に引かない・払わない', async () => {
    const st = fakeStorage();
    const b = rich();
    const { c: c0, clock } = await mk(b, st);
    let c = c0;
    const restart = async () => {
      c = new UgCasino(st as any, b.hooks);
      await c.load(clock.now);
      for (const p of P4) c.away(p, false, clock.now);
      return recOf(c).t;
    };
    await sitAll(c, clock);
    let t = await to(c, clock, 'bet', 1);
    const hands = t.seats.map((s) => s!.hand);
    const root = t.root;
    await bet(c, clock, 'raise', 50 * M);
    t = await restart();
    expect(t).toMatchObject({ phase: 'deal', root, top: 10 * M });
    expect(t.seats.map((s) => s!.hand)).toEqual(hands);
    expect(sum(b.money)).toBe(4000 * M);
    t = await to(c, clock, 'bet', 1);
    await bet(c, clock, 'raise', 50 * M);
    // 引けたが返事が届かないまま止まる
    b.ctl.dropReply = 1;
    while (t.phase === 'bet') await bet(c, clock, 'call');
    expect(t.phase).toBe('closing');
    expect(sum(b.money)).toBe(3800 * M);
    t = await restart();
    await to(c, clock, 'play');
    expect(sum(b.money)).toBe(3800 * M);
    expect(recOf(c).t.seats.map((s) => s!.hand)).toEqual(hands);
    await due(c, clock);
    await due(c, clock);
    const mid = { total: recOf(c).t.total, plays: recOf(c).t.plays };
    expect(mid.plays).toHaveLength(2);
    t = await restart();
    expect(t).toMatchObject({ phase: 'play', ...mid });
    // 決済の払いが入る前に止まる
    b.ctl.failCredit = true;
    await to(c, clock, 'result', 1);
    expect(sum(b.money)).toBe(3800 * M);
    b.ctl.failCredit = false;
    t = await restart();
    expect(t.payouts).toEqual([]);
    expect(sum(b.money)).toBe(4000 * M);
    await to(c, clock, 'bet', 2);
    t = await restart();
    expect(t.rounds).toHaveLength(1);
    await to(c, clock, 'final');
    expect(sum(b.money)).toBe(4000 * M);
    clock.now += 2000;
    await c.tick(clock.now);
    expect(new Set(b.recorded.map((g) => `${g.at}:${g.id}`)).size).toBe(1);
    const me = await c.me('a', 'A', clock.now);
    expect(me.nz).toMatchObject({ m: 1, r: 3 });
  });

  it('ニム零式ができる前の版の保存も読める（台が 1 つ増えるだけ）。足りない項目がある台の保存も読める', async () => {
    const st = fakeStorage();
    const { c, clock } = await mk(rich(), st);
    await op(c, 'a', { k: 'sit' }, clock.f);
    const saved = st.data.get('casino') as any;
    delete saved.tables[ID];
    const c2 = new UgCasino(st as any, rich().hooks);
    await c2.load(clock.now);
    expect(viewOf(c2, 'a')).toMatchObject({ phase: 'idle', me: -1 });
    await op(c2, 'a', { k: 'sit' }, clock.f);
    const s2 = st.data.get('casino') as any;
    for (const k of ['seals', 'rounds', 'plays', 'bets', 'cancelled']) delete s2.tables[ID].t[k];
    const c3 = new UgCasino(st as any, rich().hooks);
    await c3.load(clock.now);
    expect(viewOf(c3, 'a')).toMatchObject({ phase: 'lobby', me: 0, plays: [] });
  });

  it('参加費 3 ラウンド分を出せない人は座れない。4 人そろうのを待つだけなら地下のサーバーは休める。もう一度は上限を確かめ直す', async () => {
    const { c, b, clock } = await mk();
    b.money.a = 29 * M;
    expect((await op(c, 'a', { k: 'sit' }, clock.f)).reason).toContain('¥30,000,000');
    b.money.a = 1000 * M;
    await op(c, 'a', { k: 'sit' }, clock.f);
    expect(c.busy()).toBe(false);
    expect(c.owes()).toBe(false);
    for (const p of ['b', 'c', 'd']) await op(c, p, { k: 'sit' }, clock.f);
    expect(c.busy()).toBe(true);
    expect((await op(c, 'zz', { k: 'sit' }, clock.f)).reason).toContain('満席');
    expect((await op(c, 'a', { k: 'bet', amount: M }, clock.f)).ok).toBe(false);
    expect((await op(c, 'a', { k: 'selection', action: { k: 'end' } }, clock.f)).ok).toBe(false);
    const t = await to(c, clock, 'final');
    b.ctl.failRecord = 1;
    b.money.a = 5 * M;
    expect((await act(c, 'a', { k: 'again', on: true }, clock.f)).reason).toContain('¥30,000,000');
    for (const p of ['b', 'c', 'd']) expect(await act(c, p, { k: 'again', on: true }, clock.f)).toEqual({ ok: true });
    await op(c, 'a', { k: 'leave' }, clock.f);
    expect(t).toMatchObject({ phase: 'lobby', deadline: 0 });
    expect(t.seats.map((s) => s?.pid ?? null)).toEqual([null, 'b', 'c', 'd']);
    // 次の対局は別の ID（払いの鍵も別）
    const id = t.match;
    b.money.a = 1000 * M;
    await op(c, 'a', { k: 'sit' }, clock.f);
    await to(c, clock, 'bet', 1);
    expect(t.no).toBe(2);
    expect(t.match).not.toBe(id);
  });

  it('対局の記録（D1）: 同じ対局は何度書いても 1 行。90 日より古い行は消す。SELECTION POKER の表とは別', async () => {
    const g = (id: string, at: number): NzGameRecord => ({ id, at, players: [], rounds: [] });
    const now = 2_000_000_000_000;
    for (let i = 0; i < 22; i++) await writeNimGame(env.DB, 'mk-nz', g(`g${i}`, now + i), false);
    await writeNimGame(env.DB, 'mk-nz', g('g21', now + 21), false);
    const list = await readNimGames(env.DB, 'mk-nz');
    expect(list).toHaveLength(20);
    expect(list[0]!.id).toBe('g21');
    await writeNimGame(env.DB, 'mk-nz', g('new', now + SP_LOG_KEEP_MS + 11), true);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM nim_games WHERE market_id = ?').bind('mk-nz').first<{ n: number }>();
    expect(n!.n).toBe(12);
  });
});

// ───────────────────────── 本物の Durable Object で ─────────────────────────

class Client {
  queue: UgServerMsg[] = [];
  table: NzView | null = null;
  bytes = 0;
  private n = 0;
  constructor(
    readonly ws: WebSocket,
    readonly pid: string,
  ) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as UgServerMsg;
      if (m.t === 'table' && m.view.id === ID) {
        this.table = m.view as NzView;
        this.bytes = Math.max(this.bytes, String(ev.data).length);
      }
      this.queue.push(m);
    });
  }
  async next<T extends UgServerMsg['t']>(t: T, pred: (m: Extract<UgServerMsg, { t: T }>) => boolean = () => true): Promise<Extract<UgServerMsg, { t: T }>> {
    const end = Date.now() + 8000;
    for (;;) {
      const i = this.queue.findIndex((m) => m.t === t && pred(m as any));
      if (i >= 0) return this.queue.splice(i, 1)[0] as any;
      if (Date.now() > end) throw new Error(`timeout ${t}`);
      await sleep(20);
    }
  }
  async until(pred: (v: NzView) => boolean): Promise<NzView> {
    const end = Date.now() + 25_000;
    while (!(this.table && pred(this.table))) {
      if (Date.now() > end) throw new Error(`timeout view ${this.table?.phase}`);
      await sleep(20);
    }
    return this.table;
  }
  send(m: unknown) {
    this.ws.send(JSON.stringify(m));
  }
  async op(o: unknown) {
    const rid = `r${++this.n}`;
    this.send({ t: 'table', rid, table: ID, op: o });
    return this.next('res', (m) => m.rid === rid);
  }
}

describe('ニム零式（本物の地下と市場の Durable Object）', () => {
  it('4 人が座り、1 人が観戦して 3 ラウンド: 会社のお金・ツケ・台帳が動き、記録が D1 に残って画面から読める。対局中は闇取引所で買えない', { timeout: 120_000 }, async () => {
    const ps: TestPlayer[] = [];
    for (const n of ['い', 'ろ', 'は', 'に', 'ほ']) ps.push(await newPlayer(n));
    const mk = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: ps[0]!.token, body: { name: '零の市場', companyName: '一号店' } });
    const id = mk.body.marketId;
    for (const [i, p] of ps.slice(1).entries()) expect((await callJson('/api/v1/market/join', { token: p.token, body: { code: mk.body.code, companyName: `${i + 2}号店` } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(id));
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(id));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const m = (x as any).market;
      for (const [i, p] of ps.entries()) playerCompany(m, p.playerId)!.state.money = (i === 1 ? 60 : 300) * M;
    });
    const join = async (p: TestPlayer, near = true) => {
      const e = await callJson<{ token: string }>(`/api/v1/market/${id}/underground/enter`, { token: p.token, body: {} });
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      const res = await SELF.fetch(`${BASE}/api/v1/market/${id}/underground/ws?token=${encodeURIComponent(e.body.token)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
      res.webSocket!.accept();
      const c = new Client(res.webSocket!, p.playerId);
      c.send({ t: 'hello', v: UG_PROTOCOL });
      const w = await c.next('welcome');
      const pos = ugTable(ID)!.seats[0]!;
      if (near) await runInDurableObject(ug, (o: unknown) => Object.assign((o as any).members.get(w.you), { x: pos.x, z: pos.z }));
      return c;
    };
    const cs: Client[] = [];
    for (const p of ps) cs.push(await join(p));
    const players = cs.slice(0, 4);
    const watcher = cs[4]!;
    for (const c of players) expect((await c.op({ k: 'sit' })).ok).toBe(true);
    expect((await watcher.op({ k: 'nim', action: { k: 'watch', on: true } })).ok).toBe(true);
    await players[0]!.until((v) => v.watchers === 1);
    // 切れてつなぎ直した人は、エレベーターの前ではなく自分の席の所に戻る（席も残っている）
    players[3] = await join(ps[3]!, false);
    const seat = (await players[3]!.until((v) => v.me >= 0)).me;
    const place = ugTable(ID)!.seats[seat]!;
    expect(await runInDurableObject(ug, (o: unknown) => ({ ...(o as any).members.get(ps[3]!.playerId) }))).toMatchObject({ x: place.x, z: place.z });
    /** 待ち時間を飛ばす（台の時計だけ進める） */
    const hurry = () =>
      runInDurableObject(ug, (o: unknown) => {
        const t = (o as any).casino.recs.get(ID).t as NzTable;
        if (['lobby', 'deal', 'fall', 'result'].includes(t.phase) && t.deadline > 0) t.deadline = Date.now();
      });
    const money = () =>
      runInDurableObject(mstub, (x: MarketRoom) => {
        const m = (x as any).market;
        return ps.map((p) => {
          const s = playerCompany(m, p.playerId)!.state;
          return { money: s.money as number, owed: s.arrears.filter((a) => a.reason.includes('ニム零式')).reduce((q, a) => q + a.amount, 0) };
        });
      });
    const before = await money();
    let checked = false;
    const end = Date.now() + 90_000;
    while (watcher.table?.phase !== 'final') {
      if (Date.now() > end) throw new Error(`終わらない: ${watcher.table?.phase}`);
      await hurry();
      const v = watcher.table;
      if (v && (v.phase === 'bet' || v.phase === 'play') && v.turn >= 0) {
        const c = players.find((x) => x.pid === v.seats[v.turn]!.pid)!;
        const mine = await c.until((x) => x.seq >= v.seq);
        if (mine.turn !== mine.me) continue;
        if (mine.phase === 'bet') await c.op({ k: 'nim', action: mine.round === 1 && mine.raises === NZ.raises ? { k: 'bet', a: 'raise', to: 50 * M, seq: mine.seq } : { k: 'bet', a: 'call', seq: mine.seq } });
        else if (mine.phase === 'play') {
          if (!checked) {
            checked = true;
            c.send({ t: 'buy', rid: 'lock', item: 'nuke', qty: 1 });
            expect(await c.next('res', (m) => m.rid === 'lock')).toMatchObject({ ok: false, reason: expect.stringContaining('ニム零式') });
          }
          await c.op({ k: 'nim', action: { k: 'play', p: mine.hand![0]!.p, seq: mine.seq } });
        }
        await watcher.until((x) => x.seq > mine.seq);
      } else await sleep(60);
    }
    expect(checked).toBe(true);
    const fin = await watcher.until((v) => v.phase === 'final' && !v.settling);
    expect(fin.totals).toHaveLength(4);
    const after = await money();
    // 会社のお金の動き = 総合結果（ツケになった分も）。観戦の人の会社は動かない
    for (let i = 0; i < 4; i++) {
      const row = fin.totals.find((x) => x.pid === ps[i]!.playerId)!;
      expect(after[i]!.money - before[i]!.money - after[i]!.owed).toBe(row.net);
      const v = await players[i]!.until((x) => x.phase === 'final');
      expect(v.mine).toEqual({ cash: after[i]!.money - before[i]!.money, debt: after[i]!.owed });
    }
    expect(after[4]).toEqual(before[4]);
    expect(fin.totals.reduce((a, x) => a + x.net, 0)).toBe(0);
    // 記録（D1）と検証
    let games: NzGameRecord[] = [];
    for (let i = 0; i < 100 && games.length === 0; i++) {
      games = await readNimGames(env.DB, id);
      await sleep(50);
    }
    expect(games).toHaveLength(1);
    expect(games[0]!.rounds).toHaveLength(3);
    players[0]!.send({ t: 'menu', q: 'nzhist' });
    const h = await players[0]!.next('menu', (m) => m.q === 'nzhist');
    expect(h.q === 'nzhist' && h.games[0]).toMatchObject({ me: 0, players: [{ name: '一号店' }, {}, {}, {}] });
    expect(JSON.stringify(h)).not.toContain(ps[1]!.playerId);
    players[0]!.send({ t: 'menu', q: 'nzproof', table: ID, round: 3 });
    const pr = await players[0]!.next('menu', (m) => m.q === 'nzproof');
    const last = players[0]!.table!;
    expect(pr.q === 'nzproof' && nzVerify(pr.proof!, games[0]!.rounds[2]!.root, last.plays, [])).toEqual([]);
    // 1 回の様子の大きさ（全員に配るので小さく保つ）
    expect(Math.max(...cs.map((c) => c.bytes))).toBeLessThan(4500);
    // もう一度入り直しても、終わった対局の席には座っていない
    for (const c of cs) c.ws.close();
  });
});
