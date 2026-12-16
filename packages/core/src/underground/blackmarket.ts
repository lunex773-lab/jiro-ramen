// 地下の闇取引所（地下の計画 2026-12-01。オーナーの判断）: 商人から、今の武器 7 種・銃の弾・爆弾を今の値段で、
// 核ミサイルを 5 億円で買える。在庫・購入の制限はない。買った物は会社の保管庫（武器庫）に入る。
// 統合修正 v2.0 WAR-001〜003（2026-12-16）: 核ミサイル（¥5億）は廃止し、弾道ミサイルZ（¥100億・都道府県）と核ミサイル超（¥1兆・地方）を売る。
// 弾道ミサイルZの品物の id は前の核ミサイルと同じ 'missile'（前の買い物の記録と保管庫の数をそのまま使う）
// 共通市場の会社だけ。お金は市場のサーバーが持つ会社の状態から払う（地下にいて、営業中の日がないとき。サーバーだけが動かす）

import { BALANCE } from '../data/balance';
import { STRIKE_WEAPONS, WEAPONS, WEAPON_IDS } from '../data/weapons';
import type { MarketCompany, MarketState } from '../market';
import { playerCompany } from '../market';
import { serverCash, type ArmoryDelta } from '../company-money';
import type { GameState } from '../types';
import { ugInside, ugMoney, ugSpendable } from './market-link';

export type BlackItemKind = 'weapon' | 'ammo' | 'bomb' | 'missile' | 'super';

/** 闇取引所の商品（後から足せる・値段を変えられる形） */
export interface BlackItem {
  id: string;
  kind: BlackItemKind;
  name: string;
  /** 商品の絵（画面に出す。絵文字） */
  icon: string;
  desc: string;
  /** 1 つの値段 */
  price: number;
  /** 武器・弾の元の武器 */
  weaponId?: string;
  /** 一度に買える数の上限（1 回の取引の大きさ。在庫や購入の制限ではない） */
  maxQty: number;
}

const ICONS: Record<string, string> = { katana: '🗡️', knife: '🔪', bat: '🏏', pipe: '🔧', pistol: '🔫', shotgun: '🔫', bomb: '💣' };
const DESCS: Record<string, string> = {
  katana: '斬る。手の届く距離が長い',
  knife: '刺す。目立たない',
  bat: '殴る',
  pipe: '殴る',
  pistol: '撃つ。離れていても狙える。弾は別売り（1発ずつ）',
  shotgun: '撃つ。狙った相手のまわりにも当たる。弾は別売り（1発ずつ）',
  bomb: '投げると少しあとに爆発する。投げるとなくなる',
};

/** 商品の一覧 */
export function blackMarketItems(): BlackItem[] {
  const out: BlackItem[] = [];
  for (const id of WEAPON_IDS) {
    const w = WEAPONS[id]!;
    if (w.consumable) out.push({ id, kind: 'bomb', name: w.name, icon: ICONS[id] ?? '💣', desc: DESCS[id] ?? '', price: w.price, weaponId: id, maxQty: 20 });
    else out.push({ id, kind: 'weapon', name: w.name, icon: ICONS[id] ?? '🗡️', desc: DESCS[id] ?? '', price: w.price, weaponId: id, maxQty: 1 });
  }
  for (const id of WEAPON_IDS) {
    const w = WEAPONS[id]!;
    if (w.kind === 'gun' && w.ammoPrice) out.push({ id: `ammo:${id}`, kind: 'ammo', name: `${w.name}の弾`, icon: '🟡', desc: `${w.name}の弾（1発）。${w.name}を持っていないと買えない`, price: w.ammoPrice, weaponId: id, maxQty: 99 });
  }
  out.push({
    id: 'missile',
    kind: 'missile',
    name: STRIKE_WEAPONS.z.name,
    icon: STRIKE_WEAPONS.z.icon,
    desc: `保管庫から、着弾させる都道府県を選んで撃つ。その都道府県に店がある会社すべて（自分の店も）に、各社の${BALANCE.missile.delayDays}営業日後に着弾する。シェルターが 1 発防ぐ`,
    price: BALANCE.missile.price,
    maxQty: 5,
  });
  out.push({
    id: 'nuke_super',
    kind: 'super',
    name: STRIKE_WEAPONS.super.name,
    icon: STRIKE_WEAPONS.super.icon,
    desc: `保管庫から、着弾させる地方（関東・近畿など）を選んで撃つ。その地方に店がある会社すべて（自分の店も）に、各社の${BALANCE.missile.delayDays}営業日後に着弾する。シェルターがあっても当たり、被害が半分になる`,
    price: BALANCE.missile.superPrice,
    maxQty: 1,
  });
  return out;
}

