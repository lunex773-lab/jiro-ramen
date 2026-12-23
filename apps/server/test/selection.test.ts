// SELECTION POKER（2026-12-22。docs/SELECTION_POKER_PLAN.md）のサーバー: 締めで全員分を 1 回で引き、勝った人に総取りで払う。
// 二重に引かない・払わない、手札は本人だけ、チョイス権は守る、止まって戻ったときの続き、対戦履歴（D1）、勝負中の取引・買い物の禁止
import { SP, UG_B2_Z, UG_PROTOCOL, playerCompany, spWinnersOf, ugTable, type SpGameRecord, type SpTable, type SpView, type UgServerMsg } from '@jiro/core';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import type { MarketRoom } from '../src/market';
import { ensureSchema } from '../src/schema';
import { readSelectionGames, SP_LOG_KEEP_MS, writeSelectionGame } from '../src/selection-log';
import { UgCasino, type CasinoHooks } from '../src/ug-casino';
import { parseTableOp } from '../src/underground';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const M = 1_000_000;
const ID = 'gsp1';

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
  const recorded: SpGameRecord[] = [];
  const ctl = { failCharge: 0, dropReply: 0, failCredit: false, failRecord: 0, charges: 0 };
  const sent: string[] = [];
  const hooks: CasinoHooks = {
    money: async (pid, delta, key) => {
      if (seen.has(key)) return { ok: true, money: money[pid], duplicate: true };
      if (delta > 0 && ctl.failCredit) return { ok: false, reason: '市場につながりませんでした' };
      seen.add(key);
      money[pid] = (money[pid] ?? 0) + delta;
      return { ok: true, money: money[pid] };
    },
    spLimit: async (pid) => ({ ok: true, cash: money[pid] ?? 0, limit: Math.max(money[pid] ?? 0, (money[pid] ?? 0) + (assets[pid] ?? 0)) }),
    spCharge: async (key, rows) => {
      ctl.charges += 1;
      if (ctl.failCharge > 0) {
        ctl.failCharge -= 1;
        throw new Error('down');
      }
      let out = charged.get(key);
      if (!out) {
        out = rows.map((r) => {
          const cash = money[r.ownerId] ?? 0;
          const total = Math.min(r.amount, Math.max(cash, cash + (assets[r.ownerId] ?? 0)));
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
    spRecord: async (g) => {
      if (ctl.failRecord > 0) {
        ctl.failRecord -= 1;
        return false;
      }
      recorded.push(g);
      return true;
    },
    onTable: (id) => sent.push(id),
    onMoney() {},
    onUnseat() {},
  };
  return { hooks, ctl, owed, recorded, sent, money };
}

const recOf = (c: UgCasino) => (c as any).recs.get(ID) as { t: SpTable; hist: SpGameRecord[]; mark?: string };
const op = (c: UgCasino, pid: string, o: any, now: () => number, near = true) => c.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, ID, o, now, near);
const act = (c: UgCasino, pid: string, action: any, now: () => number) => op(c, pid, { k: 'selection', action }, now);

/** 実際の時刻に近い時計（引き落としのあとの締め切りはサーバーの今の時刻から数えるので、未来へだけ進める） */
function clockAt() {
  const c = { now: Date.now(), f: () => c.now };
  return c;
}

/** pids が座って参加し、交換なしでベットまで */
async function toBet(c: UgCasino, clock: { now: number; f: () => number }, pids: string[]) {
  for (const p of pids) expect(await op(c, p, { k: 'sit', mode: 'money' }, clock.f)).toMatchObject({ ok: true });
  for (const p of pids) expect(await act(c, p, { k: 'ready', on: true }, clock.f)).toEqual({ ok: true });
  for (const p of pids) expect(await act(c, p, { k: 'swap', idx: [] }, clock.f)).toEqual({ ok: true });
  expect(recOf(c).t.phase).toBe('bet');
}

/** 締め切りまで時計を進めて tick */
async function due(c: UgCasino, clock: { now: number }) {
  clock.now = Math.max(clock.now, recOf(c).t.deadline);
  await c.tick(clock.now);
}

beforeAll(() => ensureSchema(env.DB));

describe('SELECTION POKER のサーバー', () => {
  it('通信の形を確かめる（おかしな形は捨てる）', () => {
    const p = (action: unknown) => parseTableOp({ k: 'selection', action });
    expect(p({ k: 'ready', on: true })).toEqual({ k: 'selection', action: { k: 'ready', on: true } });
    expect(p({ k: 'swap', idx: [4, 0] })).toEqual({ k: 'selection', action: { k: 'swap', idx: [4, 0] } });
    expect(p({ k: 'bid', kind: 'raise', to: 20 * M })).toEqual({ k: 'selection', action: { k: 'bid', kind: 'raise', to: 20 * M } });
    expect(p({ k: 'end' })).toEqual({ k: 'selection', action: { k: 'end' } });
    expect(p({ k: 'choose', choice: 'weak' })).toEqual({ k: 'selection', action: { k: 'choose', choice: 'weak' } });
    // 店舗の卓（2026-12-22）
    expect(p({ k: 'ready', on: true, stores: ['store2', 'store1~k7'] })).toEqual({ k: 'selection', action: { k: 'ready', on: true, stores: ['store2', 'store1~k7'] } });
    expect(p({ k: 'stores' })).toEqual({ k: 'selection', action: { k: 'stores' } });
    expect(p({ k: 'consent', yes: false })).toEqual({ k: 'selection', action: { k: 'consent', yes: false } });
    for (const bad of [{ k: 'ready', on: true, stores: 'store2' }, { k: 'ready', on: true, stores: [1] }, { k: 'ready', on: true, stores: [''] }, { k: 'ready', on: true, stores: ['x'.repeat(41)] }, { k: 'consent' }, { k: 'consent', yes: 1 }]) expect(p(bad), JSON.stringify(bad)).toBeNull();
    for (const bad of [null, {}, { k: 'ready' }, { k: 'swap', idx: [5] }, { k: 'swap', idx: [0, 0] }, { k: 'swap', idx: [0.5] }, { k: 'swap', idx: '01' }, { k: 'bid', kind: 'fold', to: M }, { k: 'bid', kind: 'bet', to: -M }, { k: 'bid', kind: 'bet', to: 1.5 }, { k: 'bid', kind: 'bet', to: 1e14 }, { k: 'choose', choice: 'x' }, { k: 'win' }]) expect(p(bad), JSON.stringify(bad)).toBeNull();
    expect(parseTableOp({ k: 'sit', mode: 'money' })).toEqual({ k: 'sit', amount: undefined, mode: 'money' });
    expect(parseTableOp({ k: 'sit', mode: 'x' })).toBeNull();
    expect(ugTable(ID)!.pos).toEqual({ x: -4.5, z: UG_B2_Z + 23 });
  });

  it('1 勝負: 賭けている間は市場に行かず、締めで全員分を 1 回で引き（足りない分はツケ）、勝った人が総取り。収支・対戦履歴に残る', async () => {
    const st = fakeStorage();
    const b = bank({ a: 100 * M, b: 15 * M, c: 50 * M }, { b: 30 * M });
    const c = new UgCasino(st as any, b.hooks);
    await c.load(Date.now());
    const clock = clockAt();
    await toBet(c, clock, ['a', 'b', 'c']);
    const t = recOf(c).t;
    expect(t.seats[1]!.limit).toBe(45 * M);
    const puts = st.casinoPuts;
    expect(await act(c, 'a', { k: 'bid', kind: 'raise', to: 20 * M }, clock.f)).toEqual({ ok: true });
    // 同じ操作が 2 度届いても、二重に積まれない
    expect((await act(c, 'a', { k: 'bid', kind: 'raise', to: 20 * M }, clock.f)).ok).toBe(false);
    expect(await act(c, 'b', { k: 'bid', kind: 'raise', to: 40 * M }, clock.f)).toEqual({ ok: true });
    expect(b.money).toEqual({ a: 100 * M, b: 15 * M, c: 50 * M });
    expect(b.ctl.charges).toBe(0);
    // 積んだだけでは保存しない（お金は動いていない）
    expect(st.casinoPuts).toBe(puts);
    expect(c.playLock('a')).toContain('SELECTION POKER');
    await act(c, 'a', { k: 'end' }, clock.f);
    await act(c, 'c', { k: 'end' }, clock.f);
    // 最高額の b のほかが終わった: 締め
    expect(t.phase).toBe('choice');
    expect(b.ctl.charges).toBe(1);
    expect(b.money).toEqual({ a: 80 * M, b: 0, c: 40 * M });
    expect(b.owed.b).toBe(25 * M);
    // チョイス権のない人は選べない
    expect((await act(c, 'a', { k: 'choose', choice: 'weak' }, clock.f)).ok).toBe(false);
    expect(await act(c, 'b', { k: 'choose', choice: 'weak' }, clock.f)).toEqual({ ok: true });
    const hands = t.seats.slice(0, 3).map((s) => s!.hand);
    const win = spWinnersOf(hands, 'weak').map((i) => 'abc'[i]!);
    await due(c, clock);
    expect(t.phase).toBe('result');
    expect(t.payouts).toEqual([]);
    const pot = 70 * M;
    const got = { a: 80 * M, b: 0, c: 40 * M } as Record<string, number>;
    win.forEach((p, i) => (got[p]! += Math.floor(pot / win.length) + (i < pot % win.length ? 1 : 0)));
    expect(b.money).toEqual(got);
    // ツケは勝っても消えない
    expect(b.owed.b).toBe(25 * M);
    expect(b.recorded).toHaveLength(1);
    expect(b.recorded[0]).toMatchObject({ pot, choice: 'weak', chooser: 'B', mode: 'money' });
    expect(c.playLock('a')).toBeNull();
    // 収支: 1 人ずつ 1 勝負
    const me = await c.me('b', 'B', clock.now);
    expect(me.hist[0]).toMatchObject({ g: 'selection' });
    // 1 勝負の台の保存は 6 回まで（締めの前・引いたあと・チョイス・結果・払い終わり）
    expect(st.casinoPuts - puts).toBeLessThanOrEqual(6);
  });

  it('市場が落ちていれば締めをやり直し、返事が届かなくても二重に引かない', async () => {
    const b = bank({ a: 100 * M, b: 100 * M });
    const c = new UgCasino(fakeStorage() as any, b.hooks);
    await c.load(Date.now());
    const clock = clockAt();
    await toBet(c, clock, ['a', 'b']);
    b.ctl.failCharge = 1;
    b.ctl.dropReply = 1;
    await act(c, 'a', { k: 'bid', kind: 'raise', to: 30 * M }, clock.f);
    await act(c, 'b', { k: 'end' }, clock.f);
    const t = recOf(c).t;
    expect(t.phase).toBe('closing');
    for (let i = 0; i < 20 && (t.phase as string) === 'closing'; i++) {
      clock.now += 1000;
      await c.tick(clock.now);
    }
    expect(t.phase).toBe('choice');
    expect(b.ctl.charges).toBe(3);
    expect(b.money).toEqual({ a: 70 * M, b: 90 * M });
  });

  it('手札は公開まで本人にしか送らない。上限・所持金・ツケはずっと本人だけ。観戦の人にも様子は届く', async () => {
    const b = bank({ a: 100 * M, b: 15 * M }, { b: 30 * M });
    const c = new UgCasino(fakeStorage() as any, b.hooks);
    await c.load(Date.now());
    const clock = clockAt();
    await toBet(c, clock, ['a', 'b']);
    const t = recOf(c).t;
    const check = (open: boolean) => {
      for (const who of ['a', 'b', 'zz']) {
        const v = c.viewFor(ID, who) as SpView;
        const i = 'ab'.indexOf(who);
        expect(v.me).toBe(i);
        t.seats.slice(0, 2).forEach((s, k) => {
          if (k !== i && !open) expect(JSON.stringify(v)).not.toContain(JSON.stringify(s!.hand));
          expect(v.seats[k]!.hand).toEqual(open ? s!.hand : null);
        });
        expect(v.limit).toBe(who === 'a' ? 100 * M : who === 'b' ? 45 * M : 0);
        expect(JSON.stringify(v.seats)).not.toMatch(/limit|cash|owed/);
        expect(v).not.toHaveProperty('deck');
      }
    };
    check(false);
    await act(c, 'b', { k: 'bid', kind: 'raise', to: 45 * M }, clock.f);
    // 賭けた額は本人だけ。ほかの人には最高額だけ（だれの額かは分からない）
    const bids = (who: string) => (c.viewFor(ID, who) as SpView).seats.slice(0, 2).map((s) => s!.bid);
    expect([bids('a'), bids('b'), bids('zz')]).toEqual([[10 * M, null], [null, 45 * M], [null, null]]);
    expect(['a', 'b', 'zz'].map((w) => (c.viewFor(ID, w) as SpView).top)).toEqual([45 * M, 45 * M, 45 * M]);
    expect((c.viewFor(ID, 'a') as SpView).log.join()).not.toMatch(/会社.*45,000,000/);
    await act(c, 'a', { k: 'end' }, clock.f);
    expect(t.phase).toBe('choice');
    check(false);
    expect([bids('a'), bids('b'), bids('zz')]).toEqual([[10 * M, null], [null, 45 * M], [null, null]]);
    expect((c.viewFor(ID, 'b') as SpView).owed).toBe(30 * M);
    expect((c.viewFor(ID, 'a') as SpView).owed).toBe(0);
    await act(c, 'b', { k: 'choose', choice: 'strong' }, clock.f);
    check(true);
  });

  it('サーバーが止まった: 締めの前は中止（1 円も動かない）。締めの途中・あとは、同じ手札と額で最後まで続き、二重に引かない・払わない', async () => {
    const st = fakeStorage();
    const b = bank({ a: 100 * M, b: 100 * M });
    let c = new UgCasino(st as any, b.hooks);
    await c.load(Date.now());
    const clock = clockAt();
    await toBet(c, clock, ['a', 'b']);
    await act(c, 'a', { k: 'bid', kind: 'raise', to: 50 * M }, clock.f);
    // 止まる → 中止
    c = new UgCasino(st as any, b.hooks);
    await c.load(clock.now);
    expect(recOf(c).t.phase).toBe('lobby');
    expect(b.money).toEqual({ a: 100 * M, b: 100 * M });
    // 戻って、もう一度
    c.away('a', false, clock.now);
    c.away('b', false, clock.now);
    for (const p of ['a', 'b']) expect(await act(c, p, { k: 'ready', on: true }, clock.f)).toEqual({ ok: true });
    for (const p of ['a', 'b']) await act(c, p, { k: 'swap', idx: [0, 1] }, clock.f);
    await act(c, 'a', { k: 'bid', kind: 'raise', to: 50 * M }, clock.f);
    // 引けたが返事が届かないまま止まる
    b.ctl.dropReply = 1;
    await act(c, 'b', { k: 'end' }, clock.f);
    expect(recOf(c).t.phase).toBe('closing');
    const hands = recOf(c).t.seats.slice(0, 2).map((s) => [...s!.hand]);
    expect(b.money).toEqual({ a: 50 * M, b: 90 * M });
    c = new UgCasino(st as any, b.hooks);
    await c.load(clock.now);
    await c.tick(clock.now + 2000);
    expect(recOf(c).t.phase).toBe('choice');
    expect(b.money).toEqual({ a: 50 * M, b: 90 * M });
    expect(await act(c, 'a', { k: 'choose', choice: 'weak' }, clock.f)).toEqual({ ok: true });
    // 選んだあとで止まっても、選んだ勝ち方のまま
    c = new UgCasino(st as any, b.hooks);
    await c.load(clock.now);
    expect(recOf(c).t.choice).toBe('weak');
    b.ctl.failCredit = true;
    await due(c, clock);
    expect(recOf(c).t.phase).toBe('result');
    expect(recOf(c).t.payouts.length).toBeGreaterThan(0);
    // 払う前に止まっても、払いは残っている
    c = new UgCasino(st as any, b.hooks);
    b.ctl.failCredit = false;
    await c.load(clock.now + 5000);
    expect(b.money.a! + b.money.b!).toBe(200 * M);
    expect(recOf(c).t.payouts).toEqual([]);
    const win = spWinnersOf(hands, 'weak');
    expect(b.money).toEqual(win.length === 2 ? { a: 80 * M, b: 120 * M } : win[0] === 0 ? { a: 110 * M, b: 90 * M } : { a: 50 * M, b: 150 * M });
    // 履歴は書けたことを保存する前に止まると書き直すが、時刻も鍵も同じ＝D1 では 1 行
    await c.tick(clock.now + 6000);
    expect(new Set(b.recorded.map((g) => `${g.at}:${g.id}`)).size).toBe(1);
  });

  it('店舗の卓より前の版で保存した台も読める（2026-12-22 の不具合: 読み込みで止まり、地下に入れなかった）。待っている間・締め・チョイスのどこで保存していても続けられる', async () => {
    // 前の版（店舗の卓の前）になかった項目を、保存した中身から消す
    const toOld = (st: ReturnType<typeof fakeStorage>) => {
      const saved = st.data.get('casino') as any;
      for (const r of Object.values<any>(saved.tables)) {
        if (r.kind !== 'sp') continue;
        delete r.t.moves;
        for (const s of r.t.seats) if (s) for (const k of ['paid', 'stake', 'brought', 'consent', 'lots', 'blocked']) delete s[k];
      }
    };
    for (const at of ['empty', 'lobby', 'closing', 'choice'] as const) {
      const st = fakeStorage();
      const b = bank({ a: 100 * M, b: 100 * M });
      let c = new UgCasino(st as any, b.hooks);
      await c.load(Date.now());
      const clock = clockAt();
      if (at !== 'empty') await toBet(c, clock, ['a', 'b']);
      if (at === 'closing' || at === 'choice') {
        await act(c, 'a', { k: 'bid', kind: 'raise', to: 50 * M }, clock.f);
        if (at === 'closing') b.ctl.dropReply = 1;
        await act(c, 'b', { k: 'end' }, clock.f);
        expect(recOf(c).t.phase).toBe(at);
      } else if (at === 'empty') {
        (c as any).dirty = true;
        await c.save();
      }
      toOld(st);
      c = new UgCasino(st as any, b.hooks);
      await c.load(clock.now);
      expect(recOf(c).t.moves).toEqual([]);
      for (const s of recOf(c).t.seats) if (s) expect(s).toMatchObject({ stake: [], brought: { n: 0, value: 0 }, consent: false, lots: null, blocked: [] });
      for (const p of ['a', 'b', 'z']) expect(c.viewFor(ID, p)).toBeTruthy();
      if (at === 'closing' || at === 'choice') {
        await c.tick(clock.now + 2000);
        expect(recOf(c).t.phase).toBe('choice');
        expect(b.money).toEqual({ a: 50 * M, b: 90 * M });
        expect(await act(c, 'a', { k: 'choose', choice: 'strong' }, clock.f)).toEqual({ ok: true });
        await due(c, clock);
        expect(recOf(c).t.phase).toBe('result');
        expect(b.money.a! + b.money.b!).toBe(200 * M);
      } else expect(b.money).toEqual({ a: 100 * M, b: 100 * M });
    }
  });

  it('途中で地下から出ても勝敗に残り、勝てば会社に入る。記録に書けなければ、あとで書く', async () => {
    const b = bank({ a: 100 * M, b: 100 * M });
    const c = new UgCasino(fakeStorage() as any, b.hooks);
    await c.load(Date.now());
    const clock = clockAt();
    await toBet(c, clock, ['a', 'b']);
    const t = recOf(c).t;
    expect(await c.forceLeave('b', clock.now)).toBe('SELECTION POKER');
    // 最高額は同じ（参加費）。b はもう積めないので a だけが積める
    await act(c, 'a', { k: 'bid', kind: 'raise', to: 11 * M }, clock.f);
    expect(t.phase).toBe('choice');
    b.ctl.failRecord = 1;
    await act(c, 'a', { k: 'choose', choice: 'strong' }, clock.f);
    await due(c, clock);
    expect(b.money.a! + b.money.b!).toBe(200 * M);
    expect(c.isSeated('b')).toBe(false);
    expect(b.recorded).toHaveLength(0);
    clock.now += 2000;
    await c.tick(clock.now);
    expect(b.recorded).toHaveLength(1);
    expect(recOf(c).hist).toEqual([]);
  });

  it('参加費を出せない・近くにいない人は断る。待っているだけなら地下のサーバーは休める', async () => {
    const b = bank({ a: 9 * M, b: 100 * M, d: 100 * M });
    const c = new UgCasino(fakeStorage() as any, b.hooks);
    await c.load(Date.now());
    const clock = clockAt();
    expect((await op(c, 'a', { k: 'sit', mode: 'money' }, clock.f, false)).ok).toBe(false);
    expect((await op(c, 'a', { k: 'sit', mode: 'money' }, clock.f)).ok).toBe(true);
    expect((await act(c, 'a', { k: 'ready', on: true }, clock.f)).reason).toContain('参加費');
    expect(c.busy()).toBe(false);
    await op(c, 'b', { k: 'sit' }, clock.f);
    expect(await act(c, 'b', { k: 'ready', on: true }, clock.f)).toEqual({ ok: true });
    expect(c.busy()).toBe(false);
    await op(c, 'd', { k: 'sit' }, clock.f);
    await act(c, 'd', { k: 'ready', on: true }, clock.f);
    // 2 人が参加した: 数え始める
    expect(c.busy()).toBe(true);
    // ほかのゲームの操作は断る
    expect((await op(c, 'b', { k: 'bet', amount: M }, clock.f)).ok).toBe(false);
    expect((await op(c, 'b', { k: 'pitfall', action: { k: 'again' } }, clock.f)).ok).toBe(false);
  });

  it('対戦履歴（D1）: 同じ勝負は何度書いても 1 行。新しい順に読む。90 日より古い行は消す。市場ごとに分かれる', async () => {
    const g = (id: string, at: number): SpGameRecord => ({ id, at, mode: 'money', pot: 20 * M, choice: 'weak', chooser: 'あ', lottery: false, rows: [] });
    const now = 2_000_000_000_000;
    for (let i = 0; i < 25; i++) await writeSelectionGame(env.DB, 'mk-sp', g(`g${i}`, now + i), false);
    await writeSelectionGame(env.DB, 'mk-sp', g('g24', now + 24), false);
    await writeSelectionGame(env.DB, 'mk-other', g('x', now), false);
    const list = await readSelectionGames(env.DB, 'mk-sp');
    expect(list).toHaveLength(20);
    expect(list[0]!.id).toBe('g24');
    await writeSelectionGame(env.DB, 'mk-sp', g('new', now + SP_LOG_KEEP_MS + 10), true);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM selection_games WHERE market_id = ?').bind('mk-sp').first<{ n: number }>();
    expect(n!.n).toBe(16);
    expect((await readSelectionGames(env.DB, 'mk-other')).length).toBe(1);
  });
});

// ───────────────────────── 本物の Durable Object で ─────────────────────────

class Client {
  queue: UgServerMsg[] = [];
  table: SpView | null = null;
  private n = 0;
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as UgServerMsg;
      if (m.t === 'table' && m.view.id === ID) this.table = m.view as SpView;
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
  async until(pred: (v: SpView) => boolean): Promise<SpView> {
    const end = Date.now() + 25_000;
    while (!(this.table && pred(this.table))) {
      if (Date.now() > end) throw new Error(`timeout view ${this.table?.phase}`);
      await sleep(20);
    }
    return this.table;
  }
  async op(o: unknown) {
    const rid = `r${++this.n}`;
    this.ws.send(JSON.stringify({ t: 'table', rid, table: ID, op: o }));
    return this.next('res', (m) => m.rid === rid);
  }
}

describe('SELECTION POKER（本物の地下と市場の Durable Object）', () => {
  it('2 人が座って 1 勝負: 会社のお金・ツケ・台帳が動き、対戦履歴が D1 に残って画面から読める。勝負中は闇取引所で買えない', { timeout: 60_000 }, async () => {
    const ps: TestPlayer[] = [await newPlayer('い'), await newPlayer('ろ')];
    const mk = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: ps[0]!.token, body: { name: '選ぶ市場', companyName: '一号店' } });
    const id = mk.body.marketId;
    expect((await callJson('/api/v1/market/join', { token: ps[1]!.token, body: { code: mk.body.code, companyName: '二号店' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(id));
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(id));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const m = (x as any).market;
      playerCompany(m, ps[0]!.playerId)!.state.money = 300 * M;
      playerCompany(m, ps[1]!.playerId)!.state.money = 25 * M;
    });
    const cs: Client[] = [];
    for (const p of ps) {
      const e = await callJson<{ token: string }>(`/api/v1/market/${id}/underground/enter`, { token: p.token, body: {} });
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      const res = await SELF.fetch(`${BASE}/api/v1/market/${id}/underground/ws?token=${encodeURIComponent(e.body.token)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
      res.webSocket!.accept();
      const c = new Client(res.webSocket!);
      cs.push(c);
      c.ws.send(JSON.stringify({ t: 'hello', v: UG_PROTOCOL }));
      const w = await c.next('welcome');
      const pos = ugTable(ID)!.seats[0]!;
      await runInDurableObject(ug, (o: unknown) => Object.assign((o as any).members.get(w.you), { x: pos.x, z: pos.z }));
    }
    const [a, b] = cs as [Client, Client];
    expect((await a.op({ k: 'sit', mode: 'money' })).ok).toBe(true);
    expect((await b.op({ k: 'sit', mode: 'money' })).ok).toBe(true);
    for (const c of cs) expect((await c.op({ k: 'selection', action: { k: 'ready', on: true } })).ok).toBe(true);
    for (const c of cs) expect((await c.op({ k: 'selection', action: { k: 'swap', idx: [0, 1, 2, 3, 4] } })).ok).toBe(true);
    const vb = await b.until((v) => v.phase === 'bet');
    const from = a.queue.length;
    expect(vb.hole).toHaveLength(5);
    expect(vb.seats[0]!.hand).toBeNull();
    // 会社の純資産（設備・在庫など）まで、所持金を超えて賭けられる
    expect(vb.cash).toBe(25 * M);
    expect(vb.limit).toBeGreaterThanOrEqual(25 * M);
    a.ws.send(JSON.stringify({ t: 'buy', rid: 'buy1', item: 'pistol', qty: 1 }));
    expect((await a.next('res', (m) => m.rid === 'buy1')).reason).toContain('SELECTION POKER');
    expect((await b.op({ k: 'selection', action: { k: 'bid', kind: 'raise', to: 20 * M } })).ok).toBe(true);
    expect((await a.op({ k: 'selection', action: { k: 'bid', kind: 'raise', to: 60 * M } })).ok).toBe(true);
    expect((await b.op({ k: 'selection', action: { k: 'end' } })).ok).toBe(true);
    await a.until((v) => v.phase === 'choice');
    // 通信（届いた全部の知らせ）にも、相手の賭けた額が入っていない
    const got = a.queue.slice(from).flatMap((m) => (m.t === 'table' && m.view.id === ID ? [m.view as SpView] : []));
    expect(got.length).toBeGreaterThan(2);
    for (const v of got) if (v.phase !== 'exchange') expect([v.phase, v.seats[1]!.bid, v.seats[1]!.act, v.pot]).toEqual([v.phase, null, null, null]);
    const mon = () => runInDurableObject(mstub, (x: MarketRoom) => ps.map((p) => playerCompany((x as any).market, p.playerId)!.state.money));
    expect(await mon()).toEqual([240 * M, 5 * M]);
    expect((await b.op({ k: 'selection', action: { k: 'choose', choice: 'weak' } })).ok).toBe(false);
    expect((await a.op({ k: 'selection', action: { k: 'choose', choice: 'weak' } })).ok).toBe(true);
    const res = await b.until((v) => v.phase === 'result');
    expect(res.result!.pot).toBe(80 * M);
    const win = res.result!.winners;
    for (let i = 0; i < 100; i++) {
      if ((await mon()).reduce((x, y) => x + y, 0) === 325 * M) break;
      await sleep(50);
    }
    expect(await mon()).toEqual(win.length === 2 ? [280 * M, 45 * M] : win[0] === 0 ? [320 * M, 5 * M] : [240 * M, 85 * M]);
    // 台帳（取引）にも残る
    const memo = await runInDurableObject(mstub, (x: MarketRoom) => playerCompany((x as any).market, ps[0]!.playerId)!.state.transactions.filter((t: any) => t.key.startsWith('ug:sp:')).map((t: any) => [t.type, t.amount]));
    expect(memo[0]).toEqual(['casino', -60 * M]);
    // 対戦履歴
    let games: SpGameRecord[] = [];
    for (let i = 0; i < 60 && games.length === 0; i++) {
      a.ws.send(JSON.stringify({ t: 'menu', q: 'sphist' }));
      const m = await a.next('menu', (x) => x.q === 'sphist');
      if (m.q === 'sphist') games = m.games;
      await sleep(100);
    }
    expect(games).toHaveLength(1);
    expect(games[0]!.rows.map((r) => r.name)).toEqual(['一号店', '二号店']);
    expect(SP.ante).toBe(10 * M);
    for (const c of cs) c.ws.close();
  });
});
