// 共通市場（コミュニティ）の作成・参加・表示・操作・日の始めと確定（docs/MARKET_RANKING_PLAN.md）。
// 市場の中身は Durable Object（MarketRoom）が持ち、D1 には招待コード・参加・企業の記録・期間の集計を置く。
// オーナーの判断: 招待コードで友達と入る。AI で埋めるかは作る人が決める（2〜25社。じろ2）。1人が持てる市場の企業は5社まで。
// 手動の営業は端末で処理し、1日ごとにサーバーへ送る（Worker は本文を解釈せずに Durable Object へ渡す。CPU を使わない）。
// 本文は gzip で圧縮して送られることがある（GZIP_JSON。圧縮を戻すのも Durable Object）。

import { BALANCE, locationInfo, locationLabel, locationProblem, REGION_PREFS } from '@jiro/core';
import { audit } from '../audit';
import { signJoinToken, verifyJoinToken, type AuthedPlayer } from '../auth';
import type { Env } from '../env';
import { HttpError, json, readJson, readStateBody, STATE_BODY_LIMITS } from '../http';
import { MARKET_IDENTITY } from '../market';
import { UG_IDENTITY } from '../underground';
import { parseAction } from '../protocol';
import { cleanName, isObj, isUuid, log, normalizeRoomCode, randomRoomCode } from '../util';

export const MARKET_BODY_LIMIT = 4096;
/** 日の確定の本文（会社の状態。店が多いと大きくなる）の上限（圧縮しない JSON。圧縮した本文は STATE_BODY_LIMITS） */
export const COMMIT_BODY_LIMIT = STATE_BODY_LIMITS.json;
/** 1人が作れる開いた市場の数 */
const MAX_OPEN_MARKETS_PER_PLAYER = 5;
/** 競争期間の候補（日。null = 無期限。仕様書 6.1） */
export const PERIOD_CHOICES: readonly (number | null)[] = [30, 90, 180, 365, null];

function stub(env: Env, marketId: string) {
  return env.MARKETS.get(env.MARKETS.idFromName(marketId));
}

function identity(player: AuthedPlayer): Record<string, string> {
  return { [MARKET_IDENTITY.playerId]: player.id, [MARKET_IDENTITY.name]: encodeURIComponent(player.name) };
}

async function readBody(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: 'bad_gateway', message: '市場からの応答を読めません' };
  }
  const b = isObj(body) ? body : {};
  if (!res.ok) throw new HttpError(res.status, typeof b.error === 'string' ? b.error : 'market_error', typeof b.message === 'string' ? b.message : '市場で問題が起きました');
  return b;
}

async function forward(res: Response): Promise<Response> {
  return json(await readBody(res));
}

/**
 * 大きな応答（市場の画面・途中のセーブの読み込み）は、解釈せずにそのまま流す。
 * 会社の状態が大きいと、Worker で JSON を読み直して書き直すだけで1MBあたり約8ミリ秒かかり、無料プランの CPU 時間の上限（10ミリ秒）を
 * 超えて失敗していた（オーナーの報告 2026-12-01「データ量は減ったがバグが起こりがち」。途中のセーブが読めずに、その日をやり直していた）。
 * 失敗の応答（小さい）は今までどおり読んで、画面に出す形に直す
 */
async function passThrough(res: Response): Promise<Response> {
  if (!res.ok) return forward(res);
  return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

async function requireMember(env: Env, marketId: string, playerId: string): Promise<void> {
  const row = await env.DB.prepare('SELECT 1 AS ok FROM market_members WHERE market_id = ? AND player_id = ?').bind(marketId, playerId).first();
  if (!row) throw new HttpError(404, 'market_not_found', 'この市場に参加していません');
}

/** 1人が持てる市場の企業（引退・移動した企業は数えない） */
async function requireCompanySlot(env: Env, playerId: string): Promise<void> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM market_companies WHERE player_id = ? AND status NOT IN ('retired', 'moved')").bind(playerId).first<{ n: number }>();
  const max = BALANCE.market.maxCompaniesPerPlayer;
  if ((r?.n ?? 0) >= max) throw new HttpError(409, 'too_many_companies', `市場の企業は${max}社までです（終わった市場の企業を引退させると、新しく作れます）`);
}

/** 作るときの設定（範囲の確認。最終的な値は core の normalizeSettings が決める） */
function parseSettings(v: unknown): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  if (!isObj(v)) throw new HttpError(400, 'bad_settings', '設定の形式が不正です');
  const out: Record<string, unknown> = {};
  if (v.description !== undefined) {
    if (typeof v.description !== 'string' || v.description.length > 200) throw new HttpError(400, 'bad_settings', '説明は200文字までです');
    out.description = v.description;
  }
  if (v.visibility !== undefined) {
    if (v.visibility !== 'public' && v.visibility !== 'invite') throw new HttpError(400, 'bad_settings', '公開の設定が不正です');
    out.visibility = v.visibility;
  }
  if (v.entry !== undefined) {
    if (v.entry !== 'grown' && v.entry !== 'fresh') throw new HttpError(400, 'bad_settings', '参加の条件が不正です');
    out.entry = v.entry;
  }
  if (v.aiFill !== undefined) {
    if (typeof v.aiFill !== 'boolean') throw new HttpError(400, 'bad_settings', 'AI の設定が不正です');
    out.aiFill = v.aiFill;
  }
  if (v.maxCompanies !== undefined) {
    const n = v.maxCompanies;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < BALANCE.market.minCompanies || n > BALANCE.market.maxCompanies) {
      throw new HttpError(400, 'bad_settings', `参加企業数は${BALANCE.market.minCompanies}〜${BALANCE.market.maxCompanies}社です`);
    }
    out.maxCompanies = n;
  }
  if (v.periodDays !== undefined) {
    if (!PERIOD_CHOICES.includes(v.periodDays as number | null)) throw new HttpError(400, 'bad_settings', '競争期間は30・90・180・365日か無期限です');
    out.periodDays = v.periodDays;
  }
  // 市場の街（市区町村のコード。出店マップ）
  if (v.cityCode !== undefined && v.cityCode !== null) {
    if (typeof v.cityCode !== 'string' || !/^\d{5}$/.test(v.cityCode) || locationProblem(v.cityCode) || !locationInfo(v.cityCode)) {
      throw new HttpError(400, 'bad_settings', '市場の街（市区町村）が不正です');
    }
    out.cityCode = v.cityCode;
  }
  return out;
}

