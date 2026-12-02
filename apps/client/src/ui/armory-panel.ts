// 武器の棚（隠し扉の武器庫。じろ2: 改修設計書05。オーナーの判断「案の2倍の値段」→ 2026-11-13 に半額）。
// 武器の種類が多く、操作のボタン（5つまで）に入りきらないため、棚を見ると一覧を開く。
// 武器ごとに「持つ・買う・弾を買う」。買うのは高い買い物なので確かめてから。一度買った武器は武器庫に残り、弾と爆弾は使うとなくなる
import { ARMORY_RACK_ID, BALANCE, listVerbs, PREFECTURES, storeDisplayName, WEAPON_IDS, WEAPONS, type GameState, type VerbInfo } from '@jiro/core';
import { confirmDialog, h, replace, toast, yenStr } from './dom';

export interface ArmoryHost {
  readonly state: GameState;
  act(a: { type: 'interact'; targetId: string; verb: string }): Promise<{ ok: boolean; reason?: string }>;
}

/** 共通市場の保管庫から核ミサイルを撃つ（都道府県のコード。地下の計画 2026-12-01）。答えは市場のサーバーから */
export type LaunchMissile = (pref: string) => Promise<{ ok: boolean; reason?: string; prefName?: string; targets?: number }>;

export function openArmoryPanel(root: HTMLElement, host: ArmoryHost, meId: string, launch?: LaunchMissile): void {
  const list = h('div', { class: 'armory-list' });
  const missileRow = h('div', { class: 'armory-missile', 'data-armory-missile': '' });
  const money = h('p', { class: 'note' });
  const close = () => overlay.remove();
  const overlay = h(
    'div',
    { class: 'modal-overlay', 'data-armory-panel': '' },
    h(
      'div',
      { class: 'modal armory-panel' },
      h('div', { class: 'armory-head' }, h('h3', null, '武器の保管庫'), money, h('button', { class: 'btn ghost', 'data-armory-close': '', onclick: close }, '閉じる')),
      list,
      missileRow,
      h('p', { class: 'note' }, host.state.onlineMarket ? '共通市場では、武器・弾・爆弾・核ミサイルは地下の闇取引所で買えます（買った物はこの保管庫に入ります）。弾と爆弾は使うとなくなる。' : '買った武器は保管庫に残る。弾と爆弾は使うとなくなる。'),
    ),
  );
  const run = async (v: VerbInfo, confirmText: string | null) => {
    if (confirmText && !(await confirmDialog(root, '武器庫で買う', confirmText, '買う', true))) return;
    const r = await host.act({ type: 'interact', targetId: ARMORY_RACK_ID, verb: v.verb });
    if (!r.ok && r.reason) toast(root, r.reason, 'warn', 1800);
    // 持ったら棚を閉じる（すぐ使える）
    if (r.ok && v.verb.startsWith('weapon:')) close();
    else render();
  };
  const render = () => {
    const s = host.state;
    money.textContent = `お金 ${yenStr(s.money)}`;
    const verbs = listVerbs(s, meId, ARMORY_RACK_ID);
    const by = (verb: string) => verbs.find((v) => v.verb === verb);
    replace(
      list,
      WEAPON_IDS.map((id) => {
        const w = WEAPONS[id]!;
        const take = by(`weapon:${id}`);
        const buy = by(`buy_weapon:${id}`);
        const ammo = by(`buy_ammo:${id}`);
        const btn = (v: VerbInfo | undefined, text: string, cls: string, confirmText: string | null) =>
          // 押せない理由は押したとき（title）に出す
          v ? h('button', { class: `mini ${cls}`, disabled: !v.enabled, title: v.enabled ? v.label : `${v.label}: ${v.reason ?? ''}`, 'data-armory-verb': v.verb, onclick: () => void run(v, confirmText) }, text) : null;
        const owned = (s.armory?.owned ?? []).includes(id);
        const status =
          id === 'bomb' ? `保管庫に ${s.armory?.bombStock ?? 0}個` : owned ? (w.kind === 'gun' ? `持っている・弾 ${s.armory?.ammo?.[id] ?? 0}発` : '持っている') : s.onlineMarket ? 'まだない（地下の闇取引所で買える）' : yenStr(w.price);
        return h(
          'div',
          { class: 'armory-row', 'data-armory-weapon': id },
          h('b', null, w.name),
          h('small', null, status),
          h(
            'div',
            { class: 'armory-btns' },
            btn(take, '持つ', '', null),
            btn(buy, `買う ${yenStr(w.price)}`, 'danger', `${w.name}${w.consumable ? 'を1個' : 'を'}${yenStr(w.price)}で買います。${w.consumable ? '投げるとなくなります。' : '一度買うと武器庫に残ります。'}`),
            btn(ammo, `弾 ${yenStr(w.ammoPrice ?? 0)}`, 'danger', `${w.name}の弾を1発 ${yenStr(w.ammoPrice ?? 0)}で買います。撃つと減ります。`),
          ),
        );
      }),
    );
  };
  // 核ミサイル（共通市場だけ。地下の闇取引所で買い、ここから都道府県を選んで撃つ。地下の計画 2026-12-01）
  const renderMissile = () => {
    const s = host.state;
    if (!s.onlineMarket) {
      missileRow.hidden = true;
      return;
    }
    const n = s.armory?.missiles ?? 0;
    replace(
      missileRow,
      h('b', null, '☢ 核ミサイル'),
      h('small', null, n > 0 ? `保管庫に ${n}発` : 'まだない（地下の闇取引所で買える）'),
      n > 0 && launch ? h('button', { class: 'mini danger', 'data-missile-launch': '', onclick: () => void fire() }, '撃つ…') : null,
    );
  };
  const fire = async () => {
    const s = host.state;
    const pick = await prefDialog(root);
    if (!pick || !launch) return;
    const prefName = PREFECTURES[pick] ?? pick;
    const mine = s.company.stores.filter((e) => (e.location ?? '').slice(0, 2) === pick).map((e) => storeDisplayName(s, e));
    const ok = await confirmDialog(
      root,
      '☢ 核ミサイルを撃つ',
      `${prefName}に核ミサイルを撃ちます。${prefName}に店がある会社すべてに、各社の${BALANCE.missile.delayDays}営業日後の営業中に着弾します（シェルターのない店は${BALANCE.missile.closeDays}営業日休業し、設備が壊れます）。撃った会社の名前（あなたの会社）が全社に知らされます。${mine.length > 0 ? `あなたの店（${mine.join('・')}）も巻き込まれます。` : ''}`,
      '撃つ',
      true,
    );
    if (!ok) return;
    const r = await launch(pick);
    if (!r.ok) {
      toast(root, r.reason ?? '撃てませんでした', 'warn', 5000);
      return;
    }
    toast(root, `☢ ${r.prefName ?? prefName}に核ミサイルを撃ちました（${r.targets ?? 0}社が対象）`, 'warn', 5000);
    render();
    renderMissile();
  };
  render();
  renderMissile();
  root.appendChild(overlay);
}

