// バックエンド（Cloudflare Workers）の HTTP API クライアント（設計書 18.1）。

import type { Action, ActionResult, ArmorySummary, CheckpointMeta, CommitResult, CreditOp, DayTicket, DeliveryView, GameState, SaveFile, ServerOp } from '@jiro/core';
import { bodyOf, packJson, type PackedBody } from './packed';

const URL_KEY = 'jiro.serverUrl';
const AUTH_KEY = 'jiro.auth';

export function defaultServerUrl(): string {
  try {
    const saved = localStorage.getItem(URL_KEY);
    if (saved) return saved;
  } catch {
    // 無視
  }
  return (import.meta.env.VITE_SERVER_URL as string | undefined) ?? '';
}

export function rememberServerUrl(url: string): void {
  try {
    localStorage.setItem(URL_KEY, url);
  } catch {
    // 無視
  }
}

export interface Auth {
  playerId: string;
  token: string;
  server: string;
}

/** 参加している市場（自分の会社の状態つき） */
export interface MyMarket {
  marketId: string;
  code: string;
  name: string;
  createdAt: number;
  isOwner: boolean;
  endsAt?: number | null;
  ended?: boolean;
  entry?: string;
  companyId?: string | null;
  companyName?: string | null;
  companyStatus?: string | null;
  /** ほかのプレイヤーの会社の数（市場を消すときの確認に出す） */
  otherCompanies?: number;
}

/** 公開のコミュニティ */
export interface PublicCommunity {
  marketId: string;
  name: string;
  description: string;
  entry: string;
  aiFill: boolean;
  maxCompanies: number;
  periodDays: number | null;
  endsAt: number | null;
  cityCode?: string | null;
  cityName?: string;
  players: number;
  createdAt: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
  ) {
    super(message);
  }
}

/** 市場の様子のうち、自分の会社の状態と、その中身の目印 */
interface MarketMine {
  state?: GameState;
  stateTag?: string;
}

/** 開発中と E2E だけ: 使い回す会社の状態が、受け取ったときのままか（初めて見る状態は覚える） */
const receivedStates = new WeakMap<object, string>();
function checkUntouched(state: GameState | undefined): void {
  if (!state) return;
  const text = JSON.stringify(state);
  const was = receivedStates.get(state);
  if (was === undefined) receivedStates.set(state, text);
  else if (was !== text) throw new Error('市場の様子の会社の状態が、受け取ったあとに書き換えられています');
}

export class Api {
  constructor(public readonly base: string) {}

  static normalize(url: string): string {
    return url.trim().replace(/\/+$/, '');
  }

