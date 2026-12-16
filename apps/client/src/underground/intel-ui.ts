// VIP の探偵の交渉画面（統合修正 v2.0 PHASE 5: VIP-001〜003）。VIP の客に紛れた探偵に話しかけると開く。
//   依頼する: 調べる会社と精度（LEVEL 1〜4。料金と、わかることを並べる）を選び、確かめてから頼む → 調査中の演出 → 報告書
//   報告書: 頼んだ報告（新しい 10 件）。精度（LEVEL）と鮮度（調べてからの時間・相手がその後に進んだ営業日）を別に出す
//   店の秘匿: 自社の店ごとに日数（1〜90）を選んで払う。秘匿中は残りと期限を出し、払い足して延ばせる
// お金・報告・秘匿はサーバー（市場）が決める。画面は頼むだけ（同じ依頼は rid で一度だけ）
import {
  INTEL_LEVEL_INFO,
  INTEL_LEVELS,
  type HideContract,
  type IntelLevel,
  type IntelOp,
  type IntelRange,
  type IntelReportView,
  type IntelView,
  type UgServerMsg,
} from '@jiro/core';
import { confirmDialog, h, replace, toast, yenStr } from '../ui/dom';
import { yenShort } from './casino-ui';

type Res = Extract<UgServerMsg, { t: 'res' }>;

export interface IntelUiOps {
  send(op: IntelOp): Promise<Res>;
  /** 効果音（開く・払う・書類） */
  sfx(kind: 'open' | 'cash' | 'paper'): void;
}

type Tab = 'ask' | 'reports' | 'hide';

const DAY = 86_400_000;

/** 探偵のせりふ（開いたとき。毎回ひとつ） */
const GREET = [
  '……おや、あなたも“情報”をお探しで？ 私は霧島。ここでは ただの客ですがね。',
  '霧島です。ライバルの懐具合、店の在りか――金さえ積めば、どこまでも調べますよ。',
  'お静かに。ここで私に話しかける方は、たいてい知りたいことがある。',
];