/** 市場の行を D1 からまとめて消す（一時的に失敗したら、もう 1 回だけ） */
async function deleteMarketRows(env: Env, marketId: string): Promise<void> {
  const del = (table: string) => env.DB.prepare(`DELETE FROM ${table} WHERE market_id = ?`).bind(marketId);
  const run = () =>
    env.DB.batch([
      del('rank_agg'),
      del('company_period_ext'),
      del('company_periods'),
      del('sync_runs'),
      del('market_companies'),
      del('market_members'),
      del('community_cities'),
      del('communities'),
      env.DB.prepare('DELETE FROM markets WHERE id = ?').bind(marketId),
    ]);
  await run().catch(run);
}

/**
 * 作りかけの市場を片付ける。一覧（D1）の書き込みは、失敗と言われても書けていることがあるので、行を消せたときだけ本体を消す。
 * 行を消せなければ本体を残す（一覧に出ても、ちゃんと開ける市場になる）。一覧に出ない本体は、開かれないので 0 時の計算もしない
 */
async function discardMarket(env: Env, player: AuthedPlayer, marketId: string, listed: boolean): Promise<void> {
  try {
    if (listed) await deleteMarketRows(env, marketId);
    await stub(env, marketId).fetch('https://market/internal/destroy', { method: 'POST', headers: identity(player) });
  } catch (e) {
    log('warn', 'market_create_cleanup_failed', { marketId, error: String(e) });
  }
}

/** POST /api/v1/market/create {name, companyName, settings?} → {marketId, code} */
export async function createMarketApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer): Promise<Response> {
  const body = await readJson(req, MARKET_BODY_LIMIT);
  if (!isObj(body)) throw new HttpError(400, 'bad_request', '本文の形式が不正です');
  const name = cleanName(body.name) ?? `${player.name}の市場`.slice(0, 20);
  const companyName = cleanName(body.companyName);
  if (!companyName) throw new HttpError(400, 'invalid_name', '会社（店）の名前は1〜20文字で入力してください');
  const settings = parseSettings(body.settings);
  // 競争期間が終わった市場は数えない（そこで営業は続けられるが、新しい市場を作れなくはしない）
  const open = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM markets m LEFT JOIN communities c ON c.market_id = m.id WHERE m.owner_id = ? AND m.status = 'open' AND (c.ends_at IS NULL OR c.ends_at > ?)",
  )
    .bind(player.id, Date.now())
    .first<{ n: number }>();
  if ((open?.n ?? 0) >= MAX_OPEN_MARKETS_PER_PLAYER) throw new HttpError(409, 'too_many_markets', `作れる市場は${MAX_OPEN_MARKETS_PER_PLAYER}つまでです`);
  await requireCompanySlot(env, player.id);
  // 市場の本体（Durable Object）を先に作り、できてから一覧（D1）に 1 回でまとめて書く。
  // 前は一覧へ先に書いていたため、無料枠の上限で本体が作れないと、開けない市場だけが一覧に残っていた（オーナーの報告 2026-12-23）
  for (let attempt = 0; ; attempt++) {
    const marketId = crypto.randomUUID();
    const code = randomRoomCode();
    const now = Date.now();
    let listed = false;
    try {
      const init = await stub(env, marketId).fetch('https://market/internal/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketId, code, name, ownerId: player.id, companyName, settings }),
      });
      if (!init.ok) {
        log('error', 'market_init_failed', { marketId, status: init.status });
        throw new HttpError(503, 'market_unavailable', '市場を作成できませんでした。時間をおいて再度お試しください');
      }
      const out = (await init.json()) as { companyId?: string | null; settings?: Record<string, unknown> };
      const st = out.settings ?? {};
      listed = true;
      await env.DB.batch([
        env.DB.prepare("INSERT INTO markets (id, code, owner_id, name, created_at, status) VALUES (?, ?, ?, ?, ?, 'open')").bind(marketId, code, player.id, name, now),
        env.DB.prepare('INSERT INTO market_members (market_id, player_id, joined_at) VALUES (?, ?, ?)').bind(marketId, player.id, now),
        env.DB.prepare(
          'INSERT INTO communities (market_id, description, visibility, entry, ai_fill, max_companies, period_days, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          marketId,
          typeof st.description === 'string' ? st.description : '',
          st.visibility === 'public' ? 'public' : 'invite',
          st.entry === 'fresh' ? 'fresh' : 'grown',
          st.aiFill === false ? 0 : 1,
          typeof st.maxCompanies === 'number' ? st.maxCompanies : BALANCE.market.maxCompanies,
          typeof st.periodDays === 'number' ? st.periodDays : null,
          typeof st.startsAt === 'number' ? st.startsAt : now,
          typeof st.endsAt === 'number' ? st.endsAt : null,
        ),
        ...(typeof st.cityCode === 'string' ? [env.DB.prepare('INSERT INTO community_cities (market_id, city_code) VALUES (?, ?)').bind(marketId, st.cityCode)] : []),
        env.DB.prepare("INSERT INTO market_companies (market_id, company_id, player_id, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)").bind(
          marketId,
          out.companyId ?? 'c1',
          player.id,
          companyName,
          now,
          now,
        ),
      ]);
      ctx.waitUntil(audit(env.DB, { kind: 'market_create', playerId: player.id, detail: { marketId } }));
      return json({ marketId, code, name }, 201);
    } catch (e) {
      await discardMarket(env, player, marketId, listed);
      // 招待コードがほかの市場と重なったときは、別のコードで作り直す
      if (attempt < 5 && /UNIQUE/i.test(String(e))) continue;
      throw e;
    }
  }
}

