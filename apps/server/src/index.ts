// Worker のエントリーポイント: API のルーティング、CORS、レート制限、認証（設計書 2.2 / 18）。
// 共同経営のリアルタイム処理は Durable Object（./room.ts の GameRoom）が担当する。

import { createAnonymous, gameVersion, profile } from './api/account';
import { connectRoom, createSession, joinSession, leaveSession } from './api/session';
import { rankingsApi, rewardsApi } from './api/ranking';
import { grantEndedCommunities, grantGlobalRewards } from './rank-store';
import { jstDateKey } from '@jiro/core';
import { actMarketApi, bankConnect, bankMarketApi, checkpointApi, commitDayApi, contestMarketApi, missileMarketApi, createMarketApi, creditBoxApi, creditMarketApi, deleteMarketApi, joinMarketApi, listMarketsApi, publicCommunitiesApi, retireCompanyApi, startDayApi, undergroundConnect, undergroundEnterApi, undergroundLeaveApi, updateMarketSettingsApi, viewMarketApi } from './api/market';
import { requirePlayer } from './auth';
import type { Env } from './env';
import { allowedOrigins, corsHeaders, dailyLimitError, errorResponse, HttpError, withCors } from './http';
import { HTTP_LIMITS, type KeyedLimiter } from './ratelimit';
import { ensureSchema } from './schema';
import { runSpecialSkip, SPECIAL_SKIP } from './special-skip';
import { log } from './util';

export { GameRoom } from './room';
export { MarketRoom } from './market';
export { UndergroundRoom } from './underground';
export type { Env } from './env';

function clientIp(req: Request): string {
  // Cloudflare の前段が付ける接続元IP（クライアントが付けたものは上書きされる）。ローカルでは無いことがある
  return req.headers.get('CF-Connecting-IP') ?? 'local';
}

