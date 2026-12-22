// 共通市場（MarketRoom Durable Object と API。docs/MARKET_RANKING_PLAN.md）。
import { addDays, applyAction, autoPlayDay, canonicalJson, checksum, jstDateKey, jstMidnight, makeCtx, step, type GameState } from '@jiro/core';
import { runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { MarketRoom } from '../src/market';
import { BASE, callJson, freshIp, newPlayer, settleMarketSync, type TestPlayer } from './helpers';

function stub(id: string) {
  return env.MARKETS.get(env.MARKETS.idFromName(id));
}
const inMarket = <R>(id: string, fn: (m: MarketRoom) => R | Promise<R>) => runInDurableObject(stub(id), (x: MarketRoom) => fn(x));

async function create(p: TestPlayer, companyName = '一号店', settings?: Record<string, unknown>) {
  const r = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: p.token, body: { name: '友達の市場', companyName, settings } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}

type View = {
  day: number;
  code: string;
  joined: boolean;
  today: string;
  leaderDay: number;
  commonMarketDate: number;
  settings: { maxCompanies: number; aiFill: boolean; entry: string; endsAt: number | null };
  companies: { name: string; kind: string; mine: boolean; share: number; lastDay: number; status: string }[];
  mine: { companyId: string; state: GameState; progress: { stateVersion: number; lastProcessedGameDate: number; manualProgressDays: number } } | null;
  clock: { serverNow: number; nextMidnight: number; nextSyncAt: number | null; syncPending: boolean };
  pendingPeriods: string[];
};
type Ticket = { token: string; gameDate: number; periodId: string; demand: Record<string, number>; resumed: boolean };
type Commit = { ok: boolean; code?: string; reject?: string[]; flags?: string[]; duplicate?: boolean; gameDate?: number; stateVersion?: number };

const view = (p: TestPlayer, id: string) => callJson<View>(`/api/v1/market/${id}`, { token: p.token });
let seq = 0;
const newToken = () => `tok-${Date.now().toString(36)}-${++seq}`;

/** 端末の代わりに1日を営業して送る（日の始め → 店長の営業で1日 → 確定） */
async function playDay(p: TestPlayer, id: string, tamper?: (s: GameState) => void) {
  const v = await view(p, id);
  const token = newToken();
  const st = await callJson<{ ok: boolean; ticket: Ticket }>(`/api/v1/market/${id}/day/start`, { token: p.token, body: { token, baseVersion: v.body.mine!.progress.stateVersion } });
  expect(st.status, JSON.stringify(st.body)).toBe(200);
  const s = v.body.mine!.state;
  autoPlayDay(s, st.body.ticket.gameDate, st.body.ticket.demand, { allowLoan: false });
  tamper?.(s);
  const c = await callJson<Commit>(`/api/v1/market/${id}/day/commit`, { token: p.token, body: { token, state: s } });
  return { ticket: st.body.ticket, commit: c };
}

/** Durable Object の時計を、今から見た JST の時刻に合わせる（dayOffset 日後の h 時 m 分） */
async function setClock(id: string, dayOffset: number, h: number, min = 0) {
  const today = jstDateKey(Date.now());
  const target = jstMidnight(addDays(today, dayOffset)) + h * 3_600_000 + min * 60_000;
  await inMarket(id, (x) => {
    x.skewMs = target - Date.now();
  });
  return { today, target };
}

describe('共通市場のサーバー: 作る・参加する', () => {
  it('作った人の企業と AI 5社で始まり、招待コードで友達が入れる（AI が1社撤退する）。D1 に企業と設定を記録する', async () => {
    const a = await newPlayer('アキラ');
    const m = await create(a);
    expect(m.code).toMatch(/^[A-Z2-9]{6}$/);
    const v = await view(a, m.marketId);
    expect(v.status).toBe(200);
    expect(v.body.companies).toHaveLength(6);
    expect(v.body.mine?.state.money).toBe(300_000);
    expect(v.body.mine?.state.phase).toBe('prep');
    expect(v.body.settings.maxCompanies).toBe(6);
    const b = await newPlayer('ベン');
    expect((await view(b, m.marketId)).status).toBe(404);
    const j = await callJson<{ marketId: string; companyId: string }>('/api/v1/market/join', { token: b.token, body: { code: m.code.toLowerCase(), companyName: 'ベン屋' } });
    expect(j.status).toBe(200);
    const v2 = await view(b, m.marketId);
    expect(v2.body.companies.filter((c) => c.kind === 'player').map((c) => c.name).sort()).toEqual(['ベン屋', '一号店']);
    expect(v2.body.companies.filter((c) => c.status === 'active')).toHaveLength(6);
    const rows = await env.DB.prepare('SELECT player_id, name, status FROM market_companies WHERE market_id = ? ORDER BY name').bind(m.marketId).all<{ player_id: string; name: string; status: string }>();
    expect(rows.results.map((r) => r.name)).toEqual(['ベン屋', '一号店']);
    const cm = await env.DB.prepare('SELECT entry, ai_fill, max_companies FROM communities WHERE market_id = ?').bind(m.marketId).first<{ entry: string; ai_fill: number; max_companies: number }>();
    expect(cm).toEqual({ entry: 'grown', ai_fill: 1, max_companies: 6 });
    const list = await callJson<{ markets: { marketId: string }[] }>('/api/v1/markets', { token: b.token });
    expect(list.body.markets.map((x) => x.marketId)).toContain(m.marketId);
    expect((await callJson('/api/v1/market/join', { token: b.token, body: { code: 'ZZZZZZ', companyName: 'x' } })).status).toBe(404);
  });

  it('作る人が設定を決める（AI なし・社数・期間・新規の企業だけ）。範囲外は断る', async () => {
    const a = await newPlayer('設定');
    const m = await create(a, '一号店', { aiFill: false, maxCompanies: 3, periodDays: 30, entry: 'fresh', visibility: 'public' });
    const v = await view(a, m.marketId);
    expect(v.body.companies.map((c) => c.kind)).toEqual(['player']);
    expect(v.body.settings).toMatchObject({ maxCompanies: 3, aiFill: false, entry: 'fresh' });
    expect(v.body.settings.endsAt).toBe(jstMidnight(addDays(jstDateKey(v.body.clock.serverNow), 30)));
    for (const bad of [{ maxCompanies: 26 }, { maxCompanies: 1 }, { periodDays: 45 }, { entry: 'x' }, { aiFill: 'yes' }]) {
      const r = await callJson('/api/v1/market/create', { token: a.token, body: { name: 'x', companyName: 'y', settings: bad } });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('1人が持てる市場の企業は5社まで', async () => {
    const a = await newPlayer('五社');
    const owner = await newPlayer('持ち主');
    const other = await create(owner);
    for (let i = 0; i < 5; i++) await create(a, `店${i}`);
    const r = await callJson<{ error: string }>('/api/v1/market/join', { token: a.token, body: { code: other.code, companyName: '六社目' } });
    expect(r.status).toBe(409);
    expect((r.body as unknown as { code: string }).code).toBe('too_many_companies');
  });
});

describe('共通市場のサーバー: 端末の1日と0時の同期', () => {
  it('日の始めに条件をもらい、日の終わりに送る。送り直しは二度数えない。古い版からは始められない', async () => {
    const a = await newPlayer('一日');
    const m = await create(a);
    const { ticket, commit } = await playDay(a, m.marketId);
    expect(ticket.gameDate).toBe(1);
    expect(commit.body.ok).toBe(true);
    expect(commit.body.gameDate).toBe(1);
    const v = await view(a, m.marketId);
    expect(v.body.mine!.progress.lastProcessedGameDate).toBe(1);
    expect(v.body.mine!.progress.manualProgressDays).toBe(1);
    expect(v.body.leaderDay).toBe(1);
    expect(v.body.pendingPeriods).toEqual([v.body.today]);
    // 同じ token の送り直し
    const again = await callJson<Commit>(`/api/v1/market/${m.marketId}/day/commit`, { token: a.token, body: { token: ticket.token, state: v.body.mine!.state } });
    expect(again.body.duplicate).toBe(true);
    expect((await view(a, m.marketId)).body.mine!.progress.manualProgressDays).toBe(1);
    // 古い版
    const stale = await callJson<{ code: string }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token: newToken(), baseVersion: 1 } });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('stale');
    // 参加していない人
    const b = await newPlayer('よそ者');
    expect((await callJson(`/api/v1/market/${m.marketId}/day/start`, { token: b.token, body: { token: newToken(), baseVersion: 1 } })).status).toBe(404);
  });

  it('前の日から説明できない状態は受け取らず、監査記録に残す', async () => {
    const a = await newPlayer('改ざん');
    const m = await create(a);
    const { commit } = await playDay(a, m.marketId, (s) => {
      s.money += 1_000_000;
    });
    expect(commit.body.ok).toBe(false);
    expect(commit.body.code).toBe('rejected');
    const v = await view(a, m.marketId);
    expect(v.body.mine!.progress.lastProcessedGameDate).toBe(0);
    expect(v.body.mine!.state.money).toBe(300_000);
    // 監査記録（waitUntil のあと）
    let row: { detail: string } | null = null;
    for (let i = 0; i < 20 && !row; i++) {
      row = await env.DB.prepare("SELECT detail FROM audit_log WHERE kind = 'market_day_rejected' AND player_id = ?").bind(a.playerId).first<{ detail: string }>();
      if (!row) await new Promise((r) => setTimeout(r, 20));
    }
    expect(row).not.toBeNull();
    expect(row!.detail).toContain('お金');
  });

  it('0時を過ぎたら、いちばん進んだ企業の日付まで全社をそろえ、期間の集計を D1 に書く（アラーム）', async () => {
    const a = await newPlayer('同期');
    const m = await create(a);
    for (let i = 0; i < 3; i++) expect((await playDay(a, m.marketId)).commit.body.ok).toBe(true);
    const before = await view(a, m.marketId);
    const period = before.body.today;
    expect(before.body.clock.nextSyncAt).toBe(before.body.clock.nextMidnight);
    await setClock(m.marketId, 1, 0, 1);
    expect(await runDurableObjectAlarm(stub(m.marketId))).toBe(true);
    // 同期は小分けで進む（1回の呼び出しで自動営業するのは数社日まで。CPU 時間の上限）
    expect(await settleMarketSync(m.marketId)).toBeGreaterThan(0);
    const v = await view(a, m.marketId);
    expect(v.body.commonMarketDate).toBe(3);
    expect(v.body.companies.filter((c) => c.status === 'active').every((c) => c.lastDay === 3)).toBe(true);
    expect(v.body.pendingPeriods).toEqual([]);
    expect(v.body.clock.syncPending).toBe(false);
    const rows = await env.DB.prepare('SELECT company_id, kind, days, manual_days, auto_days, net_sales FROM company_periods WHERE market_id = ? AND period = ? ORDER BY company_id').bind(m.marketId, period).all<{
      company_id: string;
      kind: string;
      days: number;
      manual_days: number;
      auto_days: number;
      net_sales: number;
    }>();
    expect(rows.results).toHaveLength(6);
    const mine = rows.results.find((r) => r.kind === 'player')!;
    expect(mine.manual_days).toBe(3);
    expect(rows.results.filter((r) => r.kind === 'ai').every((r) => r.auto_days === 3 && r.days === 3 && r.net_sales > 0)).toBe(true);
    const run = await env.DB.prepare('SELECT target_date, auto_days FROM sync_runs WHERE market_id = ? AND period = ?').bind(m.marketId, period).first<{ target_date: number; auto_days: number }>();
    expect(run).toEqual({ target_date: 3, auto_days: 15 });
    // 二重に実行しても進みすぎない
    await runDurableObjectAlarm(stub(m.marketId));
    expect((await view(a, m.marketId)).body.commonMarketDate).toBe(3);
    // 新しい期間はすぐ遊べる
    expect((await playDay(a, m.marketId)).commit.body.ok).toBe(true);
  });

  it('アラームが遅れても、0時のあとの要求で同期を進める（済むまで新しい日は始められない）', async () => {
    const a = await newPlayer('遅れ');
    const m = await create(a);
    await playDay(a, m.marketId);
    await setClock(m.marketId, 1, 0, 5);
    // 最初の要求で同期が始まる（AI 5社の1日分は、小分けの1つより多い）
    const first = await view(a, m.marketId);
    expect(first.body.clock.syncPending).toBe(true);
    expect(first.body.commonMarketDate).toBe(0);
    // 要求のたびに続きを進め、済んだら答えに出る。済んだあとは新しい日を始められる
    let v = first;
    for (let i = 0; i < 20 && v.body.clock.syncPending; i++) v = await view(a, m.marketId);
    expect(v.body.commonMarketDate).toBe(1);
    expect(v.body.clock.syncPending).toBe(false);
    const st = await callJson(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token: newToken(), baseVersion: v.body.mine!.progress.stateVersion } });
    expect(st.status).toBe(200);
  });

  it('同期の小分けの合間に来た日の始め・経営の操作は断る（同期中の競合更新の防止）', async () => {
    const a = await newPlayer('割り込み');
    const m = await create(a);
    for (let i = 0; i < 3; i++) await playDay(a, m.marketId);
    await setClock(m.marketId, 1, 0, 2);
    // AI 5社×3日 = 15社日。最初の要求で小分けの1つだけ進む
    const first = await view(a, m.marketId);
    expect(first.body.clock.syncPending).toBe(true);
    // 小分けの合間（同期の続きを止めた状態）に操作と日の始めを送る。アラームが割り込まないよう Durable Object の中で順に呼ぶ
    const storeId = first.body.mine!.state.company.stores[0]!.id;
    const headers = { 'Content-Type': 'application/json', 'X-Jiro-Player-Id': a.playerId };
    const mid = await inMarket(m.marketId, async (x) => {
      const r = x as unknown as { syncBusy: boolean; fetch(req: Request): Promise<Response>; alarm(): Promise<void>; ctx: DurableObjectState; market: { sync: { status: string } | null } };
      r.syncBusy = true;
      try {
        const act = await r.fetch(new Request('https://market/internal/act', { method: 'POST', headers, body: JSON.stringify({ cid: `cut-${newToken()}`, action: { type: 'setStorePolicy', storeId, policy: { priceMult: 0.9 } } }) }));
        const start = await r.fetch(new Request('https://market/internal/day/start', { method: 'POST', headers, body: JSON.stringify({ token: newToken(), baseVersion: first.body.mine!.progress.stateVersion }) }));
        // 同期を進めている最中に来たアラームは、捨てずにかけ直す（続きが止まらない）
        await r.ctx.storage.deleteAlarm();
        await r.alarm();
        const again = await r.ctx.storage.getAlarm();
        return { status: r.market.sync?.status ?? null, act: (await act.json()) as { ok: boolean; reason?: string }, start: start.status, again };
      } finally {
        r.syncBusy = false;
      }
    });
    expect(mid.status).toBe('syncing');
    expect(mid.act.ok).toBe(false);
    expect(mid.act.reason).toContain('0時の計算中');
    expect(mid.start).toBe(409);
    expect(mid.again).not.toBeNull();
    // 済んだあとは受け付ける。小分けにしても結果は同じ（全社が3日目まで・自動営業 15社日）
    await settleMarketSync(m.marketId);
    const v = await view(a, m.marketId);
    expect(v.body.commonMarketDate).toBe(3);
    const run = await env.DB.prepare('SELECT target_date, auto_days FROM sync_runs WHERE market_id = ?').bind(m.marketId).first<{ target_date: number; auto_days: number }>();
    expect(run).toEqual({ target_date: 3, auto_days: 15 });
  });

  it('0時に営業中の日は、届くまで待って前の期間に数える（30分を過ぎたら無効）', async () => {
    const a = await newPlayer('深夜');
    const m = await create(a);
    const { today } = await setClock(m.marketId, 0, 23, 55);
    const v = await view(a, m.marketId);
    const token = newToken();
    const st = await callJson<{ ticket: Ticket }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token, baseVersion: v.body.mine!.progress.stateVersion } });
    expect(st.body.ticket.periodId).toBe(today);
    // 0時5分: 待っている（新しい日は始められない）
    await setClock(m.marketId, 1, 0, 5);
    await runDurableObjectAlarm(stub(m.marketId));
    const w = await view(a, m.marketId);
    expect(w.body.clock.syncPending).toBe(true);
    expect(w.body.commonMarketDate).toBe(0);
    const alarm = await inMarket(m.marketId, (x) => (x as unknown as { ctx: DurableObjectState }).ctx.storage.getAlarm());
    expect(alarm).toBe(jstMidnight(addDays(today, 1)) + 30 * 60_000);
    // 0時10分に届く → 前の期間に数えて、そのまま同期が終わる
    await setClock(m.marketId, 1, 0, 10);
    const s = v.body.mine!.state;
    autoPlayDay(s, 1, st.body.ticket.demand, { allowLoan: false });
    const c = await callJson<Commit>(`/api/v1/market/${m.marketId}/day/commit`, { token: a.token, body: { token, state: s } });
    expect(c.body.ok).toBe(true);
    await settleMarketSync(m.marketId);
    const done = await view(a, m.marketId);
    expect(done.body.commonMarketDate).toBe(1);
    expect(done.body.clock.syncPending).toBe(false);
    const row = await env.DB.prepare('SELECT manual_days FROM company_periods WHERE market_id = ? AND period = ? AND kind = ?').bind(m.marketId, today, 'player').first<{ manual_days: number }>();
    expect(row?.manual_days).toBe(1);
  });

  it('30分を過ぎても届かない日は無効になり、あとから送っても受け取らない', async () => {
    const a = await newPlayer('寝落ち');
    const m = await create(a);
    await setClock(m.marketId, 0, 23, 50);
    const v = await view(a, m.marketId);
    const token = newToken();
    await callJson(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token, baseVersion: v.body.mine!.progress.stateVersion } });
    await setClock(m.marketId, 1, 0, 31);
    await runDurableObjectAlarm(stub(m.marketId));
    const s = v.body.mine!.state;
    autoPlayDay(s, 1, {}, { allowLoan: false });
    const c = await callJson<Commit>(`/api/v1/market/${m.marketId}/day/commit`, { token: a.token, body: { token, state: s } });
    expect(c.body.ok).toBe(false);
    expect(c.body.code).toBe('no_open_day');
    expect((await view(a, m.marketId)).body.mine!.progress.lastProcessedGameDate).toBe(0);
  });
});