interface CommunityRow {
  id: string;
  visibility: string | null;
  entry: string | null;
  ends_at: number | null;
}

/** 市場を探す（招待コード、または公開の市場の id） */
async function findMarket(env: Env, body: Record<string, unknown>): Promise<CommunityRow> {
  if (body.marketId !== undefined) {
    if (typeof body.marketId !== 'string' || !isUuid(body.marketId)) throw new HttpError(400, 'bad_request', '市場の指定が不正です');
    const m = await env.DB.prepare(
      "SELECT m.id, c.visibility, c.entry, c.ends_at FROM markets m LEFT JOIN communities c ON c.market_id = m.id WHERE m.id = ? AND m.status = 'open'",
    )
      .bind(body.marketId)
      .first<CommunityRow>();
    // 公開の市場だけ、招待コードなしで入れる（オーナーの判断 18）
    if (!m || m.visibility !== 'public') throw new HttpError(404, 'market_not_found', '公開の市場が見つかりません');
    return m;
  }
  const code = normalizeRoomCode(body.code);
  if (!code) throw new HttpError(400, 'invalid_code', '招待コードは6文字の英数字です');
  const m = await env.DB.prepare(
    "SELECT m.id, c.visibility, c.entry, c.ends_at FROM markets m LEFT JOIN communities c ON c.market_id = m.id WHERE m.code = ? AND m.status = 'open'",
  )
    .bind(code)
    .first<CommunityRow>();
  if (!m) throw new HttpError(404, 'market_not_found', '市場が見つかりません（招待コードを確認してください）');
  return m;
}

/**
 * POST /api/v1/market/join {code | marketId, companyName, bring?: {marketId, companyId}} → {marketId, companyId}
 * bring: 終わった市場の自分の会社を持っていく（育てた企業で参加できる市場だけ。オーナーの判断 15）
 */
export async function joinMarketApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer): Promise<Response> {
  const body = await readJson(req, MARKET_BODY_LIMIT);
  if (!isObj(body)) throw new HttpError(400, 'bad_request', '本文の形式が不正です');
  const m = await findMarket(env, body);
  const now = Date.now();
  if (m.ends_at !== null && now >= m.ends_at) throw new HttpError(409, 'market_ended', 'この市場の競争期間は終わっています');
  const bring = isObj(body.bring) ? body.bring : null;
  let b: Record<string, unknown>;
  let companyName: string;
  // 一覧（D1）に書くもの。元の市場の「移った」と新しい市場の行は、必ずいっしょに書く
  const stmts: D1PreparedStatement[] = [];
  if (bring) {
    if (m.entry === 'fresh') throw new HttpError(409, 'fresh_only', 'この市場は新規の企業だけが参加できます');
    if (typeof bring.marketId !== 'string' || !isUuid(bring.marketId) || typeof bring.companyId !== 'string') throw new HttpError(400, 'bad_request', '持っていく会社の指定が不正です');
    const own = await env.DB.prepare("SELECT name FROM market_companies WHERE market_id = ? AND company_id = ? AND player_id = ? AND status = 'active'")
      .bind(bring.marketId, bring.companyId, player.id)
      .first<{ name: string }>();
    if (!own) throw new HttpError(404, 'company_not_found', '持っていける会社が見つかりません');
    // 元の市場から出す（終わった市場だけ）→ 新しい市場に入れる。入れられなければ元に戻す
    const from = stub(env, bring.marketId);
    const post = (path: string) => from.fetch(`https://market/internal/${path}`, { method: 'POST', headers: identity(player) });
    let out = await post('export');
    // 前に移そうとして途中で止まった会社（元の市場では「移った」のに、まだどこにも入っていない）は、戻してからやり直す
    if (out.status === 409 && (await readBody(await post('restore'))).ok === true) out = await post('export');
    const ex = await readBody(out);
    try {
      b = await readBody(
        await stub(env, m.id).fetch('https://market/internal/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...identity(player) },
          body: JSON.stringify({ company: ex.company }),
        }),
      );
    } catch (e) {
      // 戻せなくても（無料枠の上限など）、もう一度持っていこうとしたときに上で戻る
      await post('restore').catch((x: unknown) => log('warn', 'market_restore_failed', { marketId: bring.marketId, error: String(x) }));
      throw e;
    }
    companyName = own.name;
    stmts.push(env.DB.prepare("UPDATE market_companies SET status = 'moved', updated_at = ? WHERE market_id = ? AND company_id = ?").bind(now, bring.marketId, bring.companyId));
  } else {
    companyName = cleanName(body.companyName) ?? '';
    if (!companyName) throw new HttpError(400, 'invalid_name', '会社（店）の名前は1〜20文字で入力してください');
    // この市場に営業している会社がなければ、新しい会社を作る（引退したあとに入り直すときも）。1人5社の数を確かめる
    const activeHere = await env.DB.prepare("SELECT 1 AS ok FROM market_companies WHERE market_id = ? AND player_id = ? AND status NOT IN ('retired', 'moved')").bind(m.id, player.id).first();
    if (!activeHere) await requireCompanySlot(env, player.id);
    b = await readBody(
      await stub(env, m.id).fetch('https://market/internal/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...identity(player) },
        body: JSON.stringify({ companyName }),
      }),
    );
  }
  const companyId = typeof b.companyId === 'string' ? b.companyId : null;
  stmts.push(env.DB.prepare('INSERT OR IGNORE INTO market_members (market_id, player_id, joined_at) VALUES (?, ?, ?)').bind(m.id, player.id, now));
  if (companyId) {
    stmts.push(
      env.DB.prepare("INSERT OR IGNORE INTO market_companies (market_id, company_id, player_id, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)").bind(
        m.id,
        companyId,
        player.id,
        typeof b.companyName === 'string' ? b.companyName : companyName,
        now,
        now,
      ),
    );
  }
  // 会社はもう市場に入っているので、一覧に書けなければもう 1 回だけ書く（同じ行は二重に入らない）
  await env.DB.batch(stmts).catch(() => env.DB.batch(stmts));
  ctx.waitUntil(audit(env.DB, { kind: 'market_join', playerId: player.id, detail: { marketId: m.id, brought: bring ? bring.marketId : null } }));
  return json({ marketId: m.id, companyId });
}