function whenStr(t: number): string {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 経った時間（「3時間前」など） */
export function ageStr(ms: number): string {
  if (ms < 3_600_000) return `${Math.max(1, Math.floor(ms / 60_000))}分前`;
  if (ms < DAY) return `${Math.floor(ms / 3_600_000)}時間前`;
  return `${Math.floor(ms / DAY)}日前`;
}

/** 残りの時間（「あと2日5時間」など） */
export function leftStr(ms: number): string {
  if (ms <= 0) return '終わりました';
  const d = Math.floor(ms / DAY);
  const hr = Math.floor((ms % DAY) / 3_600_000);
  if (d > 0) return `あと${d}日${hr > 0 ? `${hr}時間` : ''}`;
  if (hr > 0) return `あと${hr}時間`;
  return `あと${Math.max(1, Math.ceil(ms / 60_000))}分`;
}

/** 金額の幅（正確なら 1 つの額） */
export function rangeYen(r: IntelRange): string {
  const [lo, hi] = r;
  if (lo === hi) return yenStr(lo);
  return `${yenShort(lo)} 〜 ${yenShort(hi)}`;
}

/** 数の幅 */
export function rangeNum(r: IntelRange, unit: string): string {
  const [lo, hi] = r;
  if (lo === hi) return `${lo.toLocaleString('ja-JP')}${unit}`;
  if (hi >= 9999) return `${lo.toLocaleString('ja-JP')}${unit}以上`;
  return `${lo.toLocaleString('ja-JP')}〜${hi.toLocaleString('ja-JP')}${unit}`;
}

export class IntelUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private moneyEl: HTMLElement;
  private tabsEl: HTMLElement;
  private tab: Tab = 'ask';
  private view: IntelView | null = null;
  /** 画面を受け取った端末の時刻（サーバーの now との差で経過を出す） */
  private gotAt = 0;
  private target = '';
  private level: IntelLevel = 1;
  private openReport: string | null = null;
  private busy = false;
  private hideDays: Record<string, number> = {};

  constructor(
    private root: HTMLElement,
    private ops: IntelUiOps,
    private onClose: () => void,
  ) {
    this.moneyEl = h('span', { class: 'ug-shop-money' });
    this.tabsEl = h('div', { class: 'intel-tabs', role: 'tablist' });
    this.body = h('div', { class: 'intel-body' });
    const greet = GREET[Math.floor(Math.random() * GREET.length)]!;
    this.el = h(
      'div',
      { class: 'modal-overlay ug-shop-overlay', 'data-ug-intel': '' },
      h(
        'div',
        { class: 'modal ug-shop intel' },
        h(
          'div',
          { class: 'ug-shop-head intel-head' },
          h('div', { class: 'intel-portrait', 'aria-hidden': 'true' }, '🕵️'),
          h('div', { class: 'intel-who' }, h('h3', null, '探偵 霧島'), h('small', null, 'VIP の客に紛れた私立探偵')),
          this.moneyEl,
          h('button', { class: 'btn ghost', 'data-intel-close': '', onclick: () => this.close() }, '閉じる'),
        ),
        h('p', { class: 'note intel-greet' }, `霧島「${greet}」`),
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

  /** 開いたあと: 今の様子をもらう */
  async load(): Promise<void> {
    const r = await this.ops.send({ k: 'view' });
    if (!r.ok || !r.intel) {
      toast(this.root, r.reason ?? '探偵と話せませんでした', 'warn', 3500);
      this.close();
      return;
    }
    this.setView(r.intel);
  }

  private setView(v: IntelView): void {
    this.view = v;
    this.gotAt = Date.now();
    if (!v.targets.some((t) => t.id === this.target)) this.target = v.targets[0]?.id ?? '';
    this.render();
  }

  /** サーバーの今の時刻（受け取ってからの経過を足す） */
  private now(): number {
    return (this.view?.now ?? Date.now()) + (Date.now() - this.gotAt);
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    this.moneyEl.textContent = `所持金 ${yenStr(v.money)}`;
    const tab = (id: Tab, label: string) =>
      h('button', { class: `intel-tab${this.tab === id ? ' on' : ''}`, role: 'tab', 'aria-selected': this.tab === id ? 'true' : 'false', 'data-intel-tab': id, onclick: () => this.go(id) }, label);
    replace(this.tabsEl, [tab('ask', '🔍 依頼する'), tab('reports', `📁 報告書（${v.reports.length}）`), tab('hide', '🕶 店の秘匿')]);
    if (this.tab === 'reports' && this.openReport) {
      const rep = v.reports.find((x) => x.id === this.openReport);
      if (rep) {
        replace(this.body, this.reportDetail(rep));
        return;
      }
      this.openReport = null;
    }
    replace(this.body, this.tab === 'ask' ? this.askView(v) : this.tab === 'reports' ? this.reportList(v) : this.hideView(v));
  }

  private go(t: Tab): void {
    this.tab = t;
    this.openReport = null;
    this.render();
  }

  // ───────────── 依頼する ─────────────

  private askView(v: IntelView): HTMLElement[] {
    if (v.targets.length === 0) return [h('p', { class: 'note' }, '霧島「この市場には、調べる相手がいないようだ」')];
    const sel = h(
      'select',
      { class: 'intel-target', 'data-intel-target': '', onchange: (ev: Event) => (this.target = (ev.target as HTMLSelectElement).value) },
      v.targets.map((t) => h('option', { value: t.id, selected: t.id === this.target }, `${t.name}${t.ai ? '（AI）' : ''}`)),
    );
    // レベルのカードには額を出さない（オーナーの判断 2026-12-16。料金は頼むボタンと確認の画面で分かる）
    const cards = INTEL_LEVELS.map((lv) => {
      const info = INTEL_LEVEL_INFO[lv];
      const fee = v.fees[lv - 1] ?? 0;
      const short = v.money < fee;
      return h(
        'button',
        {
          class: `intel-level${this.level === lv ? ' on' : ''}`,
          'data-intel-level': String(lv),
          'data-grade': String(lv),
          disabled: short,
          title: short ? 'お金が足りません' : '',
          onclick: () => {
            this.level = lv;
            this.render();
          },
        },
        h('span', { class: 'intel-level-head' }, h('b', null, `LEVEL ${lv}`), h('span', { class: 'intel-grade' }, `精度 ${info.grade}・${info.name}`)),
        h('small', null, info.brief),
      );
    });
    const fee = v.fees[this.level - 1] ?? 0;
    return [
      h('label', { class: 'intel-field' }, h('span', null, '調べる会社'), sel),
      h('div', { class: 'intel-levels' }, cards),
      h(
        'div',
        { class: 'intel-actions' },
        h('small', { class: 'note' }, '結果は調べた時点の情報です。時間がたつと古くなります。秘匿中の店は LEVEL 4 でだけ「秘匿中」と分かります。LEVEL 3・4 で店ごとに分かった店は、緑色の魔人に工作を頼めます（報告が残っている間）。'),
        h('button', { class: 'btn primary', 'data-intel-probe': '', disabled: v.money < fee || this.busy, onclick: () => void this.probe() }, `${yenShort(fee)}で頼む`),
      ),
    ];
  }

  private async probe(): Promise<void> {
    const v = this.view;
    if (!v || this.busy) return;
    const t = v.targets.find((x) => x.id === this.target);
    if (!t) return;
    const lv = this.level;
    const fee = v.fees[lv - 1] ?? 0;
    const ok = await confirmDialog(
      this.root,
      '探偵に調査を頼む',
      `${t.name}を LEVEL ${lv}（精度 ${INTEL_LEVEL_INFO[lv].grade}・${INTEL_LEVEL_INFO[lv].name}）で調べます。料金は ${yenStr(fee)} です（返金はありません）。`,
      '頼む',
      true,
    );
    if (!ok) return;
    this.busy = true;
    const wait = this.working(`霧島「${t.name}ですね。少々お待ちを……」`);
    const [r] = await Promise.all([this.ops.send({ k: 'probe', target: t.id, level: lv }), new Promise((res) => setTimeout(res, 1400))]);
    wait.remove();
    this.busy = false;
    if (!r.ok || !r.intel) {
      toast(this.root, r.reason ?? '頼めませんでした', 'warn', 3500);
      this.render();
      return;
    }
    this.ops.sfx('paper');
    this.tab = 'reports';
    this.openReport = r.report ?? r.intel.reports[0]?.id ?? null;
    this.setView(r.intel);
    toast(this.root, r.text ?? '報告書が届きました', 'good', 2600);
  }

  /** 調査中の演出（虫めがねが動く） */
  private working(text: string): HTMLElement {
    const el = h('div', { class: 'intel-working', 'data-intel-working': '' }, h('div', { class: 'intel-glass' }, '🔍'), h('p', null, text));
    this.body.append(el);
    return el;
  }

  // ───────────── 報告書 ─────────────

  private freshness(r: IntelReportView): { stale: boolean; text: string } {
    const age = this.now() - r.at;
    const stale = age > (this.view?.staleMs ?? 3 * DAY);
    const later = r.later === null ? '（相手は市場にもういません）' : r.later > 0 ? `（その後 相手は ${r.later}営業日 進んでいます）` : '';
    return { stale, text: `${ageStr(age)}の情報${later}` };
  }

  private reportList(v: IntelView): HTMLElement[] {
    if (v.reports.length === 0) return [h('p', { class: 'note' }, '霧島「まだ報告書はありません。依頼をどうぞ」')];
    return [
      h(
        'div',
        { class: 'ug-shop-list intel-reports' },
        v.reports.map((r) => {
          const f = this.freshness(r);
          return h(
            'button',
            { class: `intel-report-row${f.stale ? ' stale' : ''}`, 'data-intel-report': r.id, onclick: () => ((this.openReport = r.id), this.render()) },
            h('span', { class: 'intel-badge', 'data-grade': String(r.level) }, `LV${r.level}`),
            h('span', { class: 'intel-report-main' }, h('b', null, r.targetName), h('small', null, `${whenStr(r.at)}・精度 ${INTEL_LEVEL_INFO[r.level].grade}・${f.text}`)),
            f.stale ? h('span', { class: 'intel-stale' }, '古い情報') : h('span', { class: 'intel-fresh' }, '新しい'),
          );
        }),
      ),
    ];
  }

  private reportDetail(r: IntelReportView): HTMLElement[] {
    const f = r.facts;
    const fr = this.freshness(r);
    const row = (k: string, val: string, key?: string) => h('div', { class: 'intel-kv', ...(key ? { 'data-intel-fact': key } : {}) }, h('span', null, k), h('b', null, val));
    const sec = (title: string, ...kids: (HTMLElement | null)[]) => h('section', { class: 'intel-sec' }, h('h4', null, title), ...kids.filter((x): x is HTMLElement => !!x));
    // 出店地域・店
    const area = f.regions
      ? row('出店している地方', f.regions.join('・') || '（なし）', 'regions')
      : f.prefs
        ? row('出店している都道府県', f.prefs.map(([p, n]) => `${p} ${n}店`).join('・') || '（なし）', 'prefs')
        : null;
    const stores = f.stores
      ? h(
          'div',
          { class: 'intel-stores', 'data-intel-fact': 'stores' },
          f.stores.map((s) =>
            h(
              'div',
              { class: `intel-store${s.hidden ? ' hidden' : ''}` },
              h('b', null, s.name ?? `${s.pref} ${s.city}`),
              h('small', null, [s.name ? `${s.pref} ${s.city}` : '', s.site, s.staff !== undefined ? `従業員 ${s.staff}人` : '', s.shelter ? '🛡 シェルターあり' : s.shelter === false ? 'シェルターなし' : ''].filter(Boolean).join('・')),
              s.hidden ? h('span', { class: 'intel-hidden-tag' }, '🕶 秘匿中') : null,
            ),
          ),
        )
      : null;
    const st = f.stock;
    const stock = [
      row('上場', st.listed ? 'している' : 'していない', 'listed'),
      st.price ? row('株価（最後の値段）', rangeYen(st.price)) : null,
      st.cap ? row('時価総額', rangeYen(st.cap)) : null,
      st.top && st.top.length > 0 ? row('大株主', st.top.map(([n, p]) => `${n} ${p}%`).join('・')) : null,
      st.holds && st.holds.length > 0 ? row('持っている他社株', st.holds.map(([n, s, p]) => `${n}${s > 0 ? ` ${s.toLocaleString('ja-JP')}株` : ''} ${p}%`).join('・')) : null,
    ];
    return [
      h(
        'div',
        { class: 'intel-detail-head' },
        h('button', { class: 'btn ghost mini', 'data-intel-back': '', onclick: () => ((this.openReport = null), this.render()) }, '← 一覧'),
        h('h4', null, `${r.targetName} の調査報告`),
        h('span', { class: 'intel-badge', 'data-grade': String(r.level) }, `LEVEL ${r.level}・精度 ${INTEL_LEVEL_INFO[r.level].grade}`),
      ),
      h('div', { class: `intel-stamp${fr.stale ? ' stale' : ''}`, 'data-intel-stamp': '' }, `調査時点 ${whenStr(r.at)}（相手の ${r.day}日目）・${fr.text}${fr.stale ? '　⚠ 古い情報です' : ''}`),
      h(
        'div',
        { class: 'intel-paper', 'data-intel-detail': r.id },
        sec('🏪 店舗', row('店の数', rangeNum(f.storeCount, '店'), 'storeCount'), f.hiddenCount ? row('うち秘匿中', `${f.hiddenCount}店`, 'hiddenCount') : null, area, stores),
        sec('💰 お金', row('所持金', rangeYen(f.money), 'money'), row('総資産', rangeYen(f.assets), 'assets'), f.netAssets ? row('純資産', rangeYen(f.netAssets), 'netAssets') : null),
        sec(f.salesDays > 0 ? `📈 経営（直近${f.salesDays}日）` : '📈 経営（確定した日はまだない）', row('純売上', rangeYen(f.sales), 'sales'), row('営業利益', rangeYen(f.profit), 'profit')),
        sec('👥 従業員', row('従業員の数', rangeNum(f.staff, '人'), 'staff')),
        sec('📊 株式', ...stock),
      ),
    ];
  }

  // ───────────── 店の秘匿 ─────────────

  private hideView(v: IntelView): HTMLElement[] {
    const now = this.now();
    const rows = v.stores.map((s) => {
      const left = s.hideEnd !== null ? s.hideEnd - now : 0;
      const hidden = s.hideEnd !== null && left > 0;
      const maxDays = hidden ? Math.max(0, v.hideMaxDays - Math.ceil(left / DAY)) : v.hideMaxDays;
      const days = Math.min(Math.max(1, this.hideDays[s.id] ?? Math.min(7, maxDays || 1)), Math.max(1, maxDays));
      // 出している日数を頼む日数にする（延ばせる日数で切ったときも、そのまま頼めるように）
      this.hideDays[s.id] = days;
      const price = h('b', { class: 'intel-hide-price' }, yenShort(days * v.hidePerDay));
      const out = h('output', { class: 'intel-days-out' }, `${days}日`);
      const input = h('input', {
        type: 'range',
        min: '1',
        max: String(Math.max(1, maxDays)),
        value: String(days),
        disabled: maxDays < 1,
        'data-intel-days': s.id,
        oninput: (ev: Event) => {
          const n = Number((ev.target as HTMLInputElement).value) || 1;
          this.hideDays[s.id] = n;
          out.textContent = `${n}日`;
          price.textContent = yenShort(n * v.hidePerDay);
        },
      }) as HTMLInputElement;
      return h(
        'div',
        { class: `ug-shop-row intel-hide-row${hidden ? ' on' : ''}`, 'data-intel-store': s.id },
        h('span', { class: 'ug-shop-icon' }, hidden ? '🕶' : '🏪'),
        h(
          'div',
          { class: 'ug-shop-main' },
          h('b', null, s.name),
          h('small', null, s.area),
          h('small', { class: hidden ? 'intel-hide-on' : 'intel-hide-off', 'data-intel-hide-state': s.id }, hidden ? `秘匿中・${leftStr(left)}（${whenStr(s.hideEnd!)} まで）` : '公開中'),
        ),
        h(
          'div',
          { class: 'ug-shop-buy intel-hide-buy' },
          h('div', { class: 'intel-days' }, input, out),
          price,
          h(
            'button',
            { class: 'mini danger', 'data-intel-hide': s.id, disabled: maxDays < 1 || this.busy, title: maxDays < 1 ? `残りは${v.hideMaxDays}日までです` : '', onclick: () => void this.hide(s.id, s.name, hidden) },
            hidden ? '延ばす' : '秘匿する',
          ),
        ),
      );
    });
    const hist = v.hides.slice(0, 8).map((c) => this.contractRow(c, now));
    return [
      h('p', { class: 'note intel-hide-note' }, `1店 × 1日 ${yenShort(v.hidePerDay)}（1〜${v.hideMaxDays}日）。秘匿中の店は、ほかの会社の画面（店の数・本店の地域・日ごとの店の数）と探偵の調査（LEVEL 1〜3）に出ません。LEVEL 4 の調査では「秘匿中」と分かります。営業・売上・ミサイルの着弾は変わりません。`),
      h('div', { class: 'ug-shop-list intel-hide-list' }, rows),
      ...(hist.length > 0 ? [h('h4', { class: 'intel-hist-title' }, '契約の記録'), h('div', { class: 'intel-hist' }, hist)] : []),
    ];
  }

  private contractRow(c: HideContract, now: number): HTMLElement {
    const state = c.status === 'closed' ? '終了（閉店）' : c.endAt > now && c.status === 'active' ? '秘匿中' : '期限切れ';
    return h(
      'div',
      { class: 'intel-hist-row', 'data-intel-contract': c.id },
      h('b', null, c.storeName),
      h('small', null, `${whenStr(c.startAt)} 〜 ${whenStr(c.endAt)}（${c.days}日・${yenShort(c.paid)}）`),
      h('span', { class: `intel-hist-state ${state === '秘匿中' ? 'on' : ''}` }, state),
    );
  }

  private async hide(storeId: string, name: string, extend: boolean): Promise<void> {
    const v = this.view;
    if (!v || this.busy) return;
    const days = Math.max(1, Math.min(v.hideMaxDays, Math.round(this.hideDays[storeId] ?? 7)));
    const fee = days * v.hidePerDay;
    const ok = await confirmDialog(
      this.root,
      extend ? '秘匿を延ばす' : '店を秘匿する',
      `${name}を${extend ? `さらに ${days}日 秘匿します` : ` ${days}日 秘匿します（払うとすぐ始まります）`}。料金は ${yenStr(fee)} です（返金はありません）。`,
      extend ? '延ばす' : '秘匿する',
      true,
    );
    if (!ok) return;
    this.busy = true;
    const r = await this.ops.send({ k: 'hide', store: storeId, days });
    this.busy = false;
    if (!r.ok || !r.intel) {
      toast(this.root, r.reason ?? '秘匿できませんでした', 'warn', 3500);
      this.render();
      return;
    }
    this.ops.sfx('cash');
    this.setView(r.intel);
    toast(this.root, `霧島「承知しました。${r.text ?? ''}」`, 'good', 3000);
  }
}