describe('共通市場のサーバー: 操作・保存・移行', () => {
  it('屋号を変えると市場の会社の名前が変わり、0時の同期で D1 の会社とランキングの名前も変わる', async () => {
    const a = await newPlayer('改名');
    const m = await create(a, '旧い名前');
    const r = await callJson<{ ok: boolean }>(`/api/v1/market/${m.marketId}/act`, { token: a.token, body: { cid: `rn-${newToken()}`, action: { type: 'rename', name: '新しい名前' } } });
    expect(r.body.ok).toBe(true);
    const v = await view(a, m.marketId);
    expect(v.body.companies.find((c) => c.mine)!.name).toBe('新しい名前');
    expect(v.body.mine!.state.shopName).toBe('新しい名前');
    await playDay(a, m.marketId);
    await setClock(m.marketId, 1, 0, 1);
    await runDurableObjectAlarm(stub(m.marketId));
    await settleMarketSync(m.marketId);
    const row = await env.DB.prepare('SELECT name FROM market_companies WHERE market_id = ? AND player_id = ?').bind(m.marketId, a.playerId).first<{ name: string }>();
    expect(row!.name).toBe('新しい名前');
    const agg = await env.DB.prepare("SELECT name FROM rank_agg WHERE market_id = ? AND kind = 'player' AND scope_key = 'T'").bind(m.marketId).first<{ name: string }>();
    expect(agg!.name).toBe('新しい名前');
    // 空の名前は受け付けない
    const ng = await callJson<{ ok: boolean }>(`/api/v1/market/${m.marketId}/act`, { token: a.token, body: { cid: `rn-${newToken()}`, action: { type: 'rename', name: '   ' } } });
    expect(ng.body.ok).toBe(false);
  });

  it('経営の操作は市場の規則で検証し、同じ cid の操作は二度適用しない', async () => {
    const a = await newPlayer('操作');
    const m = await create(a);
    const v = await view(a, m.marketId);
    const storeId = v.body.mine!.state.company.stores[0]!.id;
    const act = (cid: string, action: unknown) => callJson<{ ok: boolean; reason?: string; duplicate?: boolean }>(`/api/v1/market/${m.marketId}/act`, { token: a.token, body: { cid, action } });
    expect((await act('c-1', { type: 'setStorePolicy', storeId, policy: { priceMult: 1.1 } })).body.ok).toBe(true);
    expect((await act('c-1', { type: 'setStorePolicy', storeId, policy: { priceMult: 0.9 } })).body.duplicate).toBe(true);
    const after = await view(a, m.marketId);
    expect(after.body.mine!.state.company.stores[0]!.policy.priceMult).toBe(1.1);
    expect(after.body.mine!.progress.stateVersion).toBe(v.body.mine!.progress.stateVersion + 1);
    expect((await act('c-2', { type: 'nextDay' })).body.reason).toContain('市場では使えない');
    expect((await act('c-3', { type: 'setStorePolicy', storeId, policy: { evil: 1 } })).status).toBe(400);
  });

  it('市場の状態は企業ごとに保存され、Durable Object が作り直されても同じ状態で続く', async () => {
    const a = await newPlayer('保存');
    const m = await create(a);
    await playDay(a, m.marketId);
    const before = await inMarket(m.marketId, (x) => canonicalJson(x.market));
    const after = await inMarket(m.marketId, (x) => {
      (x as unknown as { load(): void }).load();
      return canonicalJson(x.market);
    });
    expect(after).toBe(before);
  });

  it('古い形（schema 1。600秒ごとに1日の時計）の市場を読み込むと、企業を消さずに新しい形にする', async () => {
    const a = await newPlayer('移行');
    const m = await create(a);
    // 新しい形の市場の中身から、古い保存の形を作る
    const legacy = await inMarket(m.marketId, (x) => {
      const mk = x.market!;
      const old = {
        schema: 1,
        id: mk.id,
        name: mk.name,
        seed: mk.seed,
        day: 1,
        companies: mk.companies.map((c) => ({ id: c.id, name: c.name, kind: c.kind, ownerId: c.ownerId, strategy: c.strategy, homeArea: c.homeArea, joinedDay: 1, bankruptDay: null, state: { ...c.state, phase: 'closed' }, memory: c.memory })),
        decisions: [],
        history: [],
      };
      const text = JSON.stringify({ market: old, cids: {} });
      const storage = (x as unknown as { ctx: DurableObjectState }).ctx.storage;
      const sql = storage.sql;
      storage.transactionSync(() => {
        sql.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
        sql.exec("INSERT INTO kv (k, v) VALUES ('meta', ?)", JSON.stringify(x.meta));
        sql.exec('DROP TABLE store2');
        sql.exec('CREATE TABLE market_chunks (idx INTEGER PRIMARY KEY, data TEXT NOT NULL)');
        sql.exec('INSERT INTO market_chunks (idx, data) VALUES (0, ?)', text);
        sql.exec("INSERT OR REPLACE INTO kv (k, v) VALUES ('market', ?)", JSON.stringify({ n: 1, sum: checksum(text), length: text.length }));
      });
      (x as unknown as { load(): void }).load();
      return { companies: x.market!.companies.length, schema: x.market!.schema, phase: x.market!.companies[0]!.state.phase };
    });
    expect(legacy).toEqual({ companies: 6, schema: 2, phase: 'prep' });
    const v = await view(a, m.marketId);
    expect(v.status).toBe(200);
    expect(v.body.mine!.state.money).toBe(300_000);
    // 新しい形に書き写してあり、読み直せる（古い表は残す）
    const again = await inMarket(m.marketId, (x) => {
      (x as unknown as { load(): void }).load();
      return x.market!.schema;
    });
    expect(again).toBe(2);
  });
});