/** GET /api/v1/communities → 公開の市場の一覧（終わる前・空きのあるもの。オーナーの判断 18） */
export async function publicCommunitiesApi(env: Env): Promise<Response> {
  const now = Date.now();
  const rows = await env.DB.prepare(
    `SELECT m.id, m.name, m.created_at, c.description, c.entry, c.ai_fill, c.max_companies, c.period_days, c.ends_at, cc.city_code,
       (SELECT COUNT(*) FROM market_companies mc WHERE mc.market_id = m.id AND mc.status = 'active') AS players
     FROM markets m JOIN communities c ON c.market_id = m.id LEFT JOIN community_cities cc ON cc.market_id = m.id
     WHERE m.status = 'open' AND c.visibility = 'public' AND (c.ends_at IS NULL OR c.ends_at > ?)
     ORDER BY m.created_at DESC LIMIT 50`,
  )
    .bind(now)
    .all<{ id: string; name: string; created_at: number; description: string; entry: string; ai_fill: number; max_companies: number; period_days: number | null; ends_at: number | null; city_code: string | null; players: number }>();
  return json({
    communities: rows.results
      .filter((r) => r.players < r.max_companies)
      .map((r) => ({
        marketId: r.id,
        name: r.name,
        description: r.description,
        entry: r.entry,
        aiFill: r.ai_fill === 1,
        maxCompanies: r.max_companies,
        periodDays: r.period_days,
        endsAt: r.ends_at,
        cityCode: r.city_code,
        cityName: locationLabel(r.city_code),
        players: r.players,
        createdAt: r.created_at,
      })),
  });
}

/** POST /api/v1/market/:id/retire → 会社を引退させる（競争中でも抜けられる。じろ2。記録は残り、1人5社の数から外れる） */
export async function retireCompanyApi(env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  await requireMember(env, marketId, player.id);
  const b = await readBody(await stub(env, marketId).fetch('https://market/internal/retire', { method: 'POST', headers: identity(player) }));
  if (typeof b.companyId === 'string') {
    await env.DB.prepare("UPDATE market_companies SET status = 'retired', updated_at = ? WHERE market_id = ? AND company_id = ?").bind(Date.now(), marketId, b.companyId).run();
  }
  ctx.waitUntil(audit(env.DB, { kind: 'market_retire', playerId: player.id, detail: { marketId, companyId: b.companyId ?? null } }));
  return json({ ok: true });
}

/**
 * DELETE /api/v1/market/:id → 市場を消す（作った人だけ。ほかの人の会社があっても消せる。オーナーの判断）。
 * 先に Durable Object のデータを消し（0時のアラームも止まる）、そのあと D1 の行を消す。称号（報酬）は受け取った人のものなので残す
 */
export async function deleteMarketApi(env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const m = await env.DB.prepare('SELECT owner_id, name FROM markets WHERE id = ?').bind(marketId).first<{ owner_id: string; name: string }>();
  if (!m) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  if (m.owner_id !== player.id) throw new HttpError(403, 'not_owner', '市場を作った人だけが消せます');
  const others = await env.DB.prepare('SELECT COUNT(*) AS n FROM market_companies WHERE market_id = ? AND player_id != ?').bind(marketId, player.id).first<{ n: number }>();
  await readBody(await stub(env, marketId).fetch('https://market/internal/destroy', { method: 'POST', headers: identity(player) }));
  await deleteMarketRows(env, marketId);
  ctx.waitUntil(audit(env.DB, { kind: 'market_delete', playerId: player.id, detail: { marketId, name: m.name, otherCompanies: others?.n ?? 0 } }));
  return json({ ok: true });
}

/**
 * POST /api/v1/market/:id/settings → 市場の設定を変える（作った人だけ。オーナーの指示）。
 * 変えられるのは 名前・説明・公開/非公開・AI で埋めるか・会社の数の上限。期間・街・参加の種類は途中で変えない
 */
