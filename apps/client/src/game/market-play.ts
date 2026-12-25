// 共通市場の企業を端末で営業する（docs/MARKET_RANKING_PLAN.md。オーナーの判断 1: 端末で処理し、1日ごとにサーバーへ送る）。
// 日の始めにサーバーから「その日の条件」（客の取り合いの倍率など）をもらい、営業の終わり（閉店して精算したとき）にその日の結果を確定して送る
// （じろ7 5。前は「翌日の仕込みへ」を押したあとに送っていた）。送れるまで次の日の営業は始められない（判断 1d）。
// 送れなかった日は端末に「送信待ち」として残し、通信が戻ったら同じ本文を送り直す（同じ日の条件の ID なので、サーバーは二重に数えない）。
// 受け取られなかった日は、サーバーの前の日の状態からやり直す（判断 1b）。
// 営業の途中の状態はサーバーに「途中のセーブ」として保存でき（じろ7 4）、次に始めるときはそこから続ける。
// 会社の状態はサーバーにあり、端末のセーブのスロットには保存しない。

import { applyDeliveries, applyServerOp, checksum, ensureStartingUnlocks, hasPrepSnapshot, serverOpConflict, storeDisplayName, takePrepSnapshot, type Action, type ActionResult, type CheckpointMeta, type CommitResult, type DayTicket, type DeliveryView, type GameState, type ServerOp } from '@jiro/core';
import { Api, ApiError, type Auth } from '../net/api';
import { packJson, type PackedBody } from '../net/packed';
import { LocalHost } from './host';

/** 市場の営業では使えない操作（新しいキャリア・開発用のイベント・チュートリアル） */
const BLOCKED: ReadonlySet<Action['type']> = new Set<Action['type']>(['giveUp', 'debugEvent', 'tutorial']);

/** 市場の営業の進行役（ひとりプレイと同じ LocalHost。使えない操作だけ断る） */
export class MarketHost extends LocalHost {
  constructor(
    state: GameState,
    playerId: string,
    readonly session: MarketSession,
  ) {
    // 共通市場の会社: 武器は保管庫では買えず、地下の闇取引所で買う（地下の計画 2026-12-01）
    state.onlineMarket = true;
    super(state, playerId);
  }

  override async act(a: Action): Promise<ActionResult> {
    if (a && BLOCKED.has(a.type)) return { ok: false, reason: '市場の営業では使えません' };
    if (a && a.type === 'openShop' && !this.session.ticket) {
      // その日の条件をまだもらっていない（前の日を送ったあと、0時の計算中だった など）: ここでもらう
      if (this.session.hasPending()) return { ok: false, reason: '前の日をサーバーへ送れていないため、まだ開店できません（送信待ち）' };
      // サーバーの会社の状態が新しくなっていれば（地下カジノ・企業間の貸し借りのお金など）、差分を受け取って追いついてからもらう
      const t = await this.session.startTicketSynced(this.state);
      if (!t.ok && t.code === 'stale') {
        // 差分がつながらない（0時の計算・経営の画面の操作など）: 読み直す
        this.session.onStale?.();
        return { ok: false, reason: 'サーバーの会社の状態が新しくなったため、読み直します' };
      }
      if (!t.ok) return { ok: false, reason: t.code === 'sync_pending' || t.code === 'syncing' ? '0時の計算中です。終わってから開店できます' : t.message };
      prepareState(this.state, t.ticket);
    }
    return super.act(a);
  }
}

export interface MarketViewLite {
  mine: { state: GameState; stateTag?: string; progress: { stateVersion: number; lastProcessedGameDate: number }; checkpoint?: CheckpointMeta | null } | null;
  clock: { syncPending: boolean };
}

export type BeginResult =
  | { ok: true; state: GameState; ticket: DayTicket; resumed: CheckpointMeta | null; sentPending: CommitResult | null }
  | { ok: false; code: string; message: string };