describe('共通市場のサーバー: 営業の終わりで送る・途中のセーブ（じろ7 4・5）', () => {
  /** 端末で1日を営業して閉店し、その日の結果を確定する（閉店後の状態） */
  function playToClose(s: GameState, demand: Record<string, number>): void {
    const pid = s.players[0]!.id;
    const ctx = makeCtx();
    s.marketDemand = { ...demand };
    s.tutorial = null;
    expect(applyAction(s, pid, { type: 'openShop' }, ctx).ok).toBe(true);
    for (let t = 0; t < 4000 && s.phase !== 'closed'; t += 0.25) step(s, 0.25, ctx);
    expect(applyAction(s, pid, { type: 'finalizeDay' }, ctx).ok).toBe(true);
  }
  type Cp = { ok: boolean; rev?: number; code?: string; error?: string; meta?: { rev: number; day: number; phase: string }; stateText?: string };

  it('閉店後に結果を確定した日を受け取り、途中のセーブは版・開いている日・チェックサムを確かめて保存し、確定すると使わない', async () => {
    const a = await newPlayer('セーブ');
    const m = await create(a, '途中亭');
    const v = await view(a, m.marketId);
    const token = newToken();
    const st = await callJson<{ ticket: Ticket }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token, baseVersion: v.body.mine!.progress.stateVersion } });
    expect(st.status).toBe(200);
    const base = v.body.mine!.progress.stateVersion;
    const s = v.body.mine!.state;
    // 途中のセーブ（仕込みの時間）
    const text1 = JSON.stringify(s);
    const save = (rev: number, text: string, extra: Record<string, unknown> = {}) =>
      callJson<Cp>(`/api/v1/market/${m.marketId}/checkpoint`, { token: a.token, body: { rev, baseVersion: base, token, sum: checksum(text), stateText: text, ...extra } });
    const r1 = await save(1, text1);
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body.rev).toBe(1);
    // 読み込むと同じ中身
    const g1 = await callJson<Cp>(`/api/v1/market/${m.marketId}/checkpoint`, { token: a.token });
    expect(g1.body.ok).toBe(true);
    expect(g1.body.stateText).toBe(text1);
    expect((await view(a, m.marketId)).body.mine as unknown as { checkpoint: { rev: number } }).toMatchObject({ checkpoint: { rev: 1 } });
    // 古い版・違う日の条件・送るあいだに変わった中身・古い確定の版は受け取らない（前の正しいセーブは残る）
    expect((await save(1, text1)).body.code).toBe('old_rev');
    expect((await save(2, text1, { token: 'tok-other-day' })).body.code).toBe('no_open_day');
    expect((await save(2, text1, { sum: 'bad' })).body.code).toBe('corrupt');
    expect((await save(2, text1, { baseVersion: base - 1 })).body.code).toBe('stale');
    expect((await callJson<Cp>(`/api/v1/market/${m.marketId}/checkpoint`, { token: a.token })).body.stateText).toBe(text1);
    // 営業の途中の状態を保存し直す（2つの場所に交互に書く）
    playToClose(s, st.body.ticket.demand);
    const text2 = JSON.stringify(s);
    expect((await save(2, text2)).body.rev).toBe(2);
    const g2 = await callJson<Cp>(`/api/v1/market/${m.marketId}/checkpoint`, { token: a.token });
    expect(g2.body.meta).toMatchObject({ rev: 2, phase: 'closed' });
    expect(g2.body.stateText).toBe(text2);
    // 営業の終わりで送る（閉店後・確定済み）→ 受け取られ、途中のセーブはもう使わない
    const c = await callJson<Commit & { resultId?: string }>(`/api/v1/market/${m.marketId}/day/commit`, { token: a.token, body: { token, state: s } });
    expect(c.body.ok, JSON.stringify(c.body)).toBe(true);
    expect(c.body.reject ?? []).toEqual([]);
    expect(c.body.resultId).toContain(`:${st.body.ticket.gameDate}`);
    const again = await callJson<Commit>(`/api/v1/market/${m.marketId}/day/commit`, { token: a.token, body: { token, state: s } });
    expect(again.body.duplicate).toBe(true);
    expect((await callJson<Cp>(`/api/v1/market/${m.marketId}/checkpoint`, { token: a.token })).body.ok).toBe(false);
    const after = await view(a, m.marketId);
    expect(after.body.mine!.state.phase).toBe('closed');
    expect(after.body.mine!.progress.manualProgressDays).toBe(1);
    // 次の日は閉店後の状態から始められる
    const st2 = await callJson<{ ticket: Ticket }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token: newToken(), baseVersion: after.body.mine!.progress.stateVersion } });
    expect(st2.status).toBe(200);
    expect(st2.body.ticket.gameDate).toBe(st.body.ticket.gameDate + 1);
  });
});

