// 武器の棚（隠し扉の武器庫。じろ2: 改修設計書05。オーナーの判断「案の2倍の値段」→ 2026-11-13 に半額）。
// 武器の種類が多く、操作のボタン（5つまで）に入りきらないため、棚を見ると一覧を開く。
// 武器ごとに「持つ・買う・弾を買う」。買うのは高い買い物なので確かめてから。一度買った武器は武器庫に残り、弾と爆弾は使うとなくなる
import {
  ARMORY_RACK_ID,
  BALANCE,
  listVerbs,
  PREFECTURES,
  REGION_PREFS,
  regionLabel,
  storeDisplayName,
  STRIKE_WEAPONS,
  strikeAreaName,
  strikeAreaPrefs,
  WEAPON_IDS,
  WEAPONS,
  type GameState,
  type StrikeWeaponId,
  type VerbInfo,
} from '@jiro/core';
import { confirmDialog, h, replace, toast, yenStr } from './dom';

export interface ArmoryHost {
  readonly state: GameState;
  act(a: { type: 'interact'; targetId: string; verb: string }): Promise<{ ok: boolean; reason?: string }>;
}

/**
 * 共通市場の保管庫からミサイルを撃つ（地下の計画 2026-12-01）。答えは市場のサーバーから。
 * 統合修正 v2.0: 弾道ミサイルZは都道府県のコード、核ミサイル超は地方（REGION_PREFS のキー）
 */
export type LaunchMissile = (area: string, weapon: StrikeWeaponId) => Promise<{ ok: boolean; reason?: string; prefName?: string; targets?: number }>;

export function openArmoryPanel(root: HTMLElement, host: ArmoryHost, meId: string, launch?: LaunchMissile): void {
  const list = h('div', { class: 'armory-list' });
  const missileRow = h('div', { class: 'armory-missiles', 'data-armory-missile': '' });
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
      h('p', { class: 'note' }, host.state.onlineMarket ? '共通市場では、武器・弾・爆弾・ミサイルは地下の闇取引所で買えます（買った物はこの保管庫に入ります）。弾と爆弾とミサイルは使うとなくなる。' : '買った武器は保管庫に残る。弾と爆弾は使うとなくなる。'),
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
  // ミサイル（共通市場だけ。地下の闇取引所で買い、ここから地域を選んで撃つ。地下の計画 2026-12-01）。
  // 統合修正 v2.0 WAR-002/003: 弾道ミサイルZ（都道府県）と核ミサイル超（地方）の 2 段
  const renderMissile = () => {
    const s = host.state;
    if (!s.onlineMarket) {
      missileRow.hidden = true;
      return;
    }
    const row = (w: StrikeWeaponId, n: number) =>
      h(
        'div',
        { class: 'armory-missile', 'data-strike-weapon': w },
        h('b', null, `${STRIKE_WEAPONS[w].icon} ${STRIKE_WEAPONS[w].name}`),
        h('small', null, n > 0 ? `保管庫に ${n}発（${STRIKE_WEAPONS[w].scopeLabel}を選んで撃つ）` : `まだない（地下の闇取引所で ${yenStr(w === 'super' ? BALANCE.missile.superPrice : BALANCE.missile.price)}）`),
        n > 0 && launch ? h('button', { class: 'mini danger', 'data-missile-launch': w, onclick: () => void fire(w) }, '撃つ…') : null,
      );
    replace(missileRow, row('z', s.armory?.missiles ?? 0), row('super', s.armory?.superNukes ?? 0));
  };
  // 撃つ操作は 1 つずつ（返事を待つ間にもう一度押しても、二重には送らない）
  let busy = false;
  const fire = async (w: StrikeWeaponId) => {
    if (busy) return;
    busy = true;
    try {
      await fireOnce(w);
    } finally {
      busy = false;
    }
  };
  const fireOnce = async (w: StrikeWeaponId) => {
    const s = host.state;
    const pick = await areaDialog(root, w);
    if (!pick || !launch) return;
    const wname = STRIKE_WEAPONS[w].name;
    const areaName = strikeAreaName(w, pick);
    const prefs = strikeAreaPrefs(w, pick);
    const mine = s.company.stores.filter((e) => prefs.includes((e.location ?? '').slice(0, 2))).map((e) => storeDisplayName(s, e));
    const X = BALANCE.missile;
    const effect =
      w === 'super'
        ? `シェルターのない店は${X.closeDays}営業日休業し、設備が壊れ、在庫が燃えます。シェルターのある店にも当たり、休業と壊れる設備が半分になります（シェルターは使い切り）`
        : `シェルターのない店は${X.closeDays}営業日休業し、設備が壊れ、在庫が燃えます。シェルターのある店は 1 発防ぎます`;
    const ok = await confirmDialog(
      root,
      `${STRIKE_WEAPONS[w].icon} ${wname}を撃つ`,
      `${areaName}に${wname}を撃ちます。${areaName}に店がある会社すべてに、各社の${X.delayDays}営業日後の営業中に着弾します（${effect}）。撃った会社の名前（あなたの会社）が全社に知らされます。${mine.length > 0 ? `あなたの店（${mine.join('・')}）も巻き込まれます。` : ''}`,
      '撃つ',
      true,
    );
    if (!ok) return;
    const r = await launch(pick, w);
    if (!r.ok) {
      toast(root, r.reason ?? '撃てませんでした', 'warn', 5000);
      return;
    }
    toast(root, `${STRIKE_WEAPONS[w].icon} ${r.prefName ?? areaName}に${wname}を撃ちました（${r.targets ?? 0}社が対象）`, 'warn', 5000);
    render();
    renderMissile();
  };
  render();
  renderMissile();
  root.appendChild(overlay);
}

/** 着弾させる地域を選ぶ（弾道ミサイルZは 47 都道府県、核ミサイル超は 8 地方。選ばなければ null） */
function areaDialog(root: HTMLElement, w: StrikeWeaponId): Promise<string | null> {
  return new Promise((resolve) => {
    const label = STRIKE_WEAPONS[w].scopeLabel;
    const options =
      w === 'super'
        ? Object.keys(REGION_PREFS).map((r) => h('option', { value: r }, `${regionLabel(r)}（${REGION_PREFS[r]!.length}都道府県）`))
        : Object.keys(PREFECTURES)
            .sort()
            .map((c) => h('option', { value: c }, PREFECTURES[c]!));
    const sel = h('select', { 'data-missile-pref': w }, h('option', { value: '' }, `${label}を選ぶ`), options) as HTMLSelectElement;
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
        h('h3', null, `${STRIKE_WEAPONS[w].icon} 着弾させる${label}`),
        h(
          'p',
          { class: 'modal-body' },
          `選んだ${label}${w === 'super' ? '（その地方のすべての都道府県）' : ''}に店がある会社すべて（あなたの店も）に、各社の${BALANCE.missile.delayDays}営業日後の営業中に着弾します。店のない${label}なら誰にも当たりません。`,
        ),
        sel,
        h('div', { class: 'row end wrap' }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'やめる'), go),
      ),
    );
    root.appendChild(overlay);
  });
}
