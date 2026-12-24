// VIP の探偵と店の秘匿（統合修正 v2.0 PHASE 5: VIP-001〜003。docs/INTEGRATED_FIX_V2_PLAN.md。オーナーの判断 Q11・Q13・Q15）。
//   ・探偵は VIP HIGH ROLLER の客に紛れている。話しかけると、ほかの会社の調査を引き受ける。頼む人が決めるのは額だけで、
//     額に応じて精度（LEVEL 1〜4）が変わる（2026-12-25）。安いほど粗く（規模の目安・地方）、高いほど細かく正確（店ごとの場所・正確な額）。
//     どの額でどの LEVEL になるかは、画面にもサーバーの返事にも出さない（本番の境目は D1 の secret_config に置く。ここの既定の額とは違う）
//   ・結果は調べた時点の情報として残す（頼んだ会社ごとに新しい 10 件）。精度（LEVEL）と鮮度（調べてからの時間・相手がその後に進んだ営業日）は別に見せる
//   ・自社の店の秘匿: 1 店 × 1 日 ¥5,000万（1〜90 日。Q13）。払うとすぐ始まり、期限で自動で外れる。払い足すと延ばせる（残りは 90 日まで）
//   ・秘匿した店は、ほかの会社の画面（会社の店の数・本店の地域・市場の街の店の一覧・日ごとの店の数）と、探偵の LEVEL 1〜3 から消える。
//     LEVEL 4 だけ「秘匿中」の印つきで見える（Q11）。秘匿は見せ方だけで、営業・売上・着弾・従業員は変えない（VIP-003）
//   ・決めるのはサーバー（市場の DO）だけ（Q15）。お金は company-money.ts の serverCash（種類 'intel'。端末の 1 日には入らない）。
//     同じ鍵の依頼は一度だけ払う。調査・秘匿のことは市場の記録（ほかの会社にも見える）には書かない
// 「日」は実際の時間の 24 時間（市場の 1 日は日本時間の 0 時ごとに進む）。

import { PREFECTURES } from './data/municipalities';
import { feeLevel } from './data/sabotage';
import { areaName, playerCompany, storeArea, storeLocationIn, type MarketCompany, type MarketState } from './market';
import { serverCash } from './company-money';
import { jstDateKey } from './jst';
import { locationInfo, locationLabel } from './sim/location';
import { enterpriseValue } from './sim/metrics';
import { totalDebt } from './sim/economy';
import { shelterState } from './sim/missile';
import { storeDisplayName, storeStatus } from './sim/stores';
import { holdingsValue } from './stock/value';
import { holdingOf, ratioOf, votingShares, type HolderId } from './stock/model';
import { holderName } from './stock/setup';
import { ugInside, ugMoney, ugSpendable } from './underground/market-link';
import type { Id, StoreEntry } from './types';
import { hashString } from './util';

const DAY = 86_400_000;

/** 探偵と秘匿の決まり（設定の値。あとで変えられる） */
export const INTEL = {
  /** 精度が変わる境目の額（LEVEL 1〜4 が始まる額）の既定（開発・試験用。本番は D1 の値） */
  defaultFees: [100_000_000, 500_000_000, 2_000_000_000, 10_000_000_000] as readonly number[],
  /** 1 回の調査に払える額の上限 */
  maxFee: 100_000_000_000,
  /** 秘匿の料金（1 店 × 1 日） */
  hidePerDay: 50_000_000,
  /** 秘匿の日数の上限（1 回の依頼・延ばしたあとの残り） */
  hideMaxDays: 90,
  /** 頼んだ会社ごとに残す報告の数 */
  keepReports: 10,
  /** これより前に調べた報告は「古い情報」と見せる */
  staleMs: 3 * DAY,
  /** 終わった秘匿の契約を残す時間（画面に「期限切れ」と出す） */
  keepEndedMs: 14 * DAY,
  /** 金額の幅（値に対する割合。LEVEL 2・3。本当の値は幅の中のどこか。報告ごとに変わる） */
  spread: { 2: 0.6, 3: 0.1 } as Readonly<Record<2 | 3, number>>,
  /** 売上・利益を見る日数（確定した日） */
  salesDays: 7,
} as const;

