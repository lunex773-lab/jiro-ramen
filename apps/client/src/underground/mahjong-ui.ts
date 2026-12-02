// 地下の麻雀の画面（地下の計画 2026-12-01。ネット麻雀の標準）。卓に座っている間、画面の大きな板に出す。
// 場の情報（局・本場・供託・残り・ドラ）・4人の河と副露・自分の手（1回目で選び、2回目で打つ）・ツモ／リーチ／カン／九種九牌・
// 鳴き（ロン・ポン・カン・チー・見送り）・局の結果・終局の順位と精算。決まりと点数はサーバーが決める
import { isRed, kindLabel, kindOf, numOf, suitOf, tileLabel, type Meld, type MjAction, type MjView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';

export interface MjUiOps {
  act(a: MjAction): void;
  /** もう一局（預かり金を払って座る） */
  sit(): void;
  leave(): void;
  /** 終わった対局の画面を閉じる */
  close(): void;
}

const WINDS = ['東', '南', '西', '北'];
const SUIT = ['萬', '筒', '索'];
/** 自分から見た席の呼び名（自分・下家・対面・上家） */
const REL = ['自分', '下家', '対面', '上家'];

export function mjTileEl(tile: number | null, extra = ''): HTMLElement {
  if (tile === null) return h('span', { class: `mj-tile back${extra}` });
  const k = kindOf(tile);
  const s = k < 27 ? suitOf(k) : 3;
  const cls = `mj-tile s${s}${k >= 27 ? ` h${k - 27}` : ''}${isRed(tile) ? ' red' : ''}${extra}`;
  return k < 27
    ? h('span', { class: cls, title: tileLabel(tile), 'data-kind': String(k) }, h('b', null, String(numOf(k))), h('i', null, SUIT[s]!))
    : h('span', { class: cls, title: tileLabel(tile), 'data-kind': String(k) }, h('b', null, kindLabel(k)));
}

function meldEl(m: Meld): HTMLElement {
  const label = m.type === 'chi' ? 'チー' : m.type === 'pon' ? 'ポン' : m.type === 'ankan' ? '暗槓' : 'カン';
  return h(
    'span',
    { class: 'mj-meld', title: label },
    m.tiles.map((t, i) => (m.type === 'ankan' && (i === 0 || i === 3) ? mjTileEl(null, ' sm') : mjTileEl(t, `${t === m.called ? ' called-in' : ''} sm`))),
  );
}

export class MahjongUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private timer: HTMLElement;
  private view: MjView | null = null;
  private selected: number | null = null;
  private riichiMode = false;
  private lastKey = '';
  /** リーチ中のツモ切り（自動）を送った牌 */
  private autoSent: number | null = null;

  constructor(
    private myId: string,
    private ops: MjUiOps,
  ) {
    this.timer = h('span', { class: 'bj-timer' });
    this.body = h('div', { class: 'mj-body' });
    this.el = h('div', { class: 'bj-panel mj-panel', 'data-mj-panel': '' }, this.body);
  }

  update(v: MjView): void {
    const prev = this.view;
    this.view = v;
    // 番が変わったら選んでいた牌を忘れる
    if (!v.turnOptions || prev?.drawn !== v.drawn || prev?.phase !== v.phase) {
      if (!v.turnOptions || (this.selected !== null && !v.myHand?.includes(this.selected) && v.drawn !== this.selected)) this.selected = null;
      if (!v.turnOptions) this.riichiMode = false;
    }
    this.render();
    this.autoTsumogiri();
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    const text = v.phase === 'turn' || v.phase === 'call' ? `残り ${left}秒` : v.phase === 'result' ? `次の局まで ${left}秒` : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
  }

  /** リーチ中で、ツモ和了も暗槓もできなければ、ツモった牌をすぐ切る */
  private autoTsumogiri(): void {
    const v = this.view;
    const o = v?.turnOptions;
    const me = v?.seats.find((s) => s?.pid === this.myId);
    if (!v || !o || !me?.riichi || v.drawn === null || o.tsumo || o.ankan.length > 0) return;
    if (this.autoSent === v.drawn) return;
    this.autoSent = v.drawn;
    const tile = v.drawn;
    window.setTimeout(() => {
      if (this.view?.drawn === tile && this.view.turnOptions) this.ops.act({ k: 'discard', tile });
    }, 450);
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

  private render(): void {
    const v = this.view;
    if (!v) return;
    const key = JSON.stringify([v.phase, v.turn, v.drawn, v.myHand, v.seats, v.callOption, v.turnOptions, v.result?.kind, v.final, v.log, v.doraIndicators, this.selected, this.riichiMode]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    const mine = v.seats.findIndex((s) => s?.pid === this.myId);
    const base = mine >= 0 ? mine : 0;
    const playing = v.phase === 'turn' || v.phase === 'call' || v.phase === 'result';
    const head = h(
      'div',
      { class: 'bj-head' },
      h('b', null, `🀄 麻雀 ${v.length === 'tonpu' ? '東風戦' : '半荘戦'}`),
      playing || v.phase === 'ended'
        ? h('span', { class: 'mj-round', 'data-mj-round': '' }, `${WINDS[v.round] ?? ''}${v.hand + 1}局 ${v.honba}本場・供託${v.riichiSticks}${v.extended ? '（延長）' : ''}`)
        : h('span', { class: 'bj-phase' }, `4人そろうと始まります（${v.seats.filter((s) => s).length}/4）`),
      playing ? h('span', { class: 'mj-wall' }, `残り${v.wallLeft}`) : null,
      playing ? h('span', { class: 'mj-dora' }, 'ドラ表示', v.doraIndicators.map((t) => mjTileEl(t, ' sm'))) : null,
      this.timer,
      mine >= 0 ? h('button', { class: 'mini ghost', 'data-mj-leave': '', onclick: () => this.ops.leave() }, playing ? '席を立つ（最後まで自動）' : '席を立つ（預かり金を返す）') : null,
      mine < 0 && v.final ? h('button', { class: 'mini ghost', 'data-mj-close': '', onclick: () => this.ops.close() }, '閉じる') : null,
    );
    // 4人の席（自分・下家・対面・上家の順）
    const seats = h(
      'div',
      { class: 'mj-seats' },
      [0, 1, 2, 3].map((r) => {
        const i = (base + r) % 4;
        const s = v.seats[i];
        if (!s) return h('div', { class: 'mj-seat empty' }, '空席');
        return h(
          'div',
          { class: `mj-seat${i === mine ? ' mine' : ''}${playing && v.turn === i ? ' turn' : ''}`, 'data-mj-seat': String(i) },
          h(
            'div',
            { class: 'mj-name' },
            playing || v.phase === 'ended' ? h('b', { class: `mj-wind${i === v.dealer ? ' dealer' : ''}` }, WINDS[s.wind - 27] ?? '') : null,
            ` ${s.name}`,
            h('small', null, ` ${REL[r]}`),
            s.riichi ? h('span', { class: 'mj-riichi' }, 'リーチ') : null,
            s.away ? h('small', null, '（自動）') : null,
          ),
          h('div', { class: 'mj-points', 'data-mj-points': String(i) }, `${s.points.toLocaleString('ja-JP')}点`),
          h('div', { class: 'mj-river' }, s.river.map((x) => mjTileEl(x.tile, ` sm${x.riichi ? ' sideways' : ''}${x.called ? ' gone' : ''}`))),
          s.melds.length > 0 ? h('div', { class: 'mj-melds' }, s.melds.map(meldEl)) : null,
        );
      }),
    );
    // 終局のあと（席が空いた）は順位と精算だけを見せる
    const afterGame = v.phase === 'waiting' && !!v.final && v.seats.every((x) => !x);
    const parts: (HTMLElement | null)[] = [head, afterGame ? null : seats];
    if (v.myHand && (v.phase === 'turn' || v.phase === 'call')) parts.push(this.handRow(v), this.actions(v));
    if (v.phase === 'result' && v.result) parts.push(this.resultBox(v, base));
    if (v.final && (v.phase === 'ended' || v.phase === 'waiting')) parts.push(this.finalBox(v, mine));
    if (v.phase === 'waiting' && !v.final) parts.push(h('div', { class: 'mj-note' }, '席に着くと預かり金 ¥100,000 を会社のお金から預けます。終局で点数を精算し、残りを返します（1,000点 = ¥1,000）'));
    replace(this.body, ...parts);
    this.tick();
  }

  private handRow(v: MjView): HTMLElement {
    const o = v.turnOptions;
    const hand = v.myHand ?? [];
    const can = (t: number) => (o ? (this.riichiMode ? o.riichi.some((x) => kindOf(x) === kindOf(t)) : o.discardable.includes(t)) : false);
    const btn = (t: number, drawn: boolean) =>
      h(
        'button',
        {
          class: `mj-hand-tile${this.selected === t ? ' sel' : ''}${o && !can(t) ? ' dim' : ''}${drawn ? ' drawn' : ''}`,
          'data-mj-tile': String(t),
          'aria-label': tileLabel(t),
          onclick: () => this.tap(t),
        },
        mjTileEl(t),
      );
    return h('div', { class: 'mj-hand', 'data-mj-hand': '' }, hand.map((t) => btn(t, false)), v.drawn !== null ? h('span', { class: 'mj-gap' }) : null, v.drawn !== null ? btn(v.drawn, true) : null);
  }

  private actions(v: MjView): HTMLElement | null {
    const o = v.turnOptions;
    const c = v.callOption;
    const row: (HTMLElement | null)[] = [];
    if (o) {
      if (o.tsumo) row.push(h('button', { class: 'btn danger', 'data-mj-act': 'tsumo', onclick: () => this.ops.act({ k: 'tsumo' }) }, 'ツモ'));
      if (o.riichi.length > 0)
        row.push(
          h(
            'button',
            {
              class: `btn${this.riichiMode ? ' primary' : ''}`,
              'data-mj-act': 'riichi',
              onclick: () => {
                this.riichiMode = !this.riichiMode;
                this.selected = null;
                this.lastKey = '';
                this.render();
              },
            },
            this.riichiMode ? 'リーチ（切る牌を選ぶ）' : 'リーチ',
          ),
        );
      for (const k of o.ankan) row.push(h('button', { class: 'btn', 'data-mj-act': 'ankan', onclick: () => this.ops.act({ k: 'ankan', kind: k }) }, `暗槓 ${kindLabel(k)}`));
      for (const k of o.kakan) row.push(h('button', { class: 'btn', 'data-mj-act': 'kakan', onclick: () => this.ops.act({ k: 'kakan', kind: k }) }, `加槓 ${kindLabel(k)}`));
      if (o.kyuushu) row.push(h('button', { class: 'btn', 'data-mj-act': 'kyuushu', onclick: () => this.ops.act({ k: 'kyuushu' }) }, '九種九牌（流す）'));
      row.push(h('small', { class: 'mj-hint' }, this.riichiMode ? '光っている牌から、切る牌を2回タップ' : '切る牌を2回タップ（1回目で選ぶ）'));
    } else if (c) {
      const from = v.seats[v.turn]?.name ?? '';
      row.push(h('span', { class: 'mj-call-tile' }, `${from}の捨て牌`, v.pendingTile !== null ? mjTileEl(v.pendingTile, ' sm') : null));
      if (c.ron) row.push(h('button', { class: 'btn danger', 'data-mj-call': 'ron', onclick: () => this.ops.act({ k: 'call', call: 'ron' }) }, 'ロン'));
      if (c.pon) row.push(h('button', { class: 'btn primary', 'data-mj-call': 'pon', onclick: () => this.ops.act({ k: 'call', call: 'pon' }) }, 'ポン'));
      if (c.kan) row.push(h('button', { class: 'btn primary', 'data-mj-call': 'kan', onclick: () => this.ops.act({ k: 'call', call: 'kan' }) }, 'カン'));
      for (const pair of c.chi)
        row.push(h('button', { class: 'btn primary mj-chi', 'data-mj-call': 'chi', onclick: () => this.ops.act({ k: 'call', call: 'chi', tiles: pair }) }, 'チー', pair.map((t) => mjTileEl(t, ' sm'))));
      row.push(h('button', { class: 'btn', 'data-mj-call': 'pass', onclick: () => this.ops.act({ k: 'call', call: 'pass' }) }, '見送り'));
    } else return null;
    return h('div', { class: 'bj-act-row mj-actions' }, row);
  }

  private resultBox(v: MjView, base: number): HTMLElement {
    const r = v.result!;
    const name = (i: number) => v.seats[i]?.name ?? '';
    const lines: (HTMLElement | null)[] = [];
    if (r.kind === 'win') {
      for (const w of r.winners) {
        const res = w.result;
        lines.push(
          h('div', { class: 'mj-win-title' }, `${name(w.seat)} ${w.tsumo ? 'ツモ' : `ロン（${name(w.from!)}から）`} ${w.points.toLocaleString('ja-JP')}点`),
          h('div', { class: 'mj-hand small' }, w.hand.filter((t) => t !== w.winTile).map((t) => mjTileEl(t, ' sm')), h('span', { class: 'mj-gap' }), mjTileEl(w.winTile, ' sm win'), w.melds.map(meldEl)),
          h('div', { class: 'mj-yaku' }, res.yaku.map((y) => h('span', null, `${y.name}${res.yakuman > 0 ? '' : ` ${y.han}翻`}`))),
          h('div', { class: 'mj-score' }, res.yakuman > 0 ? `${res.yakuman > 1 ? `${res.yakuman}倍` : ''}役満` : `${res.fu}符 ${res.han}翻${res.limit ? ` ${res.limit}` : ''}`),
        );
      }
      if (r.uraIndicators.length > 0 && r.winners.some((w) => w.result.yaku.some((y) => y.name === '立直' || y.name === 'ダブル立直')))
        lines.push(h('div', { class: 'mj-dora' }, '裏ドラ表示', r.uraIndicators.map((t) => mjTileEl(t, ' sm'))));
    } else {
      lines.push(h('div', { class: 'mj-win-title' }, r.reason ?? '流局'));
      if (r.kind === 'draw') lines.push(h('div', null, r.tenpai.length > 0 ? `テンパイ: ${r.tenpai.map(name).join('・')}` : '全員ノーテン'));
    }
    lines.push(
      h(
        'div',
        { class: 'mj-deltas' },
        [0, 1, 2, 3].map((k) => {
          const i = (base + k) % 4;
          const d = r.deltas[i] ?? 0;
          return h('span', { class: d > 0 ? 'plus' : d < 0 ? 'minus' : '' }, `${name(i)} ${d > 0 ? '+' : ''}${d.toLocaleString('ja-JP')}`);
        }),
      ),
    );
    return h('div', { class: 'mj-result', 'data-mj-result': r.kind }, lines);
  }

  private finalBox(v: MjView, mine: number): HTMLElement {
    const f = v.final!;
    return h(
      'div',
      { class: 'mj-result mj-final', 'data-mj-final': '' },
      h('div', { class: 'mj-win-title' }, v.phase === 'ended' ? '終局（精算しています…）' : '終局'),
      h(
        'table',
        { class: 'mj-final-table' },
        h('tr', null, h('th', null, '順位'), h('th', null, '名前'), h('th', null, '点'), h('th', null, 'ウマ・オカ込み'), h('th', null, '円')),
        f.map((x) =>
          h(
            'tr',
            { class: x.pid === this.myId ? 'mine' : '' },
            h('td', null, `${x.rank}位`),
            h('td', null, x.name),
            h('td', null, x.points.toLocaleString('ja-JP')),
            h('td', null, `${x.score > 0 ? '+' : ''}${x.score}`),
            h('td', { class: x.yen > 0 ? 'plus' : x.yen < 0 ? 'minus' : '' }, `${x.yen > 0 ? '+' : ''}${yenStr(x.yen)}`),
          ),
        ),
      ),
      v.log.length > 0 && v.phase === 'waiting' ? h('div', { class: 'bj-log', 'data-mj-settle': '' }, v.log.map((l) => h('div', null, l))) : null,
      v.phase === 'waiting' && mine < 0 && v.seats.filter((s) => s).length < 4
        ? h('div', { class: 'bj-act-row' }, h('button', { class: 'btn primary', 'data-mj-again': '', onclick: () => this.ops.sit() }, 'もう一局（預かり金 ¥100,000）'), h('button', { class: 'btn', onclick: () => this.ops.close() }, '閉じる'))
        : null,
    );
  }
}