function newToken(): string {
  const r = (globalThis.crypto as Crypto | undefined)?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `d-${r}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
}

export function errorCode(e: unknown): { code: string; message: string } {
  // サーバーに届かなかった（通信が切れている・サーバーが落ちている）: 送り直せば届くかもしれない
  if (e instanceof ApiError && e.status === 0) return { code: 'network', message: e.message };
  if (e instanceof ApiError) {
    const b = e.body as { code?: string; error?: string; message?: string } | null;
    return { code: b?.code ?? b?.error ?? 'error', message: b?.message ?? b?.error ?? e.message };
  }
  return { code: 'network', message: (e as Error)?.message ?? String(e) };
}

/** 端末に残す送信待ち（その日の条件の ID・営業日・送る本文。enc が gzip なら body は圧縮した本文の base64） */
interface PendingCommit {
  token: string;
  gameDate: number;
  body: string;
  /** 本文の形（前の版の送信待ちにはない = JSON） */
  enc?: PackedBody['enc'];
  savedAt: number;
}

export type CommitOutcome = CommitResult | { ok: false; code: 'network'; reason: string };

/**
 * 確定の返事に入っていた出店の範囲を、端末の会社の状態に入れる。範囲はサーバーが確定のあとに広げるので、
 * 入れないと店内の経営画面が広がる前の範囲で判定して、条件を満たしていても出店できなかった（オーナーの報告 2026-12-16）
 */
export function applyCommitRange(state: GameState, r: CommitOutcome): void {
  if (!r.ok || !('range' in r) || r.range === undefined) return;
  if (r.range) state.company.marketRange = { city: r.range.city, scope: r.range.scope };
  else delete state.company.marketRange;
}

export class MarketSession {
  ticket: DayTicket | null = null;
  version = 0;
  /** 最後に保存した途中のセーブの版（0 = まだ） */
  cpRev = 0;
  /** 途中のセーブを止めた理由（ほかの端末で進んでいるなど） */
  cpBlocked: string | null = null;
  /** 確定した最後の営業日 */
  committedDay: number | null = null;
  /** サーバーの会社の状態が端末より新しいとわかったとき（読み直す。App が入れる） */
  onStale: (() => void) | null = null;
  /** 企業間の貸し借りのお金を入れた・断ったとき（知らせる。App が入れる） */
  onCredit: ((r: { amount: number; memo: string; applied: boolean }[]) => void) | null = null;
  /** サーバーで店の持ち主が変わったとき（SELECTION POKER の店舗の卓。失った店・手に入れた店の名前。App が入れる） */
  onStores: ((lost: string[], got: string[]) => void) | null = null;
  /** JIRO BANK の口座に、ほかの会社からの送金が届いていた（差し引きの増えた額） */
  onTransfer: ((amount: number) => void) | null = null;
  private creditSyncing = false;
  private catching: Promise<'ok' | 'reload' | 'network'> | null = null;

  constructor(
    readonly api: Api,
    readonly auth: Auth,
    readonly marketId: string,
  ) {}

  private get pendingKey(): string {
    return `jiro.market.pending.${this.marketId}`;
  }

  /** 送信待ちの日（なければ null） */
  pending(): PendingCommit | null {
    try {
      const v = localStorage.getItem(this.pendingKey);
      if (!v) return null;
      const p = JSON.parse(v) as PendingCommit;
      return typeof p.token === 'string' && typeof p.body === 'string' && (p.enc === undefined || p.enc === 'json' || p.enc === 'gzip') ? p : null;
    } catch {
      return null;
    }
  }

  hasPending(): boolean {
    return this.pending() !== null;
  }

  private setPending(p: PendingCommit | null): void {
    try {
      if (p) localStorage.setItem(this.pendingKey, JSON.stringify(p));
      else localStorage.removeItem(this.pendingKey);
    } catch {
      // 保存できない端末（プライベートブラウズなど）: 送信待ちは画面を開いている間だけ
    }
  }

  /**
   * サーバーの会社の状態を読み、その日を始める（すでに始めた日があればその続き）。
   * 送信待ちの日があれば、先に送る（送れなければ始めない）。途中のセーブがあれば、そこから続ける。状態が古ければ読み直してもう一度。
   * seen: 市場の画面がもう受け取っている様子（会社の状態が同じなら、サーバーは送らずに済む。店の多い会社では数 MB）
   */
  async begin(seen: MarketViewLite | null = null): Promise<BeginResult> {
    let sentPending: CommitResult | null = null;
    if (this.hasPending()) {
      const r = await this.flushPending();
      if (!r.ok && r.code === 'network') return { ok: false, code: 'pending', message: `送信待ちの日があります。通信できるところで、もう一度始めてください（${r.reason}）` };
      sentPending = r as CommitResult;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      let v: MarketViewLite;
      try {
        v = await this.api.viewMarket<MarketViewLite>(this.auth.token, this.marketId, seen);
      } catch (e) {
        const c = errorCode(e);
        return { ok: false, code: c.code === 'network' ? 'network' : c.code, message: `市場を読み込めませんでした（${c.message}）。通信を確かめて、もう一度始めてください` };
      }
      if (!v.mine) return { ok: false, code: 'not_member', message: 'この市場に企業がありません' };
      // 市場の画面と同じ物を受け取ったときは写す（営業で書き換えるため）
      let state = v.mine.state === seen?.mine?.state ? structuredClone(v.mine.state) : v.mine.state;
      this.version = v.mine.progress.stateVersion;
      this.committedDay = state.phase === 'closed' && state.finalizedDay === state.day ? state.day : null;
      const r = await this.startTicket();
      if (r.ok) {
        // 途中のセーブ（同じ日の続き）があれば、そこから
        let resumed: CheckpointMeta | null = null;
        const cp = v.mine.checkpoint;
        this.cpRev = cp?.rev ?? 0;
        if (cp && cp.token === r.ticket.token && cp.baseVersion === this.version) {
          // 続きのセーブがあるのに読めないときは、黙って最初からやり直さない（前は読めないと、その日の営業が消えていた）
          const loaded = await this.loadCheckpoint(3);
          if (!loaded) return { ok: false, code: 'checkpoint', message: '途中のセーブを読み込めませんでした（セーブはサーバーに残っています）。通信を確かめて、もう一度始めてください' };
          state = loaded.state;
          resumed = loaded.meta;
        }
        prepareState(state, r.ticket);
        return { ok: true, state, ticket: r.ticket, resumed, sentPending };
      }
      if (r.code !== 'stale') return r;
    }
    return { ok: false, code: 'stale', message: '会社の状態を読み直せませんでした' };
  }

  /** その日の条件をもらう */
  async startTicket(): Promise<{ ok: true; ticket: DayTicket } | { ok: false; code: string; message: string }> {
    try {
      const r = await this.api.startMarketDay(this.auth.token, this.marketId, newToken(), this.version);
      this.ticket = r.ticket;
      return { ok: true, ticket: r.ticket };
    } catch (e) {
      return { ok: false, ...errorCode(e) };
    }
  }

  /**
   * サーバーが会社の状態を動かした差分（地下カジノ・闇取引所・取引・企業間の貸し借り・JIRO BANK など。core の company-money.ts）を受け取り、
   * サーバーと同じ式（applyServerOp）で手元の状態に入れて、版を合わせる（オーナーの指示 2026-12-08「裏カジノで稼いだものはそのまま地上でも一致するように」）。
   * まるごと読み直さないので、閉店後に手元でした変更（まだ送っていない）が消えない。
   * ok = 追いついた、reload = 差分がつながらない（まるごと読み直す）、network = 届かなかった（あとでもう一度）
   */
  async catchUp(state: GameState): Promise<'ok' | 'reload' | 'network'> {
    // その日を始めている間は、サーバーはこの会社のお金を届け物で動かす（差分は作らない）
    if (this.ticket) return 'ok';
    if (this.catching) return this.catching;
    const run = async (): Promise<'ok' | 'reload' | 'network'> => {
      try {
        for (let i = 0; i < 3; i++) {
          const since = this.version;
          const r = await this.api.creditInbox(this.auth.token, this.marketId, since);
          const done = this.applySync(state, r.sync, since);
          if (done !== 'moved') return done;
        }
        return 'reload';
      } catch (e) {
        return errorCode(e).code === 'network' ? 'network' : 'reload';
      }
    };
    this.catching = run();
    try {
      return await this.catching;
    } finally {
      this.catching = null;
    }
  }

  /**
   * サーバーが動かした差分（since の版からの続き）を手元の状態に入れる（銀行の操作の返事に付いてきたものにも使う）。
   * moved = 待っている間に手元の版が変わった（入れると二重になるので入れない。もう一度もらう）
   */
  applySync(state: GameState, sync: { version: number; ops?: ServerOp[]; reload?: true } | undefined, since: number): 'ok' | 'reload' | 'moved' {
    // 届くまでの間に日を始めた: 入れない（このあとは届け物で届く）
    if (this.ticket) return 'ok';
    if (this.version !== since) return 'moved';
    if (!sync || sync.reload || !Array.isArray(sync.ops)) return 'reload';
    const sent = state.bank?.x ?? 0;
    // SELECTION POKER の店舗の卓で渡した店の中身が手元と違う（ふつうは起きない）: 途中まで入れずに、まるごと読み直す
    const before = new Map(state.company.stores.map((e) => [e.id, storeDisplayName(state, e)]));
    for (const op of sync.ops) {
      if (serverOpConflict(state, op)) return 'reload';
      applyServerOp(state, op);
    }
    const now = new Set(state.company.stores.map((e) => e.id));
    const lost = [...before].flatMap(([id, name]) => (now.has(id) ? [] : [name]));
    const got = state.company.stores.filter((e) => !before.has(e.id)).map((e) => storeDisplayName(state, e));
    if (lost.length + got.length > 0) this.onStores?.(lost, got);
    if (sync.ops.length > 0) state.version = (state.version ?? 0) + 1;
    this.version = sync.version;
    // JIRO BANK の口座に、ほかの会社からの送金が届いていた
    const x = (state.bank?.x ?? 0) - sent;
    if (x > 0) this.onTransfer?.(x);
    return 'ok';
  }

  /**
   * その日の条件をもらう。サーバーの版が進んでいた（stale）ときは、差分を受け取って追いついてから、もう一度もらう。
   * それでも合わなければ stale を返す（まるごと読み直す）
   */
  async startTicketSynced(state: GameState): Promise<{ ok: true; ticket: DayTicket } | { ok: false; code: string; message: string }> {
    const t = await this.startTicket();
    if (t.ok || t.code !== 'stale') return t;
    const c = await this.catchUp(state);
    if (c === 'network') return { ok: false, code: 'network', message: 'サーバーで動いたお金を受け取れませんでした（通信を確かめてください）' };
    if (c !== 'ok') return t;
    return this.startTicket();
  }

  /**
   * その日の結果を送る（営業の終わり・破産の日）。送る前に端末へ送信待ちとして残し、確定の返事が来たら消す（じろ7 5-5）。
   * 通信できなければ送信待ちのまま（あとで flushPending で同じ本文を送り直す）。本文は gzip で圧縮する（店が多い会社でも上限に収まる）
   */
  async commit(state: GameState): Promise<CommitOutcome> {
    const t = this.ticket;
    if (!t) return { ok: false, code: 'no_open_day', reason: '始めていない日です' };
    // 状態はこの時点の文字列にしてから圧縮する（圧縮を待つ間に状態が変わっても、送るのはこの時点の日）
    const packed = await packJson(Api.commitBody(t.token, state));
    const p: PendingCommit = { token: t.token, gameDate: t.gameDate, body: packed.data, enc: packed.enc, savedAt: Date.now() };
    this.setPending(p);
    return this.send(p);
  }

  /** 送信待ちの日を送り直す（なければ ok） */
  async flushPending(): Promise<CommitOutcome> {
    const p = this.pending();
    if (!p) return { ok: true };
    return this.send(p);
  }

  private async send(p: PendingCommit): Promise<CommitOutcome> {
    try {
      const r = await this.api.commitMarketDayPacked(this.auth.token, this.marketId, { enc: p.enc ?? 'json', data: p.body });
      // 受け取った・受け取らなかった（確かめた結果・期限切れ）のどちらも、サーバーが答えたので送信待ちを消す
      this.setPending(null);
      if (r.ok && typeof r.stateVersion === 'number') {
        this.version = r.stateVersion;
        if (this.ticket?.token === p.token) this.ticket = null;
        this.committedDay = p.gameDate;
        this.cpRev = 0;
      }
      return r;
    } catch (e) {
      const c = errorCode(e);
      if (c.code === 'network' || (e instanceof ApiError && e.status >= 500)) return { ok: false, code: 'network', reason: c.message };
      // 形が不正などの答え: 送り直しても同じなので消す
      this.setPending(null);
      return { ok: false, reason: c.message };
    }
  }

  /**
   * 営業の途中のセーブ（じろ7 4）。今の日の条件の続きとして、版を1つ進めて送る。
   * 保存が確かめられたら（サーバーが答えたら）true。ほかの端末で進んでいる・その日が確定したなどで断られたら、自動の保存を止める
   */
  async saveCheckpoint(state: GameState): Promise<{ ok: true; savedAt: number } | { ok: false; code: string; message: string }> {
    if (this.cpBlocked) return { ok: false, code: 'blocked', message: this.cpBlocked };
    if (!this.ticket) return { ok: false, code: 'no_open_day', message: 'まだその日を始めていません' };
    const stateText = JSON.stringify(state);
    const rev = this.cpRev + 1;
    try {
      const r = await this.api.saveCheckpoint(this.auth.token, this.marketId, { rev, baseVersion: this.version, token: this.ticket.token, sum: checksum(stateText), stateText });
      this.cpRev = r.rev;
      return { ok: true, savedAt: r.savedAt };
    } catch (e) {
      const c = errorCode(e);
      if (c.code === 'old_rev' || c.code === 'stale') this.cpBlocked = c.message;
      return { ok: false, ...c };
    }
  }

  /**
   * 企業間の貸し借りの届け物を受け取り、端末の状態に入れて返事をする（すぐ反映。オーナーの判断 2026-11-13）。
   * その日を始めている間（サーバーがこの会社のお金を動かせない間）だけ。inbox を渡せば、それを入れる（操作の答えに入っていたもの）
   */
  async syncCredits(state: GameState, inbox?: DeliveryView[]): Promise<void> {
    // 操作の答えに入っていた届け物は、見回りの途中なら終わるのを待って必ず入れる（同じ届け物は二度入れない）
    for (let i = 0; inbox && this.creditSyncing && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
    // 日を送った直後で、次の日の条件をもらっている途中なら、少し待ってから入れる（待たないと、次の見回りまで手元のお金が変わらない）
    for (let i = 0; inbox && !this.ticket && i < 30; i++) await new Promise((r) => setTimeout(r, 100));
    if (!this.ticket || this.creditSyncing) return;
    this.creditSyncing = true;
    try {
      const items = inbox ?? (await this.api.creditInbox(this.auth.token, this.marketId)).inbox ?? [];
      if (items.length === 0) return;
      const acks = applyDeliveries(state, items);
      state.version = (state.version ?? 0) + 1;
      await this.api.creditAck(this.auth.token, this.marketId, acks.map((a) => ({ id: a.id, applied: a.applied })));
      const shown = acks.filter((a) => a.amount !== 0);
      if (shown.length > 0) this.onCredit?.(shown);
    } catch {
      // 通信できないときは、次の受け取りで送り直す（同じ届け物は二度入れない）
    } finally {
      this.creditSyncing = false;
    }
  }

  /** 続きの途中のセーブを読む（チェックサムが合わなければ使わない）。通信の失敗は attempts 回まで少し待って読み直す */
  async loadCheckpoint(attempts = 1): Promise<{ state: GameState; meta: CheckpointMeta } | null> {
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 800 * i));
      try {
        const r = await this.api.loadCheckpoint(this.auth.token, this.marketId);
        if (!r.ok || !r.meta || typeof r.stateText !== 'string') return null;
        if (checksum(r.stateText) !== r.meta.sum) continue;
        this.cpRev = r.meta.rev;
        return { state: JSON.parse(r.stateText) as GameState, meta: r.meta };
      } catch {
        // 通信の失敗・サーバーの一時的な失敗: もう一度
      }
    }
    return null;
  }
}

/** サーバーの条件を、端末の状態に入れる（客の取り合いの倍率・爆発事故のリセット用の控え） */
export function prepareState(s: GameState, t: DayTicket): void {
  // この日のうちにもう動いたお金（JIRO BANK の預け入れなど）が、サーバーの状態・古い途中のセーブに入っていなければ入れる（入っていれば何もしない）
  if (t.applied && t.applied.length > 0) applyDeliveries(s, t.applied);
  s.marketDemand = { ...t.demand };
  // 核ミサイル（じろ8）: その日に着弾する指示（もう当たっていれば入れない）と、向かっている知らせ
  s.strikeOrder = t.strike && t.strike.gameDate === (s.phase === 'closed' ? s.day + 1 : s.day) && !(s.strikesTaken ?? []).includes(t.strike.id) ? t.strike : null;
  s.strikeAlerts = t.alerts ?? [];
  // 緑色の魔人の工作（統合修正 v2.0 VIP-006）: その日に受ける工作の予定（成功かどうかは市場が決めてある）。受けたものは記録の id で二度入れない
  if (t.sabotage && t.sabotage.length > 0) s.sabotageOrders = t.sabotage.map((o) => ({ ...o }));
  else delete s.sabotageOrders;
  s.tutorial = null;
  // 市場の会社には従業員のチュートリアルの案内を出さない（案内済みにしておく）
  s.career.staffTutorialOffered = true;
  // 前の版で作られた状態を今の規則に直す（仕込み担当 → 接客担当など）
  ensureStartingUnlocks(s);
  if (s.phase === 'prep' && !hasPrepSnapshot(s)) takePrepSnapshot(s);
}
