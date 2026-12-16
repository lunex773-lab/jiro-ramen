// 証券の画面（docs/STOCK_PLAN.md 12 章。まんぷく証券）。市場の画面の「証券」タブと、店の左隣の建物（まんぷく証券）の両方から開く。
//
// 市場（銘柄の一覧・値上がり/値下がり）・銘柄（グラフ・板・注文・公開買付け）・ポートフォリオ・自社株（株式会社化・配当・新株・自社株買い）・
// 経営権（子会社・承認・公開買付けへの応募・移り変わり）の 5 つ。値上がりは赤・値下がりは青（日本の証券会社の慣わし）。
// 通信は少なく: 開いたとき・操作のあと・成立の時刻のすぐあとだけ読み直す（自動の読み直しはしない。手動の「更新」もある）。

import { STOCK, feeFor, priceBand, tobMinPrice, type DeliveryView, type StockDetailView, type StockLineView, type StockView } from '@jiro/core';
import type { Api, Auth } from '../net/api';
import { confirmDialog, h, replace, toast, yenStr } from './dom';
import { cardHead, kpi, kpiRow, yenSigned } from './kit';

type Sub = 'market' | 'stock' | 'portfolio' | 'own' | 'control';
const SUBS: [Sub, string][] = [
  ['market', '📊 市場'],
  ['stock', '🔎 銘柄'],
  ['portfolio', '💼 ポートフォリオ'],
  ['own', '🏛 自社株'],
  ['control', '👑 経営権'],
];

export interface StockPanelOptions {
  /** トースト・確認の画面を出す所 */
  root: HTMLElement;
  api: Api;
  auth: Auth;
  marketId: string;
  /** 端末で営業中のとき、お金の預かり・返金の届け物を端末の状態にすぐ入れる（入れて返事をし終えるまで待てるように Promise を返す） */
  onInbox?: (items: DeliveryView[]) => void | Promise<void>;
  /**
   * 端末で営業中の会社の手元のお金（店の中の画面から開いたとき。統合修正 v2.0 FIX-003）。買い注文に添えて送り、
   * サーバーが預かり待ちの分を引いて足りるかをその場で確かめる。画面の「投資に使えるお金」にも使う。分からなければ null
   */
  deviceMoney?: () => number | null;
}

