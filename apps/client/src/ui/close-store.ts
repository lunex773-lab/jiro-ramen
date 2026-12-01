// 店を閉める（じろ8。オーナーの判断: 黒字化できない店を潰せる。従業員は異動か解雇・設備は倉庫へか売る・在庫は捨てる）。
// 経営メニューの「会社」と共通市場の画面の店のカードから開く。最近の利益を見せ、従業員ごとの行き先と設備の扱いを選んでから閉める。
import { closeStoreEstimate, closeStoreProblem, storeDisplayName, storeReport, type CloseStorePlan, type GameState, type StoreEntry } from '@jiro/core';
import { h, yenStr } from './dom';

/** 直近7日の店の営業利益の合計と、日報のあった日数 */
function recentProfit(s: GameState, entry: StoreEntry): { sum: number; days: number } {
  let sum = 0;
  let days = 0;
  for (let d = s.day; d > s.day - 7 && d > 0; d--) {
    const r = storeReport(s, entry, d);
    if (!r) continue;
    sum += r.operatingProfit;
    days += 1;
  }
  return { sum, days };
}

/** 閉める店の決め方を選ぶダイアログ（閉めると決めたら決め方、やめたら null） */
export function closeStoreDialog(root: HTMLElement, s: GameState, entry: StoreEntry): Promise<CloseStorePlan | null> {
  return new Promise((resolve) => {
    const est = closeStoreEstimate(s, entry.id);
    const name = storeDisplayName(s, entry);
    const others = s.company.stores.filter((x) => x.id !== entry.id);
    const active = entry.id === s.company.activeStoreId;
    const plan: CloseStorePlan = { staff: {}, equipment: 'warehouse', ...(active && others[0] ? { moveTo: others[0].id } : {}) };
    const target = others.find((x) => x.id === s.company.activeStoreId) ?? others[0];
    for (const p of est?.staff ?? []) plan.staff![p.id] = p.full && target ? target.id : 'fire';
    const close = (v: CloseStorePlan | null) => {
      overlay.remove();
      resolve(v);
    };
    const prof = recentProfit(s, entry);
    const problemEl = h('p', { class: 'note bad', 'data-close-problem': '' });
    const okBtn = h('button', { class: 'btn danger', 'data-close-ok': '' }, 'この店を閉める');
    const refresh = () => {
      const p = closeStoreProblem(s, entry.id, plan);
      problemEl.textContent = p ?? '';
      okBtn.disabled = !!p;
    };
    okBtn.onclick = () => close(plan);
    const staffRows = (est?.staff ?? []).map((p) =>
      h(
        'div',
        { class: 'kv' },
        h('span', null, `${p.name}（${p.full ? '社員' : 'アルバイト'}）`),
        h(
          'select',
          {
            'data-close-staff': p.id,
            onchange: (ev: Event) => {
              plan.staff![p.id] = (ev.target as HTMLSelectElement).value;
              refresh();
            },
          },
          others.map((o) => h('option', { value: o.id, selected: plan.staff![p.id] === o.id }, `${storeDisplayName(s, o)}へ異動`)),
          h('option', { value: 'fire', selected: plan.staff![p.id] === 'fire' }, `解雇（解雇手当 ${yenStr(p.severance)}）`),
        ),
      ),
    );
    const overlay = h(
      'div',
      { class: 'modal-overlay' },
      h(
        'div',
        { class: 'modal close-store', 'data-close-store': entry.id },
        h('h3', null, `🏚 ${name}を閉める`),
        h(
          'p',
          { class: 'modal-body' },
          `店を閉めると元に戻せません。従業員の行き先と設備の扱いを選んでください。在庫と届く予定の荷物（${yenStr(est?.stockValue ?? 0)}分）は捨てます。店の周りの施設は取り壊します（お金は戻りません）。`,
        ),
        h('div', { class: 'kv' }, h('span', null, `直近${prof.days}日の営業利益`), h('b', { class: prof.sum < 0 ? 'bad' : '' }, yenStr(prof.sum))),
        active
          ? h(
              'div',
              { class: 'kv' },
              h('span', null, '次に入る店（今いる店を閉めるので）'),
              h(
                'select',
                {
                  'data-close-moveto': '',
                  onchange: (ev: Event) => {
                    plan.moveTo = (ev.target as HTMLSelectElement).value;
                    refresh();
                  },
                },
                others.map((o) => h('option', { value: o.id, selected: plan.moveTo === o.id }, storeDisplayName(s, o))),
              ),
            )
          : null,
        h('h4', null, '従業員'),
        staffRows.length > 0 ? staffRows : h('p', { class: 'note' }, '従業員はいません'),
        h('h4', null, `設備（${est?.equipmentCount ?? 0}台）`),
        h(
          'div',
          { class: 'kv' },
          h('span', null, '設備の扱い'),
          h(
            'select',
            {
              'data-close-equipment': '',
              onchange: (ev: Event) => {
                plan.equipment = (ev.target as HTMLSelectElement).value === 'sell' ? 'sell' : 'warehouse';
              },
            },
            h('option', { value: 'warehouse', selected: true }, '会社の倉庫へ移す（ほかの店で使える）'),
            h('option', { value: 'sell' }, `売る（${yenStr(est?.equipmentValue ?? 0)}）`),
          ),
        ),
        problemEl,
        h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close(null) }, 'やめる'), okBtn),
      ),
    );
    refresh();
    root.appendChild(overlay);
  });
}