function limit(l: KeyedLimiter, key: string): void {
  const retry = l.check(key);
  if (retry > 0) throw new HttpError(429, 'rate_limited', 'リクエストが多すぎます。しばらく待ってから再度お試しください', { retryAfter: retry }, { 'Retry-After': String(retry) });
}

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method;
  const ip = clientIp(req);

  if (path === '/api/v1/game-version' && m === 'GET') {
    limit(HTTP_LIMITS.api, ip);
    return gameVersion(env);
  }
  // ここから先は D1 を使う。テーブルがまだ無ければ作る（インスタンスごとに最初の1回だけ確認する）
  await ensureSchema(env.DB);
  if (path === '/api/v1/auth/anonymous' && m === 'POST') {
    limit(HTTP_LIMITS.auth, ip);
    return createAnonymous(req, env, ctx);
  }
  // 地下の WebSocket（地下の計画 2026-12-01）。トークンは地下に入る API が出す
  const ugWs = /^\/api\/v1\/market\/([^/]+)\/underground\/ws$/.exec(path);
  if (ugWs && m === 'GET') {
    limit(HTTP_LIMITS.ws, ip);
    return undergroundConnect(req, env, decodeURIComponent(ugWs[1]!));
  }
  // JIRO BANK の金利の知らせ（銀行の画面を開いている間だけ。docs/BANK_PLAN.md）
  const bankWs = /^\/api\/v1\/market\/([^/]+)\/bank\/ws$/.exec(path);
  if (bankWs && m === 'GET') {
    limit(HTTP_LIMITS.ws, ip);
    return bankConnect(req, env, decodeURIComponent(bankWs[1]!));
  }
  const ws = /^\/api\/v1\/room\/([^/]+)\/ws$/.exec(path);
  if (ws && m === 'GET') {
    limit(HTTP_LIMITS.ws, ip);
    return connectRoom(req, env, decodeURIComponent(ws[1]!));
  }
  const saveSlot = /^\/api\/v1\/save\/([^/]+)$/.exec(path);
  const marketView = /^\/api\/v1\/market\/([^/]+)$/.exec(path);
  const marketAct = /^\/api\/v1\/market\/([^/]+)\/act$/.exec(path);
  const marketDay = /^\/api\/v1\/market\/([^/]+)\/day\/(start|commit)$/.exec(path);
  const marketRetire = /^\/api\/v1\/market\/([^/]+)\/retire$/.exec(path);
  const marketSettings = /^\/api\/v1\/market\/([^/]+)\/settings$/.exec(path);
  const marketCredit = /^\/api\/v1\/market\/([^/]+)\/credit$/.exec(path);
  // 月間ラーメン大賞（じろ8）
  const marketContest = /^\/api\/v1\/market\/([^/]+)\/contest$/.exec(path);
  // JIRO BANK（docs/BANK_PLAN.md）
  const marketBank = /^\/api\/v1\/market\/([^/]+)\/bank$/.exec(path);
  // 地下に入る（地下の計画 2026-12-01）
  const marketUnderground = /^\/api\/v1\/market\/([^/]+)\/underground\/enter$/.exec(path);
  const marketUgLeave = /^\/api\/v1\/market\/([^/]+)\/underground\/leave$/.exec(path);
  // 核ミサイル（じろ8）
  const marketMissile = /^\/api\/v1\/market\/([^/]+)\/missile$/.exec(path);
  // 企業間の貸し借りの届け物（営業中の端末がすぐ受け取る）
  const marketCreditBox = /^\/api\/v1\/market\/([^/]+)\/credit\/(inbox|ack)$/.exec(path);
  // 営業の途中のセーブ（じろ7 4）
  const marketCheckpoint = /^\/api\/v1\/market\/([^/]+)\/checkpoint$/.exec(path);
  const rankingPath = path === '/api/v1/rankings' || path === '/api/v1/rewards';
  const known =
    path === '/api/v1/profile' ||
    path === '/api/v1/save' ||
    path === '/api/v1/session/create' ||
    path === '/api/v1/session/join' ||
    path === '/api/v1/session/leave' ||
    path === '/api/v1/markets' ||
    path === '/api/v1/communities' ||
    saveSlot !== null ||
    marketView !== null ||
    marketAct !== null ||
    marketDay !== null ||
    marketRetire !== null ||
    marketSettings !== null ||
    marketCredit !== null ||
    marketContest !== null ||
    marketBank !== null ||
    marketMissile !== null ||
    marketUnderground !== null ||
    marketUgLeave !== null ||
    marketCreditBox !== null ||
    marketCheckpoint !== null ||
    rankingPath;
  if (!known) throw new HttpError(404, 'not_found', 'API が見つかりません');

  // ここから先は認証が必要
  limit(HTTP_LIMITS.api, ip);
  const player = await requirePlayer(req, env, ctx);

  if (path === '/api/v1/profile' && m === 'GET') return profile(env, player);
  // ひとりプレイ・共同経営のクラウドセーブは廃止した（オーナーの判断 2026-11-13）。前の版の端末からの要求には 410 を返す
  if (path === '/api/v1/save' || saveSlot) throw new HttpError(410, 'cloud_save_removed', 'クラウドセーブは終了しました（セーブはこの端末に保存されます。クラウドに保存できるのはオンライン市場だけです）');
  if (path === '/api/v1/session/create' && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return createSession(req, env, ctx, player);
  }
  if (path === '/api/v1/session/join' && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return joinSession(req, env, ctx, player);
  }
  if (path === '/api/v1/session/leave' && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return leaveSession(req, env, ctx, player);
  }
  // 共通市場（docs/MARKET_RANKING_PLAN.md）
  if (path === '/api/v1/markets' && m === 'GET') return listMarketsApi(env, player);
  if (path === '/api/v1/communities' && m === 'GET') return publicCommunitiesApi(env);
  if (marketRetire && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return retireCompanyApi(env, ctx, player, decodeURIComponent(marketRetire[1]!));
  }
  if (marketCreditBox && ((marketCreditBox[2] === 'inbox' && m === 'GET') || (marketCreditBox[2] === 'ack' && m === 'POST'))) {
    limit(HTTP_LIMITS.session, player.id);
    return creditBoxApi(req, env, player, decodeURIComponent(marketCreditBox[1]!), marketCreditBox[2] as 'inbox' | 'ack');
  }
  if (marketUgLeave && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return undergroundLeaveApi(env, player, decodeURIComponent(marketUgLeave[1]!));
  }
  if (marketUnderground && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return undergroundEnterApi(req, env, ctx, player, decodeURIComponent(marketUnderground[1]!));
  }
  if (marketMissile && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return missileMarketApi(req, env, ctx, player, decodeURIComponent(marketMissile[1]!));
  }
  if (marketBank && (m === 'GET' || m === 'POST')) {
    limit(HTTP_LIMITS.session, player.id);
    return bankMarketApi(req, env, ctx, player, decodeURIComponent(marketBank[1]!));
  }
  if (marketContest && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return contestMarketApi(req, env, player, decodeURIComponent(marketContest[1]!));
  }
  if (marketCredit && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return creditMarketApi(req, env, ctx, player, decodeURIComponent(marketCredit[1]!));
  }
  if (marketSettings && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return updateMarketSettingsApi(req, env, ctx, player, decodeURIComponent(marketSettings[1]!));
  }
  if (marketView && marketView[1] === 'create' && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return createMarketApi(req, env, ctx, player);
  }
  if (marketView && marketView[1] === 'join' && m === 'POST') {
    limit(HTTP_LIMITS.session, player.id);
    return joinMarketApi(req, env, ctx, player);
  }
  if (marketView && m === 'GET') return viewMarketApi(req, env, player, decodeURIComponent(marketView[1]!));
  if (marketView && m === 'DELETE') {
    limit(HTTP_LIMITS.session, player.id);
    return deleteMarketApi(env, ctx, player, decodeURIComponent(marketView[1]!));
  }
  if (marketAct && m === 'POST') {
    limit(HTTP_LIMITS.market, player.id);
    return actMarketApi(req, env, player, decodeURIComponent(marketAct[1]!));
  }
  // ランキングと報酬
  if (path === '/api/v1/rankings' && m === 'GET') return rankingsApi(req, env, ctx, player);
  if (path === '/api/v1/rewards' && m === 'GET') return rewardsApi(env, player);
  if (marketCheckpoint && (m === 'POST' || m === 'GET')) {
    // 保存はクラウドセーブと同じ回数の上限（数分ごとの自動保存と、手動・画面を閉じるとき）
    limit(m === 'POST' ? HTTP_LIMITS.save : HTTP_LIMITS.market, player.id);
    return checkpointApi(req, env, player, decodeURIComponent(marketCheckpoint[1]!));
  }
  if (marketDay && m === 'POST') {
    limit(HTTP_LIMITS.market, player.id);
    const id = decodeURIComponent(marketDay[1]!);
    return marketDay[2] === 'start' ? startDayApi(req, env, player, id) : commitDayApi(req, env, ctx, player, id);
  }
  throw new HttpError(405, 'method_not_allowed', 'このメソッドは使えません');
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = req.headers.get('Origin');
    const allowed = allowedOrigins(env.ALLOWED_ORIGINS);
    const cors = corsHeaders(origin, allowed);
    // 許可していないオリジンのブラウザからの要求は拒否する（ネイティブアプリ等の Origin なしは通す）
    if (origin !== null && !allowed.has(origin)) {
      return withCors(errorResponse(new HttpError(403, 'origin_not_allowed', 'このオリジンからは利用できません')), {});
    }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      return withCors(await route(req, env, ctx), cors);
    } catch (e) {
      if (e instanceof HttpError) return withCors(errorResponse(e), cors);
      // 予期しないエラー。URL のクエリ（参加トークン）や Authorization はログに出さない
      log('error', 'unhandled', { method: req.method, path: new URL(req.url).pathname, error: String((e as Error)?.stack ?? e) });
      const limited = dailyLimitError(e);
      if (limited) return withCors(errorResponse(limited), cors);
      return withCors(errorResponse(new HttpError(500, 'internal_error', 'サーバーでエラーが発生しました')), cors);
    }
  },
  /** 毎日の定時の処理（JST 1:30。wrangler.jsonc の triggers）: 昨日で終わった週・月・年の全体ランキングの上位に称号 */
  async scheduled(ev: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (ev.cron === SPECIAL_SKIP.cron) {
      ctx.waitUntil(runSpecialSkip(env, Date.now()));
      return;
    }
    ctx.waitUntil(
      (async () => {
        await ensureSchema(env.DB);
        const n = await grantGlobalRewards(env.DB, jstDateKey(Date.now()), Date.now());
        const f = await grantEndedCommunities(env.DB, Date.now());
        log('info', 'global_rewards', { granted: n, final: f });
      })().catch((e: unknown) => log('error', 'global_rewards_failed', { error: String(e) })),
    );
  },
} satisfies ExportedHandler<Env>;