export async function updateMarketSettingsApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const body = await readJson(req, MARKET_BODY_LIMIT);
  if (!isObj(body)) throw new HttpError(400, 'bad_request', '形式が不正です');
  const patch: Record<string, unknown> = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string') throw new HttpError(400, 'bad_settings', '名前が不正です');
    const name = cleanName(body.name);
    if (!name) throw new HttpError(400, 'bad_settings', '市場の名前は1〜20文字で入れてください');
    patch.name = name;
  }
  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.length > 200) throw new HttpError(400, 'bad_settings', '説明は200文字までです');
    patch.description = body.description;
  }
  if (body.visibility !== undefined) {
    if (body.visibility !== 'public' && body.visibility !== 'invite') throw new HttpError(400, 'bad_settings', '公開の設定が不正です');
    patch.visibility = body.visibility;
  }
  if (body.aiFill !== undefined) {
    if (typeof body.aiFill !== 'boolean') throw new HttpError(400, 'bad_settings', 'AI の設定が不正です');
    patch.aiFill = body.aiFill;
  }
  if (body.maxCompanies !== undefined) {
    if (typeof body.maxCompanies !== 'number' || !Number.isInteger(body.maxCompanies)) throw new HttpError(400, 'bad_settings', '会社の数の上限が不正です');
    patch.maxCompanies = body.maxCompanies;
  }
  if (Object.keys(patch).length === 0) throw new HttpError(400, 'bad_settings', '変える設定がありません');
  const row = await env.DB.prepare("SELECT owner_id FROM markets WHERE id = ? AND status = 'open'").bind(marketId).first<{ owner_id: string }>();
  if (!row) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  if (row.owner_id !== player.id) throw new HttpError(403, 'not_owner', '市場を作った人だけが設定を変えられます');
  const r = await readBody(
    await stub(env, marketId).fetch('https://market/internal/settings', {
      method: 'POST',
      headers: { ...identity(player), 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  );
  const st = (isObj(r.settings) ? r.settings : {}) as Record<string, unknown>;
  // 一覧（D1）も同じ値にする（中身の権威は Durable Object）
  await env.DB.batch([
    env.DB.prepare('UPDATE markets SET name = ? WHERE id = ?').bind(typeof r.name === 'string' ? r.name : '', marketId),
    env.DB.prepare('UPDATE communities SET description = ?, visibility = ?, ai_fill = ?, max_companies = ? WHERE market_id = ?').bind(
      typeof st.description === 'string' ? st.description : '',
      st.visibility === 'public' ? 'public' : 'invite',
      st.aiFill === false ? 0 : 1,
      typeof st.maxCompanies === 'number' ? st.maxCompanies : BALANCE.market.maxCompanies,
      marketId,
    ),
  ]);
  ctx.waitUntil(audit(env.DB, { kind: 'market_settings', playerId: player.id, detail: { marketId, changed: Array.isArray(r.changed) ? r.changed : [] } }));
  return json({ ok: true, name: r.name, settings: st, changed: r.changed });
}

/** GET /api/v1/markets → 参加している市場の一覧（自分の会社の状態・競争期間が終わったか） */
export async function listMarketsApi(env: Env, player: AuthedPlayer): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT m.id, m.code, m.name, m.created_at, m.owner_id, c.ends_at, c.entry,
       (SELECT mc.company_id FROM market_companies mc WHERE mc.market_id = m.id AND mc.player_id = ? ORDER BY mc.created_at DESC LIMIT 1) AS company_id,
       (SELECT mc.status FROM market_companies mc WHERE mc.market_id = m.id AND mc.player_id = ? ORDER BY mc.created_at DESC LIMIT 1) AS company_status,
       (SELECT mc.name FROM market_companies mc WHERE mc.market_id = m.id AND mc.player_id = ? ORDER BY mc.created_at DESC LIMIT 1) AS company_name,
       (SELECT COUNT(*) FROM market_companies mo WHERE mo.market_id = m.id AND mo.player_id != ?) AS others
     FROM market_members mm JOIN markets m ON m.id = mm.market_id LEFT JOIN communities c ON c.market_id = m.id
     WHERE mm.player_id = ? AND m.status = 'open' ORDER BY mm.joined_at DESC LIMIT 20`,
  )
    .bind(player.id, player.id, player.id, player.id, player.id)
    .all<{ id: string; code: string; name: string; created_at: number; owner_id: string; ends_at: number | null; entry: string | null; company_id: string | null; company_status: string | null; company_name: string | null; others: number }>();
  const now = Date.now();
  return json({
    markets: rows.results.map((r) => ({
      marketId: r.id,
      code: r.code,
      name: r.name,
      createdAt: r.created_at,
      isOwner: r.owner_id === player.id,
      endsAt: r.ends_at,
      ended: r.ends_at !== null && now >= r.ends_at,
      entry: r.entry ?? 'grown',
      companyId: r.company_id,
      companyName: r.company_name,
      companyStatus: r.company_status,
      /** ほかのプレイヤーの会社の数（市場を消すときの確認に出す） */
      otherCompanies: r.others,
    })),
  });
}

/** GET /api/v1/market/:id?have=目印 → その市場の今（自分の企業は中身ごと。端末が同じ中身を持っていれば〔have〕状態を省く） */
export async function viewMarketApi(req: Request, env: Env, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  await requireMember(env, marketId, player.id);
  const have = new URL(req.url).searchParams.get('have');
  const q = have !== null && /^[0-9a-f]{16}$/.test(have) ? `?have=${have}` : '';
  return passThrough(await stub(env, marketId).fetch(`https://market/internal/view${q}`, { headers: identity(player) }));
}

/** POST /api/v1/market/:id/act {cid, action} → 操作の結果（cid が同じなら二度適用しない） */
export async function actMarketApi(req: Request, env: Env, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const body = await readJson(req, MARKET_BODY_LIMIT);
  if (!isObj(body) || typeof body.cid !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(body.cid)) throw new HttpError(400, 'bad_request', '操作の ID が不正です');
  const action = parseAction(body.action);
  if (!action) throw new HttpError(400, 'bad_action', '操作の形式が不正です');
  await requireMember(env, marketId, player.id);
  return forward(
    await stub(env, marketId).fetch('https://market/internal/act', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...identity(player) },
      body: JSON.stringify({ cid: body.cid, action }),
    }),
  );
}

