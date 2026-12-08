// 地下の麻雀の画面（地下の計画 2026-12-01。オーナーの指示 2026-12-02: 写真のような全画面の卓に作り直す）。
// ・奥へ少し傾いた青い卓。まん中の板に 4 人の風と点・局・残りの枚数・手番の光。河は 6 枚ずつ、まん中の板の周りに 4 人ぶん
// ・ほかの 3 人は名前の札（頭文字の丸・名前・リーチ）と伏せた手。自分の手は下に大きく、鳴いた牌はその右
// ・左上にドラ表示と本場・供託。左に自動の設定（和: 自動で和了・鳴: 鳴かない・切: ツモ切り。理牌はいつも自動）
// ・自分の番・鳴きの判断はボタン（ツモ・リーチ・カン・九種九牌／ロン・ポン・チー・カン・スキップ）と残り秒
// ・局の結果（和了の手・ドラ・裏ドラ・役と翻・符・点）→ 局のあとの順位。終局の順位と精算
// 決まりと点数はサーバーが決める
import { kindLabel, kindOf, type Meld, type MjAction, type MjView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';
import { avatar } from './casino-ui';
import { mtile } from './mj-tiles';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';

export interface MjUiOps {
  act(a: MjAction): void;
  /** もう一局（預かり金を払って座る） */
  sit(): void;
  leave(): void;
  /** 終わった対局の画面を閉じる */
  close(): void;
  /** 会社の今の所持金 */
  money?(): number;
}

const WINDS = ['東', '南', '西', '北'];
/** 自分から見た席の呼び名（自分・下家・対面・上家） */
const REL = ['自分', '下家', '対面', '上家'];

/** 自動の設定（端末に覚える） */
interface Auto {
  win: boolean;
  noCall: boolean;
  tsumogiri: boolean;
}
const AUTO_KEY = 'jiro.mj.auto';

function loadAuto(): Auto {
  try {
    const v = JSON.parse(localStorage.getItem(AUTO_KEY) ?? 'null') as Partial<Auto> | null;
    return { win: !!v?.win, noCall: !!v?.noCall, tsumogiri: !!v?.tsumogiri };
  } catch {
    return { win: false, noCall: false, tsumogiri: false };
  }
}

function saveAuto(a: Auto): void {
  try {
    localStorage.setItem(AUTO_KEY, JSON.stringify(a));
  } catch {
    // 保存できなくても動く
  }
}

/** 和了の強さ（0 ふつう・1 満貫・2 跳満・3 倍満・4 三倍満・5 役満）。演出の強さを決める */
export function tierOf(r: { yakuman: number; limit: string | null }): number {
  if (r.yakuman > 0) return 5;
  return r.limit === '三倍満' ? 4 : r.limit === '倍満' ? 3 : r.limit === '跳満' ? 2 : r.limit === '満貫' ? 1 : 0;
}

/** 鳴いた牌（鳴いた牌は横向き。暗槓は両端を伏せる） */
function meldEl(m: Meld, size: string): HTMLElement {
  const label = m.type === 'chi' ? 'チー' : m.type === 'pon' ? 'ポン' : m.type === 'ankan' ? '暗槓' : 'カン';
  return h(
    'div',
    { class: 'mj-meld', title: label },
    m.tiles.map((t, i) => (m.type === 'ankan' && (i === 0 || i === 3) ? mtile(null, size) : mtile(t, `${size}${t === m.called ? ' side' : ''}`))),
  );
}

export class MahjongUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private timer: HTMLElement;
  private bigTimer: HTMLElement;
  private moneyEl: HTMLElement;
  private view: MjView | null = null;
  private selected: number | null = null;
  private riichiMode = false;
  private lastKey = '';
  private auto: Auto = loadAuto();
  /** 自動で送った操作（同じ場面で二度送らない） */
  private autoDone = '';
  /** 局の結果: 和了の画面か順位の画面か */
  private showRank = false;
  private resultKey = '';
  /** 動き（配牌・ツモ・打牌・鳴き・リーチ・ドラ・和了・点棒。統合演出設計書 6 章。オーナーの判断 2026-12-03: 和了は派手に） */
  private anim: TableAnim;
  private fx: FxLayer;
  /** 和了の点数の数え上げ（描き直しても続ける） */
  private count: { key: string; start: number; dur: number; to: number } | null = null;

  constructor(
    private myId: string,
    private ops: MjUiOps,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.timer = h('span', { class: 'mjx-cp-timer' });
    this.bigTimer = h('span', { class: 'mjx-count' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.body = h('div', { class: 'cas-body' });
    this.el = h('div', { class: 'cas cas-mj', 'data-mj-panel': '' }, this.body);
    this.anim = new TableAnim(fxLevel);
    this.fx = new FxLayer(this.el, fxLevel);
  }

  /** 局の名前（動きの key に使う） */
  private hk(v: MjView): string {
    return `${v.round}:${v.hand}:${v.honba}`;
  }

  update(v: MjView): void {
    const prev = this.view;
    this.view = v;
    if (!v.turnOptions || prev?.drawn !== v.drawn || prev?.phase !== v.phase) {
      if (!v.turnOptions || (this.selected !== null && !v.myHand?.includes(this.selected) && v.drawn !== this.selected)) this.selected = null;
      if (!v.turnOptions) this.riichiMode = false;
    }
    const rk = v.phase === 'result' ? `${v.round}:${v.hand}:${v.honba}:${v.result?.kind}:${v.deadline}` : '';
    if (rk !== this.resultKey) {
      this.resultKey = rk;
      this.showRank = false;
    }
    this.render();
    this.autoActions();
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    const live = v.phase === 'turn' || v.phase === 'call';
    const t = live ? String(left) : '';
    if (this.timer.textContent !== t) this.timer.textContent = t;
    if (this.bigTimer.textContent !== t) this.bigTimer.textContent = t;
    const m = this.ops.money ? yenStr(this.ops.money()) : '';
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    // 局の結果は、終わりの 4 秒前から順位の画面にする
    if (v.phase === 'result' && !this.showRank && v.deadline - Date.now() < 4000) {
      this.showRank = true;
      this.lastKey = '';
      this.render();
    }
  }

  /** 自動の操作（リーチ中のツモ切り・自動で和了・鳴かない・ツモ切り） */
  private autoActions(): void {
    const v = this.view;
    if (!v) return;
    const me = v.seats.find((s) => s?.pid === this.myId);
    const o = v.turnOptions;
    const c = v.callOption;
    if (o && v.drawn !== null) {
      const key = `t:${v.round}:${v.hand}:${v.wallLeft}:${v.drawn}`;
      if (this.autoDone === key) return;
      if (o.tsumo && this.auto.win) {
        this.autoDone = key;
        this.ops.act({ k: 'tsumo' });
        return;
      }
      if (o.tsumo) return;
      const riichiAuto = !!me?.riichi && o.ankan.length === 0;
      if (riichiAuto || this.auto.tsumogiri) {
        this.autoDone = key;
        const tile = v.drawn;
        window.setTimeout(() => {
          if (this.view?.drawn === tile && this.view.turnOptions) this.ops.act({ k: 'discard', tile });
        }, 450);
      }
      return;
    }
    if (c) {
      const key = `c:${v.round}:${v.hand}:${v.wallLeft}:${v.pendingTile}`;
      if (this.autoDone === key) return;
      if (c.ron && this.auto.win) {
        this.autoDone = key;
        this.ops.act({ k: 'call', call: 'ron' });
        return;
      }
      if (!c.ron && this.auto.noCall) {
        this.autoDone = key;
        this.ops.act({ k: 'call', call: 'pass' });
      }
    }
  }

  private tap(tile: number): void {
    const v = this.view;
    const o = v?.turnOptions;
    if (!v || !o) return;
    const ok = this.riichiMode ? o.riichi.some((x) => kindOf(x) === kindOf(tile)) : o.discardable.includes(tile);
    if (!ok) return;
    if (this.selected === tile) {
      this.selected = null;
      const riichi = this.riichiMode;
      this.riichiMode = false;
      this.ops.act(riichi ? { k: 'riichi', tile } : { k: 'discard', tile });
      return;
    }
    this.selected = tile;
    this.lastKey = '';
    this.render();
  }

  private toggle(k: keyof Auto): void {
    this.auto = { ...this.auto, [k]: !this.auto[k] };
    saveAuto(this.auto);
    this.lastKey = '';
    this.render();
    this.autoDone = '';
    this.autoActions();
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const key = JSON.stringify([v.phase, v.turn, v.drawn, v.myHand, v.seats, v.callOption, v.turnOptions, v.result?.kind, v.final, v.log, v.doraIndicators, v.wallLeft, this.selected, this.riichiMode, this.auto, this.showRank, this.resultKey]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.anim.begin();
    const hk = this.hk(v);
    const mine = v.seats.findIndex((s) => s?.pid === this.myId);
    const base = mine >= 0 ? mine : 0;
    const rel = (i: number) => (i - base + 4) % 4;
    const playing = v.phase === 'turn' || v.phase === 'call' || v.phase === 'result';
    const started = playing || v.phase === 'ended';

    // ── 卓（傾けた羅紗の上: まん中の板・河・上家と下家の伏せた手） ──
    const center = h(
      'div',
      { class: 'mjx-cp', 'data-mj-round': '' },
      [0, 1, 2, 3].map((i) => {
        const s = v.seats[i];
        const r = rel(i);
        return h(
          'div',
          { class: `mjx-cp-side r${r}${playing && v.turn === i ? ' turn' : ''}` },
          h('b', { class: `mjx-cp-wind${started && i === v.dealer ? ' dealer' : ''}` }, started && s ? WINDS[s.wind - 27] ?? '' : ''),
          h('span', { class: 'mjx-cp-pts', 'data-mj-points': String(i) }, s ? s.points.toLocaleString('ja-JP') : '—'),
        );
      }),
      h(
        'div',
        { class: 'mjx-cp-mid' },
        h('b', null, started ? `${WINDS[v.round] ?? ''}${v.hand + 1}局` : '待ち'),
        h('span', null, started ? `余${v.wallLeft}` : `${v.seats.filter((s) => s).length}/4`),
        this.timer,
      ),
    );
    const rivers = [0, 1, 2, 3].map((i) => {
      const s = v.seats[i];
      if (!s) return null;
      return h(
        'div',
        { class: `mjx-riv r${rel(i)}`, 'data-mj-river': String(i) },
        // 河は 6 枚ずつ 3 段まで。3 段目から先は横に伸ばす（本物の卓と同じ）
        [s.river.slice(0, 6), s.river.slice(6, 12), s.river.slice(12)].filter((row) => row.length > 0).map((row, ri) =>
          h(
            'div',
            { class: 'mjx-riv-row' },
            row.map((x, n) => {
              const el = mtile(x.tile, ` rv${x.riichi ? ' side' : ''}${x.called ? ' gone' : ''}`);
              // 打牌: 手元（自分は手牌、ほかの人は名前の札）から河へ
              this.anim.enter(el, `rv:${hk}:${i}:${ri * 6 + n}`, 'discard', { dur: 0.3, from: () => (i === mine ? this.body.querySelector('.mjx-hand') : this.body.querySelector(`.mjx-pl[data-mj-seat="${i}"]`)) });
              return el;
            }),
          ),
        ),
      );
    });
    // 伏せた手（上家・下家・対面）は卓の端に置く
    const hidden = [1, 3].map((r) => {
      const i = (base + r) % 4;
      const s = v.seats[i];
      if (!s || !started) return null;
      return h('div', { class: `mjx-hid r${r}` }, Array.from({ length: s.handCount }, () => h('div', { class: 'mt back bk' })));
    });
    const topHidden = (() => {
      const i = (base + 2) % 4;
      const s = v.seats[i];
      if (!s || !started) return null;
      return h('div', { class: 'mjx-hid-top' }, Array.from({ length: s.handCount }, () => h('div', { class: 'mt back bk' })));
    })();
    const stage = h('div', { class: 'mjx-stage' }, h('div', { class: 'mjx-felt' }, h('div', { class: 'mjx-lines' }), center, rivers, hidden, topHidden));

    // ── 名前の札（ほかの 3 人）と自分 ──
    const plates = [1, 2, 3].map((r) => {
      const i = (base + r) % 4;
      const s = v.seats[i];
      if (!s) return h('div', { class: `mjx-pl r${r} empty` }, h('div', { class: 'mjx-pl-name' }, '空席'));
      return h(
        'div',
        { class: `mjx-pl r${r}${playing && v.turn === i ? ' turn' : ''}`, 'data-mj-seat': String(i) },
        h('div', { class: 'mjx-pl-top' }, avatar(s.name), h('div', { class: 'mjx-pl-name' }, s.name, h('small', null, `${REL[r]}${s.away ? '・自動' : ''}`))),
        s.riichi ? this.pop(h('div', { class: 'mjx-riichi' }, 'リーチ'), `ri:${hk}:${i}`) : null,
        s.melds.length > 0 ? h('div', { class: 'mjx-pl-melds' }, s.melds.map((m, k) => this.pop(meldEl(m, ' xs'), `m:${hk}:${i}:${k}:${m.type}`, 'meld'))) : null,
      );
    });
    const meSeat = mine >= 0 ? v.seats[mine]! : null;
    const mePlate = meSeat
      ? h(
          'div',
          { class: `mjx-pl me${playing && v.turn === mine ? ' turn' : ''}`, 'data-mj-seat': String(mine) },
          h('div', { class: 'mjx-pl-top' }, avatar(meSeat.name), h('div', { class: 'mjx-pl-name' }, meSeat.name, h('small', null, '自分'))),
          meSeat.riichi ? this.pop(h('div', { class: 'mjx-riichi' }, 'リーチ'), `ri:${hk}:${mine}`) : null,
        )
      : null;

    // ── ドラ表示・本場・供託（左上） ──
    const dora = h(
      'div',
      { class: 'mjx-dora' },
      h(
        'div',
        { class: 'mjx-dora-tiles' },
        [0, 1, 2, 3, 4].map((k) => {
          if (v.doraIndicators[k] === undefined) return mtile(null, ' xs');
          // ドラ表示牌を表にする（局のはじめは配牌のあと、カンドラはすぐ）
          return this.pop(mtile(v.doraIndicators[k]!, ' xs'), `dora:${hk}:${k}`, 'flipin', k === 0 ? 1.1 : 0.3, 0.4);
        }),
      ),
      h('div', { class: 'mjx-sticks' }, h('span', null, h('i', { class: 'stick hb' }), `×${v.honba}`), h('span', null, h('i', { class: 'stick rc' }), `×${v.riichiSticks}`)),
      h('div', { class: 'mjx-room' }, `${v.length === 'tonpu' ? '東風戦' : '半荘戦'}・千点 ${yenStr(v.rate)}${v.extended ? '（延長）' : ''}`),
    );

    // ── 自動の設定（左） ──
    const autoBar = h(
      'div',
      { class: 'mjx-auto' },
      h('div', { class: 'mjx-auto-b on fixed', title: '理牌（いつも自動）' }, '理'),
      ([['win', '和', '自動で和了（ロン・ツモ）'], ['noCall', '鳴', '鳴かない（ポン・チー・カンを聞かない）'], ['tsumogiri', '切', 'ツモ切り（ツモった牌をすぐ切る）']] as const).map(([k, label, title]) =>
        h('button', { class: `mjx-auto-b${this.auto[k] ? ' on' : ''}`, title, 'data-mj-auto': k, 'aria-pressed': String(this.auto[k]), onclick: () => this.toggle(k) }, label),
      ),
    );

    // ── 自分の手と鳴いた牌（下） ──
    const hand = v.myHand && (v.phase === 'turn' || v.phase === 'call') ? this.handRow(v, meSeat?.melds ?? []) : null;
    const acts = v.myHand && (v.phase === 'turn' || v.phase === 'call') ? this.actions(v) : null;

    // ── 上の帯（所持金・席を立つ） ──
    // 終局の画面: 精算の間と、席を立った後（もう一局で座り直したら、待ちの画面に戻す）
    const finalShown = !!v.final && (v.phase === 'ended' || (v.phase === 'waiting' && mine < 0));
    const top = h(
      'div',
      { class: 'cas-top mjx-top' },
      h('div', null),
      h(
        'div',
        { class: 'cas-right' },
        this.ops.money ? this.moneyEl : null,
        mine >= 0 ? h('button', { class: 'cas-btn small ghost', 'data-mj-leave': '', onclick: () => this.ops.leave() }, playing ? '席を立つ（最後まで自動）' : '席を立つ（預かり金を返す）') : null,
        // 終局の画面が出ているときは、その中の「閉じる」を使う（上の帯は終局の画面に隠れて押せない）
        mine < 0 && v.final && !finalShown ? h('button', { class: 'cas-btn small ghost', 'data-mj-close': '', onclick: () => this.ops.close() }, '閉じる') : null,
      ),
    );

    // ── 重ねて出す画面（待ち・局の結果・順位・終局） ──
    let overlay: HTMLElement | null = null;
    if (v.phase === 'result' && v.result) overlay = this.showRank ? this.rankBox(v, base) : this.resultBox(v, base);
    else if (finalShown) overlay = this.finalBox(v, mine);
    else if (v.phase === 'waiting')
      overlay = h(
        'div',
        { class: 'mjx-wait' },
        h('b', null, `4人そろうと始まります（${v.seats.filter((s) => s).length}/4）`),
        h('span', null, `${v.length === 'tonpu' ? '東風戦' : '半荘戦'}・1,000点 = ${yenStr(v.rate)}・預かり金 ${yenStr(v.deposit)}`),
        h('small', null, '終局で点数を精算し、預かり金の残りを返します（25,000点持ち・30,000点返し・ウマ10-20）'),
      );

    replace(
      this.body,
      stage,
      h('div', { class: 'cas-safe' }, plates, mine >= 0 ? h('div', { class: 'mjx-mecol' }, autoBar, mePlate) : null, dora, acts, hand),
      top,
      overlay,
    );
    this.anim.end(this.el);
    this.oneShots(v, hk, mine);
    this.tick();
  }

  /** key の物を初めて出したら kind の動き（途中なら続きから） */
  private pop(el: HTMLElement, key: string, kind = 'pop', delay = 0, dur = 0.32): HTMLElement {
    this.anim.enter(el, key, kind, { delay, dur });
    return el;
  }

  /** 一度だけの演出: 鳴き・リーチの大きな文字とリーチ棒、和了の大きな演出 */
  private oneShots(v: MjView, hk: string, mine: number): void {
    const plateOf = (i: number) => this.body.querySelector(`.mjx-pl[data-mj-seat="${i}"]`);
    v.seats.forEach((s, i) => {
      if (!s) return;
      s.melds.forEach((m, k) => {
        if (this.anim.once(`callfx:${hk}:${i}:${k}:${m.type}`)) this.fx.burst(plateOf(i), m.type === 'chi' ? 'チー' : m.type === 'pon' ? 'ポン' : 'カン', `call ${m.type}${i === mine ? ' mine' : ''}`, 950);
      });
      if (s.riichi && this.anim.once(`richfx:${hk}:${i}`)) {
        this.fx.burst(plateOf(i), 'リーチ', `call riichi${i === mine ? ' mine' : ''}`, 1100);
        this.fx.stick(plateOf(i), this.body.querySelector('.mjx-cp-mid'));
      }
    });
    const r = v.result;
    if (v.phase === 'result' && r?.kind === 'win' && this.anim.once(`agari:${this.resultKey}`)) {
      const w = r.winners[0]!;
      this.fx.agari(w.tsumo ? 'ツモ' : 'ロン', tierOf(w.result), w.result.yakuman > 0 ? 2600 : 1500);
      if (w.result.yakuman > 0) window.setTimeout(() => this.fx.burst(null, `${w.result.yakuman > 1 ? `${w.result.yakuman}倍` : ''}役満`, 'yakuman', 2400), 1200 * this.anim.k);
    }
  }

  /** 和了の点数の数え上げ（描き直しても続ける） */
  private runCount(): void {
    const c = this.count;
    if (!c) return;
    const step = () => {
      if (this.count !== c) return;
      const el = this.body.querySelector('[data-mj-pts-val]');
      const x = Math.max(0, Math.min(1, (performance.now() - c.start) / c.dur));
      if (el) el.textContent = `${Math.round(c.to * (1 - (1 - x) ** 3)).toLocaleString('ja-JP')}点`;
      if (x < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  private handRow(v: MjView, melds: Meld[]): HTMLElement {
    const o = v.turnOptions;
    const hand = v.myHand ?? [];
    const can = (t: number) => (o ? (this.riichiMode ? o.riichi.some((x) => kindOf(x) === kindOf(t)) : o.discardable.includes(t)) : false);
    const hk = this.hk(v);
    // 配牌: 局のはじめに手牌を順に並べる。そのあと新しく手に入った牌は少しすべって入る
    const deal = this.anim.once(`deal:${hk}`);
    const btn = (t: number, drawn: boolean, idx: number) => {
      const b = h(
        'button',
        {
          class: `mj-hand-tile${this.selected === t ? ' sel' : ''}${o && !can(t) ? ' dim' : ''}${drawn ? ' drawn' : ''}`,
          'data-mj-tile': String(t),
          onclick: () => this.tap(t),
        },
        mtile(t, ' hd'),
      );
      if (drawn) this.anim.enter(b, `dr:${hk}:${t}`, 'draw', { dur: 0.28, delay: deal ? 1.2 : 0 });
      else this.anim.enter(b, `ht:${hk}:${t}`, deal ? 'tilein' : 'settle', { dur: deal ? 0.3 : 0.18, delay: deal ? idx * 0.035 : 0 });
      return b;
    };
    return h(
      'div',
      { class: 'mjx-hand', 'data-mj-hand': '' },
      hand.map((t, idx) => btn(t, false, idx)),
      v.drawn !== null ? h('span', { class: 'mjx-gap' }) : null,
      v.drawn !== null ? btn(v.drawn, true, hand.length) : null,
      melds.length > 0 ? h('div', { class: 'mjx-mymelds' }, melds.map((m, k) => this.pop(meldEl(m, ' md'), `mm:${hk}:${k}:${m.type}`, 'meld'))) : null,
    );
  }

  private actions(v: MjView): HTMLElement | null {
    const o = v.turnOptions;
    const c = v.callOption;
    const row: (HTMLElement | null)[] = [];
    const big = (cls: string, label: string, attrs: Record<string, string>, onclick: () => void, extra?: HTMLElement[]) => h('button', { class: `mjx-btn ${cls}`, ...attrs, onclick }, h('span', null, label), extra ?? null);
    if (o) {
      if (o.tsumo) row.push(big('ron', 'ツモ', { 'data-mj-act': 'tsumo' }, () => this.ops.act({ k: 'tsumo' })));
      if (o.riichi.length > 0)
        row.push(
          big(this.riichiMode ? 'riichi on' : 'riichi', this.riichiMode ? '切る牌を選ぶ' : 'リーチ', { 'data-mj-act': 'riichi' }, () => {
            this.riichiMode = !this.riichiMode;
            this.selected = null;
            this.lastKey = '';
            this.render();
          }),
        );
      for (const k of o.ankan) row.push(big('kan', `暗槓 ${kindLabel(k)}`, { 'data-mj-act': 'ankan' }, () => this.ops.act({ k: 'ankan', kind: k })));
      for (const k of o.kakan) row.push(big('kan', `加槓 ${kindLabel(k)}`, { 'data-mj-act': 'kakan' }, () => this.ops.act({ k: 'kakan', kind: k })));
      if (o.kyuushu) row.push(big('skip', '九種九牌', { 'data-mj-act': 'kyuushu' }, () => this.ops.act({ k: 'kyuushu' })));
      if (row.length === 0) return h('div', { class: 'mjx-acts hint' }, h('span', { class: 'mjx-hint' }, this.riichiMode ? '光っている牌から2回タップで切る' : '切る牌を2回タップ（1回目で選ぶ）'), this.bigTimer);
    } else if (c) {
      if (c.ron) row.push(big('ron', 'ロン', { 'data-mj-call': 'ron' }, () => this.ops.act({ k: 'call', call: 'ron' })));
      if (!this.auto.noCall) {
        if (c.pon) row.push(big('pon', 'ポン', { 'data-mj-call': 'pon' }, () => this.ops.act({ k: 'call', call: 'pon' })));
        if (c.kan) row.push(big('kan', 'カン', { 'data-mj-call': 'kan' }, () => this.ops.act({ k: 'call', call: 'kan' })));
        for (const pair of c.chi) row.push(big('chi', 'チー', { 'data-mj-call': 'chi' }, () => this.ops.act({ k: 'call', call: 'chi', tiles: pair }), [h('span', { class: 'mjx-chi' }, pair.map((t) => mtile(t, ' xs')))]));
      }
      if (row.length === 0) return null;
      row.push(big('skip', 'スキップ', { 'data-mj-call': 'pass' }, () => this.ops.act({ k: 'call', call: 'pass' })));
    } else return null;
    return h('div', { class: 'mjx-acts' }, row, this.bigTimer);
  }

  /**
   * 局の結果（和了: 手・ドラ・裏ドラ・役と翻・符・点。流局: 理由とテンパイの人）。
   * 和了は順に見せる（オーナーの判断 2026-12-03: 派手に）: ロン／ツモの大きな文字 → 手牌が並ぶ → 和了牌が光る → ドラ・裏ドラを 1 枚ずつ →
   * 役を 1 つずつ → 翻・満貫などの印 → 点数を数え上げる。役満は大きな「役満」のあと。タップで飛ばせる
   */
  private resultBox(v: MjView, base: number): HTMLElement {
    const r = v.result!;
    const name = (i: number) => v.seats[i]?.name ?? '';
    const parts: (HTMLElement | null)[] = [];
    const rk = `r:${this.resultKey}`;
    const a = (el: HTMLElement, key: string, kind: string, delay: number, dur = 0.34) => {
      this.anim.enter(el, `${rk}:${key}`, kind, { delay, dur });
      return el;
    };
    if (r.kind === 'win') {
      const w = r.winners[0]!;
      const res = w.result;
      const tier = tierOf(res);
      const riichiWin = res.yaku.some((y) => y.name === '立直' || y.name === 'ダブル立直');
      // 時間割（標準の秒。役満は「役満」の大きな文字のあとから）
      const s0 = tier >= 5 ? 2.2 : 1.0;
      const tiles = w.hand.filter((t) => t !== w.winTile);
      const tHand = s0 + 0.1;
      const tWin = tHand + (tiles.length + w.melds.length) * 0.035 + 0.15;
      const tDora = tWin + 0.35;
      const tUra = tDora + 0.45;
      const step = Math.min(0.24, 1.3 / Math.max(1, res.yaku.length));
      const tYaku = tUra + (riichiWin ? 0.35 * r.uraIndicators.length : 0) + 0.1;
      const tHan = tYaku + res.yaku.length * step + 0.1;
      const tPts = tHan + 0.35;
      const winTile = mtile(w.winTile, ' md win');
      parts.push(
        a(h('div', { class: 'mjx-res-who' }, avatar(name(w.seat), ' big'), h('div', { class: 'mjx-res-name' }, name(w.seat))), 'who', 'pop', s0 - 0.1),
        h(
          'div',
          { class: 'mjx-res-main' },
          h(
            'div',
            { class: 'mjx-res-hand' },
            tiles.map((t, n) => a(mtile(t, ' md'), `t${n}`, 'tilein', tHand + n * 0.035, 0.3)),
            w.melds.map((m, n) => a(meldEl(m, ' md'), `m${n}`, 'tilein', tHand + (tiles.length + n) * 0.035, 0.3)),
            h('span', { class: 'mjx-gap' }),
            a(winTile, 'win', 'winglow', tWin, 1.1),
            a(h('b', { class: 'mjx-stamp' }, w.tsumo ? 'ツモ' : 'ロン'), 'stamp', 'stamp', tWin, 0.4),
          ),
          h(
            'div',
            { class: 'mjx-res-dora' },
            h('span', { class: 'mjx-lbl' }, 'ドラ'),
            [0, 1, 2, 3, 4].map((k) => (r.doraIndicators[k] !== undefined ? a(mtile(r.doraIndicators[k]!, ' sm'), `d${k}`, 'flipin', tDora + k * 0.08, 0.32) : mtile(null, ' sm'))),
            h('span', { class: 'mjx-lbl' }, '裏ドラ'),
            // 裏ドラは 1 枚ずつ（設計書 6-5）
            [0, 1, 2, 3, 4].map((k) => (riichiWin && r.uraIndicators[k] !== undefined ? a(mtile(r.uraIndicators[k]!, ' sm'), `u${k}`, 'flipin', tUra + k * 0.35, 0.4) : mtile(null, ' sm'))),
          ),
          h(
            'div',
            { class: 'mjx-res-yaku' },
            h('div', { class: 'mjx-yaku-list' }, res.yaku.map((y, n) => a(h('div', { class: 'mjx-yaku' }, h('span', null, y.name), res.yakuman > 0 ? null : h('b', null, `${y.han}翻`)), `y${n}`, 'yakuin', tYaku + n * step, 0.3))),
            a(
              h('div', { class: `mjx-han tier${tier}` }, res.yakuman > 0 ? h('b', null, `${res.yakuman > 1 ? `${res.yakuman}倍` : ''}役満`) : [h('b', null, `${res.han}翻`), h('small', null, `${res.fu}符`)], res.limit && res.yakuman === 0 ? h('small', { class: 'mjx-limit' }, res.limit) : null),
              'han',
              tier > 0 ? 'stampbig' : 'stamp',
              tHan,
              tier > 0 ? 0.55 : 0.4,
            ),
          ),
          a(h('div', { class: `mjx-res-pts tier${tier}` }, h('b', { 'data-mj-pts-val': '' }, `${w.points.toLocaleString('ja-JP')}点`), !w.tsumo && w.from !== null ? h('small', null, `${name(w.from)}から`) : null), 'pts', 'pop', tPts - 0.1, 0.3),
        ),
      );
      // 点数の数え上げ（描き直しても続ける。飛ばしたら最後の数）
      if (this.anim.k > 0 && (!this.count || this.count.key !== rk) && this.anim.fresh(`${rk}:count`)) {
        this.anim.once(`${rk}:count`);
        this.count = { key: rk, start: performance.now() + tPts * 1000 * this.anim.k, dur: 800 * this.anim.k, to: w.points };
        this.runCount();
      }
    } else {
      parts.push(
        h(
          'div',
          { class: 'mjx-res-main draw' },
          h('div', { class: 'mjx-res-title' }, r.kind === 'abort' ? `途中流局（${r.reason ?? ''}）` : r.reason ?? '流局'),
          r.kind === 'draw' ? h('div', { class: 'mjx-res-tenpai' }, r.tenpai.length > 0 ? `テンパイ: ${r.tenpai.map(name).join('・')}` : '全員ノーテン') : null,
          r.kind === 'draw'
            ? r.tenpai
                .filter((i) => v.seats[i]?.hand)
                .map((i) => h('div', { class: 'mjx-res-hand small' }, h('span', { class: 'mjx-lbl' }, name(i)), v.seats[i]!.hand!.map((t) => mtile(t, ' sm'))))
            : null,
          h(
            'div',
            { class: 'mjx-deltas' },
            [0, 1, 2, 3].map((k) => {
              const i = (base + k) % 4;
              const d = r.deltas[i] ?? 0;
              return a(h('span', { class: d > 0 ? 'plus' : d < 0 ? 'minus' : '' }, `${name(i)} ${d > 0 ? '+' : ''}${d.toLocaleString('ja-JP')}`), `dl${k}`, 'pop', 0.3 + k * 0.12);
            }),
          ),
        ),
      );
    }
    const box = h(
      'div',
      {
        class: `mjx-res${r.kind === 'win' ? ` tier${tierOf(r.winners[0]!.result)}` : ''}`,
        'data-mj-result': r.kind,
        // タップで飛ばす（動きを終わらせ、点数は最後の数に）
        onclick: (e: Event) => {
          if ((e.target as HTMLElement).closest('button')) return;
          this.anim.skip(rk);
          this.fx.clear();
          this.count = null;
          this.lastKey = '';
          this.render();
        },
      },
      h('div', { class: 'mjx-band' }),
      parts,
      h(
        'button',
        {
          class: 'cas-btn yellow mjx-ok',
          onclick: () => {
            this.showRank = true;
            this.lastKey = '';
            this.render();
          },
        },
        '確認',
      ),
    );
    return this.anim.k > 0 ? a(box, 'box', 'resin', r.kind === 'win' ? (tierOf(r.winners[0]!.result) >= 5 ? 2.0 : 0.85) : 0, 0.4) : box;
  }

  /** 局のあとの順位（4 人の札を席の向きに置く。点の動きつき） */
  private rankBox(v: MjView, base: number): HTMLElement {
    const r = v.result;
    const order = [0, 1, 2, 3].filter((i) => v.seats[i]).sort((a, b) => v.seats[b]!.points - v.seats[a]!.points);
    return h(
      'div',
      { class: 'mjx-rank' },
      h('div', { class: 'mjx-rank-round' }, `${WINDS[v.round] ?? ''}${v.hand + 1}局 ${v.honba}本場`),
      [0, 1, 2, 3].map((i) => {
        const s = v.seats[i];
        if (!s) return null;
        const d = r?.deltas[i] ?? 0;
        const row = h(
          'div',
          { class: `mjx-rank-pl r${(i - base + 4) % 4}` },
          avatar(s.name),
          h('div', { class: 'mjx-rank-body' }, h('div', { class: 'mjx-rank-name' }, s.name), h('div', { class: 'mjx-rank-row' }, h('b', { class: 'mjx-rank-no' }, `${order.indexOf(i) + 1}位`), h('b', { class: 'mjx-rank-pts' }, s.points.toLocaleString('ja-JP')))),
          d !== 0 ? this.pop(h('div', { class: `mjx-rank-d ${d > 0 ? 'plus' : 'minus'}` }, `${d > 0 ? '+' : ''}${d.toLocaleString('ja-JP')}`), `rk:${this.resultKey}:d${i}`, 'pop', 0.35 + i * 0.1) : null,
        );
        // 点棒の動き: 点の増えた人へ、減った人から（チップと同じ飛ぶ印）
        return this.pop(row, `rk:${this.resultKey}:${i}`, 'slidein', i * 0.06, 0.3);
      }),
    );
  }

  /** 終局の順位と精算 */
  private finalBox(v: MjView, mine: number): HTMLElement {
    const f = v.final!;
    return h(
      'div',
      { class: 'mjx-final', 'data-mj-final': '' },
      h('div', { class: 'mjx-res-title' }, v.phase === 'ended' ? '終局（精算しています…）' : '終局'),
      h(
        'div',
        { class: 'mjx-final-list' },
        f.map((x, n) =>
          this.pop(h(
            'div',
            { class: `mjx-final-row${x.pid === this.myId ? ' mine' : ''}` },
            h('b', { class: 'mjx-rank-no' }, `${x.rank}位`),
            avatar(x.name),
            h('span', { class: 'mjx-final-name' }, x.name),
            h('span', { class: 'mjx-final-pts' }, `${x.points.toLocaleString('ja-JP')}点`),
            h('span', { class: 'mjx-final-score' }, `${x.score > 0 ? '+' : ''}${x.score}`),
            h('b', { class: `mjx-final-yen ${x.yen > 0 ? 'plus' : x.yen < 0 ? 'minus' : ''}` }, `${x.yen > 0 ? '+' : ''}${yenStr(x.yen)}`),
          ), `fin:${v.round}:${v.hand}:${x.pid}`, 'slidein', 0.25 + n * 0.22, 0.4),
        ),
      ),
      v.log.length > 0 && v.phase === 'waiting' ? h('div', { class: 'mjx-settle', 'data-mj-settle': '' }, v.log.map((l) => h('div', null, l))) : null,
      v.phase === 'waiting'
        ? h(
            'div',
            { class: 'mjx-final-btns' },
            mine < 0 && v.seats.filter((s) => s).length < 4 ? h('button', { class: 'cas-btn yellow', 'data-mj-again': '', onclick: () => this.ops.sit() }, `もう一局（預かり金 ${yenStr(v.deposit)}）`) : null,
            mine < 0 ? h('button', { class: 'cas-btn ghost', 'data-mj-close': '', onclick: () => this.ops.close() }, '閉じる') : null,
          )
        : null,
    );
  }
}