export type IntelLevel = 1 | 2 | 3 | 4;
export const INTEL_LEVELS: readonly IntelLevel[] = [1, 2, 3, 4];
/** 精度の名前と、わかること（画面に出す） */
export const INTEL_LEVEL_INFO: Readonly<Record<IntelLevel, { name: string; grade: string; brief: string }>> = {
  1: { name: '概算', grade: '低', brief: '出店している地方、店の数・従業員の数の目安、お金の規模（桁）、株を上場しているか' },
  2: { name: '範囲', grade: '中', brief: '出店している都道府県と店の数、お金・資産・売上・利益の範囲（±30%）、株価と時価総額の範囲' },
  3: { name: '詳細', grade: '高', brief: '店ごとの市区町村と場所、お金・資産・売上・利益の細かい範囲（±5%）、従業員の数、大株主と持っている他社株' },
  4: { name: '正確', grade: '最高', brief: '店名・従業員・シェルターまで店ごとに正確に。秘匿中の店も「秘匿中」の印つきで見える。お金・株も正確な値' },
};

/** 幅のある値 [下, 上]（同じなら正確な値） */
export type IntelRange = [lo: number, hi: number];

/** 店の 1 行（LEVEL 3〜4） */
export interface IntelStoreLine {
  pref: string;
  city: string;
  /** 店のある所（本店の商店街・駅前・住宅街・郊外） */
  site: string;
  /** LEVEL 4: 店名・従業員の数・シェルターが備えてあるか・秘匿中か・開店した日 */
  name?: string;
  staff?: number;
  shelter?: boolean;
  hidden?: boolean;
  opened?: number;
}

export interface IntelStock {
  listed: boolean;
  /** LEVEL 2〜: 最後の値段（円/株）と時価総額 */
  price?: IntelRange;
  cap?: IntelRange;
  /** LEVEL 3〜: 大株主（名前・議決権の割合 %） */
  top?: [name: string, pct: number][];
  /** LEVEL 3〜: 持っている他社株（会社名・株数〔LEVEL 4 だけ。ほかは 0〕・割合 %） */
  holds?: [name: string, shares: number, pct: number][];
}

/** 調べてわかったこと（調べた時点の値） */
export interface IntelFacts {
  /** LEVEL 1: 出店している地方 */
  regions?: string[];
  /** LEVEL 2: 都道府県と店の数 */
  prefs?: [name: string, n: number][];
  /** LEVEL 3〜4: 店ごと */
  stores?: IntelStoreLine[];
  storeCount: IntelRange;
  /** LEVEL 4: そのうち秘匿中の店の数 */
  hiddenCount?: number;
  /** 所持金・総資産（純資産 ＋ 借金 ＋ 持っている他社株）・純資産（LEVEL 3〜） */
  money: IntelRange;
  assets: IntelRange;
  netAssets?: IntelRange;
  /** 直近 salesDays 日（確定した日）の純売上・営業利益 */
  sales: IntelRange;
  profit: IntelRange;
  salesDays: number;
  /** 従業員（臨時は数えない） */
  staff: IntelRange;
  stock: IntelStock;
}

export interface IntelReport {
  id: Id;
  /** 頼んだ会社 */
  by: Id;
  target: Id;
  targetName: string;
  level: IntelLevel;
  paid: number;
  /** 調べた時刻 */
  at: number;
  /** 調べたときの相手の確定した営業日 */
  day: number;
  facts: IntelFacts;
  /**
   * LEVEL 3・4: 報告に店ごとに載せた相手の店の id（サーバーだけが持つ。画面には渡さない）。
   * 緑色の魔人に頼めるのは、報告が残っている間のこの店だけ（オーナーの判断 2026-12-16）
   */
  seen?: Id[];
}

/** 店の秘匿の契約（VIP-003 のデータ: 会社・店・始め・終わり・払った額・状態） */
export interface HideContract {
  id: Id;
  company: Id;
  store: Id;
  storeName: string;
  startAt: number;
  endAt: number;
  days: number;
  paid: number;
  /** closed: 期限の前に店を閉めた・会社がいなくなった */
  status: 'active' | 'expired' | 'closed';
}

/** 市場に残す探偵と秘匿の記録（市場の保存の別の塊 'intel'） */
export interface IntelBook {
  seq: number;
  reports: IntelReport[];
  hides: HideContract[];
}

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

