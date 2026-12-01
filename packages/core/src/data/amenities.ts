// 店の周りの集客施設（じろ8。オーナーの判断: 複数の施設・物件ごとに効き目。docs/JIRO8_PLAN.md）。
// 郊外・住宅街の店が駅前より不利すぎるため、購入費・維持費は高くてよいので駐車場などで来客を増やせるようにする。
// 各店に1つずつ。建てた次の営業日から効く（夜のうちに工事）。効き目は店の周りの様子（location.ts の surroundingsOf）で変わる。

import type { Surroundings } from '../sim/location';

export type AmenityId = 'parking' | 'awning' | 'signboard' | 'banner' | 'vending' | 'bench';

export interface AmenityDef {
  id: AmenityId;
  name: string;
  emoji: string;
  /** 購入費（円） */
  price: number;
  /** 維持費（円/日） */
  upkeep: number;
  /** 来客の増え方（周りの様子ごと。0.1 = +10%） */
  effect: Record<Surroundings, number>;
  description: string;
}

const flat = (v: number): Record<Surroundings, number> => ({ metro: v, station: v, town: v, residential: v, suburb: v, rural: v });

export const AMENITIES: Record<AmenityId, AmenityDef> = {
  parking: {
    id: 'parking', name: '駐車場', emoji: '🅿️', price: 3_000_000, upkeep: 6_000,
    // オーナーの判断: 郊外 +10%・住宅街 +8%・駅前 +2%（駐車場をもっと高く: 300万円・1日6,000円）
    effect: { metro: 0.02, station: 0.02, town: 0.05, residential: 0.08, suburb: 0.1, rural: 0.1 },
    description: '車で来るお客さんが寄れる。郊外・住宅街でよく効き、駅前ではあまり効かない。',
  },
  awning: {
    id: 'awning', name: '行列の屋根（ひさし）', emoji: '⛱️', price: 300_000, upkeep: 500, effect: flat(0.02),
    description: '店の前の行列に屋根をかける。雨や日差しを気にせず並べる。',
  },
  signboard: {
    id: 'signboard', name: '電飾の立て看板', emoji: '🪧', price: 200_000, upkeep: 600,
    effect: { metro: 0.03, station: 0.03, town: 0.02, residential: 0.02, suburb: 0.02, rural: 0.02 },
    description: '光る看板で通りがかりの目を引く。人通りの多い駅前・都会でよく効く。',
  },
  banner: {
    id: 'banner', name: 'のぼり旗', emoji: '🎏', price: 30_000, upkeep: 100, effect: flat(0.015),
    description: '「ラーメン」ののぼりを店の前に立てる。',
  },
  vending: {
    id: 'vending', name: '自販機', emoji: '🥤', price: 250_000, upkeep: 300, effect: flat(0.01),
    description: '店の横に飲み物の自販機。並んでいる間に飲める。',
  },
  bench: {
    id: 'bench', name: '待ちのベンチ', emoji: '🪑', price: 80_000, upkeep: 100, effect: flat(0.01),
    description: '行列に座って待てるベンチ。並んだお客さんが帰りにくい。',
  },
};

export const AMENITY_IDS = Object.keys(AMENITIES) as AmenityId[];

export function isAmenityId(v: unknown): v is AmenityId {
  return typeof v === 'string' && Object.hasOwn(AMENITIES, v);
}
