// 地下（地下の計画 2026-12-01。docs/UNDERGROUND_PLAN.md）の Durable Object。市場ごとに 1 つ（idFromName(marketId)）。
//
// ■ 役目（この段）: 最大 16 人の入室・位置とジェスチャーの同期・地上へ戻る
//   - 端末は動いているときだけ 4Hz で位置を送る。ここで床の上か・速すぎないかを確かめ、だめなら戻す（correct）
//   - 変わった人だけを 4Hz でまとめて配る
//   - 入っている会社の「地下にいる」札（次の日を始められない）を市場の DO で延ばし続け、出たら外す
// ■ WebSocket は Hibernation API。休止から戻ったら、接続の添え書き（attachment）から人を作り直す
// ■ 無料枠の稼働時間を抑える（2026-12-02）: 4Hz のループは「動いている人・ジェスチャー・台の勝負・払うお金・取引」が
//   あるときだけ回す。何もなければループを止め、アラーム（30 秒ごと）で札の延長と途切れた人の片付けだけをする。
//   その間はサーバーは休止できる（タイマーが残っていると休止できない）。生きている知らせ（hb）はサーバーを起こさない
//   自動応答で返し、届いた時刻は自動応答の記録から読む。台の席に人がいる間は休止しない（戻ると途中の勝負を中止するため）

import { DurableObject } from 'cloudflare:workers';
import {
  BALANCE,
  BIGWIN,
  GRAND,
  UG_GAME_NAME,
  RL_SPOTS,
  SB_SPOTS,
  CR_SPOTS,
  BC_SPOTS,
  PF,
  pfIsCell,
  type PfPlacement,
  bigWinToMarket,
  UG_CLOSE,
  UG_GESTURES,
  UG_MAP,
  UG_MAX_MEMBERS,
  UG_POS_INTERVAL,
  UG_PROTOCOL,
  UG_RENEW_MS,
  giveShapeProblem,
  ugGate,
  ugGateDist,
  ugTable,
  ugLevelOf,
  ugWalkable,
  ugAreaAt,
  ugNearDetective,
  parseIntelOp,
  type IntelOp,
  type IntelView,
  ugNearDemon,
  parseSabotageOp,
  type SabotageOp,
  type SabotageView,
  ugLoungeNear,
  ugLoungeSeatAt,
  UG_IDLE_MS,
  CSNAT,
  csNatScope,
  type CsBoard,
  type CsNatRanking,
  type CsPeriod,
  type CsRankRow,
  type UgGateCode,
  type UgGateId,
  type UgGateInfo,
  type UgGateResult,
  type ArmorySummary,
  type MjAction,
  type MjCall,
  type UgByeCode,
  type UgClientMsg,
  type UgGesture,
  type UgMemberView,
  type UgServerMsg,
  type TradeGive,
  type UgTableOp,
  type UgTradeOp,
  SP,
  type SpChargeRow,
  spGameView,
  NZ,
  nzGameView,
  type NzGameRecord,
  type SpGameRecord,
  type SpLimitResult,
  type SpMoveResult,
  type SpStoresResult,
  type SpMode,
  ugNearBar,
  isBarAsk,
  parseBarOp,
  type BarOp,
  type BarRes,
} from '@jiro/core';
import type { Env } from './env';
import { marketBoard, readNatBoard, readNatMine, type NatBoard } from './casino-rank';
import { MARKET_IDENTITY } from './market';
import { TokenBucket } from './ratelimit';
import { DOWN_REASON, UgBar, type BarHooks, type BarState } from './ug-bar';
import { CRAFT_BUSY, UgCraft } from './ug-craft';
import { UgCasino, type BankAck, type BankBatch } from './ug-casino';
import { UgTrades, type TradeExecResult } from './ug-trade';
import { ensureSchema } from './schema';
import { readSelectionGames, writeSelectionGame, readNimGames, writeNimGame } from './selection-log';
import { isObj, log, safeJsonParse } from './util';

/** Worker が確かめた身元を渡すヘッダー（クライアントが付けたものは Worker で消す） */
export const UG_IDENTITY = {
  playerId: 'X-Jiro-Player-Id',
  name: 'X-Jiro-Player-Name',
  marketId: 'X-Jiro-Market-Id',
  companyId: 'X-Jiro-Company-Id',
} as const;

/** 1 通の上限（字）。SELECTION POKER の店舗の卓で、店の id を 500 件まで 1 通で送れる大きさ */
const MAX_MSG = 8192;
/** 接続ごとのメッセージの上限（位置 4Hz とジェスチャー・操作に十分） */
const MSG_RATE = 12;
const MSG_BURST = 30;
/** hello を送らない接続を切るまで */
const HELLO_TIMEOUT_MS = 15_000;
/** 生きている知らせ（端末が送る文字列そのもの）と、自動で返す文字列 */
const HB_REQUEST = JSON.stringify({ t: 'hb' });
const HB_RESPONSE = JSON.stringify({ t: 'hbok' });
/** 添え書きの「最後に届いた時刻」を書き直す間隔（毎回は書かない） */
const SEEN_WRITE_MS = 5000;

interface Attachment {
  pid: string;
  name: string;
  marketId: string;
  companyId: string;
  hello: boolean;
  at: number;
  /** 最後に受け付けた位置（休止から戻ったときに使う） */
  x: number;
  z: number;
  yaw: number;
  /** 最後に何か届いた時刻（休止から戻ったときに使う。生きている知らせは自動応答の記録で見る） */
  seen?: number;
  /** 続けているジェスチャー（座る など。休止から戻ったときに使う） */
  g?: UgGesture | null;
  gs?: number;
  /** バーの様子（酔い・グラス。休止から戻ったときに使う。2026-12-24） */
  bar?: BarState;
  /** カクテルを作っている途中（中身は DO の保存 craft:<pid>） */
  mk?: true;
  /** 最後に飲んだ他人の作品（★ を付けられる） */
  wk?: string;
}

interface Member extends UgMemberView {
  companyId: string;
  /** 最後に位置を受け付けた時刻 */
  posAt: number;
  /** ジェスチャーの終わり（ms。0 は終わりなし） */
  gUntil: number;
  /** 配っていない変化がある */
  dirty: boolean;
  /** 最後に何か届いた時刻（UG_IDLE_MS 届かなければ通信が途切れたものとして出す） */
  lastSeen: number;
}

