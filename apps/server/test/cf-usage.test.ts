// Cloudflare の無料枠の消費を、本番に近い市場で操作ごとに測る（docs/CLOUDFLARE_OPTIMIZATION_PLAN.md）。
// 本番（2026-12）: 大きい市場 1 つの Durable Object が 1 日に 10 万行以上を書き、無料枠（アカウント全体で 1 日 10 万行）に毎日届いて、
// 日本時間の 9 時まで市場が止まっていた。操作ごとの書き込み・読み込み行数と、送る大きさを測り、直したあとと比べる
import { autoPlayDay, playerCompany, checksum, addDays, jstDateKey, jstMidnight, takeStore, PROPERTY_CANDIDATES, makeCtx, step, applyAction, type GameState, type MarketState, type MarketCompany } from '@jiro/core';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MARKET_IDENTITY, type MarketRoom } from '../src/market';
import { callJson, newPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Room = {
  rowsWritten: number;
  skewMs: number;
  market: MarketState;
  dirtyCompanies: Set<string>;
  load(): void;
  save(): void;
  now(): number;
  sql: SqlStorage;
  fetch(req: Request): Promise<Response>;
};

/** 部屋の SQL を包んで、読んだ行・書いた行を数える（カーソルを読み終えたあとに数える） */
function meter(room: Room) {
  const real = (room as any).__realSql ?? room.sql;
  (room as any).__realSql = real;
  const curs: SqlStorageCursor<Record<string, SqlStorageValue>>[] = [];
  room.sql = { exec: (q: string, ...a: SqlStorageValue[]) => { const c = real.exec(q, ...a); curs.push(c); return c; } } as unknown as SqlStorage;
  return {
    take() {
      let r = 0;
      let w = 0;
      for (const c of curs) {
        r += c.rowsRead;
        w += c.rowsWritten;
      }
      curs.length = 0;
      return { read: r, written: w };
    },
  };
}

const PLAYER = 'X-Jiro-Player-Id';
const req = (room: Room, path: string, playerId: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') =>
  room.fetch(new Request(`https://market${path}`, { method, headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: playerId }, body: body === undefined ? undefined : JSON.stringify(body) }));

const MANUAL_DAYS = 40;
const DEAD = 100;
/** プレイヤーの会社の店の数（本番の大きい市場: 56・31・21・7・7 店） */
const STORES = 20;

describe('無料枠の消費（本番に近い市場で操作ごとに測る）', () => {
  it('操作ごとの書き込み・読み込み行数と送る大きさ', { timeout: 600_000 }, async () => {
    const a = await newPlayer('計る人');
    const cr = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: a.token, body: { name: '計る市場', companyName: '計る店' } });
    expect(cr.status, JSON.stringify(cr.body)).toBe(201);
    const id = cr.body.marketId;
    const stub = env.MARKETS.get(env.MARKETS.idFromName(id));
    const inRoom = <R>(fn: (r: Room) => R | Promise<R>) => runInDurableObject(stub, (x: MarketRoom) => fn(x as unknown as Room));
    const out: Record<string, unknown> = {};
    let tokSeq = 0;

    /** 端末の代わりに 1 日を営業して送る（行数を測る） */
    const playDay = async (m?: ReturnType<typeof meter>) => {
      return inRoom(async (room) => {
        const v = (await (await req(room, '/internal/view', a.playerId)).json()) as any;
        const token = `tok-${++tokSeq}`;
        m?.take();
        const st = (await (await req(room, '/internal/day/start', a.playerId, { token, baseVersion: v.mine.progress.stateVersion })).json()) as any;
        const startRows = m?.take();
        expect(st.ok, JSON.stringify(st)).toBe(true);
        const s = v.mine.state as GameState;
        autoPlayDay(s, st.ticket.gameDate, st.ticket.demand, { allowLoan: false });
        const body = JSON.stringify({ token: st.ticket.token, state: s });
        const c = (await (await room.fetch(new Request('https://market/internal/day/commit', { method: 'POST', headers: { 'Content-Type': 'application/json', [PLAYER]: a.playerId }, body }))).json()) as any;
        const commitRows = m?.take();
        expect(c.ok, JSON.stringify({ c, st, open: playerCompany(room.market, a.playerId)?.openDay, day: s.day, phase: s.phase })).toBe(true);
        return { startRows, commitRows, bodyChars: body.length };
      });
    };

    // 1) 手で MANUAL_DAYS 日営業する（AI の 5 社は 0 時の同期で自動営業になる）
    for (let i = 0; i < MANUAL_DAYS; i++) await playDay();
    // 1b) 店を増やす（本番の大きい会社に近づける。今の店の中身を写した支店。従業員の id は店ごとに変える）
    await inRoom((room) => {
      const c = playerCompany(room.market, a.playerId)!;
      const s = c.state;
      const base = s.company.stores[0]!;
      const snap = structuredClone(takeStore(s)) as any;
      for (let i = 0; i < STORES - 1; i++) {
        const sn = structuredClone(snap);
        sn.employees = sn.employees.map((e: any) => ({ ...e, id: `${e.id}-s${i}` }));
        s.company.stores.push({ ...structuredClone(base), id: `storex${i}`, name: `支店${i}`, propertyId: PROPERTY_CANDIDATES[i % PROPERTY_CANDIDATES.length]!, openedDay: s.day, managerId: sn.employees[0]?.id ?? null, snapshot: sn });
      }
      // 大きい会社の資金（店を増やしても破産しない）
      s.money += 5_000_000_000;
      c.progress.stateVersion++;
      room.dirtyCompanies.add(c.id);
      room.save();
    });
    for (let i = 0; i < 3; i++) await playDay();
    // 2) 次の日の 0 時 31 分にして同期を最後まで進める（AI 5 社 × MANUAL_DAYS 日の自動営業）
    const next = jstMidnight(addDays(jstDateKey(Date.now()), 1)) + 31 * 60_000;
    const mt = await inRoom((room) => {
      room.skewMs = next - Date.now();
      return meter(room);
    });
    let alarms = 0;
    for (; alarms < 2000; alarms++) {
      const busy = await inRoom((room) => !!room.market.sync && room.market.sync.status !== 'done');
      if (!busy && alarms > 0) break;
      await runDurableObjectAlarm(stub);
    }
    out.sync = await inRoom((room) => ({ alarms, autoDays: room.market.syncLog.at(-1)?.autoDays, ...mt.take() }));

    // 3) 引退した会社を足す（本番の大きい市場は 114 社のうち 108 社が破産・引退）
    await inRoom((room) => {
      const ai = room.market.companies.filter((c) => c.kind === 'ai');
      for (let i = 0; i < DEAD; i++) {
        const src = ai[i % ai.length]!;
        const c: MarketCompany = structuredClone(src);
        c.id = `dead${i}`;
        c.name = `引退${i}`;
        c.kind = 'player';
        c.ownerId = `gone${i}`;
        c.status = 'retired';
        c.bankruptDay = c.progress.lastProcessedGameDate;
        c.openDay = null;
        room.market.companies.push(c);
        room.dirtyCompanies.add(c.id);
      }
      room.save();
    });

    // 4) 大きさ
    out.size = await inRoom((room) => {
      const me = playerCompany(room.market, a.playerId)!;
      const { companies, stocks: _st, intel: _i, sabotage: _s, ...rest } = room.market as any;
      const shell = JSON.stringify({ ...rest, companies: companies.map(({ state: _x, ...r }: any) => r) });
      const states = room.market.companies.map((c) => JSON.stringify(c.state).length);
      const cnt = (q: string) => (((room as any).__realSql as SqlStorage).exec(q).toArray()[0] as { n: number }).n;
      return {
        companies: room.market.companies.length,
        myStateKB: Math.round(JSON.stringify(me.state).length / 1024),
        shellKB: Math.round(shell.length / 1024),
        allStatesKB: Math.round(states.reduce((x, y) => x + y, 0) / 1024),
        rows: cnt('SELECT COUNT(*) AS n FROM store2'),
        maxRowKB: Math.round(cnt('SELECT MAX(LENGTH(CAST(d AS BLOB))) AS n FROM store2') / 1024),
      };
    });

    // 5) 冷えた読み込み（Durable Object が起き直すたび）
    out.coldLoad = await inRoom((room) => {
      const m = meter(room);
      room.load();
      return m.take();
    });

    // 6) 市場の画面の様子（20 秒ごと）
    out.view = await inRoom(async (room) => {
      const m = meter(room);
      const res = await req(room, '/internal/view', a.playerId);
      const text = await res.text();
      const v = JSON.parse(text);
      const first = m.take();
      await (await req(room, '/internal/view', a.playerId)).text();
      const second = m.take();
      // 会社の状態が変わっていなければ省く（C1）
      const same = await (await req(room, `/internal/view?have=${v.mine.stateTag}`, a.playerId)).text();
      return {
        first,
        second,
        same: m.take(),
        KB: Math.round(text.length / 1024),
        sameKB: Math.round(same.length / 1024),
        sameHasState: 'state' in JSON.parse(same).mine,
        mineStateKB: Math.round(JSON.stringify(v.mine.state).length / 1024),
      };
    });

    // 7) 手で 1 日（日の始め・確定）。3 日分の平均
    const mm = await inRoom((room) => meter(room));
    const days = [];
    for (let i = 0; i < 3; i++) days.push(await playDay(mm));
    out.manualDay = days;

    // 8) 途中のセーブ（2 分ごと）。日を始めて、2 回セーブしてから確定する
    out.checkpoint = await inRoom(async (room) => {
      const m = meter(room);
      const v = (await (await req(room, '/internal/view', a.playerId)).json()) as any;
      const token = `tok-${++tokSeq}`;
      const st0 = (await (await req(room, '/internal/day/start', a.playerId, { token, baseVersion: v.mine.progress.stateVersion })).json()) as any;
      m.take();
      const s = v.mine.state as GameState;
      s.day = st0.ticket.gameDate;
      s.marketDemand = { ...st0.ticket.demand };
      const ctx = makeCtx();
      const res = [];
      // 途中のセーブは、営業を進めた状態（端末は 2 分ごとに営業中の状態を送る。その間に客・在庫・時刻が変わる）
      for (let rev = 1; rev <= 3; rev++) {
        for (let i = 0; i < 1200; i++) {
          step(s, 0.1, ctx);
          if (s.phase === 'prep' && i === 300) applyAction(s, 'p1', { type: 'openShop' }, ctx);
        }
        const stateText = JSON.stringify(s);
        const r = (await (await req(room, '/internal/checkpoint', a.playerId, { rev, baseVersion: v.mine.progress.stateVersion, token: st0.ticket.token, sum: checksum(stateText), stateText })).json()) as any;
        expect(r.ok, JSON.stringify(r)).toBe(true);
        res.push({ ...m.take(), KB: Math.round(stateText.length / 1024), phase: s.phase });
      }
      return res;
    });

    // 開いたままの日（途中のセーブで始めた日）を閉じる（営業中は賭けられない）
    await playDay();

    // 9) 地下の札の延長・カジノのお金（賭け・配当）
    out.underground = await inRoom(async (room) => {
      const c = playerCompany(room.market, a.playerId)!;
      const m = meter(room);
      c.underground = { until: room.now() + 60_000 };
      room.dirtyCompanies.add(c.id);
      room.save();
      m.take();
      await req(room, '/internal/underground/renew', 'underground', { companyIds: [c.id] });
      const renew = m.take();
      const bet = await (await req(room, '/internal/underground/money', 'underground', { ownerId: a.playerId, delta: -1000, key: 'cf:1', memo: '賭け' })).json();
      const betRows = m.take();
      expect((bet as any).ok, JSON.stringify(bet)).toBe(true);
      await req(room, '/internal/underground/money', 'underground', { ownerId: a.playerId, delta: 2000, key: 'cf:2', memo: '配当' });
      const winRows = m.take();
      c.underground = null;
      room.dirtyCompanies.add(c.id);
      room.save();
      m.take();
      return { renew, bet: betRows, win: winRows, ok: (bet as any).ok };
    });

    // 10) 届け物の見回り（60 秒ごと）
    out.inbox = await inRoom(async (room) => {
      const m = meter(room);
      await req(room, '/internal/credit/inbox?since=0', a.playerId);
      return m.take();
    });

    // 11) もう 1 人（b）が入って 10 日先へ進み、0 時の同期で a の大きい会社（20 店）と AI を自動営業する（引退した 100 社がいる状態で）
    const b = await newPlayer('先へ進む人');
    const j = await callJson('/api/v1/market/join', { token: b.token, body: { code: cr.body.code, companyName: '先の店' } });
    expect(j.status, JSON.stringify(j.body)).toBe(200);
    const lead = await inRoom((room) => playerCompany(room.market, a.playerId)!.progress.lastProcessedGameDate);
    const playB = () =>
      inRoom(async (room) => {
        const v = (await (await req(room, '/internal/view', b.playerId)).json()) as any;
        const st = (await (await req(room, '/internal/day/start', b.playerId, { token: `tb-${++tokSeq}`, baseVersion: v.mine.progress.stateVersion })).json()) as any;
        expect(st.ok, JSON.stringify(st)).toBe(true);
        const s = v.mine.state as GameState;
        autoPlayDay(s, st.ticket.gameDate, st.ticket.demand, { allowLoan: false });
        const c = (await (await req(room, '/internal/day/commit', b.playerId, { token: st.ticket.token, state: s })).json()) as any;
        expect(c.ok, JSON.stringify(c)).toBe(true);
        return st.ticket.gameDate as number;
      });
    let bDay = 0;
    while (bDay < lead + 10) bDay = await playB();
    const next2 = jstMidnight(addDays(jstDateKey(next), 1)) + 31 * 60_000;
    const mt2 = await inRoom((room) => {
      room.skewMs = next2 - Date.now();
      return meter(room);
    });
    let alarms2 = 0;
    for (; alarms2 < 2000; alarms2++) {
      const busy = await inRoom((room) => !!room.market.sync && room.market.sync.status !== 'done');
      if (!busy && alarms2 > 0) break;
      await runDurableObjectAlarm(stub);
    }
    out.sync2 = await inRoom((room) => ({ alarms: alarms2, autoDays: room.market.syncLog.at(-1)?.autoDays, aDay: playerCompany(room.market, a.playerId)!.progress.lastProcessedGameDate, bDay, ...mt2.take() }));
    // 0 時の計算の途中は版が変わった会社だけを保存する: 読み直しても全社の状態が同じ（書き漏れがない）
    const [mem, disk] = await inRoom((room) => {
      const states = () => room.market.companies.map((c) => JSON.stringify(c.state));
      const before = states();
      room.load();
      return [before, states()];
    });
    expect(disk.findIndex((x, i) => x !== mem[i])).toBe(-1);
    console.log('CF_USAGE ' + JSON.stringify(out));

    // 上限（2026-12-22 の実測に少し余裕を足した。増えたら、書かなくてよい行を書いている）
    const o = out as any;
    const max = (what: string, n: number, lim: number) => expect(n, `${what} の書き込み行数`).toBeLessThanOrEqual(lim);
    for (const d of o.manualDay) {
      max('日の始め', d.startRows.written, 2);
      max('日の確定', d.commitRows.written, 6);
    }
    for (const c of o.checkpoint) max('途中のセーブ', c.written, 4);
    max('地下の札の延長', o.underground.renew.written, 1);
    max('カジノの賭け', o.underground.bet.written, 4);
    max('カジノの配当', o.underground.win.written, 4);
    max('市場の画面の様子', o.view.second.written, 0);
    max('市場の画面の様子（会社の状態が同じ）', o.view.same.written, 0);
    expect(o.view.sameHasState).toBe(false);
    expect(o.view.sameKB, '会社の状態が同じときの市場の画面の様子（KB）').toBeLessThanOrEqual(120);
    max('届け物の見回り', o.inbox.written, 0);
    max('0時の計算（AI 5 社・43 日）', o.sync.written, 200);
    max('0時の計算（20 店の会社を含む）', o.sync2.written, 240);
    expect(o.coldLoad.read, '起き直しの読み込み行数').toBeLessThanOrEqual(500);
    expect(o.size.maxRowKB, '1 行の大きさ（上限 2MB）').toBeLessThan(1900);
  });
});