/**
 * POST /api/v1/market/:id/credit {cid, op} → 企業間の貸し借り（じろ2: 改修設計書04）。
 * op: {op:'offer', borrowerId, amount, days, dailyRate} | {op:'accept'|'decline'|'cancel'|'repay', creditId}。
 * 形だけここで確かめ、中身（金額の刻み・お金・相手・状態）は Durable Object の core が確かめる。cid が同じなら二度実行しない
 */
export async function creditMarketApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const body = await readJson(req, MARKET_BODY_LIMIT);
  if (!isObj(body) || typeof body.cid !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(body.cid)) throw new HttpError(400, 'bad_request', '操作の ID が不正です');
  const op = parseCreditOp(body.op);
  if (!op) throw new HttpError(400, 'bad_credit', '貸し借りの操作の形式が不正です');
  await requireMember(env, marketId, player.id);
  const r = await readBody(
    await stub(env, marketId).fetch('https://market/internal/credit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...identity(player) },
      body: JSON.stringify({ cid: body.cid, op }),
    }),
  );
  if (r.ok === true && r.duplicate !== true) ctx.waitUntil(audit(env.DB, { kind: 'market_credit', playerId: player.id, detail: { marketId, op: op.op, creditId: r.creditId ?? null, status: r.status ?? null } }));
  return json(r);
}

/** 企業間の貸し借りの届け物: 受け取る（GET inbox）・返事をする（POST ack） */
export async function creditBoxApi(req: Request, env: Env, player: AuthedPlayer, marketId: string, kind: 'inbox' | 'ack'): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  await requireMember(env, marketId, player.id);
  if (kind === 'inbox') {
    // since: 端末が持っている会社の状態の版（サーバーの差分も一緒に返す。company-money.ts）
    const since = new URL(req.url).searchParams.get('since');
    const q = since !== null && /^\d{1,12}$/.test(since) ? `?since=${since}` : '';
    return json(await readBody(await stub(env, marketId).fetch(`https://market/internal/credit/inbox${q}`, { method: 'GET', headers: identity(player) })));
  }
  const body = await readJson(req, MARKET_BODY_LIMIT);
  const res = await stub(env, marketId).fetch('https://market/internal/credit/ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...identity(player) },
    body: JSON.stringify(body),
  });
  const r = await readBody(res);
  return json(r, res.status);
}

const CREDIT_ID_RE = /^cr\d{1,9}$/;
const COMPANY_ID_RE = /^c\d{1,4}$/;

/** 貸し借りの操作の形（知っているキーだけ） */
export function parseCreditOp(v: unknown): Record<string, unknown> | null {
  if (!isObj(v) || typeof v.op !== 'string') return null;
  if (v.op === 'offer') {
    const { borrowerId, amount, days, dailyRate } = v;
    if (Object.keys(v).length !== 5) return null;
    if (typeof borrowerId !== 'string' || !COMPANY_ID_RE.test(borrowerId)) return null;
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > 1e9) return null;
    if (typeof days !== 'number' || !Number.isInteger(days) || days <= 0 || days > 1000) return null;
    if (typeof dailyRate !== 'number' || !Number.isFinite(dailyRate) || dailyRate < 0 || dailyRate > 1) return null;
    return { op: 'offer', borrowerId, amount, days, dailyRate };
  }
  if (v.op === 'accept' || v.op === 'decline' || v.op === 'cancel' || v.op === 'repay') {
    if (Object.keys(v).length !== 2 || typeof v.creditId !== 'string' || !CREDIT_ID_RE.test(v.creditId)) return null;
    return { op: v.op, creditId: v.creditId };
  }
  return null;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** POST /api/v1/market/:id/day/start {token, baseVersion} → その日の条件（ticket） */
export async function startDayApi(req: Request, env: Env, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const body = await readJson(req, MARKET_BODY_LIMIT);
  if (!isObj(body) || typeof body.token !== 'string' || !TOKEN_RE.test(body.token) || typeof body.baseVersion !== 'number' || !Number.isInteger(body.baseVersion)) {
    throw new HttpError(400, 'bad_request', '日の始めの形式が不正です');
  }
  await requireMember(env, marketId, player.id);
  return forward(
    await stub(env, marketId).fetch('https://market/internal/day/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...identity(player) },
      body: JSON.stringify({ token: body.token, baseVersion: body.baseVersion }),
    }),
  );
}

/**
 * 営業の途中のセーブ（じろ7 4）。
 * POST /api/v1/market/:id/checkpoint {rev, baseVersion, token, sum, stateText} → 保存した（版）・断った（理由）。
 * GET  /api/v1/market/:id/checkpoint → 続きから始められるセーブ（なければ none）。中身は Durable Object が確かめる
 */
export async function checkpointApi(req: Request, env: Env, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  await requireMember(env, marketId, player.id);
  if (req.method === 'GET') {
    return passThrough(await stub(env, marketId).fetch('https://market/internal/checkpoint', { headers: identity(player) }));
  }
  // 本文（会社の状態。gzip で圧縮されていることがある）は解釈せずに Durable Object へ渡す
  const raw = await readStateBody(req, STATE_BODY_LIMITS);
  return forward(
    await stub(env, marketId).fetch('https://market/internal/checkpoint', {
      method: 'POST',
      headers: { 'Content-Type': raw.contentType, ...identity(player) },
      body: raw.bytes,
    }),
  );
}

/**
 * POST /api/v1/market/:id/day/commit {token, state} → 受け取った・受け取らなかった（理由）。
 * 本文（会社の状態）は Worker では解釈せず、Durable Object が確かめる。受け取らなかった日・上限を超えた日は監査記録に残す
 */
