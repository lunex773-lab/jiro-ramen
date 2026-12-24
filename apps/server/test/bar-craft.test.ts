// 地下のバーの 2 回目（docs/BAR_PLAN.md。2026-12-24）: 自分で作る・採点・作品・順位・展示・他人の作品の注文・★。
// お金は一度だけ動き、点はサーバーだけが決め、切れても続きから作れる。
import { BAR, BAR_CLASSICS, BAR_WORK, CRAFT, craftOrder, makeWork, perfectRecord, scoreCraft, type BarAnswer, type BarWork, type CraftRecord, type CraftStep } from '@jiro/core';
import { evictDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { boardRows, claimRoyalty, countOrder, dropWork, makerRows, newWorkId, rateWork, readBoard, readInventory, readMyRank, readShow, readWork, tidyWorks, writeWork } from '../src/bar-db';
import { applyMigrations } from '../src/schema';
import { CRAFT_BUSY, UgCraft } from '../src/ug-craft';
import { parseUgMsg } from '../src/underground';
import { COUNTER, enter, setup, type Ug } from './ug-bar-helpers';

const db = () => env.DB!;
const classic = (id: string) => BAR_CLASSICS.find((c) => c.id === id)!;
const stepsOf = (r: CraftRecord): CraftStep[] =>
  craftOrder(r.tech, r.parts).map((s): CraftStep => {
    if (s === 'mat') return { s, tech: r.tech, parts: r.parts };
    if (s === 'pour') return { s, h: r.tilts };
    if (s === 'mix') return { s, b: r.beats, a: r.sizes };
    if (s === 'strain') return { s, h: r.strain };
    if (s === 'glass') return { s, glass: r.glass };
    if (s === 'ice') return { s, ice: r.ice, chill: r.chill };
    if (s === 'deco') return { s, g: r.deco };
    return { s: 'serve', p: r.serve };
  });
type S = Awaited<ReturnType<typeof setup>>;
type Live = { live: Map<string, { at: number; start: number; mixed: number; steps: CraftStep[]; lost?: number }> };
/** サーバーの時計を進めたことにする（前の工程から sec 秒たった） */
const pass = (s: S, pid: string, sec: number) =>
  s.room((o) => {
    const x = (o.craft as unknown as Live).live.get(pid)!;
    x.at -= sec * 1000;
    x.start -= sec * 1000;
    if (x.mixed > 0) x.mixed -= sec * 1000;
  });
async function ask(w: Ug, v: string): Promise<BarAnswer> {
  w.send({ t: 'menu', q: 'bar', v });
  const m = await w.next('menu', (x) => x.q === 'bar' && x.v === v);
  if (m.q !== 'bar' || !m.bar) throw new Error(`no answer ${v}`);
  return m.bar;
}
/** はじめから終わりまで作る（工程ごとに sec 秒たったことにする） */
async function make(s: S, w: Ug, pid: string, id: string, sec = 14, from = 0, seed?: number) {
  if (seed === undefined) {
    const r = await w.bar({ k: 'craft' });
    expect(r.ok, r.reason).toBe(true);
    seed = r.bar!.craft!.seed;
  }
  const steps = stepsOf(perfectRecord(classic(id), seed));
  let last = null as Awaited<ReturnType<Ug['bar']>> | null;
  for (const [i, st] of steps.entries()) {
    if (i < from) continue;
    await pass(s, pid, i < steps.length - 1 ? sec : 6);
    last = await w.bar({ k: 'step', st });
    expect(last.ok, `${st.s}: ${last.reason}`).toBe(true);
  }
  return last!;
}

describe('自分で作る', () => {
  it('3 万円は一度だけ。工程は順番どおり・手の時間が合うものだけ。点と名前はサーバーが決め、作品が残る', async () => {
    const s = await setup();
    const A = await enter(s.a, s.id);
    const B = await enter(s.b, s.id);
    expect((await A.w.bar({ k: 'craft' })).reason).toContain('カウンターのそば');
    expect((await A.w.bar({ k: 'step', st: { s: 'serve', p: [0, 0, 40, 60] } })).ok).toBe(false);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    const [x, y] = await Promise.all([A.w.bar({ k: 'craft' }), A.w.bar({ k: 'craft' })]);
    expect([x, y].filter((r) => r.ok).length).toBeGreaterThanOrEqual(1);
    const st = (x.ok ? x : y).bar!.craft!;
    expect(st.steps).toEqual([]);
    expect(st.left).toBeGreaterThan(CRAFT.keepMs - 5000);
    expect(await s.company((c) => c.state.money)).toBe(970_000);
    // もう一度始めても、同じ制作の続き（引かれない）
    expect((await A.w.bar({ k: 'craft' })).bar!.craft!.seed).toBe(st.seed);
    expect(await s.company((c) => c.state.money)).toBe(970_000);
    // ほかの人に「作っている」と見える。作っている間は、ほかのことはできない
    expect((await B.w.member(A.you, (v) => v.mk === 1)).mk).toBe(1);
    for (const m of [{ t: 'bar', op: { k: 'order', mood: null } }, { t: 'table', table: 'bj1', op: { k: 'sit' } }, { t: 'buy', item: 'pistol', qty: 1 }, { t: 'trade', op: { k: 'ask', to: B.you } }, { t: 'gate', gate: 'liftB1' }, { t: 'lounge', seat: 0 }]) {
      const r = await A.w.ask(m);
      expect(r.ok, JSON.stringify(m)).toBe(false);
      expect(r.reason, JSON.stringify(m)).toBe(CRAFT_BUSY);
    }
    const rec = perfectRecord(classic('negroni'), st.seed);
    const steps = stepsOf(rec);
    expect((await A.w.bar({ k: 'step', st: steps[1]! })).reason).toContain('順番');
    expect((await A.w.bar({ k: 'step', st: steps[0]! })).ok).toBe(true);
    // 10 秒ぶんの手つきが、すぐに届いた
    expect((await A.w.bar({ k: 'step', st: steps[1]! })).reason).toContain('時間');
    for (const [i, q] of steps.entries()) {
      if (i === 0) continue;
      await pass(s, A.you, i < steps.length - 1 ? 14 : 6);
      const r = await A.w.bar({ k: 'step', st: q });
      expect(r.ok, `${q.s} ${r.reason}`).toBe(true);
      if (i < steps.length - 1) continue;
      const w = r.bar!.work!;
      expect(w.me).toBe(true);
      expect(w.s).toBeGreaterThan(95);
      expect(w.sp!.reduce((a, b) => a + b, 0)).toBeCloseTo(w.s, 5);
      expect(w.like![0]).toBe('negroni');
      expect(w.name.length).toBeGreaterThan(1);
      expect(r.bar!.tip!.length).toBeGreaterThan(5);
      expect(r.bar!.best).toEqual(['all', 'week', 'month']);
      // 温度は、混ぜ終わってから出すまでの長さ（サーバーの時計）で決まる
      const at = 14 * (steps.length - 2 - steps.findIndex((k) => k.s === 'mix')) + 6;
      expect(Math.abs(scoreCraft({ ...rec, wait: at }).total - w.s)).toBeLessThan(0.6);
    }
    expect((await A.w.bar({ k: 'step', st: steps.at(-1)! })).reason).toContain('終わって');
    expect((await B.w.member(A.you, (v) => v.mk === undefined)).mk).toBeUndefined();
    const inv = await ask(A.w, 'inv');
    if (inv.v !== 'inv') throw new Error();
    expect(inv.works.length).toBe(1);
    expect(inv.made).toBe(1);
    expect(inv.works[0]!.parts.length).toBe(3);
    expect(inv.works[0]!.parts.every(([, ml]) => ml > 20)).toBe(true);
    // 自分の作品は無料で飲める。作品は減らない
    expect((await A.w.bar({ k: 'taste', id: inv.works[0]!.id })).bar!.drink!.name).toBe(inv.works[0]!.name);
    expect((await A.w.bar({ k: 'taste', id: inv.works[0]!.id })).reason).toContain('グラスを空けて');
    expect((await A.w.bar({ k: 'sip', all: true })).ok).toBe(true);
    await s.place(A.you, COUNTER.x, COUNTER.z - 8);
    expect((await A.w.bar({ k: 'taste', id: inv.works[0]!.id })).reason).toContain('カウンターでどうぞ');
    expect(await s.company((c) => c.state.money)).toBe(970_000);
    expect((await s.company((c) => c.state.transactions.filter((t) => t.memo.startsWith('バー ')).length))).toBe(1);
  });

  it('通信が切れても 10 分以内なら続きから（ぬるくもならない）。休止しても続く。10 分を過ぎたら終わり', async () => {
    const s = await setup();
    const A = await enter(s.a, s.id);
    const B = await enter(s.b, s.id);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    const seed = (await A.w.bar({ k: 'craft' })).bar!.craft!.seed;
    const steps = stepsOf(perfectRecord(classic('gimlet'), seed));
    for (const st of steps.slice(0, 3)) {
      await pass(s, A.you, 14);
      expect((await A.w.bar({ k: 'step', st })).ok).toBe(true);
    }
    // 休止（メモリが消える）から戻っても、そのまま続けられる
    await evictDurableObject(s.ug);
    await pass(s, A.you, 5);
    expect((await A.w.bar({ k: 'step', st: steps[3]! })).ok).toBe(true);
    A.w.ws.close(1000, 'lost');
    await B.w.next('part', (v) => v.pid === A.you);
    // 切れている間に 3 分たった
    const put = (f: (v: { start: number; at: number; mixed: number; lost?: number }) => void) =>
      s.raw(async (st) => {
        const v = (await st.get<{ start: number; at: number; mixed: number; lost?: number }>(`craft:${A.you}`))!;
        f(v);
        await st.put(`craft:${A.you}`, v);
      });
    await put((v) => {
      expect(v.lost).toBeGreaterThan(0);
      for (const k of ['start', 'at', 'mixed', 'lost'] as const) v[k]! -= 180_000;
    });
    const A2 = await enter(s.a, s.id);
    expect(A2.craft!.seed).toBe(seed);
    expect(A2.craft!.steps).toEqual(steps.slice(0, 4));
    expect(A2.craft!.left).toBeLessThan(CRAFT.keepMs - 180_000);
    // 立っていたカウンターの前に戻る
    expect(Math.hypot(A2.spawn.x - COUNTER.x, A2.spawn.z - COUNTER.z)).toBeLessThan(0.01);
    const done = await make(s, A2.w, A.you, 'gimlet', 5, 4, seed);
    expect(done.bar!.work!.s).toBeGreaterThan(94);
    expect(done.bar!.work!.temp).toBeLessThan(2);
    // 次の制作: 切れたまま 10 分を過ぎた → 終わり（返らない）
    expect((await A2.w.bar({ k: 'craft' })).ok).toBe(true);
    A2.w.ws.close(1000, 'lost');
    await B.w.next('part', (v) => v.pid === A.you);
    await put((v) => (v.start -= CRAFT.keepMs + 1000));
    const A3 = await enter(s.a, s.id);
    expect(A3.craft).toBeUndefined();
    expect(A3.note).toContain('10 分を過ぎた');
    expect(await s.company((c) => c.state.money)).toBe(940_000);
    expect(await s.raw((st) => st.get(`craft:${A.you}`))).toBeUndefined();
  });

  it('自分でやめたら戻らない。サーバーの都合で止まった・作品を残せなかったときは、一度だけ全額返す', async () => {
    const s = await setup();
    const A = await enter(s.a, s.id);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    expect((await A.w.bar({ k: 'craft' })).ok).toBe(true);
    expect((await A.w.bar({ k: 'quit' })).ok).toBe(true);
    expect(await s.company((c) => c.state.money)).toBe(970_000);
    // 作っている途中で地上へ戻る = やめる
    expect((await A.w.bar({ k: 'craft' })).ok).toBe(true);
    A.w.send({ t: 'leave' });
    await A.w.next('bye');
    const A2 = await enter(s.a, s.id);
    expect(A2.craft).toBeUndefined();
    expect(A2.note).toBeUndefined();
    expect(await s.company((c) => c.state.money)).toBe(940_000);
    // サーバーが止まって、切れた印もなく 10 分を過ぎた
    await s.place(A.you, COUNTER.x, COUNTER.z);
    expect((await A2.w.bar({ k: 'craft' })).ok).toBe(true);
    const row = await s.raw((st) => st.get<{ start: number }>(`craft:${A.you}`));
    A2.w.send({ t: 'leave' });
    await A2.w.next('bye');
    await s.raw((st) => st.put(`craft:${A.you}`, { ...row, start: row!.start - CRAFT.keepMs - 1000 }));
    expect(await s.company((c) => c.state.money)).toBe(910_000);
    const A3 = await enter(s.a, s.id);
    expect(A3.note).toContain('お返ししました');
    expect((await A3.w.next('money')).money).toBe(940_000);
    // もう一度入っても、二度は返らない
    A3.w.send({ t: 'leave' });
    await A3.w.next('bye');
    const A4 = await enter(s.a, s.id);
    expect(A4.note).toBeUndefined();
    expect(await s.company((c) => c.state.money)).toBe(940_000);
    // 作っている途中に、作り方の新しい版が公開された（前の形の記録は続けられない）: 切れた印があっても全額返す
    await s.place(A.you, COUNTER.x, COUNTER.z);
    expect((await A4.w.bar({ k: 'craft' })).ok).toBe(true);
    const old = await s.raw((st) => st.get<{ v?: number; start: number }>(`craft:${A.you}`));
    A4.w.send({ t: 'leave' });
    await A4.w.next('bye');
    const { v: _v, ...first } = old!;
    await s.raw((st) => st.put(`craft:${A.you}`, { ...first, steps: [{ s: 'mat', tech: 'build', parts: [['gin', 40]] }], lost: Date.now() }));
    expect(await s.company((c) => c.state.money)).toBe(910_000);
    const A5 = await enter(s.a, s.id);
    expect(A5.craft).toBeUndefined();
    expect(A5.note).toContain('新しくなった');
    expect((await A5.w.next('money')).money).toBe(940_000);
    // 最後の工程で D1 に残せない
    await s.place(A.you, COUNTER.x, COUNTER.z);
    const seed = (await A5.w.bar({ k: 'craft' })).bar!.craft!.seed;
    const steps = stepsOf(perfectRecord(classic('kirroyale'), seed));
    for (const st of steps.slice(0, -1)) {
      await pass(s, A.you, 14);
      expect((await A5.w.bar({ k: 'step', st })).ok).toBe(true);
    }
    await s.room((o) => void ((o.craft as unknown as { hooks: { db: () => Promise<null> } }).hooks.db = async () => Promise.reject(new Error('D1 is down'))));
    await pass(s, A.you, 5);
    const r = await A5.w.bar({ k: 'step', st: steps.at(-1)! });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('お返しします');
    expect(await s.company((c) => c.state.money)).toBe(940_000);
    // 棚を開けられない間は、始められない（引かれない）
    expect((await A5.w.bar({ k: 'craft' })).ok).toBe(false);
    expect(await s.company((c) => c.state.money)).toBe(940_000);
  });

  it('お金が足りなければ始まらない', async () => {
    const s = await setup(BAR.price - 1);
    const A = await enter(s.a, s.id);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    expect((await A.w.bar({ k: 'craft' })).reason).toContain('お金が足りません');
    expect(await s.raw((st) => st.get(`craft:${A.you}`))).toBeUndefined();
    expect(await s.company((c) => c.state.money)).toBe(BAR.price - 1);
  });
});

describe('他人の作品', () => {
  it('3 万円で頼むと 3,000 円が作者へ（作者が作品を開いたときに一度だけ）。★ は飲んだ人だけ。配合の量は見えない', async () => {
    const s = await setup();
    const A = await enter(s.a, s.id);
    const B = await enter(s.b, s.id);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    await s.place(B.you, COUNTER.x + 1, COUNTER.z);
    const w = (await make(s, A.w, A.you, 'daiquiri')).bar!.work!;
    const show = await ask(B.w, 'show');
    if (show.v !== 'show') throw new Error();
    const seen = show.items.find((x) => x.w.id === w.id)!;
    expect(seen.w.by).toBe('一号店');
    expect(seen.w.parts.every(([, ml]) => ml === 0)).toBe(true);
    expect(seen.w.sp).toBeUndefined();
    expect(seen.w.me).toBeUndefined();
    const money = (who: 'a' | 'b') => s.companyOf(who, (c) => c.state.money);
    const b0 = await money('b');
    // 飲んでいない作品には付けられない。他人の作品は無料では飲めない・捨てられない
    expect((await B.w.bar({ k: 'star', id: w.id, n: 5 })).ok).toBe(false);
    expect((await B.w.bar({ k: 'taste', id: w.id })).ok).toBe(false);
    expect((await B.w.bar({ k: 'drop', id: w.id })).ok).toBe(false);
    const [p, q] = await Promise.all([B.w.bar({ k: 'buy', id: w.id }), B.w.bar({ k: 'buy', id: w.id })]);
    expect([p.ok, q.ok].filter(Boolean).length).toBe(1);
    expect((p.ok ? p : q).bar!.drink!.look).toBe(w.look);
    expect(await money('b')).toBe(b0 - BAR.price);
    expect((await B.w.bar({ k: 'star', id: w.id, n: 5 })).bar!.st).toEqual([5, 1]);
    // 付け直しは、人数が増えない
    expect((await B.w.bar({ k: 'star', id: w.id, n: 4 })).bar!.st).toEqual([4, 1]);
    expect(await money('a')).toBe(970_000);
    const inv = await ask(A.w, 'inv');
    if (inv.v !== 'inv') throw new Error();
    expect(inv.paid).toBe(BAR_WORK.royalty);
    expect(inv.orders).toBe(1);
    expect((await A.w.next('money')).money).toBe(973_000);
    const again = await ask(A.w, 'inv');
    if (again.v !== 'inv') throw new Error();
    expect(again.paid).toBeUndefined();
    expect(again.orders).toBe(1);
    expect(await money('a')).toBe(973_000);
    // 自分の作品を「頼む」と、無料の試飲になる
    expect((await A.w.bar({ k: 'buy', id: w.id })).ok).toBe(true);
    expect(await money('a')).toBe(973_000);
    // 世界の順位。制作者・制作数も
    for (const v of ['all', 'week', 'month'] as const) {
      const r = await ask(B.w, v);
      if (r.v !== v) throw new Error();
      expect((r.rows as { w: BarWork }[]).some((x) => x.w.id === w.id), v).toBe(true);
    }
    const mk = await ask(A.w, 'made');
    if (mk.v !== 'made') throw new Error();
    expect(mk.rows.find((x) => x.me)!.made).toBe(1);
    // 捨てても、順位と展示には残る
    expect((await A.w.bar({ k: 'drop', id: w.id })).ok).toBe(true);
    const gone = await ask(A.w, 'inv');
    if (gone.v !== 'inv') throw new Error();
    expect(gone.works).toEqual([]);
    expect(gone.made).toBe(1);
    const all = await ask(A.w, 'all');
    if (all.v !== 'all') throw new Error();
    expect(all.rows.some((x) => x.w.id === w.id)).toBe(true);
    expect((await A.w.bar({ k: 'drop', id: w.id })).ok).toBe(false);
  });

  it('形のおかしい操作は捨てる', () => {
    const ok = (op: unknown) => parseUgMsg({ t: 'bar', rid: 'r1', op });
    const id = newWorkId(Date.now());
    expect(ok({ k: 'taste', id })).not.toBeNull();
    expect(ok({ k: 'craft' })).not.toBeNull();
    for (const op of [{ k: 'taste' }, { k: 'buy', id: "x'; DROP TABLE" }, { k: 'star', id, n: 6 }, { k: 'star', id, n: 0 }, { k: 'star', id, n: 2.5 }, { k: 'step' }, { k: 'step', st: { s: 'score', total: 100 } }, { k: 'win' }]) expect(ok(op), JSON.stringify(op)).toBeNull();
    expect(parseUgMsg({ t: 'menu', q: 'bar', v: 'inv' })).toEqual({ t: 'menu', q: 'bar', v: 'inv' });
    for (const v of ['toString', '', null, 'year']) expect(parseUgMsg({ t: 'menu', q: 'bar', v })).toBeNull();
  });
});

describe('作品の棚（D1）', () => {
  beforeAll(() => applyMigrations(db()));
  const at0 = Date.UTC(2031, 4, 14, 3); // ほかの試験と混ざらない、未来の週
  let n = 0;
  const put = async (maker: string, s: number, at: number, by = maker) => {
    const { work } = makeWork(newWorkId(at + n++), by, perfectRecord(BAR_CLASSICS[n % 30]!, n), at);
    const w = { ...work, s };
    return { w, best: await writeWork(db(), w, maker, 'm1', at) };
  };

  it('順位は 1 人 1 作品（いちばん良い物）。同じ点は先に作ったほうが上。週と月は日本時間で分かれる', async () => {
    const [a, b, c] = ['rk-a', 'rk-b', 'rk-c'];
    const a1 = await put(a!, 91.5, at0);
    expect(a1.best).toEqual(['all', 'week', 'month']);
    expect((await put(a!, 80, at0 + 1000)).best).toEqual([]);
    const b1 = await put(b!, 91.5, at0 + 2000);
    const a2 = await put(a!, 95.25, at0 + 3000);
    expect(a2.best).toEqual(['all', 'week', 'month']);
    const c1 = await put(c!, 91.5, at0 + 4000);
    const week = await readBoard(db(), 'week', at0 + 5000);
    if (week.kind !== 'work') throw new Error();
    const rows = boardRows(week, b!);
    expect(rows.map((x) => [x.rank, x.w.id])).toEqual([[1, a2.w.id], [2, b1.w.id], [3, c1.w.id]]);
    expect(rows.map((x) => !!x.w.me)).toEqual([false, true, false]);
    expect(await readMyRank(db(), week, c!)).toMatchObject({ rank: 3, w: { id: c1.w.id, me: true } });
    expect(await readMyRank(db(), week, 'だれか')).toBeNull();
    // 日曜の 23:59（日本時間）と月曜の 0:00 で週が分かれる（2031-05-19 が月曜）
    const mon = Date.UTC(2031, 4, 18, 15);
    await put('rk-d', 99, mon - 1);
    const d2 = await put('rk-d', 60, mon);
    expect(d2.best).toEqual(['week']);
    const next = await readBoard(db(), 'week', mon);
    if (next.kind !== 'work') throw new Error();
    expect(next.rows.map((x) => x.w.id)).toEqual([d2.w.id]);
    // 同じ作品をもう一度書いても（答えが届かずやり直した）、数は増えない
    const before = (await readInventory(db(), a!)).made;
    await writeWork(db(), a2.w, a!, 'm1', at0);
    expect((await readInventory(db(), a!)).made).toBe(before);
  });

  it('制作数と制作者（いちばん良い 5 作品の合計）の順位。同じ値は同じ順位', async () => {
    for (let i = 0; i < 7; i++) await put('mk-a', 60 + i, at0 + 10_000 + i);
    for (const s of [99, 98, 97]) await put('mk-b', s, at0 + 20_000);
    const maker = await readBoard(db(), 'maker', at0);
    if (maker.kind !== 'maker') throw new Error();
    const rows = makerRows(maker, 'mk-b');
    const a = rows.find((x) => x.by === 'mk-a')!;
    const b = rows.find((x) => x.by === 'mk-b')!;
    expect(a.v).toBe(66 + 65 + 64 + 63 + 62);
    expect(a.top).toBe(66);
    expect(b).toMatchObject({ v: 294, me: true, made: 3 });
    expect(a.rank).toBeLessThan(b.rank);
    const made = await readBoard(db(), 'made', at0);
    if (made.kind !== 'maker') throw new Error();
    expect(makerRows(made, '')[0]).toMatchObject({ by: 'mk-a', v: 7, rank: 1 });
    expect(await readMyRank(db(), made, 'mk-b')).toMatchObject({ v: 3, me: true });
  });

  it('捨てる: 順位にない作品は消え、載っている作品は残る。他人の作品は捨てられない。順位から外れたら片付く', async () => {
    const lo = await put('dr-a', 50, at0);
    const hi = await put('dr-a', 70, at0 + 1);
    const lo2 = await put('dr-a', 40, at0 + 2);
    await rateWork(db(), lo2.w.id, 'x', 5);
    expect(await dropWork(db(), lo2.w.id, 'dr-b')).toBe(false);
    expect(await dropWork(db(), lo2.w.id, 'dr-a')).toBe(true);
    expect(await readWork(db(), lo2.w.id)).toBeNull();
    expect((await db().prepare('SELECT COUNT(*) AS n FROM bar_reviews WHERE work = ?').bind(lo2.w.id).first<{ n: number }>())!.n).toBe(0);
    await rateWork(db(), hi.w.id, 'x', 4);
    expect(await dropWork(db(), hi.w.id, 'dr-a')).toBe(true);
    expect((await readInventory(db(), 'dr-a')).works.map((x) => x.w.id)).toEqual([lo.w.id]);
    expect(await readWork(db(), hi.w.id)).not.toBeNull();
    // もっと良い作品ができて順位から外れた → 捨てた作品は片付く
    await put('dr-a', 80, at0 + 3);
    await tidyWorks(db(), 'dr-a', at0);
    expect(await readWork(db(), hi.w.id)).toBeNull();
    expect((await db().prepare('SELECT COUNT(*) AS n FROM bar_reviews WHERE work = ?').bind(hi.w.id).first<{ n: number }>())!.n).toBe(0);
    expect(await readWork(db(), lo.w.id)).not.toBeNull();
    // 2 つ前より古い週の順位は消える。世界の順位は残る
    await tidyWorks(db(), 'dr-a', at0 + 40 * 86_400_000);
    const left = await db().prepare("SELECT scope FROM bar_best WHERE maker = 'dr-a'").all<{ scope: string }>();
    expect(left.results.map((x) => x.scope).sort()).toEqual(['M2031-05', 'T']);
  });

  it('展示: 世界・週間の上位・高評価・新着・気まぐれから 8 つ。同じ作品は 1 度だけ', async () => {
    const made = [];
    for (let i = 0; i < 14; i++) made.push(await put(`sh-${i}`, 70 + i, at0 + 50_000 + i));
    await rateWork(db(), made[3]!.w.id, 'v1', 5);
    for (const v of ['v1', 'v2', 'v3']) await rateWork(db(), made[5]!.w.id, v, 5);
    const l = await readShow(db(), at0 + 60_000, 0.99999);
    expect(l.length).toBe(BAR_WORK.show);
    expect(new Set(l.map((x) => x.w.w.id)).size).toBe(l.length);
    // どの枠からも出ている（世界と週間の上位が同じ作品なら、週間は次の順位の作品になる）
    expect(l.filter((x) => x.tag === 'top').length).toBe(2);
    for (const t of ['week', 'fame', 'new'] as const) expect(l.some((x) => x.tag === t), t).toBe(true);
    expect(l.filter((x) => x.tag === 'top').map((x) => x.rank)).toEqual([1, 2]);
    // ★5 が 1 人より、★5 が 3 人のほうが上
    expect(l.find((x) => x.tag === 'fame')!.w.w.id).toBe(made[5]!.w.id);
  });

  it('作者の取り分: 途中で止まっても、二重に払わず・払い忘れない', async () => {
    const x = await put('ry-a', 75, at0);
    const stored = (await readWork(db(), x.w.id))!;
    for (let i = 0; i < 3; i++) await countOrder(db(), stored);
    expect((await readWork(db(), x.w.id))!.w.or).toBe(3);
    // 同じ鍵なら一度だけ払う市場のまねをする
    const paid = new Map<string, number>();
    let crash = true;
    const pay = async (yen: number, key: string) => {
      if (!paid.has(key)) paid.set(key, yen);
      if (crash) throw new Error('stopped after paying');
      return true;
    };
    await expect(claimRoyalty(db(), 'ry-a', 'm1', pay)).rejects.toThrow();
    // 止まっている間にもう 2 杯
    await countOrder(db(), stored);
    await countOrder(db(), stored);
    crash = false;
    await claimRoyalty(db(), 'ry-a', 'm1', pay);
    await claimRoyalty(db(), 'ry-a', 'm1', pay);
    expect(await claimRoyalty(db(), 'ry-a', 'm1', pay)).toEqual({ yen: 0, orders: 5 });
    expect([...paid.values()].reduce((a, b) => a + b, 0)).toBe(5 * BAR_WORK.royalty);
    // ほかの市場では受け取れない
    expect(await claimRoyalty(db(), 'ry-a', 'm2', pay)).toEqual({ yen: 0, orders: 0 });
  });

  it('工程を残せなかったら、なかったことにする。同じ工程をすぐ送り直しても受け付ける', async () => {
    const store = new Map<string, unknown>();
    let broken = false;
    const c = new UgCraft({
      money: async () => ({ ok: true, money: 1 }),
      db: async () => db(),
      marketId: () => 'm1',
      storage: {
        get: async (k) => store.get(k) as never,
        put: async (k, v) => {
          if (broken) throw new Error('storage is down');
          store.set(k, structuredClone(v));
        },
        delete: async (k) => store.delete(k),
      },
    });
    let now = at0;
    const st = (await c.start('sv-a', 'あ', [0, 0, 0], 'k', () => now)).bar!.craft!;
    const steps = stepsOf(perfectRecord(classic('negroni'), st.seed));
    now += 1000;
    expect((await c.step('sv-a', steps[0]!, () => now)).ok).toBe(true);
    now += 14_000;
    broken = true;
    expect((await c.step('sv-a', steps[1]!, () => now)).reason).toContain('もう一度');
    broken = false;
    now += 300;
    expect((await c.step('sv-a', steps[1]!, () => now)).ok).toBe(true);
    expect((store.get('craft:sv-a') as { steps: CraftStep[] }).steps.map((x) => x.s)).toEqual(['mat', 'pour']);
  });

  it('50 作品あると始められない。同じ名前は付かない', async () => {
    const money: number[] = [];
    const store = new Map<string, unknown>();
    const c = new UgCraft({
      money: async (_p, d) => (money.push(d), { ok: true, money: 1 }),
      db: async () => db(),
      marketId: () => 'm1',
      storage: { get: async (k) => store.get(k) as never, put: async (k, v) => void store.set(k, v), delete: async (k) => store.delete(k) },
    });
    for (let i = 0; i < BAR_WORK.keep; i++) await put('fu-a', 50, at0 + i);
    const r = await c.start('fu-a', 'あ', [0, 0, 0], 'k', () => at0);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('50 個');
    expect(money).toEqual([]);
    const rec = perfectRecord(classic('mojito'), 5);
    const one = makeWork('a'.repeat(15), 'x', rec, at0).work;
    const two = makeWork('b'.repeat(15), 'x', rec, at0, new Set([one.en])).work;
    expect(two.en).not.toBe(one.en);
  });
});