  private async req<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
    } catch (e) {
      throw new ApiError(`サーバーに接続できません（${(e as Error).message}）`, 0, null);
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (!res.ok) {
      const msg = (body as { error?: string; message?: string } | null)?.error ?? (body as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
      throw new ApiError(msg, res.status, body);
    }
    return body as T;
  }

  version(): Promise<{ gameVersion: string; minClientVersion: string; protocol: number }> {
    return this.req('/api/v1/game-version');
  }

  async auth(name: string): Promise<Auth> {
    // 同じサーバーの認証情報があれば使い回す
    try {
      const raw = localStorage.getItem(AUTH_KEY);
      if (raw) {
        const a = JSON.parse(raw) as Auth;
        if (a.server === this.base && a.token) {
          try {
            await this.req('/api/v1/profile', { token: a.token });
            return a;
          } catch (e) {
            if (!(e instanceof ApiError) || e.status !== 401) throw e;
          }
        }
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) throw e;
    }
    const r = await this.req<{ playerId: string; token: string }>('/api/v1/auth/anonymous', { method: 'POST', body: JSON.stringify({ name }) });
    const a: Auth = { ...r, server: this.base };
    try {
      localStorage.setItem(AUTH_KEY, JSON.stringify(a));
    } catch {
      // 無視
    }
    return a;
  }

  createRoom(token: string): Promise<{ roomId: string; code: string; joinToken: string }> {
    return this.req('/api/v1/session/create', { method: 'POST', token, body: '{}' });
  }

  joinRoom(token: string, code: string): Promise<{ roomId: string; joinToken: string; code?: string }> {
    return this.req('/api/v1/session/join', { method: 'POST', token, body: JSON.stringify({ code: code.trim().toUpperCase() }) });
  }

  leaveRoom(token: string, roomId: string): Promise<unknown> {
    return this.req('/api/v1/session/leave', { method: 'POST', token, body: JSON.stringify({ roomId }) });
  }

  // ── 共通市場（docs/MARKET_RANKING_PLAN.md） ──

  createMarket(token: string, name: string, companyName: string, settings?: Record<string, unknown>): Promise<{ marketId: string; code: string; name: string }> {
    return this.req('/api/v1/market/create', { method: 'POST', token, body: JSON.stringify({ name, companyName, settings }) });
  }

  /**
   * 市場に入る。to: 招待コード、または公開の市場の id。bring: 終わった市場の自分の会社を持っていく（育てた企業で参加できる市場だけ）
   */
  joinMarket(token: string, to: { code: string } | { marketId: string }, companyName: string, bring?: { marketId: string; companyId: string }): Promise<{ marketId: string; companyId: string | null }> {
    const target = 'code' in to ? { code: to.code.trim().toUpperCase() } : { marketId: to.marketId };
    return this.req('/api/v1/market/join', { method: 'POST', token, body: JSON.stringify({ ...target, companyName, ...(bring ? { bring } : {}) }) });
  }

  listMarkets(token: string): Promise<{ markets: MyMarket[] }> {
    return this.req('/api/v1/markets', { token });
  }

  /** 公開のコミュニティの一覧（終わる前・空きのあるもの） */
  publicCommunities(token: string): Promise<{ communities: PublicCommunity[] }> {
    return this.req('/api/v1/communities', { token });
  }

  /** 自分が作った市場を消す（ほかの人の会社も消える。称号は残る） */
  deleteMarket(token: string, marketId: string): Promise<{ ok: boolean }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}`, { method: 'DELETE', token });
  }

  /** 市場の設定を変える（作った人だけ） */
  updateMarketSettings(
    token: string,
    marketId: string,
    patch: { name?: string; description?: string; visibility?: 'public' | 'invite'; aiFill?: boolean; maxCompanies?: number },
  ): Promise<{ ok: boolean; name: string }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/settings`, { method: 'POST', token, body: JSON.stringify(patch) });
  }

  /** 会社を引退させる（競争中でも抜けられる。記録は残る） */
  retireCompany(token: string, marketId: string): Promise<{ ok: boolean }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/retire`, { method: 'POST', token, body: '{}' });
  }

  /** 企業間の貸し借り（申し込む・承認する・断る・取り消す・前倒しで返す。cid が同じなら二度実行しない） */
  creditMarket(token: string, marketId: string, cid: string, op: CreditOp): Promise<{ ok: boolean; reason?: string; creditId?: string; status?: string; duplicate?: boolean; inbox?: DeliveryView[] }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/credit`, { method: 'POST', token, body: JSON.stringify({ cid, op }) });
  }

  /** 企業間の貸し借りの届け物（端末で営業中の会社が受け取るお金）。すぐ反映（2026-11-13） */
  creditInbox(token: string, marketId: string, since?: number): Promise<{ ok: boolean; inbox?: DeliveryView[]; sync?: { version: number; ops?: ServerOp[]; reload?: true } }> {
    // since: 端末が持っている会社の状態の版。あれば、サーバーが動かした差分（company-money.ts）も一緒に返る
    const q = since !== undefined ? `?since=${since}` : '';
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/credit/inbox${q}`, { token });
  }

  /** 核ミサイル（じろ8）: ライバル企業の店を選んで撃つ（その都道府県の店すべてが対象） */
  /** 核ミサイルを撃つ（保管庫の核ミサイルで、着弾させる都道府県を選ぶ。地下の計画 2026-12-01） */
  /** ミサイルを撃つ（弾道ミサイルZは都道府県のコード、核ミサイル超は地方。統合修正 v2.0） */
  missileMarket(
    token: string,
    marketId: string,
    area: string,
    weapon: 'z' | 'super' = 'z',
  ): Promise<{ ok: boolean; reason?: string; prefName?: string; targets?: number; missiles?: number; superNukes?: number }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/missile`, { method: 'POST', token, body: JSON.stringify(weapon === 'super' ? { weapon, region: area } : { pref: area }) });
  }

  /** 月間ラーメン大賞（じろ8）: 出品（メニューの設定）・投票 */
  contestMarket(token: string, marketId: string, op: { kind: 'enter'; menuId: string; call: Record<string, number>; comment: string } | { kind: 'vote'; companyId: string }): Promise<{ ok: boolean; reason?: string }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/contest`, { method: 'POST', token, body: JSON.stringify({ op }) });
  }

  /** 株式（docs/STOCK_PLAN.md）: 株式市場の様子（証券の画面を開いたときだけ） */
  stocks<T>(token: string, marketId: string, withDetail?: string | null): Promise<T> {
    // withDetail: その銘柄の詳しい様子（detail）も同じ通信で（無料枠の要求数を減らす）
    const q = withDetail ? `?c=${encodeURIComponent(withDetail)}&all=1` : '';
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/stocks${q}`, { token });
  }

  /** 1 つの銘柄の詳しい様子（板・約定・日足・内訳。銘柄を開いたときだけ） */
  stockDetail<T>(token: string, marketId: string, companyId: string): Promise<T> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/stocks?c=${encodeURIComponent(companyId)}`, { token });
  }

  /** 株式の操作（要求 ID で一度だけ。送り直してよい）。端末で営業中なら、お金の預かり・返金の届け物（inbox）も返る */
  stockOp(token: string, marketId: string, rid: string, op: { kind: string } & Record<string, unknown>): Promise<{ ok: boolean; reason?: string; data?: { text?: string }; inbox?: DeliveryView[] }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/stocks`, { method: 'POST', token, body: JSON.stringify({ rid, op }) });
  }

  /** 届け物を入れた・断ったの返事 */
  creditAck(token: string, marketId: string, acks: { id: string; applied: boolean }[]): Promise<{ ok: boolean }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/credit/ack`, { method: 'POST', token, body: JSON.stringify({ acks }) });
  }

  /**
   * 市場の今。prev: 前に受け取ったもの（見るだけの画面用）。自分の会社の状態が変わっていなければ、サーバーは状態を省くので前のものを使う
   * （店の多い会社の状態は数 MB。docs/CLOUDFLARE_OPTIMIZATION_PLAN.md の C1）。使い回すので、受け取った状態は書き換えない
   * （書き換えるときは写してから。開発中と E2E では、書き換えていたら止める）
   */
  async viewMarket<T extends { mine: MarketMine | null }>(token: string, marketId: string, prev?: T | null): Promise<T> {
    const old = prev?.mine;
    const have = old?.state && old.stateTag ? old.stateTag : null;
    const v = await this.req<T>(`/api/v1/market/${encodeURIComponent(marketId)}${have ? `?have=${have}` : ''}`, { token });
    if (v.mine && !v.mine.state && have && v.mine.stateTag === have) v.mine.state = old!.state;
    if (import.meta.env.DEV) checkUntouched(v.mine?.state);
    return v;
  }

  actMarket(token: string, marketId: string, cid: string, action: Action): Promise<ActionResult & { duplicate?: boolean }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/act`, { method: 'POST', token, body: JSON.stringify({ cid, action }) });
  }

  /** 端末で1日を始める（その日の条件をもらう）。baseVersion: 端末が持っている会社の状態の版 */
  startMarketDay(token: string, marketId: string, dayToken: string, baseVersion: number): Promise<{ ok: boolean; ticket: DayTicket }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/day/start`, { method: 'POST', token, body: JSON.stringify({ token: dayToken, baseVersion }) });
  }

  /** 1日の終わりの状態を送る（爆発事故の控えは送らない。サーバーが確かめて受け取る） */
  async commitMarketDay(token: string, marketId: string, dayToken: string, state: GameState): Promise<CommitResult & { companyId: string | null }> {
    return this.commitMarketDayPacked(token, marketId, await packJson(Api.commitBody(dayToken, state)));
  }

  /** 送る本文の JSON（送信待ちに残しておき、通信が戻ったら同じ本文を送り直す。じろ7 5-5） */
  static commitBody(dayToken: string, state: GameState): string {
    return JSON.stringify({ token: dayToken, state }, (k, v: unknown) => (k === 'prepSnapshot' ? null : v));
  }

  /** 日の確定の本文を送る（gzip で圧縮した本文か JSON） */
  commitMarketDayPacked(token: string, marketId: string, p: PackedBody): Promise<CommitResult & { companyId: string | null }> {
    const b = bodyOf(p);
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/day/commit`, { method: 'POST', token, body: b.body, headers: { 'content-type': b.contentType } });
  }

  /** 営業の途中のセーブ（じろ7 4）。stateText のチェックサムを sum に入れる。サーバーが確かめてから保存した版を返す。本文は gzip で圧縮して送る */
  async saveCheckpoint(token: string, marketId: string, cp: { rev: number; baseVersion: number; token: string; sum: string; stateText: string }): Promise<{ ok: boolean; rev: number; savedAt: number }> {
    const b = bodyOf(await packJson(JSON.stringify(cp)));
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/checkpoint`, { method: 'POST', token, body: b.body, headers: { 'content-type': b.contentType } });
  }

  /** 続きから始められる途中のセーブ（なければ ok: false） */
  loadCheckpoint(token: string, marketId: string): Promise<{ ok: boolean; code?: string; meta?: CheckpointMeta; stateText?: string }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/checkpoint`, { token });
  }

  /** ランキング（board: community / fresh / grown、scope: week / month / year / total、metric: overall など） */
  rankings<T>(token: string, q: { board: string; scope: string; metric: string; marketId?: string; date?: string }): Promise<T> {
    const p = new URLSearchParams({ board: q.board, scope: q.scope, metric: q.metric });
    if (q.marketId) p.set('marketId', q.marketId);
    if (q.date) p.set('date', q.date);
    return this.req(`/api/v1/rankings?${p.toString()}`, { token });
  }

  /** 自分の称号（報酬） */
  rewards<T>(token: string): Promise<T> {
    return this.req('/api/v1/rewards', { token });
  }

  /** 地下に入る（地下の計画 2026-12-01。共通市場の会社・閉店後だけ。地下の WebSocket のトークンが返る） */
  undergroundEnter(token: string, marketId: string, money?: number, stores?: Record<string, string>): Promise<{ ok: boolean; token: string; companyId: string; companyName: string; money: number; armory?: ArmorySummary }> {
    // money: 端末の今の所持金（閉店後に手元で使った分を含む。地下の画面に地上と同じ所持金を出す）
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/underground/enter`, { method: 'POST', token, body: JSON.stringify({ ...(money !== undefined ? { money } : {}), ...(stores ? { stores } : {}) }) });
  }

  /** 地下から出る（地上に戻ったのに地下にいる扱いのままのとき。seated はまだ席が残っている台のゲーム） */
  undergroundLeave(token: string, marketId: string): Promise<{ ok: boolean; seated: string | null }> {
    return this.req(`/api/v1/market/${encodeURIComponent(marketId)}/underground/leave`, { method: 'POST', token, body: '{}' });
  }

  undergroundWsUrl(marketId: string, ugToken: string): string {
    const u = new URL(`${this.base}/api/v1/market/${encodeURIComponent(marketId)}/underground/ws`);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    u.searchParams.set('token', ugToken);
    return u.toString();
  }

  wsUrl(roomId: string, joinToken: string): string {
    const u = new URL(`${this.base}/api/v1/room/${encodeURIComponent(roomId)}/ws`);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    u.searchParams.set('token', joinToken);
    return u.toString();
  }
}