function bookOf(m: MarketState): IntelBook {
  return (m.intel ??= { seq: 0, reports: [], hides: [] });
}

// ───────────────────────── 秘匿（見せ方） ─────────────────────────

/** 今、秘匿している店（期限は時刻で決める。契約の状態の書き換えを待たない） */
export function hiddenStoreIds(m: Pick<MarketState, 'intel'>, companyId: Id, now: number): Set<Id> {
  const out = new Set<Id>();
  for (const h of m.intel?.hides ?? []) if (h.company === companyId && h.status !== 'closed' && h.startAt <= now && now < h.endAt) out.add(h.store);
  return out;
}

/** 自分の店の秘匿の期限（店の id → 終わる時刻。市場の画面の店に出す） */
export function hideEnds(m: Pick<MarketState, 'intel'>, companyId: Id, now: number): Record<Id, number> {
  const out: Record<Id, number> = {};
  for (const h of m.intel?.hides ?? []) if (h.company === companyId && h.status !== 'closed' && h.startAt <= now && now < h.endAt) out[h.store] = h.endAt;
  return out;
}

/** ほかの会社に見せる店の数（秘匿中の店を除く） */
export function publicStoreCount(m: MarketState, c: MarketCompany, now: number): number {
  const hidden = hiddenStoreIds(m, c.id, now);
  return hidden.size === 0 ? c.state.company.stores.length : c.state.company.stores.filter((x) => !hidden.has(x.id)).length;
}

/**
 * 期限・閉店で契約の状態を進め、古い記録を捨てる（変わったら true）。
 * 会社がいなくなった（撤退・破産・入れ替え）なら、その会社が頼んだ報告も捨てる
 */
export function refreshIntel(m: MarketState, now: number): boolean {
  const b = m.intel;
  if (!b) return false;
  let changed = false;
  const live = (id: Id) => m.companies.find((x) => x.id === id && x.status === 'active');
  for (const h of b.hides) {
    if (h.status !== 'active') continue;
    const c = live(h.company);
    if (!c || !c.state.company.stores.some((x) => x.id === h.store)) {
      h.status = 'closed';
      changed = true;
    } else if (h.endAt <= now) {
      h.status = 'expired';
      changed = true;
    }
  }
  const hides = b.hides.filter((h) => h.status === 'active' || now - h.endAt < INTEL.keepEndedMs);
  const reports = b.reports.filter((r) => !!live(r.by));
  if (hides.length !== b.hides.length || reports.length !== b.reports.length) {
    b.hides = hides.slice(-400);
    b.reports = reports;
    changed = true;
  }
  return changed;
}

// ───────────────────────── 調査の中身 ─────────────────────────

/** 規模の目安（LEVEL 1）: 1・3・10 の刻みの幅。符号つき */
export function intelBand(v: number): IntelRange {
  const r = Math.round(v);
  if (r === 0) return [0, 0];
  const a = Math.abs(r);
  if (a < 10_000) return r > 0 ? [1, 10_000] : [-10_000, -1];
  const p = 10 ** Math.floor(Math.log10(a));
  const [lo, hi] = a < 3 * p ? [p, 3 * p] : [3 * p, 10 * p];
  return r > 0 ? [lo, hi] : [-hi, -lo];
}

/** 範囲（LEVEL 2・3）: 幅は |v| × w。本当の値は幅の中の u の位置（0〜1）。sig 桁にまるめ、値が外に出ないよう外向きに */
export function intelSpread(v: number, w: number, u: number, sig: number): IntelRange {
  const r = Math.round(v);
  if (r === 0) return [0, 0];
  const width = Math.abs(r) * w;
  const lo = r - width * u;
  const hi = lo + width;
  const step = Math.max(1, 10 ** (Math.floor(Math.log10(Math.abs(r))) - sig + 1));
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step];
}

const COUNT_BANDS: readonly IntelRange[] = [
  [1, 1],
  [2, 4],
  [5, 9],
  [10, 19],
  [20, 49],
  [50, 99],
  [100, 299],
  [300, 999],
];

/** 数の目安（LEVEL 1） */
export function intelCountBand(n: number): IntelRange {
  if (n <= 0) return [0, 0];
  return COUNT_BANDS.find(([, hi]) => n <= hi) ?? [1000, 9999];
}