/** 着弾させる都道府県を選ぶ（47 都道府県。選ばなければ null） */
function prefDialog(root: HTMLElement): Promise<string | null> {
  return new Promise((resolve) => {
    const codes = Object.keys(PREFECTURES).sort();
    const sel = h('select', { 'data-missile-pref': '' }, h('option', { value: '' }, '都道府県を選ぶ'), codes.map((c) => h('option', { value: c }, PREFECTURES[c]!))) as HTMLSelectElement;
    const done = (v: string | null) => {
      overlay.remove();
      resolve(v);
    };
    const go = h('button', { class: 'btn danger', disabled: true, 'data-missile-pref-ok': '', onclick: () => done(sel.value || null) }, '次へ') as HTMLButtonElement;
    sel.addEventListener('change', () => (go.disabled = !sel.value));
    const overlay = h(
      'div',
      { class: 'modal-overlay' },
      h(
        'div',
        { class: 'modal' },
        h('h3', null, '☢ 着弾させる都道府県'),
        h('p', { class: 'modal-body' }, `選んだ都道府県に店がある会社すべて（あなたの店も）に、各社の${BALANCE.missile.delayDays}営業日後の営業中に着弾します。店のない都道府県なら誰にも当たりません。`),
        sel,
        h('div', { class: 'row end wrap' }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'やめる'), go),
      ),
    );
    root.appendChild(overlay);
  });
}