export async function commitDayApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const raw = await readStateBody(req, STATE_BODY_LIMITS);
  await requireMember(env, marketId, player.id);
  const b = await readBody(
    await stub(env, marketId).fetch('https://market/internal/day/commit', {
      method: 'POST',
      headers: { 'Content-Type': raw.contentType, ...identity(player) },
      body: raw.bytes,
    }),
  );
  const detail = { marketId, companyId: b.companyId ?? null, gameDate: b.gameDate ?? null };
  if (b.code === 'rejected') {
    ctx.waitUntil(audit(env.DB, { kind: 'market_day_rejected', playerId: player.id, detail: { ...detail, reasons: (Array.isArray(b.reject) ? b.reject : []).slice(0, 8) } }));
  } else if (b.code === 'expired') {
    ctx.waitUntil(audit(env.DB, { kind: 'market_day_expired', playerId: player.id, detail }));
  } else if (b.ok === true && Array.isArray(b.flags) && b.flags.length > 0 && b.duplicate !== true) {
    ctx.waitUntil(audit(env.DB, { kind: 'market_day_flagged', playerId: player.id, detail: { ...detail, reasons: b.flags.slice(0, 8) } }));
  }
  if (b.ok === true && Array.isArray(b.watch) && b.watch.length > 0 && b.duplicate !== true) {
    ctx.waitUntil(audit(env.DB, { kind: 'market_day_watch', playerId: player.id, detail: { ...detail, reasons: b.watch.slice(0, 8) } }));
  }
  return json(b);
}

/**
 * 月間ラーメン大賞（じろ8）: POST /api/v1/market/:id/contest {op: {kind: 'enter', menuId, call, comment} | {kind: 'vote', companyId}}。
 * 出品・投票の決まり（期間・1社1杯・1人1票・自分には入れられない）は Durable Object（core の contest.ts）が確かめる
 */
export async function contestMarketApi(req: Request, env: Env, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const body = await readJson(req, MARKET_BODY_LIMIT);
  const op = isObj(body) && isObj(body.op) ? body.op : null;
  const ok =
    op &&
    ((op.kind === 'enter' && typeof op.menuId === 'string' && op.menuId.length <= 32 && isObj(op.call) && Object.keys(op.call).length <= 8 && (op.comment === undefined || (typeof op.comment === 'string' && op.comment.length <= 100))) ||
      (op.kind === 'vote' && typeof op.companyId === 'string' && op.companyId.length <= 64));
  if (!ok) throw new HttpError(400, 'bad_contest', 'ラーメン大賞の操作の形式が不正です');
  await requireMember(env, marketId, player.id);
  return json(
    await readBody(
      await stub(env, marketId).fetch('https://market/internal/contest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...identity(player) },
        body: JSON.stringify({ op }),
      }),
    ),
  );
}

/**
 * JIRO BANK（docs/BANK_PLAN.md）: GET /api/v1/market/:id/bank → 銀行の様子（銀行の画面を開いたときだけ。?ws=1 なら金利の知らせの接続のトークンつき）。
 * POST /api/v1/market/:id/bank {rid, op, since?, device?} → 操作（口座開設・預金・引き出し・送金）。決まりは Durable Object（core の bank）が確かめる。
 * 送金は監査記録に残す
 */
export async function bankMarketApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  await requireMember(env, marketId, player.id);
  if (req.method === 'GET') {
    const res = await stub(env, marketId).fetch('https://market/internal/bank', { headers: identity(player) });
    if (new URL(req.url).searchParams.get('ws') !== '1' || !res.ok) return passThrough(res);
    const { token } = await signJoinToken(env, { roomId: `bank:${marketId}`, playerId: player.id, name: player.name, host: false });
    return json({ ...(await readBody(res)), ws: token });
  }
  const body = await readJson(req, MARKET_BODY_LIMIT);
  if (!isObj(body) || !isObj(body.op) || typeof body.rid !== 'string' || body.rid.length === 0 || body.rid.length > 64) {
    throw new HttpError(400, 'bad_bank_op', '銀行の操作の形式が不正です');
  }
  const res = await stub(env, marketId).fetch('https://market/internal/bank', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...identity(player) },
    body: JSON.stringify({ rid: body.rid, op: body.op, since: body.since, device: body.device }),
  });
  const { sent, ...b } = await readBody(res);
  if (isObj(sent)) ctx.waitUntil(audit(env.DB, { kind: 'bank_transfer', playerId: player.id, detail: { marketId, to: sent.to, amount: sent.amount } }));
  return json(b, res.status);
}

/** 銀行の金利の知らせ: GET /api/v1/market/:id/bank/ws?token=…（トークンは bankMarketApi が出したもの。銀行の画面を開いている間だけ） */
export async function bankConnect(req: Request, env: Env, marketId: string): Promise<Response> {
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'upgrade_required', 'WebSocket で接続してください');
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const p = await verifyJoinToken(env, new URL(req.url).searchParams.get('token'));
  if (!p || p.roomId !== `bank:${marketId}`) throw new HttpError(401, 'unauthorized', '銀行の接続のトークンが無効か期限切れです');
  const headers = new Headers();
  for (const [k, v] of req.headers) if (!k.toLowerCase().startsWith('x-jiro-')) headers.set(k, v);
  headers.set(MARKET_IDENTITY.playerId, p.playerId);
  return stub(env, marketId).fetch('https://market/internal/bank/ws', { headers });
}

