// 特例: 「受験生」の市場の「食欲マシマシ亭」に 100 億円を入れる（オーナーの指示 2026-12-24。この 1 回だけ。済んだら消す）。
// 入れ方は market.ts の grantOnce。市場・会社の番号・会社の名前が全部合うときだけ動く。

export interface SpecialGrant {
  /** 済んだ印と取引の鍵（同じ id では二度入れない） */
  id: string;
  marketId: string;
  companyId: string;
  companyName: string;
  amount: number;
  memo: string;
}

export const SPECIAL_GRANT: SpecialGrant = {
  id: 'grant:2026-12-24',
  marketId: 'd731c40d-578c-4163-8d45-d5fced391f81',
  companyId: 'c2',
  companyName: '食欲マシマシ亭',
  amount: 10_000_000_000,
  memo: '特例の入金',
};