/** 数の範囲（LEVEL 2）: 幅は n の半分（2 以上）。本当の値は幅の中の u の位置 */
export function intelCountSpread(n: number, u: number): IntelRange {
  if (n <= 0) return [0, 0];
  const width = Math.max(2, Math.round(n * 0.5));
  const lo = Math.max(0, n - Math.round(width * u));
  return [lo, lo + width];
}

/** 総資産（純資産 ＋ 借金 ＋ 持っている他社株） */
export function grossAssets(m: MarketState, c: MarketCompany): number {
  return enterpriseValue(c.state) + totalDebt(c.state) + holdingsValue(m.stocks, c.id);
}

const pct = (r: number, digits: number) => Math.round(r * 100 * 10 ** digits) / 10 ** digits;

/** その LEVEL の報告に載る店（LEVEL 4 は秘匿中の店も。1〜3 は秘匿中の店を除く） */
function intelShown(m: MarketState, t: MarketCompany, level: IntelLevel, hidden: ReadonlySet<Id>): StoreEntry[] {
  return level === 4 ? t.state.company.stores : t.state.company.stores.filter((x) => !hidden.has(x.id));
}

/** 店の 1 行の場所（都道府県・市区町村・店のある所） */
function storePlace(m: MarketState, t: MarketCompany, e: StoreEntry): Pick<IntelStoreLine, 'pref' | 'city' | 'site'> {
  const l = locationInfo(storeLocationIn(m, e));
  return { pref: l?.prefName ?? (PREFECTURES[storeLocationIn(m, e).slice(0, 2)] ?? '不明'), city: l?.name ?? '', site: areaName(storeArea(t, e)) };
}

/**
 * 頼んだ会社が探偵の報告（LEVEL 3・4。残っている報告だけ）で店ごとに知った、相手の会社の店の id。
 * 緑色の魔人に頼めるのはこの店だけ（閉めた店は入らない。秘匿中かは魔人の側で見る）。
 * 店の id を持たない古い報告（この決まりの前のもの）は、店の行の場所（都道府県・市区町村・店のある所・LEVEL 4 は開店した日）で今の店と突き合わせる
 */
export function scoutedStoreIds(m: MarketState, byId: Id, t: MarketCompany): Set<Id> {
  const out = new Set<Id>();
  const alive = new Set(t.state.company.stores.map((e) => e.id));
  for (const r of m.intel?.reports ?? []) {
    if (r.by !== byId || r.target !== t.id || r.level < 3) continue;
    if (r.seen) {
      for (const id of r.seen) if (alive.has(id)) out.add(id);
      continue;
    }
    const used = new Set<Id>();
    for (const line of r.facts.stores ?? []) {
      const e = t.state.company.stores.find((x) => {
        if (used.has(x.id)) return false;
        if (line.opened !== undefined && x.openedDay !== line.opened) return false;
        const p = storePlace(m, t, x);
        return p.pref === line.pref && p.city === line.city && p.site === line.site;
      });
      if (!e) continue;
      used.add(e.id);
      out.add(e.id);
    }
  }
  return out;
}