describe('共通市場: 大きな本文（gzip で圧縮して送る）', () => {
  const GZ = 'application/x-jiro-json-gzip';
  const gzip = async (text: string) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const send = async <T>(path: string, token: string, body: Uint8Array, ct = GZ) => {
    const res = await SELF.fetch(`${BASE}${path}`, { method: 'POST', headers: { 'CF-Connecting-IP': freshIp(), Authorization: `Bearer ${token}`, 'Content-Type': ct }, body });
    return { status: res.status, body: (await res.json()) as T };
  };

  it('日の確定・途中のセーブを gzip で受け取る（圧縮を戻して確かめる）。壊れた圧縮は断る', async () => {
    const a = await newPlayer('圧縮');
    const m = await create(a, '圧縮亭');
    const v = await view(a, m.marketId);
    const token = newToken();
    const st = await callJson<{ ticket: Ticket }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token, baseVersion: v.body.mine!.progress.stateVersion } });
    expect(st.status).toBe(200);
    const s = v.body.mine!.state;
    // 途中のセーブ（gzip）→ 読むと同じ中身
    const text = JSON.stringify(s);
    const cp = await send<{ ok: boolean; rev: number }>(`/api/v1/market/${m.marketId}/checkpoint`, a.token, await gzip(JSON.stringify({ rev: 1, baseVersion: v.body.mine!.progress.stateVersion, token, sum: checksum(text), stateText: text })));
    expect(cp.status, JSON.stringify(cp.body)).toBe(200);
    expect(cp.body.rev).toBe(1);
    const g = await callJson<{ ok: boolean; stateText: string }>(`/api/v1/market/${m.marketId}/checkpoint`, { token: a.token });
    expect(g.body.stateText).toBe(text);
    // 壊れた圧縮・圧縮していない中身を gzip と言って送る → 断る（400。その日は開いたまま）
    const bad = await send<{ code?: string }>(`/api/v1/market/${m.marketId}/day/commit`, a.token, new TextEncoder().encode('{"token":"x"}'));
    expect(bad.status).toBe(400);
    // 日の確定（gzip）→ 受け取る
    autoPlayDay(s, st.body.ticket.gameDate, st.body.ticket.demand, { allowLoan: false });
    const c = await send<Commit>(`/api/v1/market/${m.marketId}/day/commit`, a.token, await gzip(JSON.stringify({ token, state: s })));
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.ok, JSON.stringify(c.body)).toBe(true);
    expect(c.body.reject ?? []).toEqual([]);
    expect((await view(a, m.marketId)).body.mine!.progress.manualProgressDays).toBe(1);
  });

  it('圧縮していない JSON の上限（2MB）を超える会社の状態も、圧縮すれば受け取る', async () => {
    const a = await newPlayer('大会社');
    const m = await create(a, '大会社亭');
    const v = await view(a, m.marketId);
    const token = newToken();
    const st = await callJson<{ ticket: Ticket }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token, baseVersion: v.body.mine!.progress.stateVersion } });
    const s = v.body.mine!.state;
    autoPlayDay(s, st.body.ticket.gameDate, st.body.ticket.demand, { allowLoan: false });
    // 常連の記録で状態を大きくする（店が多い会社の日報の代わり。確かめには影響しない）
    const r0 = s.regulars[0] ?? { id: 'r0', name: '常連さん', traits: {}, appearance: 1, visits: 1, favoriteMenu: 'small', favoriteCall: {}, satisfactionSum: 0.5, lastVisitDay: 0, loyalty: 0.5, rating: 0.5 };
    s.regulars = Array.from({ length: 16000 }, (_, i) => ({ ...(r0 as GameState['regulars'][number]), id: `big${i}`, name: `大きな会社の常連さん${i}号` }));
    const text = JSON.stringify({ token, state: s });
    expect(new TextEncoder().encode(text).length).toBeGreaterThan(2_000_000);
    const body = await gzip(text);
    expect(body.length).toBeLessThan(text.length / 5);
    const c = await send<Commit>(`/api/v1/market/${m.marketId}/day/commit`, a.token, body);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.ok, JSON.stringify(c.body)).toBe(true);
    expect((await view(a, m.marketId)).body.mine!.state.regulars.length).toBe(16000);
  });
});

