// 地下 2 階のピットフォール（2026-12-15。docs/PITFALL_PLAN.md）: 座る時に賭け金を 1 回だけ払い（鍵はサーバーが作る）、勝った人に 2 人分・
// 引き分けは返す。1 歩は動いた本人にだけ送り、保存しない。罠の場所は結果まで様子に入れない。途中で止まったら払った賭け金を返す。
// 置いている間に立つと中止して返し、攻略中に立つ（地下から出る）と失敗。もう一度は同じ額を払う。収支にも数える
import { PF, UG_B2_Z, UG_MAP, pitfallTable, ugTable, type PfPlacement, type PfTable } from '@jiro/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { UgCasino } from '../src/ug-casino';
import { parseTableOp } from '../src/underground';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  const s = {
    data,
    puts: 0,
    async get(k: string) {
      return data.get(k);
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

/** 市場の DO と同じ: 同じ鍵は一度だけ・足りなければ断る。failCredit の間は入れるのを断る（つながらない） */
function bank(money: Record<string, number>, onDebit?: (pid: string, key: string) => Promise<void>) {
  const seen = new Set<string>();
  const moves: { pid: string; delta: number; key: string }[] = [];
  const sent = { all: [] as string[], to: [] as string[][] };
  const ctl = { failCredit: false };
  return {
    moves,
    sent,
    ctl,
    hooks: {
      money: async (pid: string, delta: number, key: string) => {
        if (seen.has(key)) return { ok: true, money: money[pid], duplicate: true };
        if (delta > 0 && ctl.failCredit) return { ok: false, reason: '市場につながりませんでした' };
        if (delta < 0 && (money[pid] ?? 0) + delta < 0) return { ok: false, reason: 'お金が足りません' };
        if (delta < 0) await onDebit?.(pid, key);
        seen.add(key);
        money[pid] = (money[pid] ?? 0) + delta;
        moves.push({ pid, delta, key });
        return { ok: true, money: money[pid] };
      },
      onTable(id: string) {
        sent.all.push(id);
      },
      onTableFor(id: string, pids: string[]) {
        sent.to.push([id, ...pids]);
      },
      onMoney() {},
      onUnseat() {},
    },
  };
}

const M = 1_000_000;
const ID = 'gpf1';
// 盤は横 8・縦 10（行 0 はスタートの行・1〜8 は罠の場所・9 はゴールの行。2026-12-16）。罠の場所は A1〜H8
const cell = (s: string) => 'ABCDEFGH'.indexOf(s[0]!) + Number(s.slice(1)) * 8;
const P = (normal: string[], stealth: string, fake: string): PfPlacement => ({ normal: normal.map(cell), stealth: cell(stealth), fake: cell(fake) });
// ふつうの盤（スタートの行を右へ・H 列を上る道は通れる。H2 はフェイク）
const FAR = P(['A5', 'B7', 'D2', 'F3', 'G5'], 'E6', 'H2');
// A1 に通常の穴（スタートから上へ 1 歩で落ちる）。スタートの行・H 列は通れる
const TRAP = P(['A1', 'C5', 'D6', 'F4', 'G6'], 'B3', 'H6');
// スタートの行を右端まで行き、H 列を上ってゴールの行へ（7 + 9 = 16 手）
const RIGHT_UP = 'rrrrrrr' + 'u'.repeat(9);

function tableOf(casino: UgCasino): PfTable {
  return (casino as any).recs.get(ID).t as PfTable;
}

const op = (casino: UgCasino, pid: string, o: any, now: () => number, table = ID) => casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, table, o, now, true);
const pf = (casino: UgCasino, pid: string, action: any, now: () => number) => op(casino, pid, { k: 'pitfall', action }, now);

/** 歩く（通し番号は続きから）。最後の結果 */
async function walk(casino: UgCasino, pid: string, dirs: string, now: () => number) {
  const t = tableOf(casino);
  let r: any = null;
  for (const d of dirs) {
    const run = t.runs[t.seats.findIndex((s) => s?.pid === pid)]!;
    r = await pf(casino, pid, { k: 'move', dir: d, seq: run.seq + 1 }, now);
    if (!r.ok) return r;
  }
  return r;
}

/** 2 人が座って置き、攻略が始まるまで進める */
async function start(casino: UgCasino, clock: { now: number }, stake: number, boardA: PfPlacement = FAR, boardB: PfPlacement = FAR) {
  const now = () => clock.now;
  const ra = await op(casino, 'a', { k: 'sit', amount: stake }, now);
  expect(ra.ok, ra.reason).toBe(true);
  const rb = await op(casino, 'b', { k: 'sit', amount: stake }, now);
  expect(rb.ok, rb.reason).toBe(true);
  const t = tableOf(casino);
  expect(t.phase).toBe('placing');
  expect((await pf(casino, 'a', { k: 'confirm', p: boardA }, now)).ok).toBe(true);
  expect((await pf(casino, 'b', { k: 'confirm', p: boardB }, now)).ok).toBe(true);
  expect(t.phase).toBe('countdown');
  clock.now += PF.countMs;
  await casino.tick(clock.now);
  expect(t.phase).toBe('attack');
}

// 画面ができるまで地図に台を出していない間も試せるように、なければ足す（地図に出したあとは何もしない）
beforeAll(() => {
  if (!ugTable(ID)) UG_MAP.tables.push(pitfallTable(ID, 'ピットフォール ¥100,000〜', { x: 11.5, z: UG_B2_Z + 16.5 }, 100_000));
});

describe('ピットフォール（サーバー）', () => {
  it('座る時に 1 回だけ払う。先にゴールした人に 2 人分を入れる。1 歩は本人にだけ送り保存しない。結果は全員に送り収支に数える', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const st = fakeStorage();
    const casino = new UgCasino(st as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    await start(casino, clock, 2 * M, FAR, TRAP);
    expect(money).toEqual({ a: 8 * M, b: 8 * M });
    expect(b.moves.map((m) => [m.pid, m.delta])).toEqual([
      ['a', -2 * M],
      ['b', -2 * M],
    ]);
    // b は a の置いた FAR を進む。1 歩ごとの様子は b にだけ・保存しない
    const puts = st.puts;
    const all = b.sent.all.length;
    clock.now += 1000;
    expect((await walk(casino, 'b', 'rrr', now)).ok).toBe(true);
    expect(b.sent.to).toEqual([
      [ID, 'b'],
      [ID, 'b'],
      [ID, 'b'],
    ]);
    expect(b.sent.all.length).toBe(all);
    expect(st.puts).toBe(puts);
    // a は b の置いた TRAP を進む: スタートの行を右へ・H 列を上る
    clock.now += 8000;
    expect((await walk(casino, 'a', RIGHT_UP, now)).ok).toBe(true);
    const t = tableOf(casino);
    expect(t.phase).toBe('result');
    expect(t.result).toMatchObject({ winner: 0, reason: 'goal', nets: [2 * M, -2 * M] });
    expect(t.runs[1]!.status).toBe('stopped');
    expect(money).toEqual({ a: 12 * M, b: 8 * M });
    expect(b.moves.at(-1)).toEqual({ pid: 'a', delta: 4 * M, key: `pf:${ID}:1:win:a` });
    expect(t.payouts).toEqual([]);
    // 結果は全員に送る。保存した
    expect(b.sent.all.length).toBeGreaterThan(all);
    expect(st.puts).toBeGreaterThan(puts);
    // 収支に 1 回だけ数える
    const q = ((casino as any).statQueue as { pid: string; game: string; net: number }[]).filter((r) => r.game === 'pitfall');
    expect(q.map((r) => [r.pid, r.net])).toEqual([
      ['a', 2 * M],
      ['b', -2 * M],
    ]);
    await casino.tick(clock.now + 250);
    expect(((casino as any).statQueue as { game: string }[]).filter((r) => r.game === 'pitfall').length).toBeLessThanOrEqual(2);
    // 結果の盤と道は 2 人にだけ
    const va = casino.viewFor(ID, 'a') as any;
    expect(va.result.boards).toEqual([FAR, TRAP]);
    expect((casino.viewFor(ID, 'x') as any).result.boards).toBeNull();
  });

  it('座れない額（最低より少ない・待っている人と違う額・お金が足りない）は払わずに断る。払っている間に別の人は座れない', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M, c: 50_000 };
    const gate = { release: () => {} };
    const b = bank(money, async (pid) => {
      if (pid === 'a') await new Promise<void>((r) => (gate.release = r));
    });
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = () => 1_000_000;
    await casino.load(now());
    expect((await op(casino, 'a', { k: 'sit', amount: 99_999 }, now)).reason).toContain('¥100,000 から');
    expect((await op(casino, 'c', { k: 'sit', amount: 100_000 }, now)).reason).toBe('お金が足りません');
    expect((await op(casino, 'a', { k: 'sit' }, now)).reason).toBe('金額が不正です');
    expect(b.moves).toEqual([]);
    // a が払っている間に b が座ろうとしても待たせる
    const pa = op(casino, 'a', { k: 'sit', amount: 3 * M }, now);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect((await op(casino, 'b', { k: 'sit', amount: 3 * M }, now)).reason).toContain('少しお待ちください');
    gate.release();
    expect((await pa).ok).toBe(true);
    expect(tableOf(casino)).toMatchObject({ phase: 'waiting', stake: 3 * M });
    expect((await op(casino, 'b', { k: 'sit', amount: 2 * M }, now)).reason).toContain('¥3,000,000 です');
    expect(b.moves.map((m) => m.pid)).toEqual(['a']);
    // ほかの台の操作は断る
    expect((await op(casino, 'a', { k: 'act', action: 'hit' }, now)).reason).toBe('この台ではできない操作です');
    expect((await op(casino, 'a', { k: 'pitfall', action: { k: 'again' } }, now, 'gcr1')).ok).toBe(false);
  });

  it('同じ番号の移動は 1 回だけ。飛んだ番号・盤の外・攻略の前は断る。罠の場所は結果まで、だれの様子にも入らない', async () => {
    const b = bank({ a: 10 * M, b: 10 * M });
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    expect((await op(casino, 'a', { k: 'sit', amount: M }, now)).ok).toBe(true);
    expect((await op(casino, 'b', { k: 'sit', amount: M }, now)).ok).toBe(true);
    expect((await pf(casino, 'a', { k: 'move', dir: 'u', seq: 1 }, now)).reason).toBe('今は動けません');
    // 置いている途中の形は本人にだけ
    expect((await pf(casino, 'a', { k: 'draft', p: { normal: [cell('D4')], stealth: cell('E5'), fake: null } }, now)).ok).toBe(true);
    expect((casino.viewFor(ID, 'a') as any).mine).toEqual({ normal: [cell('D4')], stealth: cell('E5'), fake: null });
    expect((casino.viewFor(ID, 'b') as any).mine).toEqual({ normal: [], stealth: null, fake: null });
    expect((casino.viewFor(ID, 'x') as any).mine).toBeNull();
    expect((await pf(casino, 'a', { k: 'confirm', p: { ...FAR, normal: FAR.normal.slice(0, 4) } }, now)).reason).toContain('全部置いて');
    await pf(casino, 'a', { k: 'confirm', p: FAR }, now);
    await pf(casino, 'b', { k: 'confirm', p: TRAP }, now);
    clock.now += PF.countMs;
    await casino.tick(clock.now);
    const trapText = /"normal"|"stealth"|"fake":\d|"boards":\[|"warned"|"failCell"/;
    for (const who of ['a', 'b', 'x']) expect(JSON.stringify(casino.viewFor(ID, who)), who).not.toMatch(trapText);
    expect((await pf(casino, 'a', { k: 'move', dir: 'd', seq: 1 }, now)).reason).toBe('盤の外には出られません');
    expect((await pf(casino, 'a', { k: 'move', dir: 'r', seq: 1 }, now)).ok).toBe(true);
    expect((await pf(casino, 'a', { k: 'move', dir: 'r', seq: 1 }, now)).ok).toBe(true);
    // スタートの行の B（マス 1）
    expect(tableOf(casino).runs[0]).toMatchObject({ pos: 1, seq: 1, moves: 1 });
    expect((await pf(casino, 'a', { k: 'move', dir: 'r', seq: 3 }, now)).reason).toBe('操作の順番が合いません');
    for (const who of ['a', 'b', 'x']) expect(JSON.stringify(casino.viewFor(ID, who)), who).not.toMatch(trapText);
    // 相手には自分の位置を送らない（b の様子の run は b のもの）
    expect((casino.viewFor(ID, 'b') as any).run.pos).toBe(0);
    expect((casino.viewFor(ID, 'x') as any).run).toBeNull();
  });

  it('片方が落ち、もう片方が時間切れなら引き分け: それぞれに返す。収支は 0 で数える', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    await start(casino, clock, M, FAR, TRAP);
    // a は TRAP の A1 で落ちる
    expect((await walk(casino, 'a', 'u', now)).ok).toBe(true);
    expect(tableOf(casino).runs[0]!.status).toBe('fell');
    expect(tableOf(casino).phase).toBe('attack');
    clock.now += PF.attackMs;
    await casino.tick(clock.now);
    expect(tableOf(casino).result).toMatchObject({ winner: -1, nets: [0, 0] });
    expect(money).toEqual({ a: 10 * M, b: 10 * M });
    expect(b.moves.filter((m) => m.delta > 0).map((m) => m.key)).toEqual([`pf:${ID}:1:draw:a`, `pf:${ID}:1:draw:b`]);
  });

  it('置いている間に立つと中止してその人に返し、残った人は払ったまま待つ。攻略中に地下から出ると失敗で、相手がゴールすれば相手の勝ち', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M, c: 10 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    await op(casino, 'a', { k: 'sit', amount: M }, now);
    await op(casino, 'b', { k: 'sit', amount: M }, now);
    expect((await op(casino, 'b', { k: 'leave' }, now)).ok).toBe(true);
    expect(money.b).toBe(10 * M);
    expect(money.a).toBe(9 * M);
    expect(tableOf(casino)).toMatchObject({ phase: 'waiting', stake: M });
    expect(casino.isSeated('b')).toBe(false);
    // c が来て勝負。攻略中に a が地下から出る
    await op(casino, 'c', { k: 'sit', amount: M }, now);
    await pf(casino, 'a', { k: 'confirm', p: FAR }, now);
    await pf(casino, 'c', { k: 'confirm', p: FAR }, now);
    clock.now += PF.countMs;
    await casino.tick(clock.now);
    expect(await casino.forceLeave('a', clock.now)).toBe('ピットフォール');
    expect(tableOf(casino).runs[0]!.status).toBe('left');
    expect((await walk(casino, 'c', RIGHT_UP, now)).ok).toBe(true);
    expect(tableOf(casino).result).toMatchObject({ winner: 1 });
    expect(money).toEqual({ a: 9 * M, b: 10 * M, c: 11 * M });
    expect(casino.isSeated('a')).toBe(false);
  });

  it('もう一度: 押すときに同じ額を払う。2 人とも押せば次の勝負。押さなかった人は 30 秒で立ち、押した人は待ってから立つと返す', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    await start(casino, clock, M);
    await walk(casino, 'a', RIGHT_UP, now);
    expect(money).toEqual({ a: 11 * M, b: 9 * M });
    expect((await pf(casino, 'a', { k: 'again' }, now)).ok).toBe(true);
    expect((await pf(casino, 'a', { k: 'again' }, now)).reason).toBe('もう押しています');
    expect((await pf(casino, 'b', { k: 'again' }, now)).ok).toBe(true);
    expect(money).toEqual({ a: 10 * M, b: 8 * M });
    const t = tableOf(casino);
    expect(t).toMatchObject({ phase: 'placing', round: 2 });
    // 2 回目: 時間切れで残りを置く → b がゴール
    clock.now += PF.placeMs;
    await casino.tick(clock.now);
    expect(t.phase).toBe('countdown');
    expect(t.boards.map((x) => x.auto)).toEqual([true, true]);
    clock.now += PF.countMs;
    await casino.tick(clock.now);
    // 自動で置いた盤でも道はある。b は a の盤を、道のとおり進めばゴールできるとは限らないので、時間切れで引き分けにする
    clock.now += PF.attackMs;
    await casino.tick(clock.now);
    expect(t.result!.winner).toBe(-1);
    expect(money).toEqual({ a: 11 * M, b: 9 * M });
    // a だけが押す → 30 秒で b は立ち、a は払ったまま待つ
    await pf(casino, 'a', { k: 'again' }, now);
    clock.now += PF.againMs;
    await casino.tick(clock.now);
    expect(t.phase).toBe('waiting');
    expect(casino.isSeated('b')).toBe(false);
    expect(money.a).toBe(10 * M);
    await op(casino, 'a', { k: 'leave' }, now);
    expect(money.a).toBe(11 * M);
    expect(t.phase).toBe('idle');
    expect(casino.isSeated('a')).toBe(false);
  });

  it('もう一度でお金が足りなければ断る（払わない）', async () => {
    const money: Record<string, number> = { a: 2 * M, b: 10 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    await start(casino, clock, 2 * M, FAR, TRAP);
    await walk(casino, 'a', 'u', now);
    await walk(casino, 'b', RIGHT_UP, now);
    expect(money.a).toBe(0);
    expect((await pf(casino, 'a', { k: 'again' }, now)).reason).toBe('お金が足りません');
    expect(tableOf(casino).seats[0]!.again).toBe(false);
  });

  it('止まって戻った: 攻略の途中は中止して 2 人に返す。結果の配当が入れられていなければ、戻ってから入れる（二重にしない）', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const st = fakeStorage();
    const casino = new UgCasino(st as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    await start(casino, clock, 3 * M);
    await walk(casino, 'a', 'rru', now);
    expect(money).toEqual({ a: 7 * M, b: 7 * M });
    const again = new UgCasino(st as unknown as DurableObjectStorage, b.hooks);
    await again.load(clock.now + 5000);
    expect(money).toEqual({ a: 10 * M, b: 10 * M });
    expect(tableOf(again)).toMatchObject({ phase: 'idle', seats: [null, null] });
    expect(again.isSeated('a')).toBe(false);

    // 結果の配当がつながらずに残った: 保存してあり、戻ってから 1 回だけ入れる
    const m2: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b2 = bank(m2);
    const st2 = fakeStorage();
    const c2 = new UgCasino(st2 as unknown as DurableObjectStorage, b2.hooks);
    await c2.load(clock.now);
    await start(c2, clock, 3 * M);
    b2.ctl.failCredit = true;
    await walk(c2, 'b', RIGHT_UP, now);
    expect(tableOf(c2).payouts.map((p) => p.amount)).toEqual([6 * M]);
    expect(m2).toEqual({ a: 7 * M, b: 7 * M });
    b2.ctl.failCredit = false;
    const c3 = new UgCasino(st2 as unknown as DurableObjectStorage, b2.hooks);
    await c3.load(clock.now + 1000);
    expect(m2).toEqual({ a: 7 * M, b: 13 * M });
    await c3.tick(clock.now + 5000);
    expect(m2).toEqual({ a: 7 * M, b: 13 * M });
  });

  it('切れても時計は進む（戻れば同じ位置から）。1 人で待っている人が 60 秒切れたままなら返して立たせる', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    await start(casino, clock, M);
    await walk(casino, 'a', 'rr', now);
    casino.away('a', true, clock.now);
    expect((casino.viewFor(ID, 'b') as any).seats[0].away).toBe(true);
    clock.now += 30_000;
    casino.away('a', false, clock.now);
    // スタートの行の C（マス 2）
    expect((casino.viewFor(ID, 'a') as any).run).toMatchObject({ pos: 2, seq: 2 });
    expect((await walk(casino, 'a', 'rrrrr' + 'u'.repeat(9), now)).ok).toBe(true);
    expect(money.a).toBe(11 * M);

    const m2: Record<string, number> = { a: 10 * M };
    const c2 = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, bank(m2).hooks);
    await c2.load(clock.now);
    await op(c2, 'a', { k: 'sit', amount: M }, now);
    c2.away('a', true, clock.now);
    await c2.tick(clock.now + PF.awayMs - 250);
    expect(c2.isSeated('a')).toBe(true);
    await c2.tick(clock.now + PF.awayMs);
    expect(c2.isSeated('a')).toBe(false);
    expect(m2.a).toBe(10 * M);
  });

  it('通信の形: 向き・番号・罠の数とマスを確かめる', () => {
    expect(parseTableOp({ k: 'pitfall', action: { k: 'move', dir: 'u', seq: 1 } })).toEqual({ k: 'pitfall', action: { k: 'move', dir: 'u', seq: 1 } });
    expect(parseTableOp({ k: 'pitfall', action: { k: 'move', dir: 'x', seq: 1 } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'move', dir: 'u', seq: 0 } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'move', dir: 'u', seq: 1.5 } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'move', dir: 'u' } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'again' } })).toEqual({ k: 'pitfall', action: { k: 'again' } });
    expect(parseTableOp({ k: 'pitfall', action: { k: 'confirm', p: FAR } })).toEqual({ k: 'pitfall', action: { k: 'confirm', p: FAR } });
    expect(parseTableOp({ k: 'pitfall', action: { k: 'draft', p: { normal: [], stealth: null, fake: null } } })).not.toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'draft', p: { normal: [1, 2, 3, 4, 5, 6, 7], stealth: null, fake: null } } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'draft', p: { normal: [80], stealth: null, fake: null } } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'draft', p: { normal: ['3'], stealth: null, fake: null } } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'draft', p: { normal: [], stealth: 2.5, fake: null } } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'draft', p: { normal: [] } } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall', action: { k: 'nope' } })).toBeNull();
    expect(parseTableOp({ k: 'pitfall' })).toBeNull();
  });
});
