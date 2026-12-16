// VIP の緑色の魔人の依頼画面（統合修正 v2.0 PHASE 6: VIP-005・006）。VIP の部屋の北東の角に立つローブ姿の客に話しかけると開く。
//   依頼する: 標的の会社 → 店（秘匿中の店は出ない）→ 工作（営業妨害・強盗・店舗破壊）→ 料金（最低額の 1〜10 倍。成功率 30〜85%）→ 確かめて頼む
//   依頼の記録: 実行待ち（相手の次の営業日）・成功（奪った額・けが人など）・失敗・取り消し（店や会社がなくなった。料金は返す）
// お金・成功・実行はサーバー（市場）が決める。画面は頼むだけ（同じ依頼は rid で一度だけ払う）。相手には依頼者は伝わらない
import { SABOTAGE, SABOTAGE_INFO, SABOTAGE_LEVELS, sabotageFee, sabotageRate, type SabotageJobView, type SabotageLevel, type SabotageOp, type SabotageView, type UgServerMsg } from '@jiro/core';
import { confirmDialog, h, replace, toast, yenStr } from '../ui/dom';
import { demonPortrait } from '../ui/demon-portrait';
import { yenShort } from './casino-ui';
import { ageStr } from './intel-ui';

type Res = Extract<UgServerMsg, { t: 'res' }>;

export interface SabotageUiOps {
  send(op: SabotageOp): Promise<Res>;
  /** 効果音（開く・払う・笑う） */
  sfx(kind: 'open' | 'cash' | 'laugh'): void;
}

type Tab = 'ask' | 'jobs';

/** 魔人のせりふ（開いたとき。毎回ひとつ） */
const GREET = [
  'ククク……金の匂いがするな。どこの店を泣かせたい？',
  '我は緑色の魔人。払う金が多いほど、我の仕事は確かになるぞ。',
  '名は聞かぬ。相手にも明かさぬ。ただ、払った金は返さぬ。',
];

const BUSY_TEXT: Record<'pending' | 'cool' | 'wreck', string> = {
  pending: '実行待ち',
  cool: '警戒中',
  wreck: '壊れて休業中',
};

