// 統合カジノ G2（2026-12-11。設計書 13 章）: 地下の画面の右上に常に出す金色の ☰ メニュー。
// 項目: 週間収支ランキング・生涯収支ランキング・自分のカジノ収支・ゲーム履歴・VIP・会員情報・施設案内。
// ゲーム中（台の全画面）でも開ける。後ろを覆う幕は出さず、メニューの板の外はそのまま触れる（ゲームの操作を妨げない）。
// 閉じれば元の画面に戻る。数字はサーバー（地下の DO）の記録を WebSocket で頼んで出す（開いたときだけ。10 秒は前の答えを使う）。
// 地下 2 階（高級カジノ）と VIP のこと（VIP・会員情報・入場料の欄・施設案内の地下 2 階・大当たりの地下 2 階の基準と場所）は、
// 地下 2 階（VIP もふくむ）にいる間だけ出す。地下 1 階では、行ったことのある人にも出さない（隠しエレベーターは秘密。オーナーの指示 2026-12-11）
// G3: 「最近の大当たり」（最近の 20 件。オーナーの指示 2026-12-11）。地下 1 階にいる間は、地下 2 階の大当たりの場所をぼかす
// G10: 週間・生涯のランキングに「この地下／全国」の切り替え（オーナーの指示 2026-12-15）。全国は同じ種類の市場（新規・育成）の
//   全部の会社。毎日 0 時すぎに前の日までの分を集計する。上位 100 と自分の順位

import { BIGWIN, BIGWIN_LABEL, CSTAT, GRAND, SLOT, SLOT_MODELS, UG_GAME_NAME, UG_MAP, jstParts, scopeRange, ugIsVipTable, ugLevelOf, ugTable, type BigWin, type CsMe, type CsNatRanking, type CsPeriod, type CsRanking, type UgGame, type UgServerMsg, type UgTableDef } from '@jiro/core';
import { bigWinPlace } from './bigwin-fx';
import { h, replace } from '../ui/dom';
import type { WorksPane } from './works-ui';

type View = 'list' | 'week' | 'life' | 'me' | 'hist' | 'wins' | 'works' | 'vip' | 'guide';

const ITEMS: { id: Exclude<View, 'list'>; icon: string; label: string; b2?: boolean }[] = [
  { id: 'week', icon: '🏆', label: '週間収支ランキング' },
  { id: 'life', icon: '👑', label: '生涯収支ランキング' },
  { id: 'me', icon: '💰', label: '自分のカジノ収支' },
  { id: 'hist', icon: '🧾', label: 'ゲーム履歴' },
  { id: 'wins', icon: '🎉', label: '最近の大当たり' },
  { id: 'works', icon: '🍸', label: 'インベントリ' },
  { id: 'vip', icon: '💎', label: 'VIP・会員情報', b2: true },
  { id: 'guide', icon: '🗺️', label: '施設案内' },
];

/** 前の答えを使う時間 */
const CACHE_MS = 10_000;
/** 全国の答えを使う時間（1 日 1 回しか変わらない。問い合わせを減らす） */
const NAT_CACHE_MS = 60_000;
/** 答えが来ないとき */
const TIMEOUT_MS = 6_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** 符号つきの円（+¥1,000 / −¥1,000 / ±¥0） */
export function signedYen(v: number): string {
  const n = Math.round(v);
  return `${n > 0 ? '+' : n < 0 ? '−' : '±'}¥${Math.abs(n).toLocaleString('ja-JP')}`;
}

const tone = (v: number) => (v > 0 ? 'plus' : v < 0 ? 'minus' : 'even');

/** 週のキー（'W2026-12-07'）を「12/7（月）〜12/13（日）」に */
function weekLabel(week: string): string {
  const r = scopeRange(week);
  if (!r) return '';
  const md = (k: string) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;
  return `${md(r.from)}（月）〜${md(r.to)}（日）`;
}