/**
 * ミサイル（じろ8）: POST /api/v1/market/:id/missile。決まり（保管庫にあるか・営業中は撃てない など）は Durable Object が確かめる。
 * 統合修正 v2.0 WAR-002/003: 弾道ミサイルZは {pref}（都道府県の 2 桁のコード）、核ミサイル超は {weapon:'super', region}（地方。REGION_PREFS のキー）
 */
export async function missileMarketApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const body = await readJson(req, MARKET_BODY_LIMIT);
  // 地下の計画 2026-12-01: 会社は指定しない。兵器は保管庫のもの
  const superNuke = isObj(body) && body.weapon === 'super';
  const ok = isObj(body) && (superNuke ? typeof body.region === 'string' && Object.hasOwn(REGION_PREFS, body.region) : (body.weapon === undefined || body.weapon === 'z') && typeof body.pref === 'string' && /^\d{2}$/.test(body.pref));
  if (!ok) throw new HttpError(400, 'bad_missile', 'ミサイルの指定の形式が不正です');
  await requireMember(env, marketId, player.id);
  const send = superNuke ? { weapon: 'super', region: body.region } : { pref: body.pref };
  const r = await readBody(
    await stub(env, marketId).fetch('https://market/internal/missile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...identity(player) },
      body: JSON.stringify(send),
    }),
  );
  if (r.ok === true) ctx.waitUntil(audit(env.DB, { kind: 'market_missile', playerId: player.id, detail: { marketId, weapon: superNuke ? 'super' : 'z', area: superNuke ? body.region : body.pref, prefName: r.prefName ?? null, strikeId: r.strikeId ?? null } }));
  return json(r);
}

/**
 * 地下（地下の計画 2026-12-01）に入る: POST /api/v1/market/:id/underground/enter → {token, companyId, companyName, money}。
 * 入れるか（共通市場の会社・営業中の日がない）は市場の DO が決め、「地下にいる」札を付ける。トークンで地下の WebSocket につなぐ
 */
export async function undergroundEnterApi(req: Request, env: Env, ctx: ExecutionContext, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  await requireMember(env, marketId, player.id);
  // 端末の今の所持金（地下の画面に地上と同じ所持金を出す。前の版の端末は送らない）
  const body = await readJson(req, MARKET_BODY_LIMIT).catch(() => null);
  const money = isObj(body) && typeof body.money === 'number' && Number.isFinite(body.money) ? body.money : undefined;
  const res = await stub(env, marketId).fetch('https://market/internal/underground/enter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...identity(player) },
    // stores は店ごとの中身の印（SELECTION POKER の店舗の卓。数字か 'active' だけ）
    body: JSON.stringify({ ...(money !== undefined ? { money } : {}), ...(isObj(body) && isObj(body.stores) ? { stores: body.stores } : {}) }),
  });
  const b = await readBody(res);
  if (!res.ok || b.ok !== true) throw new HttpError(409, 'underground_refused', typeof b.message === 'string' ? b.message : '地下に入れません');
  const companyId = String(b.companyId);
  const companyName = String(b.companyName);
  const { token, exp } = await signJoinToken(env, { roomId: `ug:${marketId}:${companyId}`, playerId: player.id, name: companyName, host: false });
  ctx.waitUntil(audit(env.DB, { kind: 'underground_enter', playerId: player.id, detail: { marketId, companyId } }));
  return json({ ok: true, token, expiresAt: exp * 1000, companyId, companyName, money: b.money, armory: b.armory });
}

/**
 * 地下から出る: POST /api/v1/market/:id/underground/leave（本人だけ）。地上に戻ったのに地下にいる扱いのまま次の日を始められないとき
 * （オーナーの報告 2026-12-02）。地下の接続を閉じて台の席を立たせ、席にいなければ「地下にいる」札を外す。
 * 勝負・対局の途中で席が残るときは seated にそのゲームの名前（終わると外れる）
 */
export async function undergroundLeaveApi(env: Env, player: AuthedPlayer, marketId: string): Promise<Response> {
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  await requireMember(env, marketId, player.id);
  const res = await env.UNDERGROUND.get(env.UNDERGROUND.idFromName(marketId)).fetch('https://underground/internal/kick', { method: 'POST', body: JSON.stringify({ pid: player.id }) });
  const b = await readBody(res);
  const seated = typeof b.seated === 'string' ? b.seated : null;
  if (!seated) await stub(env, marketId).fetch('https://market/internal/underground/release', { method: 'POST', headers: identity(player) });
  return json({ ok: true, seated });
}

/** 地下の WebSocket: GET /api/v1/market/:id/underground/ws?token=…（トークンは undergroundEnterApi が出したもの） */
export async function undergroundConnect(req: Request, env: Env, marketId: string): Promise<Response> {
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'upgrade_required', 'WebSocket で接続してください');
  if (!isUuid(marketId)) throw new HttpError(404, 'market_not_found', '市場が見つかりません');
  const p = await verifyJoinToken(env, new URL(req.url).searchParams.get('token'));
  const prefix = `ug:${marketId}:`;
  if (!p || !p.roomId.startsWith(prefix)) throw new HttpError(401, 'unauthorized', '地下のトークンが無効か期限切れです。もう一度エレベーターに乗ってください');
  const headers = new Headers();
  for (const [k, v] of req.headers) if (!k.toLowerCase().startsWith('x-jiro-')) headers.set(k, v);
  headers.set(UG_IDENTITY.playerId, p.playerId);
  headers.set(UG_IDENTITY.name, encodeURIComponent(p.name));
  headers.set(UG_IDENTITY.marketId, marketId);
  headers.set(UG_IDENTITY.companyId, p.roomId.slice(prefix.length));
  return env.UNDERGROUND.get(env.UNDERGROUND.idFromName(marketId)).fetch('https://underground/ws', { method: 'GET', headers });
}
