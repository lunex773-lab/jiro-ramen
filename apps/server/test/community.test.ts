// コミュニティ（公開の一覧・育てた会社の持ち込み・引退・大会の称号）のサーバー（仕様書 6.2・12章 16。オーナーの判断 15〜18）
import { addDays, autoPlayDay, jstDateKey, jstMidnight, type GameState } from '@jiro/core';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { MarketRoom } from '../src/market';
import { grantEndedCommunities } from '../src/rank-store';
import { callJson, newPlayer, settleMarketSync, type TestPlayer } from './helpers';

const stub = (id: string) => env.MARKETS.get(env.MARKETS.idFromName(id));
const inMarket = <R>(id: string, fn: (m: MarketRoom) => R | Promise<R>) => runInDurableObject(stub(id), (x: MarketRoom) => fn(x));

type View = {
  commonMarketDate: number;
  settings: { entry: string; endsAt: number | null };
  ended?: boolean;
  myStatus: string | null;
  companies: { name: string; kind: string; mine: boolean; status: string }[];
  mine: { companyId: string; state: GameState; progress: { stateVersion: number; lastProcessedGameDate: number } } | null;
};
type Ticket = { token: string; gameDate: number; demand: Record<string, number> };

async function create(p: TestPlayer, companyName: string, settings?: Record<string, unknown>) {
  const r = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: p.token, body: { name: `${companyName}の市場`, companyName, settings } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
const view = (p: TestPlayer, id: string) => callJson<View>(`/api/v1/market/${id}`, { token: p.token });
let seq = 0;

async function playDay(p: TestPlayer, id: string) {
  const v = await view(p, id);
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  const token = `cm-${Date.now().toString(36)}-${++seq}`;
  const st = await callJson<{ ticket: Ticket }>(`/api/v1/market/${id}/day/start`, { token: p.token, body: { token, baseVersion: v.body.mine!.progress.stateVersion } });
  expect(st.status, JSON.stringify(st.body)).toBe(200);
  const s = v.body.mine!.state;
  autoPlayDay(s, st.body.ticket.gameDate, st.body.ticket.demand, { allowLoan: false });
  const c = await callJson<{ ok: boolean }>(`/api/v1/market/${id}/day/commit`, { token: p.token, body: { token, state: s } });
  expect(c.body.ok, JSON.stringify(c.body)).toBe(true);
  return st.body.ticket;
}

/** Durable Object の時計を、今から見た JST の dayOffset 日後の h 時 m 分にする */
async function setClock(id: string, dayOffset: number, h: number, min = 0) {
  const target = jstMidnight(addDays(jstDateKey(Date.now()), dayOffset)) + h * 3_600_000 + min * 60_000;
  await inMarket(id, (x) => {
    x.skewMs = target - Date.now();
  });
}

const code = (r: { body: unknown }) => (r.body as { code?: string }).code;

describe('公開のコミュニティ（判断 18）', () => {
  it('一覧から誰でも招待コードなしで入れる。非公開・終わった市場は一覧に出ず、id では入れない', async () => {
    const a = await newPlayer('公開主');
    const pub = await create(a, '公開店', { visibility: 'public', periodDays: 30, maxCompanies: 4 });
    const priv = await create(a, '内緒店');
    const b = await newPlayer('通りすがり');
    const list = await callJson<{ communities: { marketId: string; name: string; players: number; maxCompanies: number; endsAt: number | null; entry: string }[] }>('/api/v1/communities', { token: b.token });
    expect(list.status).toBe(200);
    const row = list.body.communities.find((x) => x.marketId === pub.marketId);
    expect(row).toMatchObject({ players: 1, maxCompanies: 4, entry: 'grown' });
    expect(row!.endsAt).not.toBeNull();
    expect(list.body.communities.some((x) => x.marketId === priv.marketId)).toBe(false);
    // 非公開は id では入れない（招待コードだけ）
    const ng = await callJson('/api/v1/market/join', { token: b.token, body: { marketId: priv.marketId, companyName: 'のぞき' } });
    expect(ng.status).toBe(404);
    const ok = await callJson<{ marketId: string; companyId: string }>('/api/v1/market/join', { token: b.token, body: { marketId: pub.marketId, companyName: '通りの店' } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await view(b, pub.marketId)).body.mine).not.toBeNull();
    // 競争期間が終わった市場は一覧から消え、入れない
    await env.DB.prepare('UPDATE communities SET ends_at = ? WHERE market_id = ?').bind(Date.now() - 1000, pub.marketId).run();
    const after = await callJson<{ communities: { marketId: string }[] }>('/api/v1/communities', { token: b.token });
    expect(after.body.communities.some((x) => x.marketId === pub.marketId)).toBe(false);
    const c = await newPlayer('遅刻');
    const late = await callJson('/api/v1/market/join', { token: c.token, body: { marketId: pub.marketId, companyName: '遅い店' } });
    expect(late.status).toBe(409);
    expect(code(late)).toBe('market_ended');
  });
});

describe('育てた会社を別のコミュニティへ（判断 15・16）', () => {
  it('終わった市場の会社を、お金・店をそのままに入る市場の日付に合わせて持っていける。新規の企業だけの市場・終わる前は断る', async () => {
    const a = await newPlayer('育てる人');
    const src = await create(a, '老舗', { periodDays: 30 });
    await playDay(a, src.marketId);
    await playDay(a, src.marketId);
    const b = await newPlayer('迎える人');
    const dst = await create(b, '新天地', { visibility: 'public' });
    const fresh = await create(b, '新人戦', { visibility: 'public', entry: 'fresh' });
    const mine = (await view(a, src.marketId)).body.mine!;
    const bring = { marketId: src.marketId, companyId: mine.companyId };
    // 終わる前は移せない（元の会社はそのまま）
    const early = await callJson('/api/v1/market/join', { token: a.token, body: { marketId: dst.marketId, bring } });
    expect(early.status).toBe(409);
    expect(code(early)).toBe('export_refused');
    expect((await view(a, src.marketId)).body.companies.find((x) => x.mine)!.status).toBe('active');
    // 競争期間を終わらせる（市場の時計を31日後に）
    await setClock(src.marketId, 31, 9);
    expect((await view(a, src.marketId)).body.ended).toBe(true);
    // 新規の企業だけの市場には持っていけない
    const ng = await callJson('/api/v1/market/join', { token: a.token, body: { marketId: fresh.marketId, bring } });
    expect(ng.status).toBe(409);
    expect(code(ng)).toBe('fresh_only');
    // 持っていく
    const before = (await view(a, src.marketId)).body.mine!.state;
    const j = await callJson<{ marketId: string; companyId: string }>('/api/v1/market/join', { token: a.token, body: { marketId: dst.marketId, bring } });
    expect(j.status, JSON.stringify(j.body)).toBe(200);
    const v = await view(a, dst.marketId);
    expect(v.body.mine!.state.money).toBe(before.money);
    expect(v.body.mine!.state.company.stores.length).toBe(before.company.stores.length);
    expect(v.body.mine!.state.day).toBe(v.body.commonMarketDate + 1);
    expect(v.body.mine!.progress.lastProcessedGameDate).toBe(v.body.commonMarketDate);
    expect(v.body.companies.find((x) => x.mine)!.name).toBe('老舗');
    // 元の市場では「移った」（記録は残る）。D1 の状態も同じ。移った会社は数に入らない
    const old = await view(a, src.marketId);
    expect(old.body.myStatus).toBe('moved');
    expect(old.body.mine).toBeNull();
    const rows = await env.DB.prepare('SELECT market_id, status FROM market_companies WHERE player_id = ? ORDER BY created_at').bind(a.playerId).all<{ market_id: string; status: string }>();
    expect(rows.results).toEqual([
      { market_id: src.marketId, status: 'moved' },
      { market_id: dst.marketId, status: 'active' },
    ]);
    // 持っていった会社で、新しい市場の次の日を営業できる
    const t = await playDay(a, dst.marketId);
    expect(t.gameDate).toBe(v.body.commonMarketDate + 1);
    // 同じ会社を二度は持っていけない
    const again = await callJson('/api/v1/market/join', { token: a.token, body: { marketId: fresh.marketId, bring } });
    expect(again.status).toBe(409);
  });

  it('入る市場で受け取れなかったら、元の市場に戻す', async () => {
    const a = await newPlayer('戻る人');
    const src = await create(a, '戻り店', { periodDays: 30 });
    await playDay(a, src.marketId);
    const dst = await create(a, '自分の別の店', { visibility: 'public' });
    await setClock(src.marketId, 31, 9);
    const mine = (await view(a, src.marketId)).body.mine!;
    // もう会社がある市場には入れない → 元に戻る
    const r = await callJson('/api/v1/market/join', { token: a.token, body: { marketId: dst.marketId, bring: { marketId: src.marketId, companyId: mine.companyId } } });
    expect(r.status).toBe(409);
    expect(code(r)).toBe('import_refused');
    expect((await view(a, src.marketId)).body.companies.find((x) => x.mine)!.status).toBe('active');
    const row = await env.DB.prepare('SELECT status FROM market_companies WHERE market_id = ? AND player_id = ?').bind(src.marketId, a.playerId).first<{ status: string }>();
    expect(row!.status).toBe('active');
  });

  it('移す途中で止まった会社（元の市場から出たまま、どこにも入っていない）は、もう一度持っていける', async () => {
    const a = await newPlayer('止まった人');
    const src = await create(a, '途中の店', { periodDays: 30 });
    await playDay(a, src.marketId);
    const b = await newPlayer('受け取る人');
    const dst = await create(b, '受け取る市場', { visibility: 'public' });
    await setClock(src.marketId, 31, 9);
    const mine = (await view(a, src.marketId)).body.mine!;
    // 元の市場から出したところで止まる（無料枠の上限で、入れることも戻すこともできなかった）
    const out = await env.MARKETS.get(env.MARKETS.idFromName(src.marketId)).fetch('https://market/internal/export', { method: 'POST', headers: { 'X-Jiro-Player-Id': a.playerId } });
    expect(out.status).toBe(200);
    await out.text();
    expect((await view(a, src.marketId)).body.mine).toBeNull();
    const j = await callJson('/api/v1/market/join', { token: a.token, body: { marketId: dst.marketId, bring: { marketId: src.marketId, companyId: mine.companyId } } });
    expect(j.status, JSON.stringify(j.body)).toBe(200);
    expect((await view(a, dst.marketId)).body.mine!.state.money).toBe(mine.state.money);
    expect((await view(a, src.marketId)).body.myStatus).toBe('moved');
  });
});

describe('引退と終わったあとの営業（判断 16）', () => {
  it('競争期間中でも自分から抜けられる（じろ2: 引退として抜ける）。記録は残り、新しい会社なら入り直せる', async () => {
    const a = await newPlayer('途中で抜ける人');
    const m = await create(a, '途中の店', { periodDays: 30 });
    await playDay(a, m.marketId);
    const r = await callJson(`/api/v1/market/${m.marketId}/retire`, { token: a.token, body: {} });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = await env.DB.prepare('SELECT status FROM market_companies WHERE market_id = ? AND player_id = ?').bind(m.marketId, a.playerId).first<{ status: string }>();
    expect(row!.status).toBe('retired');
    const v = await callJson<View & { myStatus: string; joined: boolean; companies: { name: string; status: string }[] }>(`/api/v1/market/${m.marketId}`, { token: a.token });
    expect(v.body.joined).toBe(false);
    expect(v.body.myStatus).toBe('retired');
    expect(v.body.companies.find((c) => c.name === '途中の店')!.status).toBe('retired');
    // 同じ会社では戻れない。新しい会社なら入り直せる
    const j = await callJson<{ companyId: string }>('/api/v1/market/join', { token: a.token, body: { code: m.code, companyName: '出直しの店' } });
    expect(j.status, JSON.stringify(j.body)).toBe(200);
    const v2 = await callJson<View & { joined: boolean; mine: { state: { shopName: string } } }>(`/api/v1/market/${m.marketId}`, { token: a.token });
    expect(v2.body.joined).toBe(true);
    expect(v2.body.mine.state.shopName).toBe('出直しの店');
  });

  it('終わったら引退でき、1人5社の数から外れる。終わったあとも営業でき、同期はしない', async () => {
    const a = await newPlayer('引退する人');
    const m = await create(a, '最後の店', { periodDays: 30 });
    await setClock(m.marketId, 31, 9);
    // 終わったあとも営業できる（その日の期間は同期しない）
    await playDay(a, m.marketId);
    const v = await callJson<View & { pendingPeriods: string[] }>(`/api/v1/market/${m.marketId}`, { token: a.token });
    expect(v.body.pendingPeriods).toEqual([]);
    const r = await callJson(`/api/v1/market/${m.marketId}/retire`, { token: a.token, body: {} });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = await env.DB.prepare('SELECT status FROM market_companies WHERE market_id = ? AND player_id = ?').bind(m.marketId, a.playerId).first<{ status: string }>();
    expect(row!.status).toBe('retired');
    const list = await callJson<{ markets: { marketId: string; ended: boolean; companyStatus: string }[] }>('/api/v1/markets', { token: a.token });
    expect(list.body.markets.find((x) => x.marketId === m.marketId)).toMatchObject({ companyStatus: 'retired' });
    // 5社まで作れる（引退した会社・終わった市場は数えない）
    await env.DB.prepare('UPDATE communities SET ends_at = ? WHERE market_id = ?').bind(Date.now() - 1000, m.marketId).run();
    for (let i = 0; i < 5; i++) await create(a, `次の店${i}`);
    // 参加していない市場では引退できない
    const b = await newPlayer('よその人');
    expect((await callJson(`/api/v1/market/${m.marketId}/retire`, { token: b.token, body: {} })).status).toBe(404);
  });
});

describe('大会の称号（判断 17）', () => {
  it('競争期間の最後の日の同期のあと、上位3社に優勝・準優勝・3位の称号。二度は渡さない', async () => {
    const a = await newPlayer('優勝候補');
    const b = await newPlayer('準優勝候補');
    const m = await create(a, '大会店A', { periodDays: 30, aiFill: false, visibility: 'public' });
    expect((await callJson('/api/v1/market/join', { token: b.token, body: { marketId: m.marketId, companyName: '大会店B' } })).status).toBe(200);
    await playDay(a, m.marketId);
    await playDay(b, m.marketId);
    // 最後の日（30日目の JST 0時の前の日）に営業 → 0時に同期
    await setClock(m.marketId, 29, 12);
    await playDay(a, m.marketId);
    await setClock(m.marketId, 30, 0, 1);
    await runDurableObjectAlarm(stub(m.marketId));
    await settleMarketSync(m.marketId);
    const finals = await env.DB.prepare("SELECT player_id, rank, title FROM rewards WHERE market_id = ? AND metric = 'final' ORDER BY rank").bind(m.marketId).all<{ player_id: string; rank: number; title: string }>();
    // 2社とも上位3社に入る（総合が同じなら同じ順位）。順位と称号が合っている
    expect(finals.results).toHaveLength(2);
    expect(finals.results[0]!.rank).toBe(1);
    for (const r of finals.results) expect(r.title).toBe(r.rank === 1 ? '🏆 大会店Aの市場 優勝' : '🥈 大会店Aの市場 準優勝');
    // 渡し忘れを拾う定時の処理（終わって1日あと）を何度呼んでも増えない
    const endsAt = (await view(a, m.marketId)).body.settings.endsAt!;
    await env.DB.prepare('UPDATE communities SET ends_at = ? WHERE market_id = ?').bind(endsAt, m.marketId).run();
    await grantEndedCommunities(env.DB, endsAt + 2 * 86_400_000);
    await grantEndedCommunities(env.DB, endsAt + 2 * 86_400_000);
    const again = await env.DB.prepare("SELECT COUNT(*) AS n FROM rewards WHERE market_id = ? AND metric = 'final'").bind(m.marketId).first<{ n: number }>();
    expect(again!.n).toBe(2);
    const mine = await callJson<{ rewards: { title: string; metric: string }[] }>('/api/v1/rewards', { token: a.token });
    expect(mine.body.rewards.some((r) => r.metric === 'final')).toBe(true);
  });

  it('最後の日に誰も遊ばなかった市場も、終わって1日たてば定時の処理で称号を渡す', async () => {
    const a = await newPlayer('ひとり大会');
    const m = await create(a, 'ひとり店', { periodDays: 30, aiFill: false });
    await playDay(a, m.marketId);
    await setClock(m.marketId, 1, 0, 1);
    await runDurableObjectAlarm(stub(m.marketId));
    await settleMarketSync(m.marketId);
    const endsAt = (await view(a, m.marketId)).body.settings.endsAt!;
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM rewards WHERE market_id = ? AND metric = 'final'").bind(m.marketId).first<{ n: number }>()).toEqual({ n: 0 });
    // 終わってすぐ（1日たつ前）は渡さない
    await grantEndedCommunities(env.DB, endsAt + 3_600_000);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM rewards WHERE market_id = ? AND metric = 'final'").bind(m.marketId).first<{ n: number }>()).toEqual({ n: 0 });
    await grantEndedCommunities(env.DB, endsAt + 86_400_000 + 1);
    const r = await env.DB.prepare("SELECT rank, title FROM rewards WHERE market_id = ? AND metric = 'final'").bind(m.marketId).all<{ rank: number; title: string }>();
    expect(r.results).toEqual([{ rank: 1, title: '🏆 ひとり店の市場 優勝' }]);
  });
});

describe('市場を消す（作った人だけ。ほかの人の会社があっても消せる）', () => {
  it('作った人だけが消せ、Durable Object と D1 のデータが消える。称号は残る。消したあとは開けない', async () => {
    const a = await newPlayer('消す人');
    const b = await newPlayer('入った人');
    const m = await create(a, '消える店', { visibility: 'public' });
    expect((await callJson('/api/v1/market/join', { token: b.token, body: { marketId: m.marketId, companyName: '巻き込まれ店' } })).status).toBe(200);
    await playDay(a, m.marketId);
    await env.DB.prepare("INSERT INTO rewards (reward_key, player_id, market_id, company_id, scope_key, board, metric, rank, title, created_at) VALUES (?, ?, ?, 'c1', 'T', 'community', 'final', 1, 'テストの称号', 0)")
      .bind(`test:${m.marketId}`, a.playerId, m.marketId)
      .run();
    // 一覧に、ほかのプレイヤーの会社の数が出る
    const list = await callJson<{ markets: { marketId: string; isOwner: boolean; otherCompanies: number }[] }>('/api/v1/markets', { token: a.token });
    expect(list.body.markets.find((x) => x.marketId === m.marketId)).toMatchObject({ isOwner: true, otherCompanies: 1 });
    // 作った人でなければ消せない
    const ng = await callJson(`/api/v1/market/${m.marketId}`, { token: b.token, method: 'DELETE' });
    expect(ng.status).toBe(403);
    expect(code(ng)).toBe('not_owner');
    // 0時の計算中は断る
    await inMarket(m.marketId, (x) => {
      (x as unknown as { syncBusy: boolean }).syncBusy = true;
    });
    const busy = await callJson(`/api/v1/market/${m.marketId}`, { token: a.token, method: 'DELETE' });
    expect(busy.status).toBe(409);
    expect(code(busy)).toBe('market_syncing');
    await inMarket(m.marketId, (x) => {
      (x as unknown as { syncBusy: boolean }).syncBusy = false;
    });
    // 消す
    const ok = await callJson(`/api/v1/market/${m.marketId}`, { token: a.token, method: 'DELETE' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await view(a, m.marketId)).status).toBe(404);
    expect((await view(b, m.marketId)).status).toBe(404);
    for (const t of ['markets', 'communities', 'market_members', 'market_companies', 'company_periods', 'rank_agg']) {
      const col = t === 'markets' ? 'id' : 'market_id';
      const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${col} = ?`).bind(m.marketId).first<{ n: number }>();
      expect(n!.n, t).toBe(0);
    }
    const kept = await env.DB.prepare('SELECT COUNT(*) AS n FROM rewards WHERE market_id = ?').bind(m.marketId).first<{ n: number }>();
    expect(kept!.n).toBe(1);
    const left = await inMarket(m.marketId, async (x) => {
      const r = x as unknown as { ctx: DurableObjectState };
      return { alarm: await r.ctx.storage.getAlarm(), market: (x as unknown as { market: unknown }).market };
    });
    expect(left).toEqual({ alarm: null, market: null });
    expect((await callJson<{ markets: { marketId: string }[] }>('/api/v1/markets', { token: b.token })).body.markets.some((x) => x.marketId === m.marketId)).toBe(false);
    // もう一度消そうとしても見つからない
    expect((await callJson(`/api/v1/market/${m.marketId}`, { token: a.token, method: 'DELETE' })).status).toBe(404);
    // 公開の一覧にも出ない
    const pub = await callJson<{ communities: { marketId: string }[] }>('/api/v1/communities', { token: b.token });
    expect(pub.body.communities.some((x) => x.marketId === m.marketId)).toBe(false);
  });
});

describe('市場の設定をあとから変える（作った人だけ。オーナーの指示）', () => {
  it('名前・説明・公開・AI で埋めるか・会社の数の上限を変えられ、一覧にも出る。ほかの人は変えられない。上限はプレイヤーの会社の数より下げられない', async () => {
    const a = await newPlayer('設定する人');
    const b = await newPlayer('入った人2');
    const m = await create(a, '設定の店', { visibility: 'invite', aiFill: false, maxCompanies: 4 });
    expect((await callJson('/api/v1/market/join', { token: b.token, body: { code: m.code, companyName: 'となりの店' } })).status).toBe(200);
    // ほかの人は変えられない
    const ng = await callJson(`/api/v1/market/${m.marketId}/settings`, { token: b.token, body: { name: '乗っ取り' } });
    expect(ng.status, JSON.stringify(ng.body)).toBe(403);
    expect(code(ng)).toBe('not_owner');
    // プレイヤーの会社（2社）より少なくはできない
    const low = await callJson(`/api/v1/market/${m.marketId}/settings`, { token: a.token, body: { maxCompanies: 1 } });
    expect(low.status).toBe(409);
    // 変える
    const ok = await callJson<{ name: string; settings: { description: string; visibility: string; aiFill: boolean; maxCompanies: number }; changed: string[] }>(`/api/v1/market/${m.marketId}/settings`, {
      token: a.token,
      body: { name: '新しい名前の市場', description: '誰でもどうぞ', visibility: 'public', aiFill: true, maxCompanies: 5 },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.name).toBe('新しい名前の市場');
    expect(ok.body.settings).toMatchObject({ description: '誰でもどうぞ', visibility: 'public', aiFill: true, maxCompanies: 5 });
    // AI で埋めると、空いた3枠に AI 企業が入る
    const v = await view(a, m.marketId);
    expect((v.body as { companies: { kind: string }[] }).companies.filter((c) => c.kind === 'ai').length).toBe(3);
    // 公開の一覧（D1）にも新しい名前・説明で出る
    const pub = await callJson<{ communities: { marketId: string; name: string; description: string; maxCompanies: number }[] }>('/api/v1/communities', { token: b.token });
    expect(pub.body.communities.find((x) => x.marketId === m.marketId)).toMatchObject({ name: '新しい名前の市場', description: '誰でもどうぞ', maxCompanies: 5 });
    // 上限を下げると、市場シェアの小さい AI 企業から撤退する
    const down = await callJson(`/api/v1/market/${m.marketId}/settings`, { token: a.token, body: { maxCompanies: 3 } });
    expect(down.status).toBe(200);
    const v2 = await view(a, m.marketId);
    expect((v2.body as { companies: { kind: string; status: string }[] }).companies.filter((c) => c.kind === 'ai' && c.status === 'active').length).toBe(1);
    // 変更の記録（いつ・誰が・何を。じろ2）。入った人にも見える（新しい順）
    const log = (await view(b, m.marketId)).body as unknown as { settingsLog: { by: string; at: number; changes: { key: string; from: string; to: string }[] }[] };
    expect(log.settingsLog).toHaveLength(2);
    expect(log.settingsLog[0]!.by).toBe(a.playerId);
    expect(log.settingsLog[0]!.changes).toEqual([{ key: 'maxCompanies', from: '5社', to: '3社' }]);
    expect(log.settingsLog[1]!.changes.map((c) => c.key).sort()).toEqual(['aiFill', 'description', 'maxCompanies', 'name', 'visibility']);
  });
});

describe('市場の街（出店マップ。市場は1つの街）', () => {
  it('作る人が市区町村を選ぶと、全社の店がその街にあり、公開の一覧に街の名前が出る。不正な街は断る', async () => {
    const a = await newPlayer('街の人');
    const m = await create(a, '街の店', { visibility: 'public', cityCode: '27100' });
    const v = await callJson<View & { settings: { cityCode: string | null } }>(`/api/v1/market/${m.marketId}`, { token: a.token });
    expect(v.body.settings.cityCode).toBe('27100');
    expect(v.body.mine!.state.company.stores[0]!.location).toBe('27100');
    const row = await env.DB.prepare('SELECT city_code FROM community_cities WHERE market_id = ?').bind(m.marketId).first<{ city_code: string }>();
    expect(row!.city_code).toBe('27100');
    const list = await callJson<{ communities: { marketId: string; cityCode: string; cityName: string }[] }>('/api/v1/communities', { token: a.token });
    expect(list.body.communities.find((x) => x.marketId === m.marketId)).toMatchObject({ cityCode: '27100', cityName: '大阪府 大阪市' });
    for (const bad of ['99999', '2710', 27100, '00000']) {
      const r = await callJson('/api/v1/market/create', { token: a.token, body: { name: 'x', companyName: 'y', settings: { cityCode: bad } } });
      expect(r.status, String(bad)).toBe(400);
    }
  });
});
