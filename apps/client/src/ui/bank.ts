// JIRO BANK の画面（docs/BANK_PLAN.md 9 章）。市場の画面の「JIRO BANK」タブと、店の左隣の建物の両方から開く。
//
// ホーム（残高・年利・未払い利息・直近 24 時間の利息・預金／引き出し／送金）・金利（推移のグラフ・変更の記録・還元の原資）・取引・経済統計の 4 つ。
// 通信は少なく: 開いたとき・操作のあと・毎時 0 分のすぐあと・送金が届いた知らせのときだけ読み直す。開いている間は、金利が変わったときだけ
// サーバーから差分が届く（WebSocket。つながらない間だけ 60 秒ごとに読み直す）。利息の動く数字は、届いた残高と金利からの目安（決めるのはサーバー）。

import { BANK, BANK_GAMES, appliedRate, INTEREST_DIV, type BankAccountView, type BankGame, type BankOp, type BankRatePush, type BankTx, type BankTxKind, type BankView, type DeliveryView, type ServerOp } from '@jiro/core';
import type { Api, Auth } from '../net/api';
import { profitChart, rateChart } from './bank-charts';
import { h, replace, toast } from './dom';
import { bankEmblem, bankIcon } from './bank-icons';

/** busy = 端末で営業中の日がある、hand = そのときの、店を開いていない端末の手元のお金（分からなければ null） */
export type BankViewMsg = BankView & { busy?: boolean; hand?: number | null };
export interface BankReply {
  ok: boolean;
  text?: string;
  reason?: string;
  pending?: boolean;
  view?: BankViewMsg;
  inbox?: DeliveryView[];
  sync?: { version: number; ops?: ServerOp[]; reload?: true };
}

type Sub = 'home' | 'rate' | 'tx' | 'stats';
const SUBS: [Sub, string][] = [
  ['home', 'ホーム'],
  ['rate', '金利'],
  ['tx', '取引'],
  ['stats', '経済統計'],
];