export class UndergroundRoom extends DurableObject<Env> {
  private members = new Map<string, Member>();
  private buckets = new WeakMap<WebSocket, TokenBucket>();
  private loop: ReturnType<typeof setInterval> | null = null;
  private lastRenew = 0;
  private lastReap = 0;
  private gestureSeq = 0;
  private marketId: string | null = null;
  private casino: UgCasino;
  private trades: UgTrades;
  /** バー（おまかせ注文・酔い。2026-12-24） */
  private bar: UgBar;
  /** 自分で作るカクテル・作品（2 回目。2026-12-24） */
  private craft: UgCraft;
  private ticking = false;
  /** 扉（隠しエレベーター・VIP）の条件を市場に問い合わせ中の人 */
  private gating = new Set<string>();
  /** 扉の問い合わせの最後の時刻（市場の DO への問い合わせは 1 人 1 秒に 1 回まで。無料枠） */
  private gateAt = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 生きている知らせには自動で答える（サーバーを起こさない。無料枠の稼働時間・リクエストを使わない）
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HB_REQUEST, HB_RESPONSE));
    const money: BarHooks['money'] = (pid, delta, key, memo, ifKey) => this.marketMoney(pid, delta, key, memo, ifKey);
    this.bar = new UgBar({ money });
    this.craft = new UgCraft({
      money,
      storage: ctx.storage,
      marketId: () => this.marketId,
      db: async () => {
        if (!this.env.DB) return null;
        await ensureSchema(this.env.DB);
        return this.env.DB;
      },
    });
    // 休止から戻ったとき: 挨拶の済んだ接続から人を作り直す
    for (const ws of this.ctx.getWebSockets()) {
      const a = this.att(ws);
      if (!a?.hello) continue;
      this.marketId = a.marketId;
      const m = this.newMember(a);
      // 最後に届いた時刻は添え書きから（作り直すたびに「今」にすると、途切れた人をいつまでも出せない）
      m.lastSeen = a.seen ?? a.at;
      m.g = a.g ?? null;
      m.gs = a.gs ?? 0;
      m.dirty = false;
      this.gestureSeq = Math.max(this.gestureSeq, m.gs);
      this.members.set(a.pid, m);
      if (a.bar) this.bar.restore(a.pid, a.bar);
    }
    this.casino = new UgCasino(ctx.storage, {
      money: (pid, delta, key, memo, ifKey, partial, tsuke) => this.marketMoney(pid, delta, key, memo, ifKey, partial, tsuke),
      // JIRO BANK（docs/BANK_PLAN.md 6 章）: 賭け金・配当の通信に相乗りできなかった決済を、まとめて送る
      bank: (batch) => this.marketBank(batch),
      // SELECTION POKER（2026-12-22）: 上限を確かめる・締めで全員分を引く・対戦履歴を D1 に残す
      spLimit: (pid) => this.marketSelection<SpLimitResult>({ op: 'limit', ownerId: pid }),
      spCharge: async (key, rows) => {
        const r = await this.marketSelection<{ ok: boolean; reason?: string; rows?: SpChargeRow[] }>({ op: 'charge', key, rows });
        if (!r.ok || !r.rows) throw new Error(r.reason ?? 'charge refused');
        return r.rows;
      },
      // 店舗の卓: 賭けられる店を調べる・勝った人へ移す
      spStores: (pid) => this.marketSelection<SpStoresResult>({ op: 'stores', ownerId: pid }),
      spMove: (o) => this.marketSelection<SpMoveResult>({ op: 'move', ...o }),
      spRecord: async (g) => {
        if (!this.env.DB || !this.marketId) return false;
        await ensureSchema(this.env.DB);
        await writeSelectionGame(this.env.DB, this.marketId, g, Math.random() < 0.05);
        this.spGames = null;
        return true;
      },
      // ニム零式（2026-12-23）: ラウンドの前に 4 人の上限を調べる・賭け金の確定で全員分を引く・対局の記録を D1 に残す
      nzLimits: async (owners) => (await this.marketSelection<{ rows: { pid: string; limit: number; cash: number }[] }>({ op: 'limits', owners })).rows,
      nzCharge: async (key, rows) => {
        const r = await this.marketSelection<{ ok: boolean; reason?: string; rows?: SpChargeRow[] }>({ op: 'charge', game: 'nim', key, rows });
        if (!r.ok || !r.rows) throw new Error(r.reason ?? 'charge refused');
        return r.rows;
      },
      nzRecord: async (g) => {
        if (!this.env.DB || !this.marketId) return false;
        await ensureSchema(this.env.DB);
        await writeNimGame(this.env.DB, this.marketId, g, Math.random() < 0.05);
        this.nzGames = null;
        return true;
      },
      // 台の様子は見る人ごと（ホールデムのホールカードは本人だけ）
      onTable: (id) => {
        for (const ws of this.ctx.getWebSockets()) {
          const a = this.att(ws);
          if (!a?.hello) continue;
          const view = this.casino.viewFor(id, a.pid);
          if (view) this.send(ws, { t: 'table', view });
        }
      },
      // ピットフォールの 1 歩: 動いた本人の様子だけが変わる（相手・見ている人には送らない。通信を増やさない）
      onTableFor: (id, pids) => {
        for (const pid of pids) {
          for (const ws of this.ctx.getWebSockets(pid)) {
            const a = this.att(ws);
            if (!a?.hello || a.pid !== pid) continue;
            const view = this.casino.viewFor(id, a.pid);
            if (view) this.send(ws, { t: 'table', view });
          }
        }
      },
      onMoney: (pid, money) => {
        for (const ws of this.ctx.getWebSockets(pid)) this.send(ws, { t: 'money', money });
      },
      // スロットのジャックポット: 地下の全員に知らせ、地上の市場の画面にも残す（オーナーの指示 2026-12-02: 派手に）
      onJackpot: (name, coins, machine, at, yen) => {
        this.broadcast({ t: 'jackpot', name, coins, machine, at, yen });
        // 地下 2 階の高額スロット（統合カジノ G4）は、地上では「地下の特別な台」とぼかす（階を付けて送る）
        const t = ugTable(machine);
        void this.marketJackpot(name, yen, at, t && ugLevelOf(t.pos) === 2 ? { k: 'jp', game: 'スロット', lv: 2 } : undefined);
      },
      // 大当たり（統合カジノ G3）: 地下の全員に一度だけ。MEGA WIN 以上は地上の市場の画面にも残す
      onBigWin: (w) => {
        this.broadcast({ t: 'bigwin', w });
        if (w.k !== 'jp' && bigWinToMarket(w)) void this.marketJackpot(w.name, w.yen, w.at, { k: w.k === 'jackpot' ? 'jackpot' : 'mega', game: UG_GAME_NAME[w.game], lv: w.lv });
      },
      // VIP の台の勝負の結果（統合カジノ G9）: 専属ディーラーの拍手の合図。地下 2 階にいる人にだけ（地下 1 階には VIP のことを出さない）
      onVipResult: (tb, r) => {
        for (const ws of this.ctx.getWebSockets()) {
          const a = this.att(ws);
          const m = a?.hello ? this.members.get(a.pid) : undefined;
          if (m && ugLevelOf(m) === 2) this.send(ws, { t: 'vres', tb, r });
        }
      },
      // 全国のカジノ収支ランキング（統合カジノ G10）: 書く時刻が決まった（次の日本時間 0 時すぎ）。休んでいても起きるようにアラームをかける
      onNatDue: (at) => void this.alarmBy(at),
      onUnseat: (pid, cid) => {
        const m = this.members.get(pid);
        if (m && m.g === 'sit') {
          m.g = null;
          m.dirty = true;
        }
        if (!m) void this.leaveMarket(cid);
      },
    });
    this.trades = new UgTrades({
      send: (pid, view) => {
        for (const ws of this.ctx.getWebSockets(pid)) this.send(ws, { t: 'trade', view });
      },
      member: (pid) => {
        const m = this.members.get(pid);
        return m ? { name: m.name, x: m.x, z: m.z } : null;
      },
      // SELECTION POKER の勝負の途中の人は取引できない（締めの前に、賭けたお金を仲間へ逃がせないように）
      execute: async (a, aGive, b, bGive, key) => {
        const lock = this.casino.playLock(a) ?? this.casino.playLock(b);
        return lock ? { ok: false, reason: lock } : this.marketTrade(a, aGive, b, bGive, key);
      },
    });
    // 保存したカジノの台を読む（途中で止まった勝負は中止して返金する）
    void ctx.blockConcurrencyWhile(async () => {
      this.marketId = (await ctx.storage.get<string>('marketId')) ?? this.marketId;
      await this.casino.load(Date.now());
      // カクテルを作っている途中で休止していた人の続き
      for (const ws of ctx.getWebSockets()) {
        const a = this.att(ws);
        if (a?.hello && a.mk) await this.craft.restore(a.pid);
      }
      // 全国の集計を書く時刻（統合カジノ G10）: 書く人がいればアラームを残す（休んで起きても書けるように）
      if (this.marketId) this.casino.setNatSeed(this.marketId);
      const nat = await this.casino.loadNat(Date.now());
      if (nat.due !== null) await this.alarmBy(nat.due);
      // 台で勝負・払うお金があればループを回す。人がいるだけなら、届いたもの・アラームで動く
      if (this.active(Date.now())) this.startLoop();
      // 再起動したとき（ループが回っていてアラームがなかった）: 見回りのアラームがなければかける（札が切れないように）
      else if ((this.members.size > 0 || this.casino.seatedCompanies().length > 0) && (await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + UG_RENEW_MS);
    });
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ws') return this.accept(req);
    if (url.pathname === '/internal/count' && req.method === 'GET') return Response.json({ count: this.members.size });
    // JIRO BANK の開業: 市場のサーバーが、今週の実績とまだ届いていない決済を取りに来る
    if (url.pathname === '/internal/bank' && req.method === 'GET') {
      const batch = this.casino.bankPeek();
      if (this.active(Date.now())) this.startLoop();
      return Response.json(batch);
    }
    // 地下から出す（市場の画面の「地下から出る」。本人だけ。オーナーの報告 2026-12-02）
    if (url.pathname === '/internal/kick' && req.method === 'POST') {
      let body: unknown = null;
      try {
        body = safeJsonParse(await req.text());
      } catch {
        // 下で 400
      }
      const pid = isObj(body) && typeof body.pid === 'string' ? body.pid : null;
      if (!pid) return Response.json({ ok: false }, { status: 400 });
      return Response.json(await this.kick(pid));
    }
    return new Response('not found', { status: 404 });
  }

  private accept(req: Request): Response {
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket required', { status: 426 });
    const pid = req.headers.get(UG_IDENTITY.playerId);
    const nameRaw = req.headers.get(UG_IDENTITY.name);
    const marketId = req.headers.get(UG_IDENTITY.marketId);
    const companyId = req.headers.get(UG_IDENTITY.companyId);
    if (!pid || !nameRaw || !marketId || !companyId) return new Response('bad identity', { status: 400 });
    let name = pid;
    try {
      name = decodeURIComponent(nameRaw);
    } catch {
      // そのまま pid
    }
    if (this.marketId !== marketId) void this.ctx.storage.put('marketId', marketId);
    this.marketId = marketId;
    this.casino.setNatSeed(marketId);
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [pid]);
    const s = UG_MAP.elevator.spawn;
    const a: Attachment = { pid, name, marketId, companyId, hello: false, at: Date.now(), x: s.x, z: s.z, yaw: UG_MAP.elevator.yaw };
    server.serializeAttachment(a);
    void this.ctx.storage.setAlarm(Date.now() + HELLO_TIMEOUT_MS + 500);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ───────────────────────── WebSocket ─────────────────────────

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const a = this.att(ws);
    if (!a) return;
    if (typeof message !== 'string' || message.length > MAX_MSG) {
      this.close(ws, 1009, 'bad message');
      return;
    }
    let b = this.buckets.get(ws);
    if (!b) {
      b = new TokenBucket(MSG_BURST, MSG_RATE);
      this.buckets.set(ws, b);
    }
    if (!b.take()) {
      this.bye(ws, 'closed', '送信が多すぎます', UG_CLOSE.rateLimited);
      return;
    }
    // 読めない送信は捨てる（例外を外に出さない。統合カジノ G10 の不正の試験で見つけた: 壊れた JSON ひとつで地下のサーバーが例外を出していた）
    let raw: unknown;
    try {
      raw = safeJsonParse(message);
    } catch {
      return;
    }
    const msg = parseUgMsg(raw);
    if (!msg) return;
    if (msg.t === 'hello') {
      await this.hello(ws, a, msg.v);
      return;
    }
    if (!a.hello) return;
    const me = this.members.get(a.pid);
    if (!me) return;
    const now = Date.now();
    me.lastSeen = now;
    if (now - (a.seen ?? 0) >= SEEN_WRITE_MS) {
      a.seen = now;
      ws.serializeAttachment(a);
    }
    // 生きている知らせは自動応答で返す（ここには来ない。古い形で届いたときだけ）
    if (msg.t === 'hb') return;
    // 酔いつぶれている間は何もできない（見る・地上へ戻る・台の席を立つことはできる。2026-12-24）
    if (this.bar.isDown(a.pid, now) && msg.t !== 'menu' && msg.t !== 'leave' && !(msg.t === 'table' && msg.op.k === 'leave') && !(msg.t === 'trade' && msg.op.k === 'cancel')) {
      if (msg.t === 'pos') {
        if (msg.mv || Math.abs(msg.x - me.x) >= 0.02 || Math.abs(msg.z - me.z) >= 0.02) this.send(ws, { t: 'correct', x: me.x, z: me.z });
      } else if ('rid' in msg) this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: DOWN_REASON });
      return;
    }
    // カクテルを作っている間は、ほかのことはできない（見る・作る操作・地上へ戻ることはできる）
    if (this.craft.crafting(a.pid) && 'rid' in msg && !(msg.t === 'bar' && (msg.op.k === 'step' || msg.op.k === 'quit' || msg.op.k === 'craft')) && !(msg.t === 'trade' && msg.op.k === 'cancel')) {
      this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: CRAFT_BUSY });
      return;
    }
    switch (msg.t) {
      case 'pos': {
        // VIP のラウンジの席に座ったまま歩こうとした: 立つ所へ出してから動かす（席はソファの中なので、そのままでは動けない）
        if (msg.mv && me.g === 'sit' && ugLoungeSeatAt(me) >= 0) {
          this.loungeStand(ws, a, me);
          return;
        }
        // 同じ所のまま向きだけ変えた（座って見回す。ラウンジ・台の席はソファ・台の箱の中なので、歩ける所の確かめをすると戻し続けてしまう）
        if (!msg.mv && Math.abs(msg.x - me.x) < 0.02 && Math.abs(msg.z - me.z) < 0.02) {
          me.yaw = msg.yaw;
          me.mv = false;
          me.posAt = now;
          me.dirty = true;
          a.yaw = msg.yaw;
          ws.serializeAttachment(a);
          this.startLoop();
          return;
        }
        // 通信の揺れで位置がまとめて届くこともあるので、送る間隔（0.25 秒）より短くは見ない
        const dt = Math.min(1, Math.max(UG_POS_INTERVAL, (now - me.posAt) / 1000));
        const maxD = BALANCE.player.walkSpeed * BALANCE.player.speedTolerance * dt + 0.2;
        const p = { x: msg.x, z: msg.z };
        if (Math.hypot(p.x - me.x, p.z - me.z) > maxD || !ugWalkable(p, BALANCE.player.radius * 0.9)) {
          this.send(ws, { t: 'correct', x: me.x, z: me.z });
          me.posAt = now;
          return;
        }
        me.x = p.x;
        me.z = p.z;
        me.yaw = msg.yaw;
        me.mv = msg.mv;
        me.posAt = now;
        // 動いたら座るのをやめる
        if (msg.mv && me.g === 'sit') me.g = null;
        me.dirty = true;
        a.x = p.x;
        a.z = p.z;
        a.yaw = msg.yaw;
        a.g = me.g;
        ws.serializeAttachment(a);
        this.startLoop();
        return;
      }
      case 'gesture': {
        // ラウンジの席に座っている間は、座ったまま（立つ動きにするとソファの中に立ってしまう）
        if (me.g === 'sit' && ugLoungeSeatAt(me) >= 0) return;
        me.g = msg.g;
        me.gs = ++this.gestureSeq;
        const sec = UG_GESTURES[msg.g].sec;
        me.gUntil = sec > 0 ? now + sec * 1000 : 0;
        me.dirty = true;
        a.g = sec > 0 ? null : me.g;
        a.gs = me.gs;
        ws.serializeAttachment(a);
        this.startLoop();
        return;
      }
      case 'buy': {
        // 闇取引所（地下の計画 2026-12-01）: お金と保管庫は市場の DO が動かす（同じ rid は一度だけ）
        const lock = this.casino.playLock(a.pid);
        if (lock) return this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: lock });
        const r = await this.marketBuy(a.pid, msg.item, msg.qty, `${a.pid}:${msg.rid}`);
        this.send(ws, { t: 'res', rid: msg.rid, ...r });
        return;
      }
      case 'intel': {
        // VIP の探偵（統合修正 v2.0 VIP-001〜003）: VIP の部屋で、客に紛れた紳士（探偵）のそばでだけ。
        // お金・報告・秘匿は市場の DO が決める（同じ rid は一度だけ払う）
        if (!ugNearDetective(me, 0.6)) {
          this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: '探偵のそばで話してください' });
          return;
        }
        const lock = msg.op.k === 'view' ? null : this.casino.playLock(a.pid);
        if (lock) return this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: lock });
        const r = await this.marketIntel(a.pid, msg.op, `${a.pid}:${msg.rid}`);
        this.send(ws, { t: 'res', rid: msg.rid, ...r });
        return;
      }
      case 'sabotage': {
        // VIP の緑色の魔人（統合修正 v2.0 VIP-005・006）: VIP の部屋の北東の角のローブ姿の客のそばでだけ。
        // お金・成功・実行は市場の DO が決める（同じ rid は一度だけ払う）
        if (!ugNearDemon(me, 0.6)) {
          this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: '緑色の魔人のそばで話してください' });
          return;
        }
        const lock = msg.op.k === 'view' ? null : this.casino.playLock(a.pid);
        if (lock) return this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: lock });
        const r = await this.marketSabotage(a.pid, msg.op, `${a.pid}:${msg.rid}`);
        this.send(ws, { t: 'res', rid: msg.rid, ...r });
        return;
      }
      case 'bar': {
        // バー（docs/BAR_PLAN.md）: 注文はカウンターのそばでだけ。台の席では飲まない（勝負の途中で倒れないように）
        const r = await this.barOp(ws, a, msg.op, `bar:${a.pid}:${msg.rid}`);
        this.send(ws, { t: 'res', rid: msg.rid, ...r });
        return;
      }
      case 'table': {
        const def = ugTable(msg.table);
        const near = !!def && Math.hypot(me.x - def.pos.x, me.z - def.pos.z) < 3.2;
        const r = await this.casino.op(a.pid, a.name, a.companyId, msg.rid, msg.table, msg.op, () => Date.now(), near);
        if (r.ok && msg.op.k === 'sit' && def && typeof r.seat === 'number') {
          // 席に座る（ほかの人には座った姿で見える）
          const p = def.seats[r.seat]!;
          me.x = p.x;
          me.z = p.z;
          me.yaw = Math.atan2(def.pos.x - p.x, def.pos.z - p.z);
          me.g = 'sit';
          me.gUntil = 0;
          me.gs = ++this.gestureSeq;
          me.dirty = true;
          a.x = p.x;
          a.z = p.z;
          ws.serializeAttachment(a);
          this.send(ws, { t: 'correct', x: p.x, z: p.z });
        }
        if (r.ok && msg.op.k === 'leave' && me.g === 'sit' && !this.casino.isSeated(a.pid)) {
          me.g = null;
          me.dirty = true;
        }
        this.send(ws, { t: 'res', rid: msg.rid, ok: r.ok, reason: r.reason, money: r.money });
        this.startLoop();
        return;
      }
      case 'lounge': {
        // VIP のラウンジの席（統合カジノ G9）: 座る（-1 は立つ）。席はサーバーが決める（ほかの人が座っている席には座れない）
        if (msg.seat < 0) {
          if (me.g === 'sit' && ugLoungeSeatAt(me) >= 0) this.loungeStand(ws, a, me);
          this.send(ws, { t: 'res', rid: msg.rid, ok: true });
          return;
        }
        const seat = UG_MAP.vip.lounge[msg.seat];
        let reason: string | null = null;
        if (!seat) reason = 'その席はありません';
        else if (ugAreaAt(me) !== 'vip') reason = 'VIP のラウンジの席です';
        else if (this.casino.isSeated(a.pid)) reason = '台の席を立ってから座ってください';
        else if (!ugLoungeNear(msg.seat, me, 0.6)) reason = '席に近づいてください';
        else if ([...this.members.values()].some((m) => m !== me && m.g === 'sit' && ugLoungeSeatAt(m) === msg.seat)) reason = 'ほかの方が座っています';
        if (reason || !seat) {
          this.send(ws, { t: 'res', rid: msg.rid, ok: false, reason: reason ?? undefined });
          return;
        }
        me.x = seat.x;
        me.z = seat.z;
        me.yaw = seat.yaw;
        me.mv = false;
        me.g = 'sit';
        me.gUntil = 0;
        me.gs = ++this.gestureSeq;
        me.posAt = now;
        me.dirty = true;
        a.x = seat.x;
        a.z = seat.z;
        a.yaw = seat.yaw;
        a.g = 'sit';
        a.gs = me.gs;
        ws.serializeAttachment(a);
        this.send(ws, { t: 'correct', x: seat.x, z: seat.z });
        this.send(ws, { t: 'res', rid: msg.rid, ok: true });
        this.startLoop();
        return;
      }
      case 'gate': {
        const r = await this.useGate(ws, a, msg.gate, msg.pay === true);
        this.send(ws, { t: 'res', rid: msg.rid, ...r });
        this.startLoop();
        return;
      }
      case 'menu': {
        // ☰ メニュー（統合カジノ G2）: 記録はこの DO のメモリから（読むのは最初の 1 回だけ）。頼んだ人にだけ返す
        const at = Date.now();
        if (msg.q === 'rank') this.send(ws, { t: 'menu', q: 'rank', rank: await this.casino.rank(msg.period, a.pid, at) });
        else if (msg.q === 'nrank') this.send(ws, { t: 'menu', q: 'nrank', rank: await this.national(msg.period, a.pid, at) });
        else if (msg.q === 'sphist') this.send(ws, { t: 'menu', q: 'sphist', games: await this.selectionGames() });
        else if (msg.q === 'nzhist') this.send(ws, { t: 'menu', q: 'nzhist', games: (await this.nimGames()).map((g) => nzGameView(g, a.pid)) });
        else if (msg.q === 'nzproof') this.send(ws, { t: 'menu', q: 'nzproof', round: msg.round, proof: this.casino.nimProof(msg.table, msg.round, a.pid) });
        else if (msg.q === 'wins') this.send(ws, { t: 'menu', q: 'wins', wins: await this.casino.recentWins() });
        else if (msg.q === 'bar') {
          const r = await this.craft.ask(a.pid, msg.v, at);
          this.send(ws, { t: 'menu', q: 'bar', v: msg.v, bar: r.bar });
          if (r.money !== undefined) this.send(ws, { t: 'money', money: r.money });
        }
        else this.send(ws, { t: 'menu', q: 'me', me: await this.casino.me(a.pid, a.name, at) });
        return;
      }
      case 'trade': {
        const r = await this.trades.op(a.pid, msg.op);
        this.send(ws, { t: 'res', rid: msg.rid, ok: r.ok, reason: r.reason });
        // 取引の途中は休止しない（取引はメモリにだけある）
        this.startLoop();
        return;
      }
      case 'leave':
        this.bar.leave(a.pid);
        // 作っている途中で自分から戻った: やめたことになる（お金は戻らない）
        await this.craft.quit(a.pid);
        this.bye(ws, 'left', '地上へ戻りました', UG_CLOSE.left);
        return;
    }
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.drop(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.drop(ws);
  }

  override async alarm(): Promise<void> {
    // hello を送らない接続を切る
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const a = this.att(ws);
      if (a && !a.hello && now - a.at > HELLO_TIMEOUT_MS) this.close(ws, 4010, 'hello timeout');
    }
    // 全国のカジノ収支ランキング（統合カジノ G10）: 時刻が来ていれば D1 に書く（1 日 1 回）
    await this.pushNational(now);
    // 休んでいる間の見回り: 途切れた人を出し、札を延ばす（ループが回っていれば、ループがする）
    if (this.loop) {
      const due = this.casino.natDue();
      if (due !== null) await this.alarmBy(due);
      return;
    }
    this.reap(now);
    if (now - this.lastRenew >= UG_RENEW_MS - 2000) {
      this.lastRenew = now;
      await this.renewMarket();
    }
    if (this.active(Date.now())) this.startLoop();
    else await this.scheduleAlarm(Date.now());
  }

  // ───────────────────────── 入る・出る ─────────────────────────

  private async hello(ws: WebSocket, a: Attachment, v: number): Promise<void> {
    if (a.hello) return;
    if (v !== UG_PROTOCOL) {
      this.bye(ws, 'version', 'アプリを最新にしてください（地下の通信の版が合いません）', UG_CLOSE.version);
      return;
    }
    // 同じ人の前の接続は閉じる（入り直し）
    for (const other of this.ctx.getWebSockets(a.pid)) {
      if (other !== ws) this.bye(other, 'replaced', 'ほかの画面で地下に入りました', UG_CLOSE.replaced);
    }
    if (!this.members.has(a.pid) && this.members.size >= UG_MAX_MEMBERS) {
      this.bye(ws, 'full', `地下は満員です（${UG_MAX_MEMBERS}人まで）`, UG_CLOSE.full);
      await this.leaveMarket(a.companyId);
      return;
    }
    a.hello = true;
    // 作りかけのカクテル（10 分以内なら続きから。カウンターの、立っていた所へ）
    const craft = await this.craft.enter(a.pid, Date.now());
    if (craft.craft) a.mk = true;
    // 降りた所（ほかの人と重ならないように少しずらす）。席にいる人（切れて戻った人）は席のまま
    // （ニム零式の対局の途中で席を立った人は、座り直すまではエレベーターの前）
    const seated = this.casino.isSeated(a.pid) && !this.casino.leftSeat(a.pid);
    if (!seated && craft.pos) [a.x, a.z, a.yaw] = craft.pos;
    else if (!seated) {
      const s = UG_MAP.elevator.spawn;
      const k = this.members.size;
      a.x = s.x + ((k % 3) - 1) * 0.6;
      a.z = s.z + Math.floor(k / 3) * 0.1;
      a.yaw = UG_MAP.elevator.yaw;
    } else {
      // 切れて戻った人は新しい接続（はじめの所はエレベーターの前）なので、座っている席の所へ
      const at = this.casino.seatPlace(a.pid);
      const def = at ? ugTable(at.table) : null;
      const p = at ? def?.seats[at.seat] : null;
      if (def && p) {
        a.x = p.x;
        a.z = p.z;
        a.yaw = Math.atan2(def.pos.x - p.x, def.pos.z - p.z);
      }
    }
    ws.serializeAttachment(a);
    const m = this.newMember(a);
    this.members.set(a.pid, m);
    // 切れていた間も席にいた（勝負は自動で続いていた）: 席に戻る
    if (seated) {
      this.casino.away(a.pid, false, Date.now());
      m.g = 'sit';
    }
    // 最近の大当たり（大型モニター用。統合カジノ G3。なければ送らない）
    const wins = await this.casino.recentWins(BIGWIN.welcome);
    this.send(ws, { t: 'welcome', you: a.pid, name: a.name, members: [...this.members.values()].map((m) => this.memberView(m)), spawn: { x: a.x, z: a.z, yaw: a.yaw }, ...(wins.length > 0 ? { wins } : {}), ...(craft.craft ? { craft: craft.craft } : {}), ...(craft.note ? { note: craft.note } : {}) });
    if (craft.money !== undefined) this.send(ws, { t: 'money', money: craft.money });
    for (const id of this.casino.ids()) {
      const v = this.casino.viewFor(id, a.pid);
      if (v) this.send(ws, { t: 'table', view: v });
    }
    this.startLoop();
  }

  /** 人の様子（酔い・倒れている・グラスは、あるときだけ付ける） */
  private memberView(m: Member): UgMemberView {
    return { ...view(m), ...this.bar.view(m.pid, Date.now()), ...(this.craft.crafting(m.pid) ? { mk: 1 as const } : {}) };
  }

  private newMember(a: Attachment): Member {
    return { pid: a.pid, name: a.name, x: a.x, z: a.z, yaw: a.yaw, mv: false, g: null, gs: 0, companyId: a.companyId, posAt: Date.now(), gUntil: 0, dirty: true, lastSeen: Date.now() };
  }

  private async drop(ws: WebSocket): Promise<void> {
    const a = this.att(ws);
    if (!a) return;
    // 入り直した人の古い接続なら、人はそのまま
    const others = this.ctx.getWebSockets(a.pid).filter((x) => x !== ws && this.att(x)?.hello);
    if (others.length > 0) return;
    if (this.members.delete(a.pid)) {
      this.broadcast({ t: 'part', pid: a.pid });
      this.trades.drop(a.pid);
      this.gateAt.delete(a.pid);
      this.bar.sweep(Date.now());
      await this.craft.lost(a.pid, Date.now());
      this.casino.unwatch(a.pid);
      // 台の席にいる人は、勝負が自動で続く（戻れば続きから。60秒戻らなければ勝負の終わりで席を立つ）。札は席を立つまで延ばす
      if (this.casino.isSeated(a.pid)) this.casino.away(a.pid, true, Date.now());
      else await this.leaveMarket(a.companyId);
    }
    if (!this.active(Date.now())) this.idle();
  }

  private bye(ws: WebSocket, code: UgByeCode, message: string, closeCode: number): void {
    this.send(ws, { t: 'bye', code, message });
    this.close(ws, closeCode, code);
  }

  private close(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // もう閉じている
    }
    void this.drop(ws);
  }

  // ───────────────────────── 階を移る扉（統合カジノ 2026-12-11） ─────────────────────────

  /** VIP のラウンジの席を立つ: 席の前の立つ所へ出す（統合カジノ G9） */
  private loungeStand(ws: WebSocket, a: Attachment, me: Member): void {
    const seat = UG_MAP.vip.lounge[ugLoungeSeatAt(me)];
    if (!seat) return;
    me.x = seat.stand.x;
    me.z = seat.stand.z;
    me.mv = false;
    me.g = null;
    me.gUntil = 0;
    me.posAt = Date.now();
    me.dirty = true;
    a.x = me.x;
    a.z = me.z;
    a.g = null;
    ws.serializeAttachment(a);
    this.send(ws, { t: 'correct', x: me.x, z: me.z });
    this.startLoop();
  }

  /** バーの操作（注文・飲む・置く・自分で作る・作品）。変わったら、ほかの人へ配り、添え書きに残す */
  private async barOp(ws: WebSocket, a: Attachment, op: BarOp, key: string): Promise<{ ok: boolean; reason?: string; money?: number; bar?: BarRes }> {
    const me = this.members.get(a.pid);
    if (!me) return { ok: false, reason: '地下にいません' };
    if (this.casino.isSeated(a.pid)) return { ok: false, reason: '台の席を立ってからどうぞ' };
    let r: { ok: boolean; reason?: string; money?: number; bar?: BarRes };
    const clock = () => Date.now();
    if (op.k === 'step') r = await this.craft.step(a.pid, op.st, clock);
    else if (op.k === 'quit') r = await this.craft.quit(a.pid);
    else if (op.k === 'star') {
      if (a.wk !== op.id) return { ok: false, reason: '飲んだ作品にだけ評価を付けられます' };
      return this.craft.star(a.pid, op.id, op.n);
    } else if (op.k === 'drop') return this.craft.drop(a.pid, op.id);
    else if (op.k === 'order' || op.k === 'craft' || op.k === 'taste' || op.k === 'buy') {
      if (ugNearBar(me, 0.8) === null) return { ok: false, reason: op.k === 'taste' ? '飲むのは、バーのカウンターでどうぞ' : 'バーのカウンターのそばで注文してください' };
      const lock = this.casino.playLock(a.pid);
      if (lock) return { ok: false, reason: lock };
      if (op.k === 'order') r = await this.bar.order(a.pid, op.mood, key, clock);
      else if (this.bar.get(a.pid, Date.now())?.glass) return { ok: false, reason: '先に、手に持っているグラスを空けてください' };
      else if (op.k === 'craft') {
        // 取引の途中なら取り消す（作っている間は承認できない）
        r = await this.craft.start(a.pid, a.name, [me.x, me.z, me.yaw], key, clock);
        if (r.ok) this.trades.drop(a.pid, '相手がカクテルを作り始めたので、取引は取り消しになりました');
      } else {
        const w = await this.craft.pick(a.pid, op.id);
        if ('reason' in w) return { ok: false, reason: w.reason };
        // 自分の作品は無料（作品は減らない）。他人の作品は 3 万円で、1 割が作者へ
        if (w.mine) r = { ok: true, bar: this.bar.serve(a.pid, op.id, w.drink, Date.now()) };
        else if (op.k === 'taste') return { ok: false, reason: '自分の作品ではありません' };
        else {
          r = await this.bar.sell(a.pid, op.id, w.drink, key, clock);
          if (r.ok) {
            a.wk = op.id;
            await this.craft.ordered(w.x);
          }
        }
      }
    } else if (op.k === 'sip') {
      const lounge = me.g === 'sit' && ugLoungeSeatAt(me) >= 0;
      r = this.bar.sip(a.pid, op.all === true, lounge, Date.now());
      // 倒れた: ソファからは床へ。取引の途中なら取り消す
      if (r.bar?.fell) {
        if (lounge) this.loungeStand(ws, a, me);
        me.g = null;
        me.mv = false;
        a.g = null;
        this.trades.drop(a.pid, '相手が酔いつぶれたので、取引は取り消しになりました');
      }
    } else r = this.bar.put(a.pid, Date.now());
    // 最後の工程で残せなかったときも、「作っている途中」の印は外す
    if (r.ok || op.k === 'step') {
      me.dirty = true;
      const s = this.bar.get(a.pid, Date.now());
      if (s) a.bar = s;
      else delete a.bar;
      if (this.craft.crafting(a.pid)) a.mk = true;
      else delete a.mk;
      ws.serializeAttachment(a);
      this.startLoop();
    }
    return r;
  }

  /**
   * 扉を使う: 扉の近くにいて席に着いていなければ、条件（隠しエレベーター: 総資産 1 億円以上、VIP: 100 億円以上と今日の入場料）を
   * 市場の DO で確かめ、通れれば向こう側へ位置を移す（端末が勝手に移っても、位置の確かめで戻される）
   */
  private async useGate(ws: WebSocket, a: Attachment, id: UgGateId, pay: boolean): Promise<{ ok: boolean; reason?: string; money?: number; gate?: UgGateInfo & { code?: UgGateCode } }> {
    const g = ugGate(id);
    const me = this.members.get(a.pid);
    if (!g || !me) return { ok: false, reason: '扉がありません' };
    // 端末の手の届く距離より少し甘く見る（位置は 4Hz でしか届かない）
    if (ugGateDist(g, me) > g.reach + 0.8) return { ok: false, reason: '扉から離れています。近づいてからもう一度お試しください' };
    if (this.casino.isSeated(a.pid)) return { ok: false, reason: '台の席を立ってからお使いください' };
    if (this.gating.has(a.pid)) return { ok: false, reason: '前の操作を処理しています' };
    let money: number | undefined;
    let gate: UgGateInfo | undefined;
    let charged = false;
    if (g.need) {
      const now = Date.now();
      if (now - (this.gateAt.get(a.pid) ?? 0) < 1000) return { ok: false, reason: '少し待ってからもう一度お試しください' };
      this.gateAt.set(a.pid, now);
      this.gating.add(a.pid);
      try {
        const r = await this.marketGate(a.pid, g.need, pay);
        if (!r.ok) return { ok: false, reason: r.reason, ...(r.info ? { gate: { ...r.info, code: r.code } } : {}) };
        money = r.money;
        gate = r.info;
        charged = r.charged;
      } finally {
        this.gating.delete(a.pid);
      }
    }
    // 収支の記録（統合カジノ G2）: VIP の入場料はゲームの収支と分けて持つ。地下 2 階に着いた人には施設案内・VIP の案内を出す
    if (charged) await this.casino.noteFee(a.pid, a.name, GRAND.vipFee, Date.now());
    else if (g.id === 'liftB1') await this.casino.noteVisit(a.pid, a.name, Date.now());
    // 問い合わせの間に出た・席に着いた（VIP の入場料を払っていれば、今日のうちはまた入れる）
    const cur = this.members.get(a.pid);
    if (!cur || this.casino.isSeated(a.pid)) return { ok: false, reason: '乗れませんでした。もう一度お試しください', money };
    const now = Date.now();
    cur.x = g.to.x;
    cur.z = g.to.z;
    cur.yaw = g.yaw;
    cur.mv = false;
    cur.g = null;
    cur.gUntil = 0;
    cur.posAt = now;
    cur.dirty = true;
    a.x = g.to.x;
    a.z = g.to.z;
    a.yaw = g.yaw;
    a.g = null;
    ws.serializeAttachment(a);
    // 取引の途中なら取り消す（別の階・部屋へ行った）
    this.trades.drop(a.pid, '相手がほかの階へ移ったので、取引は取り消しになりました');
    this.send(ws, { t: 'correct', x: g.to.x, z: g.to.z });
    return { ok: true, money, ...(gate ? { gate } : {}) };
  }

  private async marketGate(ownerId: string, kind: 'grand' | 'vip', pay: boolean): Promise<UgGateResult> {
    const st = this.market();
    if (!st) return { ok: false, code: 'state', reason: '市場につながりません' };
    try {
      const res = await st.fetch('https://market/internal/underground/gate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ ownerId, kind, pay }),
      });
      const b = (await res.json()) as UgGateResult & { message?: string };
      if (b.ok === true) return b;
      return { ok: false, code: b.code ?? 'state', reason: b.reason ?? b.message ?? '乗れませんでした', ...(b.info ? { info: b.info } : {}) };
    } catch (e) {
      log('warn', 'ug_gate_failed', { error: String(e) });
      return { ok: false, code: 'state', reason: '市場につながりませんでした。もう一度お試しください' };
    }
  }

  // ───────────────────────── 配る ─────────────────────────

  private startLoop(): void {
    if (this.loop) return;
    this.loop = setInterval(() => this.tick(), UG_POS_INTERVAL * 1000);
  }

  private stopLoop(): void {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
  }

  /** 4Hz で回す必要がある（動いている人・ジェスチャーの終わり・台の勝負や席・払うお金・取引） */
  private active(now: number): boolean {
    if (this.casino.busy() || this.casino.owes() || this.trades.busy()) return true;
    for (const m of this.members.values()) if (m.dirty || m.mv || (m.gUntil > 0 && m.gUntil > now - 1000)) return true;
    return false;
  }

  /** ループを止めて休めるようにする。人がいれば、次の見回りのアラームをかける */
  private idle(): void {
    this.stopLoop();
    void this.scheduleAlarm(Date.now());
  }

  /**
   * 次の見回り（札の延長・途切れた人）のアラーム。人も席の会社もいなければ、全国の集計を書く時刻だけ（統合カジノ G10）。
   * もっと早いアラームがあればそのまま（アラームをかけるのも書き込みになる）
   */
  private async scheduleAlarm(now: number): Promise<void> {
    const patrol = this.members.size > 0 || this.casino.seatedCompanies().length > 0 ? Math.max(now + 5000, this.lastRenew + UG_RENEW_MS) : null;
    const due = this.casino.natDue();
    const nat = due !== null ? Math.max(now + 1000, due) : null;
    const at = patrol === null ? nat : nat === null ? patrol : Math.min(patrol, nat);
    if (at === null) return;
    const cur = await this.ctx.storage.getAlarm();
    if (cur !== null && cur <= at && cur > now) return;
    await this.ctx.storage.setAlarm(at);
  }

  /** その時刻までに起きるアラーム（今のアラームが遅い・ない・過ぎていればかけ直す） */
  private async alarmBy(at: number): Promise<void> {
    try {
      const cur = await this.ctx.storage.getAlarm();
      if (cur !== null && cur <= at && cur > Date.now()) return;
      await this.ctx.storage.setAlarm(Math.max(at, Date.now() + 1000));
    } catch (e) {
      log('warn', 'ug_alarm_failed', { error: String(e) });
    }
  }

  // ───────────────────────── 全国のカジノ収支ランキング（統合カジノ G10） ─────────────────────────

  /** 上位（期間・種類ごとに数分だけ置く。D1 の読み出しを減らす） */
  private natCache = new Map<string, NatBoard>();
  /** 本人の行と順位（期間・種類・人ごと。上と同じだけ置く。順位を数えるのは D1 の読み出しが多い） */
  private natMine = new Map<string, { row: CsRankRow | null; at: number }>();
  /** この市場の種類（変わらないので一度だけ読む） */
  private natBoard: CsBoard | null = null;

  /** 時刻が来ていれば、前に書いたあとに遊んだ人の合計を D1 に書く */
  private async pushNational(now: number): Promise<void> {
    const due = this.casino.natDue();
    if (due === null || now < due) return;
    try {
      await ensureSchema(this.env.DB);
    } catch (e) {
      log('warn', 'ug_schema_failed', { error: String(e) });
    }
    try {
      const n = await this.casino.pushNational(now, this.env.DB, this.marketId);
      if (n !== null) {
        this.natCache.clear();
        this.natMine.clear();
      }
    } catch (e) {
      log('warn', 'ug_casino_national_failed', { error: String(e) });
    }
  }

  /** ☰ メニューの全国のランキング（この市場と同じ種類の全部の市場。本人はこの市場の会社の行だけ） */
  private async national(period: CsPeriod, pid: string, now: number): Promise<CsNatRanking> {
    const scope = csNatScope(period, now);
    const db = this.env.DB;
    const mid = this.marketId;
    const empty = (board: CsBoard, error?: string): CsNatRanking => ({ period, board, scope, rows: [], mine: null, total: 0, ...(error ? { error } : {}) });
    if (!db || !mid) return empty(this.natBoard ?? 'grown', '全国の記録を読めませんでした');
    try {
      await ensureSchema(db);
      this.natBoard ??= await marketBoard(db, mid);
      const board = this.natBoard;
      const key = `${board}:${scope}`;
      let top = this.natCache.get(key);
      if (!top || now - top.at >= CSNAT.cacheMs) {
        top = await readNatBoard(db, scope, board, now);
        this.natCache.set(key, top);
        // 古い期間は捨てる（週が替わったあと）
        for (const [k, v] of this.natCache) if (now - v.at >= CSNAT.cacheMs) this.natCache.delete(k);
      }
      let inTop = false;
      const rows: CsRankRow[] = top.lines.map((l) => {
        const me = l.mid === mid && l.pid === pid;
        if (me) inTop = true;
        return { rank: l.rank, name: l.name, net: l.net, games: l.games, ...(me ? { me: true } : {}) };
      });
      let mine: CsRankRow | null = null;
      if (!inTop) {
        const mk = `${key}:${pid}`;
        const got = this.natMine.get(mk);
        if (got && now - got.at < CSNAT.cacheMs && got.at >= top.at) mine = got.row;
        else {
          mine = await readNatMine(db, scope, board, mid, pid);
          for (const [k, v] of this.natMine) if (now - v.at >= CSNAT.cacheMs) this.natMine.delete(k);
          this.natMine.set(mk, { row: mine, at: now });
        }
      }
      return { period, board, scope, rows, mine, total: top.total };
    } catch (e) {
      log('warn', 'ug_casino_national_read_failed', { error: String(e) });
      return empty(this.natBoard ?? 'grown', '全国の記録を読めませんでした。少しあとでお試しください');
    }
  }

  private tick(): void {
    const now = Date.now();
    if (now - this.lastReap >= 1000) {
      this.lastReap = now;
      this.reap(now);
    }
    const changed: UgMemberView[] = [];
    for (const m of this.members.values()) {
      if (m.g && m.gUntil > 0 && now >= m.gUntil) {
        m.g = null;
        m.dirty = true;
      }
      // しばらく位置が届かない人は止まっている
      if (m.mv && now - m.posAt > 1000) {
        m.mv = false;
        m.dirty = true;
      }
      if (m.dirty) {
        m.dirty = false;
        changed.push(this.memberView(m));
      }
    }
    if (changed.length) this.broadcast({ t: 'members', m: changed });
    if (now - this.lastRenew >= UG_RENEW_MS) {
      this.lastRenew = now;
      void this.renewMarket();
    }
    if (!this.ticking) {
      this.ticking = true;
      void this.casino
        .tick(now)
        .catch((e) => log('warn', 'ug_casino_tick', { error: String(e) }))
        .finally(() => {
          this.ticking = false;
          if (this.loop && !this.active(Date.now())) this.idle();
        });
    }
  }

  private broadcast(msg: UgServerMsg): void {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (!this.att(ws)?.hello) continue;
      try {
        ws.send(text);
      } catch {
        // 切れている（close で片付く）
      }
    }
  }

  private send(ws: WebSocket, msg: UgServerMsg): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // 切れている
    }
  }

  private att(ws: WebSocket): Attachment | null {
    try {
      return ws.deserializeAttachment() as Attachment | null;
    } catch {
      return null;
    }
  }

  // ───────────────────────── 市場の DO ─────────────────────────

  private market() {
    return this.marketId ? this.env.MARKETS.get(this.env.MARKETS.idFromName(this.marketId)) : null;
  }

  private async renewMarket(): Promise<void> {
    const st = this.market();
    const ids = [...new Set([...[...this.members.values()].map((m) => m.companyId), ...this.casino.seatedCompanies()])];
    if (!st || ids.length === 0) return;
    try {
      await st.fetch('https://market/internal/underground/renew', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ companyIds: ids }),
      });
    } catch (e) {
      log('warn', 'ug_renew_failed', { error: String(e) });
    }
  }

  private async marketBuy(ownerId: string, item: string, qty: number, key: string): Promise<{ ok: boolean; reason?: string; money?: number; armory?: ArmorySummary }> {
    const st = this.market();
    if (!st) return { ok: false, reason: '市場につながりません' };
    try {
      const res = await st.fetch('https://market/internal/underground/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ ownerId, item, qty, key }),
      });
      const b = (await res.json()) as { ok?: boolean; reason?: string; message?: string; money?: number; armory?: ArmorySummary };
      if (b.ok === true) return { ok: true, money: b.money, armory: b.armory };
      return { ok: false, reason: b.reason ?? b.message ?? '買えませんでした' };
    } catch (e) {
      log('warn', 'ug_buy_failed', { error: String(e) });
      return { ok: false, reason: '市場につながりませんでした。もう一度お試しください' };
    }
  }

  /** 探偵への依頼を市場の DO に渡す（統合修正 v2.0 VIP-001〜003） */
  private async marketIntel(ownerId: string, op: IntelOp, key: string): Promise<{ ok: boolean; reason?: string; money?: number; intel?: IntelView; text?: string; report?: string }> {
    const st = this.market();
    if (!st) return { ok: false, reason: '市場につながりません' };
    try {
      const res = await st.fetch('https://market/internal/underground/intel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ ownerId, op, key }),
      });
      const b = (await res.json()) as { ok?: boolean; reason?: string; message?: string; money?: number; view?: IntelView; text?: string; report?: string };
      if (b.ok === true) return { ok: true, money: b.money, intel: b.view, ...(b.text ? { text: b.text } : {}), ...(b.report ? { report: b.report } : {}) };
      return { ok: false, reason: b.reason ?? b.message ?? '頼めませんでした', ...(b.view ? { intel: b.view } : {}) };
    } catch (e) {
      log('warn', 'ug_intel_failed', { error: String(e) });
      return { ok: false, reason: '市場につながりませんでした。もう一度お試しください' };
    }
  }

  private async marketSabotage(ownerId: string, op: SabotageOp, key: string): Promise<{ ok: boolean; reason?: string; money?: number; sabotage?: SabotageView; text?: string }> {
    const st = this.market();
    if (!st) return { ok: false, reason: '市場につながりません' };
    try {
      const res = await st.fetch('https://market/internal/underground/sabotage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ ownerId, op, key }),
      });
      const b = (await res.json()) as { ok?: boolean; reason?: string; message?: string; money?: number; view?: SabotageView; text?: string };
      if (b.ok === true) return { ok: true, money: b.money, sabotage: b.view, ...(b.text ? { text: b.text } : {}) };
      return { ok: false, reason: b.reason ?? b.message ?? '頼めませんでした', ...(b.view ? { sabotage: b.view } : {}) };
    } catch (e) {
      log('warn', 'ug_sabotage_failed', { error: String(e) });
      return { ok: false, reason: '市場につながりませんでした。もう一度お試しください' };
    }
  }

  private async marketMoney(ownerId: string, delta: number, key: string, memo: string, ifKey?: string, partial?: boolean, tsuke?: boolean): Promise<{ ok: boolean; reason?: string; money?: number; paid?: number; owed?: number; duplicate?: boolean }> {
    const st = this.market();
    if (!st) return { ok: false, reason: '市場につながりません' };
    // JIRO BANK へまだ届けていない決済があれば相乗りさせる（要求を増やさない）
    const bank = this.casino.bankTake();
    let b: { ok?: boolean; reason?: string; message?: string; money?: number; paid?: number; owed?: number; duplicate?: boolean; bank?: BankAck };
    try {
      const res = await st.fetch('https://market/internal/underground/money', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ ownerId, delta, key, memo, ifKey, partial: partial === true, ...(tsuke ? { tsuke: true } : {}), ...(bank ? { bank } : {}) }),
      });
      b = (await res.json()) as typeof b;
    } catch (e) {
      if (bank) this.casino.bankDone(null);
      throw e;
    }
    if (bank) this.casino.bankDone(b.bank ?? null);
    return b.ok === true ? { ok: true, money: b.money, paid: b.paid, owed: b.owed, duplicate: b.duplicate === true } : { ok: false, reason: b.reason ?? b.message ?? 'お金を動かせませんでした' };
  }

  /** JIRO BANK: カジノの決済のまとまりを市場のサーバーへ送る（つながらなければ例外・受け取れなければ null。同じものをやり直す） */
  private async marketBank(batch: BankBatch): Promise<BankAck | null> {
    const st = this.market();
    if (!st) return null;
    const res = await st.fetch('https://market/internal/underground/bank', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
      body: JSON.stringify(batch),
    });
    // 市場がもうない: 届ける先がないので、全部届いたことにする
    if (res.status === 404) return { e: batch.e, n: Number.MAX_SAFE_INTEGER };
    if (!res.ok) return null;
    return ((await res.json()) as { bank?: BankAck }).bank ?? null;
  }

  /** SELECTION POKER: 市場の会社の上限を確かめる・締めで全員分を引く（つながらなければ例外。引くほうは同じ鍵でやり直す） */
  private async marketSelection<T>(body: Record<string, unknown>): Promise<T> {
    const st = this.market();
    if (!st) throw new Error('市場につながりません');
    const res = await st.fetch('https://market/internal/underground/selection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`market ${res.status}`);
    return (await res.json()) as T;
  }

  /** SELECTION POKER の対戦履歴（この市場の最近の勝負。次の勝負が書かれるまで置いておく） */
  private spGames: SpGameRecord[] | null = null;

  private async selectionGames(): Promise<SpGameRecord[]> {
    if (this.spGames) return this.spGames;
    if (!this.env.DB || !this.marketId) return [];
    try {
      await ensureSchema(this.env.DB);
      this.spGames = (await readSelectionGames(this.env.DB, this.marketId)).map(spGameView);
      return this.spGames;
    } catch (e) {
      log('warn', 'ug_selection_history_failed', { error: String(e) });
      return [];
    }
  }

  /** ニム零式の対戦履歴（この市場の最近の対局。次の対局が書かれるまで置いておく） */
  private nzGames: NzGameRecord[] | null = null;

  private async nimGames(): Promise<NzGameRecord[]> {
    if (this.nzGames) return this.nzGames;
    if (!this.env.DB || !this.marketId) return [];
    try {
      await ensureSchema(this.env.DB);
      this.nzGames = await readNimGames(this.env.DB, this.marketId);
      return this.nzGames;
    } catch (e) {
      log('warn', 'ug_nim_history_failed', { error: String(e) });
      return [];
    }
  }

  private async marketTrade(a: string, aGive: TradeGive, b: string, bGive: TradeGive, key: string): Promise<TradeExecResult> {
    const st = this.market();
    if (!st) return { ok: false, reason: '市場につながりません' };
    try {
      const res = await st.fetch('https://market/internal/underground/trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ a, aGive, b, bGive, key }),
      });
      return (await res.json()) as TradeExecResult;
    } catch (e) {
      log('warn', 'ug_trade_failed', { error: String(e) });
      return { ok: false, reason: '市場につながりませんでした' };
    }
  }

  /** 最後に何か届いた時刻（生きている知らせは自動応答の記録から） */
  private seenAt(m: Member): number {
    let t = m.lastSeen;
    for (const ws of this.ctx.getWebSockets(m.pid)) {
      const d = this.ctx.getWebSocketAutoResponseTimestamp(ws);
      if (d && d.getTime() > t) t = d.getTime();
    }
    return t;
  }

  /**
   * 通信が途切れた人を出す（オーナーの報告 2026-12-02: 地上に戻ったのに地下にいる扱いのまま、次の日を始められなくなった）。
   * ・UG_IDLE_MS なにも届かない人（生きている知らせも来ない）は、切れたものとして出す（切れたことが届かないと、札を延ばし続けていた）
   * ・台の席にいるのに地下にいない人（サーバーが止まって戻ったときなど）は「切れている」にする（台の決まりで席を立たせる）
   */
  private reap(now: number): void {
    for (const m of [...this.members.values()]) {
      if (now - this.seenAt(m) < UG_IDLE_MS) continue;
      const sockets = this.ctx.getWebSockets(m.pid);
      for (const ws of sockets) this.bye(ws, 'idle', '通信が途切れたため、地上に戻りました', UG_CLOSE.idle);
      // 接続が残っていなくても人は消す
      if (sockets.length === 0 && this.members.delete(m.pid)) {
        this.broadcast({ t: 'part', pid: m.pid });
        this.trades.drop(m.pid);
        if (this.casino.isSeated(m.pid)) this.casino.away(m.pid, true, now);
        else void this.leaveMarket(m.companyId);
      }
    }
    for (const pid of this.casino.seatedPids()) if (!this.members.has(pid)) this.casino.away(pid, true, now);
  }

  /** 地下から出す（本人の「地下から出る」）: 接続を閉じ、台の席を立たせ、席にいなければ札を外す。まだ席にいる台のゲームの名前を返す */
  private async kick(pid: string): Promise<{ ok: true; seated: string | null }> {
    const m = this.members.get(pid);
    const companyId = m?.companyId ?? this.casino.companyOf(pid);
    for (const ws of this.ctx.getWebSockets(pid)) this.bye(ws, 'left', '地下から出ました', UG_CLOSE.left);
    if (this.members.delete(pid)) {
      this.broadcast({ t: 'part', pid });
      this.trades.drop(pid);
    }
    const seated = this.casino.isSeated(pid) ? await this.casino.forceLeave(pid, Date.now()) : null;
    if (seated) this.casino.away(pid, true, Date.now());
    else if (companyId) await this.leaveMarket(companyId);
    return { ok: true, seated };
  }

  /** 地上の市場の画面に、ジャックポットの知らせを残す（めったにない。1 回だけ書く） */
  private async marketJackpot(name: string, yen: number, at: number, extra?: { k: 'jp' | 'mega' | 'jackpot'; game: string; lv: 1 | 2 }): Promise<void> {
    const st = this.market();
    if (!st) return;
    try {
      await st.fetch('https://market/internal/underground/jackpot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ name, yen, at, ...(extra ?? {}) }),
      });
    } catch (e) {
      log('warn', 'ug_jackpot_news_failed', { error: String(e) });
    }
  }

  private async leaveMarket(companyId: string): Promise<void> {
    const st = this.market();
    if (!st) return;
    try {
      await st.fetch('https://market/internal/underground/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' },
        body: JSON.stringify({ companyId }),
      });
    } catch (e) {
      log('warn', 'ug_leave_failed', { error: String(e) });
    }
  }
}