/** 日本時間の「12/11 21:05」 */
function when(ms: number): string {
  const p = jstParts(ms);
  return `${p.month}/${p.day} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** ランキングの 1 行（この地下・全国で同じ形） */
function rankRow(r: CsRanking['rows'][number]): HTMLElement {
  return h(
    'div',
    { class: `cm-rank-row${r.me ? ' me' : ''}${r.rank <= 3 ? ` top${r.rank}` : ''}`, 'data-cm-rank-row': '' },
    h('span', { class: `cm-rank${r.rank >= 1000 ? ' long' : ''}` }, r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1]! : r.rank.toLocaleString('ja-JP')),
    h('span', { class: 'cm-name' }, r.name, r.me ? h('em', null, 'あなた') : null),
    h('span', { class: 'cm-games' }, `${r.games.toLocaleString('ja-JP')}回`),
    h('b', { class: `cm-net ${tone(r.net)}` }, signedYen(r.net)),
  );
}

export interface CasinoMenuOptions {
  /** 地下の DO に問い合わせる */
  ask(q: 'rank' | 'nrank' | 'me' | 'wins', period?: CsPeriod): void;
  /** 今いる階（地下 2 階にいれば、地下 2 階と VIP の案内を出す） */
  level(): 1 | 2;
  /** 開いた・閉じた（BGM の小さな画面を閉じる など） */
  onToggle?(open: boolean): void;
  /** ボタンの音 */
  tick?(): void;
  /** 自分のカクテルの作品（バー 2 回目） */
  works?(): WorksPane;
  /** 自分の ID（大当たりの一覧で「あなた」を付ける） */
  myId?(): string;
}

export class CasinoMenu {
  readonly btn: HTMLButtonElement;
  readonly panel: HTMLElement;
  private body: HTMLElement;
  private titleEl: HTMLElement;
  private backBtn: HTMLButtonElement;
  private view: View = 'list';
  private lastPeriod: 'week' | 'last' = 'week';
  private rank = new Map<CsPeriod, { at: number; v: CsRanking }>();
  /** ランキングの範囲（この地下・全国。切り替えたら覚えておく） */
  private scope: 'here' | 'nat' = 'here';
  private nrank = new Map<CsPeriod, { at: number; v: CsNatRanking }>();
  private me: { at: number; v: CsMe } | null = null;
  private wins: { at: number; v: BigWin[] } | null = null;
  private waiting = new Map<string, number>();
  private pane: WorksPane | null = null;
  private keyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.isOpen()) {
      e.stopPropagation();
      this.close();
    }
  };

  constructor(private o: CasinoMenuOptions) {
    this.btn = h('button', { class: 'cm-btn', type: 'button', 'data-cm-btn': '', 'aria-label': 'カジノメニュー', 'aria-expanded': 'false', title: 'カジノメニュー' }, h('span', { class: 'cm-bars' }, h('i'), h('i'), h('i'))) as HTMLButtonElement;
    this.btn.addEventListener('click', () => {
      this.o.tick?.();
      if (this.isOpen()) this.close();
      else this.open();
    });
    this.titleEl = h('b', { class: 'cm-title' }, 'CASINO MENU');
    this.backBtn = h('button', { class: 'cm-back', type: 'button', 'data-cm-back': '', 'aria-label': 'メニューへ戻る', hidden: true, onclick: () => this.pane?.goBack() || this.show('list') }, '‹ メニュー') as HTMLButtonElement;
    this.body = h('div', { class: 'cm-body', 'data-cm-body': '' });
    this.panel = h(
      'div',
      { class: 'cm-panel', 'data-cm-panel': '', role: 'dialog', 'aria-label': 'カジノメニュー', hidden: true },
      h('div', { class: 'cm-head' }, this.backBtn, this.titleEl, h('button', { class: 'cm-close', type: 'button', 'data-cm-close': '', 'aria-label': '閉じる', onclick: () => this.close() }, '✕')),
      this.body,
    );
    // 板の上の操作はゲームに伝えない（触っても後ろの台が反応しないように。板の外はそのまま）
    for (const ev of ['pointerdown', 'touchstart', 'wheel'] as const) this.panel.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  }

  isOpen(): boolean {
    return !this.panel.hidden;
  }

  open(view: View = 'list'): void {
    this.panel.hidden = false;
    this.btn.classList.add('on');
    this.btn.setAttribute('aria-expanded', 'true');
    window.addEventListener('keydown', this.keyHandler, true);
    this.show(view);
    this.o.onToggle?.(true);
  }

  close(): void {
    if (!this.isOpen()) return;
    this.panel.hidden = true;
    this.dropPane();
    this.btn.classList.remove('on');
    this.btn.setAttribute('aria-expanded', 'false');
    window.removeEventListener('keydown', this.keyHandler, true);
    this.o.onToggle?.(false);
  }

  dispose(): void {
    this.close();
    this.btn.remove();
    this.panel.remove();
  }

  /** 地下 2 階・VIP のことを出すか（今地下 2 階・VIP にいる間だけ） */
  private b2(): boolean {
    return this.o.level() === 2;
  }

  /** 階が変わった（開いていれば描き直す。地下 1 階へ戻ったら VIP の画面は一覧へ） */
  levelChanged(): void {
    if (!this.isOpen()) return;
    if (this.view === 'vip' && !this.b2()) this.view = 'list';
    this.render();
  }

  /** サーバーの答え */
  onAnswer(m: Exclude<Extract<UgServerMsg, { t: 'menu' }>, { q: 'sphist' | 'nzhist' | 'nzproof' | 'bar' }>): void {
    const now = Date.now();
    if (m.q === 'rank') {
      this.rank.set(m.rank.period, { at: now, v: m.rank });
      this.waiting.delete(`rank:${m.rank.period}`);
    } else if (m.q === 'nrank') {
      this.nrank.set(m.rank.period, { at: now, v: m.rank });
      this.waiting.delete(`nrank:${m.rank.period}`);
    } else if (m.q === 'wins') {
      this.wins = { at: now, v: m.wins };
      this.waiting.delete('wins');
    } else {
      this.me = { at: now, v: m.me };
      this.waiting.delete('me');
    }
    if (this.isOpen()) this.render();
  }

  /** 新しい大当たりの知らせ（読んだ一覧があれば足す。開いていれば描き直す） */
  addWin(w: BigWin): void {
    if (!this.wins || this.wins.v.some((x) => x.id === w.id)) return;
    this.wins = { at: this.wins.at, v: [w, ...this.wins.v].sort((a, b) => b.at - a.at).slice(0, BIGWIN.keep) };
    if (this.isOpen() && this.view === 'wins') this.render();
  }

  private request(key: string, send: () => void): void {
    const now = Date.now();
    const w = this.waiting.get(key);
    if (w !== undefined && now - w < TIMEOUT_MS) return;
    this.waiting.set(key, now);
    send();
    window.setTimeout(() => {
      if (this.waiting.get(key) !== now) return;
      this.waiting.set(key, -1);
      if (this.isOpen()) this.render();
    }, TIMEOUT_MS);
  }

  private fetchMe(force = false): void {
    if (!force && this.me && Date.now() - this.me.at < CACHE_MS) return;
    this.request('me', () => this.o.ask('me'));
  }

  private fetchWins(force = false): void {
    if (!force && this.wins && Date.now() - this.wins.at < CACHE_MS) return;
    this.request('wins', () => this.o.ask('wins'));
  }

  private fetchRank(p: CsPeriod, force = false): void {
    if (this.scope === 'nat') {
      const c = this.nrank.get(p);
      // 読めなかった答え（D1 の不調）は使い回さない
      if (!force && c && !c.v.error && Date.now() - c.at < NAT_CACHE_MS) return;
      this.request(`nrank:${p}`, () => this.o.ask('nrank', p));
      return;
    }
    const c = this.rank.get(p);
    if (!force && c && Date.now() - c.at < CACHE_MS) return;
    this.request(`rank:${p}`, () => this.o.ask('rank', p));
  }

  private dropPane(): void {
    this.pane?.dispose();
    this.pane = null;
  }

  private show(view: View): void {
    this.dropPane();
    this.view = view === 'vip' && !this.b2() ? 'list' : view;
    if (this.view === 'week') this.fetchRank(this.lastPeriod);
    else if (this.view === 'life') this.fetchRank('life');
    else if (this.view === 'wins') this.fetchWins();
    else if (this.view !== 'guide' && this.view !== 'list' && this.view !== 'works') this.fetchMe();
    this.render();
    this.body.scrollTop = 0;
  }

  private render(): void {
    const v = this.view;
    this.panel.dataset.cmView = v;
    this.backBtn.hidden = v === 'list';
    this.titleEl.textContent = v === 'list' ? 'CASINO MENU' : (ITEMS.find((x) => x.id === v)?.label ?? '');
    if (v === 'list') replace(this.body, this.listView());
    else if (v === 'week') replace(this.body, this.rankView(this.lastPeriod));
    else if (v === 'life') replace(this.body, this.rankView('life'));
    else if (v === 'me') replace(this.body, this.meView());
    else if (v === 'hist') replace(this.body, this.histView());
    else if (v === 'wins') replace(this.body, this.winsView());
    else if (v === 'works') {
      this.pane ??= this.o.works?.() ?? null;
      if (this.pane && this.pane.el.parentElement !== this.body) replace(this.body, this.pane.el);
    } else if (v === 'vip') replace(this.body, this.vipView());
    else replace(this.body, this.guideView());
  }

  // ───────────── 画面 ─────────────

  private listView(): HTMLElement {
    const items = ITEMS.filter((x) => (!x.b2 || this.b2()) && (x.id !== 'works' || !!this.o.works));
    return h(
      'div',
      { class: 'cm-list' },
      items.map((x) =>
        h(
          'button',
          {
            class: 'cm-item',
            type: 'button',
            'data-cm-item': x.id,
            onclick: () => {
              this.o.tick?.();
              // 一覧から入ったときは今週から
              if (x.id === 'week') this.lastPeriod = 'week';
              this.show(x.id);
            },
          },
          h('span', { class: 'cm-item-icon' }, x.icon),
          h('span', { class: 'cm-item-label' }, x.label),
          h('span', { class: 'cm-item-go' }, '›'),
        ),
      ),
    );
  }

  /** 読み込み中・読み込めなかった */
  private pending(key: string, retry: () => void): HTMLElement {
    const failed = this.waiting.get(key) === -1;
    return h(
      'div',
      { class: 'cm-empty', 'data-cm-loading': failed ? 'failed' : 'loading' },
      failed ? '読み込めませんでした。通信を確かめてください' : '読み込み中…',
      failed ? h('button', { class: 'cm-retry', type: 'button', onclick: retry }, 'もう一度') : null,
    );
  }

  /** 「この地下／全国」の切り替え（統合カジノ G10） */
  private scopeSwitch(period: CsPeriod): HTMLElement {
    return h(
      'div',
      { class: 'cm-scope', role: 'tablist', 'aria-label': 'ランキングの範囲' },
      (['here', 'nat'] as const).map((sc) =>
        h(
          'button',
          {
            class: `cm-scope-btn${sc === this.scope ? ' on' : ''}`,
            type: 'button',
            role: 'tab',
            'aria-selected': sc === this.scope ? 'true' : 'false',
            'data-cm-scope': sc,
            onclick: () => {
              if (this.scope === sc) return;
              this.o.tick?.();
              this.scope = sc;
              this.fetchRank(period);
              this.render();
              this.body.scrollTop = 0;
            },
          },
          sc === 'here' ? '🏠 この地下' : '🗾 全国',
        ),
      ),
    );
  }

  private rankView(period: CsPeriod): HTMLElement {
    const c = this.rank.get(period)?.v;
    const tabs =
      period === 'life'
        ? null
        : h(
            'div',
            { class: 'cm-seg' },
            (['week', 'last'] as const).map((p) =>
              h(
                'button',
                {
                  class: `cm-seg-btn${p === period ? ' on' : ''}`,
                  type: 'button',
                  'data-cm-period': p,
                  onclick: () => {
                    this.lastPeriod = p;
                    this.fetchRank(p);
                    this.render();
                  },
                  'aria-pressed': p === period ? 'true' : 'false',
                },
                p === 'week' ? '今週' : '先週',
              ),
            ),
          );
    const sw = this.scopeSwitch(period);
    if (this.scope === 'nat') return this.natView(period, sw, tabs);
    if (!c) return h('div', null, sw, tabs, this.pending(`rank:${period}`, () => this.fetchRank(period, true)));
    const head = h('div', { class: 'cm-sub' }, period === 'life' ? `${CSTAT.since.replace(/-/g, '/')} からの累計` : `${period === 'week' ? '今週' : '先週'} ${weekLabel(c.week)}`, h('small', null, `${c.total}人`));
    const list =
      c.rows.length === 0
        ? h('div', { class: 'cm-empty' }, period === 'week' ? '今週はまだだれも遊んでいません' : period === 'last' ? '先週はだれも遊んでいません' : 'まだだれも遊んでいません')
        : h('div', { class: 'cm-rank-list', 'data-cm-rank': period }, c.rows.map(rankRow), c.mine ? [h('div', { class: 'cm-rank-gap' }, '⋮'), rankRow(c.mine)] : null);
    return h(
      'div',
      null,
      sw,
      tabs,
      head,
      list,
      // VIP・高級カジノのことは書かない（オーナーの指示 2026-12-11。地下 2 階は秘密）
      h('p', { class: 'cm-note' }, period === 'life' ? '確定した勝負で受け取った額 − 賭けた額（プラスもマイナスも）。' : '確定した勝負だけを数えます。日本時間の月曜 0:00 に切り替わります。'),
    );
  }

  /** 全国のランキング（統合カジノ G10）: 同じ種類の市場の全部の会社。上位 100 と自分の順位 */
  private natView(period: CsPeriod, sw: HTMLElement, tabs: HTMLElement | null): HTMLElement {
    const c = this.nrank.get(period)?.v;
    if (!c) return h('div', null, sw, tabs, this.pending(`nrank:${period}`, () => this.fetchRank(period, true)));
    const board = c.board === 'fresh' ? '新規の市場' : '育てた会社の市場';
    const label = period === 'life' ? `${CSTAT.since.replace(/-/g, '/')} からの累計` : `${period === 'week' ? '今週' : '先週'} ${weekLabel(c.scope)}`;
    const head = h('div', { class: 'cm-sub' }, label, h('small', null, `${c.total.toLocaleString('ja-JP')}社`));
    const empty = period === 'week' ? '今週の全国の集計はまだありません（毎日 0 時すぎに集計）' : period === 'last' ? '先週の全国の記録はありません' : '全国の記録はまだありません（毎日 0 時すぎに集計）';
    const list = c.error
      ? h('div', { class: 'cm-empty', 'data-cm-nat-error': '' }, c.error, h('button', { class: 'cm-retry', type: 'button', onclick: () => this.fetchRank(period, true) }, 'もう一度'))
      : c.rows.length === 0
        ? h('div', { class: 'cm-empty' }, empty)
        : h('div', { class: 'cm-rank-list nat', 'data-cm-nrank': period }, c.rows.map(rankRow), c.mine ? [h('div', { class: 'cm-rank-gap' }, '⋮'), rankRow(c.mine)] : null);
    // 遊んでいるのに載っていない（まだ集計していない）
    const notYet = period !== 'last' && !c.error && c.rows.length > 0 && !c.mine && !c.rows.some((r) => r.me) ? h('p', { class: 'cm-note' }, 'あなたの会社はまだ載っていません（遊んだ分は次の 0 時すぎに載ります）。') : null;
    return h(
      'div',
      null,
      sw,
      h('div', { class: 'cm-board', 'data-cm-board': c.board }, h('span', null, '全国'), h('b', null, board)),
      tabs,
      head,
      list,
      notYet,
      h('p', { class: 'cm-note' }, `全国は毎日 0 時すぎに、前の日までの分を集計します（今日の分は明日）。${board}どうしで比べます。名前は会社名です。`),
    );
  }

  private meView(): HTMLElement {
    const m = this.me?.v;
    if (!m) return this.pending('me', () => this.fetchMe(true));
    const stat = (label: string, net: number, games: number | null, attr: string) =>
      h('div', { class: 'cm-stat', [attr]: '' }, h('small', null, label), h('b', { class: `cm-net ${tone(net)}` }, signedYen(net)), games !== null ? h('small', null, `${games.toLocaleString('ja-JP')}回`) : null);
    return h(
      'div',
      null,
      h(
        'div',
        { class: 'cm-stats' },
        stat(`今週 ${weekLabel(m.week)}`, m.wNet, m.wGames, 'data-cm-me-week'),
        stat('先週', m.last?.net ?? 0, m.last?.games ?? 0, 'data-cm-me-last'),
        stat('生涯', m.net, m.games, 'data-cm-me-life'),
        h('div', { class: 'cm-stat', 'data-cm-me-best': '' }, h('small', null, '1回の最大の勝ち'), h('b', { class: `cm-net ${tone(m.best)}` }, m.best > 0 ? signedYen(m.best) : '—'), h('small', null, m.bestG ? `${UG_GAME_NAME[m.bestG]}${m.bestAt ? `・${when(m.bestAt)}` : ''}` : 'まだありません')),
      ),
      this.b2() && (m.feeN > 0 || m.b2)
        ? h('div', { class: 'cm-fee', 'data-cm-me-fee': '' }, h('small', null, 'VIP の入場料（ゲームの収支とは別）'), h('b', null, `¥${m.fee.toLocaleString('ja-JP')}`), h('small', null, `${m.feeN}回`))
        : null,
      h('p', { class: 'cm-note' }, `収支 = 確定した勝負で受け取った額 − 賭けた額。ポーカー・麻雀は出した額と受け取った額の差。スロットは座ってから精算して立つまで。記録は ${m.since.replace(/-/g, '/')} から。`),
    );
  }

  private histView(): HTMLElement {
    const m = this.me?.v;
    if (!m) return this.pending('me', () => this.fetchMe(true));
    if (m.hist.length === 0) return h('div', { class: 'cm-empty' }, 'まだ記録がありません（台で勝負が確定すると、ここに出ます）');
    return h(
      'div',
      null,
      h(
        'div',
        { class: 'cm-hist', 'data-cm-hist': '' },
        m.hist.map((x) => {
          const t = ugTable(x.tb);
          const span = x.end - x.at >= 60_000 ? `${when(x.at)}〜${when(x.end).split(' ')[1]}` : when(x.at);
          return h(
            'div',
            { class: 'cm-hist-row', 'data-cm-hist-row': x.g },
            h('span', { class: 'cm-hist-game' }, h('b', null, UG_GAME_NAME[x.g]), h('small', null, t?.name ?? x.tb)),
            h('span', { class: 'cm-hist-when' }, h('small', null, span), h('small', null, `${x.n.toLocaleString('ja-JP')}${x.g === 'slot' ? 'ゲーム' : '回'}`)),
            h('b', { class: `cm-net ${tone(x.net)}` }, signedYen(x.net)),
          );
        }),
      ),
      h('p', { class: 'cm-note' }, '同じ台で続けて遊んだ分は 1 行にまとめます（最近の 30 件）。'),
    );
  }

  private winsView(): HTMLElement {
    const list = this.wins?.v;
    if (!list) return this.pending('wins', () => this.fetchWins(true));
    const me = this.o.myId?.() ?? '';
    const b2 = this.b2();
    const yen = (n: number) => `¥${Math.floor(n).toLocaleString('ja-JP')}`;
    return h(
      'div',
      null,
      list.length === 0
        ? h('div', { class: 'cm-empty' }, 'まだ大当たりは出ていません')
        : h(
            'div',
            { class: 'cm-wins', 'data-cm-wins': '' },
            list.map((w) =>
              h(
                'div',
                { class: `cm-win-row k-${w.k}${w.pid && w.pid === me ? ' me' : ''}`, 'data-cm-win-row': w.k },
                h('span', { class: 'cm-win-rank' }, BIGWIN_LABEL[w.k]),
                h('span', { class: 'cm-win-who' }, h('b', null, w.name, w.pid && w.pid === me ? h('em', null, 'あなた') : null), h('small', null, bigWinPlace(w, b2))),
                h('span', { class: 'cm-win-amt' }, h('b', { class: 'cm-win-yen' }, yen(w.yen)), h('small', null, when(w.at))),
              ),
            ),
          ),
      // 地下 2 階を知らない人には、地下 2 階の基準を出さない（秘密）
      h('p', { class: 'cm-note' }, b2 ? `1回の勝負で地下1階は ${yen(BIGWIN.floorMin[1])}・地下2階は ${yen(BIGWIN.floorMin[2])} 以上の勝ちと、スロットの JIRO JACKPOT（最近の ${BIGWIN.keep} 件）。` : `1回の勝負で ${yen(BIGWIN.floorMin[1])} 以上の勝ちと、スロットの JIRO JACKPOT（最近の ${BIGWIN.keep} 件）。`),
    );
  }

  private vipView(): HTMLElement {
    const m = this.me?.v;
    if (!m) return this.pending('me', () => this.fetchMe(true));
    const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
    return h(
      'div',
      null,
      h(
        'div',
        { class: 'cm-vip', 'data-cm-vip': m.vipToday ? 'paid' : 'unpaid' },
        h('div', { class: 'cm-vip-name' }, '💎 VIP HIGH ROLLER'),
        h('div', { class: `cm-vip-today${m.vipToday ? ' ok' : ''}` }, m.vipToday ? '本日の入場料: お支払い済み（今日のうちは出入り自由）' : '本日の入場料: まだお支払いいただいていません'),
      ),
      h(
        'dl',
        { class: 'cm-kv' },
        h('dt', null, '入場の条件'),
        h('dd', null, `総資産 ${yen(GRAND.vipMinAssets)} 以上`),
        h('dt', null, '入場料'),
        h('dd', null, `${yen(GRAND.vipFee)}（日本時間の1日ごと・返金なし）`),
        h('dt', null, '最後に入場した日'),
        h('dd', null, m.vipDay ? m.vipDay.replace(/-/g, '/') : '—'),
        h('dt', null, '入場料の累計'),
        h('dd', null, `${yen(m.fee)}（${m.feeN}回）`),
      ),
      h('p', { class: 'cm-note' }, '入場料はゲームの収支・ランキングにはふくみません。'),
    );
  }

  private guideView(): HTMLElement {
    const b2 = this.b2();
    // 行の頭が「>」の行は、上の行の中のもの（字下げ）
    const section = (title: string, lines: (string | null)[], attr: string) =>
      h('div', { class: 'cm-guide', [attr]: '' }, h('b', null, title), lines.filter((x): x is string => !!x).map((l) => (l.startsWith('>') ? h('div', { class: 'cm-guide-line sub' }, l.slice(1)) : h('div', { class: 'cm-guide-line' }, l))));
    // 地下 2 階の高級カジノの台と VIP の部屋の台は分けて出す（VIP の台は入場した人だけ。統合カジノ G10 の回帰で直した）
    const games = (level: 1 | 2) => gameLines(UG_MAP.tables.filter((t) => ugLevelOf(t.pos) === level && !ugIsVipTable(t)));
    const vipGames = gameLines(UG_MAP.tables.filter((t) => ugIsVipTable(t))).map((l) => `>${l}`);
    return h(
      'div',
      null,
      section('地下1階', ['🛗 エレベーター（地上へ戻る）', '🍸 バー（ホールの中央）', '💼 闇取引所（北の通路の先）', ...games(1)], 'data-cm-guide-b1'),
      b2
        ? section(
            '地下2階 JIRO GRAND CASINO',
            ['🛗 エレベーター（地下1階 闇取引所へ）', '🍸 バー', ...(games(2).length > 0 ? games(2) : ['🃏 高級テーブルは準備中です']), `💎 VIP HIGH ROLLER（総資産 ¥${GRAND.vipMinAssets.toLocaleString('ja-JP')} 以上・入場料 ¥${GRAND.vipFee.toLocaleString('ja-JP')}／日）`, ...vipGames],
            'data-cm-guide-b2',
          )
        : null,
      h('p', { class: 'cm-note' }, '台に近づくと、遊び方と賭け金の案内が出ます。'),
    );
  }
}

/** ゲームごとの台の数と賭け金の幅 */
function gameLines(tables: UgTableDef[]): string[] {
  const out: string[] = [];
  const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
  const range = (xs: number[], f: (n: number) => string) => {
    const a = Math.min(...xs);
    const b = Math.max(...xs);
    return a === b ? f(a) : `${f(a)}〜${f(b)}`;
  };
  const order: UgGame[] = ['blackjack', 'holdem', 'roulette', 'baccarat', 'sicbo', 'craps', 'chinchiro', 'mahjong', 'pitfall', 'selection', 'nimzero', 'slot'];
  const icon: Record<UgGame, string> = { blackjack: '🂡', holdem: '♠', roulette: '🎡', baccarat: '🎴', chinchiro: '🎲', mahjong: '🀄', slot: '🎰', sicbo: '⚄', craps: '⚂', pitfall: '🕳', selection: '♛', nimzero: '⓪' };
  for (const g of order) {
    const ts = tables.filter((t) => t.game === g);
    if (ts.length === 0) continue;
    let detail = '';
    if (g === 'blackjack' || g === 'chinchiro') detail = `最低賭け金 ${range(ts.map((t) => t.minBet ?? 0), yen)}`;
    // ルーレット（統合カジノ G5）: 数字は合計、赤黒などは 1 か所ごとの最低
    else if (g === 'roulette') detail = `最低賭け金 ${range(ts.map((t) => t.minBet ?? 0), yen)}`;
    // バカラ（統合カジノ G6）: プレイヤー・バンカーの最低（タイはその 1/10）
    else if (g === 'baccarat') detail = `最低賭け金 ${range(ts.map((t) => t.minBet ?? 0), yen)}`;
    // シックボー（統合カジノ G7）: どの賭けも 1 か所ごとの最低
    else if (g === 'sicbo') detail = `1 か所 ${range(ts.map((t) => t.minBet ?? 0), yen)} から`;
    // クラップス（統合カジノ G8）: どの賭けも 1 か所ごとの最低（オッズは元の賭けの 2 倍まで）
    else if (g === 'craps') detail = `1 か所 ${range(ts.map((t) => t.minBet ?? 0), yen)} から`;
    else if (g === 'holdem') detail = `ブラインド ${range(ts.map((t) => t.blinds?.[1] ?? 0), (n) => `${yen(n / 2)}/${yen(n)}`)}`;
    else if (g === 'mahjong') detail = `1,000点 ${range(ts.map((t) => t.mjRate ?? 1000), yen)}`;
    // ピットフォール: 2 人が同じ額を賭ける（先に座った人が決める）
    else if (g === 'pitfall') detail = `2 人対戦・賭け金 ${range(ts.map((t) => t.minBet ?? 0), yen)} から`;
    // SELECTION POKER: 参加費（最初に座った人がお金か店舗を選ぶ）
    else if (g === 'selection') detail = `2〜6 人対戦・参加費 ${range(ts.map((t) => t.minBet ?? 0), yen)}・総取り`;
    // ニム零式: 1 ラウンドの参加費（4 人・3 ラウンド）
    else if (g === 'nimzero') detail = `4 人対戦・3 ラウンド・参加費 1 ラウンド ${range(ts.map((t) => t.minBet ?? 0), yen)}`;
    // スロット: 機種と 1 枚の円（地下 2 階の高額台は ¥10,000。統合カジノ G4）
    else detail = `${[...new Set(ts.map((t) => SLOT_MODELS[t.slotModel ?? 'standard'].name))].join('・')}・1枚 ${range(ts.map((t) => t.coinYen ?? SLOT.coinYen), yen)}`;
    out.push(`${icon[g]} ${UG_GAME_NAME[g]} ${ts.length}${g === 'slot' || g === 'blackjack' || g === 'roulette' || g === 'baccarat' || g === 'sicbo' ? '台' : '卓'}（${detail}）`);
  }
  return out;
}
