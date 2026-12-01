// 店の周りの集客施設（じろ8。data/amenities.ts）。駐車場・屋根・看板・のぼり旗・自販機・ベンチを店ごとに1つずつ建てられる。
// 建てた次の営業日から来客が増え（夜のうちに工事）、維持費も次の日からかかる。効き目は店の周りの様子（駅前・住宅街・郊外など）で変わる。
// 来客の倍率は arrivalRate（細かいシミュレーション・店長の1日の計算・共通市場の見込みの共通の式）に入る。

import { AMENITIES, isAmenityId, type AmenityDef, type AmenityId } from '../data/amenities';
import type { GameState, Id, StoreAmenity, StoreEntry } from '../types';
import { activeStore } from './company';
import { cash, recordPL } from './economy';
import { surroundingsOf, type Surroundings } from './location';
import { emit, notify, type SimCtx } from './notices';

/** その店に建ててある施設 */
export function amenitiesOf(entry: StoreEntry | null | undefined): StoreAmenity[] {
  return entry?.amenities ?? [];
}

/** その日に効いている施設か（建てた次の営業日から） */
function working(a: StoreAmenity, day: number): boolean {
  return a.builtDay < day;
}

/** 物件の種類から見た周りの様子（場所を決めていない店。surroundingsOf は場所がないと「街」になるため） */
const PROPERTY_SURROUNDINGS: Record<string, Surroundings> = { station: 'station', residential: 'residential', roadside: 'suburb' };

/** 施設の効き目を決める周りの様子（場所があれば人口密度と物件から、なければ物件の種類から） */
export function amenitySurroundings(entry: StoreEntry | null | undefined): Surroundings {
  if (!entry?.location) return PROPERTY_SURROUNDINGS[entry?.propertyId ?? 'home'] ?? 'town';
  return surroundingsOf(entry);
}

/** その店でのその施設の来客の増え方（0.1 = +10%。周りの様子で変わる） */
export function amenityEffect(entry: StoreEntry | null | undefined, id: AmenityId): number {
  return AMENITIES[id].effect[amenitySurroundings(entry)];
}

/** 施設による来客の倍率（その日に効いている施設の増え方の合計） */
export function amenityDemandMult(entry: StoreEntry | null | undefined, day: number): number {
  let add = 0;
  for (const a of amenitiesOf(entry)) if (isAmenityId(a.id) && working(a, day)) add += amenityEffect(entry, a.id);
  return 1 + add;
}

/** 施設の維持費（円/日。その日に効いている施設） */
export function amenityUpkeep(entry: StoreEntry | null | undefined, day: number): number {
  let v = 0;
  for (const a of amenitiesOf(entry)) if (isAmenityId(a.id) && working(a, day)) v += AMENITIES[a.id].upkeep;
  return v;
}

/** 建てられない理由（建てられるなら null） */
export function amenityProblem(s: GameState, storeId: Id, id: string): string | null {
  if (!isAmenityId(id)) return '不明な施設です';
  if (s.tutorial) return 'チュートリアル中は建てられません';
  if (s.phase !== 'prep' && s.phase !== 'closed') return '営業中は建てられません（開店前か閉店後に）';
  const entry = s.company?.stores.find((x) => x.id === storeId);
  if (!entry) return '店が見つかりません';
  if (amenitiesOf(entry).some((a) => a.id === id)) return 'この店にはもう建ててあります';
  const def: AmenityDef = AMENITIES[id];
  if (s.money < def.price) return `資金が足りません（¥${def.price.toLocaleString('ja-JP')}）`;
  return null;
}

/** 施設を建てる（次の営業日から効く） */
export function buildAmenity(s: GameState, ctx: SimCtx, storeId: Id, id: string): { ok: boolean; reason?: string } {
  const bad = amenityProblem(s, storeId, id);
  if (bad) return { ok: false, reason: bad };
  const entry = s.company.stores.find((x) => x.id === storeId)!;
  const def = AMENITIES[id as AmenityId];
  if (!cash(s, 'amenity', -def.price, `${entry.name || '店'}の${def.name}`, `amenity:${storeId}:${id}:${s.day}:${s.nextId}`)) return { ok: false, reason: '資金が足りません' };
  recordPL(s, 'capex', def.price);
  (entry.amenities ??= []).push({ id, builtDay: s.day });
  const eff = Math.round(amenityEffect(entry, def.id) * 1000) / 10;
  notify(s, ctx, `amenity:${storeId}:${id}`, 'good', `${entry.name || '店'}に${def.name}を建てました。次の営業日から来客 +${eff}%（維持費 ¥${def.upkeep.toLocaleString('ja-JP')}/日）`);
  emit(ctx, { type: 'buy', text: `${def.name}を建てた`, value: def.price });
  return { ok: true };
}

/** 施設を取り壊す（お金は戻らない。維持費がかからなくなる） */
export function removeAmenity(s: GameState, ctx: SimCtx, storeId: Id, id: string): { ok: boolean; reason?: string } {
  if (!isAmenityId(id)) return { ok: false, reason: '不明な施設です' };
  if (s.phase !== 'prep' && s.phase !== 'closed') return { ok: false, reason: '営業中は取り壊せません（開店前か閉店後に）' };
  const entry = s.company?.stores.find((x) => x.id === storeId);
  if (!entry || !amenitiesOf(entry).some((a) => a.id === id)) return { ok: false, reason: 'その施設は建っていません' };
  entry.amenities = amenitiesOf(entry).filter((a) => a.id !== id);
  notify(s, ctx, `amenity:rm:${storeId}:${id}`, 'info', `${entry.name || '店'}の${AMENITIES[id].name}を取り壊しました`);
  return { ok: true };
}

/** プレイヤーがいる店の施設の来客の倍率（画面に出す） */
export function activeAmenityMult(s: GameState): number {
  return s.company ? amenityDemandMult(activeStore(s), s.day) : 1;
}
