// 共通市場の画面と、端末での営業（docs/MARKET_RANKING_PLAN.md）。
// サーバーを偽物に差し替え、core の市場の規則（createMarket・marketView・startDay・commitDay・runSync）で答える。
// 端末で1日を営業すると、営業の終わり（閉店して精算したとき）にその日を送り、サーバーの確かめ方（verify）を通って受け取られることまで確かめる（じろ7 5）。
// 営業の途中のセーブ（じろ7 4）も、core の決まり（checkpointProblem・validCheckpoint）で答える。
import { gunzipSync } from 'node:zlib';
import { expect, test, type Locator, type Page, type Request, type WebSocketRoute } from './fixtures';
import { flick, lift, mix, tilt } from './craft-hands';
import {
  addDays,
  addStep,
  arrangeShow,
  BAR,
  type BarAnswer,
  type BarOp,
  type BarWork,
  barClassic,
  type CraftStep,
  craftRecord,
  makeWork,
  nextStage,
  perfectRecord,
  serveFor,
  workDrink,
  workFor,
  classicDrink,
  drink,
  type DrunkState,
  ugNearBar,
  checkpointOwn,
  checkpointProblem,
  checksum,
  commitDay,
  contestEnter,
  contestVote,
  createMarket,
  ensureContests,
  updateMarketSettings,
  finishSync,
  jstDateKey,
  joinMarket,
  jstMidnight,
  launchMissile,
  marketAction,
  marketCredit,
  type CreditOp,
  marketView,
  nextJstMidnight,
  nextSyncAt,
  periodSummary,
  playerCompany,
  retireCompany,
  runSync,
  startDay,
  syncPending,
  blackMarketBuy,
  bjApply,
  bjKey,
  bjNewTable,
  bjPayoutsDone,
  bjPlaceBet,
  bjSit,
  bjStand,
  bjTick,
  bjView,
  casinoMoney,
  csFee,
  csMe,
  csNewRow,
  csNatScope,
  csRanking,
  csRecord,
  type CasinoStatRow,
  heAct,
  heCashoutsDone,
  heLeave,
  heNewTable,
  heOptions,
  heSit,
  heTick,
  heView,
  MJ,
  mjAct,
  mjAway,
  mjNewTable,
  mjReset,
  mjSeatOf,
  mjSit,
  mjTick,
  mjView,
  SLOT,
  slotLeave,
  slotNewJackpot,
  slotNewMachine,
  slotSit,
  slotAddCoins,
  slotSpin,
  slotStop,
  slotView,
  type MjAction,
  RL,
  rlBetProblem,
  rlBetsTotal,
  rlClearBets,
  rlNewTable,
  rlPayoutsDone,
  rlPlaceBets,
  rlSit,
  rlStand,
  rlTick,
  rlView,
  BC,
  bcBetProblem,
  bcBetsTotal,
  bcClearBets,
  bcEncodeRoad,
  bcNewTable,
  bcOpen,
  bcPayoutsDone,
  bcPlaceBets,
  bcSit,
  bcStand,
  bcTick,
  bcView,
  type BcBets,
  type SpAction,
  type SpMode,
  type SpTable,
  spBid,
  spCharged,
  spCharges,
  spConsent,
  spMarketMove,
  spMarketStores,
  spMoveDone,
  spSetLots,
  storeDigests,
  storeDisplayName,
  openStore,
  makeEmployee,
  makeCtx,
  checkMoney,
  BALANCE,
  type MarketCompany,
  type SpStoreLot,
  spChoose,
  spEnd,
  spExchange,
  spMarketCharge,
  spMarketLimit,
  spNewTable,
  spPayoutsDone,
  spReady,
  spSit,
  spStand,
  spTick,
  spUnready,
  spView,
  type BcResult,
  type RlBets,
  SB,
  sbBetProblem,
  sbBetsTotal,
  sbClearBets,
  sbNewTable,
  sbPayoutsDone,
  sbPlaceBets,
  sbSit,
  sbStand,
  sbTick,
  sbView,
  type SbBets,
  CR,
  crBetProblem,
  crBetsTotal,
  crClearBets,
  crDown,
  crDownProblem,
  crNewTable,
  crPayoutsDone,
  crPlaceBets,
  crProfit,
  crSeatOf,
  crSit,
  crStand,
  crThrow,
  crThrowProblem,
  crTick,
  crView,
  type CrAction,
  PF,
  pfAgain,
  pfConfirm,
  pfIsTrapCell,
  pfDraft,
  pfMove,
  pfNewTable,
  pfPayoutsDone,
  pfSeatOf,
  pfSit,
  pfSitProblem,
  pfStand,
  pfTick,
  pfView,
  type PfAction,
  type PfPlacement,
  type CrBets,
  joinMarket as joinMarketCore,
  tradeExecute,
  ugEnter as ugEnterCore,
  INTEL,
  intelOp,
  hiddenStoreIds,
  type IntelOp,
  sabotageOp,
  type SabotageOp,
  ugLeave as ugLeaveCore,
  ugGate,
  ugGateCheck,
  ugLoungeNear,
  UG_RENEW_MS,
  ugRenew,
  type UgGateId,
  UG_MAP,
  UG_B2_Z,
  UG_GRAND_SLOT_COIN,
  ugJackpotNews,
  type BigWin,
  ugEnter,
  validCheckpoint,
  awayMoney,
  bankIngest,
  bankOf,
  bankOp,
  bankRatePush,
  bankView,
  parseBankOp,
  marketCreditAck,
  marketCatchUp,
  marketCreditInbox,
  type BankGame,
  type BankOp,
  type Action,
  type GameState,
  type MarketState,
  NZ,
  NZ_CHARGE,
  nzAgain,
  nzBet,
  nzCharged,
  nzCharges,
  nzGameRecord,
  nzGameView,
  nzKey,
  nzMarketLimits,
  nzNewTable,
  nzPayoutsDone,
  nzPlay,
  nzPrepReady,
  nzPrepared,
  nzRoundResults,
  nzSit,
  nzStand,
  nzTick,
  nzView,
  type NzAct,
  type NzAction,
  type NzTable,
} from '@jiro/core';

import { computeRanking, type RankAggRow, type RankBoard, type RankMetric } from '../../server/src/ranking';

const SERVER = 'https://mock.jiro.test';

/**
 * 流すはずの曲が name に変わったか。曲は次の数コマで切り替わるが、画面をソフトウェアで描く試験の機械では 1 コマに 1 秒以上かかることがあるので、
 * 長めに待つ。5 秒より遅いときと変わらなかったときは、その間に何コマ描けたかを記録に残す（描くのが詰まっただけか、切り替えの不具合かの見分け）
 */
const expectBgm = async (ug: Locator, name: string) => {
  const t0 = Date.now();
  const count = await ug.evaluateHandle(() => {
    const c = { n: 0, worst: 0, on: true };
    let last = performance.now();
    const f = (now: number) => {
      if (!c.on) return;
      c.n++;
      c.worst = Math.max(c.worst, now - last);
      last = now;
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
    return c;
  });
  let ok = false;
  try {
    await expect(ug).toHaveAttribute('data-bgm', name, { timeout: 45_000 });
    ok = true;
  } finally {
    const ms = Date.now() - t0;
    const c = await count.evaluate((x) => {
      x.on = false;
      return { n: x.n, worst: Math.round(x.worst) };
    });
    if (!ok || ms > 5000) console.log(`[曲の切り替え] ${test.info().project.name} ${name || '（なし）'}: ${ok ? '' : '変わらない '}${ms}ms・${c.n}コマ・いちばん長い1コマ ${c.worst}ms`);
  }
};

/** 同期が済んだ期間の集計から、ランキングのもとの行を作る（サーバーの rank_agg と同じ形。期間はまとめて1つ） */
function rankRows(m: MarketState): RankAggRow[] {
  const by = new Map<string, RankAggRow>();
  for (const run of m.syncLog) {
    for (const r of periodSummary(m, run.periodId)) {
      const cur = by.get(r.companyId) ?? {
        scope_key: 'W', market_id: m.id, company_id: r.companyId, entry: m.settings.entry, kind: r.kind, player_id: r.ownerId, name: r.name, days: 0, manual_days: 0, flagged_days: 0,
        net_sales: 0, operating_profit: 0, final_profit: 0, sat_sum: 0, sat_count: 0, market_net_sales: 0, emp_sat_sum: 0, emp_sat_days: 0, quality_sum: 0, quality_days: 0, value_start: r.valueStart, value_end: r.valueEnd,
      };
      cur.days += r.days;
      cur.manual_days += r.manualDays;
      cur.net_sales += r.netSales;
      cur.operating_profit += r.operatingProfit;
      cur.final_profit += r.finalProfit;
      cur.sat_sum += r.satisfactionSum;
      cur.sat_count += r.satisfactionCount;
      cur.market_net_sales += r.marketNetSales;
      cur.emp_sat_sum += r.empSatSum;
      cur.emp_sat_days += r.empSatDays;
      cur.quality_sum += r.qualitySum;
      cur.quality_days += r.qualityDays;
      cur.value_end = r.valueEnd;
      by.set(r.companyId, cur);
    }
  }
  return [...by.values()];
}
const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` });
};

/** 端末が送った本文（日の確定・途中のセーブは gzip で圧縮して送る。サーバーの GZIP_JSON と同じ Content-Type） */
function bodyText(req: Request): string {
  const buf = req.postDataBuffer();
  if (!buf) return '{}';
  const gz = (req.headers()['content-type'] ?? '').startsWith('application/x-jiro-json-gzip');
  return gz ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
}

/** 払う額のバー（探偵・緑色の魔人）を、その額の表示になる所まで動かす（'max' は右端） */
async function payTo(box: Locator, want: string): Promise<void> {
  const got = await box.locator('[data-pay-bar]').evaluate((bar, w) => {
    const input = bar.querySelector<HTMLInputElement>('[data-pay-range]')!;
    const out = bar.querySelector('[data-pay-out]')!;
    const max = Number(input.max);
    for (let i = w === 'max' ? max : 0; i <= max; i++) {
      input.value = String(i);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (w === 'max' || out.textContent === w) return out.textContent;
    }
    return null;
  }, want);
  expect(got, `${want} の目盛りがない`).not.toBeNull();
}

function mockMarket(page: Page) {
  let market: MarketState | null = null;
  const start = Date.now();
  const cids = new Set<string>();
  const acts: Action[] = [];
  const commits: { ok: boolean; flags?: string[]; reject?: string[]; duplicate?: boolean }[] = [];
  /** 途中のセーブ（会社の id → 中身）と、受け取った版 */
  const cpTexts = new Map<string, string>();
  const checkpoints: number[] = [];
  /** 日の確定・途中のセーブの本文の Content-Type（圧縮して送っているかを確かめる） */
  const bodyTypes: string[] = [];
  /** 通信が切れたときの代わり（true の間、送信を届かなくする） */
  const net = { offline: false, /** 日を始める要求の返事を遅らせる（ミリ秒） */ startDelay: 0 };
  /** JIRO BANK: 受け取った操作・画面の読み込み（'ws' = 知らせの接続のトークンも）・つないだ知らせの接続 */
  const bankOps: (BankOp & { device?: number })[] = [];
  const bankGets: string[] = [];
  const bankWs = new Set<WebSocketRoute>();
  /** 受け取った決済の番号 */
  let bankN = 0;
  /** 差分の受け取り（credit/inbox?since=版）の since（since なしは -1） */
  const catchUps: number[] = [];
  /** 市場の様子の受け取り: 会社の状態を省けたら true（C1） */
  const views: boolean[] = [];
  /** 市場の様子の返事を遅らせる（ミリ秒。遅い回線の代わり） */
  const lag = { view: 0 };
  /** true の間、銀行の操作を受け付けたあと返事を届けない（通信が切れた代わり。1 回で戻る） */
  const bankDrop = { next: false };
  let skew = 0;
  const now = () => Date.now() + skew;
  // 本物の地下のサーバーと同じく、地下にいる会社の「地下にいる」札（90 秒）を 30 秒ごとに延ばす（遅い環境で試験が 90 秒を超えても賭けられるように）
  const lease = setInterval(() => {
    if (market) ugRenew(market, market.companies.filter((c) => c.underground).map((c) => c.id), now());
  }, UG_RENEW_MS);
  page.once('close', () => clearInterval(lease));
  return {
    get market() {
      return market;
    },
    now,
    acts,
    commits,
    checkpoints,
    bodyTypes,
    net,
    bankOps,
    bankGets,
    bankWs,
    catchUps,
    views,
    lag,
    bankDrop,
    /** カジノの決済が確定した（地下のサーバーの代わり）。ago = 何ミリ秒前か。実際の金利が変わったら、開いている画面に知らせる */
    casino(net: number, game: BankGame = 'roulette', ago = 0) {
      const at = now() - ago;
      const { b, log } = bankOf(market!, at);
      const bet = Math.abs(net) * 2;
      const n = ++bankN;
      const r = bankIngest(b, log, 'e2e', [{ n, id: `t:${n}:${at}`, g: game, tb: 't', at, bet, pay: bet - net, ref: 0, net }], at);
      if (r.changed) for (const ws of bankWs) ws.send(JSON.stringify(bankRatePush(market!)));
      return r;
    },
    /** サーバーの時計を、次の JST の0時の31分後（営業中の日を待つ30分のあと）に進めて同期する（アラームの代わり） */
    midnight() {
      const t = nextJstMidnight(now()) + 31 * 60_000;
      skew = t - Date.now();
      for (;;) {
        const r = runSync(market!, now());
        if (r.status === 'more') continue;
        if (r.status === 'ranking') finishSync(market!, now());
        break;
      }
    },
    async install() {
      await page.routeWebSocket(/\/market\/mk1\/bank\/ws/, (ws) => {
        bankWs.add(ws);
        ws.onClose(() => bankWs.delete(ws));
      });
      await page.route(`${SERVER}/api/v1/**`, async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const send = (body: unknown, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const p = url.pathname;
        if (p === '/api/v1/game-version') return send({ gameVersion: 'e2e', minClientVersion: '0.0.0', protocol: 1 });
        if (p === '/api/v1/auth/anonymous') return send({ playerId: 'u1', token: 'tok' });
        if (p === '/api/v1/profile') return send({ playerId: 'u1', name: 'テスター' });
        if (p === '/api/v1/markets') return send({ markets: market ? [{ marketId: 'mk1', code: 'MKT234', name: market.name, createdAt: start, isOwner: true }] : [] });
        if (p === '/api/v1/market/create') {
          const b = JSON.parse(req.postData() ?? '{}') as { name?: string; companyName: string; settings?: Record<string, unknown> };
          market = createMarket({ id: 'mk1', name: b.name || 'テストの市場', seed: 4242, now: now(), settings: b.settings ?? {}, creator: { ownerId: 'u1', companyName: b.companyName } });
          return send({ marketId: 'mk1', code: 'MKT234', name: market.name }, 201);
        }
        if (p === '/api/v1/market/mk1/settings') {
          const r = updateMarketSettings(market!, JSON.parse(req.postData() ?? '{}'), { by: 'u1', now: now() });
          return r.ok ? send({ ok: true, name: market!.name, settings: market!.settings, changed: r.changed }) : send({ error: r.reason, code: 'settings_refused' }, 409);
        }
        if (p === '/api/v1/market/mk1/act') {
          const b = JSON.parse(req.postData() ?? '{}') as { cid: string; action: Action };
          if (cids.has(b.cid)) return send({ ok: true, duplicate: true });
          cids.add(b.cid);
          acts.push(b.action);
          return send(marketAction(market!, 'u1', b.action, now()));
        }
        if (p === '/api/v1/market/mk1/retire') {
          const r = retireCompany(market!, 'u1', now());
          return r.ok ? send({ ok: true }) : send({ error: r.reason, code: 'retire_refused' }, 409);
        }
        if (p === '/api/v1/market/mk1/credit') {
          const b = JSON.parse(req.postData() ?? '{}') as { cid: string; op: CreditOp };
          if (cids.has(b.cid)) return send({ ok: true, duplicate: true });
          cids.add(b.cid);
          const r = marketCredit(market!, 'u1', b.op, now());
          return send(r.ok ? { ok: true, creditId: r.credit.id, status: r.credit.status } : { ok: false, reason: r.reason });
        }
        if (p === '/api/v1/market/mk1/day/start') {
          if (net.startDelay > 0) await new Promise((r) => setTimeout(r, net.startDelay));
          const b = JSON.parse(req.postData() ?? '{}') as { token: string; baseVersion: number };
          const r = startDay(market!, 'u1', now(), b.token, b.baseVersion);
          return r.ok ? send({ ok: true, ticket: r.ticket }) : send({ error: r.reason, code: r.code }, 409);
        }
        if (p === '/api/v1/market/mk1/day/commit' && net.offline) return route.abort('internetdisconnected');
        if (p === '/api/v1/market/mk1/day/commit') {
          bodyTypes.push(req.headers()['content-type'] ?? '');
          const b = JSON.parse(bodyText(req)) as { token: string; state: GameState };
          const r = commitDay(market!, 'u1', now(), b.token, b.state);
          commits.push(r);
          return send({ ...r, companyId: playerCompany(market!, 'u1')?.id ?? null });
        }
        if (p === '/api/v1/market/mk1/checkpoint') {
          const c = playerCompany(market!, 'u1');
          if (req.method() === 'GET') {
            const cp = c ? validCheckpoint(c) : null;
            if (!c || !cp) return send({ ok: false, code: 'none' });
            return send({ ok: true, meta: cp, stateText: cpTexts.get(c.id) });
          }
          bodyTypes.push(req.headers()['content-type'] ?? '');
          const b = JSON.parse(bodyText(req)) as { rev: number; baseVersion: number; token: string; sum: string; stateText: string };
          if (checksum(b.stateText) !== b.sum) return send({ error: 'corrupt', message: '中身が変わりました' }, 400);
          const st = JSON.parse(b.stateText) as GameState;
          const bad = checkpointProblem(c ?? null, b, st);
          if (bad || !c) return send({ error: bad?.code ?? 'not_member', message: bad?.reason ?? '' }, 409);
          c.checkpoint = { rev: b.rev, baseVersion: b.baseVersion, token: b.token, savedAt: now(), day: st.day, phase: st.phase, sum: b.sum, length: b.stateText.length, slot: 0, own: checkpointOwn(market!, c, st) };
          cpTexts.set(c.id, b.stateText);
          checkpoints.push(b.rev);
          return send({ ok: true, rev: b.rev, savedAt: now() });
        }
        if (p === '/api/v1/rankings') {
          const board = (url.searchParams.get('board') ?? 'community') as RankBoard;
          const metric = (url.searchParams.get('metric') ?? 'overall') as RankMetric;
          const lines = computeRanking(market ? rankRows(market) : [], board, metric).map((l) => ({ ...l, prevRank: null, mine: l.playerId === 'u1' }));
          return send({ board, scope: url.searchParams.get('scope'), scopeKey: 'W2026-11-02', prevKey: 'W2026-10-26', metric, metricLabel: metric, perDay: board !== 'community', total: lines.length, rows: lines, mine: lines.filter((l) => l.mine) });
        }
        if (p === '/api/v1/rewards') return send({ rewards: [{ key: 'r1', title: '🥇 2026-11-02の週・コミュニティ 総合1位', createdAt: start }] });
        // 地下（地下の計画 2026-12-01）
        if (p === '/api/v1/market/mk1/underground/enter') {
          // 端末の今の所持金（地下の画面に地上と同じ所持金を出す）
          const b = JSON.parse(req.postData() ?? '{}') as { money?: number; stores?: Record<string, string> };
          const r = ugEnter(market!, 'u1', now(), b.money, b.stores);
          return r.ok ? send({ ...r, token: 'ugtok', expiresAt: now() + 600_000 }) : send({ error: r.reason, code: 'underground_refused' }, 409);
        }
        // ミサイル（じろ8。統合修正 v2.0: 弾道ミサイルZは {pref}、核ミサイル超は {weapon:'super', region}）
        if (p === '/api/v1/market/mk1/missile') {
          const b = JSON.parse(req.postData() ?? '{}') as { pref?: string; weapon?: string; region?: string };
          const sup = b.weapon === 'super';
          const r = launchMissile(market!, 'u1', (sup ? b.region : b.pref) ?? '', now(), sup ? 'super' : 'z');
          const me = playerCompany(market!, 'u1');
          return send(
            r.ok
              ? { ok: true, prefName: r.strike.prefName, targets: Object.keys(r.strike.schedule).length, missiles: me?.state.armory?.missiles ?? 0, superNukes: me?.state.armory?.superNukes ?? 0 }
              : { ok: false, reason: r.reason },
          );
        }
        // JIRO BANK（docs/BANK_PLAN.md）: 銀行の様子と操作（要求 ID で一度だけ。サーバーと同じ core の決まり）
        if (p === '/api/v1/market/mk1/bank') {
          const t = now();
          const c = playerCompany(market!, 'u1');
          const view = () => ({ ...bankView(market!, c?.id ?? null, t), ...(c?.openDay ? { busy: true, hand: awayMoney(market!, c) } : {}) });
          if (req.method() === 'GET') {
            const ws = url.searchParams.get('ws') === '1';
            bankGets.push(ws ? 'ws' : '');
            return send({ ...view(), ...(ws ? { ws: 'bank-token' } : {}) });
          }
          const b = JSON.parse(req.postData() ?? '{}') as { rid: string; op: unknown; since?: number; device?: number };
          const op = parseBankOp(b.op);
          if (!op || typeof b.rid !== 'string') return send({ error: 'bad_request', message: '形式が不正です' }, 400);
          const was = market!.bank?.bp;
          const r = cids.has(`bnk:${b.rid}`) ? ({ ok: true, text: '受け付け済みです' } as const) : bankOp(market!, c!, op, t, b.device, b.since === undefined && b.device === undefined);
          if (r.ok && !cids.has(`bnk:${b.rid}`)) {
            cids.add(`bnk:${b.rid}`);
            bankOps.push({ ...op, ...(b.device !== undefined ? { device: b.device } : {}) });
          }
          if (market!.bank?.bp !== was) for (const ws of bankWs) ws.send(JSON.stringify(bankRatePush(market!)));
          if (bankDrop.next) {
            bankDrop.next = false;
            return route.abort('internetdisconnected');
          }
          return send({ ...r, view: view(), ...(c?.openDay ? { inbox: marketCreditInbox(market!, 'u1') } : typeof b.since === 'number' ? { sync: marketCatchUp(market!, 'u1', b.since) } : {}) });
        }
        // 届け物（営業中の会社のお金の出し入れ）: 受け取る・入れたか断ったかの返事
        if (p === '/api/v1/market/mk1/credit/inbox') {
          // since（端末の会社の状態の版）があれば、サーバーが動かした差分も返す（サーバーと同じ。company-money.ts）
          const since = url.searchParams.get('since');
          const sync = since !== null ? marketCatchUp(market!, 'u1', Number(since)) : null;
          catchUps.push(since === null ? -1 : Number(since));
          return send({ ok: true, inbox: marketCreditInbox(market!, 'u1'), ...(sync ? { sync } : {}) });
        }
        if (p === '/api/v1/market/mk1/credit/ack') {
          const b = JSON.parse(req.postData() ?? '{}') as { acks: { id: string; applied: boolean }[] };
          const r = marketCreditAck(market!, 'u1', b.acks, now());
          return send(r.ok ? { ok: true } : { error: 'not_member', message: r.reason }, r.ok ? 200 : 409);
        }
        // 月間ラーメン大賞（じろ8）
        if (p === '/api/v1/market/mk1/contest') {
          const b = JSON.parse(req.postData() ?? '{}') as { op: { kind: string; menuId?: string; call?: unknown; comment?: string; companyId?: string } };
          const c = playerCompany(market!, 'u1');
          const r = b.op.kind === 'enter' && c ? contestEnter(market!, c, b.op, now()) : contestVote(market!, 'u1', c?.id ?? null, b.op.companyId, now());
          return send(r.ok ? { ok: true } : { ok: false, reason: r.reason });
        }
        if (p === '/api/v1/market/mk1') {
          const t = now();
          ensureContests(market!, t);
          const v = marketView(market!, 'u1', t);
          // 会社の状態は、端末が同じ中身を持っていれば送らない（サーバーと同じ。C1）
          if (v.mine) {
            const { state, ...mine } = v.mine;
            const stateTag = checksum(JSON.stringify(state));
            const same = new URL(req.url()).searchParams.get('have') === stateTag;
            if (req.method() === 'GET') views.push(same);
            if (lag.view > 0) await new Promise((r) => setTimeout(r, lag.view));
            v.mine = { ...mine, stateTag, ...(same ? {} : { state }) } as typeof v.mine;
          }
          return send({
            ...v,
            clock: { serverNow: t, nextMidnight: nextJstMidnight(t), nextSyncAt: nextSyncAt(market!, t), syncPending: syncPending(market!, t) },
            code: 'MKT234',
            isOwner: true,
            joined: true,
            today: jstDateKey(t),
          });
        }
        return send({ error: 'not found', code: 'not_found' }, 404);
      });
    },
  };
}

type Jiro = {
  host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean; reason?: string }> };
  returnToTitle(): Promise<void>;
};

test('共通市場: 市場を作り、端末で1日を営業して送ると受け取られ、0時に全社がそろう', async ({ page }) => {
  test.setTimeout(120_000);
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  // サーバーの URL は入口では変えられない（表示だけ）。設定の画面で「変更する」を押して変える
  await expect(lobby.locator('input[placeholder*="workers.dev"]')).toHaveCount(0);
  await expect(lobby.locator('[data-server-url-missing], [data-server-url]').first()).toBeVisible();
  await lobby.locator('[data-open-settings]').click();
  const settings = page.locator('.screen.settings');
  await settings.locator('[data-server-url-edit]').click();
  await settings.locator('[data-server-url-input]').fill(`${SERVER}/`);
  await settings.locator('[data-server-url-save]').click();
  await expect(settings.locator('[data-server-url]')).toHaveText(SERVER);
  await settings.getByRole('button', { name: '閉じる' }).click();
  await expect(lobby.locator('[data-server-url]')).toHaveText(SERVER);
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('テスト亭');
  // 作る人が決める: 参加企業数（AI で埋める）
  await lobby.locator('[data-max-companies]').selectOption('4');
  // 市場の街を地図で選ぶ（市場は1つの街）
  await lobby.locator('[data-pick-city]').click();
  const cityMap = page.locator('[data-store-map]');
  await cityMap.locator('[data-map-region="近畿"]').click();
  await cityMap.locator('[data-map-pref="27"]').click();
  await cityMap.locator('[data-map-muni="27100"]').click();
  await cityMap.locator('[data-map-confirm]').click();
  await expect(cityMap).toHaveCount(0);
  await expect(lobby.locator('[data-city-label]')).toHaveText('大阪府 大阪市');
  await lobby.locator('[data-create-market]').click();
  // 市場の画面
  const screen = page.locator('.screen.market');
  await expect(screen.locator('.market-head')).toContainText('テストの市場');
  await expect(screen.locator('.market-head .room-code')).toHaveText('MKT234');
  await expect(screen.locator('[data-market-day]')).toHaveText('まだ0日');
  await expect(screen.locator('[data-auto-status]')).toHaveText('まだありません');
  await expect(screen.locator('[data-sync]')).toContainText('次の0時まで');
  const rows = screen.locator('.market-standings .trow[data-company]');
  await expect(rows).toHaveCount(4);
  expect(mock.market!.settings.maxCompanies).toBe(4);
  await expect(screen.locator('.market-standings .trow.mine')).toContainText('テスト亭（あなた）');
  // じろ6: 先頭に自分の順位・シェア・売上・企業価値（どの切り替えでも見える）
  await expect(screen.locator('.market-head [data-my-market-rank]')).toContainText('位 / 4社');
  await expect(screen.locator('.market-head .market-my-kpis')).toContainText('企業価値');
  // 決まりは「設定」の切り替え
  await screen.locator('[data-market-tab="settings"]').click();
  await expect(screen.locator('.market-rules')).toContainText('4社まで');
  expect(mock.market!.settings.cityCode).toBe('27100');
  expect(mock.market!.companies.every((c) => c.state.company.stores[0]!.location === '27100')).toBe(true);
  await expect(screen.locator('.market-rules')).toContainText('大阪府 大阪市');
  // 出店の範囲（じろ1 Q13）: はじめは市場の街。次の「同じ都道府県」の条件の様子が出る（「出店と採用」の切り替え）
  await screen.locator('[data-market-tab="grow"]').click();
  const range = screen.locator('[data-market-range="city"]');
  await expect(range).toContainText('出店の範囲: 市場の街');
  await expect(range.locator('[data-range-check="cityStores"]')).toContainText('市場の街に2店以上（今 1店）');
  // 2つ目は直近7日の純売上（シェアの条件はやめた。オーナーの指示 2026-12-11）
  await expect(range.locator('[data-range-check="sales"]')).toContainText('直近7日の純売上（全店）が¥1,000,000以上');
  await expect(range.locator('[data-range-check="share"]')).toHaveCount(0);
  // 市場の画面: 地図で出店先を見る（市場の街を開いた状態で始まる。駅前・住宅街・郊外の3か所。ほかの市区町村へも移れる。じろ1 Q11）
  await screen.locator('[data-market-open-map]').click();
  const siteMap = page.locator('[data-store-map]');
  await expect(siteMap.locator('[data-muni="27100"]')).toHaveClass(/selected/);
  await expect(siteMap.locator('[data-muni]').nth(1)).toBeAttached();
  await expect(siteMap.locator('[data-site]')).toHaveCount(3);
  // 出店の範囲（じろ1 Q13）: はじめは市場の街の中だけ
  await expect(siteMap).toContainText('出店の範囲: 市場の街');
  await siteMap.locator('[data-map-site="station"] button').click();
  // 空きの件数は出さない（ほかの会社の出店場所を見せない。オーナーの判断 2026-12-01）。市場の街の中は見込みを出す
  await expect(siteMap.locator('[data-map-site="station"]')).toContainText('初期費用');
  await expect(siteMap.locator('[data-map-site="station"]')).not.toContainText('空き');
  await expect(siteMap.locator('[data-map-site="station"]')).toContainText('競合 同じ場所');
  await expect(siteMap.locator('[data-map-confirm]')).toBeDisabled();
  await siteMap.locator('[data-map-close]').click();
  await expect(siteMap).toHaveCount(0);
  // 屋号を変える（市場の会社の名前も変わる。「自社」の切り替え）
  await screen.locator('[data-market-tab="mine"]').click();
  await screen.locator('[data-rename-shop]').fill('テスト亭 本舗');
  await screen.locator('[data-rename-shop-ok]').click();
  await expect.poll(() => mock.market!.companies[0]!.name).toBe('テスト亭 本舗');
  // 20 秒ごとの読み直し: 会社の状態が変わっていなければ、状態は受け取らず、前のもので描く（C1）
  await page.waitForTimeout(1000);
  const seen = mock.views.length;
  await expect.poll(() => mock.views.length, { timeout: 30_000 }).toBeGreaterThan(seen);
  expect(mock.views.slice(seen)).toEqual([true]);
  await expect(screen.locator('.market-head .market-my-kpis')).toContainText('企業価値');
  await screen.locator('[data-market-tab="rank"]').click();
  await expect(screen.locator('.market-standings .trow.mine')).toContainText('テスト亭 本舗（あなた）');
  expect(mock.acts.map((a) => a.type)).toContain('rename');
  await shot(page, '60-market');
  // 営業していない間の経営: 本店の方針の値段を定価の90%にする（サーバーへ操作を送る）
  const storeId = mock.market!.companies[0]!.state.company.stores[0]!.id;
  await screen.locator('[data-market-tab="mine"]').click();
  await screen.locator(`[data-price="${storeId}"]`).selectOption('0.9');
  await expect.poll(() => mock.market!.companies[0]!.state.company.stores[0]!.policy.priceMult).toBe(0.9);
  expect(mock.acts.map((a) => a.type)).toContain('setStorePolicy');
  // 自動経営の方針（会社全体）: 借入の許可は、変更前と後を見せて確かめてから変える
  await expect(screen.locator('.market-auto')).toContainText('自動経営の方針');
  await screen.locator('[data-pol-loan]').selectOption('true');
  const modal = page.locator('.modal');
  await expect(modal).toContainText('変更前: 許可しない');
  await expect(modal).toContainText('変更後: 許可する');
  await modal.getByRole('button', { name: '変更する' }).click();
  await expect.poll(() => mock.market!.companies[0]!.state.company.policy?.allowLoan ?? false).toBe(true);
  // 店ごとの方針: 人手が足りない日の短期バイト
  await screen.locator(`[data-temp-policy="${storeId}"]`).selectOption('1');
  await expect.poll(() => mock.market!.companies[0]!.state.company.stores[0]!.policy.tempWhenShort ?? false).toBe(true);

  // 端末で1日目を営業する（その日の条件 = 同じ地域の会社との客の取り合いの倍率をもらう）
  await screen.locator('[data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  const demand = await page.evaluate(() => {
    const s = (window as unknown as { __jiro: Jiro }).__jiro.host.state;
    return s.marketDemand?.[s.company.activeStoreId] ?? null;
  });
  expect(demand).not.toBeNull();
  expect(demand!).toBeLessThan(1);
  expect(mock.market!.pendingPeriods).toHaveLength(1);
  // 1日を早送り（開店 → 閉店まで）
  const phase = await page.evaluate(async () => {
    const app = (window as unknown as { __jiro: Jiro }).__jiro;
    const h = app.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
    return h.state.phase;
  });
  expect(phase).toBe('closed');
  // 営業の終わり（閉店して精算したとき）に、その日の結果を確定して送る（確かめて受け取られる。じろ7 5）。「翌日の仕込みへ」を押す前に届く
  await expect.poll(() => mock.commits.length).toBe(1);
  expect(mock.commits[0]!.reject ?? []).toEqual([]);
  expect(mock.commits[0]!.ok).toBe(true);
  expect(mock.commits[0]!.flags ?? []).toEqual([]);
  // 日の確定は gzip で圧縮して送る（店が多い会社でも上限に収まる）
  expect(mock.bodyTypes.length).toBeGreaterThan(0);
  expect(mock.bodyTypes.every((t) => t.startsWith('application/x-jiro-json-gzip'))).toBe(true);
  const me = () => playerCompany(mock.market!, 'u1')!;
  expect(me().progress.lastProcessedGameDate).toBe(1);
  expect(me().progress.manualProgressDays).toBe(1);
  expect(me().state.phase).toBe('closed');
  expect(me().state.finalizedDay).toBe(1);
  // 営業が終わっても営業報告の画面は自動で出ず、店に残る（オーナーの指示 2026-12-02）。データだけ先に送り、知らせる
  await expect(page.locator('.screen.results')).toHaveCount(0);
  await expect(page.locator('.toast').filter({ hasText: '営業データを市場に送りました' })).toBeVisible();
  const closeBtn = page.locator('[data-open-results]');
  await expect(closeBtn).toHaveText('🔒 お店を閉める');
  // 「お店を閉める」で営業報告の画面へ（送信の状態は確定済み。地下へのエレベーターのボタンはない）
  await closeBtn.click();
  await expect(page.locator('[data-send-status]')).toHaveAttribute('data-send-status', 'done');
  await expect(page.locator('[data-send-status]')).toContainText('確定済み');
  await expect(page.locator('[data-walk-out]')).toHaveCount(0);
  await shot(page, '61a-market-sent');
  // 「店舗に戻る」で店に戻ると、下のボタンは「営業報告へ」
  await page.locator('[data-back-shop]').click();
  await expect(page.locator('.screen.results')).toHaveCount(0);
  await expect(closeBtn).toHaveText('📋 営業報告へ');
  await closeBtn.click();
  await expect(mock.commits).toHaveLength(1);
  // 送ったあと、2日目の条件をもらう。「翌日の仕込みへ」で端末の2日目へ（もう一度は送らない）
  await expect.poll(() => me().openDay?.gameDate ?? null).toBe(2);
  await page.getByRole('button', { name: '翌日の仕込みへ →' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: Jiro }).__jiro.host.state.day)).toBe(2);
  expect(mock.commits).toHaveLength(1);
  await shot(page, '61-market-play');
  // 営業の途中のセーブ（じろ7 4）: 経営メニューの「☁ クラウドに保存」でサーバーへ（次の日へ進んだときにも自動で保存する）
  await expect.poll(() => mock.checkpoints.length).toBeGreaterThan(0);
  const savedBefore = mock.checkpoints.length;
  await page.evaluate(() => {
    const h = (window as unknown as { __jiro: Jiro }).__jiro.host;
    h.state.money += 0; // 状態の版を進めるための操作の代わりに、仕込みの時間を少し進める
    h.tick(0.5);
  });
  await page.locator('.chip.menu').click();
  await page.locator('.manage .tab[data-tab="system"]').click();
  await page.locator('[data-market-save] button', { hasText: '☁ クラウドに保存' }).click();
  await expect.poll(() => mock.checkpoints.length).toBeGreaterThan(savedBefore);
  await expect(page.locator('[data-cloud-status]')).toHaveAttribute('data-cloud-status', 'saved');
  await page.getByRole('button', { name: /閉じる/ }).first().click();
  // 営業中の経営メニューの「会社」に、企業間の貸し借り（オーナーの指示 2026-11-11）
  await page.locator('.chip.menu').click();
  await page.getByRole('button', { name: '会社', exact: true }).click();
  await expect(page.locator('.manage-body [data-market-credit=""]')).toContainText('貸し出しを申し込む');
  await page.getByRole('button', { name: /閉じる/ }).first().click();

  // 市場の画面へ戻る（途中の状態を保存してから戻る）。もう一度始めると、途中のセーブ（2日目の仕込み）から続ける
  const marker = await page.evaluate(() => (window as unknown as { __jiro: Jiro }).__jiro.host.state.t);
  void page.evaluate(() => (window as unknown as { __jiro: Jiro }).__jiro.returnToTitle());
  await page.getByRole('button', { name: '市場の画面に戻る' }).click();
  await expect(screen.locator('[data-market-play]')).toBeVisible();
  await screen.locator('[data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  await expect(page.locator('.toast').filter({ hasText: '途中のセーブ' })).toBeVisible();
  const resumed = await page.evaluate(() => {
    const s = (window as unknown as { __jiro: Jiro }).__jiro.host.state;
    return { day: s.day, phase: s.phase, t: s.t };
  });
  expect(resumed.day).toBe(2);
  expect(resumed.phase).toBe('prep');
  expect(resumed.t).toBeGreaterThanOrEqual(marker - 0.01);
  void page.evaluate(() => (window as unknown as { __jiro: Jiro }).__jiro.returnToTitle());
  await page.getByRole('button', { name: '市場の画面に戻る' }).click();
  await expect(screen.locator('[data-leader-day]')).toHaveText('1日目まで');
  await screen.locator('[data-market-tab="rank"]').click();
  await expect(screen.locator('.market-standings .trow.mine [data-progress]')).toContainText('1日目まで（今日 手動1日）');
  // 端末で2日目を営業中でも、市場の画面から経営の操作ができる（オーナーの指示 2026-11-11）
  await expect(screen.locator('[data-playing-note]')).toContainText('2日目を営業中');
  await screen.locator('[data-market-tab="mine"]').click();
  await screen.locator(`[data-price="${storeId}"]`).selectOption('1.1');
  await expect.poll(() => mock.market!.companies[0]!.state.company.stores[0]!.policy.priceMult).toBe(1.1);

  // 0時: いちばん進んだ会社（あなた・1日目）まで、AI 企業を自動営業でそろえる
  mock.midnight();
  expect(mock.market!.commonMarketDate).toBe(1);
  expect(mock.market!.companies.filter((c) => c.kind === 'ai').every((c) => c.progress.lastProcessedGameDate === 1 && c.days[0]?.source === 'auto')).toBe(true);
  await page.getByRole('button', { name: '← 市場から出る' }).click();
  await page.locator('.market-lobby [data-open-market="mk1"]').click();
  await expect(screen.locator('[data-market-day]')).toHaveText('1日目まで');
  // 0時に営業中だった2日目は30分を過ぎて無効 → サーバーの1日目の終わりの状態から2日目をやり直す
  await expect(screen.locator('[data-market-play]')).toContainText('2日目');
  await expect(screen.locator('.market-log')).toContainText('日目');
  // 自動営業の実行状況と競争の記録（仕様書 8.1・8.4）
  await expect(screen.locator('[data-auto-status]')).toContainText('1日目までそろえた・自動営業 3社日');
  await expect(screen.locator('[data-history] [data-sync-run]')).toHaveCount(1);
  await expect(screen.locator('[data-history] [data-sync-run]')).toContainText('1日目まで全社をそろえた');

  // ランキング（コミュニティ・全体、期間、種別、自社の順位、称号）
  await screen.locator('[data-open-ranking]').click();
  const rk = page.locator('.screen.ranking');
  await expect(rk.locator('[data-rank-row]')).toHaveCount(4);
  await expect(rk.locator('.trow.mine')).toContainText('テスト亭 本舗（あなた）');
  await expect(rk.locator('[data-my-rank]')).toContainText('位');
  await rk.locator('[data-metric]').selectOption('sales');
  await expect(rk.locator('.ranking-mine')).toContainText('sales');
  // 時価総額は、株式の廃止でなくなった（オーナーの判断 2026-12-25）。選択肢にも画面にも出ない
  await expect(rk.locator('[data-metric] option[value="sales"]')).toHaveCount(1);
  await expect(rk.locator('[data-metric] option[value="cap"]')).toHaveCount(0);
  await expect(rk).not.toContainText('時価総額');
  await expect(rk.locator('.trow.mine')).toContainText('テスト亭 本舗（あなた）');
  await rk.locator('[data-board="grown"]').click();
  await expect(rk.locator('.ranking-mine')).toContainText('1日あたり');
  await rk.locator('[data-scope="month"]').click();
  await expect(rk.locator('[data-reward="r1"]')).toContainText('総合1位');
  await shot(page, '62-ranking');
  await rk.locator('[data-ranking-back]').click();
  await expect(screen.locator('[data-market-day]')).toHaveText('1日目まで');
});

test('共通市場: 営業の終わりに送れないときは送信待ちとして端末に残し、通信が戻ると同じ日を一度だけ送る（じろ7 5-4・5-5）', async ({ page }) => {
  test.setTimeout(120_000);
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  await page.locator('.market-lobby input[placeholder="会社（店）の名前"]').fill('圏外亭');
  await page.locator('.market-lobby [data-create-market]').click();
  const screen = page.locator('.screen.market');
  await screen.locator('[data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  // 通信が切れた状態で1日を営業して閉店する
  mock.net.offline = true;
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: Jiro }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  // 店に残っている間は送れないことを知らせる。「お店を閉める」で営業報告の画面へ（送信待ちの状態が出る）
  await expect(page.locator('.toast').filter({ hasText: '送信待ち' }).first()).toBeVisible();
  await page.locator('[data-open-results]').click();
  const status = page.locator('[data-send-status]');
  await expect(status).toHaveAttribute('data-send-status', 'pending');
  await expect(status).toContainText('送信待ち');
  // 端末に残っている（画面を閉じても消えない）
  expect(await page.evaluate(() => !!localStorage.getItem('jiro.market.pending.mk1'))).toBe(true);
  expect(mock.commits).toHaveLength(0);
  // 送れるまで次の日へは進めない
  await page.getByRole('button', { name: '翌日の仕込みへ →' }).click();
  await expect(page.locator('.toast').filter({ hasText: '送信待ち' }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __jiro: Jiro }).__jiro.host.state.day)).toBe(1);
  await shot(page, '63-market-pending');
  // 通信が戻る → 「もう一度送る」で送る（同じ日の ID なので、何度送っても一度だけ数える）
  mock.net.offline = false;
  await status.locator('[data-send-retry]').click();
  await expect(status).toHaveAttribute('data-send-status', 'done');
  expect(mock.commits).toHaveLength(1);
  expect(mock.commits[0]!.ok).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('jiro.market.pending.mk1'))).toBeNull();
  const me = playerCompany(mock.market!, 'u1')!;
  expect(me.progress.manualProgressDays).toBe(1);
  await page.getByRole('button', { name: '翌日の仕込みへ →' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: Jiro }).__jiro.host.state.day)).toBe(2);
  expect(playerCompany(mock.market!, 'u1')!.progress.manualProgressDays).toBe(1);
});

test('共通市場: 0時を過ぎて計算が済んでいない間は、新しい日を始められない', async ({ page }) => {
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('夜更かし亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  await expect(screen.locator('[data-market-play]')).toBeEnabled();
  // 昨日（JST）に始めた日がまだ同期されていない
  const m = mock.market!;
  const yesterday = addDays(jstDateKey(Date.now()), -1);
  m.pendingPeriods = [yesterday];
  expect(syncPending(m, Date.now())).toBe(true);
  expect(jstMidnight(yesterday)).toBeLessThan(Date.now());
  await page.getByRole('button', { name: '← 市場から出る' }).click();
  await page.locator('.market-lobby [data-open-market="mk1"]').click();
  await expect(screen.locator('[data-sync]')).toHaveAttribute('data-sync', 'pending');
  await expect(screen.locator('[data-market-play]')).toBeDisabled();
});

test('共通市場: 遅い回線で「営業する」を続けて押しても、会社のデータは 1 回だけ読む。待っている間は知らせを出し、やめられる', async ({ page }) => {
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('連打亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  await expect(screen.locator('[data-market-play]')).toBeEnabled();
  mock.lag.view = 1500;
  const before = mock.views.length;
  const tap = (n: number) => page.evaluate((k) => { for (let i = 0; i < k; i++) document.querySelector<HTMLButtonElement>('[data-market-play]')!.click(); }, n);
  await tap(8);
  const busy = page.locator('[data-market-busy]');
  await expect(busy).toContainText('会社のデータを読み込んでいます');
  await shot(page, '61-market-loading');
  // やめると市場の画面に戻り、読み直しも続く
  await busy.locator('[data-market-busy-cancel]').click();
  await expect(busy).toHaveCount(0);
  await expect(screen).toBeVisible();
  await page.waitForTimeout(1800);
  expect(mock.views.length - before).toBeLessThanOrEqual(2);
  // 会社の状態は画面が持っているものと同じなので、送ってもらわずに始める
  const again = mock.views.length;
  await tap(8);
  await page.waitForFunction(() => !!(window as unknown as { __jiro?: Jiro }).__jiro?.host, null, { timeout: 15_000 });
  await expect(busy).toHaveCount(0);
  expect(mock.views.slice(again)).toEqual([true]);
  // 画面が持っていた状態は写して使う: 営業で変えても、サーバーの会社の状態と同じ所から始まる
  const st = await page.evaluate(() => { const s = (window as unknown as { __jiro: Jiro }).__jiro.host.state; return { money: s.money, day: s.day, phase: s.phase }; });
  const c = mock.market!.companies.find((x) => x.ownerId === 'u1')!;
  expect(st.money).toBe(c.state.money);
  expect(c.openDay).not.toBeNull();
});

test('共通市場: 休業日（工事）が続くとき「翌日の仕込みへ」を続けて押しても、1 日ずつ送って進む（送る前の日を飛ばすと、その日は受け取られない）', async ({ page }) => {
  test.setTimeout(60_000);
  const mock = mockMarket(page);
  await mock.install();
  const screen = await openMarket(page, '工事中亭');
  const mine = () => mock.market!.companies[0]!;
  mine().state.phase = 'closed';
  mine().state.closedForConstruction = 6;
  await screen.locator('[data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  // 次の日の条件の返事が遅い間も、出ているボタンを押し続ける（「翌日の仕込みへ」は 2 回ずつ）
  mock.net.startDelay = 300;
  await page.evaluate(() => {
    const w = window as unknown as { __press?: number };
    w.__press = window.setInterval(() => {
      document.querySelector<HTMLElement>('[data-open-results]')?.click();
      const next = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '翌日の仕込みへ →');
      next?.click();
      next?.click();
    }, 60);
  });
  await expect.poll(() => Math.max(mine().progress.lastProcessedGameDate, mock.commits.some((c) => !c.ok) ? 99 : 0), { timeout: 40_000 }).toBeGreaterThanOrEqual(5);
  await page.evaluate(() => window.clearInterval((window as unknown as { __press?: number }).__press));
  expect(mock.commits.filter((c) => !c.ok)).toEqual([]);
});

test('共通市場: 作った人は、あとから市場の名前・公開・会社の数の上限を変えられる', async ({ page }) => {
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('設定亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  await screen.locator('[data-market-tab="settings"]').click();
  await expect(screen.locator('[data-edit-market]')).toBeVisible();
  await screen.locator('[data-edit-market]').click();
  const dlg = page.locator('.modal');
  await dlg.locator('[data-edit-name]').fill('名前を変えた市場');
  await dlg.locator('[data-edit-visibility]').selectOption('public');
  await dlg.locator('[data-edit-max]').selectOption('4');
  await expect(dlg.getByRole('button', { name: '次へ' })).toBeInViewport({ ratio: 1 });
  await dlg.getByRole('button', { name: '次へ' }).click();
  // 変える内容の確認（じろ2）
  const confirm = page.locator('.modal');
  await expect(confirm).toContainText('会社の数の上限: 6社 → 4社');
  await expect(confirm).toContainText('公開: 招待コードだけ → 公開');
  await confirm.getByRole('button', { name: '変更する' }).click();
  await expect(screen.locator('.market-head h2')).toHaveText('名前を変えた市場');
  // 変更の記録（いつ・誰が・何を）
  await expect(screen.locator('[data-settings-log]')).toContainText('市場の名前');
  expect(mock.market!.settings).toMatchObject({ visibility: 'public', maxCompanies: 4 });
  // AI で埋める市場なので、上限を4社にすると AI 企業が撤退して4社になる
  expect(mock.market!.companies.filter((c) => c.status === 'active').length).toBe(4);
});

test('共通市場: 銀行の融資は額を選べる。企業間の貸し借り: 申し込み → 相手の承認 → 前倒しで返す。競争中でも市場を抜けられる', async ({ page }) => {
  test.setTimeout(90_000);
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('貸し亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  // じろ6: 貸し借りは「貸し借り」、銀行の融資は「自社」の切り替え
  await screen.locator('[data-market-tab="credit"]').click();
  await expect(screen.locator('[data-market-credit]')).toBeVisible();
  // 銀行の融資: 5万円刻みで選ぶ（日報がないので返済能力は最低の20万円）
  await screen.locator('[data-market-tab="mine"]').click();
  await expect(screen.locator('[data-loan-amount] option')).toHaveCount(4);
  await screen.locator('[data-loan-amount]').selectOption('100000');
  await screen.locator('[data-take-loan]').click();
  await page.locator('.modal').getByRole('button', { name: '借りる' }).click();
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.state.loans.map((l) => l.principal)).toEqual([100_000]);
  // ほかのプレイヤーが入る（サーバーの代わりに core で）
  expect(joinMarket(mock.market!, 'u2', '借り軒').ok).toBe(true);
  await screen.getByRole('button', { name: '← 市場から出る' }).click();
  await page.locator('.market-lobby [data-open-market]').first().click();
  // 借入の総額と返済の残りを分けて出す
  await screen.locator('[data-market-tab="mine"]').click();
  await expect(screen.locator('[data-loan-summary]')).toContainText('借入の総額（借りた額）¥100,000');
  await screen.locator('[data-market-tab="credit"]').click();
  const credit = page.locator('.screen.market [data-market-credit]');
  await credit.locator('[data-credit-to]').selectOption({ label: '借り軒' });
  await credit.locator('[data-credit-amount]').selectOption('50000');
  await credit.locator('[data-credit-offer]').click();
  await expect(page.locator('.modal')).toContainText('借り軒に ¥50,000 を貸す申し込み');
  await page.locator('.modal').getByRole('button', { name: '申し込む' }).click();
  await expect(credit.locator('[data-credit-status="offered"]')).toContainText('返事待ち');
  // 相手が承認する（サーバーの代わりに core で）→ 画面にお金が動いた状態が出る
  const id = mock.market!.credits![0]!.id;
  expect(marketCredit(mock.market!, 'u2', { op: 'accept', creditId: id }, Date.now()).ok).toBe(true);
  await screen.getByRole('button', { name: '← 市場から出る' }).click();
  await page.locator('.market-lobby [data-open-market]').first().click();
  await screen.locator('[data-market-tab="credit"]').click();
  await expect(page.locator('.screen.market [data-credit-status="active"]')).toContainText('返している最中');
  await expect(page.locator('.screen.market [data-credit-book]')).toContainText('貸している ¥50,000');
  await page.locator('.screen.market [data-market-credit]').scrollIntoViewIfNeeded();
  await shot(page, '62-market-credit');
  // 競争中でも市場を抜けられる（引退）。危ない操作は「設定」のいちばん下
  await screen.locator('[data-market-tab="settings"]').click();
  await page.locator('.screen.market [data-retire]').click();
  await expect(page.locator('.modal')).toContainText('この市場の記録と順位は残ります');
  await page.locator('.modal').getByRole('button', { name: '抜ける' }).click();
  await expect(page.locator('.screen.market [data-my-status="retired"]')).toBeVisible();
  // 借りていた会社ではないので、貸したお金はそのまま（借り手が抜けたときは返せるだけ返して終わり）
  expect(mock.market!.credits![0]!.status).toBe('active');
});

test('共通市場: 月間ラーメン大賞に出品する（じろ8。AI 企業も出品している）', async ({ page }) => {
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大賞亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  await screen.locator('[data-market-tab="contest"]').click();
  const card = screen.locator('section.contest');
  await expect(card).toBeVisible();
  // 今日の日付で出品か投票の期間
  const phase = await card.locator('[data-contest-phase]').getAttribute('data-contest-phase');
  if (phase === 'entry') {
    await expect(card.locator('[data-contest-entry]')).not.toHaveCount(0);
    await card.locator('[data-contest-call="yasai"]').selectOption('2');
    await card.locator('[data-contest-comment]').fill('豚の厚みが自慢');
    await card.locator('[data-contest-enter]').click();
    const mineEntry = card.locator('.contest-entry').filter({ hasText: '大賞亭' });
    await expect(mineEntry).toContainText('豚の厚みが自慢');
    await expect(mineEntry).toContainText('あなたの出品');
    expect(mock.market!.contests?.at(-1)?.entries.find((e) => e.companyName === '大賞亭')?.call.yasai).toBe(2);
  } else {
    await expect(card).toContainText('投票の期間');
  }
});

/** 銀行の画面写真（切り替えの動きが終わった形で撮る） */
const bankShot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, animations: 'disabled' });
};

/** 市場を作って、市場の画面を開く */
async function openMarket(page: Page, name: string): Promise<Locator> {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill(name);
  await lobby.locator('[data-create-market]').click();
  await expect(page.locator('.screen.market [data-market-tab="bank"]')).toBeVisible();
  return page.locator('.screen.market');
}

test('JIRO BANK（docs/BANK_PLAN.md）: 市場の画面のタブで口座を開き、預金・引き出し・送金をする。返事の届かなかった送金を押し直しても 1 回だけ。金利が変わるとその場で変わる', async ({ page }) => {
  test.setTimeout(90_000);
  const mock = mockMarket(page);
  await mock.install();
  const screen = await openMarket(page, '銀行亭');
  await expect(screen.locator('[data-market-tab="bank"]')).toContainText('JIRO BANK');
  await expect(screen.locator('[data-market-tab="stocks"]')).toHaveCount(0);
  const HOUR = 3_600_000;
  const M = 1_000_000;
  // 6 日前に開業 → 1 億（1%）→ 7 億（2%）→ 赤字で 4 億（1%）→ 12 億（3%）
  mock.casino(120 * M, 'blackjack', 140 * HOUR);
  mock.casino(580 * M, 'baccarat', 101 * HOUR);
  mock.casino(-300 * M, 'roulette', 60 * HOUR);
  mock.casino(800 * M, 'roulette', 20 * HOUR);
  expect(joinMarket(mock.market!, 'u2', '受取軒').ok).toBe(true);
  playerCompany(mock.market!, 'u1')!.state.money += 500 * M;
  // 銀行の画面を開くまでは、銀行を読みに行かない（無料枠）
  expect(mock.bankGets).toEqual([]);
  await screen.locator('[data-market-tab="bank"]').click();
  const jb = screen.locator('[data-bank]');
  await expect(jb.locator('[data-jb-welcome]')).toContainText('ようこそ、JIRO BANK へ');
  await expect(jb.locator('[data-jb-rate]')).toContainText('3.00%');
  await bankShot(page, '70-bank-welcome');
  await jb.locator('[data-jb-open]').click();
  await expect(jb.locator('[data-jb-balance]')).toHaveText('0');
  expect(mock.bankOps).toMatchObject([{ k: 'open' }]);
  // 預け入れ: 「3 億」と押す → 利息の目安が出る → 残高に入る
  const money0 = playerCompany(mock.market!, 'u1')!.state.money;
  await jb.locator('[data-jb-act="deposit"]').click();
  const sheet = page.locator('[data-jb-sheet]');
  await expect(sheet.locator('[data-jb-ok]')).toBeDisabled();
  await sheet.locator('[data-jb-key="3"]').click();
  await sheet.locator('[data-jb-key="億"]').click();
  await sheet.locator('[data-jb-key="5"]').click();
  await sheet.locator('[data-jb-key="0"]').click();
  await sheet.locator('[data-jb-key="万"]').click();
  await expect(sheet.locator('.jb-amount')).toContainText('¥300,500,000');
  await expect(sheet.locator('.jb-amount')).toContainText('3億50万円');
  await expect(sheet).toContainText('預けたあとの年利');
  await bankShot(page, '71-bank-deposit');
  await sheet.locator('[data-jb-ok]').click();
  await expect(sheet).toHaveCount(0);
  await expect(jb.locator('[data-jb-balance]')).toHaveText('300,500,000');
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(money0 - 300_500_000);
  // 持っているお金より多くは預けられない
  await jb.locator('[data-jb-act="deposit"]').click();
  for (const k of ['9', '億']) await sheet.locator(`[data-jb-key="${k}"]`).click();
  await expect(sheet.locator('[data-jb-problem="1"]')).toContainText('今預けられるのは');
  await expect(sheet.locator('[data-jb-ok]')).toBeDisabled();
  await sheet.locator('[data-jb-cancel]').click();
  // 未払い利息は、開いている間も増えていく（3 億 50 万 × 3% × 10 倍 ≒ 毎秒 2.9 円）
  const due = () => jb.locator('[data-jb-due]').innerText().then((x) => Number(x.replace(/[¥,\s]/g, '')));
  const due0 = await due();
  await expect.poll(due).toBeGreaterThan(due0 + 1);
  // 引き出し: パソコンのキーでも打てる
  await jb.locator('[data-jb-act="withdraw"]').click();
  await page.keyboard.type('500000');
  await expect(sheet.locator('[data-jb-amount]')).toHaveAttribute('data-jb-amount', '500000');
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => jb.locator('[data-jb-balance]').innerText().then((x) => Number(x.replace(/,/g, '')))).toBeGreaterThanOrEqual(300_000_000);
  expect(mock.bankOps.at(-1)).toMatchObject({ k: 'withdraw', amount: 500_000 });
  // 送金: 相手と額 → 確かめる画面 → 1 回目は返事が届かない → 押し直しても 1 回だけ
  await jb.locator('[data-jb-act="transfer"]').click();
  await expect(sheet.locator('.jb-to.on')).toHaveText('受取軒');
  for (const k of ['1', '億']) await sheet.locator(`[data-jb-key="${k}"]`).click();
  await bankShot(page, '72-bank-transfer');
  await sheet.locator('[data-jb-ok]').click();
  await expect(sheet).toContainText('送金の内容の確認');
  await expect(sheet).toContainText('受取軒');
  mock.bankDrop.next = true;
  await sheet.locator('[data-jb-ok]').click();
  await expect(page.locator('.toast').filter({ hasText: '送れませんでした' })).toBeVisible();
  await sheet.locator('[data-jb-ok]').click();
  await expect(sheet).toHaveCount(0);
  expect(mock.bankOps.filter((o) => o.k === 'transfer')).toHaveLength(1);
  const u2 = playerCompany(mock.market!, 'u2')!;
  expect(mock.market!.bank!.accounts[u2.id]!.bal).toBe(100 * M);
  // ホーム: 最近の取引に出る
  await expect(jb.locator('.jb-recent')).toContainText('受取軒へ送金');
  await page.locator('.toast').last().waitFor({ state: 'detached', timeout: 15_000 });
  await bankShot(page, '73-bank-home');
  // 取引: 種類で絞る
  await jb.locator('[data-jb-all]').click();
  await expect(jb.locator('[data-jb-tx="send"]')).toHaveCount(1);
  await jb.locator('[data-jb-filter="deposit"]').click();
  await expect(jb.locator('[data-jb-tx]')).toHaveCount(1);
  await expect(jb.locator('[data-jb-tx="deposit"]')).toContainText('+¥300,500,000');
  await bankShot(page, '74-bank-tx');
  // 金利: 純利益 12 億 → 3%。推移のグラフ・変更の記録・原資
  await jb.locator('[data-jb-tab="rate"]').click();
  await expect(jb.locator('[data-jb-tier].on')).toHaveAttribute('data-jb-tier', '300');
  await expect(jb.locator('.jb-ratehero')).toContainText('¥1,200,000,000');
  await expect(jb.locator('[data-jb-why]')).toContainText('あと 38億円 の純利益で 4.00% に上がります');
  await expect(jb.locator('.jb-c-rate svg .line')).toHaveCount(1);
  await expect(jb.locator('.jb-c-profit svg .neg')).toHaveCount(1);
  await expect(jb.locator('[data-jb-changes] li').first()).toContainText('1.00% → 3.00%');
  await expect(jb.locator('[data-jb-changes] li').nth(1)).toContainText('▼ 下降');
  await bankShot(page, '75-bank-rate');
  await jb.locator('.jb-c-profit').scrollIntoViewIfNeeded();
  await jb.locator('.jb-c-profit .jb-hit').hover();
  await expect(jb.locator('.jb-c-profit .jb-tip')).toBeVisible();
  await bankShot(page, '76-bank-profit');
  // 開いている間に金利が変わると、読み直さずにその場で変わる（差分だけ届く）
  const gets = mock.bankGets.length;
  expect(mock.bankGets[0]).toBe('ws');
  await expect.poll(() => mock.bankWs.size).toBe(1);
  expect(mock.casino(3_900 * M, 'craps').changed).toBe(true);
  await expect(jb.locator('[data-jb-rate]')).toContainText('4.00%');
  await expect(page.locator('.toast').filter({ hasText: '3.00% → 4.00%' })).toBeVisible();
  expect(mock.bankGets).toHaveLength(gets);
  // 経済統計
  await jb.locator('[data-jb-tab="stats"]').click();
  await expect(jb.locator('[data-jb-game="baccarat"]')).toContainText('¥580,000,000');
  // 知らせの差分に入っていない合計は、経済統計を開いたときに読み直す
  await expect(jb.locator('[data-jb-game="craps"]')).toContainText('¥3,900,000,000');
  expect(mock.bankGets).toHaveLength(gets + 1);
  await expect(jb.locator('.jb-p-stats')).toContainText('2 口座');
  await bankShot(page, '77-bank-stats');
  // 全額を引き出すと、利息も一緒に会社のお金になる
  await jb.locator('[data-jb-tab="home"]').click();
  await jb.locator('[data-jb-act="withdraw"]').click();
  await sheet.locator('[data-jb-key="all"]').click();
  await sheet.locator('[data-jb-ok]').click();
  await expect(jb.locator('[data-jb-balance]')).toHaveText('0');
  expect(mock.bankOps.at(-1)).toMatchObject({ k: 'withdraw', amount: null });
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBeGreaterThan(money0 - 100 * M);
  // ほかの切り替えへ移ると、知らせの接続も閉じる
  const before = mock.bankGets.length;
  await screen.locator('[data-market-tab="rank"]').click();
  await expect.poll(() => mock.bankWs.size).toBe(0);
  expect(mock.bankGets.length).toBe(before);
});

test('JIRO BANK: 店の左隣の建物に入ると銀行の画面が開き、営業中でも預け入れ・引き出しのお金がすぐ端末に入る。期限を過ぎた支払いは預金から自動で払う', async ({ page }) => {
  test.setTimeout(90_000);
  const mock = mockMarket(page);
  await mock.install();
  const screen = await openMarket(page, '銀行通い亭');
  mock.casino(1_500_000_000);
  await screen.locator('[data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState }; debugFace(id: string): boolean };
  const device = () => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.money);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('bank'))).toBe(true);
  const enter = page.locator('.act[aria-label^="JIRO BANK に入る"]');
  await expect(enter).toBeVisible();
  await bankShot(page, '78-bank-door');
  await enter.click();
  const bank = page.locator('[data-bank-screen]');
  await expect(bank).toBeVisible();
  await expect(bank.locator('[data-jb-welcome]')).toBeVisible();
  await expect(page.locator('.hud-top')).toBeHidden();
  await bank.locator('[data-jb-open]').click();
  // 預け入れ: 端末の手元のお金からすぐ引かれ、口座に入る
  const money0 = await device();
  await bank.locator('[data-jb-act="deposit"]').click();
  const sheet = page.locator('[data-jb-sheet]');
  for (const k of ['2', '0', '万']) await sheet.locator(`[data-jb-key="${k}"]`).click();
  await sheet.locator('[data-jb-ok]').click();
  await expect(sheet).toHaveCount(0);
  await expect(bank.locator('[data-jb-balance]')).toHaveText('200,000');
  expect(await device()).toBe(money0 - 200_000);
  expect(mock.bankOps.at(-1)).toMatchObject({ k: 'deposit', amount: 200_000, device: money0 });
  await bankShot(page, '79-bank-screen');
  // 引き出し: 端末の手元のお金にすぐ入る
  await bank.locator('[data-jb-act="withdraw"]').click();
  for (const k of ['1', '万']) await sheet.locator(`[data-jb-key="${k}"]`).click();
  await sheet.locator('[data-jb-ok]').click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(device).toBe(money0 - 190_000);
  // 出る → 店に戻る（知らせの接続も閉じる）
  await bank.locator('[data-bank-close]').click();
  await expect(bank).toHaveCount(0);
  await expect(page.locator('.hud-top')).toBeVisible();
  await expect.poll(() => mock.bankWs.size).toBe(0);
  // 1 日目を早送りして閉店 → 結果が確定し、2 日目の条件をもらう（端末の会社の状態にも、預金の額が写っている）
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: { host: { state: GameState; speed: number; act(a: Action): Promise<unknown>; tick(dt: number): void } } }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  expect(mock.commits[0]).toMatchObject({ ok: true });
  expect(mock.commits[0]!.reject ?? []).toEqual([]);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.bank?.dep ?? 0)).toBe(190_000);
  // 期限を過ぎた支払い 5 万円・手元のお金 2 万円 → 「翌日の仕込みへ」で、足りない 3 万円だけを預金から引き出して払い、2 日目へ進む
  await page.locator('[data-open-results]').click();
  await page.evaluate(() => {
    const s = (window as unknown as { __jiro: App }).__jiro.host.state;
    s.money = 20_000;
    s.arrears = [{ id: 'ar-e2e', amount: 50_000, reason: '光熱費', sinceDay: 0, dueDay: 0 }];
  });
  await page.getByRole('button', { name: '翌日の仕込みへ →' }).click();
  await expect(page.locator('.toast').filter({ hasText: '預金から ¥30,000 を引き出しました' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.day)).toBe(2);
  expect(mock.bankOps.at(-1)).toMatchObject({ k: 'withdraw', amount: 30_000, auto: true });
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.arrears.length)).toBe(0);
  expect(await device()).toBeLessThan(20_000);
});

test('JIRO BANK: 預けたあと、途中のセーブが届かないままアプリを開き直しても、手持ちのお金は減ったまま（オーナーの報告 2026-12-25）', async ({ page }) => {
  test.setTimeout(60_000);
  const mock = mockMarket(page);
  await mock.install();
  const screen = await openMarket(page, '開き直し亭');
  mock.casino(1_500_000_000);
  // 途中のセーブが届かない（預けた直後にアプリを閉じた）
  await page.route('**/api/v1/market/mk1/checkpoint', (r) => r.abort('internetdisconnected'));
  type App = { host: { state: GameState }; debugFace(id: string): boolean };
  const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
  const start = playerCompany(mock.market!, 'u1')!.state.money;
  await screen.locator('[data-market-play]').click();
  const hud = page.locator('.hud-top .money');
  await expect(hud).toHaveText(yen(start));
  await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('bank'));
  await page.locator('.act[aria-label^="JIRO BANK に入る"]').click();
  const bank = page.locator('[data-bank-screen]');
  await bank.locator('[data-jb-open]').click();
  await bank.locator('[data-jb-act="deposit"]').click();
  const sheet = page.locator('[data-jb-sheet]');
  for (const k of ['2', '0', '万']) await sheet.locator(`[data-jb-key="${k}"]`).click();
  await sheet.locator('[data-jb-ok]').click();
  await expect(bank.locator('[data-jb-balance]')).toHaveText('200,000');
  await bank.locator('[data-bank-close]').click();
  // 店の画面の所持金がすぐ減る
  await expect(hud).toHaveText(yen(start - 200_000));
  // アプリを開き直す: 市場の画面の現金も、店の画面の所持金も減ったまま。預けられるお金も同じ
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  await page.locator('.market-lobby').getByRole('button', { name: '開く', exact: true }).click();
  const again = page.locator('.screen.market');
  await again.locator('[data-market-tab="mine"]').click();
  await expect(again.locator('.market-mine .kpi').filter({ hasText: '現金' })).toContainText(yen(start - 200_000));
  // 店に入らず、市場の画面の「JIRO BANK」から預ける: 営業中の日が残っていても、残高も現金もその場で変わる
  await again.locator('[data-market-tab="bank"]').click();
  const tab = again.locator('[data-bank]');
  await expect(tab.locator('[data-jb-balance]')).toHaveText('200,000');
  await tab.locator('[data-jb-act="deposit"]').click();
  for (const k of ['5', '万']) await sheet.locator(`[data-jb-key="${k}"]`).click();
  await sheet.locator('[data-jb-ok]').click();
  await expect(page.locator('.toast').filter({ hasText: '¥50,000 を預け入れました' })).toBeVisible();
  await expect(tab.locator('[data-jb-balance]')).toHaveText('250,000');
  await again.locator('[data-market-tab="mine"]').click();
  await expect(again.locator('.market-mine .kpi').filter({ hasText: '現金' })).toContainText(yen(start - 250_000));
  // 店に入る: 手持ちは、両方の預け入れを引いた額
  await again.locator('[data-market-play]').click();
  await expect(hud).toHaveText(yen(start - 250_000));
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.bank?.dep ?? 0)).toBe(250_000);
});

test('共通市場: ミサイルの知らせ（地下の計画 2026-12-01・統合修正 v2.0）: 「☢ 核」欄はなく、誰かが撃つと市場の画面の上に兵器・撃った会社・地域・日時が出る。ほかの会社の出店場所は出さない', async ({ page }) => {
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('核の亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  await expect(screen.locator('.market-standings .trow.mine')).toBeVisible();
  // 「☢ 核」欄はない。会社の一覧は店舗の数だけ
  await expect(screen.locator('[data-market-tab="missile"]')).toHaveCount(0);
  await expect(screen.locator('.market-standings .trow.mine')).toContainText('店舗 1店');
  await expect(screen.locator('[data-strike-banner]')).toHaveCount(0);
  // 保管庫の弾道ミサイルZ（前の核ミサイル）で東京都へ撃った（市場の街を東京の区にして、自分の店も巻き込まれる）
  const me = mock.market!.companies.find((c) => c.kind === 'player')!;
  mock.market!.settings.cityCode = '13101';
  for (const st of me.state.company.stores) st.location = '13101';
  me.state.armory = { doorOpen: false, bombs: [], missiles: 1 };
  const r = launchMissile(mock.market!, 'u1', '13', mock.now());
  expect(r.ok).toBe(true);
  // 市場の画面は、見えるようになったとき（8秒以上たっていれば）読み直す
  await page.waitForTimeout(8300);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const banner = screen.locator('[data-strike-banner]');
  await expect(banner).toBeVisible();
  await expect(banner.locator('[data-missile-news]')).toContainText('核の亭が東京都に弾道ミサイルZを発射');
  // 撃った日時（端末の時刻）
  await expect(banner.locator('[data-missile-news]')).toContainText(/\d+\/\d+ \d\d:\d\d/);
  await expect(banner.locator('[data-strike-alerts]')).toContainText('核の亭が東京都に撃った弾道ミサイルZ');
  await shot(page, '62-missile-banner');
  // 発射の知らせは ✕ で閉じられる（自分の店への警報は着弾まで残る。オーナーの判断 2026-12-16）。読み直しても閉じたまま
  await expect(banner.locator('[data-strike-alerts] button')).toHaveCount(0);
  await banner.locator(`[data-strike-close="${r.ok ? r.strike.id : ''}"]`).click();
  await expect(banner.locator('[data-missile-news]')).toHaveCount(0);
  await expect(banner.locator('[data-strike-alerts]')).toBeVisible();
  await page.waitForTimeout(8300);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(screen.locator('[data-strike-alerts]')).toBeVisible();
  await expect(screen.locator('[data-missile-news]')).toHaveCount(0);
  // 着弾が済んだら、知らせも警報も消える（核ミサイル超で関東地方を撃って、閉じていない知らせも着弾で消えることを確かめる）
  me.state.armory = { doorOpen: false, bombs: [], missiles: 0, superNukes: 1 };
  expect(launchMissile(mock.market!, 'u1', '関東', mock.now(), 'super').ok).toBe(true);
  await page.waitForTimeout(8300);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(screen.locator('[data-missile-news] .strike-news')).toHaveCount(1);
  await expect(screen.locator('[data-missile-news]')).toContainText('核の亭が関東地方に核ミサイル超を発射');
  await expect(screen.locator('[data-strike-alerts]')).toContainText('核の亭が関東地方に撃った核ミサイル超');
  await expect(screen.locator('[data-strike-alerts]')).toContainText('シェルターでは防げません');
  await shot(page, '62b-missile-super-banner');
  for (const st of mock.market!.strikes ?? []) for (const sc of Object.values(st.schedule)) sc.status = 'done';
  await page.waitForTimeout(8300);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(screen.locator('[data-strike-banner]')).toHaveCount(0);
});

test('地下（地下の計画 2026-12-01）: その日を送ったあとエレベーターで地下へ降り、ほかの会社が見え、歩いて位置を送り、ジェスチャーをし、台の案内が出て、エレベーターで地上へ戻る', async ({ page }) => {
  test.setTimeout(300_000); // ソフトウェア描画の遅い環境では 2〜3.5 分かかる
  const mock = mockMarket(page);
  await mock.install();
  const sent: { t: string; [k: string]: unknown }[] = [];
  let left = false;
  // ブラックジャックの台（core の決まりで答える偽物の地下のサーバー。山は決めておく: あなた 10 9・ディーラー 10 7）
  const bj = bjNewTable('bj1', 1000, (n) => Math.floor(Math.random() * n));
  const trade = { a: { pid: 'u1', name: '地下の亭', give: { money: 0, weapons: [] as string[], ammo: {}, bombs: 0 }, approved: false }, b: { pid: 'u2', name: 'ライバル亭', give: { money: 0, weapons: [] as string[], ammo: {}, bombs: 0 }, approved: false } };
  // ポーカーの卓（ライバル亭が座っている。番が来たらチェックかコール）
  const he = heNewTable('pk1', 1000, 2000);
  // スロットの台（core の決まりで答える。ウェイトの 4.1 秒は偽の時計で進める）。乱数はいつも一番大きい値（はずれ・JP なし）にして結果を決めておく
  const slRand = (n: number) => n - 1;
  const sl = slotNewMachine('sl1', 'standard', Date.now(), slRand);
  const slJp = slotNewJackpot();
  let slNow = Date.now();
  // 麻雀の卓（ほかの3人は自動でツモ切り。時計は偽物で進める）
  const mj = mjNewTable('mj1', 'tonpu');
  let mjNow = Date.now();
  let mjSeed = 7;
  const mjRand = (n: number) => {
    mjSeed = (mjSeed * 1103515245 + 12345) % 2147483648;
    return mjSeed % n;
  };
  let mjSend: (() => void) | null = null;
  let mjMoney: ((money: number) => void) | null = null;
  /** 終局にして精算する（1位 52,000点 → +62 → ¥62,000。預かり金と合わせて返す） */
  const finishMj = () => {
    const pts = [52_000, 25_000, 15_000, 8_000];
    mj.seats.forEach((x, i) => (x!.points = pts[i]!));
    mj.riichiSticks = 0;
    mj.phase = 'result';
    mj.nextHand = null;
    mj.deadline = 0;
    mjTick(mj, mjNow, mjRand);
    const f = mj.final!.find((x) => x.pid === 'u1')!;
    const r = casinoMoney(mock.market!, 'u1', MJ.deposit + f.yen, 'mj:win', '麻雀: 預かり金と勝ち分', mock.now());
    if (r.ok) mjMoney?.(r.money);
    mj.log = mj.final!.map((x) => `精算 ${x.name}: ${x.yen > 0 ? '+' : '−'}¥${Math.abs(x.yen).toLocaleString('ja-JP')}`);
    mjReset(mj);
    mjSend?.();
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    const tableView = () => ws.send(JSON.stringify({ t: 'table', view: bjView(bj) }));
    // ディーラーは 1 枚ずつめくる（本物のサーバーと同じく、間をあけて少しずつ。2026-12-09）
    const settle = async () => {
      let now = Date.now();
      for (let i = 0; i < 20 && bj.phase !== 'settle'; i++) {
        now += 2000;
        if (bjTick(bj, now, () => 0) && bj.phase === 'dealer') {
          tableView();
          await new Promise((r) => setTimeout(r, 450));
        }
      }
      const done: string[] = [];
      for (const p of bj.payouts) {
        const r = casinoMoney(mock.market!, 'u1', p.amount, p.key, p.memo, mock.now());
        if (r.ok) {
          done.push(p.key);
          ws.send(JSON.stringify({ t: 'money', money: r.money }));
        }
      }
      bjPayoutsDone(bj, done);
      tableView();
    };
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      // 本物の地下のサーバーと同じく、地下にいる間は「地下にいる」札（90 秒）を延ばし続ける（遅い環境で試験が 90 秒を超えても、闇取引所で買えるように。統合カジノ G10 の回帰）
      const me = playerCompany(mock.market!, 'u1');
      if (!left && me?.underground) ugRenew(mock.market!, [me.id], mock.now());
      sent.push(m);
      if (m.t === 'trade') {
        // 取引（ライバル亭はすぐ受け、あなたが承認すると承認する。ライバル亭は何も渡さない）
        const o = m as unknown as { rid: string; op: { k: string; give?: { money: number; weapons: string[]; ammo: Record<string, number>; bombs: number } } };
        ws.send(JSON.stringify({ t: 'res', rid: o.rid, ok: true }));
        const empty = { money: 0, weapons: [], ammo: {}, bombs: 0 };
        if (o.op.k === 'ask') {
          trade.a.give = { ...empty };
          trade.b.give = { ...empty };
          trade.a.approved = false;
          trade.b.approved = false;
          ws.send(JSON.stringify({ t: 'trade', view: { id: 'tr1', status: 'asking', a: trade.a, b: trade.b } }));
          ws.send(JSON.stringify({ t: 'trade', view: { id: 'tr1', status: 'open', a: trade.a, b: trade.b } }));
        } else if (o.op.k === 'offer') {
          trade.a.give = o.op.give!;
          trade.a.approved = false;
          ws.send(JSON.stringify({ t: 'trade', view: { id: 'tr1', status: 'open', a: trade.a, b: trade.b } }));
        } else if (o.op.k === 'approve') {
          ugEnterCore(mock.market!, 'u2', mock.now());
          const r = tradeExecute(mock.market!, 'u1', trade.a.give, 'u2', trade.b.give, 'tr1', mock.now());
          if (r.ok) ws.send(JSON.stringify({ t: 'trade', view: { id: 'tr1', status: 'done', a: trade.a, b: trade.b, money: r.a.money, armory: r.a.armory } }));
          else ws.send(JSON.stringify({ t: 'trade', view: { id: 'tr1', status: 'open', a: trade.a, b: trade.b, reason: r.reason } }));
        }
        return;
      }
      if (m.t === 'table' && (m as { table?: string }).table === 'sl1') {
        const o = m as unknown as { rid: string; op: { k: string; amount?: number; action?: { k: string; reel?: number; press?: number; mult?: number } } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        const send = () => ws.send(JSON.stringify({ t: 'table', view: slotView(sl, slJp, 'u1') }));
        if (o.op.k === 'sit') {
          const r = casinoMoney(mock.market!, 'u1', -(o.op.amount ?? 0), `slot:buy:${o.rid}`, 'スロット: コインを買う', mock.now());
          if (!r.ok) return res({ ok: false, reason: r.reason });
          slotSit(sl, 'u1', '地下の亭', (o.op.amount ?? 0) / SLOT.coinYen, slNow);
          res({ ok: true, seat: 0, money: r.money });
          send();
        } else if (o.op.k === 'slot' && o.op.action?.k === 'spin') {
          slNow += SLOT.waitMs;
          const r = slotSpin(sl, slJp, slNow, slRand, o.op.action.mult ?? 1);
          res(r.ok ? { ok: true } : { ok: false, reason: r.reason });
          send();
        } else if (o.op.k === 'slot' && o.op.action?.k === 'stop') {
          const r = slotStop(sl, o.op.action.reel!, o.op.action.press!, slNow + 500);
          res(r.ok ? { ok: true } : { ok: false, reason: r.reason });
          send();
        } else if (o.op.k === 'leave') {
          const coins = slotLeave(sl, slNow);
          const r = casinoMoney(mock.market!, 'u1', coins * SLOT.coinYen, `slot:cash:${o.rid}`, 'スロット: 精算', mock.now());
          if (r.ok) ws.send(JSON.stringify({ t: 'money', money: r.money }));
          res({ ok: true });
          send();
        }
        return;
      }
      if (m.t === 'table' && (m as { table?: string }).table === 'mj1') {
        const o = m as unknown as { rid: string; op: { k: string; action?: MjAction } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        mjSend = () => ws.send(JSON.stringify({ t: 'table', view: mjView(mj, 'u1') }));
        mjMoney = (money) => ws.send(JSON.stringify({ t: 'money', money }));
        // ほかの3人が打つ（あなたの番まで。鳴き・ロンの待ちは締め切りで見送り）
        const others = () => {
          for (let i = 0; i < 600 && mj.phase !== 'ended' && !(mj.phase === 'turn' && mj.turn === mjSeatOf(mj, 'u1')); i++) {
            mjNow += 1100;
            if (mj.phase === 'result') mjNow += MJ.resultSec * 1000;
            mjTick(mj, mjNow, mjRand);
          }
        };
        if (o.op.k === 'sit') {
          const r = casinoMoney(mock.market!, 'u1', -MJ.deposit, `mj:dep:${o.rid}`, '麻雀: 預かり金', mock.now());
          if (!r.ok) return res({ ok: false, reason: r.reason });
          mjSit(mj, 'u1', '地下の亭');
          for (const [pid, name] of [['b1', '東の亭'], ['b2', '南の亭'], ['b3', '西の亭']] as const) {
            mjSit(mj, pid, name);
            mjAway(mj, pid, true, mjNow);
          }
          mjTick(mj, mjNow, mjRand);
          others();
          res({ ok: true, seat: 0, money: r.money });
          mjSend();
        } else if (o.op.k === 'mj') {
          const err = mjAct(mj, 'u1', o.op.action!, mjNow, mjRand);
          if (!err) others();
          res(err ? { ok: false, reason: err } : { ok: true });
          mjSend();
        }
        return;
      }
      if (m.t === 'table' && (m as { table?: string }).table === 'pk1') {
        const o = m as unknown as { rid: string; table: string; op: { k: string; amount?: number; action?: string } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        const heSend = () => ws.send(JSON.stringify({ t: 'table', view: heView(he, 'u1') }));
        const rivalPlays = () => {
          for (let i = 0; i < 10 && he.toAct !== null && he.seats[he.toAct]?.pid === 'u2'; i++) {
            const op = heOptions(he, 'u2')!;
            heAct(he, 'u2', op.canCheck ? 'check' : 'call', Date.now());
          }
        };
        if (o.op.k === 'sit') {
          const r = casinoMoney(mock.market!, 'u1', -(o.op.amount ?? 0), `he:buyin:${o.rid}`, 'ポーカー: 持ち込み', mock.now());
          if (!r.ok) return res({ ok: false, reason: r.reason });
          heSit(he, 'u1', '地下の亭', o.op.amount ?? 0);
          heSit(he, 'u2', 'ライバル亭', 80_000);
          heTick(he, Date.now(), () => 0);
          rivalPlays();
          res({ ok: true, seat: 0, money: r.money });
          heSend();
        } else if (o.op.k === 'act') {
          const err = heAct(he, 'u1', o.op.action as 'fold', Date.now(), o.op.amount ?? 0);
          rivalPlays();
          res(err ? { ok: false, reason: err } : { ok: true });
          heSend();
        } else if (o.op.k === 'leave') {
          heLeave(he, 'u1');
          for (const c of he.cashouts) {
            if (c.pid !== 'u1') continue;
            const r = casinoMoney(mock.market!, 'u1', c.amount, c.key, c.memo, mock.now());
            if (r.ok) ws.send(JSON.stringify({ t: 'money', money: r.money }));
          }
          heCashoutsDone(he, he.cashouts.map((c) => c.key));
          heSend();
          res({ ok: true });
        }
        return;
      }
      if (m.t === 'table') {
        const o = m as unknown as { rid: string; table: string; op: { k: string; amount?: number; action?: string } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        if (o.op.k === 'sit') {
          const r = bjSit(bj, 'u1', '地下の亭', Date.now());
          if ('error' in r) return res({ ok: false, reason: r.error });
          bj.shoe = [...new Array(100).fill(6), 6, 8, 9, 9];
          const seat = UG_MAP.tables[0]!.seats[r.seat]!;
          ws.send(JSON.stringify({ t: 'correct', x: seat.x, z: seat.z }));
          res({ ok: true, seat: r.seat });
          tableView();
        } else if (o.op.k === 'bet') {
          const r = casinoMoney(mock.market!, 'u1', -(o.op.amount ?? 0), bjKey(bj, 'u1', 'bet'), 'ブラックジャック: 賭け金', mock.now());
          if (!r.ok) return res({ ok: false, reason: r.reason });
          bjPlaceBet(bj, 'u1', o.op.amount ?? 0);
          bjTick(bj, Date.now(), () => 0);
          res({ ok: true, money: r.money });
          tableView();
        } else if (o.op.k === 'act') {
          bjApply(bj, 'u1', o.op.action as 'stand', Date.now(), o.op.amount ?? 0);
          res({ ok: true });
          void settle();
        } else if (o.op.k === 'leave') {
          // 本物のサーバーと同じく、台の様子を先に送ってから答える
          bjStand(bj, 'u1', Date.now());
          tableView();
          res({ ok: true });
        }
        return;
      }
      if (m.t === 'hello') {
        ws.send(
          JSON.stringify({
            t: 'welcome',
            you: 'u1',
            name: '地下の亭',
            spawn: { x: 0, z: -3.8, yaw: 0 },
            members: [
              { pid: 'u1', name: '地下の亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 },
              { pid: 'u2', name: 'ライバル亭', x: 1.2, z: -1.5, yaw: Math.PI, mv: false, g: null, gs: 0 },
            ],
          }),
        );
        ws.send(JSON.stringify({ t: 'members', m: [{ pid: 'u2', name: 'ライバル亭', x: 1.2, z: -1.5, yaw: Math.PI, mv: false, g: 'wave', gs: 1 }] }));
      }
      if (m.t === 'buy') {
        const b = m as unknown as { rid: string; item: string; qty: number };
        const r = blackMarketBuy(mock.market!, 'u1', b.item, b.qty, `u1:${b.rid}`, mock.now());
        ws.send(JSON.stringify({ t: 'res', rid: b.rid, ...r }));
      }
      if (m.t === 'leave') {
        left = true;
        ws.close();
        // 地下のサーバーは、接続を閉じたあとに「地下にいる」札を外す（少し遅れる）
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('地下の亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  await screen.locator('[data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; scene: { members: Map<string, unknown> } } | null; controls: { yaw: number; pitch: number } };
  // 営業中はエレベーターに乗れない
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  const ride = page.locator('.act[aria-label^="エレベーターに乗る"]');
  await expect(ride).toBeVisible();
  await ride.click();
  await expect(page.locator('.toast').filter({ hasText: '電源が入っていない' })).toBeVisible();
  // 1日を早送りして送る
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  // 営業が終わると店に残る（営業報告の画面は「お店を閉める」で）。そのままエレベーターに乗れる（前もってもらった次の日の条件は、地下に入るとき取り消される）
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  // 弾道ミサイルZ（¥100億。統合修正 v2.0）を買えるお金
  playerCompany(mock.market!, 'u1')!.state.money = 10_700_000_000;
  // 閉店後に手元で使ったお金（まだ送っていない。地下の画面は地上と同じ所持金を出す。賭けられるのは少ない方まで）
  await page.evaluate(() => {
    (window as unknown as { __jiro: App }).__jiro.host.state.money = 10_700_000_000 - 12_345;
  });
  // 取引の相手（同じ市場のライバル亭）
  expect(joinMarketCore(mock.market!, 'u2', 'ライバル亭', mock.now()).ok).toBe(true);
  await expect(page.locator('[data-open-results]')).toHaveText('🔒 お店を閉める');
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await expect(ride).toBeVisible();
  await ride.click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-top')).toContainText('地下の亭');
  await expect(ug.locator('.ug-count')).toHaveText('👥 2/16');
  expect(playerCompany(mock.market!, 'u1')!.openDay).toBeNull();
  expect(playerCompany(mock.market!, 'u1')!.underground).not.toBeNull();
  // お店の画面（HUD）は隠れている
  await expect(page.locator('.hud-top')).toBeHidden();
  // ほかの会社が見える
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug?.scene.members.size ?? 0)).toBe(1);
  await expect(ug.locator('.ug-fade')).toBeHidden();
  // BGM（統合演出設計書 2）: ロビーは CASINO LOUNGE。🎵 からオン/オフと大きさを変えると設定に保存される
  await expectBgm(ug, 'lounge');
  // 実際に鳴っている（エレベーターのボタンを押したときに音の再生環境が動き出している）
  await expect(ug).toHaveAttribute('data-bgm-playing', 'lounge');
  await ug.locator('[data-ug-bgm-btn]').click();
  const bgmPanel = ug.locator('[data-ug-bgm-panel]');
  await expect(bgmPanel.locator('[data-ug-bgm-now]')).toHaveText('♪ CASINO LOUNGE');
  await shot(page, '70b-underground-bgm');
  await bgmPanel.locator('[data-ug-bgm-vol]').fill('0.5');
  await bgmPanel.locator('[data-ug-bgm-on]').uncheck();
  await expect(ug.locator('[data-ug-bgm-btn]')).toHaveText('🔇');
  // 切ると曲を止める（処理もしない）
  await expect(ug).toHaveAttribute('data-bgm-playing', '');
  await expect(bgmPanel.locator('[data-ug-bgm-now]')).toHaveText('（止めています）');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jiro.settings') ?? '{}'))).toMatchObject({ bgm: false, bgmVolume: 0.5 });
  await bgmPanel.locator('[data-ug-bgm-on]').check();
  await expect(ug.locator('[data-ug-bgm-btn]')).toHaveText('🎵');
  await expect(ug).toHaveAttribute('data-bgm-playing', 'lounge');
  // 効果音（オーナーの判断 2026-12-03）: 着いたときのエレベーターの鐘と扉の音。🎵 から効果音の大きさを変えると設定に保存される
  const sfxLog = () => page.evaluate(() => [...((window as unknown as { __jiro: { ug: { sfx: { log: string[] } } | null } }).__jiro.ug?.sfx.log ?? [])]);
  expect(await sfxLog()).toEqual(expect.arrayContaining(['elevDing', 'door']));
  await bgmPanel.locator('[data-ug-sfx-vol]').fill('0.4');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('jiro.settings') ?? '{}').sfxVolume)).toBe(0.4);
  await bgmPanel.locator('[data-ug-bgm-close]').click();
  await expect(bgmPanel).toHaveCount(0);
  await shot(page, '70-underground-arrive');
  // 歩く（前へ）→ 位置を送る
  // 描画の遅い CI の機械では 0.7 秒で進まないことがあったので、進むまで押し続ける
  await page.keyboard.down('w');
  await page.waitForTimeout(700);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.pos.z), { timeout: 20_000 }).toBeGreaterThan(-3.6);
  await page.keyboard.up('w');
  await expect.poll(() => sent.filter((m) => m.t === 'pos').length).toBeGreaterThan(0);
  // ジェスチャー
  await ug.locator('.ug-gest-btn').click();
  await ug.locator('[data-ug-gesture="wave"]').click();
  await expect.poll(() => sent.some((m) => m.t === 'gesture' && m.g === 'wave')).toBe(true);
  // カジノのブラックジャックの台の前へ: 台の案内が出る
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: 20.4, z: 5.2 };
    a.controls.yaw = -Math.PI / 2;
    a.controls.pitch = -0.35;
  });
  const card = ug.locator('.ug-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('ブラックジャック');
  await expect(card).toContainText('最低賭け金');
  await expect(card).toContainText('参加 0 / 4 人');
  // カジノの部屋（台を選ぶ所）は THE SELECTION
  await expectBgm(ug, 'selection');
  await shot(page, '71-underground-table');
  // 画面の確認用（SHOTS_DIR のときだけ）: 地下のあちこちを見る
  if (SHOTS) {
    const views: [string, number, number, number, number][] = [
      ['72-ug-hall', 0, 2.5, 0, 0.05],
      ['73-ug-bar', -5.5, 6, Math.PI * 0.75, -0.05],
      ['74-ug-casino', 15, 10, Math.PI / 2, -0.05],
      ['75-ug-mahjong', -15, 10, -Math.PI / 2, -0.12],
      ['76-ug-market', 0, 29.5, 0, 0],
      ['77-ug-lounge', 4.2, 0, Math.PI * 0.8, -0.1],
      ['78-ug-slots', 23, -0.2, Math.PI, -0.1],
      ['79-ug-slots-near', 21.4, -2.6, Math.PI, -0.15],
    ];
    for (const [name, x, z, yaw, pitch] of views) {
      await page.evaluate(
        ([x, z, yaw, pitch]) => {
          const a = (window as unknown as { __jiro: App }).__jiro;
          a.ug!.pos = { x, z };
          a.controls.yaw = yaw;
          a.controls.pitch = pitch;
        },
        [x, z, yaw, pitch] as const,
      );
      await page.waitForTimeout(800);
      await shot(page, name);
    }
  }
  // ブラックジャック: 「参加」で席に座り、賭けて、スタンドすると精算され、配当が所持金に入る。席を立てる
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: 20.4, z: 5.2 };
    a.controls.yaw = -Math.PI / 2;
    a.controls.pitch = -0.35;
  });
  const join = ug.locator('.ug-act[aria-label="参加"]');
  await expect(join).toBeVisible();
  await join.click();
  const bjp = page.locator('[data-bj-panel]');
  await expect(bjp).toBeVisible();
  await expectBgm(ug, 'blackjack');
  await expect(bjp).toContainText('賭けてください');
  const before = playerCompany(mock.market!, 'u1')!.state.money;
  // 台の画面の動き（オーナーの判断 2026-12-08）: 出てきた動きの名前を覚えておく（動きは短いので、終わったあとでも確かめられるように）
  await page.evaluate(() => {
    const seen = new Set<string>();
    (window as unknown as { __fxSeen: Set<string> }).__fxSeen = seen;
    const collect = (n: Node) => {
      if (!(n instanceof Element)) return;
      for (const e of [n, ...n.querySelectorAll('[class*="fx-"]')]) for (const c of e.classList) if (c.startsWith('fx-')) seen.add(c);
    };
    new MutationObserver((ms) => {
      for (const m of ms) {
        if (m.type === 'attributes') collect(m.target);
        m.addedNodes.forEach(collect);
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  });
  const fxSeen = () => page.evaluate(() => [...(window as unknown as { __fxSeen: Set<string> }).__fxSeen]);
  await bjp.locator('[data-bj-bet]').click();
  await expect(bjp.locator('[data-bj-act="stand"]')).toBeVisible();
  await expect(bjp.locator('[data-bj-seat="0"]')).toContainText('19');
  // 全画面の台の画面（オーナーの指示 2026-12-02）: ディーラーのカード（1 枚は裏）と自分のカード
  await expect(bjp.locator('.bjx-dealer-spot .pc.back')).toHaveCount(1);
  await expect(bjp.locator('[data-bj-seat="0"] .pc:not(.back)')).toHaveCount(2);
  await shot(page, '79-ug-blackjack');
  // 通った段階を残す（ディーラーの番は 2 秒ほどなので、重い環境では見ている間に過ぎることがある。統合カジノ G10 の回帰）
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __bjPhases: string[] }).__bjPhases = seen;
    const note = () => document.querySelectorAll('[data-bj-panel] [data-bj-phase]').forEach((e) => seen.push(e.getAttribute('data-bj-phase') ?? ''));
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-bj-phase'] });
  });
  await bjp.locator('[data-bj-act="stand"]').click();
  // 全員の操作が終わってからディーラーの番。伏せたカードを 1 枚ずつめくる（2026-12-09）
  await expect.poll(() => page.evaluate(() => (window as unknown as { __bjPhases: string[] }).__bjPhases.includes('dealer'))).toBe(true);
  await expect(bjp.locator('[data-bj-log]')).toContainText('勝ち');
  await expect(bjp.locator('[data-bj-seat="0"] .bjx-res')).toHaveText('WIN');
  // 賭けたチップ・配ったカード・伏せたカードを表に・勝ちの鐘・チップが手元へ
  await expect.poll(sfxLog).toEqual(expect.arrayContaining(['chips', 'card', 'flip', 'win', 'collect']));
  // 靴からカードが配られ、伏せたカードがめくれ、WIN の判が押され、配当が弾み、チップが飛ぶ（標準の速さ）
  await expect.poll(fxSeen).toEqual(expect.arrayContaining(['fx-deal', 'fx-flip', 'fx-stamp', 'fx-pop', 'fx-chip']));
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(before + 1000);
  expect(playerCompany(mock.market!, 'u1')!.state.ledger?.casino).toEqual([2000, -1000, 2]);
  // 地下の画面の所持金は端末と同じ（サーバーの所持金 − 閉店後に手元で使った 12,345 円）
  await expect(ug.locator('[data-ug-money]')).toHaveText(`¥${(before - 12_345 + 1000).toLocaleString('ja-JP')}`);
  await expect(bjp.locator('.cas-money')).toHaveText(`¥${(before - 12_345 + 1000).toLocaleString('ja-JP')}`);
  await shot(page, '80-ug-blackjack-win');
  await bjp.locator('[data-bj-leave]').click();
  await expect(bjp).toHaveCount(0);
  // ポーカー（テキサスホールデム）: 持ち込みの額を決めて座る → 手が始まり、自分のホールカードが見える。降りると相手が取る。席を立つとチップが戻る
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: 26, z: 4.4 };
    a.controls.yaw = Math.PI / 2;
    a.controls.pitch = -0.35;
  });
  await expect(ug.locator('.ug-card')).toContainText('ポーカー ¥1,000/2,000');
  await expect(ug.locator('.ug-card')).toContainText('/ 6 人');
  const before2 = playerCompany(mock.market!, 'u1')!.state.money;
  await ug.locator('.ug-act[aria-label="参加"]').click();
  await page.locator('[data-he-buyin]').fill('100000');
  await page.locator('[data-he-buyin-ok]').click();
  const hep = page.locator('[data-he-panel]');
  await expect(hep).toBeVisible();
  await expectBgm(ug, 'poker');
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(before2 - 100_000);
  await expect(hep.locator('[data-he-seat="0"] .pc:not(.back)')).toHaveCount(2);
  await expect(hep.locator('[data-he-seat="1"] .pc.back')).toHaveCount(2);
  // SB・BB の印と自分の今の役
  await expect(hep.locator('.pk-blind.sb')).toHaveCount(1);
  await expect(hep.locator('.pk-blind.bb')).toHaveCount(1);
  await expect(hep.locator('[data-he-myhand]')).toHaveText(/ハイカード|ワンペア/);
  await shot(page, '81-ug-holdem');
  // 自分の番まで待って降りる（ライバル亭はチェックかコール）
  await expect(hep.locator('[data-he-act="fold"]')).toBeVisible();
  await hep.locator('[data-he-act="fold"]').click();
  await expect(hep.locator('[data-he-phase="showdown"]')).toBeVisible();
  // 降りた音（カードを伏せる）
  await expect.poll(sfxLog).toContain('fold');
  await hep.locator('[data-he-leave]').click();
  await expect(hep).toHaveCount(0);
  // 持ち込み 100,000 から出したブラインドの分だけ減って戻る
  const after2 = playerCompany(mock.market!, 'u1')!.state.money;
  expect(after2).toBeLessThan(before2);
  expect(after2).toBeGreaterThanOrEqual(before2 - 2000);
  // 麻雀: 預かり金（¥100,000）を預けて座る → 4人そろって始まり、自分の手が見える。ツモった牌を2回タップで切る → 終局の順位と精算
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: -25.2, z: 7.85 };
    a.controls.yaw = Math.PI;
    a.controls.pitch = -0.4;
  });
  await expect(ug.locator('.ug-card')).toContainText('麻雀 東風戦 ¥1,000');
  await expect(ug.locator('.ug-card')).toContainText('預かり金');
  const before3 = playerCompany(mock.market!, 'u1')!.state.money;
  await ug.locator('.ug-act[aria-label="参加"]').click();
  await page.locator('.modal').last().getByRole('button', { name: '預けて座る' }).click();
  const mjp = page.locator('[data-mj-panel]');
  await expect(mjp).toBeVisible();
  await expectBgm(ug, 'mahjong');
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(before3 - MJ.deposit);
  await expect(mjp.locator('[data-mj-hand] .mj-hand-tile')).toHaveCount(14);
  await expect(mjp.locator('[data-mj-round]')).toContainText('東');
  await expect(mjp.locator('.mjx-pl[data-mj-seat]')).toHaveCount(4);
  const riverBefore = await mjp.locator('[data-mj-river="0"] .mt').count();
  const drawn = mjp.locator('.mj-hand-tile.drawn');
  await drawn.click();
  await expect(drawn).toHaveClass(/sel/);
  await shot(page, '83-ug-mahjong');
  await drawn.click();
  await expect(mjp.locator('[data-mj-river="0"] .mt')).not.toHaveCount(riverBefore);
  await expect(mjp.locator('[data-mj-hand] .mj-hand-tile')).toHaveCount(14);
  // 打牌とツモの音
  await expect.poll(sfxLog).toEqual(expect.arrayContaining(['tileDiscard', 'tileDraw']));
  finishMj();
  await expect(mjp.locator('[data-mj-final]')).toContainText('1位');
  await expect(mjp.locator('[data-mj-final]')).toContainText('+¥62,000');
  await expect.poll(sfxLog).toContain('mjEnd');
  await expect(mjp.locator('[data-mj-settle]')).toContainText('精算 地下の亭: +¥62,000');
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(before3 + 62_000);
  await expect(ug.locator('[data-ug-money]')).toHaveText(`¥${(before3 - 12_345 + 62_000).toLocaleString('ja-JP')}`);
  await shot(page, '84-ug-mahjong-final');
  await mjp.locator('[data-mj-close]').click();
  await expect(mjp).toHaveCount(0);
  // スロット（オーナーの指示 2026-12-02）: 台へ行き「参加」→ コインを買う（¥50,000 = 500枚）→ BET → レバー → 3 つ止める → 精算
  const slDef = UG_MAP.tables.find((t) => t.id === 'sl1')!;
  await page.evaluate(
    ([x, z]) => {
      const a = (window as unknown as { __jiro: App }).__jiro;
      a.ug!.pos = { x, z };
      a.controls.yaw = Math.PI;
      a.controls.pitch = -0.2;
    },
    [slDef.seats[0]!.x, slDef.seats[0]!.z + 0.4] as const,
  );
  await expect(ug.locator('.ug-card')).toContainText('STANDARD 1番台');
  const before4 = playerCompany(mock.market!, 'u1')!.state.money;
  await ug.locator('.ug-act[aria-label="参加"]').click();
  await page.locator('.modal').last().locator('[data-slot-buy-ok]').click();
  const slp = page.locator('[data-slot-panel]');
  await expect(slp).toBeVisible();
  await expectBgm(ug, 'slot');
  await expect(ug).toHaveAttribute('data-bgm-playing', 'slot');
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(before4 - 50_000);
  await expect(slp.locator('[data-slot-credit]')).toHaveText('500');
  // BET してからレバー。STOP は回り始めて少したってから押せる
  await expect(slp.locator('[data-slot-lever]')).toBeDisabled();
  await slp.locator('[data-slot-bet]').click();
  await slp.locator('[data-slot-lever]').click();
  await expect(slp.locator('[data-slot-credit]')).toHaveText('490');
  for (const r of [0, 1, 2]) {
    await expect(slp.locator(`[data-slot-stop="${r}"]`)).toBeEnabled();
    await slp.locator(`[data-slot-stop="${r}"]`).click();
  }
  await expect.poll(() => sl.spin).toBeNull();
  await expect(slp.locator('[data-slot-credit]')).toHaveText(sl.seat!.credits.toLocaleString('ja-JP'));
  await expect(slp.locator('[data-slot-data]')).toContainText('ゲーム数');
  await shot(page, '85-ug-slot');
  // 統合修正 v2.0 SLOT-002/003: 窓に 3 本のライン。1〜3BET を選ぶと、賭ける枚数と円を先に出し、3BET は 30 枚払う
  await expect(slp.locator('[data-slot-lines] line')).toHaveCount(3);
  await expect(slp.locator('[data-slot-mult="1"]')).toHaveClass(/on/);
  await expect(slp.locator('[data-slot-betinfo]')).toContainText('1BET');
  await expect(slp.locator('[data-slot-betinfo]')).toContainText('10枚');
  // （この試験の乱数はいつもはずれなので、リプレイ・ボーナスで倍率が決まることはない）。ウェイトが明けてから
  await page.waitForTimeout(SLOT.waitMs);
  await slp.locator('[data-slot-mult="3"]').click();
  await expect(slp.locator('[data-slot-mult="3"]')).toHaveClass(/on/);
  await expect(slp.locator('[data-slot-betinfo]')).toContainText('3BET');
  await expect(slp.locator('[data-slot-betinfo]')).toContainText('30枚');
  await expect(slp.locator('[data-slot-betinfo]')).toContainText('¥3,000');
  await expect(slp.locator('.slx-title')).toContainText('1ゲーム 30枚');
  const c3 = sl.seat!.credits;
  await slp.locator('[data-slot-bet]').click();
  await slp.locator('[data-slot-lever]').click();
  await expect(slp.locator('[data-slot-credit]')).toHaveText((c3 - 30).toLocaleString('ja-JP'));
  expect(sl.spin?.mult).toBe(3);
  // 回っている間は倍率を変えられない
  await expect(slp.locator('[data-slot-mult="1"]')).toBeDisabled();
  for (const r of [0, 1, 2]) {
    await expect(slp.locator(`[data-slot-stop="${r}"]`)).toBeEnabled();
    await slp.locator(`[data-slot-stop="${r}"]`).click();
  }
  await expect.poll(() => sl.spin).toBeNull();
  // 最近のゲーム: 新しい順に、BET の倍率と結果
  await slp.locator('[data-slot-tab="log"]').click();
  await expect(slp.locator('[data-slot-log-entry]')).toHaveCount(sl.log!.length);
  await expect(slp.locator('[data-slot-log-entry]').first()).toContainText(sl.log![0]!.b === 0 ? '3BET R' : '3BET');
  await shot(page, '85b-ug-slot-3bet');
  await slp.locator('[data-slot-tab="cur"]').click();
  const credits = sl.seat!.credits;
  await slp.locator('[data-slot-leave]').click();
  await expect(slp).toHaveCount(0);
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(before4 - 50_000 + credits * SLOT.coinYen);
  // プレイヤー間取引: ライバル亭を見て「取引を申し込む」→ 渡す物（お金）を決めて承認 → 成立して所持金が減り、相手に入る
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: 1.2, z: -2.6 };
    a.controls.yaw = 0;
    a.controls.pitch = -0.1;
  });
  const askBtn = ug.locator('.ug-act[aria-label="取引を申し込む"]');
  await expect(askBtn).toBeVisible();
  await askBtn.click();
  const tw = page.locator('[data-ug-trade]');
  await expect(tw).toBeVisible();
  await expect(tw).toContainText('ライバル亭と取引');
  const myMoney = playerCompany(mock.market!, 'u1')!.state.money;
  const rivalMoney = playerCompany(mock.market!, 'u2')!.state.money;
  await tw.locator('[data-trade-money]').fill('3000');
  await tw.locator('[data-trade-offer]').click();
  await expect(tw.locator('[data-trade-mine]')).toContainText('お金 ¥3,000');
  await shot(page, '82-ug-trade');
  await tw.locator('[data-trade-approve]').click();
  await expect(tw).toHaveCount(0);
  await expect(page.locator('.toast').filter({ hasText: '取引が成立しました' })).toBeVisible();
  expect(playerCompany(mock.market!, 'u1')!.state.money).toBe(myMoney - 3000);
  expect(playerCompany(mock.market!, 'u2')!.state.money).toBe(rivalMoney + 3000);
  // 闇取引所: 商人に話しかけて、拳銃と弾道ミサイルZを買う（買った物は地上の保管庫に入る）。核ミサイル超（¥1兆）はお金が足りない
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: 0, z: 31.9 };
    a.controls.yaw = 0;
    a.controls.pitch = -0.15;
  });
  const tradeBtn = ug.locator('.ug-act[aria-label="取引"]');
  await expect(tradeBtn).toBeVisible();
  await tradeBtn.click();
  const shop = page.locator('[data-ug-shop]');
  await expect(shop).toBeVisible();
  await expect(shop.locator('[data-ug-item]')).toHaveCount(11);
  await expect(shop.locator('[data-ug-buy="ammo:pistol"]')).toBeDisabled();
  await expect(shop.locator('[data-ug-item="missile"]')).toContainText('弾道ミサイルZ');
  await expect(shop.locator('[data-ug-item="missile"]')).toContainText('¥10,000,000,000');
  await expect(shop.locator('[data-ug-item="nuke_super"]')).toContainText('核ミサイル超');
  await expect(shop.locator('[data-ug-item="nuke_super"]')).toContainText('¥1,000,000,000,000');
  await expect(shop.locator('[data-ug-buy="nuke_super"]')).toBeDisabled();
  await shot(page, '78-ug-black-market');
  await shop.locator('[data-ug-buy="pistol"]').click();
  await page.locator('.modal').last().getByRole('button', { name: '買う' }).click();
  await expect(shop.locator('[data-ug-item="pistol"]')).toContainText('持っている');
  await shop.locator('[data-ug-buy="missile"]').click();
  await page.locator('.modal').last().getByRole('button', { name: '買う' }).click();
  await expect(shop.locator('[data-ug-item="missile"]')).toContainText('保管庫に 1発');
  expect(playerCompany(mock.market!, 'u1')!.state.armory?.missiles).toBe(1);
  expect(playerCompany(mock.market!, 'u1')!.state.armory?.owned).toContain('pistol');
  await expect(ug.locator('[data-ug-money]')).toHaveText(`¥${(playerCompany(mock.market!, 'u1')!.state.money - 12_345).toLocaleString('ja-JP')}`);
  await shop.locator('[data-ug-shop-close]').click();
  // エレベーターの前で「地上へ」
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: 0, z: -4.1 };
    a.controls.yaw = Math.PI;
    a.controls.pitch = -0.1;
  });
  const up = ug.locator('.ug-act[aria-label="地上へ"]');
  await expect(up).toBeVisible();
  const ugShown = await ug.locator('[data-ug-money]').textContent();
  await up.click();
  await expect.poll(() => left).toBe(true);
  await expect(ug).toHaveCount(0);
  await expect(page.locator('.hud-top')).toBeVisible();
  // 地下で動いたお金（カジノ・取引・闇取引所）は差分で受け取り、地上の所持金と地下の画面の所持金が一致する（オーナーの報告 2026-12-08）。
  // 閉店後に手元で使った分（12,345 円）は消えない。読み直さない
  await expect(page.locator('.toast').filter({ hasText: '地下の収支' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.money)).toBe(playerCompany(mock.market!, 'u1')!.state.money - 12_345);
  expect(ugShown).toBe(`¥${(playerCompany(mock.market!, 'u1')!.state.money - 12_345).toLocaleString('ja-JP')}`);
  expect(mock.catchUps.some((v) => v >= 0)).toBe(true);
  await expect(page.locator('.toast').filter({ hasText: '読み直します' })).toHaveCount(0);
  // 次の日の条件をもう一度もらっておく（版が合う）
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  // エレベーターの扉の前に戻っている
  const me = await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.players[0]!.pos);
  expect(me.x).toBeGreaterThan(15);
  // 地上の保管庫: 買った拳銃と弾道ミサイルZが入っている。共通市場では保管庫で買えない。弾道ミサイルZを都道府県を選んで撃つ
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('armory_door'))).toBe(true);
  await page.locator('.act[aria-label^="壁を押す"]').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.host.state.armory?.doorOpen ?? false)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('armory_rack'))).toBe(true);
  await page.locator('.act[aria-label^="武器の棚を見る"]').click();
  const panel = page.locator('[data-armory-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-armory-weapon="pistol"]')).toContainText('持っている');
  await expect(panel.locator('[data-armory-verb^="buy_"]')).toHaveCount(0);
  await expect(panel).toContainText('地下の闇取引所で買えます');
  await expect(panel.locator('[data-strike-weapon="z"]')).toContainText('弾道ミサイルZ');
  await expect(panel.locator('[data-strike-weapon="z"]')).toContainText('保管庫に 1発');
  await expect(panel.locator('[data-strike-weapon="super"]')).toContainText('まだない');
  await expect(panel.locator('[data-missile-launch="super"]')).toHaveCount(0);
  await shot(page, '79-armory-missiles');
  await panel.locator('[data-missile-launch="z"]').click();
  await page.locator('[data-missile-pref]').selectOption('13');
  await page.locator('[data-missile-pref-ok]').click();
  await page.locator('.modal').last().getByRole('button', { name: '撃つ' }).click();
  await expect(page.locator('.toast').filter({ hasText: '東京都に弾道ミサイルZを撃ちました' })).toBeVisible();
  expect(mock.market!.strikes?.length).toBe(1);
  expect(playerCompany(mock.market!, 'u1')!.state.armory?.missiles).toBe(0);
  await expect(panel.locator('[data-strike-weapon="z"]')).toContainText('まだない');
  // 核ミサイル超: 保管庫にあれば、地方を選んで撃つ（ここではサーバーの保管庫に 1 発入れて、手元にも差分を受け取ったことにする）
  playerCompany(mock.market!, 'u1')!.state.armory!.superNukes = 1;
  await page.evaluate(() => {
    const st = (window as unknown as { __jiro: App }).__jiro.host.state;
    st.armory = { ...st.armory!, superNukes: 1 };
  });
  // 閉店後の途中のセーブ（2 分ごと）が入っていても撃てる（前は「営業中は撃てません」と断られた。2026-12-22）
  const saves = mock.checkpoints.length;
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  await page.evaluate(() => (window as unknown as { __jiro: { cloudSave(kind: 'manual'): Promise<boolean> } }).__jiro.cloudSave('manual'));
  expect(mock.checkpoints.length).toBe(saves + 1);
  expect(playerCompany(mock.market!, 'u1')!.checkpoint).toMatchObject({ phase: 'closed', day: 1, token: playerCompany(mock.market!, 'u1')!.openDay!.token });
  await panel.locator('[data-armory-close]').click();
  await page.locator('.act[aria-label^="武器の棚を見る"]').click();
  await expect(panel.locator('[data-strike-weapon="super"]')).toContainText('保管庫に 1発');
  await panel.locator('[data-missile-launch="super"]').click();
  const regionSel = page.locator('[data-missile-pref="super"]');
  await expect(regionSel.locator('option')).toHaveCount(9);
  await regionSel.selectOption('近畿');
  await page.locator('[data-missile-pref-ok]').click();
  await expect(page.locator('.modal').last()).toContainText('近畿地方に核ミサイル超を撃ちます');
  await expect(page.locator('.modal').last()).toContainText('休業と壊れる設備が半分');
  await page.locator('.modal').last().getByRole('button', { name: '撃つ' }).click();
  await expect(page.locator('.toast').filter({ hasText: '近畿地方に核ミサイル超を撃ちました' })).toBeVisible();
  expect(mock.market!.strikes?.length).toBe(2);
  expect(mock.market!.strikes?.at(-1)).toMatchObject({ weapon: 'super', region: '近畿', prefName: '近畿地方' });
  expect(playerCompany(mock.market!, 'u1')!.state.armory?.superNukes).toBe(0);
  await panel.locator('[data-armory-close]').click();
  // 日報・翌日の仕込みへ
  await page.locator('[data-open-results]').click();
  await expect(page.getByRole('button', { name: '翌日の仕込みへ →' })).toBeVisible();
});

test('地下2階（統合カジノ 2026-12-11）: 闇取引所の棚の隠しエレベーターは総資産1億円から乗れ、高級カジノへ移り、VIP は100億円から入場料1億円（その日は出入り自由）で入れ、地下1階へ戻れる', async ({ page }) => {
  test.setTimeout(120_000);
  const mock = mockMarket(page);
  await mock.install();
  const gates: { gate: string; pay: boolean }[] = [];
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') {
        ws.send(
          JSON.stringify({
            t: 'welcome',
            you: 'u1',
            name: '大富豪亭',
            spawn: { x: 0, z: -3.8, yaw: 0 },
            members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }],
          }),
        );
      }
      if (m.t === 'gate') {
        // 本物のサーバーと同じく、core の決まりで確かめてから位置を移す（移した位置を先に送り、あとで答える）
        const o = m as unknown as { rid: string; gate: UgGateId; pay?: boolean };
        gates.push({ gate: o.gate, pay: o.pay === true });
        const g = ugGate(o.gate)!;
        const res = (x: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...x }));
        let money: number | undefined;
        let info: unknown;
        if (g.need) {
          const c = playerCompany(mock.market!, 'u1')!;
          ugRenew(mock.market!, [c.id], mock.now());
          const r = ugGateCheck(mock.market!, 'u1', g.need, o.pay === true, mock.now());
          if (!r.ok) {
            res({ ok: false, reason: r.reason, ...(r.info ? { gate: { ...r.info, code: r.code } } : {}) });
            return;
          }
          money = r.money;
          info = r.info;
        }
        ws.send(JSON.stringify({ t: 'correct', x: g.to.x, z: g.to.z }));
        res({ ok: true, money, ...(info ? { gate: info } : {}) });
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number } } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  await expect(ug).toHaveAttribute('data-ug-level', 'b1');
  const c = () => playerCompany(mock.market!, 'u1')!;
  const stand = (x: number, z: number, yaw: number, pitch = 0) =>
    page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
  const act = ug.locator('.ug-act');
  const card = ug.locator('[data-ug-gate-card]');
  const anyCard = ug.locator('.ug-card');
  // 闇取引所の東の棚（棚に見える扉）。視点を合わせても名前・照準の印・案内は出ず、右下の「乗る」だけ（オーナーの指示 2026-12-11）
  const lift = ugGate('liftB1')!;
  await stand(lift.door.x0 - 3.2, (lift.door.z0 + lift.door.z1) / 2 + 0.6, Math.PI / 2 + 0.2, -0.08);
  await page.waitForTimeout(800);
  await shot(page, 'grand-1-hidden-lift');
  await stand(lift.door.x0 - 1.0, (lift.door.z0 + lift.door.z1) / 2, Math.PI / 2, -0.05);
  await expect(act).toHaveAttribute('aria-label', '乗る');
  await expect(act).toBeVisible();
  await expect(ug.locator('.focus-label')).toHaveText('');
  await expect(ug.locator('.crosshair')).not.toHaveClass(/active|far/);
  await expect(anyCard).toBeHidden();
  await expect(ug).not.toContainText('隠しエレベーター');
  await shot(page, 'grand-2-hidden-lift-act');
  // 総資産が足りない: 「乗る権利がないようだ…」とだけ出る（条件・今の総資産は出さない）
  await act.click();
  await expect(page.locator('.toast').filter({ hasText: '乗る権利がないようだ…' })).toBeVisible();
  await expect(page.locator('.toast').filter({ hasText: '総資産' })).toHaveCount(0);
  await expect(anyCard).toBeHidden();
  await expect(ug).toHaveAttribute('data-ug-level', 'b1');
  expect(gates).toEqual([{ gate: 'liftB1', pay: false }]);
  await shot(page, 'grand-2b-hidden-lift-refused');
  // 総資産を 2億円に（純資産で数える）。乗ると地下2階へ
  c().state.money = 200_000_000;
  await page.waitForTimeout(1100);
  await act.click();
  // 知らせは 3.6 秒で消えるので、出たらすぐ確かめる（明るくなるのを待つ間に消えることがある）
  await expect(page.locator('.toast').filter({ hasText: 'JIRO GRAND CASINO へようこそ' })).toBeVisible();
  await expect(ug).toHaveAttribute('data-ug-level', 'grand');
  await expect(ug.locator('.ug-title')).toContainText('GRAND CASINO');
  await expect(ug.locator('.ug-fade')).toBeHidden();
  const p1 = await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.pos);
  expect(p1).toEqual(lift.to);
  // 高級カジノを見回す（ブロックアウト）
  await stand(0, 101.4, 0, 0.05);
  await page.waitForTimeout(800);
  await shot(page, 'grand-3-hall');
  await stand(0.3, 103.6, Math.PI, 0.12);
  await page.waitForTimeout(800);
  await shot(page, 'grand-3b-lift');
  await stand(-13, 107, 0.75, 0.02);
  await page.waitForTimeout(800);
  await shot(page, 'grand-4-floor');
  await stand(12.5, 109, -0.35, 0.02);
  await page.waitForTimeout(800);
  await shot(page, 'grand-5-bar');
  // VIP の扉: 100億円に届かないと断られる
  const vipIn = ugGate('vipIn')!;
  await stand(0.4, vipIn.door.z0 - 3.4, 0, 0.1);
  await page.waitForTimeout(800);
  await shot(page, 'grand-6-vip-door');
  await stand(0, vipIn.door.z0 - 1.0, 0, 0);
  await expect(card).toHaveAttribute('data-ug-gate-card', 'vipIn');
  await expect(card).toContainText('VIP HIGH ROLLER');
  await expect(act).toHaveAttribute('aria-label', '入る');
  await act.click();
  await expect(page.locator('.toast').filter({ hasText: '総資産' }).last()).toBeVisible();
  await expect(ug).toHaveAttribute('data-ug-level', 'grand');
  // 総資産 120億円: 入場料 1億円を払うか確かめてから入る
  c().state.money = 12_000_000_000;
  await page.waitForTimeout(1100);
  await act.click();
  const dlg = page.locator('.modal').last();
  await expect(dlg).toContainText('本日の入場料 ¥100,000,000');
  await dlg.getByRole('button', { name: '払って入る' }).click();
  await expect(page.locator('.toast').filter({ hasText: '入場料' }).last()).toBeVisible();
  await expect(ug).toHaveAttribute('data-ug-level', 'vip');
  await expect(ug.locator('.ug-title')).toContainText('VIP HIGH ROLLER');
  expect(c().state.money).toBe(11_900_000_000);
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥11,900,000,000');
  expect(c().ugVipDay).toBe(jstDateKey(mock.now()));
  expect(gates.slice(-2)).toEqual([
    { gate: 'vipIn', pay: false },
    { gate: 'vipIn', pay: true },
  ]);
  await ug.locator('.ug-fade').waitFor({ state: 'hidden' });
  await stand(2.2, 130.6, -0.8, -0.08);
  await page.waitForTimeout(800);
  await shot(page, 'grand-7-vip');
  await stand(-2, 137.5, 2.4, 0);
  await page.waitForTimeout(800);
  await shot(page, 'grand-8-vip-back');
  // VIP から出て、また入る（今日のうちは入場料なし）
  const vipOut = ugGate('vipOut')!;
  await stand(0, vipOut.door.z1 + 1.0, Math.PI, 0);
  await expect(card).toHaveAttribute('data-ug-gate-card', 'vipOut');
  await act.click();
  await expect(ug).toHaveAttribute('data-ug-level', 'grand');
  await ug.locator('.ug-fade').waitFor({ state: 'hidden' });
  await stand(0, vipIn.door.z0 - 1.0, 0, 0);
  await expect(card).toContainText('本日の入場料はお支払い済みです');
  await page.waitForTimeout(1100);
  await act.click();
  await expect(ug).toHaveAttribute('data-ug-level', 'vip');
  expect(c().state.money).toBe(11_900_000_000);
  await expect(page.locator('.modal')).toHaveCount(0);
  await ug.locator('.ug-fade').waitFor({ state: 'hidden' });
  // VIP を出て、地下2階のエレベーターで地下1階へ（隠しエレベーターの前に出る）
  await stand(0, vipOut.door.z1 + 1.0, Math.PI, 0);
  await act.click();
  await expect(ug).toHaveAttribute('data-ug-level', 'grand');
  await ug.locator('.ug-fade').waitFor({ state: 'hidden' });
  const back = ugGate('liftB2')!;
  await stand(0, back.door.z1 + 1.1, Math.PI, 0);
  await expect(card).toHaveAttribute('data-ug-gate-card', 'liftB2');
  await expect(act).toHaveAttribute('aria-label', '地下1階へ');
  await act.click();
  await expect(ug).toHaveAttribute('data-ug-level', 'b1');
  await expect(ug.locator('.ug-title')).toContainText('🥃 地下');
  const p2 = await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.pos);
  expect(p2).toEqual(back.to);
  // 入場料は 1 回だけ
  const fees = c().state.transactions.filter((t) => t.key?.startsWith('ug:vipfee:'));
  expect(fees).toHaveLength(1);
  expect(fees[0]!.type).toBe('casino');
  expect(fees[0]!.amount).toBe(-100_000_000);
});

test('カジノの ☰ メニュー（統合カジノ G2 2026-12-11）: 右上の金色のボタンで、週間・先週・生涯の収支ランキング（プラスもマイナスも）・自分の収支・履歴・施設案内を出す。ゲーム中も開け、板の外の操作はそのまま。地下2階に行ったことがなければ VIP と地下2階の案内は出さない', async ({ page }) => {
  test.setTimeout(240_000); // ソフトウェア描画の遅い環境では 2〜3.5 分かかる
  const mock = mockMarket(page);
  await mock.install();
  // サーバーの記録（core の決まりで作る）。今週と先週・生涯
  const now = Date.now();
  const week = 7 * 86_400_000;
  const rows = new Map<string, CasinoStatRow>();
  const play = (pid: string, name: string, net: number, at: number, game: 'blackjack' | 'holdem' | 'slot' | 'mahjong' | 'chinchiro' = 'blackjack', table = 'bj1', n = 1) => {
    const r = rows.get(pid) ?? csNewRow(pid, name, at);
    csRecord(r, { pid, name, game, table, net, n, at });
    rows.set(pid, r);
  };
  play('u2', 'ライバル亭', 3_200_000, now - week - 3_600_000);
  play('u3', 'ラーメン大王', -800_000, now - week - 3_000_000, 'holdem', 'pk2');
  play('u1', '大富豪亭', 150_000, now - week - 2_000_000, 'chinchiro', 'ch1');
  play('u1', '大富豪亭', -45_000, now - 3_600_000, 'blackjack', 'bj2');
  play('u1', '大富豪亭', 20_000, now - 3_500_000, 'blackjack', 'bj2');
  play('u1', '大富豪亭', -12_300, now - 1_200_000, 'slot', 'sl4', 186);
  play('u1', '大富豪亭', 410_000, now - 600_000, 'mahjong', 'mj2');
  play('u2', 'ライバル亭', -1_500_000, now - 900_000, 'holdem', 'pk3');
  play('u4', '株式会社とんこつ', 2_750_000, now - 800_000, 'holdem', 'pk3');
  play('u5', '油そば本舗', 0, now - 700_000, 'chinchiro', 'ch2');
  for (let i = 0; i < 6; i++) play(`n${i}`, `新店${i + 1}号`, 90_000 - i * 37_000, now - 500_000 + i, 'slot', `sl${i + 1}`, 40);
  const asked: string[] = [];
  // 全国（統合カジノ G10。サーバーは D1 の集計から）: 今週は上位 100 と自分（245 位）、先週は記録なし、生涯は読めなかった
  let natFail = true;
  const natRank = (period: 'week' | 'last' | 'life') => {
    const base = { period, board: 'grown', scope: csNatScope(period, now) };
    if (period === 'week') {
      const top = Array.from({ length: 100 }, (_, i) => ({ rank: i + 1, name: i === 0 ? '全国一の店' : `全国${i + 1}号店`, net: 90_000_000 - i * 800_000, games: 300 - i }));
      return { ...base, rows: top, mine: { rank: 245, name: '大富豪亭', net: 372_700, games: 4, me: true }, total: 1234 };
    }
    if (period === 'last') return { ...base, rows: [], mine: null, total: 0 };
    if (natFail) {
      natFail = false;
      return { ...base, rows: [], mine: null, total: 0, error: '全国の記録を読めませんでした。少しあとでお試しください' };
    }
    return { ...base, rows: [{ rank: 1, name: '大富豪亭', net: 522_700, games: 191, me: true }, { rank: 2, name: '全国二の店', net: -10_000, games: 9 }], mine: null, total: 2 };
  };
  const bj = bjNewTable('bj1', 1000, () => 0);
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    const tableView = () => ws.send(JSON.stringify({ t: 'table', view: bjView(bj) }));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') {
        ws.send(
          JSON.stringify({
            t: 'welcome',
            you: 'u1',
            name: '大富豪亭',
            spawn: { x: 0, z: -3.8, yaw: 0 },
            members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }],
          }),
        );
        tableView();
      }
      if (m.t === 'menu') {
        const q = m as unknown as { q: 'rank' | 'nrank' | 'me'; period?: 'week' | 'last' | 'life' };
        asked.push(q.q === 'rank' || q.q === 'nrank' ? `${q.q}:${q.period}` : 'me');
        const at = Date.now();
        if (q.q === 'rank') ws.send(JSON.stringify({ t: 'menu', q: 'rank', rank: csRanking(rows.values(), q.period!, at, 'u1') }));
        else if (q.q === 'nrank') ws.send(JSON.stringify({ t: 'menu', q: 'nrank', rank: natRank(q.period!) }));
        else ws.send(JSON.stringify({ t: 'menu', q: 'me', me: csMe(rows.get('u1'), at) }));
      }
      if (m.t === 'table') {
        const o = m as unknown as { rid: string; op: { k: string } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        if (o.op.k === 'sit') {
          const r = bjSit(bj, 'u1', '大富豪亭', Date.now());
          if ('error' in r) return res({ ok: false, reason: r.error });
          const seat = UG_MAP.tables[0]!.seats[r.seat]!;
          ws.send(JSON.stringify({ t: 'correct', x: seat.x, z: seat.z }));
          res({ ok: true, seat: r.seat });
          tableView();
        } else if (o.op.k === 'leave') {
          bjStand(bj, 'u1', Date.now());
          tableView();
          res({ ok: true });
        }
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number } } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  const btn = ug.locator('[data-cm-btn]');
  const panel = ug.locator('[data-cm-panel]');
  const vp = page.viewportSize()!;
  const box = async (sel: string) => (await ug.locator(sel).first().boundingBox())!;
  const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  // 右上の金色のボタン（画面の中・上の帯と重ならない）
  await expect(btn).toBeVisible();
  const bb = await box('[data-cm-btn]');
  expect(bb.x + bb.width).toBeLessThanOrEqual(vp.width);
  expect(bb.y).toBeLessThan(40);
  expect(bb.x).toBeGreaterThan(vp.width * 0.7);
  for (const sel of ['[data-ug-money]', '[data-ug-bgm-btn]', '.ug-title']) expect(overlap(bb, await box(sel)), sel).toBe(false);
  await expect(panel).toBeHidden();
  await btn.click();
  await expect(panel).toBeVisible();
  // 地下2階に行ったことがないので、VIP の項目は出さない
  const items = panel.locator('[data-cm-item]');
  // 週間・生涯・自分の収支・履歴・大当たり・インベントリ（バーの作品。2026-12-24）・施設案内
  await expect(items).toHaveCount(7);
  // どの項目も、スクロールしないで全部見える（スマホの横持ちでも）
  expect(await panel.locator('[data-cm-body]').evaluate((b) => b.scrollHeight - b.clientHeight)).toBeLessThanOrEqual(1);
  await expect(panel.locator('[data-cm-item="vip"]')).toHaveCount(0);
  // 開いただけでは問い合わせない（開いた画面の分だけ頼む）
  expect(asked).toEqual([]);
  const pb = (await panel.boundingBox())!;
  expect(pb.x + pb.width).toBeLessThanOrEqual(vp.width);
  expect(pb.y + pb.height).toBeLessThanOrEqual(vp.height);
  await shot(page, 'menu-1-list');
  // 週間収支ランキング: 今週。プラスもマイナスも、本人の行に印
  await panel.locator('[data-cm-item="week"]').click();
  const list = panel.locator('[data-cm-rank="week"]');
  await expect(list).toBeVisible();
  await expect(list.locator('[data-cm-rank-row]').first()).toContainText('株式会社とんこつ');
  await expect(list.locator('[data-cm-rank-row]').first()).toContainText('+¥2,750,000');
  await expect(list.locator('.cm-rank-row.me')).toContainText('大富豪亭');
  await expect(list.locator('.cm-rank-row.me')).toContainText('+¥372,700');
  await expect(list).toContainText('−¥1,500,000');
  await expect(list).toContainText('±¥0');
  await expect(panel).toContainText('月曜 0:00');
  // VIP・高級カジノのことは書かない（オーナーの指示 2026-12-11）
  await expect(panel).not.toContainText('VIP');
  await shot(page, 'menu-2-week');
  // 全国（統合カジノ G10）: 同じ種類の市場の全部の会社。上位 100 と自分の順位。毎日 0 時すぎに集計
  await panel.locator('[data-cm-scope="nat"]').click();
  await expect(panel.locator('[data-cm-scope="nat"]')).toHaveAttribute('aria-selected', 'true');
  const nat = panel.locator('[data-cm-nrank="week"]');
  await expect(nat.locator('[data-cm-rank-row]')).toHaveCount(101);
  await expect(nat.locator('[data-cm-rank-row]').first()).toContainText('全国一の店');
  await expect(nat.locator('[data-cm-rank-row]').first()).toContainText('+¥90,000,000');
  await expect(nat.locator('.cm-rank-row.me')).toContainText('245');
  await expect(nat.locator('.cm-rank-row.me')).toContainText('大富豪亭');
  await expect(panel.locator('[data-cm-board="grown"]')).toContainText('育てた会社の市場');
  await expect(panel).toContainText('1,234社');
  await expect(panel).toContainText('0 時すぎ');
  await expect(panel).not.toContainText('VIP');
  // 自分の行・100 位の行が板の幅に収まる（はみ出さない）
  const nb = (await panel.boundingBox())!;
  for (const r of [nat.locator('.cm-rank-row.me'), nat.locator('[data-cm-rank-row]').nth(99)]) {
    const b = (await r.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(nb.x - 0.5);
    expect(b.x + b.width).toBeLessThanOrEqual(nb.x + nb.width + 0.5);
  }
  await shot(page, 'menu-2b-national');
  await nat.locator('.cm-rank-row.me').scrollIntoViewIfNeeded();
  await shot(page, 'menu-2c-national-mine');
  // 先週の全国（記録なし）
  await panel.locator('[data-cm-period="last"]').click();
  await expect(panel).toContainText('先週の全国の記録はありません');
  // 切り替えても、1 分のうちは同じ全国のランキングを問い合わせない
  await panel.locator('[data-cm-period="week"]').click();
  await expect(nat.locator('[data-cm-rank-row]')).toHaveCount(101);
  expect(asked.filter((x) => x === 'nrank:week')).toHaveLength(1);
  // この地下へ戻す
  await panel.locator('[data-cm-scope="here"]').click();
  await expect(panel.locator('[data-cm-rank="week"]')).toBeVisible();
  // 先週
  await panel.locator('[data-cm-period="last"]').click();
  await expect(panel.locator('[data-cm-rank="last"] [data-cm-rank-row]')).toHaveCount(3);
  await expect(panel.locator('[data-cm-rank="last"] [data-cm-rank-row]').first()).toContainText('ライバル亭');
  // 生涯（同じ人は 1 行。ライバル亭は 3,200,000 − 1,500,000）
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="life"]').click();
  const life = panel.locator('[data-cm-rank="life"]');
  await expect(life).toBeVisible();
  await expect(life.locator('[data-cm-rank-row]').first()).toContainText('株式会社とんこつ');
  await expect(life.locator('[data-cm-rank-row]').filter({ hasText: 'ライバル亭' })).toContainText('+¥1,700,000');
  await expect(life.locator('[data-cm-rank-row]').filter({ hasText: '大富豪亭' })).toContainText('+¥522,700');
  await expect(panel).not.toContainText('VIP');
  await shot(page, 'menu-3-life');
  // 生涯の全国: 読めなかった（D1 の不調）→ もう一度で読める
  await panel.locator('[data-cm-scope="nat"]').click();
  await expect(panel.locator('[data-cm-nat-error]')).toContainText('全国の記録を読めませんでした');
  await panel.locator('[data-cm-nat-error] .cm-retry').click();
  await expect(panel.locator('[data-cm-nrank="life"] .cm-rank-row.me')).toContainText('+¥522,700');
  await expect(panel.locator('[data-cm-nrank="life"] .cm-rank-row.me')).toContainText('🥇');
  await panel.locator('[data-cm-scope="here"]').click();
  await expect(life).toBeVisible();
  // 自分の収支: 今週・先週・生涯・最大の勝ち（入場料の欄は地下2階に行った人だけ）
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="me"]').click();
  await expect(panel.locator('[data-cm-me-week]')).toContainText('+¥372,700');
  await expect(panel.locator('[data-cm-me-last]')).toContainText('+¥150,000');
  await expect(panel.locator('[data-cm-me-life]')).toContainText('+¥522,700');
  await expect(panel.locator('[data-cm-me-best]')).toContainText('麻雀');
  await expect(panel.locator('[data-cm-me-fee]')).toHaveCount(0);
  await shot(page, 'menu-4-me');
  // ゲーム履歴: 同じ台で続けた分は 1 行
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="hist"]').click();
  const hist = panel.locator('[data-cm-hist-row]');
  await expect(hist).toHaveCount(4);
  await expect(hist.first()).toContainText('麻雀');
  await expect(hist.nth(1)).toContainText('スロット');
  await expect(hist.nth(1)).toContainText('186ゲーム');
  await expect(hist.nth(2)).toContainText('ブラックジャック');
  await expect(hist.nth(2)).toContainText('2回');
  await expect(hist.nth(2)).toContainText('−¥25,000');
  await shot(page, 'menu-5-hist');
  // 施設案内: 地下1階だけ（地下2階は秘密）
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="guide"]').click();
  await expect(panel.locator('[data-cm-guide-b1]')).toContainText('ブラックジャック');
  await expect(panel.locator('[data-cm-guide-b2]')).toHaveCount(0);
  await expect(panel).not.toContainText('地下2階');
  await shot(page, 'menu-6-guide');
  // 閉じる（✕）と元の画面
  await panel.locator('[data-cm-close]').click();
  await expect(panel).toBeHidden();
  // ゲーム中: ブラックジャックの台に座る → 全画面の台の上にもボタンが出て、台の上の帯と重ならない
  await page.evaluate(() => {
    const a = (window as unknown as { __jiro: App }).__jiro;
    a.ug!.pos = { x: 20.4, z: 5.2 };
    a.controls.yaw = -Math.PI / 2;
    a.controls.pitch = -0.35;
  });
  await ug.locator('.ug-act[aria-label="参加"]').click();
  const bjp = page.locator('[data-bj-panel]');
  await expect(bjp).toBeVisible();
  await expect(bjp).toContainText('賭けてください');
  await expect(btn).toBeVisible();
  const gb = (await btn.boundingBox())!;
  const leave = (await bjp.locator('[data-bj-leave]').boundingBox())!;
  const money = (await bjp.locator('.cas-money').boundingBox())!;
  expect(overlap(gb, leave)).toBe(false);
  expect(overlap(gb, money)).toBe(false);
  await btn.click();
  await expect(panel).toBeVisible();
  await panel.locator('[data-cm-item="week"]').click();
  await expect(panel.locator('[data-cm-rank="week"]')).toBeVisible();
  await shot(page, 'menu-7-in-game');
  // 板の外（台の「席を立つ」）はそのまま押せる。メニューは開いたまま
  await bjp.locator('[data-bj-leave]').click();
  await expect(bjp).toHaveCount(0);
  await expect(panel).toBeVisible();
  // Esc で閉じる
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  // 10 秒のうちに開き直しても、同じランキングは問い合わせない（遅い機械でも 10 秒を過ぎないよう、受け取ってからすぐ開き直す）
  const weekAsks = () => asked.filter((x) => x === 'rank:week').length;
  const n = weekAsks();
  await btn.click();
  await panel.locator('[data-cm-item="week"]').click();
  await expect(panel.locator('[data-cm-rank="week"]')).toBeVisible();
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const click = (q: string) => document.querySelector<HTMLElement>(q)!.click();
    click('[data-cm-close]');
    click('[data-cm-btn]');
    click('[data-cm-item="week"]');
  });
  await expect(panel.locator('[data-cm-rank="week"]')).toBeVisible();
  await page.waitForTimeout(500);
  // 前に読んでから 10 秒を過ぎていれば 1 回だけ読み直す。すぐ開き直した分は問い合わせない
  expect(weekAsks()).toBeLessThanOrEqual(n + 1);
  await btn.click();
  await expect(panel).toBeHidden();
});

test('カジノの ☰ メニュー（統合カジノ G2）: VIP・会員情報・地下2階の案内・入場料の欄は地下2階にいる間だけ出す（地下1階では、行ったことのある人にも出さない。オーナーの指示 2026-12-11）。入場料はゲームの収支と分けて出す', async ({ page }) => {
  test.setTimeout(120_000);
  const mock = mockMarket(page);
  await mock.install();
  const now = Date.now();
  const row = csNewRow('u1', '大富豪亭', now);
  csRecord(row, { pid: 'u1', name: '大富豪亭', game: 'blackjack', table: 'bj3', net: 1_250_000, n: 3, at: now - 60_000 });
  csFee(row, 100_000_000, now - 30_000);
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
      }
      if (m.t === 'menu') {
        const q = m as unknown as { q: 'rank' | 'me' | 'wins'; period?: 'week' | 'last' | 'life' };
        if (q.q === 'wins') ws.send(JSON.stringify({ t: 'menu', q: 'wins', wins: [] }));
        else if (q.q === 'rank') ws.send(JSON.stringify({ t: 'menu', q: 'rank', rank: csRanking([row], q.period!, Date.now(), 'u1') }));
        else ws.send(JSON.stringify({ t: 'menu', q: 'me', me: csMe(row, Date.now()) }));
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  const panel = ug.locator('[data-cm-panel]');
  // 地下1階: 行ったことがあっても、VIP・地下2階のことは出さない
  await ug.locator('[data-cm-btn]').click();
  await expect(panel.locator('[data-cm-item]')).toHaveCount(7);
  await expect(panel.locator('[data-cm-item="vip"]')).toHaveCount(0);
  await panel.locator('[data-cm-item="me"]').click();
  await expect(panel.locator('[data-cm-me-life]')).toContainText('+¥1,250,000');
  await expect(panel.locator('[data-cm-me-fee]')).toHaveCount(0);
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="guide"]').click();
  await expect(panel.locator('[data-cm-guide-b2]')).toHaveCount(0);
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="wins"]').click();
  await expect(panel.locator('.cm-note')).toBeVisible();
  await panel.locator('[data-cm-back]').click();
  for (const v of ['week', 'life', 'hist']) {
    await panel.locator(`[data-cm-item="${v}"]`).click();
    await expect(panel.locator('.cm-note').first()).toBeVisible();
    await expect(panel).not.toContainText('VIP');
    await expect(panel).not.toContainText('地下2階');
    await expect(panel).not.toContainText('高級');
    await panel.locator('[data-cm-back]').click();
  }
  await expect(panel).not.toContainText('VIP');
  await panel.locator('[data-cm-close]').click();
  // 地下2階（高級カジノ）にいる間は出す（開いたまま階が変わっても描き直す）
  await ug.locator('[data-cm-btn]').click();
  await page.evaluate((z) => {
    (window as unknown as { __jiro: App }).__jiro.ug!.pos = { x: 0, z };
  }, UG_B2_Z + 9);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
  await expect(panel.locator('[data-cm-item]')).toHaveCount(8);
  expect(await panel.locator('[data-cm-body]').evaluate((b) => b.scrollHeight - b.clientHeight)).toBeLessThanOrEqual(1);
  await panel.locator('[data-cm-item="vip"]').click();
  await expect(panel.locator('[data-cm-vip]')).toHaveAttribute('data-cm-vip', 'paid');
  await expect(panel).toContainText('お支払い済み');
  await expect(panel).toContainText('¥100,000,000（1回）');
  await shot(page, 'menu-8-vip');
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="me"]').click();
  await expect(panel.locator('[data-cm-me-life]')).toContainText('+¥1,250,000');
  await expect(panel.locator('[data-cm-me-fee]')).toContainText('¥100,000,000');
  await panel.locator('[data-cm-back]').click();
  await panel.locator('[data-cm-item="guide"]').click();
  await expect(panel.locator('[data-cm-guide-b2]')).toContainText('VIP HIGH ROLLER');
  // 高額台（統合カジノ G4）: 地図の台から自動で並ぶ
  await expect(panel.locator('[data-cm-guide-b2]')).toContainText('ブラックジャック 2台（最低賭け金 ¥100,000〜¥1,000,000）');
  await expect(panel.locator('[data-cm-guide-b2]')).toContainText('ポーカー 1卓（ブラインド ¥1,000,000/¥2,000,000）');
  await expect(panel.locator('[data-cm-guide-b2]')).toContainText('スロット 3台（STANDARD・PREMIUM・HIGH ROLLER・1枚 ¥10,000）');
  await expect(panel.locator('[data-cm-guide-b2]')).not.toContainText('準備中');
  // VIP の部屋の台（統合カジノ G9）は高級カジノの台と分けて、VIP の行の下に出す
  await expect(panel.locator('[data-cm-guide-b2]')).toContainText('VIP HIGH ROLLER（総資産');
  const vipLines = panel.locator('[data-cm-guide-b2] .cm-guide-line.sub');
  await expect(vipLines).toHaveCount(3);
  await expect(vipLines.filter({ hasText: 'ブラックジャック 1台（最低賭け金 ¥100,000,000）' })).toHaveCount(1);
  await expect(panel.locator('[data-cm-guide-b2]')).not.toContainText('¥100,000〜¥100,000,000');
  await shot(page, 'menu-9-guide-b2');
  await vipLines.last().scrollIntoViewIfNeeded();
  await shot(page, 'menu-9b-guide-b2-vip');
});

test('大当たりの知らせ（統合カジノ G3 2026-12-11）: 地下1階は1億・地下2階は10億から。いる場所で形を変え（通路は館内放送・ホールはバナー・VIP は金のカード・高級カジノはモニターとシャンデリア）、当てた本人は全画面。同じ大当たりは1回だけ。地下2階を知らない人には場所をぼかす。☰ の「最近の大当たり」に20件まで', async ({ page }) => {
  test.setTimeout(180_000);
  const mock = mockMarket(page);
  await mock.install();
  const now = Date.now();
  const win = (id: string, k: BigWin['k'], pid: string, name: string, yen: number, lv: 1 | 2, game: BigWin['game'] = 'blackjack', tb = 'bj2', at = Date.now()): BigWin => ({ id, k, pid, name, game, tb, yen, lv, at });
  // 入ったときの最近の大当たり（モニターの一覧）
  const early = [win('bj2:r3:u2', 'big', 'u2', 'ライバル亭', 120_000_000, 1, 'blackjack', 'bj2', now - 600_000), win(`jp:sl1:${now - 300_000}`, 'jp', 'u3', 'ラーメン大王', 2_345_600, 1, 'slot', 'sl1', now - 300_000)];
  const all: BigWin[] = [...early];
  let push: ((m: unknown) => void) | null = null;
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; q?: string; period?: 'week' | 'last' | 'life' };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }], wins: early }));
      }
      if (m.t === 'menu') {
        if (m.q === 'wins') ws.send(JSON.stringify({ t: 'menu', q: 'wins', wins: [...all].sort((a, b) => b.at - a.at).slice(0, 20) }));
        else if (m.q === 'rank') ws.send(JSON.stringify({ t: 'menu', q: 'rank', rank: csRanking([], m.period!, Date.now(), 'u1') }));
        else ws.send(JSON.stringify({ t: 'menu', q: 'me', me: csMe(undefined, Date.now()) }));
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  /** サーバーからの大当たりの知らせ（地下の全員に同じもの） */
  const send = (w: BigWin) => {
    if (!all.some((x) => x.id === w.id)) all.push(w);
    push!({ t: 'bigwin', w });
  };
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type Ug = { pos: { x: number; z: number }; area: string | null; scene: { boards: Record<1 | 2, { wins: BigWin[]; flash: unknown }>; bwGlow: number }; bw: { queue: BigWin[] } };
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: Ug | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  const vp = page.viewportSize()!;
  const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const goTo = async (x: number, z: number, yaw: number, pitch: number, area: string) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe(area);
  };
  const boardIds = (lv: 1 | 2) => page.evaluate((lv) => (window as unknown as { __jiro: App }).__jiro.ug!.scene.boards[lv].wins.map((w) => w.id), lv);
  // 入ったときの最近の大当たりがモニター（地下1階のバーの上・高級カジノ）に出ている
  expect(await boardIds(1)).toEqual([early[1]!.id, early[0]!.id]);
  expect(await boardIds(2)).toEqual([early[1]!.id, early[0]!.id]);

  // ① ロビー（エレベーターを降りた所）: 館内放送（流れる文字の帯）
  send(win('bj2:r9:u2', 'mega', 'u2', 'ライバル亭', 1_000_000_000, 1));
  const pa = ug.locator('.bw-notice[data-bw-style="pa"]');
  await expect(pa).toBeVisible();
  await expect(pa).toHaveAttribute('data-bw-notice', 'mega');
  await expect(pa).toContainText('館内放送');
  await expect(pa).toContainText('地下1階 ブラックジャック ¥10,000〜');
  await expect(pa).toContainText('ライバル亭 様が MEGA WIN ¥1,000,000,000');
  expect((await boardIds(1))[0]).toBe('bj2:r9:u2');
  await page.waitForTimeout(1500);
  await shot(page, 'bigwin-1-pa');
  // ② ホール（バーの上のモニターを見上げる）: 地下2階の大当たりは、地下2階に行ったことがないので場所をぼかす。前の知らせが終わってから順番に出る
  await goTo(0, 4.4, 0, 0.42, 'hall');
  send(win('gbj1:r1:u3', 'mega', 'u3', 'ラーメン大王', 1_200_000_000, 2, 'blackjack', 'gbj1'));
  const banner = ug.locator('.bw-notice[data-bw-id="gbj1:r1:u3"]');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute('data-bw-style', 'banner');
  await expect(banner).toContainText('MEGA WIN');
  await expect(banner).toContainText('¥1,200,000,000');
  await expect(banner).toContainText('どこかの特別な台・ブラックジャック');
  await expect(banner).not.toContainText('地下2階');
  await expect(pa).toHaveCount(0);
  // 同じ大当たりがもう一度届いても、知らせは 1 回だけ
  send(win('gbj1:r1:u3', 'mega', 'u3', 'ラーメン大王', 1_200_000_000, 2, 'blackjack', 'gbj1'));
  await page.waitForTimeout(600);
  await expect(ug.locator('.bw-notice[data-bw-id="gbj1:r1:u3"]')).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.bw.queue.length)).toBe(0);
  // ☰ ボタン・お金と重ならない
  const bb = (await banner.boundingBox())!;
  expect(overlap(bb, (await ug.locator('[data-cm-btn]').boundingBox())!)).toBe(false);
  expect(bb.x).toBeGreaterThanOrEqual(0);
  expect(bb.x + bb.width).toBeLessThanOrEqual(vp.width);
  await page.waitForTimeout(800);
  await shot(page, 'bigwin-2-banner-bar-monitor');
  // ③ 当てた本人: 全画面（台の結果を少し見せてから）。金額が数え上がる。バナーは出さない。タップで閉じる
  send(win('bj2:r10:u1', 'jackpot', 'u1', '大富豪亭', 12_000_000_000, 1));
  const full = ug.locator('[data-bw-full]');
  await expect(full).toBeVisible();
  await expect(full).toHaveAttribute('data-bw-full', 'jackpot');
  await expect(full).toContainText('JACKPOT');
  await expect(full).toContainText('ブラックジャック ¥10,000〜');
  await expect(full.locator('[data-bw-yen]')).toHaveText('¥12,000,000,000');
  await expect(ug.locator('.bw-notice[data-bw-id="bj2:r10:u1"]')).toHaveCount(0);
  const fb = (await full.boundingBox())!;
  expect(fb.width).toBeGreaterThanOrEqual(vp.width - 1);
  expect(fb.height).toBeGreaterThanOrEqual(vp.height - 1);
  await shot(page, 'bigwin-3-winner-full');
  await full.click();
  await expect(full).toHaveCount(0);
  // ④ ☰「最近の大当たり」: 新しい順・本人に印・地下2階はぼかす（地下2階の言葉も出さない）
  const panel = ug.locator('[data-cm-panel]');
  await ug.locator('[data-cm-btn]').click();
  await expect(panel.locator('[data-cm-item]')).toHaveCount(7);
  await panel.locator('[data-cm-item="wins"]').click();
  const rows = panel.locator('[data-cm-win-row]');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toHaveAttribute('data-cm-win-row', 'jackpot');
  await expect(rows.first()).toContainText('あなた');
  await expect(rows.first()).toContainText('¥12,000,000,000');
  await expect(rows.nth(1)).toContainText('どこかの特別な台・ブラックジャック');
  await expect(panel.locator('[data-cm-win-row="jp"]')).toContainText('スロット STANDARD 1番台');
  await expect(panel).not.toContainText('地下2階');
  await expect(panel).toContainText('¥100,000,000 以上の勝ち');
  await shot(page, 'bigwin-4-menu');
  await panel.locator('[data-cm-close]').click();
  await expect(panel).toBeHidden();
  // ⑤ VIP HIGH ROLLER: 金のカード（地下2階に来たので、もう場所はぼかさない）
  await expect(ug.locator('.bw-notice')).toHaveCount(0, { timeout: 15_000 });
  await goTo(2, UG_B2_Z + 34, Math.PI, 0, 'vip');
  send(win('gbj2:r4:u2', 'mega', 'u2', 'ライバル亭', 3_000_000_000, 2, 'blackjack', 'gbj2'));
  const card = ug.locator('.bw-notice[data-bw-style="card"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('VIP HIGH ROLLER');
  await expect(card).toContainText('ライバル亭 様');
  await expect(card).toContainText('¥3,000,000,000');
  await expect(card).toContainText('地下2階 ブラックジャック');
  // 右から滑りこんで、画面の中に収まる（遅い機械では滑りこむ途中を測ることがあるので、収まるまで待つ）
  await expect.poll(async () => { const b = await card.boundingBox(); return b ? b.x + b.width : Infinity; }).toBeLessThanOrEqual(vp.width);
  await page.waitForTimeout(700);
  await shot(page, 'bigwin-5-vip-card');
  // ⑥ 高級カジノ: 北の壁の大型モニターに大きく出し、シャンデリアが光る（バナーとファンファーレ）
  await expect(card).toHaveCount(0, { timeout: 15_000 });
  await goTo(-5, UG_B2_Z + 18, -0.31, 0.21, 'grand');
  send(win('pk3:h12:u3', 'big', 'u3', 'ラーメン大王', 450_000_000, 1, 'holdem', 'pk3'));
  await expect(ug.locator('.bw-notice[data-bw-id="pk3:h12:u3"]')).toHaveAttribute('data-bw-style', 'banner');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.scene.bwGlow)).toBeGreaterThan(0);
  expect(await page.evaluate(() => !!(window as unknown as { __jiro: App }).__jiro.ug!.scene.boards[2].flash)).toBe(true);
  expect((await boardIds(2))[0]).toBe('pk3:h12:u3');
  await page.waitForTimeout(900);
  await shot(page, 'bigwin-6-grand-monitor');
  // ⑦ スロットの JIRO JACKPOT（金額によらず別枠）: 通路では館内放送。モニターと一覧にも
  await expect(ug.locator('.bw-notice')).toHaveCount(0, { timeout: 15_000 });
  await goTo(12, 10, Math.PI / 2, 0, 'corridor');
  const jpAt = Date.now();
  push!({ t: 'jackpot', name: 'ライバル亭', coins: 50_000, machine: 'sl2', at: jpAt });
  const jpPa = ug.locator('.bw-notice[data-bw-style="pa"]');
  await expect(jpPa).toBeVisible();
  await expect(jpPa).toHaveAttribute('data-bw-notice', 'jp');
  await expect(jpPa).toContainText('JIRO JACKPOT ¥');
  await expect(jpPa).toContainText('スロット STANDARD 2番台');
  await expect(ug.locator('.ug-jp-banner')).toHaveCount(0);
  expect((await boardIds(1))[0]).toBe(`jp:sl2:${jpAt}`);
});

test('大当たりの知らせ（統合カジノ G3）: MEGA WIN 以上は地上の市場の画面にも残る。地下2階の台は「特別な台」とぼかす。スロットの JACKPOT は今までどおり', async ({ page }) => {
  const mock = mockMarket(page);
  await mock.install();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  const screen = page.locator('.screen.market');
  await expect(screen.locator('.market-standings .trow.mine')).toBeVisible();
  await expect(screen.locator('[data-jackpot-banner]')).toHaveCount(0);
  const t = mock.now();
  ugJackpotNews(mock.market!, 'ラーメン大王', 2_345_600, t - 3000);
  ugJackpotNews(mock.market!, 'ライバル亭', 1_500_000_000, t - 2000, { k: 'mega', game: 'ブラックジャック', lv: 1 });
  ugJackpotNews(mock.market!, '株式会社とんこつ', 25_000_000_000, t - 1000, { k: 'jackpot', game: 'ブラックジャック', lv: 2 });
  // 市場の画面は、見えるようになったとき（8秒以上たっていれば）読み直す
  await page.waitForTimeout(8300);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const banner = screen.locator('[data-jackpot-banner]');
  await expect(banner).toBeVisible();
  const p = banner.locator('p');
  await expect(p).toHaveCount(3);
  await expect(p.first()).toHaveAttribute('data-jackpot-kind', 'jackpot');
  await expect(p.first()).toContainText('地下の特別な台（ブラックジャック）で 株式会社とんこつ が JACKPOT ¥25,000,000,000');
  await expect(p.nth(1)).toContainText('地下のブラックジャックで ライバル亭 が MEGA WIN ¥1,500,000,000');
  await expect(p.nth(2)).toContainText('地下のスロットで ラーメン大王 が JACKPOT ¥2,345,600');
  await expect(banner).not.toContainText('地下2階');
  await shot(page, 'bigwin-7-market');
});

test('高級カジノの高額台（統合カジノ G4 2026-12-11）: 西に BJ（¥100,000〜・¥1,000,000〜）とポーカー（¥1,000,000/2,000,000）、東の壁にスロット 3 台（1枚 ¥10,000）。スロットは地下2階だけの基金（¥1億から）で、当たると円で出る', async ({ page }) => {
  test.setTimeout(180_000);
  const mock = mockMarket(page);
  await mock.install();
  const coin = UG_GRAND_SLOT_COIN;
  const slRand = (n: number) => n - 1;
  const sl = slotNewMachine('gsl1', 'standard', Date.now(), slRand, coin);
  const jp2 = slotNewJackpot(coin);
  let slNow = Date.now();
  let push: ((m: unknown) => void) | null = null;
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
      }
      if (m.t === 'table' && m.table === 'gsl1') {
        const o = m as unknown as { rid: string; op: { k: string; amount?: number; action?: { k: string; reel?: number; press?: number; mult?: number } } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        const send = () => ws.send(JSON.stringify({ t: 'table', view: slotView(sl, jp2, 'u1') }));
        if (o.op.k === 'sit') {
          // 本物のサーバーと同じく ¥10,000 単位で買う
          if ((o.op.amount ?? 0) % coin !== 0) return res({ ok: false, reason: '¥10,000 単位' });
          const r = casinoMoney(mock.market!, 'u1', -(o.op.amount ?? 0), `slot:buy:${o.rid}`, 'スロット: コインを買う', mock.now());
          if (!r.ok) return res({ ok: false, reason: r.reason });
          slotSit(sl, 'u1', '大富豪亭', (o.op.amount ?? 0) / coin, slNow);
          res({ ok: true, seat: 0, money: r.money });
          send();
        } else if (o.op.k === 'slot' && o.op.action?.k === 'spin') {
          slNow += SLOT.waitMs;
          const r = slotSpin(sl, jp2, slNow, slRand, o.op.action.mult ?? 1);
          res(r.ok ? { ok: true } : { ok: false, reason: r.reason });
          send();
        } else if (o.op.k === 'slot' && o.op.action?.k === 'stop') {
          const r = slotStop(sl, o.op.action.reel!, o.op.action.press!, slNow + 500);
          res(r.ok ? { ok: true } : { ok: false, reason: r.reason });
          send();
        } else if (o.op.k === 'leave') {
          const coins = slotLeave(sl, slNow);
          const r = casinoMoney(mock.market!, 'u1', coins * coin, `slot:cash:${o.rid}`, 'スロット: 精算', mock.now());
          if (r.ok) ws.send(JSON.stringify({ t: 'money', money: r.money }));
          res({ ok: true });
          send();
        }
        return;
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  // 会社のお金を 3億円に（所持金はサーバーが知らせる）
  const c = () => playerCompany(mock.market!, 'u1')!;
  c().state.money = 300_000_000;
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥300,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const B2 = UG_B2_Z;
  const card = ug.locator('.ug-card');
  // 入口から西の列（BJ 2 台・ポーカー）を見渡す
  await goTo(-2.5, B2 + 6.2, -0.72, -0.06);
  await expect(ug).toHaveAttribute('data-ug-level', 'grand');
  // 地下2階を歩く間は「弦＋ジャズ」の GRAND CASINO（オーナーの判断 2026-12-11）
  await expectBgm(ug, 'grand');
  await shot(page, 'g4-1-west');
  // BJ ¥100,000〜（緑のフェルト）: 席の側から
  const gbj1 = UG_MAP.tables.find((t) => t.id === 'gbj1')!;
  await goTo(gbj1.seats[1]!.x + 1.15, gbj1.pos.z - 0.2, -Math.PI / 2, -0.42);
  await expect(card).toContainText('ブラックジャック ¥100,000〜');
  await expect(card).toContainText('高級カジノのディーラー');
  await shot(page, 'g4-2-bj1');
  // BJ ¥1,000,000〜（赤のフェルト）
  const gbj2 = UG_MAP.tables.find((t) => t.id === 'gbj2')!;
  await goTo(gbj2.seats[1]!.x + 1.15, gbj2.pos.z + 0.2, -Math.PI / 2, -0.42);
  await expect(card).toContainText('ブラックジャック ¥1,000,000〜');
  await shot(page, 'g4-3-bj2');
  // ポーカー ¥1,000,000/2,000,000（紺のフェルト）
  const gpk1 = UG_MAP.tables.find((t) => t.id === 'gpk1')!;
  await goTo(gpk1.pos.x + 2.4, gpk1.pos.z + 0.2, -Math.PI / 2, -0.38);
  await expect(card).toContainText('ポーカー ¥1,000,000/2,000,000');
  await shot(page, 'g4-4-poker');
  // 西の壁の絵・南の壁（入口の両側）の絵
  await goTo(-6.5, B2 + 16.4, -Math.PI / 2, 0.12);
  await shot(page, 'g4-5-west-wall');
  await goTo(-4, B2 + 13, Math.PI + 0.35, 0.08);
  await shot(page, 'g4-6-south-wall');
  // 東の壁のスロット 3 台と、地下2階だけの基金の表示
  await goTo(9.6, B2 + 10, Math.PI / 2, 0.16);
  await shot(page, 'g4-7-slots');
  // スロット GRAND 1番台に座る: 1枚 ¥10,000・最低 ¥1,000,000
  const gsl1 = UG_MAP.tables.find((t) => t.id === 'gsl1')!;
  await goTo(gsl1.seats[0]!.x - 0.4, gsl1.seats[0]!.z, Math.PI / 2, -0.15);
  await expect(card).toContainText(gsl1.name);
  await expect(card).toContainText('¥10,000');
  await expect(card).toContainText('この階だけのジャックポットあり');
  await shot(page, 'g4-8-slot-card');
  const before = c().state.money;
  await ug.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('.modal').last();
  await expect(dlg).toContainText('1枚 = ¥10,000');
  await expect(dlg).toContainText('最低 ¥1,000,000');
  await expect(dlg.locator('[data-slot-amount]')).toHaveValue('5000000');
  await dlg.locator('[data-slot-buy-ok]').click();
  const slp = page.locator('[data-slot-panel]');
  await expect(slp).toBeVisible();
  // 座ったら今までどおりスロットの曲
  await expectBgm(ug, 'slot');
  expect(c().state.money).toBe(before - 5_000_000);
  await expect(slp.locator('[data-slot-credit]')).toHaveText('500');
  await expect(slp.locator('[data-slot-jp]')).toContainText('JIRO GRAND JACKPOT');
  await expect(slp.locator('[data-slot-jp]')).toContainText('¥100,000,000');
  await expect(slp.locator('.slx-title')).toContainText('GRAND STANDARD');
  await expect(slp.locator('.slx-title')).toContainText('1ゲーム 10枚（¥100,000）');
  await slp.locator('[data-slot-bet]').click();
  await slp.locator('[data-slot-lever]').click();
  await expect(slp.locator('[data-slot-credit]')).toHaveText('490');
  for (const r of [0, 1, 2]) {
    await expect(slp.locator(`[data-slot-stop="${r}"]`)).toBeEnabled();
    await slp.locator(`[data-slot-stop="${r}"]`).click();
  }
  await expect.poll(() => sl.spin).toBeNull();
  await shot(page, 'g4-9-slot-play');
  // 地下2階の基金が当たった（1億円 = 10,000枚）: 円で数え上がる
  slotAddCoins(sl, 10_000, slNow);
  push!({ t: 'table', view: slotView(sl, jp2, 'u1') });
  push!({ t: 'jackpot', name: '大富豪亭', coins: 10_000, machine: 'gsl1', at: Date.now(), yen: 100_000_000 });
  await expect(slp.locator('.slx-jp-amount')).toHaveText('¥100,000,000', { timeout: 15_000 });
  await expect(slp.locator('[data-slot-jp-payout]')).toContainText('+10,000枚');
  await shot(page, 'g4-10-slot-jackpot');
  await page.waitForTimeout(11_500);
  const credits = sl.seat!.credits;
  await slp.locator('[data-slot-leave]').click();
  await expect(slp).toHaveCount(0);
  expect(c().state.money).toBe(before - 5_000_000 + credits * coin);
  await expectBgm(ug, 'grand');
});

test('ルーレット（統合カジノ G5 2026-12-11）: 高級カジノの手前の西の台。盤にチップを置いて「賭ける」で1回だけ送り、ほかの人の賭けも見え、玉が回って出た数字のポケットに止まり、配当が会社のお金に入る。最低額の決まりはその場で知らせ、リピートで前の賭けをもう一度置ける', async ({ page }) => {
  test.setTimeout(420_000);
  const mock = mockMarket(page);
  await mock.install();
  const t = rlNewTable('grl1', 1_000_000);
  // 出る数字は 17（黒）に決めておく（本物はサーバーの乱数）
  const rand = (n: number) => (n === 37 ? 17 : 0);
  const sent: { k: string; bets?: RlBets }[] = [];
  let push: ((m: unknown) => void) | null = null;
  const view = () => push?.({ t: 'table', view: rlView(t) });
  const c = () => playerCompany(mock.market!, 'u1')!;
  const payAll = () => {
    const keys: string[] = [];
    for (const m of t.payouts) {
      if (m.pid === 'u1') casinoMoney(mock.market!, 'u1', m.amount, m.key, m.memo, mock.now());
      keys.push(m.key);
    }
    rlPayoutsDone(t, keys);
    push?.({ t: 'money', money: c().state.money });
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'table' && m.table === 'grl1') {
        const o = m as unknown as { rid: string; op: { k: string; action?: { k: string; bets?: RlBets } } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        if (o.op.k === 'sit') {
          const r = rlSit(t, 'u1', '大富豪亭');
          if ('error' in r) return res({ ok: false, reason: r.error });
          rlTick(t, Date.now(), rand);
          res({ ok: true, seat: r.seat });
          view();
        } else if (o.op.k === 'roulette') {
          sent.push({ k: o.op.action!.k, bets: o.op.action!.bets });
          if (o.op.action!.k === 'bet') {
            const bets = o.op.action!.bets!;
            const problem = rlBetProblem(t, 'u1', bets);
            if (problem) return res({ ok: false, reason: problem });
            const r = casinoMoney(mock.market!, 'u1', -rlBetsTotal(bets), `rl:bet:${o.rid}`, 'ルーレット: 賭け', mock.now());
            if (!r.ok) return res({ ok: false, reason: r.reason });
            rlPlaceBets(t, 'u1', bets, Date.now());
            res({ ok: true, money: r.money });
            view();
          } else {
            rlClearBets(t, 'u1', o.rid);
            payAll();
            res({ ok: true });
            view();
          }
        } else if (o.op.k === 'leave') {
          rlStand(t, 'u1', o.rid);
          payAll();
          res({ ok: true });
          view();
        }
        return;
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  c().state.money = 500_000_000;
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥500,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const B2 = UG_B2_Z;
  const grl1 = UG_MAP.tables.find((x) => x.id === 'grl1')!;
  expect(grl1.pos).toEqual({ x: -4.5, z: B2 + 9.5 });
  // 入口の方から台を見る（手前の西。赤い通路の西）
  await goTo(-1.2, B2 + 6.4, -0.95, -0.2);
  await shot(page, 'g5-1-table-far');
  // 席の側から: 台の案内
  await goTo(grl1.pos.x + 2.1, grl1.pos.z + 0.2, -Math.PI / 2 + 0.25, -0.5);
  const card = ug.locator('.ug-card');
  await expect(card).toContainText('ルーレット ¥1,000,000〜');
  await expect(card).toContainText('ヨーロピアン');
  await expect(card).toContainText('1 か所 ¥100,000〜');
  await shot(page, 'g5-2-table-near');
  // ほかの人（ラーメン大王）が先に座って賭けている
  rlSit(t, 'u2', 'ラーメン大王');
  rlTick(t, Date.now(), rand);
  rlPlaceBets(t, 'u2', { red: 3_000_000, '16-17-19-20': 500_000, '31': 500_000 }, Date.now() + 60_000);
  // 締め切りは u1 が来るまで延ばしておく（試験の都合。最初の賭けから 20 秒）
  t.deadline = Date.now() + 120_000;
  view();
  // 座る: 決まりの説明を確かめて座る
  await goTo(grl1.seats[1]!.x + 0.35, grl1.seats[1]!.z, -Math.PI / 2, -0.45);
  await ug.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('.modal').last();
  await expect(dlg).toContainText('ヨーロピアン');
  await expect(dlg).toContainText('1 か所 ¥100,000 から');
  await expect(dlg).toContainText('1目36倍');
  await dlg.getByRole('button', { name: '座る' }).click();
  const rl = page.locator('[data-rl]');
  await expect(rl).toBeVisible();
  const board = rl.locator('[data-rl-board]');
  await expect(rl.locator('[data-rl-min]')).toHaveText('最低 ¥100万');
  await expect(rl.locator('[data-rl-seat]')).toHaveCount(2);
  // 座るとルーレット専用の曲（タンゴ）に変わる。賭けている間はふつうの強さ
  await expectBgm(ug, 'roulette');
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  // ほかの人のチップ（席の色）が盤に見える
  await expect(board.locator('.rlx-chip.other')).toHaveCount(3);
  // 外側に ¥10万は置けるが、送れない（外側は 1 か所 ¥100万から）
  await rl.locator('[data-rl-chip="0"]').click();
  await board.locator('[data-rl-spot="red"]').click();
  await expect(rl.locator('[data-rl-note]')).toHaveText('赤は ¥1,000,000 からです');
  await expect(rl.locator('[data-rl-bet]')).toBeDisabled();
  await rl.locator('[data-rl-undo]').click();
  // 1 目（17）¥100万・2 目（17-20）¥50万・赤 ¥100万・0-1-2-3 ¥10万
  await rl.locator('[data-rl-chip="2"]').click();
  await board.locator('[data-rl-spot="17"]').click();
  await rl.locator('[data-rl-chip="1"]').click();
  await board.locator('[data-rl-spot="17-20"]').click();
  await rl.locator('[data-rl-chip="2"]').click();
  await board.locator('[data-rl-spot="red"]').click();
  await rl.locator('[data-rl-chip="0"]').click();
  await board.locator('[data-rl-spot="0-1-2-3"]').click();
  await expect(board.locator('.rlx-chip.mine.draft')).toHaveCount(4);
  await expect(rl.locator('[data-rl-bet]')).toHaveText('賭ける ¥260万');
  await expect(rl.locator('[data-rl-bet]')).toBeEnabled();
  // まだ送っていない（通信は 0 回）
  expect(sent).toHaveLength(0);
  await shot(page, 'g5-3-betting');
  const before = c().state.money;
  await rl.locator('[data-rl-bet]').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ k: 'bet', bets: { '17': 1_000_000, '17-20': 500_000, red: 1_000_000, '0-1-2-3': 100_000 } });
  await expect.poll(() => c().state.money).toBe(before - 2_600_000);
  await expect(board.locator('.rlx-chip.mine.draft')).toHaveCount(0);
  await expect(board.locator('.rlx-chip.mine')).toHaveCount(4);
  // 全員が賭けたので締め切って回す（サーバーの次の時を進める）
  rlTick(t, Date.now(), rand);
  expect(t.phase).toBe('spinning');
  view();
  await expect(rl.locator('[data-rl-phase]')).toHaveText('ノーモアベット');
  await expect(rl.locator('[data-rl-panel]')).toHaveClass(/mini/);
  // 玉が回っている間は曲が盛り上がる
  await expect(ug).toHaveAttribute('data-bgm-energy', '1');
  await page.waitForTimeout(3000);
  await shot(page, 'g5-4-spinning');
  // 玉が止まると出た数字を大きく出す（BALL_T.settle = 8.4 秒）
  await expect(rl.locator('[data-rl-result]')).toHaveAttribute('data-rl-result', '17', { timeout: 12_000 });
  await expect(rl.locator('[data-rl-result]')).toContainText('黒');
  // 玉が止まると曲はふつうに戻る
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  await page.waitForTimeout(1500);
  await shot(page, 'g5-5-result');
  // 精算（回し始めて 10 秒）
  await page.waitForTimeout(Math.max(0, t.deadline - Date.now()) + 50);
  rlTick(t, Date.now(), rand);
  expect(t.phase).toBe('settle');
  payAll();
  view();
  // 17: 36 × 100万 + 17-20: 18 × 50万 = 4,500万（賭けた 260万を含む）
  await expect.poll(() => c().state.money).toBe(before - 2_600_000 + 45_000_000);
  await expect(rl.locator('.rlx-seat.mine [data-rl-net]')).toHaveText('+¥4,240万');
  await expect(board.locator('[data-rl-spot="17"]')).toHaveClass(/win/);
  await expect(board.locator('.rlx-chip.mine.hit')).toHaveCount(2);
  await expect(board.locator('.rlx-chip.mine.lost')).toHaveCount(2);
  await expect(rl.locator('[data-rl-log]')).toContainText('大富豪亭: +¥42,400,000');
  await expect(rl.locator('[data-rl-hist] .rlx-pill.last')).toHaveText('17');
  await page.waitForTimeout(800);
  await shot(page, 'g5-6-settle');
  // 次の勝負: リピートで前の賭けを置き直せる（まだ送らない）
  t.deadline = Date.now() - 1;
  rlTick(t, Date.now(), rand);
  expect(t.phase).toBe('betting');
  view();
  await expect(rl.locator('[data-rl-phase]')).toHaveText('賭けてください');
  await expect(rl.locator('[data-rl-repeat]')).toBeEnabled();
  await rl.locator('[data-rl-repeat]').click();
  await expect(rl.locator('[data-rl-bet]')).toHaveText('賭ける ¥260万');
  await rl.locator('[data-rl-clear]').click();
  await expect(rl.locator('[data-rl-bet]')).toHaveText('賭ける');
  expect(sent).toHaveLength(1);
  // 席を立つ
  await rl.locator('[data-rl-leave]').click();
  await expect(rl).toHaveCount(0);
  expect(t.seats.some((x) => x?.pid === 'u1')).toBe(false);
  // 立つとフロアの曲に戻る
  await expectBgm(ug, 'grand');
  expect(RL.spinMs).toBe(10_000);
});

test('バカラ（統合カジノ G6 2026-12-12）: 高級カジノの手前の東の台。プレイヤーとバンカーの両方には置けず、バンカーとタイに置いて「賭ける」で1回だけ送る。賭けた側（バンカー）のカードは自分の画面で絞り、プレイヤーの側はディーラーがめくる。3 枚目も絞って、配当（1.95倍）が会社のお金に入り、罫線が 1 つ伸びる', async ({ page }) => {
  test.setTimeout(420_000);
  const mock = mockMarket(page);
  await mock.install();
  let seed = 7;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const t = bcNewTable('gbc1', 1_000_000, rand);
  // このシューのこれまでの罫線（40 勝負。試験の都合で並べておく）
  const past: BcResult[] = [];
  const seq = 'BBPBTPPPBBBBPBPPBTBBPPBPBBBPPPPBBPBTPBBP';
  for (const w of seq) past.push({ w: w as 'B' | 'P' | 'T', p: w === 'P' ? 8 : 4, b: w === 'B' ? 7 : w === 'T' ? 4 : 2 });
  t.roads = bcEncodeRoad(past);
  const sent: { k: string; bets?: BcBets; stage?: number }[] = [];
  let push: ((m: unknown) => void) | null = null;
  const view = () => push?.({ t: 'table', view: bcView(t) });
  const c = () => playerCompany(mock.market!, 'u1')!;
  const payAll = () => {
    const keys: string[] = [];
    for (const m of t.payouts) {
      if (m.pid === 'u1') casinoMoney(mock.market!, 'u1', m.amount, m.key, m.memo, mock.now());
      keys.push(m.key);
    }
    bcPayoutsDone(t, keys);
    push?.({ t: 'money', money: c().state.money });
  };
  // 次に配る札を決めておく（シューの末尾から P・B・P・B・P の 3 枚目・B の 3 枚目の順に引く）
  const stack = (...cards: number[]) => t.shoe.push(...[...cards].reverse());
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'table' && m.table === 'gbc1') {
        const o = m as unknown as { rid: string; op: { k: string; action?: { k: string; bets?: BcBets; stage?: number } } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        if (o.op.k === 'sit') {
          const r = bcSit(t, 'u1', '大富豪亭');
          if ('error' in r) return res({ ok: false, reason: r.error });
          res({ ok: true, seat: r.seat });
          view();
        } else if (o.op.k === 'baccarat') {
          const a = o.op.action!;
          sent.push({ k: a.k, bets: a.bets, stage: a.stage });
          if (a.k === 'bet') {
            const problem = bcBetProblem(t, 'u1', a.bets!);
            if (problem) return res({ ok: false, reason: problem });
            const r = casinoMoney(mock.market!, 'u1', -bcBetsTotal(a.bets!), `bc:bet:${o.rid}`, 'バカラ: 賭け', mock.now());
            if (!r.ok) return res({ ok: false, reason: r.reason });
            bcPlaceBets(t, 'u1', a.bets!, Date.now());
            res({ ok: true, money: r.money });
            view();
          } else if (a.k === 'open') {
            bcOpen(t, 'u1', a.stage!);
            res({ ok: true });
            view();
          } else {
            bcClearBets(t, 'u1', o.rid);
            payAll();
            res({ ok: true });
            view();
          }
        } else if (o.op.k === 'leave') {
          bcStand(t, 'u1', o.rid);
          payAll();
          res({ ok: true });
          view();
        }
        return;
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  c().state.money = 500_000_000;
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥500,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const B2 = UG_B2_Z;
  const gbc1 = UG_MAP.tables.find((x) => x.id === 'gbc1')!;
  expect(gbc1.pos).toEqual({ x: 4.5, z: B2 + 9.5 });
  // 入口の方から台を見る（手前の東。赤い通路の東）
  await goTo(1.2, B2 + 6.4, 0.95, -0.2);
  await shot(page, 'g6-1-table-far');
  // ほかの人（ラーメン大王）が先に座ってプレイヤーに賭け、勝負が進む（座っていない人にも台の札と電光掲示板が見える）
  bcSit(t, 'u2', 'ラーメン大王');
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('betting');
  bcPlaceBets(t, 'u2', { player: 3_000_000 }, Date.now());
  // プレイヤー 9♥・K♠（9 のナチュラル）、バンカー 5♦・2♣（7）
  stack(13 + 8, 26 + 4, 12, 39 + 1);
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('deal');
  view();
  await page.waitForTimeout(500);
  t.deadline = Date.now() - 1;
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('settle');
  expect(t.winner).toBe('P');
  bcPayoutsDone(t, t.payouts.map((p) => p.key));
  view();
  // 台の手前（席の側）から: 札と電光掲示板と台の案内
  await goTo(gbc1.pos.x - 2.3, gbc1.pos.z + 0.15, Math.PI / 2 + 0.1, -0.42);
  const card = ug.locator('.ug-card');
  await expect(card).toContainText('バカラ ¥1,000,000〜');
  await expect(card).toContainText('8 デッキ');
  await expect(card).toContainText('タイは ¥100,000〜');
  await shot(page, 'g6-2-table-near');
  // 羅紗の上の札（プレイヤーは左・バンカーは右。座っていない人にも見える）
  await goTo(gbc1.pos.x - 0.95, gbc1.pos.z, Math.PI / 2, -0.95);
  await shot(page, 'g6-2b-table-cards');
  // 次の勝負へ（u2 はそのまま座って賭けを待つ）。締め切りは u1 が来るまで延ばしておく（試験の都合）
  t.deadline = Date.now() - 1;
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('betting');
  bcPlaceBets(t, 'u2', { player: 3_000_000 }, Date.now());
  t.deadline = Date.now() + 120_000;
  view();
  // 座る: 決まりの説明を確かめて座る
  await goTo(gbc1.seats[1]!.x - 0.35, gbc1.seats[1]!.z, Math.PI / 2, -0.45);
  await ug.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('.modal').last();
  await expect(dlg).toContainText('8 デッキのバカラ');
  await expect(dlg).toContainText('タイは ¥100,000 から');
  await expect(dlg).toContainText('バンカー1.95倍');
  await dlg.getByRole('button', { name: '座る' }).click();
  const bc = page.locator('[data-bc]');
  await expect(bc).toBeVisible();
  await expect(bc.locator('[data-bc-min]')).toHaveText('最低 ¥100万');
  await expect(bc.locator('[data-bc-seat]')).toHaveCount(2);
  // 座っている間はバカラ専用のボサノバ（絞るまではふだんの版）
  await expectBgm(ug, 'baccarat');
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  // 罫線: これまでの 41 勝負（B・P・T の数）と次の予測
  await expect(bc.locator('[data-bc-counts]')).toContainText('#41');
  await expect(bc.locator('[data-bc-pred]')).toHaveCount(2);
  // ほかの人のチップ（プレイヤー）が見える
  await expect(bc.locator('.bcx-chip.other')).toHaveCount(1);
  // タイだけなら ¥10万から置ける。プレイヤーとバンカーの両方には置けない（置く前に止める）
  await bc.locator('[data-bc-chip="2"]').click();
  await bc.locator('[data-bc-spot="banker"]').click();
  await bc.locator('[data-bc-spot="banker"]').click();
  await bc.locator('[data-bc-spot="player"]').click();
  await expect(bc.locator('[data-bc-note]')).toHaveText('プレイヤーとバンカーの両方には賭けられません');
  await bc.locator('[data-bc-chip="0"]').click();
  await bc.locator('[data-bc-spot="tie"]').click();
  await expect(bc.locator('.bcx-chip.mine.draft')).toHaveCount(2);
  await expect(bc.locator('[data-bc-bet]')).toHaveText('賭ける ¥210万');
  // まだ送っていない（通信は 0 回）
  expect(sent).toHaveLength(0);
  await shot(page, 'g6-3-betting');
  const before = c().state.money;
  // プレイヤー 2♠・3♥（5）→ 3 枚目 7♠（2）。バンカー K♦・6♣（6）→ プレイヤーの 3 枚目が 7 なので引く → 3♦（9）。バンカーの勝ち
  stack(1, 26 + 12, 13 + 2, 39 + 5, 6, 26 + 2);
  await bc.locator('[data-bc-bet]').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ k: 'bet', bets: { banker: 2_000_000, tie: 100_000 } });
  await expect.poll(() => c().state.money).toBe(before - 2_100_000);
  // 全員が賭けたので締め切って配る
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('deal');
  expect(t.player).toEqual([1, 15, 6]);
  expect(t.banker).toEqual([38, 44, 28]);
  // 絞りの時間は試験の都合で長くしておく（画面写真に時間がかかるため。本物は 3 秒 + 10 秒）
  t.deadline = Date.now() + 90_000;
  view();
  await expect(bc.locator('[data-bc-phase]')).toHaveText('配っています');
  await page.waitForTimeout(1200);
  await shot(page, 'g6-4-dealing');
  // プレイヤーの側はディーラーがめくる。バンカーの側（賭けた側）は自分で絞る
  const sq = bc.locator('[data-bc-squeeze]');
  await expect(sq).toBeVisible({ timeout: 6000 });
  await expect(sq).toHaveAttribute('data-bc-squeeze', 'b0,b1');
  await expect(bc.locator('[data-bc-card="p0"]')).toHaveAttribute('data-bc-up', '1');
  await expect(bc.locator('[data-bc-card="p1"]')).toHaveAttribute('data-bc-up', '15');
  await expect(bc.locator('[data-bc-card="b0"]')).toHaveAttribute('data-bc-up', '');
  // 絞っている間は曲が盛り上がる
  await expect(ug).toHaveAttribute('data-bgm-energy', '1');
  // 1 枚目: 端をつまんで少しだけめくって離すと戻る。深くめくって離すと開く
  const rect = async (id: string) => {
    const cv = sq.locator('[data-bc-squeeze-canvas]');
    await expect(cv).toHaveAttribute('data-bc-rects', new RegExp(`${id}:`));
    const b = (await cv.boundingBox())!;
    const m = new RegExp(`${id}:(-?\\d+),(-?\\d+),(\\d+),(\\d+)`).exec((await cv.getAttribute('data-bc-rects'))!)!;
    return { left: b.x, top: b.y, box: { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) } };
  };
  const r0 = await rect('b0');
  expect(r0.box).not.toBeNull();
  const bx = r0.left + r0.box!.x;
  const by = r0.top + r0.box!.y;
  const peel = async (from: [number, number], to: [number, number], steps: number) => {
    await page.mouse.move(from[0], from[1]);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
      await page.waitForTimeout(16);
    }
  };
  // 右下の角から左上へ（半分まで）
  await peel([bx + r0.box!.w - 3, by + r0.box!.h - 3], [bx + r0.box!.w * 0.55, by + r0.box!.h * 0.62], 14);
  await shot(page, 'g6-5-squeeze-peel');
  await page.mouse.move(bx + r0.box!.w * 0.02, by + r0.box!.h * 0.04, { steps: 8 });
  await page.mouse.up();
  await expect(bc.locator('[data-bc-card="b0"]')).toHaveAttribute('data-bc-up', '38');
  // 2 枚目は押すと開く
  const r1 = await rect('b1');
  await page.mouse.click(r1.left + r1.box!.x + r1.box!.w / 2, r1.top + r1.box!.y + r1.box!.h / 2);
  await expect(bc.locator('[data-bc-card="b1"]')).toHaveAttribute('data-bc-up', '44');
  // 開け終わると合計（バンカー 6）を大きく出す
  await expect(sq.locator('[data-bc-sq-total]')).toContainText('6');
  await shot(page, 'g6-6-squeeze-open');
  // 少しして閉じ、開けた合図を 1 回だけ送る
  await expect(sq).toBeHidden({ timeout: 4000 });
  await expect.poll(() => sent.filter((x) => x.k === 'open')).toEqual([{ k: 'open', stage: 1, bets: undefined }]);
  expect(t.seats[t.seats.findIndex((s) => s?.pid === 'u1')]!.opened).toBe(1);
  await expect(bc.locator('[data-bc-total="player"]')).toHaveText('5');
  await expect(bc.locator('[data-bc-total="banker"]')).toHaveText('6');
  // ラーメン大王も開けたので 3 枚目へ（サーバーの次の時を進める）
  bcOpen(t, 'u2', 1);
  await page.waitForTimeout(Math.max(0, t.stageAt + BC.dealMs - Date.now()) + 20);
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('third');
  t.deadline = Date.now() + 60_000;
  view();
  await expect(bc.locator('[data-bc-phase]')).toHaveText('3 枚目');
  // プレイヤーの 3 枚目はディーラーがめくり、バンカーの 3 枚目は自分で絞る
  await expect(bc.locator('[data-bc-card="p2"]')).toHaveAttribute('data-bc-up', '6', { timeout: 5000 });
  await expect(sq).toBeVisible({ timeout: 5000 });
  await expect(sq).toHaveAttribute('data-bc-squeeze', 'b2');
  await page.waitForTimeout(300);
  await shot(page, 'g6-7-third-squeeze');
  await sq.locator('[data-bc-open-all]').click();
  await expect(bc.locator('[data-bc-card="b2"]')).toHaveAttribute('data-bc-up', '28');
  await expect(sq).toBeHidden({ timeout: 4000 });
  await expect.poll(() => sent.filter((x) => x.k === 'open').length).toBe(2);
  expect(sent.filter((x) => x.k === 'open')[1]!.stage).toBe(2);
  // 全員が開けたので精算
  bcOpen(t, 'u2', 2);
  await page.waitForTimeout(Math.max(0, t.stageAt + BC.thirdDealMs - Date.now()) + 20);
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('settle');
  expect(t.winner).toBe('B');
  payAll();
  view();
  await expect(bc.locator('[data-bc-result]')).toHaveAttribute('data-bc-result', 'B');
  await expect(bc.locator('[data-bc-result]')).toContainText('プレイヤー 2 対 バンカー 9');
  // バンカー 200万 × 1.95 = 390万（タイの 10万ははずれ）
  await expect.poll(() => c().state.money).toBe(before - 2_100_000 + 3_900_000);
  await expect(bc.locator('.bcx-seat.mine [data-bc-net]')).toHaveText('+¥180万');
  await expect(bc.locator('[data-bc-log]')).toContainText('大富豪亭: +¥1,800,000');
  await expect(bc.locator('[data-bc-spot="banker"]')).toHaveClass(/win/);
  // 開いたら曲はふだんの版に戻る（主和音で落ち着かせてから）
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  // 罫線が 1 つ伸びる
  await expect(bc.locator('[data-bc-counts]')).toContainText('#42');
  await page.waitForTimeout(900);
  await shot(page, 'g6-8-settle');
  // 縦長の画面（罫線が上・羅紗が下）でも重ならない
  const portraitShot = async (name: string) => {
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.height, height: vp.width });
    await page.waitForTimeout(700);
    await shot(page, name);
    await page.setViewportSize(vp);
    await page.waitForTimeout(300);
  };
  await portraitShot('g6-9-settle-portrait');
  // 次の勝負: リピートで前の賭けを置き直せる（まだ送らない）
  t.deadline = Date.now() - 1;
  bcTick(t, Date.now(), rand);
  expect(t.phase).toBe('betting');
  view();
  await expect(bc.locator('[data-bc-phase]')).toHaveText('賭けてください');
  await bc.locator('[data-bc-repeat]').click();
  await expect(bc.locator('[data-bc-bet]')).toHaveText('賭ける ¥210万');
  await portraitShot('g6-10-betting-portrait');
  await bc.locator('[data-bc-clear]').click();
  await expect(bc.locator('[data-bc-bet]')).toHaveText('賭ける');
  expect(sent.filter((x) => x.k === 'bet')).toHaveLength(1);
  // 席を立つ
  await bc.locator('[data-bc-leave]').click();
  await expect(bc).toHaveCount(0);
  expect(t.seats.some((x) => x?.pid === 'u1')).toBe(false);
  await expectBgm(ug, 'grand');
});

test('シックボー（統合カジノ G7 2026-12-15）: 中央 2 段目の西の台。盤にチップを置いて「賭ける」で1回だけ送り、ほかの人の賭けも見え、ガラスのドームの電動シェーカーでサイコロが跳ねて出目に止まり、当たりの所が光り、配当が会社のお金に入る。部屋を歩く人にもシェーカーが見える', async ({ page }) => {
  test.setTimeout(420_000);
  const mock = mockMarket(page);
  await mock.install();
  const t = sbNewTable('gsb1', 1_000_000);
  // 出目は 2・5・5（大・偶数・合計 12・5 のペア）に決めておく（本物はサーバーの乱数）
  const forced = [2, 5, 5];
  let k = 0;
  const rand = (n: number) => (n === 6 ? forced[k++ % 3]! - 1 : 0);
  const sent: { k: string; bets?: SbBets }[] = [];
  let push: ((m: unknown) => void) | null = null;
  const view = () => push?.({ t: 'table', view: sbView(t) });
  const c = () => playerCompany(mock.market!, 'u1')!;
  const payAll = () => {
    const keys: string[] = [];
    for (const m of t.payouts) {
      if (m.pid === 'u1') casinoMoney(mock.market!, 'u1', m.amount, m.key, m.memo, mock.now());
      keys.push(m.key);
    }
    sbPayoutsDone(t, keys);
    push?.({ t: 'money', money: c().state.money });
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'table' && m.table === 'gsb1') {
        const o = m as unknown as { rid: string; op: { k: string; action?: { k: string; bets?: SbBets } } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        if (o.op.k === 'sit') {
          const r = sbSit(t, 'u1', '大富豪亭');
          if ('error' in r) return res({ ok: false, reason: r.error });
          sbTick(t, Date.now(), rand);
          res({ ok: true, seat: r.seat });
          view();
        } else if (o.op.k === 'sicbo') {
          sent.push({ k: o.op.action!.k, bets: o.op.action!.bets });
          if (o.op.action!.k === 'bet') {
            const bets = o.op.action!.bets!;
            const problem = sbBetProblem(t, 'u1', bets);
            if (problem) return res({ ok: false, reason: problem });
            const r = casinoMoney(mock.market!, 'u1', -sbBetsTotal(bets), `sb:bet:${o.rid}`, 'シックボー: 賭け', mock.now());
            if (!r.ok) return res({ ok: false, reason: r.reason });
            sbPlaceBets(t, 'u1', bets, Date.now());
            res({ ok: true, money: r.money });
            view();
          } else {
            sbClearBets(t, 'u1', o.rid);
            payAll();
            res({ ok: true });
            view();
          }
        } else if (o.op.k === 'leave') {
          sbStand(t, 'u1', o.rid);
          payAll();
          res({ ok: true });
          view();
        }
        return;
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  c().state.money = 500_000_000;
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥500,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const B2 = UG_B2_Z;
  const gsb1 = UG_MAP.tables.find((x) => x.id === 'gsb1')!;
  expect(gsb1.pos).toEqual({ x: -4.5, z: B2 + 16.5 });
  // 中央の通路から台を見る（2 段目の西）
  await goTo(-0.6, B2 + 13.2, -0.75, -0.2);
  await shot(page, 'g7-1-table-far');
  // ほかの人（ラーメン大王）が先に座って賭け、締め切って振る。歩いている人にもドームの中でサイコロが跳ねるのが見える
  sbSit(t, 'u2', 'ラーメン大王');
  sbTick(t, Date.now(), rand);
  sbPlaceBets(t, 'u2', { big: 3_000_000, t15: 1_000_000, c25: 1_000_000, tr5: 1_000_000 }, Date.now());
  view();
  await goTo(gsb1.pos.x + 1.9, gsb1.pos.z + 0.15, -Math.PI / 2 + 0.2, -0.55);
  const card = ug.locator('.ug-card');
  await expect(card).toContainText('シックボー ¥1,000,000〜');
  await expect(card).toContainText('3 つのサイコロ');
  await shot(page, 'g7-2-table-near');
  sbTick(t, Date.now(), rand);
  expect(t.phase).toBe('rolling');
  view();
  await page.waitForTimeout(1300);
  await shot(page, 'g7-3-room-shaking');
  // 止まると部屋の台の羅紗も当たりの所が光る（最長 4.2 秒）
  await page.waitForTimeout(3500);
  await shot(page, 'g7-4-room-lit');
  await page.waitForTimeout(Math.max(0, t.deadline - Date.now()) + 50);
  sbTick(t, Date.now(), rand);
  expect(t.phase).toBe('settle');
  expect(t.history[0]).toEqual([2, 5, 5]);
  payAll();
  t.deadline = Date.now() - 1;
  sbTick(t, Date.now(), rand);
  expect(t.phase).toBe('betting');
  // ラーメン大王がまた賭ける（締め切りは u1 が来るまで延ばしておく。試験の都合）
  sbPlaceBets(t, 'u2', { big: 3_000_000, t15: 1_000_000, c25: 1_000_000, tr5: 1_000_000 }, Date.now());
  t.deadline = Date.now() + 120_000;
  view();
  // 座る: 決まりの説明を確かめて座る
  await goTo(gsb1.seats[1]!.x + 0.35, gsb1.seats[1]!.z, -Math.PI / 2, -0.45);
  await ug.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('.modal').last();
  await expect(dlg).toContainText('電動シェーカー');
  await expect(dlg).toContainText('1 か所 ¥1,000,000 から');
  await expect(dlg).toContainText('ゾロ目の指定181倍');
  await dlg.getByRole('button', { name: '座る' }).click();
  const sb = page.locator('[data-sb]');
  await expect(sb).toBeVisible();
  const board = sb.locator('[data-sb-board]');
  await expect(sb.locator('[data-sb-min]')).toHaveText('1 か所 ¥100万〜');
  await expect(sb.locator('[data-sb-seat]')).toHaveCount(2);
  // 座るとシックボー専用の曲（中華風）に変わる。賭けている間はふつうの強さ
  await expectBgm(ug, 'sicbo');
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  // 前の出目（2・5・5）が履歴に出る
  await expect(sb.locator('[data-sb-hist] .sbx-pill.last')).toHaveText('12');
  // ほかの人の賭けも盤に見える（席の色で小さく）
  await expect(board.locator('.rlx-chip.other')).toHaveCount(4);
  // 盤: 52 か所（大小・奇偶・ペア・ゾロ目・合計・2 つの目・1 つの目）
  await expect(board.locator('[data-sb-spot]')).toHaveCount(52);
  await expect(board.locator('[data-sb-spot="t4"]')).toContainText('61倍');
  await expect(board.locator('[data-sb-spot="tr3"]')).toContainText('181倍');
  await expect(board.locator('[data-sb-spot="s6"]')).toContainText('2・3・4倍');
  // 置く: 小 100万・合計 12 100万・2-5 100万・5 のペア 200万・5 の目 200万
  await sb.locator('[data-sb-chip="0"]').click();
  await board.locator('[data-sb-spot="small"]').click();
  await board.locator('[data-sb-spot="t12"]').click();
  await board.locator('[data-sb-spot="c25"]').click();
  await sb.locator('[data-sb-chip="1"]').click();
  await board.locator('[data-sb-spot="d5"]').click();
  await board.locator('[data-sb-spot="s5"]').click();
  // 戻す・やり直し
  await board.locator('[data-sb-spot="tr1"]').click();
  await sb.locator('[data-sb-undo]').click();
  await expect(sb.locator('[data-sb-bet]')).toHaveText('賭ける ¥700万');
  await expect(sb.locator('[data-sb-bet]')).toBeEnabled();
  // まだ送っていない（通信は 0 回）
  expect(sent).toHaveLength(0);
  await shot(page, 'g7-5-betting');
  const before = c().state.money;
  await sb.locator('[data-sb-bet]').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ k: 'bet', bets: { small: 1_000_000, t12: 1_000_000, c25: 1_000_000, d5: 2_000_000, s5: 2_000_000 } });
  await expect.poll(() => c().state.money).toBe(before - 7_000_000);
  await expect(board.locator('.rlx-chip.mine.draft')).toHaveCount(0);
  await expect(board.locator('.rlx-chip.mine')).toHaveCount(5);
  // 全員が賭けたので締め切って振る（サーバーの次の時を進める）
  sbTick(t, Date.now(), rand);
  expect(t.phase).toBe('rolling');
  view();
  await expect(sb.locator('[data-sb-phase]')).toHaveText('ノーモアベット');
  await expect(sb.locator('[data-sb-panel]')).toHaveClass(/mini/);
  await expect(sb).toHaveAttribute('data-sb-mode', 'shake');
  // シェーカーが震えてサイコロが跳ねる間は曲が盛り上がる
  await expect(ug).toHaveAttribute('data-bgm-energy', '1');
  await page.waitForTimeout(1300);
  await shot(page, 'g7-6-shaking');
  // サイコロが止まると出目を大きく出し、当たりの所が光る（最長 4.2 秒）
  await expect(sb.locator('[data-sb-result]')).toHaveAttribute('data-sb-result', '255', { timeout: 6000 });
  await expect(sb.locator('[data-sb-result]')).toContainText('大・偶数（合計 12）');
  await expect(sb).toHaveAttribute('data-sb-mode', 'result');
  for (const id of ['big', 'even', 't12', 'd5', 'c25', 's2', 's5']) await expect(board.locator(`[data-sb-spot="${id}"]`)).toHaveClass(/win/);
  await expect(board.locator('.sbx-cell.win')).toHaveCount(7);
  // 止まったら曲はふつうに戻る（「ジャン！」と決めてから）
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  await page.waitForTimeout(1200);
  await shot(page, 'g7-7-result');
  // 精算（振り始めて 5 秒）
  await page.waitForTimeout(Math.max(0, t.deadline - Date.now()) + 50);
  sbTick(t, Date.now(), rand);
  expect(t.phase).toBe('settle');
  payAll();
  view();
  // 合計 12: 7 × 100万 + 2-5: 6 × 100万 + 5 のペア: 11 × 200万 + 5 の目（2 つ）: 3 × 200万 = 4,100万（賭けた 700万を含む。小ははずれ）
  await expect.poll(() => c().state.money).toBe(before - 7_000_000 + 41_000_000);
  await expect(sb.locator('.rlx-seat.mine [data-sb-net]')).toHaveText('+¥3,400万');
  await expect(board.locator('.rlx-chip.mine.hit')).toHaveCount(4);
  await expect(board.locator('.rlx-chip.mine.lost')).toHaveCount(1);
  await expect(sb.locator('[data-sb-log]')).toContainText('大富豪亭: +¥34,000,000');
  await expect(sb.locator('[data-sb-hist] .sbx-pill.last')).toHaveText('12');
  await page.waitForTimeout(800);
  await shot(page, 'g7-8-settle');
  // 縦長の画面（シェーカーが上・盤が下）
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await page.waitForTimeout(700);
  await shot(page, 'g7-9-settle-portrait');
  await page.setViewportSize(vp);
  await page.waitForTimeout(300);
  // 次の勝負: リピートで前の賭けを置き直せる（まだ送らない）
  t.deadline = Date.now() - 1;
  sbTick(t, Date.now(), rand);
  expect(t.phase).toBe('betting');
  view();
  await expect(sb.locator('[data-sb-phase]')).toHaveText('賭けてください');
  await expect(board.locator('.sbx-cell.win')).toHaveCount(0);
  await sb.locator('[data-sb-repeat]').click();
  await expect(sb.locator('[data-sb-bet]')).toHaveText('賭ける ¥700万');
  await sb.locator('[data-sb-clear]').click();
  await expect(sb.locator('[data-sb-bet]')).toHaveText('賭ける');
  expect(sent).toHaveLength(1);
  // 席を立つ
  await sb.locator('[data-sb-leave]').click();
  await expect(sb).toHaveCount(0);
  expect(t.seats.some((x) => x?.pid === 'u1')).toBe(false);
  // 立つと高級カジノの曲に戻る
  await expectBgm(ug, 'grand');
  expect(SB.rollMs).toBe(5000);
});

test('クラップス（統合カジノ G8 2026-12-15）: 中央 2 段目の東の台。盤にチップを置いて「賭ける」で1回だけ送り、ほかの人の投げでサイコロが台を転がって奥の壁に当たり、当たりの所が光り、配当が会社のお金に入る。7 アウトでシューターが回ってきたら、台の絵をはじいて投げる', async ({ page }) => {
  test.setTimeout(420_000);
  const mock = mockMarket(page);
  await mock.install();
  const t = crNewTable('gcr1', 1_000_000);
  // 出目は試験で決めておく（本物はサーバーの乱数）
  const queue: number[] = [];
  const rand = (n: number) => (n === 6 && queue.length > 0 ? queue.shift()! - 1 : 0);
  const sent: CrAction[] = [];
  let push: ((m: unknown) => void) | null = null;
  const view = () => push?.({ t: 'table', view: crView(t) });
  const c = () => playerCompany(mock.market!, 'u1')!;
  const payAll = () => {
    const keys: string[] = [];
    for (const m of t.payouts) {
      if (m.pid === 'u1') casinoMoney(mock.market!, 'u1', m.amount, m.key, m.memo, mock.now());
      keys.push(m.key);
    }
    crPayoutsDone(t, keys);
    push?.({ t: 'money', money: c().state.money });
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'table' && m.table === 'gcr1') {
        const o = m as unknown as { rid: string; op: { k: string; action?: CrAction } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        if (o.op.k === 'sit') {
          const r = crSit(t, 'u1', '大富豪亭');
          if ('error' in r) return res({ ok: false, reason: r.error });
          res({ ok: true, seat: r.seat });
          view();
        } else if (o.op.k === 'craps') {
          // サーバー（ug-casino.ts の crOp）と同じ順番
          const a = o.op.action!;
          sent.push(a);
          if (a.k === 'clear' || a.k === 'down') {
            if (a.k === 'down') {
              const bad = crDownProblem(t, 'u1', a.spots);
              if (bad) return res({ ok: false, reason: bad });
              crDown(t, 'u1', a.spots, o.rid);
            } else if (!crClearBets(t, 'u1', o.rid)) return res({ ok: false, reason: '取り消す賭けがありません' });
            payAll();
            res({ ok: true });
            view();
            return;
          }
          if (a.k === 'throw' && (t.phase !== 'betting' || t.shooter !== crSeatOf(t, 'u1'))) return res({ ok: false, reason: 'あなたの番ではありません' });
          let money: number | undefined;
          if (a.bets && Object.keys(a.bets).length > 0) {
            const problem = crBetProblem(t, 'u1', a.bets);
            if (problem) return res({ ok: false, reason: problem });
            const r = casinoMoney(mock.market!, 'u1', -crBetsTotal(a.bets), `cr:bet:${o.rid}`, 'クラップス: 賭け', mock.now());
            if (!r.ok) return res({ ok: false, reason: r.reason });
            crPlaceBets(t, 'u1', a.bets, Date.now());
            money = r.money;
          } else if (a.k === 'bet') return res({ ok: false, reason: '賭けがありません' });
          if (a.k === 'throw') {
            const bad = crThrowProblem(t, 'u1');
            if (bad) return res({ ok: false, reason: bad, money });
            crThrow(t, 'u1', a.fx, Date.now(), rand);
          }
          res({ ok: true, money });
          view();
        } else if (o.op.k === 'leave') {
          crStand(t, 'u1', o.rid);
          payAll();
          res({ ok: true });
          view();
        }
        return;
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  // ほかの人（ラーメン大王）が投げる
  const otherThrow = (d: [number, number]) => {
    queue.push(...d);
    expect(crThrow(t, 'u2', { p: 0.55, a: 0.15 }, Date.now(), rand)).toBe(true);
    view();
  };
  // 転がり終わる時刻（サーバーの rollMs）に精算する
  const settleNow = async () => {
    await page.waitForTimeout(Math.max(0, t.deadline - Date.now()) + 50);
    crTick(t, Date.now(), rand);
    expect(t.phase).toBe('settle');
    payAll();
    view();
  };
  // 次の投げ（自動で投げるまでの時間は、試験の都合で長くしておく）
  const nextRound = () => {
    t.deadline = Date.now() - 1;
    crTick(t, Date.now(), rand);
    expect(t.phase).toBe('betting');
    if (t.deadline > 0) t.deadline = Date.now() + 120_000;
    view();
  };
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  c().state.money = 500_000_000;
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥500,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const B2 = UG_B2_Z;
  const gcr1 = UG_MAP.tables.find((x) => x.id === 'gcr1')!;
  expect(gcr1.pos).toEqual({ x: 4.5, z: B2 + 16.5 });
  // 中央の通路から台を見る（2 段目の東）
  await goTo(0.6, B2 + 13.2, 0.75, -0.2);
  await shot(page, 'g8-1-table-far');
  // ラーメン大王が先に座ってパスラインに賭け、投げる（4・2 でポイント 6）。歩いている人にも台を転がるサイコロが見える
  crSit(t, 'u2', 'ラーメン大王');
  crPlaceBets(t, 'u2', { pass: 3_000_000 }, Date.now());
  view();
  await goTo(gcr1.pos.x - 2.15, gcr1.pos.z + 0.2, Math.PI / 2 - 0.08, -0.5);
  const card = ug.locator('.ug-card');
  await expect(card).toContainText('クラップス ¥1,000,000〜');
  await expect(card).toContainText('シューターは席の人が順番に');
  await shot(page, 'g8-2-table-near');
  otherThrow([4, 2]);
  await page.waitForTimeout(800);
  await shot(page, 'g8-3-room-rolling');
  await settleNow();
  expect(t.point).toBe(6);
  await page.waitForTimeout(1000);
  await shot(page, 'g8-4-room-point');
  nextRound();
  // 座る: 決まりの説明を確かめて座る
  await goTo(gcr1.seats[1]!.x - 0.35, gcr1.seats[1]!.z, Math.PI / 2, -0.45);
  await ug.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('.modal').last();
  await expect(dlg).toContainText('シューター（投げる人）は席の人が順番');
  await expect(dlg).toContainText('1 か所 ¥1,000,000 から');
  await expect(dlg).toContainText('オッズは元の賭けの 2 倍まで');
  await expect(dlg).toContainText('2・12 は 3倍');
  await dlg.getByRole('button', { name: '座る' }).click();
  const cr = page.locator('[data-cr]');
  await expect(cr).toBeVisible();
  const board = cr.locator('[data-cr-board]');
  await expect(cr.locator('[data-cr-min]')).toHaveText('1 か所 ¥100万〜');
  await expect(cr.locator('[data-cr-seat]')).toHaveCount(2);
  // 座るとクラップス専用の曲（ラスベガスのファンク）に変わる。賭けている間はふつうの強さ
  await expectBgm(ug, 'craps');
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  await expect(cr.locator('[data-cr-seat="0"]')).toHaveClass(/shooter/);
  await expect(cr.locator('[data-cr-phase]')).toHaveText('ラーメン大王 が投げます');
  await expect(cr.locator('[data-cr-throw]')).toBeHidden();
  // ポイント 6: パックは ON で 6 の箱に。前の出目（4・2）が履歴に出る
  await expect(cr).toHaveAttribute('data-cr-point', '6');
  await expect(cr.locator('[data-cr-puck]')).toHaveText('ON');
  await expect(cr.locator('[data-cr-hist] .crx-pill.last')).toHaveText('6');
  // 盤: 25 か所（ドントカム・プレイス・カムの数の箱 × 6 と、カム・ドントカム・フィールド・パスライン・ドントパスと、そのオッズ）
  await expect(board.locator('[data-cr-spot]')).toHaveCount(25);
  await expect(board.locator('[data-cr-spot="p4"]')).toContainText('9:5');
  await expect(board.locator('[data-cr-spot="p6"]')).toContainText('7:6');
  // ポイントがあるのでパスラインは置けない（暗い）。押すと理由が出る
  await expect(board.locator('[data-cr-spot="pass"]')).toHaveClass(/off/);
  await board.locator('[data-cr-spot="pass"]').click();
  await expect(cr.locator('[data-cr-note]')).toContainText('カムアウト');
  // ほかの人の賭けも盤に見える（席の色で小さく）
  await expect(board.locator('.rlx-chip.other')).toHaveCount(1);
  // 置く: カム・プレイスの 8・フィールドに 100万ずつ（まだ送らない）
  await cr.locator('[data-cr-chip="0"]').click();
  for (const id of ['come', 'p8', 'field']) await board.locator(`[data-cr-spot="${id}"]`).click();
  await expect(cr.locator('[data-cr-bet]')).toHaveText('賭ける ¥300万');
  expect(sent).toHaveLength(0);
  await shot(page, 'g8-5-betting');
  const before = c().state.money;
  await cr.locator('[data-cr-bet]').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ k: 'bet', bets: { come: 1_000_000, p8: 1_000_000, field: 1_000_000 } });
  await expect.poll(() => c().state.money).toBe(before - 3_000_000);
  await expect(board.locator('.rlx-chip.mine.draft')).toHaveCount(0);
  await expect(board.locator('.rlx-chip.mine')).toHaveCount(3);
  // ラーメン大王が投げる: 5・3 で 8（カムは 8 へ動く・プレイスの 8 の勝ち・フィールドの負け）
  otherThrow([5, 3]);
  await expect(cr.locator('[data-cr-phase]')).toHaveText('サイコロが転がっています');
  await expect(cr).toHaveAttribute('data-cr-mode', 'roll');
  // 投げてからサイコロが止まるまで曲が盛り上がる
  await expect(ug).toHaveAttribute('data-bgm-energy', '1');
  await expect(cr.locator('[data-cr-panel]')).toHaveClass(/mini/);
  await page.waitForTimeout(700);
  await shot(page, 'g8-6-rolling');
  await expect(cr.locator('[data-cr-result]')).toHaveAttribute('data-cr-result', '53', { timeout: 6000 });
  await expect(cr.locator('[data-cr-result] .crx-sum')).toHaveText('8');
  await expect(cr).toHaveAttribute('data-cr-mode', 'result');
  // 止まったら曲はふつうに戻る（「ジャン！」と締めてから）
  await expect(ug).toHaveAttribute('data-bgm-energy', '0');
  await expect(board.locator('[data-cr-spot="p8"]')).toHaveClass(/win/);
  await expect(board.locator('[data-cr-spot="p8"]')).toHaveClass(/rolled/);
  await expect(board.locator('[data-cr-spot="field"]')).toHaveClass(/lose/);
  await page.waitForTimeout(900);
  await shot(page, 'g8-7-result');
  await settleNow();
  // プレイスの 8 は儲け 7:6（切り捨て）だけ戻り、賭けは残る
  const p8 = crProfit('place', 8, 1_000_000);
  expect(p8).toBe(1_166_666);
  await expect.poll(() => c().state.money).toBe(before - 3_000_000 + p8);
  await expect(cr.locator('.rlx-seat.mine [data-cr-net]')).toHaveAttribute('data-cr-net', String(p8 - 1_000_000));
  await expect(cr.locator('[data-cr-log]')).toContainText('大富豪亭: +¥166,666');
  // カムは 8 へ動いた
  await expect(board.locator('[data-cr-chip-at="c8"]')).toHaveCount(1);
  await expect(board.locator('[data-cr-chip-at="p8"]')).toHaveCount(1);
  await expect(board.locator('[data-cr-chip-at="field"]')).toHaveCount(0);
  await page.waitForTimeout(600);
  await shot(page, 'g8-8-settle');
  // 次の投げ: カムの 8 にオッズ（元の 2 倍まで。¥500万のチップでも ¥200万まで）
  nextRound();
  await expect(cr.locator('[data-cr-phase]')).toHaveText('ラーメン大王 が投げます');
  await cr.locator('[data-cr-chip="2"]').click();
  await board.locator('[data-cr-spot="co8"]').click();
  await expect(cr.locator('[data-cr-bet]')).toHaveText('賭ける ¥200万');
  await board.locator('[data-cr-spot="co8"]').click();
  await expect(cr.locator('[data-cr-note]')).toContainText('2 倍');
  await expect(cr.locator('[data-cr-bet]')).toHaveText('賭ける ¥200万');
  await cr.locator('[data-cr-bet]').click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual({ k: 'bet', bets: { co8: 2_000_000 } });
  // 下げる: プレイスの 8 は下げられる（戻る）。数に動いたカムは決まるまで下げられない
  await cr.locator('[data-cr-down]').click();
  await expect(board.locator('[data-cr-spot="p8"]')).toHaveClass(/downable/);
  await shot(page, 'g8-9-down');
  const before2 = c().state.money;
  await board.locator('[data-cr-spot="p8"]').click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toEqual({ k: 'down', spots: ['p8'] });
  await expect.poll(() => c().state.money).toBe(before2 + 1_000_000);
  await expect(board.locator('[data-cr-chip-at="p8"]')).toHaveCount(0);
  // 7 アウト: 3・4（台の賭けは全部負け）。次の席の自分がシューター
  otherThrow([3, 4]);
  await expect(cr.locator('[data-cr-result]')).toHaveAttribute('data-cr-result', '34', { timeout: 6000 });
  await expect(cr.locator('[data-cr-result]')).toContainText('7 アウト');
  await expect(board.locator('[data-cr-spot="co8"]')).toHaveClass(/lose/);
  await settleNow();
  expect(t.shooter).toBe(1);
  await expect(cr.locator('[data-cr-seat="1"]')).toHaveClass(/shooter/);
  await expect(cr).toHaveAttribute('data-cr-point', 'off');
  await expect(cr.locator('[data-cr-puck]')).toHaveText('OFF');
  await expect(cr.locator('.rlx-seat.mine [data-cr-net]')).toHaveAttribute('data-cr-net', '-3000000');
  await page.waitForTimeout(600);
  await shot(page, 'g8-10-seven-out');
  // 自分がシューター: 台に賭けがないと投げられない。パスラインに置くと投げられる
  nextRound();
  await expect(cr.locator('[data-cr-phase]')).toHaveText('あなたが投げる番');
  await expect(cr.locator('[data-cr-throw]')).toBeVisible();
  await expect(cr.locator('[data-cr-throw]')).toBeDisabled();
  await cr.locator('[data-cr-chip="0"]').click();
  await board.locator('[data-cr-spot="pass"]').click();
  await expect(cr.locator('[data-cr-throw]')).toBeEnabled();
  await expect(cr.locator('[data-cr-pad]')).toHaveClass(/on/);
  await expect(cr.locator('[data-cr-pad]')).toContainText('右へはじいて');
  await page.waitForTimeout(800);
  await shot(page, 'g8-11-shooter');
  // 台の絵を右上へはじく（45° はまっすぐ奥の壁の真ん中へ）。まだ送っていない賭けも一緒に送る
  const before3 = c().state.money;
  queue.push(6, 5);
  const pad = (await cr.locator('[data-cr-pad]').boundingBox())!;
  const x0 = pad.x + pad.width * 0.3;
  const y0 = pad.y + pad.height * 0.75;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(x0 + i * 25, y0 - i * 25);
  await page.mouse.up();
  await expect.poll(() => sent.length).toBe(4);
  const th = sent[3]!;
  if (th.k !== 'throw') throw new Error(`throw ではない: ${th.k}`);
  expect(th.bets).toEqual({ pass: 1_000_000 });
  expect(th.fx).not.toBeNull();
  expect(Math.abs(th.fx!.a)).toBeLessThan(0.15);
  // 強さは指の速さ（試験の画面は描くのが遅く、指が遅く見えることがある）
  expect(th.fx!.p).toBeGreaterThanOrEqual(0);
  expect(th.fx!.p).toBeLessThanOrEqual(1);
  expect(t.fx).toEqual(th.fx);
  await expect(cr).toHaveAttribute('data-cr-mode', 'roll');
  await page.waitForTimeout(800);
  await shot(page, 'g8-12-my-throw');
  // 6・5 で 11（ナチュラル）: パスラインの勝ち（2 倍が戻る）
  await expect(cr.locator('[data-cr-result]')).toHaveAttribute('data-cr-result', '65', { timeout: 6000 });
  await expect(cr.locator('[data-cr-result]')).toContainText('ナチュラル');
  await expect(board.locator('[data-cr-spot="pass"]')).toHaveClass(/win/);
  await settleNow();
  await expect.poll(() => c().state.money).toBe(before3 + 1_000_000);
  await expect(cr.locator('.rlx-seat.mine [data-cr-net]')).toHaveAttribute('data-cr-net', '1000000');
  await expect(cr.locator('[data-cr-hist] .crx-pill')).toHaveCount(4);
  await page.waitForTimeout(800);
  await shot(page, 'g8-13-natural');
  // 縦長の画面（台が上・盤が下）
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await page.waitForTimeout(700);
  await shot(page, 'g8-14-settle-portrait');
  await page.setViewportSize(vp);
  await page.waitForTimeout(300);
  // 次の投げ: リピートで前の賭け（パスライン）を置き直せる（まだ送らない）
  nextRound();
  await expect(cr.locator('[data-cr-phase]')).toHaveText('あなたが投げる番');
  await cr.locator('[data-cr-repeat]').click();
  await expect(cr.locator('[data-cr-bet]')).toHaveText('賭ける ¥100万');
  await cr.locator('[data-cr-clear]').click();
  await expect(cr.locator('[data-cr-bet]')).toHaveText('賭ける');
  expect(sent).toHaveLength(4);
  // 席を立つ
  await cr.locator('[data-cr-leave]').click();
  await expect(cr).toHaveCount(0);
  expect(t.seats.some((x) => x?.pid === 'u1')).toBe(false);
  // 立つと高級カジノの曲に戻る
  await expectBgm(ug, 'grand');
  expect(CR.rollMs).toBe(3600);
});

test('SELECTION POKER（2026-12-22）: 高級カジノの深紅の 6 人卓。最初の人が賭けるものを選び、交換・BET・RAISE・チョイス・公開・総取り。所持金を超えた分は次の営業日のツケになる。座らずに観戦もできる', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const mock = mockMarket(page);
  await mock.install();
  const t: SpTable = spNewTable('gsp1');
  // 決まった乱数（配る札を同じにする）
  let seed = 41;
  const rand = (n: number) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  };
  const M = 1_000_000;
  const sent: SpAction[] = [];
  const modes: (SpMode | undefined)[] = [];
  let push: ((m: unknown) => void) | null = null;
  const c = () => playerCompany(mock.market!, 'u1')!;
  const view = () => push?.({ t: 'table', view: spView(t, 'u1', Date.now()) });
  // サーバー（ug-casino.ts の spClose・精算）と同じ順番: 締めたら全員分を 1 回で引く → 勝った分を入れる
  const after = () => {
    if (t.phase === 'closing' && !t.charged) {
      const own = spMarketCharge(mock.market!, `sp:e2e:${t.round}`, spCharges(t).filter((x) => x.pid === 'u1').map((x) => ({ ownerId: x.pid, amount: x.amount })), mock.now());
      const rows = spCharges(t).map((x) => own.rows.find((r) => r.pid === x.pid) ?? { pid: x.pid, paid: x.amount, owed: 0, money: 0 });
      spCharged(t, rows, Date.now(), rand);
      push?.({ t: 'money', money: c().state.money });
    }
    for (const m of [...t.payouts]) {
      if (m.pid === 'u1') casinoMoney(mock.market!, 'u1', m.amount, m.key, m.memo, mock.now());
      spPayoutsDone(t, [m.key]);
      push?.({ t: 'money', money: c().state.money });
    }
    view();
  };
  const next = () => {
    spTick(t, t.deadline + 1, rand);
    after();
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string; q?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'table' && m.table === 'gsp1') {
        const o = m as unknown as { rid: string; op: { k: string; mode?: SpMode; action?: SpAction } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        const done = (bad: string | null) => {
          if (bad) return res({ ok: false, reason: bad });
          after();
          return res({ ok: true });
        };
        const now = Date.now();
        if (o.op.k === 'sit') {
          modes.push(o.op.mode);
          const r = spSit(t, 'u1', '大富豪亭', o.op.mode ?? 'money', now);
          if ('error' in r) return done(r.error);
          view();
          return res({ ok: true, seat: r.seat });
        }
        if (o.op.k === 'leave') {
          spStand(t, 'u1', now, rand);
          return done(null);
        }
        const a = o.op.action!;
        sent.push(a);
        if (a.k === 'ready') {
          if (!a.on) return done(spUnready(t, 'u1', now));
          const l = spMarketLimit(mock.market!, 'u1', mock.now());
          return done(l.ok ? spReady(t, 'u1', l.limit, l.cash, now, rand) : l.reason);
        }
        if (a.k === 'swap') return done(spExchange(t, 'u1', a.idx, now, rand));
        if (a.k === 'bid') return done(spBid(t, 'u1', a.kind, a.to, now, rand));
        if (a.k === 'end') return done(spEnd(t, 'u1', now, rand));
        if (a.k === 'choose') return done(spChoose(t, 'u1', a.choice, now));
        return done('お金の卓では使いません');
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  c().state.money = 60 * M;
  // 所持金のほかの資産（在庫 4,000 万円分）も作る。ツケの上限は純資産まで
  const lot = c().state.inventory.find((l) => l.qty > 0)!;
  c().state.inventory.push({ ...lot, id: 'e2e-lot', qty: 1000, unitCost: 40_000 });
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥60,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const sp1 = UG_MAP.tables.find((x) => x.id === 'gsp1')!;
  expect(sp1.game).toBe('selection');
  await goTo(sp1.pos.x + 4.9, sp1.pos.z - 2.6, -1.05, -0.12);
  await shot(page, 'sp-1-room');

  // 2 人が先に勝負をしている台に近づく: 3D の台に札とチップが出る（手札は公開まで裏）
  let now = Date.now();
  spSit(t, 'u2', 'ラーメン大王', 'money', now);
  spSit(t, 'u3', '麺屋こってり', 'money', now);
  spReady(t, 'u2', 300 * M, 300 * M, now, rand);
  spReady(t, 'u3', 500 * M, 500 * M, now, rand);
  if (t.phase === 'lobby') spTick(t, t.deadline + 1, rand);
  spExchange(t, 'u2', [0, 1], now, rand);
  spExchange(t, 'u3', [2], now, rand);
  spBid(t, 'u2', 'raise', 80 * M, now, rand);
  spBid(t, 'u3', 'bet', 40 * M, now, rand);
  view();
  await goTo(sp1.pos.x + 2.3, sp1.pos.z + 0.2, -Math.PI / 2, -0.42);
  await page.waitForTimeout(900);
  await shot(page, 'sp-2-table-3d');
  await expect(ug.locator('.ug-card')).toContainText('SELECTION POKER');
  await expect(ug.locator('.ug-card')).toContainText('¥10,000,000');
  // 観戦: 座らずに台の画面だけを見る。操作はなく、手札は届かない
  await goTo(sp1.seats[2]!.x - 0.3, sp1.seats[2]!.z, -Math.PI / 2, -0.4);
  await page.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('[data-sp-dialog]');
  await expect(dlg).toBeVisible();
  // 先に座った人がいれば、賭けるものは決まっている。下のボタンは画面の中に見えている
  await expect(dlg.locator('[data-sp-modepick]')).toHaveCount(1);
  await expect(dlg.locator('[data-sp-modepick="money"]')).toContainText('お金の卓に座る');
  for (const k of ['cancel', 'watch']) {
    const b = (await dlg.locator(`[data-sp-${k}]`).boundingBox())!;
    expect(b.y + b.height, k).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  await shot(page, 'sp-3-dialog-playing');
  await dlg.locator('[data-sp-watch]').click();
  const sp = page.locator('[data-sp-panel]');
  await expect(sp.locator('[data-sp-watching]')).toBeVisible();
  await expect(sp.locator('.pc[data-card]')).toHaveCount(0);
  await expect(sp.locator('[data-sp-bidbox]')).toHaveCount(0);
  // 観戦の間も、オーナーが作った専用の曲
  await expectBgm(ug, 'gambit');
  await expect(ug).toHaveAttribute('data-bgm-playing', 'gambit');
  expect(modes).toEqual([]);
  await shot(page, 'sp-4-watch');
  await sp.locator('[data-sp-close]').click();
  await expect(sp).toHaveCount(0);
  await expectBgm(ug, 'grand');
  // 2 人が帰って台が空く
  spStand(t, 'u2', now, rand);
  spStand(t, 'u3', now, rand);
  for (let i = 0; i < 8 && t.phase !== 'idle'; i++) next();
  expect(t.seats.every((s) => s === null)).toBe(true);
  view();

  // 最初に座る人が、賭けるものを選ぶ（お金か店舗）
  await page.locator('.ug-act[aria-label="参加"]').click();
  await expect(dlg.locator('[data-sp-modepick="money"]')).toBeVisible();
  await expect(dlg.locator('[data-sp-modepick="store"]')).toBeEnabled();
  await expect(dlg.locator('[data-sp-modepick="store"]')).toContainText('負けると賭けた店を失う');
  await shot(page, 'sp-5-dialog-first');
  await dlg.locator('[data-sp-modepick="money"]').click();
  await expect(sp).toBeVisible();
  expect(modes).toEqual(['money']);
  await expect(ug).toHaveAttribute('data-bgm-playing', 'gambit');
  // ほかの 2 人が来て、3 人とも参加 → 配られる。参加費はまだ引かれない（締めでまとめて引く）
  now = Date.now();
  spSit(t, 'u2', 'ラーメン大王', 'money', now);
  spSit(t, 'u3', '麺屋こってり', 'money', now);
  view();
  await sp.locator('[data-sp-ready]').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ k: 'ready', on: true });
  const me = t.seats.findIndex((s) => s?.pid === 'u1');
  const limit = t.seats[me]!.limit;
  // 上限は純資産まで（所持金 6,000 万 ＋ 店などの価値）
  expect(limit).toBeGreaterThanOrEqual(60 * M);
  spReady(t, 'u2', 300 * M, 300 * M, now, rand);
  spReady(t, 'u3', 500 * M, 500 * M, now, rand);
  if (t.phase === 'lobby') spTick(t, t.deadline + 1, rand);
  expect(t.phase).toBe('exchange');
  view();
  await expect(sp.locator('[data-sp-hole] .pc[data-card]')).toHaveCount(5);
  expect(c().state.money).toBe(60 * M);
  await sp.locator('[data-sp-card="0"]').click();
  await sp.locator('[data-sp-card="2"]').click();
  await page.waitForTimeout(500);
  await shot(page, 'sp-6-exchange');
  const before = [...t.seats[me]!.hand];
  await sp.locator('[data-sp-swap]').click();
  await expect.poll(() => sent.at(-1)).toEqual({ k: 'swap', idx: [0, 2] });
  // 新しい札は、全員が決めてから配られる
  expect(t.seats[me]!.hand).toEqual(before);
  spExchange(t, 'u2', [], now, rand);
  spExchange(t, 'u3', [0], now, rand);
  expect([1, 3, 4].map((i) => t.seats[me]!.hand[i])).toEqual([1, 3, 4].map((i) => before[i]));
  expect(t.seats[me]!.hand[0]).not.toBe(before[0]);
  view();
  await expect(sp).toHaveAttribute('data-sp-phase', 'bet');
  // ラーメン大王が 5,000 万まで上げる → 最高額を超える額（5,100 万）を RAISE
  spBid(t, 'u2', 'raise', 50 * M, Date.now(), rand);
  view();
  await sp.locator('[data-sp-over]').click();
  await expect(sp.locator('[data-sp-amount]')).toHaveValue('5100');
  await expect(sp.locator('[data-sp-bidbtn="raise"]')).toBeEnabled();
  await sp.locator('[data-sp-bidbtn="raise"]').click();
  await expect.poll(() => t.seats[me]!.bid).toBe(51 * M);
  await page.waitForTimeout(700);
  await shot(page, 'sp-7-bet');
  // 所持金（6,000 万）を超える額まで積むと、超えた分はツケ（確かめてから）
  const over = 62 * M;
  const tsuke = 2 * M;
  expect(limit).toBeGreaterThan(over);
  await sp.locator('[data-sp-amount]').fill(String(over / 10_000));
  await sp.locator('[data-sp-amount]').blur();
  await sp.locator('[data-sp-bidbtn]').click();
  await expect(sp.locator('[data-sp-bidbtn]')).toContainText('ツケ ¥200万 で確定');
  await expect(sp.locator('[data-sp-bidbtn]')).toBeEnabled();
  await sp.locator('[data-sp-bidbtn]').click();
  await expect.poll(() => t.seats[me]!.bid).toBe(over);
  spEnd(t, 'u2', Date.now(), rand);
  view();
  await sp.locator('[data-sp-end]').click();
  await expect.poll(() => t.seats[me]!.done).toBe(true);
  await expect(sp.locator('[data-sp-bidbox]')).toHaveCount(0);
  expect(c().state.money).toBe(60 * M);
  spEnd(t, 'u3', Date.now(), rand);
  after();
  // 締め: 全員の賭け金がまとめて引かれ、最高額の自分にチョイス権
  await expect(sp).toHaveAttribute('data-sp-phase', 'choice');
  expect(c().state.money).toBe(60 * M - (over - tsuke));
  await expect(sp.locator('[data-sp-pick]')).toHaveCount(2);
  await page.waitForTimeout(700);
  await shot(page, 'sp-8-choice');
  const pot = over + 50 * M + 10 * M;
  // 勝てるほうを選ぶ（どちらでも勝てない手なら STRONGER）
  const wins = (k: 'strong' | 'weak') => {
    const q = structuredClone(t);
    spChoose(q, 'u1', k, Date.now());
    spTick(q, q.deadline + 1, rand);
    return q.result!.winners.includes(me);
  };
  const pick = wins('strong') ? 'strong' : wins('weak') ? 'weak' : 'strong';
  const won = wins(pick);
  await sp.locator(`[data-sp-pick="${pick}"]`).click();
  await expect(sp).toHaveAttribute('data-sp-phase', 'reveal');
  await page.waitForTimeout(1200);
  await shot(page, 'sp-9-declare');
  await expect.poll(() => sp.locator('.sp-seat:not(.mine) .pc[data-card]').count(), { timeout: 15_000 }).toBe(10);
  await page.waitForTimeout(500);
  await shot(page, 'sp-10-reveal');
  next();
  await expect(sp).toHaveAttribute('data-sp-phase', 'result');
  await expect(sp.locator('[data-sp-board]')).toBeVisible({ timeout: 10_000 });
  await expect(sp.locator('[data-sp-row]')).toHaveCount(3);
  const share = t.result!.shares[me] ?? 0;
  expect(t.result!.winners).toHaveLength(1);
  expect(share).toBe(won ? pot : 0);
  // ツケは勝っても消えない（次の営業日に払う）
  await expect(sp.locator('[data-sp-owed]')).toContainText('あなたのツケ ¥2,000,000（次の営業日に支払い');
  expect(c().state.arrears.map((a) => a.amount)).toEqual([tsuke]);
  expect(c().state.money).toBe(60 * M - (over - tsuke) + share);
  await shot(page, 'sp-11-result');
  // 席を立つ
  await sp.locator('[data-sp-leave]').click();
  await expect(sp).toHaveCount(0);
  expect(t.seats.some((s) => s?.pid === 'u1')).toBe(false);
  await expectBgm(ug, 'grand');
});

/** 支店を持たせる（サーバーの会社の状態に直接。設備と在庫を足して、店舗の卓に賭けられる評価額にする） */
function giveBranches(c: MarketCompany, props: string[]): string[] {
  const s = c.state;
  const phase = s.phase;
  s.phase = 'closed';
  s.tutorial = null;
  s.money += 500_000_000;
  s.career.stage = Math.max(s.career.stage, BALANCE.company.unlockStage);
  s.reputation = 4.5;
  const hire = (name: string, role: 'cook' | 'server') => {
    const e = makeEmployee(s, { id: 'e2e', profile: { name, role, skills: { speed: 0.7, cooking: 0.7, service: 0.7, hygiene: 0.7, movement: 0.7 }, wage: 9000, hireFee: 0, experience: 0, employment: 'full', diligence: 1, patience: 1 } });
    s.employees.push(e);
    return e;
  };
  const ids = props.map((p, k) => {
    const mgr = hire(`店長${k + 1}`, 'cook');
    const part = hire(`店員${k + 1}`, 'server');
    const r = openStore(s, makeCtx(), p, mgr.id);
    if (!r.ok) throw new Error(r.reason);
    const e = s.company.stores.find((x) => x.id === r.storeId)!;
    s.employees = s.employees.filter((x) => x.id !== part.id);
    e.snapshot!.employees.push(part);
    e.snapshot!.closedForConstruction = 0;
    // 最後に終えた日に開いた店にする（本当の出店は閉店のあとだけなので、開いた日が最後に終えた日より先になることはない）
    e.openedDay = c.progress.lastProcessedGameDate;
    e.snapshot!.inventory.push({ id: `lot${s.nextId++}`, itemId: 'bones', qty: 120_000 * (k + 1), unitCost: 100, quality: 1, createdDay: s.day, expiresDay: s.day + 90 });
    return e.id;
  });
  s.phase = phase;
  c.progress.stateVersion += 1;
  checkMoney(c);
  return ids;
}

test('SELECTION POKER の店舗の卓（2026-12-22）: 持っている店を選んで賭け、おたがいの店を承諾し、勝つと相手の店が自分の会社に入る。地上に戻ると店が増え、次の日もその店が営業して受け取られる', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const mock = mockMarket(page);
  await mock.install();
  const t: SpTable = spNewTable('gsp1');
  let seed = 97;
  const rand = (n: number) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  };
  const M = 1_000_000;
  const sent: SpAction[] = [];
  let push: ((m: unknown) => void) | null = null;
  const c = (o = 'u1') => playerCompany(mock.market!, o)!;
  const view = () => push?.({ t: 'table', view: spView(t, 'u1', Date.now()) });
  let real = false;
  // サーバー（ug-casino.ts）と同じ順番: 締め（お金と店を確かめる）→ 勝った分のお金 → 店の移動
  const after = () => {
    if (t.phase === 'closing' && !t.charged) {
      const list = spCharges(t);
      const rows = real ? spMarketCharge(mock.market!, `sp:e2e:${t.round}`, list.map((x) => ({ ownerId: x.pid, amount: x.amount, stores: x.stores })), mock.now()).rows : list.map((x) => ({ pid: x.pid, paid: x.amount, owed: 0, stores: x.stores ?? [] }));
      spCharged(t, rows, Date.now(), rand);
      push?.({ t: 'money', money: c().state.money });
    }
    for (const m of [...t.payouts]) {
      if (real) casinoMoney(mock.market!, m.pid, m.amount, m.key, m.memo, mock.now());
      spPayoutsDone(t, [m.key]);
      push?.({ t: 'money', money: c().state.money });
    }
    for (const o of [...(t.moves ?? [])]) {
      if (real) expect(spMarketMove(mock.market!, o, mock.now())).toMatchObject({ ok: true, queued: false });
      spMoveDone(t, o.key);
    }
    view();
  };
  const next = () => {
    spTick(t, t.deadline + 1, rand);
    after();
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '一号屋', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '一号屋', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'table' && m.table === 'gsp1') {
        const o = m as unknown as { rid: string; op: { k: string; mode?: SpMode; action?: SpAction } };
        const done = (bad: string | null) => {
          if (bad) return ws.send(JSON.stringify({ t: 'res', rid: o.rid, ok: false, reason: bad }));
          after();
          return ws.send(JSON.stringify({ t: 'res', rid: o.rid, ok: true }));
        };
        const now = Date.now();
        if (o.op.k === 'sit') {
          const r = spSit(t, 'u1', '一号屋', o.op.mode ?? 'money', now);
          return done('error' in r ? r.error : null);
        }
        if (o.op.k === 'leave') {
          spStand(t, 'u1', now, rand);
          return done(null);
        }
        const a = o.op.action!;
        sent.push(a);
        if (a.k === 'stores' || a.k === 'ready') {
          if (a.k === 'ready' && !a.on) return done(spUnready(t, 'u1', now));
          const r = spMarketStores(mock.market!, 'u1', mock.now());
          if (!r.ok) return done(r.reason);
          spSetLots(t, 'u1', r.lots, r.blocked);
          return done(a.k === 'stores' ? null : spReady(t, 'u1', r.limit, r.cash, now, rand, a.stores));
        }
        if (a.k === 'consent') return done(spConsent(t, 'u1', a.yes, now, rand));
        if (a.k === 'swap') return done(spExchange(t, 'u1', a.idx, now, rand));
        if (a.k === 'bid') return done(spBid(t, 'u1', a.kind, a.to, now, rand));
        if (a.k === 'end') return done(spEnd(t, 'u1', now, rand));
        return done(spChoose(t, 'u1', a.choice, now));
      }
      if (m.t === 'leave') {
        ws.close();
        ugLeaveCore(mock.market!, c().id);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('一号屋');
  await lobby.locator('[data-create-market]').click();
  await expect(page.locator('.screen.market [data-market-play]')).toBeEnabled();
  // 自分は支店 3 店、相手の会社は支店 2 店を持っている（画面を開き直して読む）
  const mine = giveBranches(c(), ['residential', 'station', 'roadside']);
  joinMarket(mock.market!, 'u2', '二号屋', mock.now());
  const theirs = giveBranches(c('u2'), ['residential', 'station']);
  await page.reload();
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  await page.locator('[data-open-market="mk1"]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null; leave(): void } | null; controls: { yaw: number; pitch: number } };
  const playDay = () =>
    page.evaluate(async () => {
      const h = (window as unknown as { __jiro: App }).__jiro.host;
      const r = await h.act({ type: 'openShop' });
      h.speed = 3;
      for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
      return r;
    });
  expect(await playDay()).toMatchObject({ ok: true });
  await expect.poll(() => mock.commits.length).toBe(1);
  expect(mock.commits[0]).toMatchObject({ ok: true });
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  // 端末とサーバーで店の中身が同じなので、どの支店も「手を加えた」にならない
  expect(c().underground!.changed).toEqual([]);
  expect(ugEnterCore(mock.market!, 'u2', mock.now(), c('u2').state.money, storeDigests(c('u2').state)).ok).toBe(true);

  const sp1 = UG_MAP.tables.find((x) => x.id === 'gsp1')!;
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  // 3D の台: 持ち込んだ店の数だけ、小さな店の模型が席の前に並ぶ（ほかの 2 人の勝負を見る）
  const fake = (i: number, n: number): SpStoreLot[] => Array.from({ length: n }, (_, k) => ({ id: `x${i}-${k}`, name: `支店${k + 1}`, place: '港区', seats: 12, staff: 3, rep: 4, value: (12 + k) * M, equipment: (12 + k) * M, stock: 0, profit: 0 }));
  let now = Date.now();
  spSit(t, 'x1', 'ラーメン大王', 'store', now);
  spSit(t, 'x2', '麺屋こってり', 'store', now);
  for (const [i, n] of [[1, 5], [2, 4]] as const) {
    spSetLots(t, `x${i}`, fake(i, n), []);
    expect(spReady(t, `x${i}`, 900 * M, 900 * M, now, rand, fake(i, n).map((x) => x.id))).toBeNull();
  }
  if (t.phase === 'lobby') spTick(t, t.deadline + 1, rand);
  for (const p of ['x1', 'x2']) spConsent(t, p, true, now, rand);
  for (const p of ['x1', 'x2']) spExchange(t, p, [], now, rand);
  spBid(t, 'x2', 'raise', 3, now, rand);
  spBid(t, 'x1', 'raise', 5, now, rand);
  expect(t.phase).toBe('bet');
  view();
  await goTo(sp1.pos.x + 2.3, sp1.pos.z + 0.2, -Math.PI / 2, -0.42);
  await page.waitForTimeout(1500);
  await shot(page, 'sps-1-table-3d');
  for (const p of ['x1', 'x2']) spStand(t, p, now, rand);
  for (let i = 0; i < 8 && t.phase !== 'idle'; i++) next();
  expect(t.seats.every((s) => s === null)).toBe(true);
  view();

  // 最初に座って「店舗の卓」を選ぶ → 賭けられる店が出る（本店は賭けられない）
  real = true;
  await goTo(sp1.seats[2]!.x - 0.3, sp1.seats[2]!.z, -Math.PI / 2, -0.4);
  await page.locator('.ug-act[aria-label="参加"]').click();
  await page.locator('[data-sp-dialog] [data-sp-modepick="store"]').click();
  const sp = page.locator('[data-sp-panel]');
  await expect(sp.locator('[data-sp-lot]')).toHaveCount(3);
  expect(sent).toEqual([{ k: 'stores' }]);
  expect(t.mode).toBe('store');
  await sp.locator('[data-sp-blocked] summary').click();
  await expect(sp.locator('[data-sp-blocked]')).toContainText('本店は賭けられません');
  await sp.locator(`[data-sp-lot="${mine[0]}"]`).click();
  await sp.locator(`[data-sp-lot="${mine[1]}"]`).click();
  await shot(page, 'sps-2-pick');
  await sp.locator('[data-sp-ready]').click();
  await expect.poll(() => t.seats.find((s) => s?.pid === 'u1')?.ready).toBe(true);
  // 相手も 2 店を持ち込む → おたがいの店の数と評価額の合計を見て承諾
  now = Date.now();
  spSit(t, 'u2', '二号屋', 'store', now);
  const l2 = spMarketStores(mock.market!, 'u2', mock.now());
  if (!l2.ok) throw new Error(l2.reason);
  spSetLots(t, 'u2', l2.lots, l2.blocked);
  expect(spReady(t, 'u2', l2.limit, l2.cash, now, rand, theirs)).toBeNull();
  expect(t.phase).toBe('consent');
  view();
  await expect(sp.locator('[data-sp-stake]')).toHaveCount(2);
  // 相手の店は、数と評価額の合計だけ（中身は自分の 2 店だけ）
  await expect(sp.locator('[data-sp-consent] .sp-lot')).toHaveCount(2);
  await shot(page, 'sps-3-consent');
  spConsent(t, 'u2', true, now, rand);
  view();
  await sp.locator('[data-sp-accept]').click();
  await expect.poll(() => t.phase).toBe('exchange');
  spExchange(t, 'u2', [], Date.now(), rand);
  await sp.locator('[data-sp-swap]').click();
  await expect(sp).toHaveAttribute('data-sp-phase', 'bet');
  // 相手が 1 店 → 2 店で RAISE。締めで参加費だけが引かれる
  const money0 = c().state.money;
  expect(spBid(t, 'u2', 'raise', 1, Date.now(), rand)).toBeNull();
  view();
  await sp.locator('[data-sp-max]').click();
  await shot(page, 'sps-4-bet');
  await sp.locator('[data-sp-bidbtn="raise"]').click();
  const seat = t.seats.findIndex((s) => s?.pid === 'u1');
  await expect.poll(() => t.seats[seat]!.bid).toBe(2);
  spEnd(t, 'u2', Date.now(), rand);
  after();
  if (t.phase === 'bet') await sp.locator('[data-sp-end]').click();
  await expect(sp).toHaveAttribute('data-sp-phase', 'choice');
  expect(c().state.money).toBe(money0 - 10 * M);
  // 2 人なら、どちらかを選べば勝てる（引き分けの手でない限り）
  const wins = (k: 'strong' | 'weak') => {
    const q = structuredClone(t);
    spChoose(q, 'u1', k, Date.now());
    spTick(q, q.deadline + 1, rand);
    return q.result!.winners.length === 1 && q.result!.winners[0] === seat;
  };
  const pick = wins('strong') ? 'strong' : 'weak';
  expect(wins(pick)).toBe(true);
  await sp.locator(`[data-sp-pick="${pick}"]`).click();
  await expect(sp).toHaveAttribute('data-sp-phase', 'reveal');
  const lostName = storeDisplayName(c('u2').state, c('u2').state.company.stores.find((e) => e.id === t.seats.find((s) => s?.pid === 'u2')!.stake[0]!.id)!);
  // 相手の店の名前は、決着まで自分に届かない
  expect(JSON.stringify(spView(t, 'u1', Date.now()))).not.toContain(lostName);
  next();
  await expect(sp).toHaveAttribute('data-sp-phase', 'result');
  await expect(sp.locator('[data-sp-taken]')).toHaveAttribute('data-sp-taken', '1', { timeout: 10_000 });
  await expect(sp.locator('[data-sp-taken]')).toContainText(lostName);
  await page.waitForTimeout(2500);
  await shot(page, 'sps-5-result');
  expect(c().state.money).toBe(money0 + 10 * M);
  expect(c().state.company.stores).toHaveLength(5);
  expect(c('u2').state.company.stores).toHaveLength(2);
  const got = c().state.company.stores.at(-1)!.id;
  expect(got).toContain('~');
  await sp.locator('[data-sp-leave]').click();
  await expect(sp).toHaveCount(0);

  // 地上に戻ると、端末の会社にもその店が入り、知らせが出る。会社のタブの一覧にも並ぶ
  await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.leave());
  await expect(ug).toBeHidden({ timeout: 15_000 });
  await expect(page.locator('.toast', { hasText: 'を手に入れました（1店）' })).toBeVisible({ timeout: 15_000 });
  await shot(page, 'sps-6-ground');
  await page.locator('.chip.menu').click();
  await page.getByRole('button', { name: '会社', exact: true }).click();
  await expect(page.locator('.manage-body [data-store-row]')).toHaveCount(5);
  // 「企業間の貸し借り」をサーバーから読み終わると、会社のタブは 1 回描き直す（描き直しと重なると、送る相手の行が入れ替わる）
  await expect(page.locator('.manage-body [data-market-credit]')).not.toHaveAttribute('data-market-credit', 'loading');
  await page.locator(`.manage-body [data-store-row="${got}"]`).scrollIntoViewIfNeeded();
  await shot(page, 'sps-7-company');
  await page.keyboard.press('Escape');
  // 次の日: もらった店も営業し、サーバーの確かめを通って受け取られる
  await page.evaluate(async () => (window as unknown as { __jiro: App }).__jiro.host.act({ type: 'nextDay' }));
  expect(await playDay()).toMatchObject({ ok: true });
  await expect.poll(() => mock.commits.length).toBe(2);
  expect(mock.commits[1]).toMatchObject({ ok: true });
  expect(c().state.company.stores.find((e) => e.id === got)!.snapshot!.history.at(-1)).toMatchObject({ day: 2, managed: 'manager' });
});

test('ピットフォール（2026-12-15・盤は横 8・縦 10 に 2026-12-16）: 高級カジノの東の壁の洞窟の台。待っている人の賭け金で受けて座り、相手の盤に罠を置き（盤を押す・おまかせ・確定。通常の穴は 5）、3・2・1 で攻略（歩数などは出さない）。スタートの行を歩き、光る・沈む・ゴールの行に入り、2 人分の賭け金が入る。結果は両方の盤を見られ、もう一度で次の勝負、落ちて 2 人とも失敗なら引き分けで返り、席を立つ', async ({ page }) => {
  test.setTimeout(420_000);
  const mock = mockMarket(page);
  await mock.install();
  const t = pfNewTable('gpf1', 100_000);
  const rand = (n: number) => Math.floor(Math.random() * n);
  let uidN = 0;
  const uid = () => `e2e${++uidN}`;
  const sent: PfAction[] = [];
  let push: ((m: unknown) => void) | null = null;
  const view = () => push?.({ t: 'table', view: pfView(t, 'u1', Date.now()) });
  const c = () => playerCompany(mock.market!, 'u1')!;
  const payAll = () => {
    const keys: string[] = [];
    for (const m of t.payouts) {
      if (m.pid === 'u1') casinoMoney(mock.market!, 'u1', m.amount, m.key, m.memo, mock.now());
      keys.push(m.key);
    }
    pfPayoutsDone(t, keys);
    push?.({ t: 'money', money: c().state.money });
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'table' && m.table === 'gpf1') {
        const o = m as unknown as { rid: string; op: { k: string; amount?: number; action?: PfAction } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        // サーバー（ug-casino.ts の pfOp）と同じ順番
        if (o.op.k === 'sit') {
          const amount = o.op.amount ?? 0;
          const bad = pfSitProblem(t, 'u1', amount);
          if (bad) return res({ ok: false, reason: bad });
          const r = casinoMoney(mock.market!, 'u1', -amount, `pf:sit:${o.rid}`, 'ピットフォール: 賭け金', mock.now());
          if (!r.ok) return res({ ok: false, reason: r.reason });
          const s = pfSit(t, 'u1', '大富豪亭', amount, `pf:sit:${o.rid}`, Date.now());
          if ('error' in s) return res({ ok: false, reason: s.error });
          view();
          res({ ok: true, seat: s.seat, money: r.money });
        } else if (o.op.k === 'leave') {
          pfStand(t, 'u1', uid(), Date.now());
          view();
          payAll();
          res({ ok: true });
        } else if (o.op.k === 'pitfall') {
          const a = o.op.action!;
          sent.push(a);
          if (a.k === 'draft') {
            const bad = pfDraft(t, 'u1', a.p);
            return res(bad ? { ok: false, reason: bad } : { ok: true });
          }
          if (a.k === 'confirm') {
            const bad = pfConfirm(t, 'u1', a.p, Date.now());
            if (bad) return res({ ok: false, reason: bad });
            view();
            return res({ ok: true });
          }
          if (a.k === 'move') {
            const before = t.phase;
            const r = pfMove(t, 'u1', a.dir, a.seq, Date.now());
            if (!r.ok) return res({ ok: false, reason: r.error });
            if (!r.dup) {
              view();
              if (t.phase !== before) payAll();
            }
            return res({ ok: true });
          }
          const r = casinoMoney(mock.market!, 'u1', -t.stake, `pf:again:${o.rid}`, 'ピットフォール: 賭け金（もう一度）', mock.now());
          if (!r.ok) return res({ ok: false, reason: r.reason });
          const err = pfAgain(t, 'u1', `pf:again:${o.rid}`, Date.now());
          if (err) return res({ ok: false, reason: err });
          view();
          res({ ok: true, money: r.money });
        }
        return;
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  c().state.money = 500_000_000;
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥500,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const B2 = UG_B2_Z;
  const gpf1 = UG_MAP.tables.find((x) => x.id === 'gpf1')!;
  expect(gpf1.game).toBe('pitfall');
  expect(gpf1.pos).toEqual({ x: 11.5, z: B2 + 16.5 });
  // ラーメン大王が先に ¥300,000 で座って待っている
  expect(pfSit(t, 'u2', 'ラーメン大王', 300_000, 'k:u2:1', Date.now())).toEqual({ seat: 0 });
  view();
  // 部屋から東の壁の洞窟の入口と台を見る
  await goTo(6.2, B2 + 16.5, Math.PI / 2, -0.12);
  await shot(page, 'pf-1-room-far');
  await goTo(gpf1.pos.x - 1.4, gpf1.pos.z + 2.3, Math.PI / 2 + 0.55, -0.42);
  const card = ug.locator('.ug-card');
  await expect(card).toContainText('ピットフォール ¥100,000〜');
  await expect(card).toContainText('2 人対戦・横 8・縦 10 の洞窟の盤');
  await shot(page, 'pf-2-room-near');
  // 座る: 待っている人の額（¥300,000）で受ける
  await goTo(gpf1.seats[1]!.x, gpf1.seats[1]!.z + 0.4, Math.PI, -0.45);
  await ug.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('.modal').last();
  await expect(dlg).toContainText('ラーメン大王 が賭け金 ¥300,000 で相手を待っています');
  await expect(dlg).toContainText('光ったマスの上下左右のどこかに穴があります');
  await dlg.getByRole('button', { name: '¥30万 で受ける' }).click();
  const pf = page.locator('[data-pf]');
  await expect(pf).toBeVisible();
  expect(t.phase).toBe('placing');
  expect(c().state.money).toBe(499_700_000);
  // 曲は止まる（洞窟の環境音だけ）
  await expectBgm(ug, '');
  await expect(pf.locator('[data-pf-stake]')).toHaveText('賭け金 ¥30万');
  await expect(pf.locator('[data-pf-phase]')).toHaveText('相手の盤に罠を置いてください');
  await expect(pf.locator('[data-pf-seat]')).toHaveCount(2);
  const me = pfSeatOf(t, 'u1');
  expect(me).toBe(1);
  // 操作のボタンが画面と操作の板の中に見えている（背の低い iPhone の横持ちでも、板の外や画面の下に隠れない）
  const fits = async (sel: string) => {
    const b = (await pf.locator(sel).boundingBox())!;
    const p = (await pf.locator('[data-pf-panel]').boundingBox())!;
    const vp = page.viewportSize()!;
    expect(b.y, sel).toBeGreaterThanOrEqual(p.y - 0.5);
    expect(b.y + b.height, sel).toBeLessThanOrEqual(Math.min(vp.height, p.y + p.height) + 0.5);
    expect(b.x + b.width, sel).toBeLessThanOrEqual(Math.min(vp.width, p.x + p.width) + 0.5);
  };
  // 盤を押して通常の穴を 1 つ置き、もう一度押して消す
  const tool = (k: string) => pf.locator(`[data-pf-tool="${k}"]`);
  await expect(tool('normal')).toHaveClass(/on/);
  await expect(tool('normal').locator('small')).toContainText('0/5');
  const box = (await pf.locator('[data-pf-stage]').boundingBox())!;
  const cell = { x: box.x + box.width / 2 + box.height * 0.055, y: box.y + box.height / 2 - box.height * 0.055 };
  await page.mouse.click(cell.x, cell.y);
  await expect(tool('normal').locator('small')).toContainText('1/5');
  // 置いたのは罠の場所（スタートとゴールの行には置けない）
  await expect.poll(() => sent.filter((a) => a.k === 'draft').length).toBeGreaterThan(0);
  await shot(page, 'pf-3-place-one');
  await page.mouse.click(cell.x, cell.y);
  await expect(tool('normal').locator('small')).toContainText('0/5');
  // おまかせで残りを置く → 確定できる
  await expect(pf.locator('[data-pf-confirm]')).toBeDisabled();
  await pf.locator('[data-pf-auto]').click();
  await expect(tool('normal').locator('small')).toContainText('5/5');
  await expect(tool('stealth').locator('small')).toContainText('1/1');
  await expect(tool('fake').locator('small')).toContainText('1/1');
  await expect(pf.locator('[data-pf-path]')).toContainText('手');
  await expect(pf.locator('[data-pf-confirm]')).toBeEnabled();
  // 置いている途中の形は 1 秒に 1 回まで送る。どれも罠の場所だけ
  await expect.poll(() => sent.filter((a) => a.k === 'draft').length).toBeGreaterThan(1);
  expect(sent.filter((a) => a.k === 'draft').length).toBeLessThanOrEqual(4);
  for (const a of sent) if (a.k === 'draft' || a.k === 'confirm') expect([...a.p.normal, a.p.stealth, a.p.fake].filter((c) => c !== null).every(pfIsTrapCell)).toBe(true);
  await shot(page, 'pf-4-place-auto');
  for (const sel of ['[data-pf-tool="normal"]', '[data-pf-tool="erase"]', '[data-pf-auto]', '[data-pf-clear]', '[data-pf-confirm]']) await fits(sel);
  await pf.locator('[data-pf-confirm]').click();
  await expect(pf.locator('[data-pf-phase]')).toHaveText('相手が置き終わるのを待っています');
  expect(t.boards[me]!.placed).not.toBeNull();
  // 相手の盤（自分が進む盤。マスは行 × 8 + 列、行 0 はスタートの行）: 罠の場所の 1 行目の B〜F が通常の穴、G1 がステルス、A2 がフェイク
  const theirs: PfPlacement = { normal: [9, 10, 11, 12, 13], stealth: 14, fake: 16 };
  expect(pfConfirm(t, 'u2', theirs, Date.now())).toBeNull();
  view();
  expect(t.phase).toBe('countdown');
  await expect(pf.locator('[data-pf-banner]')).toContainText(/[123]/);
  await shot(page, 'pf-5-countdown');
  await page.waitForTimeout(Math.max(0, t.deadline - Date.now()) + 50);
  // 効果音の記録を空にしておく（スタートのマスの光の音を数える）
  const pfSfx = () => page.evaluate(() => [...((window as unknown as { __jiro: { ug: { sfx: { log: string[] } } | null } }).__jiro.ug?.sfx.log ?? [])]);
  const pfSfxClear = () => page.evaluate(() => void (window as unknown as { __jiro: { ug: { sfx: { log: string[] } } | null } }).__jiro.ug?.sfx.log.splice(0));
  await pfSfxClear();
  pfTick(t, Date.now(), rand, uid);
  expect(t.phase).toBe('attack');
  // 1 回目の盤は A1（スタートのマスの上）に罠がないので、スタートのマスは光らない
  expect(t.runs[me]!.last).toMatchObject({ cell: PF.start, glow: false });
  expect(t.runs[me]!.warnings).toBe(0);
  view();
  await expect(pf.locator('[data-pf-phase]')).toHaveText('ゴールを目指してください');
  await expect(pf.locator('[data-pf-pos]')).toHaveText('スタート');
  // 攻略中は歩数・光った数・フェイク・時間を出さない（オーナーの指示 2026-12-16）
  await expect(pf.locator('[data-pf-stats]')).toHaveCount(0);
  await expect(pf.locator('[data-pf-attack]')).not.toContainText(/歩数|光った|フェイク|時間/);
  await page.waitForTimeout(700);
  expect(await pfSfx()).not.toContain('pfGlow');
  await shot(page, 'pf-6-attack-start');
  // 攻略の途中で席を立つのは 2 回押す（1 回目は知らせだけ）
  await pf.locator('[data-pf-leave]').click();
  await expect(pf.locator('[data-pf-msg]')).toContainText('攻略の途中で立つと失敗になります');
  await expect(pf.locator('[data-pf-leave]')).toHaveText('本当に立つ（失敗）');
  expect(t.seats[me]!.leaving).toBe(false);
  // 知らせが出ていても、上下左右のボタンは全部見えている
  for (const d of ['u', 'd', 'l', 'r']) await fits(`[data-pf-dir="${d}"]`);
  // 動く: 上（A1: 隣の B1 の穴と A2 のフェイクで光る）→ 上（A2 のフェイク: 沈む）→ 下 ×2 でスタートの行へ →
  // スタートの行を右 ×7（B〜F の下は 1 行目の穴の隣なので光る。G の下はステルスなので光らない）→ H の列を上 ×9 でゴールの行。ボタンとキーを混ぜる
  const step = async (d: 'u' | 'd' | 'l' | 'r', label: string, cellNo: number, key?: string) => {
    if (key) await page.keyboard.press(key);
    else await pf.locator(`[data-pf-dir="${d}"]`).click();
    await expect.poll(() => t.runs[me]!.pos).toBe(cellNo);
    await expect(pf.locator('[data-pf-pos]')).toHaveText(label);
    await page.waitForTimeout(260);
  };
  await step('u', 'A1', 8);
  await expect.poll(() => t.runs[me]!.warnings).toBe(1);
  await step('u', 'A2', 16);
  await expect.poll(() => t.runs[me]!.fakeSteps).toBe(1);
  await page.waitForTimeout(250);
  await shot(page, 'pf-7-fake-sink');
  await step('d', 'A1', 8, 'ArrowDown');
  await step('d', 'スタート', 0);
  await expect(pf.locator('[data-pf-pos]')).toHaveClass(/long/);
  for (let x = 1; x <= 7; x++) await step('r', 'スタート', x, x % 2 === 1 ? 'ArrowRight' : undefined);
  expect(t.runs[me]!.warnings).toBe(6);
  await shot(page, 'pf-8-glows');
  for (let y = 1; y <= 8; y++) await step('u', `H${y}`, y * 8 + 7, y % 2 === 1 ? 'KeyW' : undefined);
  await pf.locator('[data-pf-dir="u"]').click();
  // ゴールの行（H の上）: 勝ち（2 人分 ¥60万）。罠の正体と歩いた道が出る
  await expect.poll(() => t.phase).toBe('result');
  expect(t.result!.winner).toBe(me);
  expect(t.runs[me]!.pos).toBe(79);
  expect(t.runs[me]!.moves).toBe(20);
  expect(t.runs[me]!.warnings).toBe(6);
  await page.waitForTimeout(400);
  await shot(page, 'pf-9-goal');
  await expect(pf.locator('[data-pf-outcome]')).toHaveAttribute('data-pf-outcome', 'win');
  await expect(pf.locator('[data-pf-result]')).toContainText('あなたの勝ち！');
  // 結果には歩数・光・フェイクを出す（消したのは攻略中の表示だけ）
  await expect(pf.locator('[data-pf-result]')).toContainText('20 歩');
  await expect(pf.locator('[data-pf-result]')).toContainText('光 6・フェイク 1');
  await expect(pf.locator('[data-pf-result]')).toContainText('相手が先にゴール');
  await expect.poll(() => c().state.money).toBe(500_300_000);
  await expect(pf.locator('[data-pf-board="attacked"]')).toHaveClass(/on/, { timeout: 5000 });
  await shot(page, 'pf-10-result-attacked');
  await pf.locator('[data-pf-board="mine"]').click();
  await expect(pf.locator('[data-pf-board="mine"]')).toHaveClass(/on/);
  await shot(page, 'pf-11-result-mine');
  // 送ったのは 1 歩ずつ（番号 1〜20 が 1 回ずつ）
  const moves = sent.filter((a): a is Extract<PfAction, { k: 'move' }> => a.k === 'move');
  expect(moves.map((a) => a.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  // もう一度（同じ ¥30万を払う）→ 相手も押して次の勝負
  await expect(pf.locator('[data-pf-again]')).toContainText('賭け金 ¥30万');
  await pf.locator('[data-pf-again]').click();
  await expect(pf.locator('[data-pf-again]')).toContainText('もう一度 ✓');
  expect(c().state.money).toBe(500_000_000);
  expect(pfAgain(t, 'u2', 'k:u2:2', Date.now())).toBeNull();
  view();
  expect(t.phase).toBe('placing');
  await expect(pf.locator('[data-pf-phase]')).toHaveText('相手の盤に罠を置いてください');
  await expect(tool('normal').locator('small')).toContainText('0/5');
  await pf.locator('[data-pf-auto]').click();
  await pf.locator('[data-pf-confirm]').click();
  await expect(pf.locator('[data-pf-phase]')).toHaveText('相手が置き終わるのを待っています');
  // 2 回目の相手の盤: A1（マス 8）が通常の穴（上へ 1 歩で落ちる）
  expect(pfConfirm(t, 'u2', { normal: [8, 18, 27, 36, 45], stealth: 10, fake: 11 }, Date.now())).toBeNull();
  view();
  await page.waitForTimeout(Math.max(0, t.deadline - Date.now()) + 50);
  await pfSfxClear();
  pfTick(t, Date.now(), rand, uid);
  // スタートのマスでも光る（オーナーの確認 2026-12-16）: スタートのマスのとなりは右どなりのスタートの行のマス（B 列の手前）と上の A1。A1 が通常の穴なので、
  // 攻略が始まった瞬間（まだ 1 歩も動いていない）にスタートのマスが光り、光った数は 1
  expect(t.runs[me]!.last).toMatchObject({ seq: 0, cell: PF.start, glow: true });
  expect(t.runs[me]!.warnings).toBe(1);
  expect(t.runs[me]!.moves).toBe(0);
  view();
  await expect(pf.locator('[data-pf-phase]')).toHaveText('ゴールを目指してください');
  await expect(pf.locator('[data-pf-pos]')).toHaveText('スタート');
  // 画面でも光る（光の音が鳴る。光がいちばん大きい所で撮る）
  await expect.poll(pfSfx).toContain('pfGlow');
  await page.waitForTimeout(450);
  await shot(page, 'pf-12a-start-glow');
  await page.waitForTimeout(50);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => t.runs[me]!.status).toBe('fell');
  await expect(pf.locator('[data-pf-phase]')).toHaveText('相手の結果を待っています');
  await expect(pf.locator('[data-pf-msg]')).toContainText('落ちてしまいました');
  await page.waitForTimeout(700);
  await shot(page, 'pf-12-fell');
  // 落ちたあとは動けない
  await expect(pf.locator('[data-pf-dir="u"]')).toBeDisabled();
  // 相手も時間切れ → 2 人とも失敗で引き分け（賭け金が返る）
  t.deadline = Date.now() - 1;
  pfTick(t, Date.now(), rand, uid);
  expect(t.phase).toBe('result');
  expect(t.result!.winner).toBe(-1);
  view();
  payAll();
  await expect(pf.locator('[data-pf-outcome]')).toHaveAttribute('data-pf-outcome', 'draw');
  await expect(pf.locator('[data-pf-result]')).toContainText('引き分け');
  await expect.poll(() => c().state.money).toBe(500_300_000);
  await page.waitForTimeout(2600);
  await shot(page, 'pf-13-draw');
  // 縦長の画面（盤が上・板が下）
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await page.waitForTimeout(700);
  await shot(page, 'pf-14-result-portrait');
  await page.setViewportSize(vp);
  await page.waitForTimeout(300);
  // 席を立つ（結果の間はすぐ）→ 歩けるようになり、高級カジノの曲に戻る
  await pf.locator('[data-pf-leave]').click();
  await expect(pf).toHaveCount(0);
  expect(t.seats.some((x) => x?.pid === 'u1')).toBe(false);
  await expectBgm(ug, 'grand');
  expect(PF.attackMs).toBe(120_000);
});

test('VIP HIGH ROLLER（統合カジノ G9 2026-12-15）: 24m×14m の部屋に専用の台（ルーレット・BJ ¥1億〜・ポーカー ¥5,000万/1億）と専属ディーラー（名前つき）。座った人に会社名で挨拶し、大きく勝つと拍手。ラウンジのソファに座るとウェイターがシャンパンを運び、歩こうとすると立つ', async ({ page }) => {
  test.setTimeout(240_000);
  const mock = mockMarket(page);
  await mock.install();
  const V = UG_MAP.floors.find((f) => f.id === 'vip')!.z0;
  const bj = bjNewTable('vbj1', 100_000_000, () => 0);
  const lounge: number[] = [];
  let push: ((m: unknown) => void) | null = null;
  const me = { pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null as string | null, gs: 0 };
  // ほかの人: ライバル亭はひじ掛け椅子に前から座っている（グラスを持っている）、株式会社とんこつはポーカーの台のそば
  const a5 = UG_MAP.vip.lounge[5]!;
  const others = [
    { pid: 'u2', name: 'ライバル亭', x: a5.x, z: a5.z, yaw: a5.yaw, mv: false, g: 'sit', gs: 1 },
    { pid: 'u3', name: '株式会社とんこつ', x: 2.6, z: V + 9.6, yaw: Math.PI / 2, mv: false, g: null, gs: 0 },
  ];
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [me, ...others] }));
        ws.send(JSON.stringify({ t: 'table', view: bjView(bj) }));
      }
      if (m.t === 'lounge') {
        // 本物のサーバーと同じく、近さを確かめてから席の所へ動かす（立つときは席の前へ）
        const o = m as unknown as { rid: string; seat: number };
        lounge.push(o.seat);
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        if (o.seat < 0) {
          const cur = UG_MAP.vip.lounge.find((l) => l.x === me.x && l.z === me.z);
          if (cur) Object.assign(me, { x: cur.stand.x, z: cur.stand.z, g: null });
          ws.send(JSON.stringify({ t: 'correct', x: me.x, z: me.z }));
          ws.send(JSON.stringify({ t: 'members', m: [me] }));
          return res({ ok: true });
        }
        const ls = UG_MAP.vip.lounge[o.seat]!;
        const at = (pos as { x: number; z: number } | null) ?? me;
        if (!ugLoungeNear(o.seat, at, 0.6)) return res({ ok: false, reason: '席に近づいてください' });
        Object.assign(me, { x: ls.x, z: ls.z, yaw: ls.yaw, g: 'sit', gs: me.gs + 1 });
        ws.send(JSON.stringify({ t: 'correct', x: ls.x, z: ls.z }));
        ws.send(JSON.stringify({ t: 'members', m: [me] }));
        res({ ok: true });
      }
      if (m.t === 'pos') pos = { x: m.x as number, z: m.z as number };
      if (m.t === 'bar') {
        // ラウンジのシャンパンを飲む（地下のバー 2026-12-24）
        const o = m as unknown as { rid: string; op: BarOp };
        champ.push(o.op);
        champLeft -= o.op.k === 'sip' && o.op.all ? champLeft : 1;
        ws.send(JSON.stringify({ t: 'members', m: [{ ...me, dk: 22.5 * (3 - champLeft) }] }));
        ws.send(JSON.stringify({ t: 'res', rid: o.rid, ok: true, bar: { left: champLeft } }));
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  const champ: BarOp[] = [];
  let champLeft = 3;
  let pos: { x: number; z: number } | null = null;
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  const goTo = async (x: number, z: number, yaw: number, pitch: number, wait = 900) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('vip');
    await page.waitForTimeout(wait);
  };
  const look = (yaw: number, pitch: number) =>
    page.evaluate(
      ([yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [yaw, pitch] as const,
    );
  // 部屋を見回す（扉から北・ラウンジ・専用の台・シャンパンバー・ポーカー）
  await goTo(0, V + 1.4, 0, 0.02);
  await expect(ug).toHaveAttribute('data-ug-level', 'vip');
  await expect(ug.locator('.ug-title')).toContainText('VIP HIGH ROLLER');
  // VIP の部屋を歩く間は夜のジャズ・ピアノトリオ（オーナーの判断 2026-12-15）
  await expectBgm(ug, 'vip');
  await shot(page, 'g9-1-entrance');
  await goTo(-4.6, V + 9.8, Math.atan2(-5.4, -4.8), -0.12);
  await shot(page, 'g9-2-lounge');
  await goTo(-0.8, V + 7.4, Math.PI / 2, -0.08);
  await shot(page, 'g9-3-tables');
  await goTo(-6.4, V + 9.6, Math.atan2(-3.8, 3.3), -0.05);
  await shot(page, 'g9-4-bar');
  await goTo(0.9, V + 6.6, -Math.PI / 2, -0.25);
  await shot(page, 'g9-5-poker');
  // ラウンジのソファ（西の壁ぞいの 1 番目）に座る
  const act = ug.locator('.ug-act');
  const s0 = UG_MAP.vip.lounge[0]!;
  await goTo(s0.stand.x + 0.2, s0.stand.z, -Math.PI / 2, -0.55);
  await expect(ug.locator('.focus-label')).toHaveText('ソファ');
  await expect(act).toHaveAttribute('aria-label', '座る');
  await act.click();
  await expect(act).toHaveAttribute('aria-label', '立つ');
  await expect(act).toHaveAttribute('data-ug-lounge', '0');
  // ラウンジに座っても台のゲームではないので、曲は VIP の部屋のまま
  await expectBgm(ug, 'vip');
  expect(lounge).toEqual([0]);
  const p1 = await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.pos);
  expect(p1).toEqual({ x: s0.x, z: s0.z });
  // ソファから部屋を見る（ウェイターがバーのわきから来る）
  await look(0.55, -0.12);
  await page.waitForTimeout(5200);
  await shot(page, 'g9-6-waiter-coming');
  await look(Math.PI / 2 + 0.35, -0.2);
  // ウェイターは実際の時間で歩く（遅いソフトウェアの描画〔1 秒に 2〜5 枚〕でも遅れない。2026-12-22）
  await expect(page.locator('.toast').filter({ hasText: 'シャンパンをどうぞ' })).toBeVisible({ timeout: 45_000 });
  await page.waitForTimeout(300);
  await shot(page, 'g9-7-served');
  // シャンパンを飲む（1 口 → 飲み干す。飲むと少し酔い、空になると次のグラスを待つ。2026-12-24）
  await ug.locator('[data-ug-sip="one"]').click();
  await expect(ug.locator('[data-ug-sip="one"]')).toHaveAttribute('aria-label', '飲む 2/3');
  await expect(ug.locator('[data-ug-drunk]')).toContainText('ほろ酔い');
  await page.waitForTimeout(1300);
  await ug.locator('[data-ug-sip="all"]').click();
  await expect(ug.locator('.ug-glass-wait')).toContainText('次のグラスまで');
  expect(champ).toEqual([{ k: 'sip' }, { k: 'sip', all: true }]);
  // 座っている間は「立つ」だけ（身ぶりのボタンは出さない）。歩こうとすると立つ（ここではボタンで）
  await expect(ug.locator('.ug-gest-btn')).toBeHidden();
  await act.click();
  await expect(act).not.toHaveAttribute('data-ug-lounge');
  expect(lounge).toEqual([0, -1]);
  const p2 = await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.pos);
  expect(p2).toEqual(s0.stand);
  await expect(ug.locator('.ug-gest-btn')).toBeVisible();
  // 専属ディーラー: 株式会社とんこつが BJ に座ると、エレナが会社名で挨拶しておじぎ（頭の上に吹き出し）
  const vbj = UG_MAP.tables.find((t) => t.id === 'vbj1')!;
  expect(vbj.host).toEqual({ name: 'エレナ', female: true });
  expect(vbj.minBet).toBe(100_000_000);
  await goTo(2.4, V + 10.2, Math.PI / 2, -0.12, 200);
  bjSit(bj, 'u3', '株式会社とんこつ', Date.now());
  push!({ t: 'table', view: bjView(bj) });
  await page.waitForTimeout(900);
  await shot(page, 'g9-8-greet');
  // 大きく勝つと拍手（台の最低額の 5 倍以上）
  push!({ t: 'vres', tb: 'vbj1', r: [{ pid: 'u3', name: '株式会社とんこつ', net: 600_000_000 }] });
  await page.waitForTimeout(1200);
  await shot(page, 'g9-9-clap');
  // 自分が大きく勝ったときは、画面にもディーラーの言葉を出す
  push!({ t: 'vres', tb: 'vbj1', r: [{ pid: 'u1', name: '大富豪亭', net: 500_000_000 }] });
  await expect(page.locator('.toast').filter({ hasText: '♛ エレナ「' }).filter({ hasText: '大富豪亭' })).toBeVisible();
});

test('VIP の客と探偵（統合修正 v2.0 VIP-001〜004）: VIP の部屋で富豪と婦人が立ち話をし、壁ぎわの紳士（探偵）に話しかけると依頼の画面。LEVEL 3 の調査を頼むと料金が引かれて報告書が届き、自分の店を秘匿すると、ほかの会社の画面の店の数から消え、会社のタブに「秘匿中」が出る。客は話しかけると吹き出しで世間話、闇商人は闇取引所の品を出す', async ({ page }) => {
  test.setTimeout(240_000);
  const mock = mockMarket(page);
  await mock.install();
  const V = UG_MAP.floors.find((f) => f.id === 'vip')!.z0;
  const me = { pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null as string | null, gs: 0 };
  const ops: IntelOp[] = [];
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [me] }));
      if (m.t === 'intel') {
        // 本物のサーバーと同じく、市場（core の intelOp）が料金・報告・秘匿を決める（同じ rid は一度だけ）
        const o = m as unknown as { rid: string; op: IntelOp };
        ops.push(o.op);
        const r = intelOp(mock.market!, 'u1', o.op, `u1:${o.rid}`, mock.now());
        ws.send(JSON.stringify(r.ok ? { t: 'res', rid: o.rid, ok: true, money: r.money, intel: r.view, text: r.text, report: r.report } : { t: 'res', rid: o.rid, ok: false, reason: r.reason }));
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null; leave(): void } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  const company = () => playerCompany(mock.market!, 'u1')!;
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  // 会社のお金は 300 億円（VIP の常連。入ったときの端末との差はなし）。今日の VIP の入場料は払ってある（入場の流れは G1 の試験で見る）
  company().state.money = 30_000_000_000;
  delete company().underground!.offset;
  company().ugVipDay = jstDateKey(mock.now());
  const goTo = async (x: number, z: number, yaw: number, pitch: number, wait = 900) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('vip');
    await page.waitForTimeout(wait);
  };
  const act = ug.locator('.ug-act');
  const label = ug.locator('.focus-label');
  const confirmOk = () => page.locator('.modal-overlay').last().locator('.modal .row.end .btn').last();
  // 部屋の北の中央: 富豪と社交界の婦人の立ち話と、そのそばの壁ぎわの紳士（探偵）
  await goTo(0.3, V + 7.4, 0, 0.0, 1600);
  await shot(page, 'p5-1-vip-guests');
  // 社交界の婦人に話しかける: 吹き出しで世間話（話すたびに次の話題。探偵のヒント）
  const soc = UG_MAP.npcs.find((n) => n.id === 'vipSocialite')!;
  await goTo(soc.pos.x, soc.pos.z - 1.6, 0, 0.1, 300);
  await expect(label).toHaveText('社交界の婦人');
  await expect(act).toHaveAttribute('aria-label', '話す');
  await act.click();
  await expect(page.locator('.toast').filter({ hasText: '社交界の婦人「' })).toBeVisible();
  await act.click();
  await expect(page.locator('.toast').filter({ hasText: '壁ぎわの紳士' })).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, 'p5-2-socialite-talk');
  // 紳士（探偵）に話しかける: 依頼の画面（調べる会社と、払う額のバーだけ。どの額でどの LEVEL かは出さない。2026-12-25）
  const det = UG_MAP.npcs.find((n) => n.guest === 'detective')!;
  await goTo(det.pos.x, det.pos.z - 1.3, 0, -0.05, 300);
  await expect(label).toHaveText('紳士');
  await act.click();
  const intel = page.locator('[data-ug-intel]');
  await expect(intel).toBeVisible();
  await expect(intel).toContainText('探偵 霧島');
  // LEVEL は選べない（案内だけ。額は書かない）
  await expect(intel.locator('button[data-intel-level]')).toHaveCount(0);
  await expect(intel.locator('[data-intel-guide]')).toContainText('LEVEL 4');
  await expect(intel.locator('[data-intel-guide]')).not.toContainText('億');
  expect(ops).toEqual([{ k: 'view' }]);
  // 左端は 1 億円、右端は所持金（300 億円）。バーを動かすと頼むボタンの額も変わる
  await expect(intel.locator('[data-pay-out]')).toHaveText('¥1億');
  await expect(intel.locator('[data-pay-step="-1"]')).toBeDisabled();
  await payTo(intel, 'max');
  await expect(intel.locator('[data-pay-out]')).toHaveText('¥300億');
  await expect(intel.locator('[data-pay-step="1"]')).toBeDisabled();
  await payTo(intel, '¥20億');
  await expect(intel.locator('[data-intel-probe]')).toHaveText('¥20億で頼む');
  const target = await intel.locator('[data-intel-target]').inputValue();
  await shot(page, 'p5-3-detective-ask');
  // 20 億円で頼む: 確かめてから、調査中の演出のあと報告書が開く（LEVEL 3 だったことは報告書で分かる）
  await intel.locator('[data-intel-probe]').click();
  await expect(page.locator('.modal-overlay').last()).toContainText('2,000,000,000');
  await expect(page.locator('.modal-overlay').last()).not.toContainText('LEVEL');
  await confirmOk().click();
  await expect(intel.locator('[data-intel-working]')).toBeVisible();
  await expect(intel.locator('[data-intel-detail]')).toBeVisible();
  await expect(intel.locator('[data-intel-stamp]')).toContainText('調査時点');
  await expect(intel.locator('[data-intel-fact="stores"]')).toBeVisible();
  await expect(intel.locator('[data-intel-fact="netAssets"]')).toBeVisible();
  await expect(intel.locator('[data-intel-tab="reports"]')).toContainText('報告書（1）');
  expect(ops[1]).toEqual({ k: 'probe', target, fee: 2_000_000_000 });
  await expect(intel.locator('[data-intel-detail]').locator('xpath=..')).toContainText('LEVEL 3');
  expect(company().state.transactions.filter((t) => t.type === 'intel').map((t) => t.amount)).toEqual([-2_000_000_000]);
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥28,000,000,000');
  await page.waitForTimeout(300);
  await shot(page, 'p5-4-detective-report');
  // 店の秘匿: 本店を 3 日（1 日 5,000 万円）。ほかの会社の画面では店の数に入らず、本店の地域も出ない
  await intel.locator('[data-intel-tab="hide"]').click();
  const home = company().state.company.stores[0]!.id;
  await expect(intel.locator(`[data-intel-hide-state="${home}"]`)).toHaveText('公開中');
  await intel.locator(`[data-intel-days="${home}"]`).evaluate((el) => {
    const i = el as HTMLInputElement;
    i.value = '3';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(intel.locator(`[data-intel-store="${home}"]`)).toContainText('1.5億');
  await intel.locator(`[data-intel-hide="${home}"]`).click();
  await expect(page.locator('.modal-overlay').last()).toContainText('150,000,000');
  await confirmOk().click();
  await expect(intel.locator(`[data-intel-hide-state="${home}"]`)).toContainText('秘匿中');
  await expect(intel.locator(`[data-intel-hide="${home}"]`)).toHaveText('延ばす');
  await expect(intel.locator('[data-intel-contract]')).toHaveCount(1);
  expect([...hiddenStoreIds(mock.market!, company().id, mock.now())]).toEqual([home]);
  const others = marketView(mock.market!, null, mock.now()).companies.find((c) => c.id === company().id)!;
  expect([others.storeCount, others.homeArea]).toEqual([0, '非公開']);
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥27,850,000,000');
  await shot(page, 'p5-5-hide-store');
  await intel.locator('[data-intel-close]').click();
  await expect(intel).toBeHidden();
  // 闇商人（南東の角）: 闇取引所と同じ品
  const br = UG_MAP.npcs.find((n) => n.guest === 'broker')!;
  await goTo(br.pos.x - 1.3, br.pos.z, Math.PI / 2, -0.05, 300);
  await expect(label).toHaveText('闇商人（闇取引所）');
  await expect(act).toHaveAttribute('aria-label', '取引');
  await act.click();
  await expect(page.locator('[data-ug-shop]')).toBeVisible();
  await expect(page.locator('[data-ug-shop] [data-ug-item]')).toHaveCount(11);
  await page.locator('[data-ug-shop-close]').click();
  // 地上へ戻ると、会社のタブの店の一覧に「秘匿中」の印
  await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.leave());
  await expect(ug).toBeHidden({ timeout: 15_000 });
  await page.locator('.chip.menu').click();
  await page.getByRole('button', { name: '会社', exact: true }).click();
  await expect(page.locator(`.manage-body [data-store-hidden="${home}"]`)).toContainText('秘匿中（あと3日）');
  await shot(page, 'p5-6-company-hidden');
});

test('VIP の緑色の魔人（統合修正 v2.0 VIP-005・006）: VIP の部屋の北東の角にローブ姿で立つ魔人に話しかけると依頼の画面。会社・店・内容（L1〜L3）と払う額（最低料金の 1〜10 倍・成功率 30〜85%）を選んで頼むと料金が引かれ、記録に「実行待ち」が出る。同じ店に 2 件目は頼めず、済んだ依頼は結果（奪った額など）が出る', async ({ page }) => {
  test.setTimeout(240_000);
  const mock = mockMarket(page);
  await mock.install();
  const V = UG_MAP.floors.find((f) => f.id === 'vip')!.z0;
  const me = { pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null as string | null, gs: 0 };
  const ops: SabotageOp[] = [];
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [me] }));
      if (m.t === 'sabotage') {
        // 本物のサーバーと同じく、市場（core の sabotageOp）が料金・成功・記録を決める（同じ rid は一度だけ。成功の乱数は 0.1 = 成功）
        const o = m as unknown as { rid: string; op: SabotageOp };
        ops.push(o.op);
        const r = sabotageOp(mock.market!, 'u1', o.op, `u1:${o.rid}`, mock.now(), 0.1);
        ws.send(JSON.stringify(r.ok ? { t: 'res', rid: o.rid, ok: true, money: r.money, sabotage: r.view, text: r.text } : { t: 'res', rid: o.rid, ok: false, reason: r.reason, ...(r.view ? { sabotage: r.view } : {}) }));
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null; leave(): void } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, 'u1')!.openDay?.gameDate ?? null).toBe(2);
  const company = () => playerCompany(mock.market!, 'u1')!;
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  // 会社のお金は 300 億円。今日の VIP の入場料は払ってある（入場の流れは G1 の試験で見る）
  company().state.money = 30_000_000_000;
  delete company().underground!.offset;
  company().ugVipDay = jstDateKey(mock.now());
  const goTo = async (x: number, z: number, yaw: number, pitch: number, wait = 900) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('vip');
    await page.waitForTimeout(wait);
  };
  const act = ug.locator('.ug-act');
  const label = ug.locator('.focus-label');
  const confirmOk = () => page.locator('.modal-overlay').last().locator('.modal .row.end .btn').last();
  // 北東の角のローブ姿の客（緑色の魔人）。VIP の部屋ではローブを着て立っているだけ
  const dm = UG_MAP.npcs.find((n) => n.guest === 'demon')!;
  await goTo(dm.pos.x - 2.6, dm.pos.z - 2.6, Math.PI / 4, 0.02, 1600);
  await shot(page, 'p6-1-vip-demon');
  await goTo(dm.pos.x - 0.9, dm.pos.z - 0.9, Math.PI / 4, 0.0, 400);
  await expect(label).toHaveText('緑色の魔人');
  await expect(act).toHaveAttribute('aria-label', '話す');
  await act.click();
  const sab = page.locator('[data-ug-sabotage]');
  await expect(sab).toBeVisible();
  await expect(sab).toContainText('緑色の魔人');
  // 工作は選べない（案内だけ。額も成功率も書かない。2026-12-25）
  await expect(sab.locator('button[data-sab-level]')).toHaveCount(0);
  await expect(sab.locator('[data-sab-guide]')).toContainText('店舗破壊');
  await expect(sab.locator('[data-sab-guide]')).not.toContainText(/億|成功率/);
  expect(ops).toEqual([{ k: 'view' }]);
  // 狙う会社（ほかの会社。自分は出ない）。探偵に調べてもらう前は、店を選べない（LEVEL 3・4 の報告に載った店だけ。2026-12-16）
  const target = await sab.locator('[data-sab-target]').inputValue();
  expect(target).not.toBe(company().id);
  await expect(sab.locator('[data-sab-nostore]')).toContainText('探偵の LEVEL 3・4');
  await expect(sab.locator('[data-sab-store]')).toHaveCount(0);
  await shot(page, 'p6-1b-demon-nostore');
  // 探偵の LEVEL 3 で調べた（探偵の画面の流れは PHASE 5 の試験で見る）: 魔人の画面を開き直すと、その会社の店（場所つき）が選べる
  await sab.locator('[data-sab-close]').click();
  await expect(sab).toBeHidden();
  const probed = intelOp(mock.market!, 'u1', { k: 'probe', target, fee: INTEL.defaultFees[2]! }, 'u1:scout', mock.now());
  expect(probed.ok, JSON.stringify(probed.ok ? null : probed.reason)).toBe(true);
  company().state.money = 30_000_000_000;
  await act.click();
  await expect(sab).toBeVisible();
  await sab.locator('[data-sab-target]').selectOption(target);
  const store = sab.locator('[data-sab-store]').first();
  await expect(store).toContainText('本店');
  await expect(store.locator('.sab-place')).not.toBeEmpty();
  await store.click();
  await expect(store).toHaveClass(/on/);
  // 払う額だけを決める（150 億円 = 強盗になる額。画面には出ない）
  await expect(sab.locator('[data-pay-out]')).toHaveText('¥10億');
  await payTo(sab, '¥150億');
  await expect(sab.locator('[data-sab-order]')).toHaveText('¥150億で頼む');
  await shot(page, 'p6-2-demon-ask');
  await sab.locator('[data-sab-order]').click();
  await expect(page.locator('.modal-overlay').last()).toContainText('15,000,000,000');
  await expect(page.locator('.modal-overlay').last()).not.toContainText(/強盗|%/);
  await confirmOk().click();
  await expect(sab.locator('[data-sab-working]')).toBeVisible();
  await shot(page, 'p6-3-demon-working');
  await expect(sab.locator('[data-sab-working]')).toBeHidden();
  await expect(page.locator('.toast').filter({ hasText: '緑色の魔人が引き受けました' })).toBeVisible();
  const placed = ops.find((o): o is Extract<SabotageOp, { k: 'order' }> => o.k === 'order')!;
  const token = placed.store;
  expect(placed).toEqual({ k: 'order', target, store: token, fee: 15_000_000_000 });
  expect(company().state.transactions.filter((t) => t.type === 'sabotage').map((t) => t.amount)).toEqual([-15_000_000_000]);
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥15,000,000,000');
  const job = sab.locator('[data-sab-job]');
  await expect(job).toHaveCount(1);
  await expect(job.first()).toHaveAttribute('data-sab-status', 'pending');
  await expect(job.first()).toContainText('実行待ち');
  // 何をするかは、実行のあとまで分からない
  await expect(job.first()).toContainText('何をするかは魔人しだい');
  await expect(job.first()).not.toContainText(/強盗|成功率/);
  const book = mock.market!.sabotage!.jobs;
  expect(book.map((j) => [j.status, j.level, j.fee, j.success, j.requesterId])).toEqual([['pending', 2, 15_000_000_000, true, company().id]]);
  await shot(page, 'p6-4-demon-jobs');
  // 同じ店にもう 1 件は頼めない（店のボタンに「実行待ち」）
  await sab.locator('[data-sab-tab="ask"]').click();
  await sab.locator('[data-sab-target]').selectOption(target);
  await expect(sab.locator(`[data-sab-store="${token}"]`)).toContainText('実行待ち');
  await expect(sab.locator(`[data-sab-store="${token}"]`)).toBeDisabled();
  // 済んだ依頼（相手の営業日に強盗が成功し、奪った売上が会社に入った）は結果が出る
  book[0]!.status = 'done';
  book[0]!.result = { day: book[0]!.day, robbed: 3_200_000, paid: 3_200_000, injured: 2 };
  await sab.locator('[data-sab-close]').click();
  await expect(sab).toBeHidden();
  await act.click();
  await expect(sab).toBeVisible();
  await sab.locator('[data-sab-tab="jobs"]').click();
  await expect(sab.locator('[data-sab-job]').first()).toHaveAttribute('data-sab-status', 'done');
  await expect(sab.locator('[data-sab-job]').first()).toHaveAttribute('data-sab-success', '1');
  await expect(sab.locator('[data-sab-job]').first()).toContainText('強盗');
  await expect(sab.locator('[data-sab-job]').first()).toContainText('¥3,200,000を奪って会社に入れた');
  await expect(sab.locator('[data-sab-job]').first()).toContainText('従業員 2人 がけが');
  await shot(page, 'p6-5-demon-done');
  await sab.locator('[data-sab-close]').click();
  await expect(sab).toBeHidden();
});

test('16 人の地下（統合カジノ G10）: 地下1階に自分と 15 人がいて、15 人が 1 秒に 4 回動いても止まらずに描け、1 人ふえるごとの描画の回数が決まった数におさまる（iPhone の重さの目安）', async ({ page }) => {
  test.setTimeout(120_000);
  const mock = mockMarket(page);
  await mock.install();
  const others = Array.from({ length: 15 }, (_, i) => ({ pid: `o${i}`, name: `相席の会社${i + 1}`, x: -3 + (i % 5) * 1.5, z: -1.2 + Math.floor(i / 5) * 1.4 }));
  const view = (o: (typeof others)[number], k: number) => {
    const a = k * 0.25 + Number(o.pid.slice(1));
    return { pid: o.pid, name: o.name, x: o.x + Math.cos(a) * 0.4, z: o.z + Math.sin(a) * 0.4, yaw: a, mv: true, g: null, gs: 0 };
  };
  let timer: ReturnType<typeof setInterval> | null = null;
  let sent = 0;
  let join = () => {};
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
      }
      if (m.t === 'leave') {
        if (timer) clearInterval(timer);
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
    // 15 人が入ってきて、1 秒に 4 回動く（サーバーの members と同じ形）
    join = () => {
      let k = 0;
      timer = setInterval(() => {
        k++;
        sent++;
        ws.send(JSON.stringify({ t: 'members', m: others.map((o) => view(o, k)) }));
      }, 250);
    };
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  // 描画の回数・三角形の数（最後の 1 枚）と、3 秒で何枚描けたか
  const measure = () =>
    page.evaluate(async () => {
      type R = { info: { render: { calls: number; triangles: number }; memory: { geometries: number; textures: number } } };
      const r = (window as unknown as { __jiro: { world: { renderer: R } } }).__jiro.world.renderer;
      let frames = 0;
      let worst = 0;
      let last = performance.now();
      const t0 = last;
      await new Promise<void>((done) => {
        const step = () => {
          const now = performance.now();
          worst = Math.max(worst, now - last);
          last = now;
          frames++;
          if (now - t0 < 3000) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      });
      return { calls: r.info.render.calls, tris: r.info.render.triangles, geo: r.info.memory.geometries, tex: r.info.memory.textures, fps: frames / 3, worst };
    });
  const alone = await measure();
  join();
  await expect(ug.locator('.ug-count')).toHaveText(/👥 16\//);
  await page.waitForTimeout(800);
  let crowd = await measure();
  // 3 秒で 5〜10 枚しか描けない機械では、1 枚の差で結果が変わる。ほかの処理で一時的に遅れただけなら、測り直せば戻る
  for (let i = 0; i < 2 && crowd.fps <= Math.min(10, alone.fps * 0.5); i++) crowd = await measure();
  console.log(`[16人] ${test.info().project.name} 1人: ${JSON.stringify(alone)} / 16人: ${JSON.stringify(crowd)} / 送った members ${sent}`);
  await shot(page, 'ug-16-members');
  // 15 人ふえても、1 人あたりの描画の回数・三角形・画像はおさまる（人形・名札）。
  // 2026-12-15 の測り: 1 人 64 回・2.5 万三角形 → 16 人 94 回・4.6 万三角形（1 人あたり 2 回・約 1,400 三角形・画像 2 枚。人形の形は使い回し）
  const perAvatar = (crowd.calls - alone.calls) / 15;
  expect(perAvatar).toBeLessThanOrEqual(4);
  expect((crowd.tris - alone.tris) / 15).toBeLessThanOrEqual(3000);
  expect((crowd.tex - alone.tex) / 15).toBeLessThanOrEqual(3);
  // 描くのが止まらない（ソフトウェアの描画でも、1 人のときの半分より落ちない）
  expect(crowd.fps).toBeGreaterThan(Math.min(10, alone.fps * 0.5));
  expect(sent).toBeGreaterThan(8);
  expect(errors).toEqual([]);
  if (timer) clearInterval(timer);
});

test('ニム零式（2026-12-23）: 高級カジノの黒と金の 4 人卓。観戦・参加の確認・抽選・賭け・ツケ・賭け金の確定・札の提出・分配・途中で席を立って戻る・3 ラウンドの総合結果・戦績まで通る', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const mock = mockMarket(page);
  await mock.install();
  const M = 1_000_000;
  let t: NzTable = nzNewTable('gnz1');
  // 決まった乱数（配る札を同じにする）
  let seed = 41;
  const rand = (n: number) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  };
  let match = 0;
  // 台の時計。待ち時間を飛ばした分だけ進める（端末には、この時計での「今」が届く）
  let skew = 0;
  const clock = () => Date.now() + skew;
  let watching = 1;
  const sent: NzAction[] = [];
  const watch: boolean[] = [];
  const asked: string[] = [];
  const charges: number[] = [];
  let stat: CasinoStatRow | null = null;
  let recorded = 0;
  let push: ((m: unknown) => void) | null = null;
  const c = () => playerCompany(mock.market!, 'u1')!;
  const view = () => push?.({ t: 'table', view: nzView(t, 'u1', clock(), watching) });
  // 手札は決めておく（席の順）。1 ラウンド目は、最初の人が自分
  const HANDS: Record<number, number[][]> = {
    1: [[1, 3, 0, 2], [3, 1, 2, 2], [2, 2, 1, 0], [3, 0, 3, 1]],
    2: [[2, 3, 1, 1], [3, 3, 1, 0], [2, 2, 2, 0], [3, 0, 1, 1]],
    3: [[0, 0, 1, 2], [3, 3, 3, 1], [3, 2, 1, 0], [3, 2, 1, 1]],
  };
  // サーバー（ug-casino.ts の nzPrep・nzClose・精算）と同じ順番: 払い → 4 人の上限を調べて配る → 締めたら全員分を 1 回で引く
  const after = () => {
    for (const m of [...t.payouts]) {
      if (m.pid === 'u1') casinoMoney(mock.market!, 'u1', m.amount, m.key, m.memo, mock.now());
      nzPayoutsDone(t, [m.key]);
      push?.({ t: 'money', money: c().state.money });
    }
    if (nzPrepReady(t)) {
      const own = nzMarketLimits(mock.market!, ['u1'], mock.now());
      if (t.round === 1) t.lead = t.first = 0;
      nzPrepared(t, t.seats.map((s) => own.find((r) => r.pid === s!.pid) ?? { pid: s!.pid, limit: 900 * M, cash: 900 * M }), clock(), rand);
      HANDS[t.round]!.forEach((h, i) => (t.seats[i]!.hand = t.seats[i]!.hand.map((x, k) => ({ p: x.p, v: h[k]! }))));
    }
    if (t.phase === 'closing' && !t.charged) {
      const rows = nzCharges(t);
      const own = spMarketCharge(mock.market!, nzKey(t), rows.filter((x) => x.pid === 'u1').map((x) => ({ ownerId: x.pid, amount: x.amount })), mock.now(), NZ_CHARGE);
      charges.push(rows.find((x) => x.pid === 'u1')?.amount ?? 0);
      nzCharged(t, rows.map((x) => own.rows.find((r) => r.pid === x.pid) ?? { pid: x.pid, paid: x.amount, owed: 0, money: 0 }), clock());
      push?.({ t: 'money', money: c().state.money });
    }
    if (t.rounds.length > recorded) {
      recorded = t.rounds.length;
      const mine = nzRoundResults(t).find((x) => x.pid === 'u1');
      if (mine) csRecord((stat ??= csNewRow('u1', '大富豪亭', clock())), { pid: 'u1', name: '大富豪亭', game: 'nimzero', table: 'gnz1', net: mine.net, n: 1, at: clock(), nz: mine.nz });
    }
    view();
  };
  /** 待ち時間を飛ばして 1 つ進める */
  const next = () => {
    skew += Math.max(0, t.deadline - clock()) + 1;
    nzTick(t, clock(), rand, () => `m${++match}`);
    after();
  };
  const until = (p: NzTable['phase']) => {
    for (let i = 0; i < 40 && t.phase !== p; i++) next();
    expect(t.phase).toBe(p);
  };
  /** ほかの人の操作（番の人が、その席の人であることも確かめる） */
  const bet = (pid: string, a: NzAct, to?: number) => {
    expect(nzBet(t, pid, a, to, t.seq, clock()), `${pid} ${a}`).toBeNull();
    after();
  };
  const play = (pid: string, v: number) => {
    const s = t.seats[t.turn]!;
    expect(s.pid).toBe(pid);
    expect(nzPlay(t, pid, s.hand.find((x) => x.v === v)!.p, t.seq, clock())).toBeNull();
    after();
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    push = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; table?: string; q?: string; round?: number };
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', you: 'u1', name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [{ pid: 'u1', name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 }] }));
        view();
      }
      if (m.t === 'menu') {
        asked.push(m.q!);
        if (m.q === 'me') ws.send(JSON.stringify({ t: 'menu', q: 'me', me: stat ? csMe(stat, clock()) : null }));
        if (m.q === 'nzhist') {
          const g = nzGameRecord(t, Date.now());
          ws.send(JSON.stringify({ t: 'menu', q: 'nzhist', games: g ? [nzGameView(g, 'u1')] : [] }));
        }
      }
      if (m.t === 'table' && m.table === 'gnz1') {
        const o = m as unknown as { rid: string; op: { k: string; action?: NzAction } };
        const res = (r: Record<string, unknown>) => ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        const done = (bad: string | null) => {
          if (bad) return res({ ok: false, reason: bad });
          after();
          return res({ ok: true });
        };
        if (o.op.k === 'sit') {
          const l = spMarketLimit(mock.market!, 'u1', mock.now());
          const r = l.ok ? nzSit(t, 'u1', '大富豪亭', l.limit, clock()) : { error: l.reason };
          if ('error' in r) return done(r.error);
          view();
          return res({ ok: true, seat: r.seat });
        }
        if (o.op.k === 'leave') {
          nzStand(t, 'u1', clock());
          return done(null);
        }
        const a = o.op.action!;
        if (a.k === 'watch') {
          watch.push(a.on);
          watching = a.on ? 2 : 1;
          view();
          return res({ ok: true });
        }
        sent.push(a);
        if (a.k === 'bet') return done(nzBet(t, 'u1', a.a, a.a === 'raise' ? a.to : undefined, a.seq, clock()));
        if (a.k === 'play') return done(nzPlay(t, 'u1', a.p, a.seq, clock()));
        if (a.k === 'again') return done(nzAgain(t, 'u1', a.on, 900 * M, clock()));
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, 'u1')!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: { pos: { x: number; z: number }; area: string | null } | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  c().state.money = 60 * M;
  const lot = c().state.inventory.find((l) => l.qty > 0)!;
  c().state.inventory.push({ ...lot, id: 'e2e-lot', qty: 1000, unitCost: 40_000 });
  push!({ t: 'money', money: c().state.money });
  await expect(ug.locator('[data-ug-money]')).toHaveText('¥60,000,000');
  const goTo = async (x: number, z: number, yaw: number, pitch: number) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await expect.poll(() => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.area)).toBe('grand');
    await page.waitForTimeout(900);
  };
  const gnz = UG_MAP.tables.find((x) => x.id === 'gnz1')!;
  expect(gnz.game).toBe('nimzero');

  // 4 人が先に対局している台に近づく
  ['u5', 'u6', 'u7', 'u8'].forEach((p, i) => nzSit(t, p, ['ラーメン大王', '麺屋こってり', '豚骨の星', '味噌一番'][i]!, 900 * M, clock()));
  next();
  until('bet');
  for (let i = 0; i < 4; i++) bet(t.seats[t.turn]!.pid, i === 0 ? 'raise' : 'call', i === 0 ? 40 * M : undefined);
  expect(t.phase as string).toBe('play');
  await goTo(gnz.pos.x + 0.2, gnz.pos.z - 2.3, 0, -0.42);
  await shot(page, 'nz-1-table-3d');
  await expect(ug.locator('.ug-card')).toContainText('ニム零式');
  await goTo(gnz.seats[0]!.x, gnz.seats[0]!.z - 0.3, 0, -0.4);
  await page.locator('.ug-act[aria-label="参加"]').click();
  const dlg = page.locator('[data-nz-dialog]');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-nz-join]')).toBeDisabled();
  await dlg.locator('[data-nz-watch]').click();
  // 観戦: 操作はなく、手札は届かない。対局の曲が鳴る
  const nz = page.locator('[data-nz-panel]');
  await expect(nz.locator('[data-nz-watching]')).toBeVisible();
  await expect.poll(() => watch).toEqual([true]);
  await expect(nz.locator('[data-nz-watchers]')).toHaveText('観戦 2 人');
  await expect(nz.locator('[data-nz-hand], [data-nz-submit], [data-nz-betbox]')).toHaveCount(0);
  await expectBgm(ug, 'nim');
  await expect(ug).toHaveAttribute('data-bgm-playing', 'nim');
  await nz.locator('[data-nz-close]').click();
  await expect(nz).toHaveCount(0);
  await expect.poll(() => watch).toEqual([true, false]);
  await expectBgm(ug, 'grand');

  // 空いた台に座る → 4 人そろって自動で始まる。参加費は、賭け金の確定までは引かれない
  t = nzNewTable('gnz1');
  match = 100;
  recorded = 0;
  view();
  await page.locator('.ug-act[aria-label="参加"]').click();
  await expect(dlg).toContainText('払えなければ破産します');
  await dlg.locator('[data-nz-join]').click();
  await expect(nz).toBeVisible();
  await expect(nz.locator('[data-nz-back]')).toHaveCount(0);
  expect(t.seats[0]?.pid).toBe('u1');
  ['u2', 'u3', 'u4'].forEach((p, i) => nzSit(t, p, ['ラーメン大王', '麺屋こってり', '豚骨の星'][i]!, 900 * M, clock()));
  view();
  next();
  expect(t.phase as string).toBe('deal');
  await expect(nz.locator('[data-nz-card]')).toHaveCount(4);
  expect(c().state.money).toBe(60 * M);
  await shot(page, 'nz-2-deal');
  next();
  /** 確かめたあと、もう一度押す（描画が重くて確かめの時間〔6 秒〕を過ぎたら、もう一度はじめから） */
  const again = (sel: string, ok: () => boolean) =>
    expect(async () => {
      await page.waitForTimeout(400);
      if (!ok()) await nz.locator(sel).click({ timeout: 5000 });
      await expect.poll(ok, { timeout: 1500 }).toBe(true);
    }).toPass({ timeout: 60_000 });
  // ベッティング: 自分から。7,000 万まで上げる（所持金 6,000 万を超える 1,000 万はツケ）
  await expect(nz.locator('[data-nz-betbox]')).toBeVisible();
  await nz.locator('[data-nz-amount]').fill('7000');
  await nz.locator('[data-nz-amount]').blur();
  await nz.locator('[data-nz-raise]').click();
  await expect(nz.locator('.nz-betinfo')).toContainText('¥1,000万 がツケ');
  await again('[data-nz-raise]', () => t.top === 70 * M);
  expect(c().state.money).toBe(60 * M);
  bet('u2', 'call');
  bet('u3', 'fold');
  bet('u4', 'call');
  // 締め: まとめて引かれ、札の番へ
  expect(t.phase as string).toBe('play');
  expect(charges.at(-1)).toBe(70 * M);
  expect(c().state.money).toBe(0);
  expect(c().state.arrears.map((a) => a.amount)).toEqual([10 * M]);
  skew += NZ.introMs;
  view();
  await expect(nz.locator('[data-nz-submit]')).toBeVisible();
  await nz.locator('[data-nz-card="1"]').click();
  await nz.locator('[data-nz-submit]').click();
  await expect.poll(() => t.total).toBe(1);
  play('u2', 3);
  play('u4', 3);
  await expect(nz.locator('[data-nz-total]')).toHaveText('7', { timeout: 10_000 });
  await nz.locator('[data-nz-card="0"]').click();
  await nz.locator('[data-nz-submit]').click();
  await expect.poll(() => t.plays.length).toBe(4);
  play('u2', 2);
  await expect(nz.locator('[data-nz-total]')).toHaveText('9', { timeout: 10_000 });
  await shot(page, 'nz-3-nine');
  // 豚骨の星が 3 を出して 12 で負け
  play('u4', 3);
  expect(t.loser).toBe(3);
  next();
  // 分配: 負けた 7,000 万 ＋ FOLD の 1,000 万 を、残った 2 人で等分
  await expect(nz.locator('[data-nz-board="1"]')).toBeVisible({ timeout: 10_000 });
  await expect(nz.locator('[data-nz-row]')).toHaveCount(4);
  expect(c().state.money).toBe(70 * M + 40 * M);
  await expect(nz.locator('[data-nz-owed]')).toContainText('¥10,000,000');
  expect(c().state.arrears.map((a) => a.amount)).toEqual([10 * M]);
  await page.waitForTimeout(500);
  await shot(page, 'nz-4-result');

  // 2 ラウンド目の途中で席を立つ → 地下のどこにいても帯から席に戻れる
  next();
  expect(t.round).toBe(2);
  next();
  expect(t.phase as string).toBe('bet');
  await nz.locator('[data-nz-leave]').click();
  await expect(page.getByText('対局の途中です')).toBeVisible();
  await page.getByRole('button', { name: '席を立つ' }).last().click();
  await expect(nz).toHaveCount(0);
  const back = ug.locator('[data-ug-nzback]');
  await expect(back).toContainText('ニム零式の対局中（ラウンド 2/3）');
  expect(t.seats[0]).toMatchObject({ pid: 'u1', leaving: true });
  await expectBgm(ug, 'grand');
  await goTo(0, UG_MAP.floors.find((f) => f.id === 'grand')!.z0 + 6, 0, 0);
  await shot(page, 'nz-5-away');
  await back.getByRole('button', { name: '席に戻る' }).click();
  await expect(nz).toBeVisible();
  await expect(back).toHaveCount(0);
  expect(t.seats[0]).toMatchObject({ leaving: false });
  await expectBgm(ug, 'nim');
  // 時計回りに 1 つずれて、ラーメン大王から。だれかが降りていき、残り 1 人で決着
  bet('u2', 'raise', 11 * M);
  bet('u3', 'fold');
  bet('u4', 'fold');
  await expect(nz.locator('[data-nz-fold]')).toBeVisible();
  await nz.locator('[data-nz-fold]').click();
  await again('[data-nz-fold]', () => t.rounds.length === 2);
  expect(c().state.money).toBe(110 * M - 10 * M);
  until('result');
  await expect(nz.locator('[data-nz-board="2"]')).toBeVisible({ timeout: 10_000 });

  // 3 ラウンド目: 全員 CALL。自分は 0 でしのぎ、ほかの人が 10 に届かせる
  until('bet');
  bet('u3', 'call');
  bet('u4', 'call');
  await nz.locator('[data-nz-call]').click();
  await expect.poll(() => t.turn).toBe(1);
  bet('u2', 'call');
  expect(t.phase as string).toBe('play');
  expect(c().state.money).toBe(90 * M);
  play('u3', 3);
  play('u4', 3);
  skew += NZ.introMs;
  view();
  await nz.locator('[data-nz-card="0"]').first().click();
  await nz.locator('[data-nz-submit]').click();
  await expect.poll(() => t.plays.length).toBe(3);
  play('u2', 3);
  play('u3', 1);
  expect(t.loser).toBe(2);
  until('final');
  // 総合結果: 負けた 1,000 万を 3 人で分ける（割り切れない 1 円は最初の人から）
  await expect(nz.locator('[data-nz-final]')).toBeVisible({ timeout: 10_000 });
  await expect(nz.locator('[data-nz-totalrow]')).toHaveCount(4);
  const net = 40 * M - 10 * M + 3_333_333;
  expect(c().state.money).toBe(60 * M + 10 * M + net);
  await expect(nz.locator('[data-nz-mine]')).toHaveAttribute('data-nz-mine', String(net));
  await expect(nz.locator('[data-nz-cash]')).toHaveAttribute('data-nz-cash', String(net + 10 * M));
  await expect(nz.locator('[data-nz-debt]')).toHaveAttribute('data-nz-debt', String(10 * M));
  await page.waitForTimeout(500);
  await shot(page, 'nz-6-final');
  // 戦績と対戦履歴
  await nz.locator('[data-nz-stats]').click();
  await expect(nz.locator('[data-nz-statg]')).toContainText('1 局・3 ラウンド');
  await expect(nz.locator('[data-nz-game]')).toHaveCount(1);
  expect(asked).toEqual(expect.arrayContaining(['me', 'nzhist']));
  await shot(page, 'nz-7-stats');
  await nz.locator('[data-nz-sheet-close]').click();
  await nz.locator('[data-nz-again]').click();
  await expect.poll(() => t.seats[0]?.again).toBe(true);
  await nz.locator('[data-nz-leave]').click();
  await expect(nz).toHaveCount(0);
  expect(t.seats.some((s) => s?.pid === 'u1')).toBe(false);
  await expectBgm(ug, 'grand');
  expect(sent.every((a) => a.k !== 'watch')).toBe(true);
});

test('地下のバー（2026-12-24）: おまかせ注文（3万円）→ グラスを受け取って飲む → 酔って画面が歪み、まっすぐ歩けない → 強い酒を飲みすぎると倒れ、時間がたつと起き上がる', async ({ page }) => {
  test.setTimeout(360_000);
  const mock = mockMarket(page);
  await mock.install();
  const pid = 'u1';
  // 本物のサーバーと同じく、酒・酔い・倒れるは core の決まりで決める（代金は市場のお金から。同じ rid は一度だけ）
  const st: DrunkState & { glass: { look: string; sip: number; left: number } | null } = { soberAt: 0, downUntil: 0, glass: null };
  const me = { pid, name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 };
  const ops: BarOp[] = [];
  const paid = new Set<string>();
  const serve: string[] = ['negroni', 'jirospecial', 'jirospecial'];
  let track: { x: number; z: number }[] = [];
  const view = () => {
    const now = Date.now();
    const dk = Math.max(0, (st.soberAt - now) / 1000);
    const dn = Math.max(0, (st.downUntil - now) / 1000);
    return { ...me, ...(dk > 0 ? { dk } : {}), ...(dn > 0 ? { dn } : {}), ...(st.glass ? { gl: [st.glass.look, st.glass.left] } : {}) };
  };
  // ほかの人: ライバル亭は青い酒を持って立ち、株式会社とんこつは床で寝ている
  const others = [
    { pid: 'u2', name: 'ライバル亭', x: 1.2, z: 5.2, yaw: 3.6, mv: false, g: null, gs: 0, dk: 300, gl: [classicDrink(barClassic('chinablue')!).look, 2] },
    { pid: 'u3', name: '株式会社とんこつ', x: -1.6, z: 4.4, yaw: 1.6, mv: false, g: null, gs: 0, dk: 900, dn: 600 },
  ];
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') ws.send(JSON.stringify({ t: 'welcome', you: pid, name: '大富豪亭', spawn: { x: 0, z: -3.8, yaw: 0 }, members: [me, ...others] }));
      if (m.t === 'pos') {
        me.x = m.x as number;
        me.z = m.z as number;
        track.push({ x: me.x, z: me.z });
      }
      if (m.t === 'bar') {
        const o = m as unknown as { rid: string; op: BarOp };
        ops.push(o.op);
        const res = (r: Record<string, unknown>) => {
          ws.send(JSON.stringify({ t: 'members', m: [view()] }));
          ws.send(JSON.stringify({ t: 'res', rid: o.rid, ...r }));
        };
        const c = playerCompany(mock.market!, pid)!;
        if (o.op.k === 'order') {
          if (ugNearBar(me, 0.8) === null) return res({ ok: false, reason: 'バーのカウンターのそばで注文してください' });
          if (!paid.has(o.rid)) {
            paid.add(o.rid);
            c.state.money -= BAR.price;
          }
          const d = classicDrink(barClassic(serve.shift() ?? 'jirospecial')!);
          st.glass = { look: d.look, sip: d.grams / BAR.sips, left: BAR.sips };
          return res({ ok: true, money: c.state.money, bar: { drink: d, left: BAR.sips } });
        }
        if (o.op.k === 'put') {
          st.glass = null;
          return res({ ok: true, bar: { left: 0 } });
        }
        if (!st.glass) return res({ ok: false, reason: 'グラスを持っていません' });
        const n = 'all' in o.op && o.op.all ? st.glass.left : 1;
        const r = drink(st, st.glass.sip * n, Date.now());
        st.glass.left -= n;
        st.soberAt = r.soberAt;
        // 倒れている時間は、試験では 7 秒に縮める
        st.downUntil = r.fell ? Date.now() + 7000 : r.downUntil;
        const left = r.fell ? 0 : st.glass.left;
        if (left <= 0) st.glass = null;
        res({ ok: true, bar: { left, ...(r.fell ? { fell: true } : {}) } });
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, pid)!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type Ug = { pos: { x: number; z: number }; drunk: { power: number; down: number } };
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: Ug | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, pid)!.openDay?.gameDate ?? null).toBe(2);
  const start = playerCompany(mock.market!, pid)!.state.money;
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  await expect(ug.locator('.ug-fade')).toBeHidden();
  const goTo = async (x: number, z: number, yaw: number, pitch: number, wait = 700) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await page.waitForTimeout(wait);
  };
  const power = () => page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.drunk.power);
  await goTo(0, 1.6, 0, -0.18);
  await shot(page, 'bar-1-room');
  // バーテンダーに話しかける
  await goTo(0, 6.5, 0, -0.1);
  await expect(ug.locator('.focus-label')).toHaveText('バーテンダー');
  const act = ug.locator('.ug-act');
  await act.click();
  const bar = page.locator('[data-bar]');
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-bar-item]')).toHaveCount(6);
  await shot(page, 'bar-2-home');
  await bar.locator('[data-bar-item="order"]').click();
  await expect(bar.locator('[data-bar-order]')).toHaveCount(5);
  await expect(bar.locator('[data-bar-gauge]')).toContainText('しらふ');
  await shot(page, 'bar-2-menu');
  await bar.locator('[data-bar-order="dry"]').click();
  await expect(bar.locator('[data-bar-mixing]')).toBeVisible();
  await expect(bar.locator('[data-bar-drink]')).toHaveAttribute('data-bar-drink', 'ネグローニ', { timeout: 30_000 });
  await expect(bar.locator('canvas.bar-photo')).toBeVisible();
  // 写真は本当に描けている（まん中あたりは赤い酒）
  const px = await bar.locator('canvas.bar-photo').evaluate((c) => Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(Math.floor((c as HTMLCanvasElement).width * 0.42), Math.floor((c as HTMLCanvasElement).height * 0.62), 1, 1).data));
  expect(px[0]!).toBeGreaterThan(110);
  expect(px[0]!).toBeGreaterThan(px[2]! * 2);
  await page.waitForTimeout(600);
  await shot(page, 'bar-3-served');
  expect(playerCompany(mock.market!, pid)!.state.money).toBe(start - BAR.price);
  await bar.locator('[data-bar-take]').click();
  await expect(bar).toHaveCount(0);
  await expect(ug.locator('[data-ug-money]')).toHaveText(`¥${(start - BAR.price).toLocaleString('ja-JP')}`);
  // 飲む（3 口）。酔いは飲んだ量に比例し、上の帯に出る
  const one = ug.locator('[data-ug-sip="one"]');
  await expect(one).toHaveAttribute('aria-label', '飲む 3/3');
  await expect(ug.locator('[data-ug-drunk]')).toBeHidden();
  await shot(page, 'bar-4-glass');
  await one.click();
  await expect(one).toHaveAttribute('aria-label', '飲む 2/3');
  await expect(ug.locator('[data-ug-drunk]')).toContainText('ほろ酔い');
  // 空ける前に注文しようとすると、断られる（グラスを返せば注文できる）
  await act.click();
  await bar.locator('[data-bar-item="order"]').click();
  await expect(bar.locator('[data-bar-order="any"]')).toBeDisabled();
  await bar.locator('[data-bar-back]').click();
  await bar.locator('[data-bar-return]').click();
  await expect(bar.locator('[data-bar-return]')).toHaveCount(0);
  await bar.locator('[data-bar-item="order"]').click();
  await expect(bar.locator('[data-bar-order="any"]')).toBeEnabled();
  await expect(one).toBeHidden();
  // 強い酒を飲み干す（1 杯 44g。限界は 90g）。遅い端末では、飲む間にも酔いが覚めていくので、倒れるまで重ねる
  for (let i = 0; i < 4; i++) {
    if (i > 0) {
      await expect(act).toBeVisible();
      await act.click();
      await bar.locator('[data-bar-item="order"]').click();
    }
    await bar.locator('[data-bar-order="strong"]').click();
    await expect(bar.locator('[data-bar-drink]')).toBeVisible({ timeout: 30_000 });
    await bar.locator('[data-bar-take]').click();
    if (i === 0) {
      await ug.locator('[data-ug-sip="all"]').click();
      await expect(ug.locator('[data-ug-drunk]')).toContainText('酔っている');
      // 酔いは数秒かけて回ってくる
      await expect.poll(power, { timeout: 15_000 }).toBeGreaterThan(0.45);
      await shot(page, 'bar-5-drunk');
      // まっすぐ前へ歩いても、横へそれる（速さは、しらふの速さを超えない）
      await goTo(0, -3, 0, 0, 300);
      track = [];
      await page.keyboard.down('w');
      // 秒数でなく、進むまで歩く（CI の遅い画面では、2〜3 秒に数コマしか動かない）
      await page.waitForTimeout(1500);
      await expect.poll(() => track.length > 3 && track.at(-1)!.z > track[0]!.z + 0.8 && Math.max(...track.map((p) => Math.abs(p.x - track[0]!.x))) > 0.08, { timeout: 30_000 }).toBe(true);
      await page.keyboard.up('w');
      await page.waitForTimeout(400);
      const side = Math.max(...track.map((p) => Math.abs(p.x - track[0]!.x)));
      expect(side).toBeGreaterThan(0.08);
      expect(track.at(-1)!.z).toBeGreaterThan(track[0]!.z + 0.8);
      // 止まっている間は位置を送らない（酔っていても通信は増えない）
      const n = track.length;
      await page.waitForTimeout(1200);
      expect(track.length).toBeLessThanOrEqual(n + 1);
      await goTo(0, 6.5, 0, -0.1);
    } else {
      await ug.locator('[data-ug-sip="all"]').click();
      if (await ug.locator('[data-ug-down]').waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) break;
    }
  }
  // 倒れる: 操作できない。残りの秒数は出さない（オーナーの決定）
  await expect(ug.locator('[data-ug-down]')).toBeVisible();
  await expect(ug.locator('[data-ug-down]')).toContainText('酔いつぶれて');
  await expect(ug.locator('[data-ug-down]')).not.toContainText(/[0-9０-９]/);
  await expect(ug.locator('[data-ug-drunk]')).not.toContainText(/[0-9０-９]/);
  await expect(ug.locator('[data-ug-glass]')).toBeHidden();
  await expect(act).toBeHidden();
  const p0 = await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.pos);
  await page.keyboard.down('w');
  await page.waitForTimeout(1500);
  await shot(page, 'bar-6-down');
  await page.keyboard.up('w');
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.ug!.pos)).toEqual(p0);
  // 起き上がる（まだ泥酔）
  await expect(ug.locator('[data-ug-down]')).toBeHidden({ timeout: 15_000 });
  await expect(page.locator('.toast').filter({ hasText: '目が覚めた' })).toBeVisible();
  await expect(ug.locator('[data-ug-drunk]')).toContainText('泥酔');
  await page.waitForTimeout(2600);
  await shot(page, 'bar-7-awake');
  await goTo(0, 7 - 5.2, 0.05, -0.2);
  await shot(page, 'bar-8-wasted-view');
  const orders = ops.filter((o) => o.k === 'order').length;
  expect(playerCompany(mock.market!, pid)!.state.money).toBe(start - orders * BAR.price);
  expect(ops.map((o) => o.k)).toEqual(['order', 'sip', 'put', ...Array.from({ length: orders - 1 }, () => ['order', 'sip']).flat()]);
});

test('地下のバー（2回目 2026-12-24）: 切れた制作の続き → やめる → 3万円で自分で作る（材料・注ぐ・混ぜる・グラス・氷・飾り・提供）→ 採点と名前 → 無料で飲む → ☰ のインベントリ → 展示の作品を頼んで ★', async ({ page }) => {
  test.setTimeout(420_000);
  const mock = mockMarket(page);
  await mock.install();
  const pid = 'u1';
  const me = { pid, name: '大富豪亭', x: 0, z: -3.8, yaw: 0, mv: false, g: null, gs: 0 };
  const ops: BarOp[] = [];
  const asked: string[] = [];
  const paid = new Set<string>();
  // 展示・順位の作品（ほかの市場の人が作ったもの）は、本物の採点・命名で作る
  const makers = ['株式会社とんこつラーメン', 'ライバル亭', '麺屋こころ', 'らあめん花月園'];
  const others = ['mojito', 'chinablue', 'grasshopper', 'martini', 'pinacolada', 'kirroyale', 'moscowmule', 'margarita', 'alexander', 'negroni']
    .map((id, i) => makeWork(`other${i}`, makers[i % 4]!, { ...perfectRecord(barClassic(id)!, 100 + i), serve: serveFor(0.45 + i * 0.07) }, Date.now() - i * 86_400_000).work);
  const mine: BarWork[] = [];
  let glass: { look: string; sip: number; left: number } | null = null;
  const st: DrunkState = { soberAt: 0, downUntil: 0 };
  // 途中（注ぎ終わった所）で通信が切れた制作が残っている
  const neg = perfectRecord(barClassic('negroni')!, 77);
  let craft: { seed: number; steps: CraftStep[]; at: number } | null = { seed: 77, steps: [{ s: 'mat', tech: neg.tech, parts: neg.parts }, { s: 'pour', h: neg.tilts }], at: Date.now() };
  const view = () => {
    const dk = Math.max(0, (st.soberAt - Date.now()) / 1000);
    return { ...me, ...(dk > 0 ? { dk } : {}), ...(glass ? { gl: [glass.look, glass.left] } : {}), ...(craft ? { mk: 1 } : {}) };
  };
  const fill = (w: BarWork) => {
    const d = workDrink(w);
    glass = { look: d.look, sip: d.grams / BAR.sips, left: BAR.sips };
    return { drink: d, left: BAR.sips };
  };
  const answer = (v: string): BarAnswer => {
    if (v === 'inv') return { v: 'inv', works: mine.map((w) => workFor(w, true)), made: mine.length, orders: 2, paid: 6000 };
    if (v === 'show') return { v: 'show', items: arrangeShow({ top: others.slice(0, 3), week: others.slice(2, 5), fame: others.slice(4, 5), new: others.slice(5, 7), pick: others }).map((x) => ({ ...x, w: workFor(x.w, false) })) };
    if (v === 'made' || v === 'maker') return { v, rows: makers.map((by, i) => ({ rank: i + 1, by, v: v === 'made' ? 9 - i : 480 - i * 31, made: 9 - i, top: 98.2 - i })), mine: { rank: 12, by: '大富豪亭', me: true, v: 1, made: 1, top: 60 } };
    return { v: v as 'all', rows: [...others].sort((a, b) => b.s - a.s).map((w, i) => ({ rank: i + 1, w: workFor(w, false) })) };
  };
  await page.routeWebSocket(/\/underground\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; [k: string]: unknown };
      if (m.t === 'hello') ws.send(JSON.stringify({ t: 'welcome', you: pid, name: '大富豪亭', spawn: { x: 0, z: 6.4, yaw: 0 }, members: [view(), { pid: 'u2', name: 'ライバル亭', x: 1.6, z: 5.6, yaw: 3.4, mv: false, g: null, gs: 0, mk: 1 }], ...(craft ? { craft: { seed: craft.seed, steps: craft.steps, left: 480_000 } } : {}) }));
      if (m.t === 'pos') {
        me.x = m.x as number;
        me.z = m.z as number;
      }
      if (m.t === 'menu' && m.q === 'bar') {
        asked.push(m.v as string);
        ws.send(JSON.stringify({ t: 'menu', q: 'bar', v: m.v, bar: answer(m.v as string) }));
      }
      if (m.t === 'bar') {
        const { rid, op } = m as unknown as { rid: string; op: BarOp };
        ops.push(op);
        const c = playerCompany(mock.market!, pid)!;
        const pay = () => {
          if (paid.has(rid)) return;
          paid.add(rid);
          c.state.money -= BAR.price;
        };
        const res = (o: Record<string, unknown>) => {
          ws.send(JSON.stringify({ t: 'members', m: [view()] }));
          ws.send(JSON.stringify({ t: 'res', rid, ...o }));
        };
        if (op.k === 'craft') {
          pay();
          craft = { seed: 4242, steps: [], at: Date.now() };
          return res({ ok: true, money: c.state.money, bar: { craft: { seed: craft.seed, steps: [], left: 600_000 } } });
        }
        if (op.k === 'quit') {
          craft = null;
          return res({ ok: true });
        }
        if (op.k === 'step') {
          const bad = craft ? addStep(craft, op.st, Date.now() - craft.at) : '制作は終わっています';
          if (bad || !craft) return res({ ok: false, reason: bad });
          craft.at = Date.now();
          if (nextStage(craft.steps) !== null) return res({ ok: true });
          const { work, tip } = makeWork('mine1', '大富豪亭', craftRecord(craft, 30)!, Date.now());
          mine.unshift(work);
          craft = null;
          return res({ ok: true, bar: { work: workFor(work, true), tip, best: ['week', 'month', 'all'] } });
        }
        if (op.k === 'taste') return res({ ok: true, bar: fill(mine.find((w) => w.id === op.id)!) });
        if (op.k === 'buy') {
          pay();
          return res({ ok: true, money: c.state.money, bar: fill(others.find((w) => w.id === op.id)!) });
        }
        if (op.k === 'star') return res({ ok: true, bar: { st: [op.n, 1] } });
        if (op.k === 'sip' && glass) {
          const n = op.all ? glass.left : 1;
          const r = drink(st, glass.sip * n, Date.now());
          st.soberAt = r.soberAt;
          glass.left -= n;
          const left = glass.left;
          if (left <= 0) glass = null;
          return res({ ok: true, bar: { left } });
        }
        res({ ok: false, reason: 'できません' });
      }
      if (m.t === 'leave') {
        ws.close();
        setTimeout(() => ugLeaveCore(mock.market!, playerCompany(mock.market!, pid)!.id), 400);
      }
    });
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const ok = page.getByRole('button', { name: 'わかった' });
  if (await ok.isVisible()) await ok.click();
  await page.evaluate((u) => localStorage.setItem('jiro.serverUrl', u), SERVER);
  await page.getByRole('button', { name: /オンライン市場/ }).click();
  const lobby = page.locator('.market-lobby');
  await lobby.locator('input[placeholder="会社（店）の名前"]').fill('大富豪亭');
  await lobby.locator('[data-create-market]').click();
  await page.locator('.screen.market [data-market-play]').click();
  await expect(page.locator('.hud-top')).toBeVisible();
  type Ug = { pos: { x: number; z: number } };
  type App = { host: { state: GameState; speed: number; tick(dt: number): void; act(a: Action): Promise<{ ok: boolean }> }; debugFace(id: string): boolean; ug: Ug | null; controls: { yaw: number; pitch: number } };
  await page.evaluate(async () => {
    const h = (window as unknown as { __jiro: App }).__jiro.host;
    await h.act({ type: 'openShop' });
    h.speed = 3;
    for (let i = 0; i < 40_000 && h.state.phase !== 'closed'; i++) h.tick(0.25);
  });
  await expect.poll(() => mock.commits.length).toBe(1);
  await expect.poll(() => playerCompany(mock.market!, pid)!.openDay?.gameDate ?? null).toBe(2);
  const start = playerCompany(mock.market!, pid)!.state.money;
  expect(await page.evaluate(() => (window as unknown as { __jiro: App }).__jiro.debugFace('elevator'))).toBe(true);
  await page.locator('.act[aria-label^="エレベーターに乗る"]').click();
  const ug = page.locator('[data-underground]');
  await expect(ug).toBeVisible();
  const craftEl = ug.locator('[data-craft]');
  // 1. 切れた制作の続き: 注ぎ終わっているので、混ぜる所から始まる
  await expect(craftEl).toHaveAttribute('data-craft', 'mix', { timeout: 30_000 });
  await expect(ug.locator('.ug-fade')).toBeHidden();
  await shot(page, 'craft-1-resume');
  // やめる: 確かめてから。お金は戻らない
  await craftEl.locator('[data-craft-quit]').click();
  await page.getByRole('button', { name: 'やめる' }).last().click();
  await expect(craftEl).toHaveCount(0);
  expect(ops).toEqual([{ k: 'quit' }]);
  // 2. バーで「自分で作る」
  const act = ug.locator('.ug-act');
  const goTo = async (x: number, z: number, yaw: number, pitch: number, wait = 700) => {
    await page.evaluate(
      ([x, z, yaw, pitch]) => {
        const a = (window as unknown as { __jiro: App }).__jiro;
        a.ug!.pos = { x, z };
        a.controls.yaw = yaw;
        a.controls.pitch = pitch;
      },
      [x, z, yaw, pitch] as const,
    );
    await page.waitForTimeout(wait);
  };
  await goTo(0, 6.5, 0, -0.1);
  await expect(ug.locator('.focus-label')).toHaveText('バーテンダー');
  // 文字の上で、ゆっくり押しても効く（押している間にボタンの中身を作り直すと、クリックが消える）
  const face = await act.evaluate((b) => {
    const r = b.querySelector('.act-label')!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(face.x, face.y);
  await page.mouse.down();
  await page.waitForTimeout(350);
  await page.mouse.up();
  const bar = page.locator('[data-bar]');
  await expect(bar).toBeVisible({ timeout: 15_000 });
  await bar.locator('[data-bar-item="craft"]').click();
  await bar.locator('[data-bar-craft]').click();
  await expect(craftEl).toHaveAttribute('data-craft', 'mat', { timeout: 30_000 });
  await expect(bar).toHaveCount(0);
  expect(playerCompany(mock.market!, pid)!.state.money).toBe(start - BAR.price);
  const next = craftEl.locator('[data-craft-go="next"]');
  // 材料: ジン・赤いビター・スイートベルモット
  await craftEl.locator('[data-craft-liquid="gin"]').click();
  await craftEl.locator('[data-craft-cat="liqueur"]').click();
  for (const id of neg.parts.map(([id]) => id).filter((id) => id !== 'gin')) await craftEl.locator(`[data-craft-liquid="${id}"]`).click();
  await expect(craftEl.locator('.craft-row')).toHaveCount(3);
  await craftEl.locator('[data-craft-tech="stir"]').click();
  await page.waitForTimeout(500);
  await shot(page, 'craft-2-mat');
  await next.click();
  // 注ぐ: 絵の上で傾けた分だけ出る
  await expect(craftEl).toHaveAttribute('data-craft', 'pour', { timeout: 30_000 });
  for (let i = 0; i < 3; i++) {
    const id = ops.flatMap((o) => (o.k === 'step' && o.st.s === 'mat' ? [o.st.parts[i]![0]] : []))[0]!;
    await expect(craftEl.locator('.craft-row.now')).toHaveAttribute('data-craft-part', id, { timeout: 30_000 });
    await tilt(craftEl, 0.3);
    await page.waitForTimeout(500);
    if (i === 1) await shot(page, 'craft-3-pour');
    await lift(craftEl);
    await expect(next).toBeEnabled({ timeout: 30_000 });
    await next.click();
  }
  // 混ぜる: 絵の上で円を描く。手を止めれば次へ
  await expect(craftEl).toHaveAttribute('data-craft', 'mix', { timeout: 30_000 });
  await page.waitForTimeout(900);
  await mix(craftEl, 'turn', 2);
  await shot(page, 'craft-4-stir');
  await mix(craftEl, 'turn');
  await expect(craftEl).toHaveAttribute('data-craft', 'glass', { timeout: 60_000 });
  await craftEl.locator('[data-craft-glass="rocks"]').click();
  await shot(page, 'craft-5-glass');
  await next.click();
  await expect(craftEl).toHaveAttribute('data-craft', 'ice', { timeout: 30_000 });
  await craftEl.locator('[data-craft-ice="rock"], [data-craft-ice="cube"]').first().click();
  const chill = (await craftEl.locator('[data-craft-hold="chill"]').boundingBox())!;
  await page.mouse.move(chill.x + chill.width / 2, chill.y + chill.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.mouse.up();
  await shot(page, 'craft-6-ice');
  await next.click();
  // グラスへ注ぎ移す: 傾けたまま空になるまで。立てると、ひとりでに次へ
  await expect(craftEl).toHaveAttribute('data-craft', 'strain', { timeout: 30_000 });
  await page.waitForTimeout(900);
  await tilt(craftEl, 0.28);
  await page.waitForTimeout(400);
  await shot(page, 'craft-6b-strain');
  await expect(craftEl.locator('[data-craft-pot]')).toHaveText('0ml', { timeout: 60_000 });
  await lift(craftEl);
  // 飾り: 絵の上でつかんで動かし、光る輪で離す
  await expect(craftEl).toHaveAttribute('data-craft', 'deco', { timeout: 30_000 });
  const orange = craftEl.locator('[data-craft-garnish="orangeslice"]');
  await expect(orange).toBeVisible({ timeout: 30_000 });
  await orange.click();
  // カメラがグラスの上に来たら、手に取っている（早く押しても捨てない）
  await expect(craftEl.locator('[data-craft-panel]')).toContainText('オレンジの輪切りを置く', { timeout: 30_000 });
  const v = (await craftEl.locator('[data-craft-view]').boundingBox())!;
  await page.mouse.move(v.x + v.width * 0.5, v.y + v.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(v.x + v.width * 0.56, v.y + v.height * 0.45, { steps: 8 });
  await page.waitForTimeout(400);
  await shot(page, 'craft-7-deco');
  await page.mouse.up();
  await craftEl.locator('[data-craft-go="deco"]').click();
  // 提供: 奥へはじく
  await expect(craftEl).toHaveAttribute('data-craft', 'serve', { timeout: 30_000 });
  await page.waitForTimeout(900);
  await flick(craftEl);
  // 3. 採点: サーバーの点と名前がそのまま出る
  await expect(craftEl.locator('[data-craft-result]')).toBeVisible({ timeout: 30_000 });
  const w = mine[0]!;
  await expect(craftEl.locator('.wk-name')).toHaveText(w.name);
  await expect(craftEl.locator('[data-craft-score]')).toHaveText(w.s.toFixed(2), { timeout: 30_000 });
  await page.waitForTimeout(800);
  await shot(page, 'craft-8-result');
  const steps = ops.flatMap((o) => (o.k === 'step' ? [o.st.s] : []));
  expect(steps).toEqual(['mat', 'pour', 'mix', 'glass', 'ice', 'strain', 'deco', 'serve']);
  expect(ops.flatMap((o) => (o.k === 'step' && o.st.s === 'deco' ? [o.st.g.map(([id]) => id)] : []))).toEqual([['orangeslice']]);
  // 無料で飲む → グラスを持って、いつもの画面へ
  await craftEl.locator('[data-craft-end="taste"]').click();
  await expect(craftEl).toHaveCount(0, { timeout: 30_000 });
  const sip = ug.locator('[data-ug-sip="all"]');
  await expect(sip).toBeVisible();
  expect(playerCompany(mock.market!, pid)!.state.money).toBe(start - BAR.price);
  await sip.click();
  await expect(sip).toBeHidden({ timeout: 30_000 });
  // 自分の作品には ★ を聞かない
  await page.waitForTimeout(800);
  await expect(ug.locator('[data-ug-rate]')).toHaveCount(0);
  // 4. ☰ のインベントリ
  await ug.locator('[data-cm-btn]').click();
  await ug.locator('[data-cm-item="works"]').click();
  const inv = ug.locator('[data-works="inv"]');
  await expect(inv.locator('[data-work]')).toHaveCount(1);
  await expect(inv.locator('[data-works-paid]')).toContainText('¥6,000');
  await page.waitForTimeout(600);
  await shot(page, 'craft-9-inventory');
  await inv.locator('[data-work]').click();
  await expect(inv.locator('.wk-name')).toHaveText(w.name);
  await expect(inv.locator('[data-work-drink]')).toHaveCount(0);
  await shot(page, 'craft-10-detail');
  await ug.locator('[data-cm-close]').click();
  // 5. カウンターの展示: 近くで見ると名札、「見る」でくわしい画面 → 3 万円で頼む → 飲み終えたら ★
  await goTo(-4.15, 9.5, Math.PI / 2, -0.12, 1200);
  await shot(page, 'craft-11-exhibit');
  const card = ug.locator('.ug-card-rank');
  await expect(card).toBeVisible();
  await act.click();
  await expect(bar.locator('.wk-detail')).toBeVisible();
  const name = (await bar.locator('.wk-name').textContent())!;
  const target = others.find((x) => x.name === name)!;
  await bar.locator('[data-work-drink]').click();
  await expect(bar.locator('[data-bar-drink]')).toHaveAttribute('data-bar-drink', name, { timeout: 30_000 });
  expect(playerCompany(mock.market!, pid)!.state.money).toBe(start - 2 * BAR.price);
  await bar.locator('[data-bar-take]').click();
  await sip.click();
  const rate = ug.locator('[data-ug-rate]');
  await expect(rate).toContainText(name, { timeout: 30_000 });
  // 下の案内とは重ならない
  await expect(card).toBeHidden();
  await shot(page, 'craft-12-star');
  await rate.locator('[data-ug-star="5"]').click();
  await expect(rate).toHaveCount(0);
  await expect.poll(() => ops.at(-1)).toEqual({ k: 'star', id: target.id, n: 5 });
  // 6. ランキング
  await goTo(0, 6.5, 0, -0.1);
  await act.click();
  await bar.locator('[data-bar-item="board"]').click();
  await expect(bar.locator('[data-works-rows="all"] [data-work-row]')).toHaveCount(others.length);
  await shot(page, 'craft-13-board');
  await bar.locator('[data-works-board="maker"]').click();
  await expect(bar.locator('[data-works-rows="maker"]')).toContainText('大富豪亭（あなた）');
  // 展示は 1 度だけ読む（★ を付けたので、もう一度だけ読み直してよい）
  expect(asked.filter((x) => x === 'show').length).toBeLessThanOrEqual(2);
});
