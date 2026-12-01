// 店の周りの集客施設（じろ8。core の data/amenities.ts・sim/amenities.ts）の一覧と、建てる・取り壊すボタン。
// 経営メニューの「店舗」（今いる店）・「会社」（店ごと）と、共通市場の画面の店ごとのカードで同じ部品を使う。
import { AMENITIES, AMENITY_IDS, amenitiesOf, amenityDemandMult, amenityEffect, type Action, type GameState, type StoreEntry } from '@jiro/core';
import { confirmDialog, h, yenStr } from './dom';

export interface AmenityCardOpts {
  /** 操作を送る（経営メニューは端末、共通市場の画面はサーバー） */
  act: (a: Action, okMsg?: string) => Promise<unknown>;
  /** 建てる・取り壊すボタンを出すか（共同経営のゲストなどは出さない） */
  canEdit: boolean;
  /** 確かめのダイアログを出す場所 */
  root: HTMLElement;
  /** 折りたたむ（会社・市場の店のカード） */
  compact?: boolean;
}

const pctText = (v: number) => `+${(Math.round(v * 1000) / 10).toString()}%`;

/** 店の周りの施設のカード */
export function amenitiesCard(s: GameState, entry: StoreEntry, o: AmenityCardOpts): HTMLElement {
  const built = amenitiesOf(entry);
  // 開店前・閉店後だけ建てられる（共通市場の画面は営業していない間なので、いつでも）
  const editable = o.canEdit && (s.phase === 'prep' || s.phase === 'closed');
  const total = amenityDemandMult(entry, s.day + 1) - 1;
  const rows = AMENITY_IDS.map((id) => {
    const def = AMENITIES[id];
    const have = built.find((a) => a.id === id);
    const eff = amenityEffect(entry, id);
    const status = have ? (have.builtDay >= s.day ? '🛠 工事中（次の営業日から）' : '✓ 営業中') : null;
    return h(
      'div',
      { class: 'amenity-row', 'data-amenity': id, 'data-amenity-built': have ? '1' : '0' },
      h('span', { class: 'amenity-name' }, `${def.emoji} ${def.name}`),
      h('span', { class: 'amenity-eff' }, `来客 ${pctText(eff)}`),
      h('small', { class: 'amenity-cost' }, `${yenStr(def.price)}・維持費 ${yenStr(def.upkeep)}/日`),
      status ? h('span', { class: 'chip-st good' }, status) : null,
      editable
        ? have
          ? h(
              'button',
              {
                class: 'mini ghost',
                'data-amenity-remove': id,
                onclick: async () => {
                  if (await confirmDialog(o.root, `${def.name}を取り壊す`, `${entry.name || '店'}の${def.name}を取り壊します。お金は戻りません（維持費がかからなくなります）。`, '取り壊す', true)) {
                    await o.act({ type: 'removeAmenity', storeId: entry.id, amenityId: id }, `${def.name}を取り壊しました`);
                  }
                },
              },
              '取り壊す',
            )
          : h(
              'button',
              {
                class: 'mini',
                'data-amenity-build': id,
                disabled: s.money < def.price,
                onclick: async () => {
                  if (await confirmDialog(o.root, `${def.name}を建てる`, `${entry.name || '店'}に${def.name}を建てます（${yenStr(def.price)}・維持費 ${yenStr(def.upkeep)}/日）。この店では来客 ${pctText(eff)}。次の営業日から効きます。\n${def.description}`, '建てる')) {
                    await o.act({ type: 'buildAmenity', storeId: entry.id, amenityId: id }, `${def.name}を建てました（次の営業日から）`);
                  }
                },
              },
              '建てる',
            )
        : null,
    );
  });
  const head = `店の周りの施設（${built.length}/${AMENITY_IDS.length}・来客 ${pctText(total)}）`;
  const note = h(
    'p',
    { class: 'note' },
    '駐車場・屋根・看板などで来客を増やせます（各店に1つずつ）。効き目は店の周りの様子で変わり、駐車場は郊外・住宅街でよく効きます。建てた次の営業日から効き、維持費もかかります。',
    o.canEdit && !editable ? ' 営業中は建てられません（開店前か閉店後に）。' : '',
  );
  if (o.compact) return h('details', { class: 'amenities', 'data-amenities': entry.id }, h('summary', null, `🅿️ ${head}`), note, rows);
  return h('section', { class: 'card wide amenities', 'data-amenities': entry.id }, h('h4', null, head), note, rows);
}