function view(m: Member): UgMemberView {
  return { pid: m.pid, name: m.name, x: round2(m.x), z: round2(m.z), yaw: round2(m.yaw), mv: m.mv, g: m.g, gs: m.gs };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

const isNum = (v: unknown, lim: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;

/** 端末からのメッセージの形を確かめる（だめなら null） */
export function parseUgMsg(v: unknown): UgClientMsg | null {
  if (!isObj(v) || typeof v.t !== 'string') return null;
  switch (v.t) {
    case 'hello':
      return isNum(v.v, 1000) ? { t: 'hello', v: v.v } : null;
    case 'hb':
      return { t: 'hb' };
    case 'pos':
      return isNum(v.x, 200) && isNum(v.z, 200) && isNum(v.yaw, 100) && typeof v.mv === 'boolean' ? { t: 'pos', x: v.x, z: v.z, yaw: v.yaw, mv: v.mv } : null;
    case 'gesture':
      return typeof v.g === 'string' && Object.prototype.hasOwnProperty.call(UG_GESTURES, v.g) ? { t: 'gesture', g: v.g as UgGesture } : null;
    case 'buy':
      return typeof v.rid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v.rid) && typeof v.item === 'string' && v.item.length <= 40 && typeof v.qty === 'number' && Number.isInteger(v.qty) && v.qty >= 1 && v.qty <= 100
        ? { t: 'buy', rid: v.rid, item: v.item, qty: v.qty }
        : null;
    case 'table': {
      if (typeof v.rid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.rid) || typeof v.table !== 'string' || v.table.length > 16 || !isObj(v.op)) return null;
      const op = parseTableOp(v.op);
      return op ? { t: 'table', rid: v.rid, table: v.table, op } : null;
    }
    case 'trade': {
      if (typeof v.rid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.rid) || !isObj(v.op)) return null;
      const op = parseTradeOp(v.op);
      return op ? { t: 'trade', rid: v.rid, op } : null;
    }
    case 'gate':
      return typeof v.rid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v.rid) && typeof v.gate === 'string' && GATE_IDS.has(v.gate) && (v.pay === undefined || typeof v.pay === 'boolean')
        ? { t: 'gate', rid: v.rid, gate: v.gate as UgGateId, ...(v.pay === true ? { pay: true } : {}) }
        : null;
    case 'menu':
      if (v.q === 'me') return { t: 'menu', q: 'me' };
      if (v.q === 'wins') return { t: 'menu', q: 'wins' };
      if (v.q === 'bar') return isBarAsk(v.v) ? { t: 'menu', q: 'bar', v: v.v } : null;
      if (v.q === 'sphist' || v.q === 'nzhist') return { t: 'menu', q: v.q };
      if (v.q === 'nzproof') return typeof v.table === 'string' && v.table.length <= 20 && typeof v.round === 'number' && Number.isInteger(v.round) && v.round >= 1 && v.round <= NZ.rounds ? { t: 'menu', q: 'nzproof', table: v.table, round: v.round } : null;
      if (v.period !== 'week' && v.period !== 'last' && v.period !== 'life') return null;
      if (v.q === 'rank') return { t: 'menu', q: 'rank', period: v.period };
      // 全国のランキング（統合カジノ G10）
      return v.q === 'nrank' ? { t: 'menu', q: 'nrank', period: v.period } : null;
    case 'lounge':
      return typeof v.rid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v.rid) && typeof v.seat === 'number' && Number.isInteger(v.seat) && v.seat >= -1 && v.seat < UG_MAP.vip.lounge.length
        ? { t: 'lounge', rid: v.rid, seat: v.seat }
        : null;
    case 'bar': {
      // バー（docs/BAR_PLAN.md。2026-12-24）
      if (typeof v.rid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.rid)) return null;
      const op = parseBarOp(v.op);
      return op ? { t: 'bar', rid: v.rid, op } : null;
    }
    case 'intel': {
      // VIP の探偵への依頼（統合修正 v2.0 VIP-001〜003）
      if (typeof v.rid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.rid)) return null;
      const op = parseIntelOp(v.op);
      return op ? { t: 'intel', rid: v.rid, op } : null;
    }
    case 'sabotage': {
      // VIP の緑色の魔人への依頼（統合修正 v2.0 VIP-005・006）
      if (typeof v.rid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.rid)) return null;
      const op = parseSabotageOp(v.op);
      return op ? { t: 'sabotage', rid: v.rid, op } : null;
    }
    case 'leave':
      return { t: 'leave' };
    default:
      return null;
  }
}