export class SabotageUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private moneyEl: HTMLElement;
  private tabsEl: HTMLElement;
  private tab: Tab = 'ask';
  private view: SabotageView | null = null;
  private gotAt = 0;
  private target = '';
  private store = '';
  private level: SabotageLevel = 1;
  private mult = 1;
  private busy = false;

  constructor(
    private root: HTMLElement,
    private ops: SabotageUiOps,
    private onClose: () => void,
  ) {
    this.moneyEl = h('span', { class: 'ug-shop-money' });
    this.tabsEl = h('div', { class: 'intel-tabs sab-tabs', role: 'tablist' });
    this.body = h('div', { class: 'intel-body sab-body' });
    const greet = GREET[Math.floor(Math.random() * GREET.length)]!;
    this.el = h(
      'div',
      { class: 'modal-overlay ug-shop-overlay', 'data-ug-sabotage': '' },
      h(
        'div',
        { class: 'modal ug-shop intel sab' },
        h(
          'div',
          { class: 'ug-shop-head intel-head' },
          h('div', { class: 'intel-portrait sab-portrait' }, demonPortrait({ hood: true, size: 46 })),
          h('div', { class: 'intel-who' }, h('h3', null, '緑色の魔人'), h('small', null, 'VIP の片隅に立つローブの客')),
          this.moneyEl,
          h('button', { class: 'btn ghost', 'data-sab-close': '', onclick: () => this.close() }, '閉じる'),
        ),
        h('p', { class: 'note intel-greet sab-greet' }, `魔人「${greet}」`),
        this.tabsEl,
        this.body,
      ),
    );
    this.body.replaceChildren(h('p', { class: 'note' }, '……'));
  }

  close(): void {
    this.el.remove();
    this.onClose();
  }

  async load(): Promise<void> {
    const r = await this.ops.send({ k: 'view' });
    if (!r.ok || !r.sabotage) {
      toast(this.root, r.reason ?? '魔人と話せませんでした', 'warn', 3500);
      this.close();
      return;
    }
    this.setView(r.sabotage);
  }

  private setView(v: SabotageView): void {
    this.view = v;
    this.gotAt = Date.now();
    const t = v.targets.find((x) => x.id === this.target) ?? v.targets.find((x) => x.stores.some((s) => !s.busy)) ?? v.targets[0];
    this.target = t?.id ?? '';
    this.pickStore();
    this.render();
  }

  /** 選んでいる会社の、頼める店を選び直す（今の店が頼めなくなったら） */
  private pickStore(): void {
    const t = this.view?.targets.find((x) => x.id === this.target);
    const cur = t?.stores.find((s) => s.token === this.store);
    if (cur && !cur.busy) return;
    this.store = t?.stores.find((s) => !s.busy)?.token ?? '';
  }

  private now(): number {
    return (this.view?.now ?? Date.now()) + (Date.now() - this.gotAt);
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    this.moneyEl.textContent = `所持金 ${yenStr(v.money)}`;
    const tab = (id: Tab, label: string) =>
      h('button', { class: `intel-tab${this.tab === id ? ' on' : ''}`, role: 'tab', 'aria-selected': this.tab === id ? 'true' : 'false', 'data-sab-tab': id, onclick: () => ((this.tab = id), this.render()) }, label);
    const waiting = v.jobs.filter((j) => j.status === 'pending').length;
    replace(this.tabsEl, [tab('ask', '😈 依頼する'), tab('jobs', `📜 依頼の記録（${v.jobs.length}${waiting > 0 ? `・待ち ${waiting}` : ''}）`)]);
    replace(this.body, this.tab === 'ask' ? this.askView(v) : this.jobsView(v));
  }

  // ───────────── 依頼する ─────────────

  private askView(v: SabotageView): HTMLElement[] {
    if (v.targets.length === 0) return [h('p', { class: 'note' }, '魔人「この市場には、狙う相手がおらぬようだ」')];
    const t = v.targets.find((x) => x.id === this.target) ?? v.targets[0]!;
    const sel = h(
      'select',
      {
        class: 'intel-target',
        'data-sab-target': '',
        onchange: (ev: Event) => {
          this.target = (ev.target as HTMLSelectElement).value;
          this.store = '';
          this.pickStore();
          this.render();
        },
      },
      v.targets.map((x) => h('option', { value: x.id, selected: x.id === t.id }, `${x.name}${x.ai ? '（AI）' : ''}${x.stores.length === 0 ? '（狙える店なし）' : ''}`)),
    );
    const stores =
      t.stores.length === 0
        ? h(
            'div',
            { class: 'sab-nostore', 'data-sab-nostore': '' },
            h('p', { class: 'note' }, '魔人「この会社の店は、まだ分からぬ。探偵に店ごとに調べさせてから来い」'),
            h('small', { class: 'note' }, '探偵の LEVEL 3・4 の報告に載った店だけ頼めます（報告は新しい10件まで。報告のあとに出した店・閉めた店・秘匿中の店は選べません）。'),
          )
        : h(
            'div',
            { class: 'sab-stores' },
            t.stores.map((s) =>
              h(
                'button',
                {
                  class: `sab-store${this.store === s.token ? ' on' : ''}${s.busy ? ' busy' : ''}`,
                  'data-sab-store': s.token,
                  disabled: !!s.busy,
                  onclick: () => ((this.store = s.token), this.render()),
                },
                h('b', null, `🏪 ${s.label}`),
                s.place ? h('small', { class: 'sab-place' }, s.place) : null,
                s.busy ? h('small', { class: 'sab-busy' }, `${BUSY_TEXT[s.busy]}${s.busy === 'cool' && s.days ? `（あと${s.days}営業日）` : ''}`) : h('small', null, '狙える'),
              ),
            ),
          );
    // レベルのカードには額を出さない（オーナーの判断 2026-12-16。料金は下の「払う額」・頼むボタン・確認の画面で分かる）
    const cards = SABOTAGE_LEVELS.map((lv) => {
      const info = SABOTAGE_INFO[lv];
      return h(
        'button',
        {
          class: `intel-level sab-level${this.level === lv ? ' on' : ''}`,
          'data-sab-level': String(lv),
          'data-grade': String(lv),
          onclick: () => ((this.level = lv), this.render()),
        },
        h('span', { class: 'intel-level-head' }, h('b', null, `${info.icon} ${info.name}`), h('span', { class: 'intel-grade' }, `LEVEL ${lv}`)),
        h('small', null, info.brief),
      );
    });
    const fee = sabotageFee(this.level, this.mult);
    const rate = sabotageRate(this.mult);
    const feeOut = h('b', { class: 'sab-fee', 'data-sab-fee': '' }, yenShort(fee));
    const rateOut = h('b', { class: 'sab-rate', 'data-sab-rate': '' }, `${Math.round(rate * 100)}%`);
    const meter = h('span', { class: 'sab-meter' }, h('i', { style: `width:${Math.round(rate * 100)}%` }));
    const go = h(
      'button',
      { class: 'btn primary sab-go', 'data-sab-order': '', disabled: !this.store || v.money < fee || this.busy, onclick: () => void this.order() },
      v.money < fee ? 'お金が足りません' : `${yenShort(fee)}で頼む`,
    ) as HTMLButtonElement;
    const slider = h('input', {
      type: 'range',
      min: '1',
      max: String(v.maxMult),
      step: '1',
      value: String(this.mult),
      'data-sab-mult': '',
      oninput: (ev: Event) => {
        this.mult = Math.max(1, Math.min(v.maxMult, Number((ev.target as HTMLInputElement).value) || 1));
        const f = sabotageFee(this.level, this.mult);
        const r = sabotageRate(this.mult);
        feeOut.textContent = yenShort(f);
        rateOut.textContent = `${Math.round(r * 100)}%`;
        (meter.firstChild as HTMLElement).style.width = `${Math.round(r * 100)}%`;
        go.disabled = !this.store || v.money < f || this.busy;
        go.textContent = v.money < f ? 'お金が足りません' : `${yenShort(f)}で頼む`;
      },
    });
    return [
      h('label', { class: 'intel-field' }, h('span', null, '標的の会社'), sel),
      stores,
      h('div', { class: 'intel-levels sab-levels' }, cards),
      h(
        'div',
        { class: 'sab-pay' },
        h('div', { class: 'sab-pay-row' }, h('span', null, '払う額'), slider, feeOut),
        h('div', { class: 'sab-pay-row' }, h('span', null, '成功率'), meter, rateOut),
      ),
      h(
        'div',
        { class: 'intel-actions' },
        h(
          'small',
          { class: 'note' },
          `相手の次の営業日に実行します。成功しても失敗しても料金は返りません。相手には「緑色の魔人による工作」とだけ伝わり、あなたの名前は出ません。1店に実行待ちは1件まで、実行のあと${v.cooldownDays}営業日は警戒されて頼めません。`,
        ),
        go,
      ),
    ];
  }

  private async order(): Promise<void> {
    const v = this.view;
    if (!v || this.busy) return;
    const t = v.targets.find((x) => x.id === this.target);
    const st = t?.stores.find((s) => s.token === this.store);
    if (!t || !st) return;
    const lv = this.level;
    const info = SABOTAGE_INFO[lv];
    const fee = sabotageFee(lv, this.mult);
    const rate = sabotageRate(this.mult);
    const ok = await confirmDialog(
      this.root,
      '緑色の魔人に工作を頼む',
      `${t.name}の${st.label}に「${info.icon}${info.name}」を頼みます。料金は ${yenStr(fee)}・成功率 ${Math.round(rate * 100)}% です（成功しても失敗しても返金はありません）。`,
      '頼む',
      true,
    );
    if (!ok) return;
    this.busy = true;
    const wait = this.working(`魔人「${t.name}の${st.label}か……ククク、引き受けた」`);
    this.ops.sfx('laugh');
    const [r] = await Promise.all([this.ops.send({ k: 'order', target: t.id, store: st.token, level: lv, mult: this.mult }), new Promise((res) => setTimeout(res, 1500))]);
    wait.remove();
    this.busy = false;
    if (!r.ok || !r.sabotage) {
      if (r.sabotage) this.setView(r.sabotage);
      else this.render();
      toast(this.root, r.reason ?? '頼めませんでした', 'warn', 3800);
      return;
    }
    this.ops.sfx('cash');
    this.tab = 'jobs';
    this.setView(r.sabotage);
    toast(this.root, r.text ?? '緑色の魔人が引き受けました', 'good', 3600);
  }

  /** 頼んだときの演出（魔人の顔が笑って揺れる） */
  private working(text: string): HTMLElement {
    const el = h('div', { class: 'intel-working sab-working', 'data-sab-working': '' }, h('div', { class: 'sab-laugh' }, demonPortrait({ hood: false, size: 84, mood: 'grin' })), h('p', null, text));
    this.body.append(el);
    return el;
  }

  // ───────────── 依頼の記録 ─────────────

  private jobsView(v: SabotageView): HTMLElement[] {
    if (v.jobs.length === 0) return [h('p', { class: 'note' }, '魔人「まだ何も頼まれておらぬ」')];
    const now = this.now();
    return [h('div', { class: 'ug-shop-list sab-jobs' }, v.jobs.map((j) => this.jobRow(j, now)))];
  }

  private jobRow(j: SabotageJobView, now: number): HTMLElement {
    const info = SABOTAGE_INFO[j.level];
    let state: string;
    let cls: string;
    if (j.status === 'pending') {
      state = j.daysLeft && j.daysLeft > 0 ? `実行待ち（相手の${j.daysLeft}営業日あと）` : '実行待ち（相手の次の営業日）';
      cls = 'wait';
    } else if (j.status === 'void') {
      state = '取り消し（店か会社がなくなった。料金は返しました）';
      cls = 'void';
    } else if (j.success) {
      const parts: string[] = [];
      if (j.level === 1) parts.push(`${SABOTAGE.harass.days}営業日のあいだ来客 −${Math.round((1 - SABOTAGE.harass.mult) * 100)}%`);
      if (j.robbed !== undefined) parts.push(j.robbed > 0 ? `${yenStr(j.robbed)}を奪って会社に入れた` : '奪えるお金がなかった');
      if (j.injured !== undefined) parts.push(`従業員 ${j.injured}人 がけが`);
      if (j.rebuild !== undefined) parts.push(`再建費 ${yenShort(j.rebuild)}の店に`);
      state = `成功${parts.length > 0 ? `・${parts.join('・')}` : ''}`;
      cls = 'ok';
    } else {
      state = '失敗（追い返された）';
      cls = 'ng';
    }
    return h(
      'div',
      { class: `sab-job ${cls}`, 'data-sab-job': j.id, 'data-sab-status': j.status, ...(j.status === 'done' ? { 'data-sab-success': j.success ? '1' : '0' } : {}) },
      h('span', { class: 'sab-job-icon' }, info.icon),
      h(
        'div',
        { class: 'sab-job-main' },
        h('b', null, `${j.targetName}の${j.storeLabel}・${info.name}`),
        h('small', null, `${ageStr(Math.max(0, now - j.orderedAt))}・${yenShort(j.fee)}・成功率 ${Math.round(j.rate * 100)}%`),
        h('small', { class: `sab-job-state ${cls}` }, state),
      ),
    );
  }
}
