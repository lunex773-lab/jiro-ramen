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

  constructor(
    private myId: string,
    private ops: MjUiOps,
  ) {
    this.timer = h('span', { class: 'mjx-cp-timer' });
    this.bigTimer = h('span', { class: 'mjx-count' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.body = h('div', { class: 'cas-body' });
    this.el = h('div', { class: 'cas cas-mj', 'data-mj-panel': '' }, this.body);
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
    const key = JSON.stringify([v.phase, v.turn, v.drawn, v.myHand, v.seats, v.callOption, v.turnOptions, v.result?.kind, v.final, v.log, v.doraIndicators, v.wallLeft, this.selected, this.riichiMode, this.auto, this.showRank]);
    if (key === this.lastKey) return;
    this.lastKey = key;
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
        [s.river.slice(0, 6), s.river.slice(6, 12), s.river.slice(12)].filter((row) => row.length > 0).map((row) =>
          h('div', { class: 'mjx-riv-row' }, row.map((x) => mtile(x.tile, ` rv${x.riichi ? ' side' : ''}${x.called ? ' gone' : ''}`))),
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
        s.riichi ? h('div', { class: 'mjx-riichi' }, 'リーチ') : null,
        s.melds.length > 0 ? h('div', { class: 'mjx-pl-melds' }, s.melds.map((m) => meldEl(m, ' xs'))) : null,
      );
    });
    const meSeat = mine >= 0 ? v.seats[mine]! : null;
    const mePlate = meSeat
      ? h(
          'div',
          { class: `mjx-pl me${playing && v.turn === mine ? ' turn' : ''}`, 'data-mj-seat': String(mine) },
          h('div', { class: 'mjx-pl-top' }, avatar(meSeat.name), h('div', { class: 'mjx-pl-name' }, meSeat.name, h('small', null, '自分'))),
          meSeat.riichi ? h('div', { class: 'mjx-riichi' }, 'リーチ') : null,
        )
      : null;

    // ── ドラ表示・本場・供託（左上） ──
    const dora = h(
      'div',
      { class: 'mjx-dora' },
      h('div', { class: 'mjx-dora-tiles' }, [0, 1, 2, 3, 4].map((k) => (v.doraIndicators[k] !== undefined ? mtile(v.doraIndicators[k]!, ' xs') : mtile(null, ' xs')))),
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
    this.tick();
  }

  private handRow(v: MjView, melds: Meld[]): HTMLElement {
    const o = v.turnOptions;
    const hand = v.myHand ?? [];
    const can = (t: number) => (o ? (this.riichiMode ? o.riichi.some((x) => kindOf(x) === kindOf(t)) : o.discardable.includes(t)) : false);
    const btn = (t: number, drawn: boolean) =>
      h(
        'button',
        {
          class: `mj-hand-tile${this.selected === t ? ' sel' : ''}${o && !can(t) ? ' dim' : ''}${drawn ? ' drawn' : ''}`,
          'data-mj-tile': String(t),
          onclick: () => this.tap(t),
        },
        mtile(t, ' hd'),
      );
    return h(
      'div',
      { class: 'mjx-hand', 'data-mj-hand': '' },
      hand.map((t) => btn(t, false)),
      v.drawn !== null ? h('span', { class: 'mjx-gap' }) : null,
      v.drawn !== null ? btn(v.drawn, true) : null,
      melds.length > 0 ? h('div', { class: 'mjx-mymelds' }, melds.map((m) => meldEl(m, ' md'))) : null,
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

  /** 局の結果（和了: 手・ドラ・裏ドラ・役と翻・符・点。流局: 理由とテンパイの人） */
  private resultBox(v: MjView, base: number): HTMLElement {
    const r = v.result!;
    const name = (i: number) => v.seats[i]?.name ?? '';
    const parts: (HTMLElement | null)[] = [];
    if (r.kind === 'win') {
      const w = r.winners[0]!;
      const res = w.result;
      const riichiWin = res.yaku.some((y) => y.name === '立直' || y.name === 'ダブル立直');
      parts.push(
        h('div', { class: 'mjx-res-who' }, avatar(name(w.seat), ' big'), h('div', { class: 'mjx-res-name' }, name(w.seat))),
        h(
          'div',
          { class: 'mjx-res-main' },
          h(
            'div',
            { class: 'mjx-res-hand' },
            w.hand.filter((t) => t !== w.winTile).map((t) => mtile(t, ' md')),
            w.melds.map((m) => meldEl(m, ' md')),
            h('span', { class: 'mjx-gap' }),
            mtile(w.winTile, ' md win'),
            h('b', { class: 'mjx-stamp' }, w.tsumo ? 'ツモ' : 'ロン'),
          ),
          h(
            'div',
            { class: 'mjx-res-dora' },
            h('span', { class: 'mjx-lbl' }, 'ドラ'),
            [0, 1, 2, 3, 4].map((k) => (r.doraIndicators[k] !== undefined ? mtile(r.doraIndicators[k]!, ' sm') : mtile(null, ' sm'))),
            h('span', { class: 'mjx-lbl' }, '裏ドラ'),
            [0, 1, 2, 3, 4].map((k) => (riichiWin && r.uraIndicators[k] !== undefined ? mtile(r.uraIndicators[k]!, ' sm') : mtile(null, ' sm'))),
          ),
          h(
            'div',
            { class: 'mjx-res-yaku' },
            h('div', { class: 'mjx-yaku-list' }, res.yaku.map((y) => h('div', { class: 'mjx-yaku' }, h('span', null, y.name), res.yakuman > 0 ? null : h('b', null, `${y.han}翻`)))),
            h('div', { class: 'mjx-han' }, res.yakuman > 0 ? h('b', null, `${res.yakuman > 1 ? `${res.yakuman}倍` : ''}役満`) : [h('b', null, `${res.han}翻`), h('small', null, `${res.fu}符`)], res.limit && res.yakuman === 0 ? h('small', null, res.limit) : null),
          ),
          h('div', { class: 'mjx-res-pts' }, `${w.points.toLocaleString('ja-JP')}点`, !w.tsumo && w.from !== null ? h('small', null, `${name(w.from)}から`) : null),
        ),
      );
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
              return h('span', { class: d > 0 ? 'plus' : d < 0 ? 'minus' : '' }, `${name(i)} ${d > 0 ? '+' : ''}${d.toLocaleString('ja-JP')}`);
            }),
          ),
        ),
      );
    }
    return h(
      'div',
      { class: 'mjx-res', 'data-mj-result': r.kind },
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
        return h(
          'div',
          { class: `mjx-rank-pl r${(i - base + 4) % 4}` },
          avatar(s.name),
          h('div', { class: 'mjx-rank-body' }, h('div', { class: 'mjx-rank-name' }, s.name), h('div', { class: 'mjx-rank-row' }, h('b', { class: 'mjx-rank-no' }, `${order.indexOf(i) + 1}位`), h('b', { class: 'mjx-rank-pts' }, s.points.toLocaleString('ja-JP')))),
          d !== 0 ? h('div', { class: `mjx-rank-d ${d > 0 ? 'plus' : 'minus'}` }, `${d > 0 ? '+' : ''}${d.toLocaleString('ja-JP')}`) : null,
        );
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
        f.map((x) =>
          h(
            'div',
            { class: `mjx-final-row${x.pid === this.myId ? ' mine' : ''}` },
            h('b', { class: 'mjx-rank-no' }, `${x.rank}位`),
            avatar(x.name),
            h('span', { class: 'mjx-final-name' }, x.name),
            h('span', { class: 'mjx-final-pts' }, `${x.points.toLocaleString('ja-JP')}点`),
            h('span', { class: 'mjx-final-score' }, `${x.score > 0 ? '+' : ''}${x.score}`),
            h('b', { class: `mjx-final-yen ${x.yen > 0 ? 'plus' : x.yen < 0 ? 'minus' : ''}` }, `${x.yen > 0 ? '+' : ''}${yenStr(x.yen)}`),
          ),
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