/** 調べる（調べた時点の値を作る。seed で LEVEL 2・3 の幅の位置を決める） */
export function intelFacts(m: MarketState, t: MarketCompany, level: IntelLevel, seed: string, now: number): IntelFacts {
  const s = t.state;
  const hidden = hiddenStoreIds(m, t.id, now);
  const shown = intelShown(m, t, level, hidden);
  const u = (k: string) => (hashString(`${seed}:${k}`) % 10_000) / 10_000;
  const money = (k: string, v: number): IntelRange =>
    level === 1 ? intelBand(v) : level === 4 ? [Math.round(v), Math.round(v)] : intelSpread(v, INTEL.spread[level], u(k), level === 2 ? 2 : 3);
  const count = (k: string, n: number): IntelRange => (level === 1 ? intelCountBand(n) : level === 2 ? intelCountSpread(n, u(k)) : [n, n]);
  const staffOf = (e: StoreEntry) => storeStatus(s, e).employees.filter((x) => !x.profile.temp).length;
  const loc = (e: StoreEntry) => locationInfo(storeLocationIn(m, e));
  const facts: IntelFacts = {
    storeCount: level === 1 ? intelCountBand(shown.length) : [shown.length, shown.length],
    money: money('money', s.money),
    assets: money('assets', grossAssets(m, t)),
    sales: [0, 0],
    profit: [0, 0],
    salesDays: 0,
    staff: count('staff', shown.reduce((a, e) => a + staffOf(e), 0)),
    stock: { listed: false },
  };
  // 出店している地域（LEVEL 1: 地方・2: 都道府県と店の数・3〜4: 店ごと）
  if (level === 1 || level === 2) {
    const tally = new Map<string, number>();
    for (const e of shown) {
      const l = loc(e);
      const k = level === 1 ? (l?.region ?? '不明') : (l?.prefName ?? '不明');
      tally.set(k, (tally.get(k) ?? 0) + 1);
    }
    const list = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
    if (level === 1) facts.regions = list.map(([k]) => k);
    else facts.prefs = list;
  } else {
    const day = t.progress.lastProcessedGameDate;
    facts.stores = shown.map((e): IntelStoreLine => {
      const line: IntelStoreLine = storePlace(m, t, e);
      if (level === 4) {
        line.name = storeDisplayName(s, e);
        line.staff = staffOf(e);
        line.shelter = shelterState(e, day) === 'ready';
        line.opened = e.openedDay;
        if (hidden.has(e.id)) line.hidden = true;
      }
      return line;
    });
    if (level === 3) facts.stores.sort((a, b) => a.pref.localeCompare(b.pref, 'ja') || a.city.localeCompare(b.city, 'ja'));
    if (level === 4) facts.hiddenCount = shown.filter((e) => hidden.has(e.id)).length;
  }
  if (level >= 3) facts.netAssets = money('net', enterpriseValue(s) + holdingsValue(m.stocks, t.id));
  // 直近の確定した日の純売上・営業利益
  const days = t.days.slice(-INTEL.salesDays);
  facts.salesDays = days.length;
  facts.sales = money('sales', days.reduce((a, d) => a + d.netSales, 0));
  facts.profit = money('profit', days.reduce((a, d) => a + d.operatingProfit, 0));
  // 株式
  const l = m.stocks?.listings[t.id];
  if (l && !l.delisted) {
    facts.stock.listed = true;
    if (level >= 2) {
      facts.stock.price = money('price', l.lastPrice);
      facts.stock.cap = money('cap', l.lastPrice * votingShares(l));
    }
    if (level >= 3) {
      const holders = (Object.entries(l.holdings) as [HolderId, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
      facts.stock.top = holders.slice(0, level === 4 ? 5 : 3).map(([h]) => [holderName(m, h), pct(ratioOf(l, h), level === 4 ? 1 : 0)]);
    }
  }
  if (level >= 3) {
    const holds: [string, number, number][] = [];
    for (const x of Object.values(m.stocks?.listings ?? {})) {
      if (x.companyId === t.id || x.delisted) continue;
      const h: HolderId = `c:${t.id}`;
      const n = holdingOf(x, h);
      if (n <= 0) continue;
      const name = m.companies.find((c) => c.id === x.companyId)?.name ?? '（いない会社）';
      holds.push([name, level === 4 ? n : 0, pct(ratioOf(x, h), level === 4 ? 1 : 0)]);
    }
    if (holds.length > 0) facts.stock.holds = holds.sort((a, b) => b[2] - a[2]).slice(0, 10);
  }
  return facts;
}

// ───────────────────────── 依頼（サーバー） ─────────────────────────

export type IntelOp = { k: 'view' } | { k: 'probe'; target: Id; fee: number } | { k: 'hide'; store: Id; days: number };

/** 端末からの依頼の形を確かめる（だめなら null） */
export function parseIntelOp(v: unknown): IntelOp | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x);
  switch (o.k) {
    case 'view':
      return { k: 'view' };
    case 'probe':
      return id(o.target) && typeof o.fee === 'number' && Number.isInteger(o.fee) && o.fee >= 1 && o.fee <= INTEL.maxFee ? { k: 'probe', target: o.target, fee: o.fee } : null;
    case 'hide':
      return id(o.store) && typeof o.days === 'number' && Number.isInteger(o.days) && o.days >= 1 && o.days <= INTEL.hideMaxDays ? { k: 'hide', store: o.store, days: o.days } : null;
    default:
      return null;
  }
}