export interface BankPanelOptions {
  /** トースト・操作の画面を出す所 */
  root: HTMLElement;
  api: Api;
  auth: Auth;
  marketId: string;
  /** 店の中（端末で遊んでいる会社）から開いたとき: 手元のお金と、サーバーで動いたお金の受け取り */
  shop?: {
    money(): number | null;
    version(): number;
    /** 届け物・差分を手元の状態に入れて、返事をし終えるまで待つ */
    settle(r: BankReply, since: number): Promise<void>;
  };
  /** 店の外（市場の画面）でお金を動かしたあとに呼ぶ */
  onMoved?(): void;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 接続できない間の読み直しの間隔 */
const POLL_MS = 60_000;
const RETRY_MS = [5_000, 20_000, 60_000];

export const rateStr = (bp: number): string => `${(bp / 100).toFixed(2)}%`;
export const yenFull = (n: number): string => `${n < 0 ? '−' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;
const signed = (n: number): string => (n > 0 ? `+${yenFull(n)}` : yenFull(n));

/** 大きな額の読み（1億2,345万円 など。0 の桁は省く） */
export function yenRead(n: number): string {
  let v = Math.abs(Math.round(n));
  if (v === 0) return '0円';
  const units: [number, string][] = [
    [1e12, '兆'],
    [1e8, '億'],
    [1e4, '万'],
    [1, ''],
  ];
  let out = '';
  for (const [u, name] of units) {
    const q = Math.floor(v / u);
    v -= q * u;
    if (q > 0) out += `${q.toLocaleString('ja-JP')}${name}`;
  }
  return `${n < 0 ? '−' : ''}${out}円`;
}

const jst = (t: number) => new Date(t + 9 * HOUR);
const two = (n: number) => String(n).padStart(2, '0');
export const whenJst = (t: number): string => {
  const d = jst(t);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};

/** 残高 bal を年利 bp で ms ミリ秒預けたときの利息（円。目安の表示だけに使う。小数あり） */
export const interestFor = (bal: number, bp: number, ms: number): number => (bal * bp * ms) / INTEREST_DIV;

const TX_LABEL: Record<BankTxKind, string> = {
  open: '口座開設',
  deposit: '預け入れ',
  withdraw: '引き出し',
  cover: '自動引き出し',
  interest: '利息',
  send: '送金',
  recv: '受取',
};
const TX_FILTERS: [string, string, BankTxKind[]][] = [
  ['all', 'すべて', []],
  ['deposit', '預金', ['deposit']],
  ['withdraw', '引き出し', ['withdraw', 'cover']],
  ['interest', '利息', ['interest']],
  ['send', '送金', ['send']],
  ['recv', '受取', ['recv']],
];
const GAME_LABEL: Record<BankGame, string> = {
  blackjack: 'ブラックジャック',
  slot: 'スロット',
  chinchiro: 'チンチロ',
  roulette: 'ルーレット',
  baccarat: 'バカラ',
  sicbo: 'シックボー',
  craps: 'クラップス',
  carry: '開業前の今週の実績',
};

function rid(): string {
  const r = (globalThis.crypto as Crypto | undefined)?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `b-${r}`.slice(0, 60);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class BankPanel {
  readonly el: HTMLElement;
  private headEl = h('header', { class: 'jb-head' });
  private navEl = h('nav', { class: 'jb-nav', role: 'tablist', 'aria-label': 'JIRO BANK の画面の切り替え' });
  private bodyEl = h('div', { class: 'jb-body' });
  private view: BankViewMsg | null = null;
  private sub: Sub = 'home';
  private filter = 'all';
  private range: '1' | '7' | 'all' = '7';
  private moreRates = false;
  /** サーバーの時計 − 端末の時計 */
  private offset = 0;
  private active = false;
  private ticker: number | null = null;
  private hourTimer: number | null = null;
  private pollTimer: number | null = null;
  private retryTimer: number | null = null;
  private retries = 0;
  private ws: WebSocket | null = null;
  private loading: Promise<void> | null = null;
  private lastLoad = 0;
  private busyOp = false;
  /** 金利の知らせ（差分）を受け取ったあと、合計やゲームごとの数字をまだ読み直していない */
  private stale = false;
  private shownBal: number | null = null;
  private balAnim = 0;
  private closeSheet: (() => void) | null = null;
  /** 返事が来なかった操作（同じ操作の送り直しに同じ要求 ID を使う） */
  private unsent: { key: string; rid: string; at: number } | null = null;

  constructor(private o: BankPanelOptions) {
    this.el = h('div', { class: 'jb', 'data-bank': '' }, this.headEl, this.navEl, this.bodyEl);
    replace(this.bodyEl, h('p', { class: 'jb-loading' }, 'JIRO BANK につないでいます…'));
  }

  // ───────────── 動き始め・終わり ─────────────

  show(): void {
    if (this.active) return;
    this.active = true;
    document.addEventListener('visibilitychange', this.onVisible);
    this.ticker = window.setInterval(() => this.tick(), 100);
    void this.refresh();
  }

  hide(): void {
    if (!this.active) return;
    this.active = false;
    document.removeEventListener('visibilitychange', this.onVisible);
    for (const t of [this.ticker, this.hourTimer, this.pollTimer, this.retryTimer]) if (t !== null) window.clearTimeout(t);
    if (this.ticker !== null) window.clearInterval(this.ticker);
    this.ticker = this.hourTimer = this.pollTimer = this.retryTimer = null;
    cancelAnimationFrame(this.balAnim);
    this.closeSheet?.();
    this.disconnect();
  }

  dispose(): void {
    this.hide();
    this.el.remove();
  }

  /** 画面に戻ってきた: 隠れている間に変わったかもしれないので読み直す。隠れたら接続を閉じる（使わない接続を残さない） */
  private onVisible = (): void => {
    if (document.hidden) this.disconnect();
    else if (Date.now() - this.lastLoad > 5_000 || !this.ws) void this.refresh();
  };

  private now(): number {
    return Date.now() + this.offset;
  }

  // ───────────── 通信 ─────────────

  /** 読み直す（続けて呼ばれたら 1 回にまとめる） */
  refresh(): Promise<void> {
    this.loading ??= this.load().finally(() => (this.loading = null));
    return this.loading;
  }

  private async load(): Promise<void> {
    if (!this.active) return;
    this.lastLoad = Date.now();
    const wantWs = !this.ws && !document.hidden;
    try {
      const v = await this.o.api.bank<BankViewMsg & { ws?: string }>(this.o.auth.token, this.o.marketId, wantWs);
      if (!this.active) return;
      const { ws, ...view } = v;
      // 待っている間に、操作の返事でもっと新しい様子になっていれば、古い方は使わない
      if (!this.view || view.now >= this.view.now) this.setView(view);
      if (ws && !this.ws) this.connect(ws);
    } catch (e) {
      if (!this.active) return;
      if (!this.view) replace(this.bodyEl, h('div', { class: 'jb-loading' }, h('p', null, `JIRO BANK につながりませんでした: ${errText(e)}`), h('button', { class: 'jb-btn', type: 'button', onclick: () => void this.refresh() }, 'もう一度')));
      this.schedulePoll();
    }
  }

  private setView(v: BankViewMsg): void {
    this.offset = v.now - Date.now();
    this.view = v;
    this.stale = false;
    this.scheduleHour();
    this.schedulePoll();
    this.render();
  }

  /** 毎時 0 分のすぐあとに一度だけ読み直す（直近 7 日間の区切りが動く時刻。人によって少しずらす） */
  private scheduleHour(): void {
    if (this.hourTimer !== null) window.clearTimeout(this.hourTimer);
    const wait = HOUR - (this.now() % HOUR) + 2_000 + Math.random() * 15_000;
    this.hourTimer = window.setTimeout(() => void this.refresh(), wait);
  }

  /** 知らせの接続がない間だけ、60 秒ごとに読み直す */
  private schedulePoll(): void {
    if (this.pollTimer !== null) window.clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (!this.active || this.ws) return;
    this.pollTimer = window.setTimeout(() => {
      if (document.hidden) this.schedulePoll();
      else void this.refresh();
    }, POLL_MS);
  }

  private connect(token: string): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.o.api.bankWsUrl(this.o.marketId, token));
    } catch {
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      this.schedulePoll();
    };
    ws.onmessage = (e) => this.onMessage(String(e.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.active || document.hidden) return;
      this.schedulePoll();
      const wait = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]!;
      if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
      this.retryTimer = window.setTimeout(() => void this.refresh(), wait);
    };
  }

  private disconnect(): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.onclose = ws.onmessage = ws.onopen = null;
    ws.close();
  }

  private onMessage(text: string): void {
    let msg: { t?: string } | null = null;
    try {
      msg = JSON.parse(text) as { t?: string };
    } catch {
      return;
    }
    if (msg?.t === 'me') void this.refresh();
    else if (msg?.t === 'rate') this.applyRate(msg as BankRatePush);
  }

  /** 金利が変わった（差分）: 変わる前までの利息を前の金利で数えてから、新しい金利にする */
  private applyRate(p: BankRatePush): void {
    const v = this.view;
    if (!v || typeof p.bp !== 'number' || p.at < v.now) return;
    const was = v.bp;
    if (v.me) {
      const add = interestFor(v.me.bal, was, p.at - v.now) + v.me.rem / INTEREST_DIV;
      v.me.due += Math.floor(add);
      v.me.rem = Math.round((add - Math.floor(add)) * INTEREST_DIV);
      v.me.day += Math.floor(add);
      v.me.cum += Math.floor(add);
    }
    // 差分に入っていない数字（合計・ゲームごと）は、経済統計を開いたときに読み直す。棒グラフの今の時間には、増えた分を足しておく
    this.stale = true;
    const hr = Math.floor(p.at / HOUR);
    const last = v.hours.at(-1);
    if (last?.[0] === hr) last[1] += p.sum - v.sum;
    else v.hours.push([hr, p.sum - v.sum, 0]);
    v.now = p.at;
    v.bp = p.bp;
    v.tb = p.tb;
    v.sum = p.sum;
    v.funds = { ...v.funds, reserve: p.reserve, dep: p.dep };
    v.rates = [...v.rates, { at: p.at, bp: p.bp, tb: p.tb, sum: p.sum }];
    if (was !== p.bp) toast(this.o.root, `🏦 JIRO BANK の年利が ${rateStr(was)} → ${rateStr(p.bp)} に変わりました`, p.bp > was ? 'good' : 'info', 3600);
    this.render();
    this.headEl.querySelector('.jb-rate')?.classList.add('flash');
    if (this.sub === 'stats') window.setTimeout(() => void this.refresh(), 500 + Math.random() * 3_000);
  }

  /** 操作を送る（返事が来なかった同じ操作の送り直しは、同じ要求 ID で一度だけになる） */
  private async op(op: BankOp): Promise<boolean> {
    if (this.busyOp) return false;
    this.busyOp = true;
    const key = JSON.stringify(op);
    const p = this.unsent;
    const id = p && p.key === key && Date.now() - p.at < 120_000 ? p.rid : rid();
    this.unsent = { key, rid: id, at: Date.now() };
    const shop = this.o.shop;
    const money = shop?.money() ?? null;
    const since = shop?.version() ?? 0;
    try {
      const r = await this.o.api.bankOp<BankReply>(this.o.auth.token, this.o.marketId, {
        rid: id,
        op,
        ...(shop ? { since } : {}),
        ...(money !== null && Number.isFinite(money) ? { device: Math.floor(money) } : {}),
      });
      this.unsent = null;
      if (shop) await shop.settle(r, since);
      else if (r.ok) this.o.onMoved?.();
      if (!r.ok) {
        toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 4800);
        if (r.view && this.active) this.setView(r.view);
        return false;
      }
      toast(this.o.root, r.text ?? '受け付けました', 'good', 3200);
      // 端末とのやり取りが済んだ分は、サーバーの新しい残高を読み直す
      if (r.pending && shop) {
        await this.loading;
        await this.refresh();
      }
      else if (r.view && this.active) this.setView(r.view);
      return true;
    } catch (e) {
      toast(this.o.root, `送れませんでした: ${errText(e)}（通信を確かめて、もう一度押してください）`, 'warn', 5000);
      return false;
    } finally {
      this.busyOp = false;
    }
  }

  // ───────────── 動く数字 ─────────────

  /** 読み直してから今までに増えた利息（円。小数あり） */
  private grown(a: BankAccountView, v: BankViewMsg): number {
    return a.rem / INTEREST_DIV + interestFor(a.bal, v.bp, Math.max(0, this.now() - v.now));
  }

  private tick(): void {
    const v = this.view;
    if (!v?.me || document.hidden) return;
    const g = this.grown(v.me, v);
    const put = (sel: string, n: number) => {
      const el = this.bodyEl.querySelector<HTMLElement>(sel);
      if (!el) return;
      const [a, b] = n.toFixed(2).split('.') as [string, string];
      const main = el.firstElementChild!;
      const sub = el.lastElementChild!;
      const t = `¥${Number(a).toLocaleString('ja-JP')}`;
      if (main.textContent !== t) main.textContent = t;
      if (sub.textContent !== `.${b}`) sub.textContent = `.${b}`;
    };
    put('[data-jb-due]', v.me.due + g);
    put('[data-jb-day]', v.me.day + g);
    const cum = this.bodyEl.querySelector('[data-jb-cum]');
    const total = yenFull(Math.floor(v.me.cum + g));
    if (cum && cum.textContent !== total) cum.textContent = total;
  }

  /** 残高の数字を、前の値からなめらかに動かす */
  private animateBalance(el: HTMLElement, to: number): void {
    cancelAnimationFrame(this.balAnim);
    const from = this.shownBal ?? to;
    const show = (n: number) => {
      this.shownBal = n;
      el.textContent = Math.round(n).toLocaleString('ja-JP');
    };
    if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return show(to);
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 900);
      show(k === 1 ? to : from + (to - from) * (1 - (1 - k) ** 4));
      if (k < 1) this.balAnim = requestAnimationFrame(step);
    };
    show(from);
    this.balAnim = requestAnimationFrame(step);
  }

  // ───────────── 描く ─────────────

  private open(sub: Sub): void {
    if (this.sub === sub) return;
    this.sub = sub;
    this.render();
    if (this.stale && (sub === 'stats' || sub === 'rate')) void this.refresh();
    this.el.closest('.screen-inner')?.scrollTo({ top: 0 });
  }

  render(): void {
    const v = this.view;
    if (!v) return;
    replace(
      this.headEl,
      h('div', { class: 'jb-brand' }, bankEmblem(), h('div', null, h('b', null, 'JIRO BANK'), h('small', null, 'PRIVATE BANKING'))),
      h(
        'div',
        { class: 'jb-rate', 'data-jb-rate': String(v.bp), title: v.bp < v.tb ? '準備金で払える金利まで下がっています' : undefined },
        h('small', null, '現在の年利'),
        h('b', null, (v.bp / 100).toFixed(2), h('i', null, '%')),
      ),
    );
    replace(
      this.navEl,
      SUBS.map(([id, label]) => h('button', { class: `jb-tab${this.sub === id ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(this.sub === id), 'data-jb-tab': id, onclick: () => this.open(id) }, label)),
    );
    const kids = this.sub === 'home' ? this.home(v) : this.sub === 'rate' ? this.rate(v) : this.sub === 'tx' ? this.txs(v) : this.stats(v);
    replace(
      this.bodyEl,
      h('div', { class: `jb-page jb-p-${this.sub}`, 'data-jb-sub': this.sub }, kids),
      h('p', { class: 'jb-foot' }, `利息は 1 秒ごとに増え、ゲームの 1 年は現実の ${(365 / BANK.speed).toLocaleString('ja-JP')} 日で数えます。金利は、カジノの直近 7 日間の純利益で変わります。元本はいつでも全額引き出せます。`),
    );
    const bal = this.bodyEl.querySelector<HTMLElement>('[data-jb-balance]');
    if (bal && v.me) this.animateBalance(bal, v.me.bal);
    this.tick();
  }

  /** 小数が動く額（整数の部分と小数の部分を分ける） */
  private live(attr: string): HTMLElement {
    return h('b', { class: 'jb-num', [attr]: '' }, h('span', null, '¥0'), h('i', null, '.00'));
  }

  private stat(label: string, value: HTMLElement | string, sub?: string | HTMLElement | null, cls = ''): HTMLElement {
    return h('div', { class: `jb-stat ${cls}` }, h('small', null, label), typeof value === 'string' ? h('b', { class: 'jb-num' }, value) : value, typeof sub === 'string' ? h('span', null, sub) : (sub ?? null));
  }

  private home(v: BankViewMsg): (HTMLElement | null)[] {
    const a = v.me;
    if (!a) return [this.welcome(v)];
    const perDay = interestFor(a.bal, v.bp, DAY);
    const act = (k: 'deposit' | 'withdraw' | 'transfer', label: string, cls = '') =>
      h('button', { class: `jb-act ${cls}`, type: 'button', 'data-jb-act': k, onclick: () => this.sheet(k) }, bankIcon(k), h('span', null, label));
    return [
      a.auto
        ? h(
            'section',
            { class: 'jb-panel jb-auto', 'data-jb-auto': '' },
            h('p', null, 'ほかの会社からの送金を受け取るため、口座を用意しました。利用を始めると、預け入れもできます。'),
            h('button', { class: 'jb-btn gold', type: 'button', 'data-jb-open': '', onclick: () => void this.op({ k: 'open' }) }, '利用を始める'),
          )
        : null,
      // 前の版の途中のセーブが残っているときだけ: 手元のお金が分からないので、店を開くまで動かせない
      v.busy && v.hand == null && !this.o.shop
        ? h('p', { class: 'jb-note' }, '端末で営業中の日があります。預け入れ・引き出しのお金は、端末で営業を続けたときに動きます。')
        : null,
      h(
        'section',
        { class: 'jb-card' },
        h('div', { class: 'jb-card-top' }, h('span', null, '普通預金'), h('span', { class: 'jb-no' }, a.no)),
        h('div', { class: 'jb-balance' }, h('small', null, '預金残高'), h('b', { class: 'jb-num' }, h('i', null, '¥'), h('span', { 'data-jb-balance': String(a.bal) }, ''))),
        h('div', { class: 'jb-card-foot' }, h('span', null, a.bal >= 10_000 ? yenRead(a.bal) : ''), bankEmblem('jb-watermark')),
      ),
      h('div', { class: 'jb-acts' }, act('deposit', '預金', 'gold'), act('withdraw', '引き出し'), act('transfer', '送金')),
      h(
        'div',
        { class: 'jb-stats' },
        this.stat('現在年利', rateStr(v.bp), v.bp < v.tb ? `準備金の範囲の金利（表では ${rateStr(v.tb)}）` : perDay >= 1 ? `この残高で 1 日 約 ${yenFull(perDay)}` : null),
        this.stat('未払い利息', this.live('data-jb-due'), '預金・引き出し・送金のときに残高へ', 'live'),
        this.stat('直近 24 時間の利息', this.live('data-jb-day'), h('span', null, 'これまでの合計 ', h('span', { 'data-jb-cum': '' }, yenFull(a.cum)))),
      ),
      h(
        'section',
        { class: 'jb-panel jb-recent' },
        h('div', { class: 'jb-h' }, h('h4', null, '最近の取引'), h('button', { class: 'jb-link', type: 'button', 'data-jb-all': '', onclick: () => this.open('tx') }, 'すべて見る')),
        a.tx.length === 0 ? h('p', { class: 'jb-empty' }, '取引はまだありません') : h('ul', { class: 'jb-txs' }, a.tx.slice(0, 4).map((t) => this.txRow(t))),
      ),
    ];
  }

  private welcome(v: BankViewMsg): HTMLElement {
    const fact = (t: string, d: string) => h('li', null, h('b', null, t), h('span', null, d));
    return h(
      'section',
      { class: 'jb-welcome', 'data-jb-welcome': '' },
      bankEmblem('jb-seal'),
      h('h3', null, 'ようこそ、JIRO BANK へ'),
      h('p', null, 'カジノの収益を、預けてくださる皆さまへ利息としてお返しする銀行です。'),
      h('ul', null, fact(rateStr(v.bp), '現在の年利'), fact('上限なし', '預け入れの額'), fact('いつでも', '全額を引き出せます')),
      h('button', { class: 'jb-btn gold big', type: 'button', 'data-jb-open': '', onclick: () => void this.op({ k: 'open' }) }, '口座を開設する'),
    );
  }

  private txRow(t: BankTx): HTMLElement {
    const icon = t.k === 'cover' ? 'withdraw' : t.k === 'send' ? 'transfer' : t.k === 'recv' ? 'recv' : t.k;
    const what = t.k === 'send' ? `${t.who ?? ''}へ送金` : t.k === 'recv' ? `${t.who ?? ''}から受取` : t.k === 'cover' ? '自動引き出し（期限を過ぎた支払い）' : TX_LABEL[t.k];
    return h(
      'li',
      { class: `jb-tx ${t.amt > 0 ? 'in' : t.amt < 0 ? 'out' : ''}`, 'data-jb-tx': t.k },
      h('span', { class: 'jb-tx-i' }, bankIcon(icon)),
      h('span', { class: 'jb-tx-t' }, h('b', null, what), h('small', null, `${whenJst(t.at)}・取引番号 ${t.id.toUpperCase()}`)),
      h('span', { class: 'jb-tx-a' }, h('b', { class: 'jb-num' }, t.amt === 0 ? '—' : signed(t.amt)), h('small', null, `残高 ${yenFull(t.bal)}`)),
    );
  }

  private txs(v: BankViewMsg): (HTMLElement | null)[] {
    const a = v.me;
    if (!a) return [this.welcome(v)];
    const kinds = TX_FILTERS.find((f) => f[0] === this.filter)![2];
    const list = kinds.length === 0 ? a.tx : a.tx.filter((t) => kinds.includes(t.k));
    return [
      h(
        'div',
        { class: 'jb-chips', role: 'group', 'aria-label': '取引の種類' },
        TX_FILTERS.map(([id, label]) => h('button', { class: `jb-chip${this.filter === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(this.filter === id), 'data-jb-filter': id, onclick: () => ((this.filter = id), this.render()) }, label)),
      ),
      h(
        'section',
        { class: 'jb-panel' },
        list.length === 0 ? h('p', { class: 'jb-empty' }, 'この種類の取引はまだありません') : h('ul', { class: 'jb-txs' }, list.map((t) => this.txRow(t))),
        h('p', { class: 'jb-note' }, `新しい順。取引は ${BANK.keepTx} 件、利息は ${BANK.keepInterest} 件まで残ります。`),
      ),
    ];
  }

  private rate(v: BankViewMsg): (HTMLElement | null)[] {
    const f = v.funds;
    const now = this.now();
    const from = this.range === 'all' ? (v.rates[0]?.at ?? v.openedAt) : Math.max(v.rates[0]?.at ?? v.openedAt, now - Number(this.range) * DAY);
    const changes = v.rates.map((r, i) => ({ r, was: v.rates[i - 1] })).filter((x) => !x.was || x.was.bp !== x.r.bp).reverse();
    const shown = this.moreRates ? changes : changes.slice(0, 6);
    const why =
      v.bp < v.tb
        ? `表の金利は ${rateStr(v.tb)} ですが、準備金でこの先 7 日分の利息を払える ${rateStr(v.bp)} にしています。`
        : v.next
          ? `あと ${yenRead(v.next.need)} の純利益で ${rateStr(v.next.bp)} に上がります。`
          : '最も高い金利です。';
    return [
      h(
        'section',
        { class: 'jb-panel jb-ratehero' },
        h('div', { class: 'jb-stats two' }, this.stat('現在年利', rateStr(v.bp), null, 'big'), this.stat('直近 7 日間のカジノ純利益', yenFull(v.sum), Math.abs(v.sum) >= 10_000 ? yenRead(v.sum) : null, v.sum < 0 ? 'neg' : '')),
        h('p', { class: 'jb-note', 'data-jb-why': '' }, why),
        h(
          'ol',
          { class: 'jb-tiers', 'aria-label': '純利益と年利の表' },
          [...BANK.rates].reverse().map((r) =>
            h('li', { class: `${r.bp === v.tb ? 'on' : ''}${r.bp < v.tb ? ' done' : ''}`, 'data-jb-tier': String(r.bp) }, h('b', { class: 'jb-num' }, rateStr(r.bp)), h('small', null, Number.isFinite(r.from) ? `${yenRead(r.from).replace('円', '')}円以上` : `${yenRead(BANK.rates[BANK.rates.length - 2]!.from).replace('円', '')}円未満`)),
          ),
        ),
      ),
      h(
        'section',
        { class: 'jb-panel' },
        h(
          'div',
          { class: 'jb-h' },
          h('h4', null, '年利の推移'),
          h(
            'div',
            { class: 'jb-chips small', role: 'group', 'aria-label': 'グラフの期間' },
            ([['1', '24時間'], ['7', '7日間'], ['all', 'すべて']] as const).map(([id, label]) => h('button', { class: `jb-chip${this.range === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(this.range === id), 'data-jb-range': id, onclick: () => ((this.range = id), this.render()) }, label)),
          ),
        ),
        rateChart(v.rates, from, now),
      ),
      h('section', { class: 'jb-panel' }, h('div', { class: 'jb-h' }, h('h4', null, '直近 7 日間のカジノ純利益'), h('span', { class: 'jb-legend' }, h('i', { class: 'pos' }), '黒字', h('i', { class: 'neg' }), '赤字')), profitChart(v.hours, now, BANK.windowHours)),
      h(
        'section',
        { class: 'jb-panel jb-funds', 'data-jb-funds': '' },
        h('h4', null, '利息還元の原資'),
        h('p', { class: 'jb-note' }, `カジノの純利益の ${BANK.share.reserve / 100}% を利息還元準備金に入れ、利息はこの準備金だけから払います。準備金を超える利息は約束しません。`),
        this.row('利息還元準備金', yenFull(f.reserve), 'reserve'),
        this.row('お客さま全員の未払い利息', yenFull(f.owed)),
        this.row('お預かりしている預金の合計', yenFull(f.dep)),
        this.row('準備金で払える年利の上限', v.payable === null ? (f.reserve > 0 ? '上限なし（預金がありません）' : '0.00%') : v.payable >= 10_000 ? '100% 以上' : rateStr(v.payable)),
        f.debtReserve > 0 ? this.row('これから埋める損失（準備金の分）', yenFull(f.debtReserve)) : null,
      ),
      h(
        'section',
        { class: 'jb-panel' },
        h('h4', null, '金利の変更履歴'),
        changes.length === 0
          ? h('p', { class: 'jb-empty' }, '変更はまだありません')
          : h(
              'ul',
              { class: 'jb-changes', 'data-jb-changes': '' },
              shown.map(({ r, was }) =>
                h(
                  'li',
                  null,
                  h('time', null, whenJst(r.at)),
                  h('b', { class: 'jb-num' }, was ? `${rateStr(was.bp)} → ${rateStr(r.bp)}` : `開業 ${rateStr(r.bp)}`),
                  h('i', { class: !was ? '' : r.bp > was.bp ? 'up' : 'down' }, !was ? '' : r.bp > was.bp ? '▲ 上昇' : '▼ 下降'),
                  h('small', null, `純利益 ${yenFull(r.sum)}${r.bp < r.tb ? '・準備金の範囲' : ''}`),
                ),
              ),
            ),
        changes.length > 6 ? h('button', { class: 'jb-link', type: 'button', onclick: () => ((this.moreRates = !this.moreRates), this.render()) }, this.moreRates ? '閉じる' : `ほか ${changes.length - 6} 件を見る`) : null,
      ),
    ];
  }

  private row(label: string, value: string, attr?: string): HTMLElement {
    return h('div', { class: 'jb-row' }, h('span', null, label), h('b', { class: 'jb-num', ...(attr ? { [`data-jb-${attr}`]: '' } : {}) }, value));
  }

  private stats(v: BankViewMsg): (HTMLElement | null)[] {
    const t = v.totals;
    const f = v.funds;
    const funds: [string, number, string][] = [
      ['カジノ運営資金', f.house, `純利益の ${BANK.share.house / 100}%`],
      ['銀行の内部留保', f.retained, `純利益の ${BANK.share.retained / 100}%`],
      ['利息還元準備金', f.reserve, `純利益の ${BANK.share.reserve / 100}%`],
      ['預金者の未払い利息', f.owed, '準備金から取り分けた分'],
    ];
    const max = Math.max(1, ...funds.map((x) => x[1]));
    const games = BANK_GAMES.map((g) => [g, v.games[g]] as const).filter((x): x is readonly [BankGame, [number, number, number]] => !!x[1]);
    return [
      h(
        'section',
        { class: 'jb-panel wide' },
        h('div', { class: 'jb-stats four' }, this.stat('預金の合計', yenFull(f.dep), f.dep >= 10_000 ? yenRead(f.dep) : null), this.stat('口座の数', `${v.accounts} 口座`), this.stat('これまでに発生した利息', yenFull(t.accrued), `うち口座に入れた分 ${yenFull(t.paid)}`), this.stat('送金', yenFull(t.sent), `${t.sends.toLocaleString('ja-JP')} 回`)),
      ),
      h(
        'section',
        { class: 'jb-panel' },
        h('h4', null, '資金の区分'),
        funds.map(([label, n, sub]) => h('div', { class: 'jb-fund' }, h('span', null, label, h('small', null, sub)), h('b', { class: 'jb-num' }, yenFull(n)), h('i', { class: 'jb-meter', 'aria-hidden': 'true' }, h('i', { style: { width: `${(Math.max(0, n) / max) * 100}%` } })))),
        f.debtOwn + f.debtReserve > 0 ? h('p', { class: 'jb-note' }, `これからの純利益で埋める損失 ${yenFull(f.debtOwn + f.debtReserve)}`) : null,
      ),
      h(
        'section',
        { class: 'jb-panel' },
        h('h4', null, 'カジノの収益（開業から）'),
        this.row('賭け金の合計', yenFull(t.bet)),
        this.row('払戻金の合計', yenFull(t.pay)),
        this.row('返金の合計', yenFull(t.ref)),
        this.row('純利益', yenFull(t.net)),
        this.row('勝負の数', `${t.n.toLocaleString('ja-JP')} 回`),
      ),
      h(
        'section',
        { class: 'jb-panel wide' },
        h('h4', null, 'ゲームごとの純利益'),
        games.length === 0
          ? h('p', { class: 'jb-empty' }, 'カジノの決済はまだありません')
          : h(
              'table',
              { class: 'jb-table' },
              h('thead', null, h('tr', null, h('th', null, 'ゲーム'), h('th', null, '勝負'), h('th', null, '賭け金'), h('th', null, '純利益'))),
              h('tbody', null, games.map(([g, [n, bet, net]]) => h('tr', { 'data-jb-game': g }, h('th', null, GAME_LABEL[g]), h('td', { class: 'jb-num' }, n.toLocaleString('ja-JP')), h('td', { class: 'jb-num' }, yenFull(bet)), h('td', { class: `jb-num${net < 0 ? ' neg' : ''}` }, yenFull(net))))),
            ),
      ),
    ];
  }

  // ───────────── 預金・引き出し・送金の画面 ─────────────

  private sheet(kind: 'deposit' | 'withdraw' | 'transfer'): void {
    const v0 = this.view;
    if (!v0?.me || this.closeSheet) return;
    const title = kind === 'deposit' ? '預け入れ' : kind === 'withdraw' ? '引き出し' : '送金';
    const limit = () => {
      const v = this.view!;
      if (kind !== 'deposit') return v.me?.bal ?? 0;
      const dev = this.o.shop?.money() ?? null;
      if (dev === null) return Math.max(0, Math.min(v.cash, v.hand ?? v.cash));
      return Math.max(0, Math.min(v.cash, Math.floor(dev)));
    };
    let to: string | null = kind === 'transfer' && v0.to.length === 1 ? v0.to[0]!.id : null;
    // 「5 億 2000 万」のように打てる: 万・億を押すまでの数字（cur）と、押し終わった分（acc）
    let acc = 0;
    let cur = 0;
    let all = false;
    let step: 'input' | 'confirm' = 'input';
    const amount = () => (all ? limit() : acc + cur);
    const box = h('div', { class: 'jb-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, 'data-jb-sheet': kind });
    const overlay = h('div', { class: 'modal-overlay jb-overlay' }, box);
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      this.closeSheet = null;
    };
    const press = (k: string) => {
      if (k === 'all') {
        all = true;
      } else {
        if (all) {
          acc = 0;
          cur = k === 'back' ? limit() : 0;
          all = false;
        }
        if (k === 'half') {
          acc = 0;
          cur = Math.floor(limit() / 2);
        } else if (k === 'clear') acc = cur = 0;
        else if (k === 'back') {
          cur = Math.floor((acc + cur) / 10);
          acc = 0;
        } else {
          const next = k === '億' || k === '万' ? { a: acc + (cur || (acc === 0 ? 1 : 0)) * (k === '億' ? 1e8 : 1e4), c: 0 } : { a: acc, c: cur * 10 + Number(k) };
          if (next.a + next.c <= BANK.maxAmount) {
            acc = next.a;
            cur = next.c;
          }
        }
      }
      draw();
    };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (/^[0-9]$/.test(k)) press(k);
      else if (k === 'Backspace') press('back');
      else if (k === 'Escape') close();
      else if (k === 'Enter') submit();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const problem = (): string | null => {
      const n = amount();
      if (kind === 'transfer' && !to) return '送り先を選んでください';
      if (n <= 0) return null;
      if (n > limit()) return kind === 'deposit' ? `今預けられるのは ${yenFull(limit())} までです` : `預金残高を超えています（今 ${yenFull(limit())}）`;
      return null;
    };
    const submit = () => {
      if (amount() <= 0 || problem() || this.busyOp) return;
      if (kind === 'transfer' && step === 'input') {
        step = 'confirm';
        draw();
        return;
      }
      const n = amount();
      const op: BankOp = kind === 'deposit' ? { k: 'deposit', amount: n } : kind === 'withdraw' ? { k: 'withdraw', amount: all ? null : n } : { k: 'transfer', to: to!, amount: n };
      box.classList.add('sending');
      void this.op(op).then((ok) => {
        box.classList.remove('sending');
        if (ok) close();
        else draw();
      });
    };
    const draw = () => {
      const v = this.view!;
      const n = amount();
      const bad = problem();
      const bal = v.me?.bal ?? 0;
      const after = kind === 'deposit' ? bal + n : bal - n;
      const okRow = (label: string) =>
        h(
          'div',
          { class: 'jb-sheet-foot' },
          h('button', { class: 'jb-btn', type: 'button', 'data-jb-cancel': '', onclick: () => (step === 'confirm' ? ((step = 'input'), draw()) : close()) }, step === 'confirm' ? '戻る' : 'やめる'),
          h('button', { class: 'jb-btn gold', type: 'button', 'data-jb-ok': '', disabled: n <= 0 || !!bad, onclick: submit }, label),
        );
      const name = v.to.find((x) => x.id === to)?.name ?? '';
      if (step === 'confirm') {
        replace(
          box,
          h('h3', null, '送金の内容の確認'),
          h('div', { class: 'jb-confirm' }, this.row('送り先', name), this.row('送金額', yenFull(n)), this.row('手数料', '¥0'), this.row('送金のあとの残高', yenFull(after))),
          h('p', { class: 'jb-note' }, '送ったお金は取り消せません。相手の会社の口座にすぐ入ります。'),
          okRow('送金する'),
        );
        return;
      }
      const rate = kind === 'deposit' && n > 0 ? appliedRate(v.sum, v.funds.reserve, v.funds.dep + n) : null;
      const key = (k: string, label = k, cls = '') => h('button', { class: `jb-key ${cls}`, type: 'button', 'data-jb-key': k, onclick: () => press(k) }, label);
      replace(
        box,
        h('h3', null, title),
        h(
          'div',
          { class: 'jb-sheet-main' },
          h(
            'div',
            { class: 'jb-sheet-l' },
            kind === 'transfer'
              ? v.to.length === 0
                ? h('p', { class: 'jb-note' }, 'この市場には、送金できるほかのプレイヤーの会社がまだありません。')
                : h('div', { class: 'jb-tos', role: 'radiogroup', 'aria-label': '送り先' }, v.to.map((x) => h('button', { class: `jb-to${to === x.id ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(to === x.id), 'data-jb-to': x.id, onclick: () => ((to = x.id), draw()) }, x.name)))
              : null,
            h('div', { class: `jb-amount${n > limit() ? ' bad' : ''}`, 'aria-live': 'polite' }, h('b', { class: 'jb-num', 'data-jb-amount': String(n) }, h('i', null, '¥'), n.toLocaleString('ja-JP')), h('small', null, n > 0 ? yenRead(n) : '金額を入れてください')),
            this.row(kind === 'deposit' ? '預けられるお金' : '預金残高', yenFull(limit())),
            this.row(kind === 'deposit' ? '預けたあとの残高' : `${title}のあとの残高`, n > 0 && n <= limit() ? yenFull(after) : '—'),
            rate !== null && n <= limit() ? this.row('預けたあとの年利', `${rateStr(rate)}（1 日 約 ${yenFull(interestFor(after, rate, DAY))}）`) : null,
            h('p', { class: `jb-note${bad ? ' bad' : ''}`, 'data-jb-problem': bad ? '1' : '0' }, bad ?? (kind === 'deposit' ? (v.busy ? '今日の売上は、営業を終えてから預けられます。' : '預けた時点から利息がつきます。') : kind === 'withdraw' ? '未払い利息も、このとき残高に入ります。' : '上限と手数料はありません。')),
          ),
          h(
            'div',
            { class: 'jb-pad' },
            ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => key(k)),
            key('万', '万', 'unit'),
            key('0'),
            key('億', '億', 'unit'),
            key('half', '半分', 'sub'),
            key('all', '全額', 'sub'),
            key('back', '⌫', 'sub'),
          ),
        ),
        okRow(kind === 'transfer' ? '内容を確かめる' : kind === 'deposit' ? '預け入れる' : '引き出す'),
      );
    };
    overlay.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === overlay) close();
    });
    window.addEventListener('keydown', onKey, true);
    this.closeSheet = close;
    draw();
    this.o.root.append(overlay);
  }
}

/** JIRO BANK の建物から開く（画面いっぱい。閉じると操作に戻る） */
export function openBankScreen(o: BankPanelOptions, onClose: () => void): () => void {
  const panel = new BankPanel(o);
  const close = () => {
    panel.dispose();
    el.remove();
    onClose();
  };
  const el = h('div', { class: 'screen bank-screen', 'data-bank-screen': '' }, h('div', { class: 'screen-inner wide' }, panel.el, h('button', { class: 'jb-btn jb-leave', type: 'button', 'data-bank-close': '', onclick: close }, '← 銀行を出る')));
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  o.root.append(el);
  panel.show();
  return close;
}