const fmtN = (n: number) => Math.round(n).toLocaleString('ja-JP');
const yen = (n: number) => yenStr(Math.round(n));
const pctS = (x: number, digits = 1) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(digits)}%`;
const change = (l: Pick<StockLineView, 'price' | 'prevClose'>) => (l.prevClose > 0 ? l.price / l.prevClose - 1 : 0);
const dirCls = (x: number) => (x > 0.00001 ? 'up' : x < -0.00001 ? 'down' : 'flat');
const arrow = (x: number) => (x > 0.00001 ? '▲' : x < -0.00001 ? '▼' : '―');
const hm = (t: number) => {
  const d = new Date(t + 9 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
const md = (t: number) => {
  const d = new Date(t + 9 * 3_600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};
/** 値動きの数字のカード（上がりは赤・下がりは青。証券の画面だけの決まり） */
function dkpi(label: string, value: string, sub: string | null, x: number, on: 'value' | 'sub' = 'value'): HTMLElement {
  const el = kpi(label, value, sub);
  el.classList.add(`stk-k-${on}`, `stk-${dirCls(x)}`);
  return el;
}
const STRATEGY_LABEL: Record<string, string> = { budget: '安さで勝負', standard: 'ふつう', premium: '高めの値段' };

function rid(): string {
  const r = (globalThis.crypto as Crypto | undefined)?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `s-${r}`.slice(0, 60);
}

/** 高解像度のキャンバス（CSS の大きさ × 画面の細かさ） */
function canvas(w: number, hgt: number, cls: string): { c: HTMLCanvasElement; g: CanvasRenderingContext2D; w: number; h: number } {
  const c = h('canvas', { class: cls }) as HTMLCanvasElement;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  c.width = Math.round(w * dpr);
  c.height = Math.round(hgt * dpr);
  c.style.width = `${w}px`;
  c.style.height = `${hgt}px`;
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  return { c, g, w, h: hgt };
}

const UP = '#ff5d5d';
const DOWN = '#4aa3ff';

/** 一覧の小さな値動きのグラフ */
function spark(values: number[], w = 84, hgt = 26): HTMLElement {
  const { c, g } = canvas(w, hgt, 'stk-spark');
  if (values.length < 2) {
    g.strokeStyle = 'rgba(255,255,255,0.25)';
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(2, hgt / 2);
    g.lineTo(w - 2, hgt / 2);
    g.stroke();
    return c;
  }
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const y = (v: number) => (hi === lo ? hgt / 2 : 3 + (1 - (v - lo) / (hi - lo)) * (hgt - 6));
  const color = values.at(-1)! >= values[0]! ? UP : DOWN;
  const grad = g.createLinearGradient(0, 0, 0, hgt);
  grad.addColorStop(0, `${color}55`);
  grad.addColorStop(1, `${color}00`);
  g.beginPath();
  values.forEach((v, i) => {
    const x = 2 + (i / (values.length - 1)) * (w - 4);
    if (i === 0) g.moveTo(x, y(v));
    else g.lineTo(x, y(v));
  });
  g.strokeStyle = color;
  g.lineWidth = 1.6;
  g.stroke();
  g.lineTo(w - 2, hgt);
  g.lineTo(2, hgt);
  g.closePath();
  g.fillStyle = grad;
  g.fill();
  return c;
}

/** ローソク足（日足）と出来高。理論株価は点線 */
function candleChart(d: StockDetailView, w: number, hgt: number): HTMLElement {
  const { c, g } = canvas(w, hgt, 'stk-chart');
  const cs = d.candles.slice(-60);
  const padL = 6;
  const padR = 52;
  const volH = Math.round(hgt * 0.18);
  const top = 10;
  const bottom = hgt - volH - 18;
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(0, 0, w, hgt);
  if (cs.length === 0) {
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = '13px sans-serif';
    g.textAlign = 'center';
    g.fillText('まだ約定がありません（成立すると日足が出ます）', w / 2, hgt / 2);
    return c;
  }
  const T = d.line.theoretical;
  let lo = Math.min(...cs.map((x) => x[3]), T, d.line.price);
  let hi = Math.max(...cs.map((x) => x[2]), T, d.line.price);
  if (hi === lo) {
    hi += 1;
    lo = Math.max(0, lo - 1);
  }
  const span = hi - lo;
  hi += span * 0.06;
  lo = Math.max(0, lo - span * 0.06);
  const y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * (bottom - top);
  // 目盛り
  g.strokeStyle = 'rgba(255,255,255,0.08)';
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.font = '10px sans-serif';
  g.textAlign = 'left';
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4;
    const yy = y(v);
    g.beginPath();
    g.moveTo(padL, yy);
    g.lineTo(w - padR, yy);
    g.stroke();
    g.fillText(fmtN(v), w - padR + 4, yy + 3);
  }
  const n = Math.max(cs.length, 20);
  const step = (w - padL - padR) / n;
  const bw = Math.max(2, step * 0.62);
  const maxVol = Math.max(1, ...cs.map((x) => x[5]));
  cs.forEach((x, i) => {
    const cx = padL + step * (n - cs.length + i) + step / 2;
    const up = x[4] >= x[1];
    g.strokeStyle = g.fillStyle = up ? UP : DOWN;
    g.beginPath();
    g.moveTo(cx, y(x[2]));
    g.lineTo(cx, y(x[3]));
    g.stroke();
    const y1 = y(Math.max(x[1], x[4]));
    const y2 = y(Math.min(x[1], x[4]));
    g.fillRect(cx - bw / 2, y1, bw, Math.max(1.2, y2 - y1));
    // 出来高
    const vh = (x[5] / maxVol) * (volH - 4);
    g.globalAlpha = 0.5;
    g.fillRect(cx - bw / 2, hgt - 16 - vh, bw, vh);
    g.globalAlpha = 1;
  });
  // 理論株価（点線）
  g.setLineDash([5, 4]);
  g.strokeStyle = '#f2c200';
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(padL, y(T));
  g.lineTo(w - padR, y(T));
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = '#f2c200';
  g.fillText(`理論 ${fmtN(T)}`, w - padR + 4, Math.min(bottom, Math.max(top + 8, y(T) - 6)));
  // 日付
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.textAlign = 'left';
  g.fillText(cs[0]![0].slice(5).replace('-', '/'), padL, hgt - 3);
  g.textAlign = 'right';
  g.fillText(cs.at(-1)![0].slice(5).replace('-', '/'), w - padR, hgt - 3);
  return c;
}

export class StockPanel {
  readonly el: HTMLElement;
  private headEl: HTMLElement;
  private tabsEl: HTMLElement;
  private bodyEl: HTMLElement;
  private view: StockView | null = null;
  /** 知らせた差し戻しの最後の時刻 */
  private seenRejectAt = 0;
  private detail: StockDetailView | null = null;
  private sub: Sub = 'market';
  private selected: string | null = null;
  private filter: 'all' | 'ai' | 'player' | 'held' = 'all';
  private offset = 0;
  private auctionTimer: number | null = null;
  private clockTimer: number | null = null;
  private busyOp = false;
  private active = false;
  /** 注文の入力（銘柄ごとに覚える） */
  private form = { side: 'buy' as 'buy' | 'sell', type: 'limit' as 'limit' | 'market', price: 0, qty: 100, days: 1, company: '' };
  private tobForm: { price: number; qty: number; days: number } | null = null;
  /** 返事が来なかった操作（同じ操作の送り直しに同じ要求 ID を使う） */
  private unsent: { key: string; rid: string; at: number } | null = null;

  constructor(private o: StockPanelOptions) {
    this.headEl = h('div', { class: 'stk-head' });
    this.tabsEl = h('div', { class: 'stk-tabs', role: 'tablist', 'aria-label': '証券の画面の切り替え' });
    this.bodyEl = h('div', { class: 'stk-body' });
    this.el = h('div', { class: 'stk', 'data-stocks': '' }, this.headEl, this.tabsEl, this.bodyEl);
    replace(this.bodyEl, h('p', { class: 'note' }, '証券の情報を読み込んでいます…'));
  }

  /** 見えるようにした（読み直しと時計を動かす） */
  show(): void {
    if (this.active) return;
    this.active = true;
    void this.refresh();
    this.clockTimer = window.setInterval(() => this.tick(), 1000);
  }

  /** 見えなくなった（時計と成立の時刻の読み直しを止める） */
  hide(): void {
    this.active = false;
    if (this.clockTimer !== null) window.clearInterval(this.clockTimer);
    if (this.auctionTimer !== null) window.clearTimeout(this.auctionTimer);
    this.clockTimer = this.auctionTimer = null;
  }

  dispose(): void {
    this.hide();
    this.el.remove();
  }

  private now(): number {
    return Date.now() + this.offset;
  }

  /** 詳しい様子を出している銘柄（銘柄の画面は選んだ銘柄、自社株の画面は自分の会社） */
  private detailId(v: StockView | null): string | null {
    if (this.sub === 'stock') return this.selected;
    if (this.sub === 'own') return v?.me?.listed ? v.me.companyId : null;
    return null;
  }

  /** 読み直す。詳しい様子を出している画面なら、全体と詳しい様子を 1 回の通信でまとめて読む（無料枠） */
  async refresh(): Promise<void> {
    try {
      const want = this.detailId(this.view);
      const v = await this.o.api.stocks<StockView & { detail?: StockDetailView | null }>(this.o.auth.token, this.o.marketId, want);
      this.offset = v.serverNow - Date.now();
      // 画面を開いている間に差し戻された注文があれば、理由を知らせる（開いたときの古いものは知らせない）
      const newest = (v.rejected ?? [])[0]?.at ?? 0;
      if (this.view && newest > this.seenRejectAt) {
        const fresh = (v.rejected ?? []).filter((x) => x.at > this.seenRejectAt);
        toast(this.o.root, `${fresh[0]!.name}の${fresh[0]!.side === 'buy' ? '買い' : '売り'}注文: ${fresh[0]!.reason}${fresh.length > 1 ? `（ほか ${fresh.length - 1} 件。「ポートフォリオ」に理由）` : ''}`, 'warn', 6000);
      }
      this.seenRejectAt = Math.max(this.seenRejectAt, newest);
      this.view = v;
      if (v.detail) this.setDetail(v.detail);
      // 株式会社になったばかりなど、出すべき銘柄が変わったら読み足す
      const now = this.detailId(v);
      if (now && now !== this.detail?.line.id) await this.loadDetail(now, false);
      this.render();
      this.scheduleAuctionRefresh();
    } catch (e) {
      replace(this.bodyEl, h('p', { class: 'note bad' }, `証券の情報を読み込めませんでした: ${e instanceof Error ? e.message : String(e)}`));
    }
  }

  /** 成立の時刻のすぐあとに一度だけ読み直す（それ以外は読み直さない: 無料枠） */
  private scheduleAuctionRefresh(): void {
    if (this.auctionTimer !== null) window.clearTimeout(this.auctionTimer);
    this.auctionTimer = null;
    if (!this.active || !this.view) return;
    const wait = this.view.nextAuctionAt - this.now() + 8000;
    if (wait > 0 && wait < 6 * 3_600_000) this.auctionTimer = window.setTimeout(() => void this.refresh(), wait);
  }

  private async loadDetail(id: string, render = true): Promise<void> {
    try {
      this.setDetail(await this.o.api.stockDetail<StockDetailView>(this.o.auth.token, this.o.marketId, id));
    } catch (e) {
      toast(this.o.root, `銘柄の情報を読み込めませんでした: ${e instanceof Error ? e.message : String(e)}`, 'warn', 3500);
    }
    if (render) this.render();
  }

  private setDetail(d: StockDetailView): void {
    this.detail = d;
    const id = d.line.id;
    if (this.form.company !== id) {
      this.form = { side: 'buy', type: 'limit', price: d.line.price, qty: 100, days: 1, company: id };
      this.tobForm = null;
    }
  }

  private tick(): void {
    const t = this.headEl.querySelector('[data-stk-countdown]');
    if (!t || !this.view) return;
    const left = Math.max(0, this.view.nextAuctionAt - this.now());
    const hh = Math.floor(left / 3_600_000);
    const mm = Math.floor((left % 3_600_000) / 60_000);
    const ss = Math.floor((left % 60_000) / 1000);
    t.textContent = `${hh > 0 ? `${hh}:` : ''}${String(mm).padStart(hh > 0 ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`;
  }

  /** 操作を送る（同じ操作の送り直しは要求 ID で一度だけ） */
  private async op(op: { kind: string } & Record<string, unknown>, confirm?: { title: string; body: string; ok: string; danger?: boolean }): Promise<boolean> {
    if (this.busyOp) return false;
    if (confirm && !(await confirmDialog(this.o.root, confirm.title, confirm.body, confirm.ok, confirm.danger))) return false;
    this.busyOp = true;
    // 返事が来なかった操作をもう一度押したときは、同じ要求 ID で送る（届いていればサーバーが一度だけにする。2 分まで）。
    // 手元のお金は送るたびに変わるので、同じ操作かは手元のお金を添える前の形で比べる
    const key = JSON.stringify(op);
    const p = this.unsent;
    const id = p && p.key === key && Date.now() - p.at < 120_000 ? p.rid : rid();
    this.unsent = { key, rid: id, at: Date.now() };
    const dm = op.kind === 'order' && op.side === 'buy' && this.view?.busy ? (this.o.deviceMoney?.() ?? null) : null;
    const body = dm !== null && Number.isFinite(dm) ? { ...op, deviceMoney: Math.floor(dm) } : op;
    try {
      const r = await this.o.api.stockOp(this.o.auth.token, this.o.marketId, id, body);
      this.unsent = null;
      // 預かりの届け物は、入れて返事をし終えてから次の操作を受け付ける（続けて出した注文で、同じ預かりを二度数えない）
      if (r.inbox && r.inbox.length > 0) await this.o.onInbox?.(r.inbox);
      if (!r.ok) {
        toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 4500);
        return false;
      }
      toast(this.o.root, r.data?.text ?? 'できました', 'good', 3200);
      await this.refresh();
      return true;
    } catch (e) {
      toast(this.o.root, `送れませんでした: ${e instanceof Error ? e.message : String(e)}（通信を確かめて、もう一度押してください）`, 'warn', 5000);
      return false;
    } finally {
      this.busyOp = false;
    }
  }

  private open(sub: Sub, company?: string | null): void {
    this.sub = sub;
    if (sub === 'stock' && company) this.selected = company;
    const want = this.detailId(this.view);
    if (want && want !== this.detail?.line.id) void this.loadDetail(want);
    this.render();
    this.el.closest('.screen-inner')?.scrollTo({ top: 0 });
  }

  // ───────────── 描く ─────────────

  render(): void {
    const v = this.view;
    if (!v) return;
    replace(
      this.headEl,
      h('div', { class: 'stk-brand' }, h('span', { class: 'stk-logo' }, '🏦'), h('b', null, 'まんぷく証券'), h('small', null, '共通市場の株式市場')),
      h(
        'div',
        { class: 'stk-clock' },
        v.closed ? h('span', { class: 'stk-closed' }, '株式市場は閉じました') : [h('span', null, `次の成立 ${hm(v.nextAuctionAt)}`), h('b', { 'data-stk-countdown': '' }, '')],
        h('button', { class: 'btn ghost small', type: 'button', 'data-stk-refresh': '', onclick: () => void this.refresh() }, '↻ 更新'),
      ),
    );
    this.tick();
    replace(
      this.tabsEl,
      SUBS.map(([id, label]) =>
        h(
          'button',
          {
            class: `mtab${this.sub === id ? ' on' : ''}`,
            role: 'tab',
            type: 'button',
            'aria-selected': String(this.sub === id),
            'data-stk-tab': id,
            onclick: () => this.open(id, id === 'stock' ? (this.selected ?? v.lines.find((l) => !l.delisted)?.id ?? null) : null),
          },
          label,
        ),
      ),
    );
    const scroll = this.bodyEl.scrollTop;
    const content =
      this.sub === 'market' ? this.marketCards(v) : this.sub === 'stock' ? this.stockCards(v) : this.sub === 'portfolio' ? this.portfolioCards(v) : this.sub === 'own' ? this.ownCards(v) : this.controlCards(v);
    replace(this.bodyEl, h('div', { class: 'grid2', 'data-stk-sub': this.sub }, content));
    this.bodyEl.scrollTop = scroll;
  }

  private tags(l: StockLineView): HTMLElement {
    return h(
      'span',
      { class: 'stk-tags' },
      l.mine ? h('i', { class: 'stk-tag mine' }, '自社') : null,
      l.parentMine ? h('i', { class: 'stk-tag sub' }, '子会社') : null,
      h('i', { class: `stk-tag ${l.kind}` }, l.kind === 'ai' ? 'AI' : 'プレイヤー'),
      l.delisted ? h('i', { class: 'stk-tag gone' }, l.delisted === 'bankrupt' ? '紙くず' : '精算済み') : null,
    );
  }

  private marketCards(v: StockView): (HTMLElement | null)[] {
    const live = v.lines.filter((l) => !l.delisted);
    const cap = live.reduce((a, l) => a + l.cap, 0);
    const ups = live.filter((l) => change(l) > 0).length;
    const downs = live.filter((l) => change(l) < 0).length;
    const pf = v.portfolio;
    const lines = v.lines.filter((l) => (this.filter === 'all' ? true : this.filter === 'held' ? l.myShares > 0 || l.mine : l.kind === this.filter));
    const ranked = [...live].sort((a, b) => change(b) - change(a));
    const rankList = (title: string, list: StockLineView[]) =>
      h(
        'div',
        { class: 'stk-rank' },
        h('b', null, title),
        list.length === 0
          ? h('small', { class: 'tsub' }, '―')
          : list.map((l) => h('button', { class: 'stk-rank-row', type: 'button', onclick: () => this.open('stock', l.id) }, h('span', null, l.name), h('i', { class: dirCls(change(l)) }, pctS(change(l))))),
      );
    return [
      kpiRow(
        [
          kpi('時価総額（全銘柄）', yen(cap), `${live.length}銘柄`),
          kpi('値上がり / 値下がり', `${ups} / ${downs}`, '前の日の最後の値段と比べて'),
          pf ? dkpi('持ち株の評価額', yen(pf.value), pf.lines.length > 0 ? `含み損益 ${yenSigned(pf.unrealized, true)}` : '持っている株はありません', pf.unrealized, 'sub') : null,
          v.me ? kpi('投資に使えるお金', pf ? yen(pf.cash) : '—', '会社のお金（買い注文で預けている分を除く）') : null,
        ],
        'stk-kpis',
      ),
      h(
        'section',
        { class: 'card wide stk-list' },
        cardHead('銘柄の一覧', '日本時間の 9・12・15・18・21 時に、出ている注文をまとめて成立させます（板寄せ）。値段は前の日の最後の値段の ±15% まで動きます。「理論」は会社の利益・現金・借金から計算した値段で、毎日0時に計算し直します。'),
        h(
          'div',
          { class: 'stk-chips' },
          (
            [
              ['all', 'すべて'],
              ['ai', 'AI 企業'],
              ['player', 'プレイヤー'],
              ['held', '持ち株'],
            ] as const
          ).map(([id, label]) =>
            h(
              'button',
              {
                class: `chip${this.filter === id ? ' on' : ''}`,
                type: 'button',
                'data-stk-filter': id,
                onclick: () => {
                  this.filter = id;
                  this.render();
                },
              },
              label,
            ),
          ),
        ),
        lines.length === 0
          ? h('p', { class: 'note' }, v.lines.length === 0 ? '上場している会社はまだありません' : '当てはまる銘柄はありません')
          : h(
              'div',
              { class: 'stk-rows' },
              lines.map((l) => {
                const ch = change(l);
                const ratio = l.theoretical > 0 ? l.price / l.theoretical : 1;
                return h(
                  'button',
                  { class: `stk-row${l.mine ? ' mine' : ''}${l.delisted ? ' gone' : ''}`, type: 'button', 'data-stk-row': l.id, onclick: () => this.open('stock', l.id) },
                  h('span', { class: 'stk-name' }, h('b', null, l.name), this.tags(l)),
                  spark(l.spark),
                  h('span', { class: 'stk-price' }, h('b', null, yen(l.price)), h('i', { class: dirCls(ch) }, `${arrow(ch)} ${pctS(ch)}`)),
                  h(
                    'span',
                    { class: 'stk-meta' },
                    h('small', null, `時価総額 ${yen(l.cap)}`),
                    h('small', { class: ratio < 0.85 ? 'cheap' : ratio > 1.15 ? 'dear' : '' }, l.delisted ? '' : `理論 ${yen(l.theoretical)}（${ratio.toFixed(2)}倍）`),
                    l.volume > 0 ? h('small', null, `今日の出来高 ${fmtN(l.volume)}株`) : null,
                  ),
                );
              }),
            ),
      ),
      this.capRankCard(v, live, cap),
      h('section', { class: 'card stk-ranks' }, cardHead('値上がり・値下がり'), rankList('値上がり', ranked.filter((l) => change(l) > 0).slice(0, 3)), rankList('値下がり', [...ranked].reverse().filter((l) => change(l) < 0).slice(0, 3))),
      h(
        'section',
        { class: 'card stk-investors' },
        cardHead('AI の投資家', 'AI の投資家 7 人は、成立の時刻の直前にそれぞれの考えで注文します（安定・成長・短期・割安・大口・ハイリスク・長期）。お金は補充されません。'),
        h(
          'div',
          { class: 'table' },
          v.investors.map((iv) => h('div', { class: 'trow' }, h('div', { class: 'tname' }, iv.name, h('small', null, iv.kind)), h('div', { class: 'tsub' }, `資産 ${yen(iv.worth)}`))),
        ),
      ),
      this.eventsCard(v, '市場の出来事'),
    ];
  }

  /** 時価総額のランキング（この市場。上場している会社だけ。オーナーの判断 2026-12-02） */
  private capRankCard(v: StockView, live: StockLineView[], total: number): HTMLElement {
    const ranked = [...live].sort((a, b) => b.cap - a.cap);
    // 同じ時価総額は同じ順位（全国の順位と同じ決まり）
    const rankOf = (i: number) => ranked.findIndex((x) => x.cap === ranked[i]!.cap);
    const myRank = (() => {
      const i = ranked.findIndex((l) => l.mine);
      return i < 0 ? -1 : rankOf(i);
    })();
    const medal = (i: number) => {
      const r = rankOf(i);
      return r === 0 ? '🥇' : r === 1 ? '🥈' : r === 2 ? '🥉' : String(r + 1);
    };
    return h(
      'section',
      { class: 'card stk-caprank', 'data-stk-caprank': '' },
      cardHead('時価総額ランキング', '時価総額 = 株価（最後の値段）× 議決権のある株の数。載るのは上場している会社（AI 企業と、株式会社になったプレイヤーの会社）だけです。全国の順位（🏆）の「時価総額」では、ほかのコミュニティの会社とも比べられます（0時の同期の値）。'),
      v.me && !v.me.listed ? h('p', { class: 'note' }, '株式会社になると、このランキングに載ります（「自社株」から）') : null,
      myRank >= 0 ? h('p', { class: 'stk-caprank-mine', 'data-stk-cap-mine': String(myRank + 1) }, h('b', null, `あなたの会社: ${myRank + 1}位`), ` / ${ranked.length}社`) : null,
      ranked.length === 0
        ? h('p', { class: 'note' }, '上場している会社はまだありません')
        : h(
            'ol',
            { class: 'stk-caprank-list' },
            ranked.slice(0, 10).map((l, i) =>
              h(
                'li',
                { class: l.mine ? 'mine' : '' },
                h('button', { type: 'button', class: 'stk-caprank-row', onclick: () => this.open('stock', l.id) },
                  h('span', { class: 'stk-caprank-no' }, medal(i)),
                  h('span', { class: 'stk-caprank-name' }, l.name),
                  h('b', null, yen(l.cap)),
                  h('div', { class: 'meter small' }, h('div', { class: 'meter-fill', style: { width: `${total > 0 ? (l.cap / total) * 100 : 0}%` } })),
                ),
              ),
            ),
          ),
    );
  }

  private eventsCard(v: StockView, title: string, only?: string): HTMLElement {
    const list = v.events.filter((e) => !only || e.companyId === only);
    return h(
      'section',
      { class: 'card stk-events' },
      cardHead(title),
      list.length === 0 ? h('p', { class: 'note' }, 'まだありません') : h('ul', { class: 'stk-ev' }, list.slice(0, 12).map((e) => h('li', null, h('small', null, `${md(e.at)} ${hm(e.at)}`), e.text))),
    );
  }

  private stockCards(v: StockView): (HTMLElement | null)[] {
    const id = this.selected;
    const d = this.detail;
    const pick = h(
      'select',
      {
        class: 'select stk-pick',
        'data-stk-pick': '',
        onchange: (e: Event) => this.open('stock', (e.target as HTMLSelectElement).value),
      },
      v.lines.map((l) => h('option', { value: l.id, selected: l.id === id }, `${l.name}${l.mine ? '（自社）' : ''}`)),
    );
    if (!id || !d || d.line.id !== id) return [h('section', { class: 'card wide' }, pick, h('p', { class: 'note' }, '銘柄を読み込んでいます…'))];
    const l = d.line;
    const ch = change(l);
    // カードの幅いっぱい（カードの内側の余白と枠の分を引く）。約定がまだなければ低く
    const w = Math.max(260, Math.min(1080, (this.bodyEl.clientWidth || this.el.clientWidth || 640) - 26));
    const chartH = d.candles.length === 0 ? 96 : w < 600 ? 170 : 220;
    const header = h(
      'section',
      { class: 'card wide stk-quote' },
      pick,
      h(
        'div',
        { class: 'stk-quote-top' },
        h('div', { class: 'stk-quote-name' }, h('b', null, l.name), this.tags(l), l.parent ? h('small', null, `親会社: ${l.parent}`) : null, l.strategy ? h('small', null, `戦略: ${STRATEGY_LABEL[l.strategy] ?? l.strategy}`) : null),
        h('div', { class: `stk-quote-price ${dirCls(ch)}` }, h('b', { 'data-stk-price': '' }, yen(l.price)), h('span', null, `${arrow(ch)} ${yenSigned(l.price - l.prevClose, true)}（${pctS(ch)}）`)),
      ),
      candleChart(d, w, chartH),
      kpiRow(
        [
          kpi('理論株価', yen(l.theoretical), `株式価値 ${yen(l.value)}`),
          kpi('PER', `${l.per.toFixed(1)}倍`, '売上の伸びで 5〜20 倍'),
          kpi('時価総額', yen(l.cap), `${fmtN(l.shares - l.treasury)}株（自己株式 ${fmtN(l.treasury)}株）`),
          kpi('配当', `${Math.round(l.dividendRate * 100)}%`, '毎週月曜0時に、前の週の利益から'),
        ],
        'stk-kpis',
      ),
    );
    const val = d.valuation
      ? h(
          'section',
          { class: 'card stk-val' },
          cardHead('理論株価の内訳', '株式価値 = 年間の利益の見込み × PER × 確かさ ＋ 純現金 ＋ 持っている他社株。下限は（純資産 ＋ 他社株）× 0.8。確かさは確定した日の数 ÷ 28（始めたばかりの会社の値段が跳ねないように）。'),
          h('div', { class: 'kv' }, h('span', null, '年間の利益の見込み'), h('b', null, yenSigned(d.valuation.annual))),
          h('div', { class: 'kv' }, h('span', null, 'PER × 確かさ'), h('b', null, `${d.valuation.per.toFixed(1)} × ${Math.round(d.valuation.confidence * 100)}%`)),
          h('div', { class: 'kv' }, h('span', null, '純現金（現金 − 借金）'), h('b', null, yenSigned(d.valuation.netCash))),
          h('div', { class: 'kv' }, h('span', null, '持っている他社株'), h('b', null, yen(d.valuation.holdings))),
          h('div', { class: 'kv' }, h('span', null, '下限（純資産の 0.8 倍）'), h('b', null, yen(d.valuation.floor))),
          h('div', { class: 'kv good' }, h('span', null, '株式価値'), h('b', null, yen(d.valuation.value))),
        )
      : null;
    return [header, l.delisted ? h('section', { class: 'card wide warn' }, h('p', { class: 'note' }, l.delisted === 'bankrupt' ? 'この会社は破産し、株の価値は 0 になりました。' : 'この会社の株は精算されました。もう売買できません。')) : this.orderCard(v, d), this.bookCard(d), val, this.holdersCard(d), this.printsCard(d), l.mine || l.delisted ? null : this.tobCard(v, d)];
  }

  private orderCard(v: StockView, d: StockDetailView): HTMLElement {
    const l = d.line;
    const f = this.form;
    const [lo, hi] = d.band;
    const myOpen = v.orders.filter((o) => o.companyId === l.id && o.side === 'sell').reduce((a, o) => a + o.qty - o.filled, 0);
    const free = Math.max(0, l.myShares - myOpen);
    const unit = f.type === 'market' ? (f.side === 'buy' ? hi : lo) : f.price;
    const amount = f.qty * unit;
    const fee = feeFor(amount);
    const cash = this.cashFor(v);
    const out = f.price < lo || f.price > hi;
    const rerender = () => this.render();
    const disabled = !v.me || v.closed || l.mine || (f.side === 'sell' && free <= 0);
    const step = Math.max(1, Math.round(l.price * 0.01));
    const sideBtn = (side: 'buy' | 'sell', label: string) =>
      h(
        'button',
        {
          class: `seg ${side}${f.side === side ? ' on' : ''}`,
          type: 'button',
          'data-stk-side': side,
          onclick: () => {
            f.side = side;
            rerender();
          },
        },
        label,
      );
    const typeBtn = (t: 'limit' | 'market', label: string) =>
      h(
        'button',
        {
          class: `seg${f.type === t ? ' on' : ''}`,
          type: 'button',
          onclick: () => {
            f.type = t;
            rerender();
          },
        },
        label,
      );
    const num = (value: number, attrs: Record<string, string>, set: (n: number) => void) =>
      h('input', {
        class: 'input stk-num',
        type: 'number',
        inputmode: 'numeric',
        value: String(value),
        ...attrs,
        onchange: (e: Event) => {
          const n = Math.floor(Number((e.target as HTMLInputElement).value));
          if (Number.isFinite(n) && n > 0) set(n);
          rerender();
        },
      });
    const qtyPresets = f.side === 'sell' ? [Math.min(100, free), Math.floor(free / 2), free].filter((x, i, a) => x > 0 && a.indexOf(x) === i) : [100, 500, 1000];
    return h(
      'section',
      { class: 'card stk-order', 'data-stk-order': '' },
      cardHead('注文', `成立は次の時刻（${hm(v.nextAuctionAt)}）。買いは注文したときに「数量 × 値段 ＋ 手数料」を会社のお金から預かり、成立しなかった分は返します。手数料は代金の 0.5%（最低 ¥100）。同じ銘柄に買いと売りを同時には出せません。`),
      l.mine ? h('p', { class: 'note' }, '自分の会社の株は、普通の注文では売り買いしません（「自社株」の画面で、新株・自社株買い）。') : null,
      h('div', { class: 'seg-row' }, sideBtn('buy', '買う'), sideBtn('sell', '売る')),
      h('div', { class: 'seg-row' }, typeBtn('limit', '指値'), typeBtn('market', '成行')),
      f.type === 'limit'
        ? h(
            'label',
            { class: 'kv' },
            h('span', null, '値段（1株）'),
            h(
              'span',
              { class: 'stk-stepper' },
              h('button', { class: 'btn ghost small', type: 'button', onclick: () => ((f.price = Math.max(1, f.price - step)), rerender()) }, '−'),
              num(f.price, { 'data-stk-price-input': '', min: '1' }, (n) => (f.price = n)),
              h('button', { class: 'btn ghost small', type: 'button', onclick: () => ((f.price += step), rerender()) }, '＋'),
            ),
          )
        : h('p', { class: 'note' }, `成行: 値段を決めず、次の成立の値段で売買します（値幅 ${yen(lo)}〜${yen(hi)} の中。次の成立だけ）`),
      f.type === 'limit' ? h('small', { class: `tsub stk-band${out ? ' warn' : ''}` }, `今日の値幅 ${yen(lo)}〜${yen(hi)}${out ? '（値幅の外では成立しません）' : ''}`) : null,
      h(
        'label',
        { class: 'kv' },
        h('span', null, f.side === 'sell' ? `株数（売れるのは ${fmtN(free)}株）` : '株数'),
        h(
          'span',
          { class: 'stk-stepper' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => ((f.qty = Math.max(1, f.qty - 100)), rerender()) }, '−'),
          num(f.qty, { 'data-stk-qty': '', min: '1' }, (n) => (f.qty = n)),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => ((f.qty += 100), rerender()) }, '＋'),
        ),
      ),
      h(
        'div',
        { class: 'stk-presets' },
        qtyPresets.map((q) => h('button', { class: 'chip', type: 'button', onclick: () => ((f.qty = q), rerender()) }, `${fmtN(q)}株`)),
      ),
      f.type === 'limit'
        ? h(
            'label',
            { class: 'kv' },
            h('span', null, '期限'),
            h(
              'select',
              { class: 'select', onchange: (e: Event) => ((f.days = Number((e.target as HTMLSelectElement).value)), rerender()) },
              [1, 2, 3, 4, 5].map((n) => h('option', { value: String(n), selected: f.days === n }, n === 1 ? '今日の 21 時まで' : `${n}日目の 21 時まで`)),
            ),
          )
        : null,
      h(
        'div',
        { class: 'stk-estimate' },
        h('div', { class: 'kv' }, h('span', null, f.type === 'market' ? `代金の上限（${yen(unit)} で計算）` : '代金'), h('b', null, yen(amount))),
        h('div', { class: 'kv' }, h('span', null, '手数料'), h('b', null, yen(fee))),
        f.side === 'buy'
          ? h('div', { class: `kv${amount + fee > cash ? ' bad' : ''}` }, h('span', null, '預けるお金'), h('b', null, `${yen(amount + fee)}${amount + fee > cash ? '（足りません）' : ''}`))
          : h('div', { class: 'kv good' }, h('span', null, '受け取る見込み'), h('b', null, yen(Math.max(0, amount - fee)))),
        fee >= amount * 0.02 && amount > 0 ? h('small', { class: 'tsub warn' }, '代金が小さいので、手数料（最低 ¥100）の割合が大きくなります') : null,
        v.busy ? h('small', { class: 'tsub' }, '端末で営業中です。買いのお金は営業中の端末から預かり、届いてから成立に出します') : null,
      ),
      h(
        'button',
        {
          class: `btn ${f.side === 'buy' ? 'stk-buy' : 'stk-sell'} big`,
          type: 'button',
          'data-stk-submit': '',
          disabled,
          onclick: () =>
            void this.op(
              { kind: 'order', companyId: l.id, side: f.side, limit: f.type === 'market' ? null : f.price, qty: f.qty, days: f.days },
              { title: `${f.side === 'buy' ? '買い' : '売り'}注文を出しますか？`, body: `${l.name} ${fmtN(f.qty)}株・${f.type === 'market' ? '成行' : `指値 ${yen(f.price)}`}（${f.side === 'buy' ? `預ける ${yen(amount + fee)}` : `受け取る見込み ${yen(Math.max(0, amount - fee))}`}）`, ok: '注文する' },
            ),
        },
        f.side === 'buy' ? '買い注文を出す' : '売り注文を出す',
      ),
    );
  }

  private bookCard(d: StockDetailView): HTMLElement {
    const max = Math.max(1, ...d.bids.map((b) => b[1]), ...d.asks.map((a) => a[1]), d.mktBuy, d.mktSell);
    const row = (price: number, qty: number, side: 'ask' | 'bid') =>
      h('div', { class: `stk-book-row ${side}` }, h('i', { style: { width: `${(qty / max) * 100}%` } }), h('span', null, fmtN(qty)), h('b', null, yen(price)));
    return h(
      'section',
      { class: 'card stk-book', 'data-stk-book': '' },
      cardHead('板（注文の合計）', '値段ごとの注文の合計です（だれの注文かは出しません）。上が売り、下が買い。成行は別に出します。'),
      d.mktSell > 0 ? h('div', { class: 'stk-book-row ask mkt' }, h('i', { style: { width: `${(d.mktSell / max) * 100}%` } }), h('span', null, fmtN(d.mktSell)), h('b', null, '成行')) : null,
      [...d.asks].reverse().map(([p, q]) => row(p, q, 'ask')),
      h('div', { class: 'stk-book-mid' }, h('b', null, yen(d.line.price)), h('small', null, `値幅 ${yen(d.band[0])}〜${yen(d.band[1])}`)),
      d.bids.map(([p, q]) => row(p, q, 'bid')),
      d.mktBuy > 0 ? h('div', { class: 'stk-book-row bid mkt' }, h('i', { style: { width: `${(d.mktBuy / max) * 100}%` } }), h('span', null, fmtN(d.mktBuy)), h('b', null, '成行')) : null,
      d.bids.length === 0 && d.asks.length === 0 && d.mktBuy === 0 && d.mktSell === 0 ? h('p', { class: 'note' }, '今は注文が出ていません') : null,
    );
  }

  private holdersCard(d: StockDetailView): HTMLElement {
    return h(
      'section',
      { class: 'card stk-holders' },
      cardHead('株主（上位 10）', '議決権のある株（自己株式を除く）の 50% を超えて持つ株主が経営権を持ちます（50% ちょうどは持ちません）。'),
      d.holders.map((x) =>
        h(
          'div',
          { class: `stk-holder${x.mine ? ' mine' : ''}${x.ratio > 0.5 ? ' ctrl' : ''}` },
          h('span', null, x.name, x.ratio > 0.5 ? ' 👑' : ''),
          h('div', { class: 'meter small' }, h('div', { class: 'meter-fill', style: { width: `${Math.min(100, x.ratio * 100)}%` } })),
          h('b', null, `${(x.ratio * 100).toFixed(1)}%`),
          h('small', null, `${fmtN(x.shares)}株`),
        ),
      ),
    );
  }

  private printsCard(d: StockDetailView): HTMLElement {
    return h(
      'section',
      { class: 'card stk-prints' },
      cardHead('最近の約定'),
      d.prints.length === 0 ? h('p', { class: 'note' }, 'まだありません') : h('div', { class: 'table' }, d.prints.slice(0, 10).map((p) => h('div', { class: 'trow' }, h('div', { class: 'tsub' }, `${md(p.at)} ${hm(p.at)}`), h('b', null, yen(p.price)), h('div', { class: 'tsub' }, `${fmtN(p.qty)}株`)))),
    );
  }

  private tobCard(v: StockView, d: StockDetailView): HTMLElement {
    const l = d.line;
    const min = tobMinPrice(l.price);
    const tob = v.corp?.tobs.find((t) => t.companyId === l.id) ?? null;
    if (tob)
      return h(
        'section',
        { class: 'card stk-tob' },
        cardHead('公開買付け（TOB）'),
        h('p', { class: 'note' }, `${tob.bidder}が 1株 ${yen(tob.price)}・${fmtN(tob.qty)}株まで買い付けています（${md(tob.until)} ${hm(tob.until)} に締めます）。応募は「経営権」の画面で。`),
      );
    const f = this.tobForm;
    if (!f)
      return h(
        'section',
        { class: 'card stk-tob' },
        cardHead('公開買付け（TOB）', '株主から決まった値段で、まとめて株を買い付けます。買付価格は最後の値段の 1.1 倍以上、期間は 1〜3 日（最後の日の 21 時に締める）。お金は出すときに全部預け、買えなかった分は返します。応募が多ければ按分します。出したら取り消せません。'),
        h('button', { class: 'btn ghost', type: 'button', disabled: !v.me || v.closed, 'data-stk-tob-open': '', onclick: () => ((this.tobForm = { price: min, qty: Math.max(1, Math.floor((l.shares - l.treasury) * 0.51) - l.myShares), days: 2 }), this.render()) }, 'この会社に公開買付けを出す…'),
      );
    const cost = f.price * f.qty + feeFor(f.price * f.qty);
    const after = (l.myShares + f.qty) / Math.max(1, l.shares - l.treasury);
    return h(
      'section',
      { class: 'card stk-tob', 'data-stk-tob': '' },
      cardHead('公開買付け（TOB）'),
      h('label', { class: 'kv' }, h('span', null, `買付価格（${yen(min)} 以上）`), h('input', { class: 'input stk-num', type: 'number', value: String(f.price), onchange: (e: Event) => ((f.price = Math.max(min, Math.floor(Number((e.target as HTMLInputElement).value)) || min)), this.render()) })),
      h('label', { class: 'kv' }, h('span', null, '買い付ける株数'), h('input', { class: 'input stk-num', type: 'number', value: String(f.qty), onchange: (e: Event) => ((f.qty = Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value)) || 1)), this.render()) })),
      h('label', { class: 'kv' }, h('span', null, '期間'), h('select', { class: 'select', onchange: (e: Event) => ((f.days = Number((e.target as HTMLSelectElement).value)), this.render()) }, [1, 2, 3].map((n) => h('option', { value: String(n), selected: f.days === n }, `${n}日`)))),
      h('div', { class: 'kv' }, h('span', null, '預けるお金'), h('b', null, yen(cost))),
      h('div', { class: `kv${after > 0.5 ? ' good' : ''}` }, h('span', null, '全部買えたときの持ち分'), h('b', null, `${(after * 100).toFixed(1)}%${after > 0.5 ? '（経営権）' : ''}`)),
      h(
        'div',
        { class: 'tbtns' },
        h('button', { class: 'btn ghost', type: 'button', onclick: () => ((this.tobForm = null), this.render()) }, 'やめる'),
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            'data-stk-tob-submit': '',
            onclick: () =>
              void this.op({ kind: 'tob', companyId: l.id, price: f.price, qty: f.qty, days: f.days }, { title: '公開買付けを出しますか？', body: `${l.name}の株を 1株 ${yen(f.price)} で ${fmtN(f.qty)}株まで（${f.days}日間）。${yen(cost)} を預けます。出したら取り消せません。`, ok: '公開買付けを出す', danger: true }).then((ok) => {
                if (ok) this.tobForm = null;
              }),
          },
          '公開買付けを出す',
        ),
      ),
    );
  }

  /**
   * 投資に使えるお金。端末で営業中なら、会社のお金は端末にある（サーバーのお金はその日の始めのまま）ので、
   * 手元のお金から、まだ預かっていない自分の買い注文の分を引く（統合修正 v2.0 FIX-003）
   */
  private cashFor(v: StockView): number {
    const dm = v.busy ? (this.o.deviceMoney?.() ?? null) : null;
    if (dm === null || !Number.isFinite(dm)) return v.portfolio?.cash ?? 0;
    const waiting = v.orders.filter((o) => o.side === 'buy' && o.state === 'pending').reduce((a, o) => a + o.escrow, 0);
    return Math.max(0, dm - waiting);
  }

  /** 差し戻した注文（断られた・期限が来た・一部だけ成立した・売買が止まった）と理由 */
  private rejectedCard(v: StockView): HTMLElement | null {
    const list = v.rejected ?? [];
    if (list.length === 0) return null;
    return h(
      'section',
      { class: 'card stk-rejected', 'data-stk-rejected': '' },
      cardHead('差し戻した注文（理由）', '成立しなかった・一部だけ成立した・お金を預かれなかった・売買が止まった注文です（新しい順・10 件まで）。買いの預かりは返しています。'),
      list.map((x) =>
        h(
          'div',
          { class: 'trow', 'data-stk-reject': '' },
          h(
            'div',
            { class: 'tname' },
            `${x.name}`,
            h('small', null, `${x.side === 'buy' ? '買い' : '売り'} ${x.limit === null ? '成行' : `指値 ${yen(x.limit)}`}・${x.filled > 0 ? `${fmtN(x.filled)}/` : ''}${fmtN(x.qty)}株・${md(x.at)} ${hm(x.at)}`),
            h('small', { class: 'stk-reason' }, x.reason),
          ),
        ),
      ),
    );
  }

  private portfolioCards(v: StockView): (HTMLElement | null)[] {
    const pf = v.portfolio;
    if (!v.me || !pf) return [h('section', { class: 'card wide' }, h('p', { class: 'note' }, 'この市場に会社がありません'))];
    return [
      kpiRow(
        [
          kpi('評価額', yen(pf.value), `${pf.lines.length}銘柄`),
          dkpi('含み損益', yenSigned(pf.unrealized, true), '今の値段 − 平均取得価格（手数料込み）', pf.unrealized),
          dkpi('実現損益', yenSigned(pf.realized, true), '売った株の損益（手数料込み）', pf.realized),
          kpi('受け取った配当', yen(pf.dividends), '毎週月曜0時'),
          kpi('投資に使えるお金', yen(this.cashFor(v)), v.busy && this.o.deviceMoney?.() != null ? '営業中の手元のお金（預かり待ちを除く）' : '会社のお金'),
        ],
        'stk-kpis',
      ),
      h(
        'section',
        { class: 'card wide stk-holdings', 'data-stk-holdings': '' },
        cardHead('持っている株（他社）'),
        pf.lines.length === 0
          ? h('p', { class: 'note' }, 'まだ持っていません。「市場」から銘柄を選んで買えます。')
          : h(
              'div',
              { class: 'stk-rows' },
              pf.lines.map((x) =>
                h(
                  'button',
                  { class: 'stk-row', type: 'button', onclick: () => this.open('stock', x.companyId) },
                  h('span', { class: 'stk-name' }, h('b', null, x.name, x.control ? ' 👑' : ''), h('small', { class: 'tsub' }, `${fmtN(x.shares)}株・持ち分 ${(x.ratio * 100).toFixed(1)}%`)),
                  h('span', { class: 'stk-price' }, h('b', null, yen(x.value)), h('i', { class: dirCls(x.unrealized) }, yenSigned(x.unrealized, true))),
                  h('span', { class: 'stk-meta' }, h('small', null, `平均 ${yen(x.avgCost)} → 今 ${yen(x.price)}`)),
                ),
              ),
            ),
      ),
      h(
        'section',
        { class: 'card stk-orders', 'data-stk-orders': '' },
        cardHead('出している注文'),
        v.orders.length === 0
          ? h('p', { class: 'note' }, '出している注文はありません')
          : v.orders.map((o) =>
              h(
                'div',
                { class: 'trow' },
                h('div', { class: 'tname' }, `${o.name}`, h('small', null, `${o.side === 'buy' ? '買い' : '売り'} ${o.limit === null ? '成行' : `指値 ${yen(o.limit)}`}・${fmtN(o.filled)}/${fmtN(o.qty)}株・${md(o.until)} ${hm(o.until)}まで${o.state === 'pending' ? '・お金の預かり待ち' : ''}`)),
                h('button', { class: 'btn ghost small', type: 'button', 'data-stk-cancel': o.id, onclick: () => void this.op({ kind: 'cancel', orderId: o.id }) }, '取り消す'),
              ),
            ),
      ),
      this.rejectedCard(v),
      h(
        'section',
        { class: 'card stk-trades' },
        cardHead('最近の約定（自社）'),
        v.trades.length === 0 ? h('p', { class: 'note' }, 'まだありません') : h('div', { class: 'table' }, v.trades.map((t) => h('div', { class: 'trow' }, h('div', { class: 'tname' }, t.name, h('small', null, `${md(t.at)} ${hm(t.at)}`)), h('b', { class: t.side === 'buy' ? 'up' : 'down' }, t.side === 'buy' ? '買い' : '売り'), h('div', { class: 'tsub' }, `${fmtN(t.qty)}株 × ${yen(t.price)}`)))),
      ),
    ];
  }

  private ownCards(v: StockView): (HTMLElement | null)[] {
    const me = v.me;
    if (!me) return [h('section', { class: 'card wide' }, h('p', { class: 'note' }, 'この市場に会社がありません'))];
    if (!me.listed) {
      const p = Math.min(1, me.value / me.need);
      return [
        h(
          'section',
          { class: 'card wide stk-incorporate', 'data-stk-incorporate': '' },
          cardHead('株式会社にする', '株式会社にすると、新株を出してお金を集めたり、配当や自社株買いができます。発行済み 10,000 株を、創業者（あなた）がすべて持つところから始まります（創業者の株は売れません）。新株を出しすぎると、ほかの会社や AI の投資家に経営権を取られることがあります。'),
          h('p', null, `企業価値（純資産 ＋ 持っている他社株）が ${yen(me.need)} 以上でなれます。`),
          h('div', { class: 'meter' }, h('div', { class: 'meter-fill', style: { width: `${p * 100}%` } })),
          h('p', { class: 'tsub' }, `今 ${yen(me.value)}（${Math.floor(p * 100)}%）`),
          h(
            'button',
            {
              class: 'btn primary big',
              type: 'button',
              'data-stk-incorporate-btn': '',
              disabled: !me.canIncorporate,
              onclick: () => void this.op({ kind: 'incorporate' }, { title: '株式会社にしますか？', body: '発行済み 10,000 株を創業者（あなた）がすべて持ちます。株式会社をやめることはできません。', ok: '株式会社にする' }),
            },
            me.canIncorporate ? '株式会社にする' : '条件を満たしていません',
          ),
          !me.canIncorporate && me.reason ? h('small', { class: 'tsub' }, me.reason) : null,
        ),
        h('section', { class: 'card' }, cardHead('株式会社でなくてもできること'), h('p', { class: 'note' }, 'ほかの会社の株は、株式会社でなくても会社のお金で買えます（「市場」から）。持っている株の値打ちは企業価値に入ります。')),
      ];
    }
    const l = v.lines.find((x) => x.id === me.companyId);
    const c = v.corp?.mine;
    if (!l || !c) return [h('section', { class: 'card wide' }, h('p', { class: 'note' }, '自社株を読み込んでいます…'))];
    const d = this.detail && this.detail.line.id === me.companyId ? this.detail : null;
    const founder = d?.holders.find((x) => x.mine);
    return [
      kpiRow(
        [
          dkpi('株価', yen(l.price), `${arrow(change(l))} ${pctS(change(l))}`, change(l), 'sub'),
          kpi('時価総額', yen(l.cap), `理論株価 ${yen(l.theoretical)}`),
          kpi('発行済み', `${fmtN(l.shares)}株`, `自己株式 ${fmtN(l.treasury)}株`),
          kpi('創業者の持ち分', founder ? `${(founder.ratio * 100).toFixed(1)}%` : '—', l.parent ? `親会社: ${l.parent}` : '独立', l.parent ? 'warn' : '', l.parent ? 'warn' : 'good', { 'data-stk-founder-kpi': '' }),
        ],
        'stk-kpis',
      ),
      this.dividendCard(l.id, c.dividendRate, c.canSetDividend, l.parent),
      this.issueCard(v, l, c, d),
      this.buybackCard(v, l, c),
      this.eventsCard(v, '自社株の出来事', me.companyId),
    ];
  }

  private dividendCard(companyId: string, rate: number, can: boolean, parent: string | null): HTMLElement {
    return h(
      'section',
      { class: 'card stk-dividend', 'data-stk-dividend': companyId },
      cardHead('配当', '毎週月曜0時に、前の週（月〜日）の最終利益 × 配当の割合を株主に払います（子会社は経営指導料を払ったあと）。創業者の分と自己株式の分は会社に残ります。払ったあとに現金が 100 万円（または 7 日分の費用）を下回るなら、そこまでに減らします。'),
      h(
        'div',
        { class: 'stk-chips' },
        STOCK.dividendRates.map((r) =>
          h(
            'button',
            {
              class: `chip${Math.abs(rate - r) < 1e-9 ? ' on' : ''}`,
              type: 'button',
              disabled: !can,
              'data-stk-div': String(r),
              onclick: () => void this.op({ kind: 'dividend', companyId, rate: r }),
            },
            r === 0 ? '無配当' : `${Math.round(r * 100)}%`,
          ),
        ),
      ),
      !can ? h('small', { class: 'tsub' }, parent ? `子会社なので、配当の割合は親会社（${parent}）が決めます` : '配当の割合を決められません') : null,
    );
  }

  private issueCard(v: StockView, l: StockLineView, c: NonNullable<NonNullable<StockView['corp']>['mine']>, d: StockDetailView | null): HTMLElement {
    // 決めていなければ、発行できる株数の半分・今の値段の 0.9 倍（値段が動けば一緒に動く）
    const qty = Math.min(c.issueMax, this.issueQty ?? Math.floor(c.issueMax / 2));
    const minPrice = this.issueMin ?? Math.max(1, Math.floor(l.price * STOCK.issueMinPriceRatio));
    const voting = l.shares - l.treasury;
    const founder = d?.holders.find((x) => x.mine);
    const blocked = c.issueReadyAt !== null || c.corpOrder || !!c.pendingIssue;
    return h(
      'section',
      { class: 'card stk-issue', 'data-stk-issue': '' },
      cardHead('新株を出す（お金を集める）', `1回に発行済みの 20%（${fmtN(c.issueMax)}株）まで・7 日に 1 回。決めた最低価格以上で次の成立に売りに出し、売れた分だけ株を作って代金は会社に入ります。${c.needApproval ? '子会社なので、親会社の承認が要ります。' : ''}`),
      c.pendingIssue ? h('p', { class: 'note warn' }, `親会社の承認を待っています（${fmtN(c.pendingIssue.qty)}株・${yen(c.pendingIssue.minPrice)} 以上）`) : null,
      c.issueReadyAt !== null ? h('p', { class: 'note' }, `次に出せるのは ${md(c.issueReadyAt)} ${hm(c.issueReadyAt)} から`) : null,
      h('label', { class: 'kv' }, h('span', null, '株数'), h('input', { class: 'input stk-num', type: 'number', value: String(qty), 'data-stk-issue-qty': '', onchange: (e: Event) => ((this.issueQty = Math.max(1, Math.min(c.issueMax, Math.floor(Number((e.target as HTMLInputElement).value)) || 1))), this.render()) })),
      h('label', { class: 'kv' }, h('span', null, '最低価格（1株）'), h('input', { class: 'input stk-num', type: 'number', value: String(minPrice), onchange: (e: Event) => ((this.issueMin = Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value)) || 1)), this.render()) })),
      h('div', { class: 'kv' }, h('span', null, '集まるお金（全部売れたとき）'), h('b', null, `${yen(qty * minPrice - feeFor(qty * minPrice))} 以上`)),
      h(
        'div',
        { class: 'stk-dilution', 'data-stk-dilution': '' },
        h('b', null, '持ち株の割合の変わり方'),
        founder ? h('div', { class: 'kv' }, h('span', null, 'あなた（創業者）'), h('b', null, `${(founder.ratio * 100).toFixed(1)}% → ${((founder.shares / (voting + qty)) * 100).toFixed(1)}%`)) : null,
        h('div', { class: 'kv' }, h('span', null, '新株を買う人（合わせて）'), h('b', null, `${((qty / (voting + qty)) * 100).toFixed(1)}%`)),
        founder && founder.shares * 2 <= voting + qty ? h('small', { class: 'tsub warn' }, '⚠ 出したあと、創業者の持ち分は 50% 以下になります。ほかの株主が過半を持つと子会社になります') : null,
      ),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          disabled: blocked || v.closed,
          'data-stk-issue-btn': '',
          onclick: () => void this.op({ kind: 'issue', qty, minPrice, days: 3 }, { title: '新株を出しますか？', body: `${fmtN(qty)}株を 1株 ${yen(minPrice)} 以上で 3 日間売りに出します。売れた分だけ発行し、代金は会社に入ります。持ち株の割合は薄まります。`, ok: '新株を出す' }),
        },
        c.needApproval ? '親会社に承認を頼む' : '新株を出す',
      ),
    );
  }

  private issueQty: number | null = null;
  private issueMin: number | null = null;
  private bbQty = 100;
  private bbLimit: number | null = null;

  private buybackCard(v: StockView, l: StockLineView, c: NonNullable<NonNullable<StockView['corp']>['mine']>): HTMLElement {
    const limit = this.bbLimit ?? l.price;
    const need = this.bbQty * limit + feeFor(this.bbQty * limit);
    // 創業者のほかに株主がいなければ、市場に売る人がいない
    const onlyFounder = l.shares - l.treasury - (this.detail?.line.id === l.id ? (this.detail.holders.find((x) => x.mine)?.shares ?? 0) : 0) <= 0;
    return h(
      'section',
      { class: 'card stk-buyback', 'data-stk-buyback': '' },
      cardHead('自社株買い', `市場から自分の会社の株を買います。買った株は自己株式になり、議決権も配当もありません。使えるのは「現金 − 借金」の 50%（今 ${yen(c.buybackLimit)}）まで。${l.parent ? '子会社でも親会社の許可は要りません。親会社が売りに出した株を買えば、親会社の持ち分が 50% 以下になって独立に戻れます。' : ''}`),
      h('label', { class: 'kv' }, h('span', null, '株数'), h('input', { class: 'input stk-num', type: 'number', value: String(this.bbQty), 'data-stk-bb-qty': '', onchange: (e: Event) => ((this.bbQty = Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value)) || 1)), this.render()) })),
      h('label', { class: 'kv' }, h('span', null, '値段の上限（1株）'), h('input', { class: 'input stk-num', type: 'number', value: String(limit), onchange: (e: Event) => ((this.bbLimit = Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value)) || 1)), this.render()) })),
      h('div', { class: `kv${need > c.buybackLimit ? ' bad' : ''}` }, h('span', null, '預けるお金'), h('b', null, `${yen(need)}${need > c.buybackLimit ? '（上限を超えます）' : ''}`)),
      onlyFounder ? h('small', { class: 'tsub' }, '今は創業者（あなた）のほかに株主がいないので、売りに出る株がありません（新株を出したあとに使えます）') : null,
      h(
        'button',
        {
          class: 'btn ghost',
          type: 'button',
          'data-stk-bb-btn': '',
          disabled: c.corpOrder || need > c.buybackLimit || v.closed,
          onclick: () => void this.op({ kind: 'buyback', qty: this.bbQty, limit, days: 1 }, { title: '自社株を買いますか？', body: `${fmtN(this.bbQty)}株を 1株 ${yen(limit)} まで（今日の 21 時まで）。${yen(need)} を預けます。`, ok: '自社株買いの注文を出す' }),
        },
        '自社株買いの注文を出す',
      ),
    );
  }

  private controlCards(v: StockView): (HTMLElement | null)[] {
    const corp = v.corp;
    const me = v.me;
    if (!corp || !me) return [h('section', { class: 'card wide' }, h('p', { class: 'note' }, 'この市場に会社がありません'))];
    const l = v.lines.find((x) => x.id === me.companyId);
    const status = !me.listed
      ? h('p', { class: 'note' }, 'あなたの会社は株式会社ではありません（株式会社でない会社は、経営権を取られることはありません）。')
      : l?.parent
        ? h('div', { class: 'stk-status sub', 'data-stk-status': 'sub' }, h('b', null, `子会社です（親会社: ${l.parent}）`), h('p', null, '店の営業は今までどおりあなたが続けます。親会社は配当の割合と新株の承認を決め、毎週の営業利益の 10% を経営指導料として受け取ります。親会社が売りに出した株を「自社株買い」で買って、親会社の持ち分を 50% 以下にすると独立に戻れます。'))
        : h('div', { class: 'stk-status ind', 'data-stk-status': 'ind' }, h('b', null, '独立しています'), h('p', null, `議決権のある株の 50% を超えて持つ株主はいません（または創業者のあなたが持っています）。`));
    return [
      h('section', { class: 'card wide stk-control' }, cardHead('あなたの会社の経営権'), status),
      h(
        'section',
        { class: 'card wide stk-subs', 'data-stk-subs': '' },
        cardHead('子会社', '株の 50% を超えて持つ会社は子会社です。配当の割合と新株の承認を決められ、AI 企業なら戦略も決められます。毎週、子会社の営業利益の 10% が経営指導料として入ります。子会社のお金・店が自分の会社に移ることはありません。'),
        corp.subsidiaries.length === 0
          ? h('p', { class: 'note' }, 'まだ子会社はありません。「市場」で株を買い集めるか、公開買付けで過半を取ると子会社になります。')
          : corp.subsidiaries.map((s) =>
              h(
                'div',
                { class: 'stk-sub-row' },
                h('div', { class: 'tname' }, h('b', null, s.name), h('small', null, `持ち分 ${(s.ratio * 100).toFixed(1)}%・${s.kind === 'ai' ? 'AI 企業' : 'プレイヤーの会社'}`)),
                this.dividendCard(s.companyId, s.dividendRate, true, null),
                s.kind === 'ai'
                  ? h(
                      'label',
                      { class: 'kv' },
                      h('span', null, '戦略'),
                      h(
                        'select',
                        { class: 'select', onchange: (e: Event) => void this.op({ kind: 'strategy', companyId: s.companyId, strategy: (e.target as HTMLSelectElement).value }) },
                        ['budget', 'standard', 'premium'].map((k) => h('option', { value: k, selected: s.strategy === k }, STRATEGY_LABEL[k]!)),
                      ),
                    )
                  : null,
              ),
            ),
      ),
      corp.approvals.length > 0
        ? h(
            'section',
            { class: 'card wide stk-approvals', 'data-stk-approvals': '' },
            cardHead('子会社からの新株の承認'),
            corp.approvals.map((a) =>
              h(
                'div',
                { class: 'trow' },
                h('div', { class: 'tname' }, a.name, h('small', null, `${fmtN(a.qty)}株・1株 ${yen(a.minPrice)} 以上（理論株価 ${yen(a.theoretical)}）。承認すると、あなたの持ち分が薄まります`)),
                h('div', { class: 'tbtns' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => void this.op({ kind: 'approveIssue', requestId: a.id, approve: false }) }, '断る'), h('button', { class: 'btn primary small', type: 'button', 'data-stk-approve': a.id, onclick: () => void this.op({ kind: 'approveIssue', requestId: a.id, approve: true }) }, '承認する')),
              ),
            ),
          )
        : null,
      h(
        'section',
        { class: 'card wide stk-tobs', 'data-stk-tobs': '' },
        cardHead('出ている公開買付け（TOB）', '株を持っている会社に買い付けが出ていれば、応募できます（締めるまで変えられます）。応募が多ければ按分します。'),
        corp.tobs.length === 0
          ? h('p', { class: 'note' }, '今は出ていません')
          : corp.tobs.map((t) => {
              let qty = t.myTender || t.myFree;
              return h(
                'div',
                { class: 'trow', 'data-stk-tob-row': t.id },
                h('div', { class: 'tname' }, `${t.bidder} → ${t.name}`, h('small', null, `1株 ${yen(t.price)}・${fmtN(t.qty)}株まで・${md(t.until)} ${hm(t.until)} に締める${t.state === 'pending' ? '・お金の預かり待ち' : ''}`)),
                t.mine
                  ? h('small', { class: 'tsub' }, 'あなたの会社の公開買付けです')
                  : t.myFree > 0 || t.myTender > 0
                    ? h(
                        'div',
                        { class: 'tbtns' },
                        h('input', { class: 'input stk-num', type: 'number', value: String(qty), min: '0', max: String(t.myFree), onchange: (e: Event) => (qty = Math.max(0, Math.min(t.myFree, Math.floor(Number((e.target as HTMLInputElement).value)) || 0))) }),
                        h('button', { class: 'btn primary small', type: 'button', 'data-stk-tender': t.id, onclick: () => void this.op({ kind: 'tender', tobId: t.id, qty }) }, t.myTender > 0 ? `応募を変える（今 ${fmtN(t.myTender)}株）` : '応募する'),
                      )
                    : h('small', { class: 'tsub' }, 'この会社の株を持っていません'),
              );
            }),
      ),
      h(
        'section',
        { class: 'card wide stk-history' },
        cardHead('経営権の移り変わり'),
        corp.control.length === 0 ? h('p', { class: 'note' }, 'まだありません') : h('ul', { class: 'stk-ev' }, corp.control.map((e) => h('li', null, h('small', null, `${md(e.at)} ${hm(e.at)}`), e.text))),
      ),
    ];
  }
}

/** まんぷく証券の建物から開く（画面いっぱい。閉じると操作に戻る） */
export function openStockScreen(o: StockPanelOptions, onClose: () => void): () => void {
  const panel = new StockPanel(o);
  const close = () => {
    panel.dispose();
    el.remove();
    onClose();
  };
  const el = h('div', { class: 'screen stocks-screen', 'data-stocks-screen': '' }, h('div', { class: 'screen-inner wide' }, panel.el, h('button', { class: 'btn ghost', type: 'button', 'data-stocks-close': '', onclick: close }, '← まんぷく証券を出る')));
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  o.root.append(el);
  panel.show();
  return close;
}