export function blackMarketItem(id: string): BlackItem | undefined {
  return blackMarketItems().find((x) => x.id === id);
}

/** 保管庫の中身（画面に出す形） */
export interface ArmorySummary {
  owned: string[];
  ammo: Record<string, number>;
  bombs: number;
  /** 弾道ミサイルZ */
  missiles: number;
  /** 核ミサイル超 */
  superNukes: number;
}

export function armorySummary(s: GameState): ArmorySummary {
  const a = s.armory;
  return { owned: [...(a?.owned ?? [])], ammo: { ...(a?.ammo ?? {}) }, bombs: a?.bombStock ?? 0, missiles: a?.missiles ?? 0, superNukes: a?.superNukes ?? 0 };
}

/** 買えない理由（買えるなら null） */
export function blackMarketProblem(c: MarketCompany | null, item: BlackItem | undefined, qty: number, now: number): string | null {
  if (!c || c.status !== 'active') return '市場で営業している会社だけが買えます';
  if (!ugInside(c, now)) return '地下にいるときだけ買えます';
  if (c.openDay) return '営業中の日があるときは買えません';
  if (!item) return 'その品物はありません';
  if (!Number.isInteger(qty) || qty < 1 || qty > item.maxQty) return `数は1〜${item.maxQty}で選んでください`;
  const a = c.state.armory;
  if (item.kind === 'weapon' && (a?.owned ?? []).includes(item.id)) return 'もう持っています';
  if (item.kind === 'ammo' && !(a?.owned ?? []).includes(item.weaponId!)) return `${WEAPONS[item.weaponId!]?.name ?? '銃'}を持っていません`;
  const total = item.price * qty;
  if (ugSpendable(c) < total) return `お金が足りません（¥${total.toLocaleString('ja-JP')}）`;
  return null;
}

export type BlackBuyResult = { ok: true; money: number; armory: ArmorySummary; duplicate?: boolean } | { ok: false; reason: string };

/**
 * 闇取引所で買う（市場のサーバーが呼ぶ）。key は同じ買い物を二度しないための鍵（同じ鍵は一度だけ。届き直しても二重に払わない）。
 * 買った物は会社の保管庫に入る。お金と保管庫は company-money.ts（サーバーが会社の状態を動かすただ一つの入口）で一緒に動かす
 * （差分の記録に残り、端末は地上に戻ったとき、その差分を地上の所持金と保管庫に入れる）
 */
export function blackMarketBuy(m: MarketState, ownerId: string, itemId: string, qty: number, key: string, now: number): BlackBuyResult {
  const c = playerCompany(m, ownerId);
  const s = c?.state;
  const txKey = `bm:${key}`;
  if (c && s && s.transactions.some((t) => t.key === txKey)) return { ok: true, money: ugMoney(c), armory: armorySummary(s), duplicate: true };
  const item = blackMarketItem(itemId);
  const bad = blackMarketProblem(c, item, qty, now);
  if (bad || !c || !s || !item) return { ok: false, reason: bad ?? '買えません' };
  const total = item.price * qty;
  const label = qty > 1 ? `${item.name}×${qty}` : item.name;
  const arm: ArmoryDelta =
    item.kind === 'weapon'
      ? { add: [item.id] }
      : item.kind === 'ammo'
        ? { ammo: { [item.weaponId!]: qty } }
        : item.kind === 'bomb'
          ? { bombs: qty }
          : item.kind === 'super'
            ? { superNukes: qty }
            : { missiles: qty };
  if (!serverCash(m, c, 'blackmarket', -total, `闇取引所: ${label}`, txKey, { pl: { capex: total }, arm })) return { ok: false, reason: '買えません' };
  return { ok: true, money: ugMoney(c), armory: armorySummary(s) };
}