/** 報告（画面に出す形）: later = 相手がその後に進んだ営業日（相手がもういなければ null） */
export type IntelReportView = Omit<IntelReport, 'by' | 'seen'> & { later: number | null };

/** 探偵の画面（頼んだ会社だけに見せる） */
export interface IntelView {
  now: number;
  /** 地下で使えるお金 */
  money: number;
  /** 調査に払える額の下限と上限（どの額で精度が変わるかは渡さない） */
  minFee: number;
  maxFee: number;
  hidePerDay: number;
  hideMaxDays: number;
  staleMs: number;
  /** 調べられる会社（営業している、自分以外） */
  targets: { id: Id; name: string; ai: boolean }[];
  /** 自分が頼んだ報告（新しい順） */
  reports: IntelReportView[];
  /** 自分の店（秘匿中なら終わる時刻） */
  stores: { id: Id; name: string; area: string; hideEnd: number | null }[];
  /** 自分の秘匿の契約（新しい順。終わったものも少しの間） */
  hides: HideContract[];
}

export function intelView(m: MarketState, c: MarketCompany, now: number, fees: readonly number[] = INTEL.defaultFees): IntelView {
  const b = m.intel;
  const ends = hideEnds(m, c.id, now);
  return {
    now,
    money: ugMoney(c),
    minFee: fees[0]!,
    maxFee: INTEL.maxFee,
    hidePerDay: INTEL.hidePerDay,
    hideMaxDays: INTEL.hideMaxDays,
    staleMs: INTEL.staleMs,
    targets: m.companies.filter((x) => x.id !== c.id && x.status === 'active').map((x) => ({ id: x.id, name: x.name, ai: x.kind === 'ai' })),
    reports: (b?.reports ?? [])
      .filter((r) => r.by === c.id)
      .reverse()
      .map(({ by: _b, seen: _s, ...r }) => {
        const t = m.companies.find((x) => x.id === r.target && x.status === 'active');
        return { ...r, later: t ? Math.max(0, t.progress.lastProcessedGameDate - r.day) : null };
      }),
    stores: c.state.company.stores.map((e) => ({
      id: e.id,
      name: storeDisplayName(c.state, e),
      area: [locationLabel(storeLocationIn(m, e)), areaName(storeArea(c, e))].filter(Boolean).join(' '),
      hideEnd: ends[e.id] ?? null,
    })),
    hides: (b?.hides ?? []).filter((h) => h.company === c.id).reverse(),
  };
}

export type IntelResult =
  | { ok: true; view: IntelView; money: number; report?: Id; text?: string; duplicate?: boolean }
  | { ok: false; reason: string; view?: IntelView };

/** 頼めない理由（頼めるなら null）。VIP HIGH ROLLER の中（今日の入場料を払ってある）だけ */
export function intelProblem(c: MarketCompany | null, now: number): string | null {
  if (!c) return 'この市場に会社がありません';
  if (c.status !== 'active') return '営業している会社だけが頼めます';
  if (!ugInside(c, now)) return '地下にいるときだけ頼めます';
  if (c.openDay) return '営業中の日があるときは頼めません';
  if (c.ugVipDay !== jstDateKey(now)) return 'VIP HIGH ROLLER の中でだけ頼めます';
  return null;
}

/**
 * 探偵への依頼（市場のサーバーが呼ぶ）。key は同じ依頼を二度払わないための鍵（同じ鍵は一度だけ。届き直しても二重に払わない）。
 * fees は精度が変わる境目の額（本番は D1 の値）
 */
export function intelOp(m: MarketState, ownerId: string, op: IntelOp, key: string, now: number, fees: readonly number[] = INTEL.defaultFees): IntelResult {
  const c = playerCompany(m, ownerId);
  refreshIntel(m, now);
  if (c && op.k !== 'view') {
    // 同じ鍵（届き直し）: もう払ってある
    const txKey = `${op.k === 'probe' ? 'intel' : 'hide'}:${key}`;
    if (c.state.transactions.some((t) => t.key === txKey)) return { ok: true, view: intelView(m, c, now, fees), money: ugMoney(c), duplicate: true };
  }
  const bad = intelProblem(c, now);
  if (bad || !c) return { ok: false, reason: bad ?? '頼めません' };
  if (op.k === 'view') return { ok: true, view: intelView(m, c, now, fees), money: ugMoney(c) };
  if (op.k === 'probe') return probe(m, c, op.target, op.fee, key, now, fees);
  return hide(m, c, op.store, op.days, key, now, fees);
}