const GATE_IDS = new Set<string>(UG_MAP.gates.map((g) => g.id));

/** SELECTION POKER の勝負中に、ほかでお金を使う・渡すのを断る理由 */

// BJ のサレンダーはない（2026-12-15 からネットの一般的な決まり）
const TABLE_ACTIONS = new Set(['hit', 'stand', 'double', 'split', 'insurance', 'noInsurance', 'fold', 'check', 'call', 'raise', 'allin']);
const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 1e13;

export function parseTableOp(o: Record<string, unknown>): UgTableOp | null {
  switch (o.k) {
    case 'sit':
      if (o.amount !== undefined && !isAmount(o.amount)) return null;
      if (o.mode !== undefined && o.mode !== 'money' && o.mode !== 'store') return null;
      return { k: 'sit', amount: o.amount as number | undefined, ...(o.mode ? { mode: o.mode as SpMode } : {}) };
    case 'leave':
      return { k: 'leave' };
    case 'bet':
      return isAmount(o.amount) ? { k: 'bet', amount: o.amount } : null;
    case 'add':
      return isAmount(o.amount) ? { k: 'add', amount: o.amount } : null;
    case 'roll':
      return { k: 'roll' };
    case 'act':
      if (typeof o.action !== 'string' || !TABLE_ACTIONS.has(o.action)) return null;
      if (o.amount !== undefined && !(typeof o.amount === 'number' && Number.isInteger(o.amount) && o.amount >= 0 && o.amount <= 1e13)) return null;
      return { k: 'act', action: o.action as Extract<UgTableOp, { k: 'act' }>['action'], amount: o.amount as number | undefined };
    case 'mj': {
      const a = isObj(o.action) ? parseMjAction(o.action) : null;
      return a ? { k: 'mj', action: a } : null;
    }
    case 'roulette': {
      // ルーレット（統合カジノ G5）: 置いたチップをまとめて賭ける・取り消す。所の ID と額はここで確かめる（決まりは core で）
      if (!isObj(o.action)) return null;
      const a = o.action;
      if (a.k === 'clear') return { k: 'roulette', action: { k: 'clear' } };
      if (a.k !== 'bet' || !isObj(a.bets)) return null;
      const entries = Object.entries(a.bets);
      if (entries.length === 0 || entries.length > RL_SPOTS.size) return null;
      const bets: Record<string, number> = {};
      for (const [k, v] of entries) {
        if (!RL_SPOTS.has(k) || !isAmount(v)) return null;
        bets[k] = v;
      }
      return { k: 'roulette', action: { k: 'bet', bets } };
    }
    case 'baccarat': {
      // バカラ（統合カジノ G6）: 置いたチップをまとめて賭ける・取り消す・開け終わった合図（段階 1・2）。決まりは core で
      if (!isObj(o.action)) return null;
      const a = o.action;
      if (a.k === 'clear') return { k: 'baccarat', action: { k: 'clear' } };
      if (a.k === 'open') return a.stage === 1 || a.stage === 2 ? { k: 'baccarat', action: { k: 'open', stage: a.stage } } : null;
      if (a.k !== 'bet' || !isObj(a.bets)) return null;
      const entries = Object.entries(a.bets);
      if (entries.length === 0 || entries.length > BC_SPOTS.length) return null;
      const bets: Record<string, number> = {};
      for (const [k, v] of entries) {
        if (!(BC_SPOTS as readonly string[]).includes(k) || !isAmount(v)) return null;
        bets[k] = v;
      }
      return { k: 'baccarat', action: { k: 'bet', bets } };
    }
    case 'sicbo': {
      // シックボー（統合カジノ G7）: 置いたチップをまとめて賭ける・取り消す。所の ID と額はここで確かめる（決まりは core で）
      if (!isObj(o.action)) return null;
      const a = o.action;
      if (a.k === 'clear') return { k: 'sicbo', action: { k: 'clear' } };
      if (a.k !== 'bet' || !isObj(a.bets)) return null;
      const entries = Object.entries(a.bets);
      if (entries.length === 0 || entries.length > SB_SPOTS.size) return null;
      const bets: Record<string, number> = {};
      for (const [k, v] of entries) {
        if (!SB_SPOTS.has(k) || !isAmount(v)) return null;
        bets[k] = v;
      }
      return { k: 'sicbo', action: { k: 'bet', bets } };
    }
    case 'craps': {
      // クラップス（統合カジノ G8）: 置いたチップをまとめて賭ける・取り消す・下げる・シューターが投げる（強さ・向きと、投げる直前に置いたチップ）。
      // 所の ID と額・投げ方の数はここで確かめる（決まりは core で）
      if (!isObj(o.action)) return null;
      const a = o.action;
      const parseBets = (b: unknown): Record<string, number> | null => {
        if (!isObj(b)) return null;
        const entries = Object.entries(b);
        if (entries.length === 0 || entries.length > CR_SPOTS.size) return null;
        const bets: Record<string, number> = {};
        for (const [k, v] of entries) {
          if (!CR_SPOTS.has(k) || !isAmount(v)) return null;
          bets[k] = v;
        }
        return bets;
      };
      if (a.k === 'clear') return { k: 'craps', action: { k: 'clear' } };
      if (a.k === 'down') {
        if (!Array.isArray(a.spots) || a.spots.length === 0 || a.spots.length > CR_SPOTS.size) return null;
        const spots: string[] = [];
        for (const k of a.spots) {
          if (typeof k !== 'string' || !CR_SPOTS.has(k) || spots.includes(k)) return null;
          spots.push(k);
        }
        return { k: 'craps', action: { k: 'down', spots } };
      }
      if (a.k === 'bet') {
        const bets = parseBets(a.bets);
        return bets ? { k: 'craps', action: { k: 'bet', bets } } : null;
      }
      if (a.k === 'throw') {
        let fx: { p: number; a: number } | null = null;
        if (a.fx !== null && a.fx !== undefined) {
          if (!isObj(a.fx) || typeof a.fx.p !== 'number' || typeof a.fx.a !== 'number' || !Number.isFinite(a.fx.p) || !Number.isFinite(a.fx.a)) return null;
          fx = { p: a.fx.p, a: a.fx.a };
        }
        if (a.bets === undefined) return { k: 'craps', action: { k: 'throw', fx } };
        const bets = parseBets(a.bets);
        return bets ? { k: 'craps', action: { k: 'throw', fx, bets } } : null;
      }
      return null;
    }
    case 'pitfall': {
      // ピットフォール（2026-12-15）: 置いている途中の形・確定・1 マス動く（向きと通し番号）・もう一度。形の数とマスはここで、決まりは core で確かめる
      if (!isObj(o.action)) return null;
      const a = o.action;
      if (a.k === 'again') return { k: 'pitfall', action: { k: 'again' } };
      if (a.k === 'move') {
        if (a.dir !== 'u' && a.dir !== 'd' && a.dir !== 'l' && a.dir !== 'r') return null;
        if (typeof a.seq !== 'number' || !Number.isInteger(a.seq) || a.seq < 1 || a.seq > 1_000_000) return null;
        return { k: 'pitfall', action: { k: 'move', dir: a.dir, seq: a.seq } };
      }
      if (a.k === 'draft' || a.k === 'confirm') {
        const p = parsePfPlacement(a.p);
        return p ? { k: 'pitfall', action: { k: a.k, p } } : null;
      }
      return null;
    }
    case 'selection': {
      // SELECTION POKER（2026-12-22）: 参加・取り消し・交換（札の位置）・積む（累計）・終了・チョイス。形はここで、決まりは core で確かめる
      if (!isObj(o.action)) return null;
      const a = o.action;
      if (a.k === 'ready') {
        if (typeof a.on !== 'boolean') return null;
        if (a.stores === undefined) return { k: 'selection', action: { k: 'ready', on: a.on } };
        // 店舗の卓で持ち込む店（id。持っている店かは市場で確かめる）
        if (!Array.isArray(a.stores) || a.stores.length > 500 || !a.stores.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 40)) return null;
        return { k: 'selection', action: { k: 'ready', on: a.on, stores: [...(a.stores as string[])] } };
      }
      if (a.k === 'stores') return { k: 'selection', action: { k: 'stores' } };
      if (a.k === 'consent') return typeof a.yes === 'boolean' ? { k: 'selection', action: { k: 'consent', yes: a.yes } } : null;
      if (a.k === 'swap') {
        if (!Array.isArray(a.idx) || a.idx.length > SP.hand || !a.idx.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < SP.hand) || new Set(a.idx).size !== a.idx.length) return null;
        return { k: 'selection', action: { k: 'swap', idx: [...(a.idx as number[])] } };
      }
      if (a.k === 'bid') return (a.kind === 'bet' || a.kind === 'raise') && isAmount(a.to) ? { k: 'selection', action: { k: 'bid', kind: a.kind, to: a.to } } : null;
      if (a.k === 'end') return { k: 'selection', action: { k: 'end' } };
      if (a.k === 'choose') return a.choice === 'strong' || a.choice === 'weak' ? { k: 'selection', action: { k: 'choose', choice: a.choice } } : null;
      return null;
    }
    case 'nim': {
      // ニム零式（2026-12-23）: 賭ける・札を出す（番の通し番号つき）・もう一度・観戦。形はここで、決まりは core で確かめる
      if (!isObj(o.action)) return null;
      const a = o.action;
      const seq = typeof a.seq === 'number' && Number.isInteger(a.seq) && a.seq >= 0 ? a.seq : null;
      if (a.k === 'bet' && seq !== null) {
        if (a.a === 'raise') return isAmount(a.to) ? { k: 'nim', action: { k: 'bet', a: 'raise', to: a.to, seq } } : null;
        return a.a === 'call' || a.a === 'fold' ? { k: 'nim', action: { k: 'bet', a: a.a, seq } } : null;
      }
      if (a.k === 'play' && seq !== null) return typeof a.p === 'number' && Number.isInteger(a.p) && a.p >= 0 && a.p < NZ.deck ? { k: 'nim', action: { k: 'play', p: a.p, seq } } : null;
      if (a.k === 'again' || a.k === 'watch') return typeof a.on === 'boolean' ? { k: 'nim', action: { k: a.k, on: a.on } } : null;
      return null;
    }
    case 'slot': {
      if (!isObj(o.action)) return null;
      const a = o.action;
      const int = (v: unknown, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
      // BET の倍率（1〜3。ない = 1BET。前の画面は送らない）
      if (a.k === 'spin') {
        if (a.mult === undefined) return { k: 'slot', action: { k: 'spin' } };
        return int(a.mult, 3) && (a.mult as number) >= 1 ? { k: 'slot', action: { k: 'spin', mult: a.mult as number } } : null;
      }
      if (a.k === 'stop' && int(a.reel, 2) && int(a.press, 20)) return { k: 'slot', action: { k: 'stop', reel: a.reel as number, press: a.press as number } };
      return null;
    }
    default:
      return null;
  }
}