describe('共通市場: 月間ラーメン大賞（じろ8）', () => {
  it('出品の期間に出品し、投票の期間にほかの会社へ投票。翌月1日に発表して画面に出る', async () => {
    const a = await newPlayer('大賞A');
    const b = await newPlayer('大賞B');
    const m = await create(a, '大賞亭');
    const code = (await view(a, m.marketId)).body.code;
    expect((await callJson('/api/v1/market/join', { token: b.token, body: { code, companyName: '二番亭' } })).status).toBe(200);
    const contest = (p: TestPlayer, op: Record<string, unknown>) => callJson<{ ok: boolean; reason?: string }>(`/api/v1/market/${m.marketId}/contest`, { token: p.token, body: { op } });
    const call = { yasai: 2, ninniku: 1, abura: 1, karame: 0, ichimi: 0 };
    // 今月の5日（出品の期間）
    const today = jstDateKey(Date.now());
    const month = today.slice(0, 7);
    await inMarket(m.marketId, (x) => {
      x.skewMs = jstMidnight(`${month}-05`) + 10 * 3_600_000 - Date.now();
    });
    expect((await contest(a, { kind: 'enter', menuId: 'small', call, comment: '豚が自慢' })).body.ok).toBe(true);
    expect((await contest(b, { kind: 'enter', menuId: 'small', call, comment: 'ヤサイの山' })).body.ok).toBe(true);
    expect((await contest(a, { kind: 'vote', companyId: 'x' })).body.ok).toBe(false);
    expect((await contest(a, { kind: 'nope' })).status).toBe(400);
    const v1 = (await view(a, m.marketId)).body as unknown as { contest: { phase: string; entries: { companyName: string }[]; mine: { comment: string } | null } };
    expect(v1.contest.phase).toBe('entry');
    expect(v1.contest.entries.map((e) => e.companyName)).toEqual(expect.arrayContaining(['大賞亭', '二番亭']));
    expect(v1.contest.mine?.comment).toBe('豚が自慢');
    // 26日（投票の期間）: A は B に入れる。自分には入れられない
    await inMarket(m.marketId, (x) => {
      x.skewMs = jstMidnight(`${month}-26`) + 10 * 3_600_000 - Date.now();
    });
    const mineId = (await view(a, m.marketId)).body.mine!.companyId;
    const otherId = (await view(b, m.marketId)).body.mine!.companyId;
    expect((await contest(a, { kind: 'vote', companyId: mineId })).body.ok).toBe(false);
    expect((await contest(a, { kind: 'vote', companyId: otherId })).body.ok).toBe(true);
    // 翌月1日: 発表（B が大賞）
    const [y, mo] = month.split('-').map(Number) as [number, number];
    const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`;
    await inMarket(m.marketId, (x) => {
      x.skewMs = jstMidnight(next) + 10 * 3_600_000 - Date.now();
    });
    const vb = (await view(b, m.marketId)).body as unknown as { contest: { last: { winnerId: string } | null; awardNow: boolean } };
    expect(vb.contest.last?.winnerId).toBe(otherId);
    expect(vb.contest.awardNow).toBe(true);
  });
});

describe('共通市場: 核ミサイル（じろ8・地下の計画 2026-12-01）', () => {
  it('保管庫の核ミサイルで都道府県を選んで撃つと、その都道府県に店がある会社の画面に撃った会社の名前で警報が出る。持っていなければ撃てない', async () => {
    const a = await newPlayer('撃つ人');
    const b = await newPlayer('狙われる人');
    const m = await create(a, '撃つ亭', { cityCode: '13101' });
    const code = (await view(a, m.marketId)).body.code;
    expect((await callJson('/api/v1/market/join', { token: b.token, body: { code, companyName: '狙われ亭' } })).status).toBe(200);
    const fire = (pref: unknown) => callJson<{ ok: boolean; reason?: string; prefName?: string; missiles?: number }>(`/api/v1/market/${m.marketId}/missile`, { token: a.token, body: { pref } });
    const none = await fire('13');
    expect(none.body.ok).toBe(false);
    expect(none.body.reason).toContain('弾道ミサイルZがありません');
    await inMarket(m.marketId, (x) => {
      const c = x.market!.companies.find((y) => y.kind === 'player' && y.ownerId === a.playerId)!;
      c.state.armory = { doorOpen: false, bombs: [], missiles: 1 };
    });
    const r = await fire('13');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
    expect(r.body.prefName).toBe('東京都');
    expect(r.body.missiles).toBe(0);
    const after = (await view(b, m.marketId)).body as unknown as { strikes: { incoming: { attackerName: string }[]; news: { attackerName: string; prefName: string }[] }; companies: Record<string, unknown>[] };
    expect(after.strikes.incoming[0]?.attackerName).toBe('撃つ亭');
    expect(after.strikes.news[0]).toMatchObject({ attackerName: '撃つ亭', prefName: '東京都' });
    // ほかの会社の店の場所は出さない（店舗の数だけ）
    expect(after.companies.every((c) => typeof c.storeCount === 'number' && !('stores' in c))).toBe(true);
    expect((await callJson(`/api/v1/market/${m.marketId}/missile`, { token: a.token, body: { pref: 13 } })).status).toBe(400);
  });

  it('統合修正 v2.0 WAR-003: 核ミサイル超は地方を選んで撃つ。地方の名前が不正なら 400。保管庫になければ撃てない', async () => {
    const a = await newPlayer('超を撃つ人');
    const b = await newPlayer('神奈川の人');
    const m = await create(a, '超の亭', { cityCode: '13101' });
    const code = (await view(a, m.marketId)).body.code;
    expect((await callJson('/api/v1/market/join', { token: b.token, body: { code, companyName: '神奈川亭' } })).status).toBe(200);
    const fire = (body: unknown) => callJson<{ ok: boolean; reason?: string; prefName?: string; targets?: number; missiles?: number; superNukes?: number }>(`/api/v1/market/${m.marketId}/missile`, { token: a.token, body });
    expect((await fire({ weapon: 'super', region: '火星' })).status).toBe(400);
    expect((await fire({ weapon: 'super', region: 13 })).status).toBe(400);
    expect((await fire({ weapon: 'nuke', pref: '13' })).status).toBe(400);
    const none = await fire({ weapon: 'super', region: '関東' });
    expect(none.body.ok).toBe(false);
    expect(none.body.reason).toContain('核ミサイル超がありません');
    await inMarket(m.marketId, (x) => {
      const c = x.market!.companies.find((y) => y.kind === 'player' && y.ownerId === a.playerId)!;
      c.state.armory = { doorOpen: false, bombs: [], missiles: 1, superNukes: 1 };
      const kb = x.market!.companies.find((y) => y.kind === 'player' && y.ownerId === b.playerId)!;
      kb.state.company.stores[0]!.location = '14100';
    });
    const r = await fire({ weapon: 'super', region: '関東' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ ok: true, prefName: '関東地方', missiles: 1, superNukes: 0 });
    const after = (await view(b, m.marketId)).body as unknown as { strikes: { incoming: { attackerName: string; weapon?: string; prefName: string }[]; news: { weapon?: string; prefName: string }[]; superPrice: number } };
    expect(after.strikes.incoming[0]).toMatchObject({ attackerName: '超の亭', weapon: 'super', prefName: '関東地方' });
    expect(after.strikes.news[0]).toMatchObject({ weapon: 'super', prefName: '関東地方' });
    expect(after.strikes.superPrice).toBe(1_000_000_000_000);
    // 二重には撃てない
    expect((await fire({ weapon: 'super', region: '関東' })).body.ok).toBe(false);
  });
});