function probe(m: MarketState, c: MarketCompany, targetId: Id, fee: number, key: string, now: number, fees: readonly number[]): IntelResult {
  const t = m.companies.find((x) => x.id === targetId);
  if (!t || t.id === c.id || t.status !== 'active') return { ok: false, reason: '調べられる会社ではありません' };
  const lv = feeLevel(fee, fees);
  if (lv < 1 || fee > INTEL.maxFee) return { ok: false, reason: 'その額では引き受けられません' };
  const level = lv as IntelLevel;
  if (ugSpendable(c) < fee) return { ok: false, reason: `お金が足りません（${yen(fee)}）` };
  const b = bookOf(m);
  const id = `i${b.seq + 1}`;
  // 調べた時点の値（払う前に作る。相手の値は払いで変わらない）
  const facts = intelFacts(m, t, level, `${m.id}:${id}:${key}`, now);
  if (!serverCash(m, c, 'intel', -fee, `探偵への調査の依頼（${t.name}）`, `intel:${key}`)) return { ok: false, reason: '頼めませんでした' };
  b.seq++;
  const report: IntelReport = { id, by: c.id, target: t.id, targetName: t.name, level, paid: fee, at: now, day: t.progress.lastProcessedGameDate, facts };
  if (level >= 3) report.seen = intelShown(m, t, level, hiddenStoreIds(m, t.id, now)).map((e) => e.id);
  b.reports.push(report);
  // 頼んだ会社ごとに新しい keepReports 件まで
  const mine = b.reports.filter((r) => r.by === c.id);
  if (mine.length > INTEL.keepReports) {
    const drop = new Set(mine.slice(0, mine.length - INTEL.keepReports));
    b.reports = b.reports.filter((r) => !drop.has(r));
  }
  return { ok: true, view: intelView(m, c, now, fees), money: ugMoney(c), report: id, text: `${t.name}の調査の報告が届きました（LEVEL ${level}）` };
}

function hide(m: MarketState, c: MarketCompany, storeId: Id, days: number, key: string, now: number, fees: readonly number[]): IntelResult {
  if (!Number.isInteger(days) || days < 1 || days > INTEL.hideMaxDays) return { ok: false, reason: `日数は1〜${INTEL.hideMaxDays}日で選んでください` };
  const entry = c.state.company.stores.find((x) => x.id === storeId);
  if (!entry) return { ok: false, reason: '店が見つかりません' };
  const b = bookOf(m);
  const cur = b.hides.find((h) => h.company === c.id && h.store === storeId && h.status === 'active' && now < h.endAt);
  const end = (cur ? cur.endAt : now) + days * DAY;
  if (cur && end - now > INTEL.hideMaxDays * DAY) {
    const left = Math.ceil((cur.endAt - now) / DAY);
    return { ok: false, reason: `秘匿は残りが${INTEL.hideMaxDays}日までです（今は あと${left}日。延ばせるのは${Math.max(0, INTEL.hideMaxDays - left)}日まで）` };
  }
  const fee = days * INTEL.hidePerDay;
  if (ugSpendable(c) < fee) return { ok: false, reason: `お金が足りません（${yen(fee)}）` };
  const name = storeDisplayName(c.state, entry);
  if (!serverCash(m, c, 'intel', -fee, `${cur ? '店の秘匿の延長' : '店の秘匿'}（${name}・${days}日）`, `hide:${key}`)) return { ok: false, reason: '頼めませんでした' };
  if (cur) {
    cur.endAt = end;
    cur.days += days;
    cur.paid += fee;
    cur.storeName = name;
  } else {
    b.seq++;
    b.hides.push({ id: `h${b.seq}`, company: c.id, store: storeId, storeName: name, startAt: now, endAt: end, days, paid: fee, status: 'active' });
  }
  return { ok: true, view: intelView(m, c, now, fees), money: ugMoney(c), text: cur ? `${name}の秘匿を${days}日延ばしました` : `${name}を${days}日 秘匿しました` };
}