/** ピットフォールの罠の置き方（数とマスの番号だけ。重なり・スタートとゴール・道は core で確かめる） */
function parsePfPlacement(v: unknown): PfPlacement | null {
  if (!isObj(v) || !Array.isArray(v.normal) || v.normal.length > PF.normal || !v.normal.every(pfIsCell)) return null;
  const one = (x: unknown): number | null | undefined => (x === null ? null : pfIsCell(x) ? x : undefined);
  const stealth = one(v.stealth);
  const fake = one(v.fake);
  if (stealth === undefined || fake === undefined) return null;
  return { normal: [...(v.normal as number[])], stealth, fake };
}

const isTile = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 136;
const isKind = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 34;
const MJ_CALLS = new Set(['ron', 'pon', 'kan', 'chi', 'pass']);

function parseMjAction(o: Record<string, unknown>): MjAction | null {
  switch (o.k) {
    case 'discard':
    case 'riichi':
      return isTile(o.tile) ? { k: o.k, tile: o.tile } : null;
    case 'tsumo':
    case 'kyuushu':
      return { k: o.k };
    case 'ankan':
    case 'kakan':
      return isKind(o.kind) ? { k: o.k, kind: o.kind } : null;
    case 'call': {
      if (typeof o.call !== 'string' || !MJ_CALLS.has(o.call)) return null;
      if (o.tiles === undefined) return { k: 'call', call: o.call as MjCall };
      if (!Array.isArray(o.tiles) || o.tiles.length !== 2 || !o.tiles.every(isTile)) return null;
      return { k: 'call', call: o.call as MjCall, tiles: [o.tiles[0] as number, o.tiles[1] as number] };
    }
    default:
      return null;
  }
}

function parseTradeOp(o: Record<string, unknown>): UgTradeOp | null {
  const id = typeof o.id === 'string' && o.id.length <= 40 ? o.id : null;
  switch (o.k) {
    case 'ask':
      return typeof o.to === 'string' && o.to.length <= 64 ? { k: 'ask', to: o.to } : null;
    case 'answer':
      return id && typeof o.accept === 'boolean' ? { k: 'answer', id, accept: o.accept } : null;
    case 'offer':
      return id && !giveShapeProblem(o.give) ? { k: 'offer', id, give: o.give as TradeGive } : null;
    case 'approve':
      return id ? { k: 'approve', id } : null;
    case 'cancel':
      return id ? { k: 'cancel', id } : null;
    default:
      return null;
  }
}
