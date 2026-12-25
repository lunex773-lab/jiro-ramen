// 共通市場: 端末から届いた1日の営業データを、サーバーが確かめる（MARKET_RANKING_PLAN.md 4 章。オーナーの判断 1a・1b）。
// prev = サーバーにある前日の確定した状態（その日の仕込みの前）、next = 端末が送ってきた次の状態、ticket = その日の条件。
//
// reject（受け取らない・前日に戻す）: 前日の状態から説明できない変化。
//   日付・企業と店舗の id・過去の日報の書き換え、取引の記録と合わないお金、記録のない資産（従業員・設備・店舗・融資・在庫）、
//   1日で動ける幅を超える能力・評判。
// flags（受け取るが順位から外す）: 同じ経済の式で出せる上限を超える値、日報とお金の記録の食い違い。
// 上限の幅は、ボットで多くの日を回した実際の値に余裕を持たせて決めている（test/verify.test.ts で「ふつうの営業では引っかからない」ことを確かめる）。

import { DEFAULT_HOURS, openMinutesOf, storeHours as storeHoursOf, todayHours } from './sim/hours';
import { BALANCE } from './data/balance';
import { EQUIPMENT } from './data/equipment';
import { STAGES } from './data/stages';
import { validateState } from './save';
import { storeReport } from './sim/company';
import { adFactor } from './sim/ads';
import { expectedDailyArrivals, priceDemandFactor } from './sim/customers';
import { fameDemandFactor } from './sim/fame';
import { finalProfit, netSales, operatingProfit } from './sim/economy';
import { repaymentCapacity } from './sim/day';
import type { DayReport, Employee, GameState, SabotageOrder, StoreEntry, StrikeOrder, Txn, TxnLedger, TxnLedgerRow } from './types';

const V = () => BALANCE.market.verify;

/** 日の条件のうち、確かめるのに使うもの */
export interface VerifyTicket {
  gameDate: number;
  /** 店の id → 客の取り合いの倍率 */
  demand: Record<string, number>;
  /** 営業中にサーバーが届けた企業間の貸し借りのお金（取引の key と金額。credit.ts） */
  credits?: { key: string; amount: number }[];
  /** その日に着弾した核ミサイル（じろ8。端末が当てたか確かめる） */
  strike?: StrikeOrder | null;
  /** その日に来た緑色の魔人の工作（統合修正 v2.0 VIP-005・006。端末が受けたか・被害の額が合うか確かめる） */
  sabotage?: SabotageOrder[];
}

export interface VerifyResult {
  /** 受け取らない理由（1つでもあれば前日に戻す） */
  reject: string[];
  /** 受け取るが順位から外す理由 */
  flags: string[];
  /** 破産で終わった日 */
  bankrupt: boolean;
}

/** 会社の日報がある最後の日（なければ s.day − 1） */
export function lastCompanyDay(s: GameState): number {
  let d = -1;
  for (const r of s.company?.history ?? []) if (r.day > d) d = r.day;
  return d >= 0 ? d : s.day - 1;
}

interface StoreView {
  id: string;
  entry: StoreEntry;
  employees: Employee[];
  equipment: GameState['equipment'];
  inventory: GameState['inventory'];
  deliveries: GameState['deliveries'];
  reputation: number;
  stage: number;
  seatsInstalled: number;
}

function storesOf(s: GameState): StoreView[] {
  return s.company.stores.map((entry) => {
    const active = entry.id === s.company.activeStoreId;
    const src = active ? s : entry.snapshot!;
    const stage = active ? s.career.stage : entry.snapshot!.stage;
    return {
      id: entry.id,
      entry,
      employees: src.employees,
      equipment: src.equipment,
      inventory: src.inventory,
      deliveries: src.deliveries,
      reputation: src.reputation,
      stage,
      seatsInstalled: src.seats.filter((x) => x.installed && x.index < (STAGES[stage]?.seats.length ?? 0)).length,
    };
  });
}

const stockValue = (st: StoreView) => st.inventory.reduce((a, l) => a + l.qty * l.unitCost, 0) + st.deliveries.reduce((a, d) => a + d.qty * d.unitCost, 0);

/** 1杯の最高の値段（設定できる上限） */
const MAX_PRICE = BALANCE.priceMax;

/** 入金になってよい取引の種類（企業間の貸し借りの入金は、届けたものだけ別に確かめる） */
const POSITIVE_TYPES: ReadonlySet<Txn['type']> = new Set<Txn['type']>(['sale', 'loan', 'equipmentSale']);
/**
 * 返金だけ入金になってよい種類（統合修正 v2.0 INV-001: 届く前の発注の取り消しは、払った額を仕入れの入金で返す）。
 * 額は下の在庫の確かめで「前の日に届く予定だった荷物＋その日の仕入れの支払い」までに抑える
 */
const REFUND_TYPES: ReadonlySet<Txn['type']> = new Set<Txn['type']>(['purchase']);
/** サーバーが営業中の端末へ届ける入金の種類（企業間の貸し借り・預金の引き出し・廃止した株式の精算）。届けた額までしか入らない */
// カジノ: 地下の勝負が終わる前に地上で次の日を始めたときの配当（company-money.ts。ふだんは営業していない間にサーバーが入れる）
// 緑色の魔人: 強盗で奪ってきた売上・取り消した依頼の返金（統合修正 v2.0 VIP-005・006。依頼者が営業中ならサーバーが届ける）
const DELIVERED_TYPES: ReadonlySet<Txn['type']> = new Set<Txn['type']>(['companyLoan', 'companyCollect', 'bankWithdraw', 'stock', 'dividend', 'mgmtFee', 'shareIssue', 'casino', 'sabotage', 'grant']);

/** 前の状態から次の状態までのお金の動き（取引の種類ごと） */
export interface MoneyFlows {
  /** ledger = 台帳の差（取引の一覧を捨てても合う）、list = 取引の一覧（台帳の前の版） */
  mode: 'ledger' | 'list';
  /** 種類ごとの [入金, 出金, 件数] の差 */
  delta: TxnLedger;
  /** すべての取引の金額の合計 */
  total: number;
  in(type: Txn['type']): number;
  out(type: Txn['type']): number;
  net(type: Txn['type']): number;
  count(type: Txn['type']): number;
}

/**
 * 前の状態から次の状態までのお金の動きを、取引の種類ごとに出す。
 * 両方に台帳があり、台帳が一覧に見える新しい取引の数以上に進んでいれば台帳の差を使う（台帳を足さない前の版の端末は一覧で）。
 * 台帳が戻っている・整数でないときは reject に理由を足す
 */
export function moneyFlows(prev: GameState, next: GameState, newTx: readonly Txn[], reject: string[]): MoneyFlows {
  const delta: TxnLedger = {};
  let mode: MoneyFlows['mode'] = 'list';
  const pl = prev.ledger;
  const nl = next.ledger;
  if (isLedger(pl) && isLedger(nl)) {
    const d: TxnLedger = {};
    let n = 0;
    let bad = false;
    for (const type of new Set([...Object.keys(pl), ...Object.keys(nl)]) as Set<Txn['type']>) {
      const a = pl[type] ?? [0, 0, 0];
      const b = nl[type] ?? [0, 0, 0];
      const row: TxnLedgerRow = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      if (row[0] < 0 || row[1] > 0 || row[2] < 0 || !row.every(Number.isInteger)) bad = true;
      if (row[0] !== 0 || row[1] !== 0 || row[2] !== 0) d[type] = row;
      n += row[2];
    }
    if (bad) reject.push('取引の台帳が戻っている');
    else if (n >= newTx.length) {
      mode = 'ledger';
      Object.assign(delta, d);
    }
  }
  if (mode === 'list') {
    for (const t of newTx) {
      const row = (delta[t.type] ??= [0, 0, 0]);
      if (t.amount >= 0) row[0] += t.amount;
      else row[1] += t.amount;
      row[2] += 1;
    }
  }
  const get = (type: Txn['type']) => delta[type] ?? [0, 0, 0];
  let total = 0;
  for (const row of Object.values(delta)) total += row[0] + row[1];
  return {
    mode,
    delta,
    total,
    in: (type) => get(type)[0],
    out: (type) => get(type)[1],
    net: (type) => get(type)[0] + get(type)[1],
    count: (type) => get(type)[2],
  };
}

function isLedger(v: unknown): v is TxnLedger {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  for (const row of Object.values(v as Record<string, unknown>)) {
    if (!Array.isArray(row) || row.length !== 3 || !row.every((x) => typeof x === 'number' && Number.isFinite(x))) return false;
  }
  return true;
}

/**
 * 端末から届いた次の状態を確かめる。prev は書き換えない（読むだけ）
 */
export function verifyCommit(prev: GameState, next: GameState, ticket: VerifyTicket): VerifyResult {
  const reject: string[] = [];
  const flags: string[] = [];
  const res = (bankrupt = false): VerifyResult => ({ reject, flags, bankrupt });
  const shape = validateState(next);
  if (shape.length > 0) {
    reject.push(`状態の形が不正: ${shape.slice(0, 3).join(', ')}`);
    return res();
  }
  const d = ticket.gameDate;
  if (next.seed !== prev.seed) reject.push('企業の種が違う');
  if (next.nextId < prev.nextId) reject.push('id の番号が戻っている');
  // 店舗: なくならない。増えたら出店の取引がある
  const prevStores = new Set(prev.company.stores.map((x) => x.id));
  const nextStores = new Set(next.company.stores.map((x) => x.id));
  // 閉めた店（じろ8）は、閉めた記録があればなくなってよい
  const closedNow = new Set((next.company.closedStores ?? []).filter((x) => x.closedDay >= prev.day && x.closedDay <= next.day).map((x) => x.id));
  for (const id of prevStores) if (!nextStores.has(id) && !closedNow.has(id)) reject.push(`店舗 ${id} がなくなっている`);
  // 取引とお金
  const prevTx = new Set(prev.transactions.map((t) => t.id));
  // 端末が届け物として入れた取引と、同じお金をサーバーが入れた取引（id は違うが、鍵・種類・額が同じ）は 1 つのお金
  const prevKey = new Map(prev.transactions.filter((t) => t.key).map((t) => [t.key, t]));
  const known = (t: Txn) => {
    const p = t.key ? prevKey.get(t.key) : undefined;
    return !!p && p.type === t.type && p.amount === t.amount;
  };
  const txIds = new Set<string>();
  const newTx: Txn[] = [];
  for (const t of next.transactions) {
    if (txIds.has(t.id)) {
      reject.push('取引の id が重複している');
      break;
    }
    txIds.add(t.id);
    if (!prevTx.has(t.id) && !known(t)) newTx.push(t);
  }
  for (const t of newTx) {
    if (!Number.isInteger(t.amount) || !Number.isFinite(t.amount)) reject.push('取引の金額が整数でない');
    if (t.day < prev.day || t.day > next.day) reject.push(`取引の日付が範囲外（${t.day}日）`);
    // 企業間の貸し借り・株式の入金は、サーバーが営業中に届けたもの（key と金額が合うもの）だけ
    const delivered = t.key ? ticket.credits?.find((x) => x.key === t.key) : undefined;
    if (t.amount > 0 && DELIVERED_TYPES.has(t.type)) {
      if (!delivered || delivered.amount !== t.amount) reject.push(`届けていない入金（${t.type}）`);
    } else if (t.amount > 0 && !POSITIVE_TYPES.has(t.type) && !REFUND_TYPES.has(t.type)) reject.push(`入金にならない取引の種類（${t.type}）`);
  }
  // お金の動き: 台帳（種類ごとの累計）の差で確かめる。取引の一覧は1日の取引が多いと古い分から捨てるため、
  // 店が多い・よく売れる会社では、その日の取引の一部が一覧から消えて「お金が合わない」と誤って受け取れなかった。
  // 前の状態に台帳がない（台帳の前の版）・台帳を足さない前の版の端末から届いたときは、今までどおり一覧で確かめる
  const flows = moneyFlows(prev, next, newTx, reject);
  if (flows.mode === 'ledger') {
    // 届けた貸し借りの入金の合計まで
    const credited = [...DELIVERED_TYPES].reduce((a, t) => a + flows.in(t), 0);
    const deliveredTotal = (ticket.credits ?? []).reduce((a, x) => a + Math.max(0, x.amount), 0);
    if (credited > deliveredTotal + V().moneyEps) reject.push('届けていない入金がある');
    for (const [type, row] of Object.entries(flows.delta)) {
      if (row[0] > 0 && !POSITIVE_TYPES.has(type as Txn['type']) && !DELIVERED_TYPES.has(type as Txn['type']) && !REFUND_TYPES.has(type as Txn['type'])) reject.push(`入金にならない取引の種類（${type}）`);
    }
  }
  const sum = flows.total;
  if (next.money !== prev.money + sum) reject.push(`お金が取引の記録と合わない（${prev.money} + ${sum} ≠ ${next.money}）`);
  const newStores = [...nextStores].filter((id) => !prevStores.has(id)).length;
  if (newStores > flows.count('store')) reject.push('出店の取引がない店舗がある');
  // 武器（地下の計画 2026-12-01）: 共通市場の会社は武器・弾・爆弾・核ミサイルを地下の闇取引所でしか買えない（市場のサーバーが入れる）。
  // 端末の1日で保管庫に増えることはない（使うと減るだけ）
  {
    if (flows.out('weapon') < 0 || flows.count('weapon') > 0) reject.push('武器は地下の闇取引所でしか買えません');
    if (flows.count('blackmarket') > 0) reject.push('闇取引所の取引は端末ではできません');
    // 探偵の調査・店の秘匿の料金（統合修正 v2.0 VIP-001〜003）は地下の VIP で市場のサーバーだけが動かす
    if (flows.count('intel') > 0) reject.push('探偵・秘匿の料金は端末ではできません');
    // 緑色の魔人への依頼の料金（統合修正 v2.0 VIP-005・006）も地下の VIP で市場のサーバーだけが動かす（入金は上の届け物だけ）
    if (flows.out('sabotage') < 0) reject.push('緑色の魔人への依頼は端末ではできません');
    // カジノの取引は、サーバーが届けた配当（届けた額まで。上の DELIVERED_TYPES）と払い（減るだけ）のほかは端末では起きない
    if (flows.count('trade') > 0) reject.push('プレイヤー間取引は端末ではできません');
    const pa = prev.armory;
    const na = next.armory;
    const owned = new Set(pa?.owned ?? []);
    if ((na?.owned ?? []).some((id) => !owned.has(id))) reject.push('買っていない武器が保管庫にある');
    for (const [id, n] of Object.entries(na?.ammo ?? {})) if (n > (pa?.ammo?.[id] ?? 0)) reject.push('買っていない弾が保管庫にある');
    // 爆弾は手に持って戻すと数が戻るので、その日のはじめの数＋手に持っていた分まで
    const heldBombs = (prev.players ?? []).filter((p) => p.hand.kind === 'weapon' && p.hand.weaponId === 'bomb').length;
    if ((na?.bombStock ?? 0) > (pa?.bombStock ?? 0) + heldBombs) reject.push('買っていない爆弾が保管庫にある');
    if ((na?.missiles ?? 0) !== (pa?.missiles ?? 0)) reject.push('弾道ミサイルZの数が変わっている');
    if ((na?.superNukes ?? 0) !== (pa?.superNukes ?? 0)) reject.push('核ミサイル超の数が変わっている');
  }
  // 核シェルター（じろ8）: 新しく備えたシェルターは支払いがある。起動したシェルターはその日の核ミサイルで起動したもの
  {
    const price = BALANCE.missile.shelterPrice;
    let bought = 0;
    for (const e of next.company.stores) {
      const p = prev.company.stores.find((x) => x.id === e.id);
      if (e.shelter?.status === 'ready' && p?.shelter?.status !== 'ready') bought += 1;
      if (e.shelter?.status === 'active' && !(p?.shelter?.status === 'active' && p.shelter.strikeId === e.shelter.strikeId)) {
        if (!ticket.strike || e.shelter.strikeId !== ticket.strike.id || ticket.strike.weapon === 'super') reject.push('ミサイルを防いでいないシェルターが起動している');
        // その日に買ってすぐ起動したシェルターも、支払いがある
        else if (p?.shelter?.status !== 'ready') bought += 1;
      }
    }
    if (bought * price > -flows.out('shelter') + V().moneyEps) reject.push('支払いのない核シェルターがある');
  }
  // その日の核ミサイル（じろ8）: 端末が当てたか（対象の店は、シェルターが守ったか、当たった記録がある）
  if (ticket.strike) {
    const sk = ticket.strike;
    if (!(next.strikesTaken ?? []).includes(sk.id)) reject.push('ミサイルの着弾が入っていない');
    else {
      for (const id of sk.stores) {
        const e = next.company.stores.find((x) => x.id === id);
        if (!e) continue;
        const ok = (e.shelter?.status === 'active' && e.shelter.strikeId === sk.id) || e.strikeHit?.strikeId === sk.id;
        if (!ok) reject.push('ミサイルの着弾が店に入っていない');
      }
    }
  }
  checkSabotage(prev, next, ticket, flows, reject);
  // 融資: 新しい融資は、融資の入金と同じ額
  const prevLoans = new Set(prev.loans.map((l) => l.id));
  const loanIn = flows.in('loan');
  const newLoans = next.loans.filter((l) => !prevLoans.has(l.id));
  if (newLoans.reduce((a, l) => a + l.principal, 0) !== loanIn) reject.push('融資の記録と入金が合わない');
  for (const l of next.loans) {
    const p = prev.loans.find((x) => x.id === l.id);
    if (p && l.remaining > p.remaining) reject.push('融資の残りが増えている');
  }
  // 新しい融資は銀行の決まりのとおり（5万円刻み・同じ利率と日数・借入の残りの合計は上限まで。債務不履行の会社は借りられない）
  if (newLoans.length > 0) {
    const L = BALANCE.loan;
    if (prev.creditBlocked) reject.push('債務不履行の会社が融資を受けている');
    for (const l of newLoans) {
      if (!Number.isInteger(l.principal) || l.principal < L.step || l.principal % L.step !== 0) reject.push('融資の額が刻みに合わない');
      if (l.dailyRate !== L.dailyRate || l.dailyPayment !== Math.ceil(l.principal / L.days)) reject.push('融資の条件が銀行の決まりと違う');
    }
    const total = next.loans.reduce((a, l) => a + l.remaining, 0);
    // 返済能力はその日の日報で変わるので、前と後の大きいほうまで許す
    const cap = Math.min(L.maxTotal, Math.max(repaymentCapacity(prev), repaymentCapacity(next)));
    if (total > cap) reject.push(`融資の残りの合計が上限（¥${cap}）を超えている`);
  }
  // 未払金は増えてよい（払えなかった分）が、消えるなら支払いの取引がある
  const prevAr = prev.arrears.reduce((a, x) => a + x.amount, 0);
  const nextAr = next.arrears.reduce((a, x) => a + x.amount, 0);
  const arPaid = -flows.out('arrearsPay');
  if (nextAr < prevAr - arPaid - V().moneyEps) reject.push('未払金が支払いなしに減っている');

  const ps = storesOf(prev);
  const ns = storesOf(next);
  // 従業員: 増えたら採用の取引がある。能力は1日に伸びる幅まで
  const prevEmp = new Map<string, Employee>();
  for (const st of ps) for (const e of st.employees) prevEmp.set(e.id, e);
  let newEmp = 0;
  const cap = BALANCE.staff.growth.dailyCap * V().skillDays + 1e-9;
  for (const st of ns) {
    for (const e of st.employees) {
      const p = prevEmp.get(e.id);
      if (!p) {
        newEmp += 1;
        continue;
      }
      for (const k of ['speed', 'cooking', 'service', 'hygiene', 'movement'] as const) {
        if (e.profile.skills[k] - p.profile.skills[k] > cap) reject.push(`${e.profile.name}の能力（${k}）が1日で伸びる幅を超えている`);
      }
      if (e.profile.wage < p.profile.wage && e.profile.employment === p.profile.employment) reject.push('従業員の日給が下がっている');
    }
  }
  if (newEmp > flows.count('hire')) reject.push('採用の取引がない従業員がいる');
  // 設備: 前からある店で増えたら、買った取引がある（新しい店の最初の設備は出店の初期費用に入っている）
  const prevEq = new Set<string>();
  for (const st of ps) for (const e of st.equipment) prevEq.add(e.id);
  let newEqPrice = 0;
  for (const st of ns) {
    if (!prevStores.has(st.id)) continue;
    for (const e of st.equipment) if (!prevEq.has(e.id)) newEqPrice += EQUIPMENT[e.type]?.price ?? 0;
  }
  const capex = -(flows.net('equipment') + flows.net('expansion') + flows.net('store') + flows.net('relocation'));
  if (newEqPrice > capex * V().equipmentSlack + V().moneyEps) reject.push('買った記録のない設備がある');
  // 拡張の段階は1日に1つまで、工事の取引がある
  for (const st of ns) {
    const p = ps.find((x) => x.id === st.id);
    if (!p) continue;
    if (st.stage > p.stage && (st.stage - p.stage > 1 || flows.count('expansion') === 0)) reject.push('工事の記録のない拡張');
    if (Math.abs(st.reputation - p.reputation) > V().reputationPerDay) reject.push(`評判が1日で動ける幅を超えている（${p.reputation.toFixed(2)} → ${st.reputation.toFixed(2)}）`);
  }
  // 在庫: 前日の在庫と届く予定の荷物の価値＋仕入れの支払いを超えない
  // 新しい店の最初の在庫は出店の初期費用に入っている（仕入れの取引はない）ので、前からある店だけで比べ、
  // 新しい店の在庫は出店の支払いまでとする（前は新しい店の在庫も数えたため、ほかの店の在庫が減らない日に出店すると受け取れなかった）
  const purchased = -flows.net('purchase');
  // 発注の取り消しの返金（仕入れの入金）は、前の日に届く予定だった荷物と、その日に払った仕入れの額までしかない
  const prevPending = ps.reduce((a, st) => a + st.deliveries.reduce((b, x) => b + x.qty * x.unitCost, 0), 0);
  if (flows.in('purchase') > prevPending - flows.out('purchase') + V().stockEps) reject.push(`取り消せる発注より多い返金（¥${Math.round(flows.in('purchase'))}）`);
  const prevStock = ps.reduce((a, st) => a + stockValue(st), 0);
  const nextStock = ns.filter((st) => prevStores.has(st.id)).reduce((a, st) => a + stockValue(st), 0);
  const newStoreStock = ns.filter((st) => !prevStores.has(st.id)).reduce((a, st) => a + stockValue(st), 0);
  if (nextStock > prevStock + purchased + V().stockEps) reject.push(`仕入れの記録より在庫が多い（¥${Math.round(nextStock - prevStock - purchased)}）`);
  if (nextStock + newStoreStock > prevStock + purchased - flows.net('store') + V().stockEps) reject.push('仕入れと出店の支払いより在庫が多い');

  // 破産で終わった日
  if (next.phase === 'bankrupt') {
    if (next.day !== prev.day && next.day !== d && next.day !== d + 1) reject.push('破産の日付が不正');
    return res(true);
  }
  // 日付と日報。営業の終わりで送った日（閉店後・その日の結果を確定した状態。じろ7 5）と、
  // 「翌日の仕込みへ」のあとに送った日（次の日の仕込みの状態。前の版の端末）のどちらも受け取る
  const closedForm = next.phase === 'closed' && next.day === d && next.finalizedDay === d;
  if (!closedForm) {
    if (next.day !== d + 1) reject.push(`日付が合わない（${d}日目の次は${d + 1}日目。届いたのは${next.day}日目）`);
    if (next.phase !== 'prep' && next.phase !== 'closed') reject.push(`営業日の途中の状態（${next.phase}）`);
  }
  const days = next.company.history.map((r) => r.day);
  if (!days.includes(d)) reject.push(`${d}日目の会社の日報がない`);
  if (days.some((x) => x > d)) reject.push(`${d}日目より先の会社の日報がある`);
  for (const r of prev.company.history) {
    const n = next.company.history.find((x) => x.day === r.day);
    if (n && (n.netSales !== r.netSales || n.operatingProfit !== r.operatingProfit || n.finalProfit !== r.finalProfit)) {
      reject.push(`${r.day}日目の会社の日報が書き換えられている`);
      break;
    }
  }
  if (reject.length > 0) return res();

  // ここから先は上限と食い違い（受け取るが順位から外す）
  const cr = next.company.history.find((x) => x.day === d)!;
  const reports: { entry: StoreEntry; r: DayReport }[] = [];
  for (const entry of next.company.stores) {
    const r = storeReport(next, entry, d);
    if (r) reports.push({ entry, r });
  }
  // その日に閉めた店の日報（会社の日報に入っている。じろ8）
  for (const x of next.company.closedStores ?? []) {
    if (x.closedDay !== d || x.lastReport?.day !== d) continue;
    const entry = { id: x.id, name: x.name, propertyId: x.propertyId, openedDay: x.openedDay, managerId: null, policy: {}, snapshot: null } as unknown as StoreEntry;
    reports.push({ entry, r: x.lastReport });
  }
  // 日報の中の計算
  for (const { entry, r } of reports) {
    if (r.operatingProfit !== operatingProfit(r) || (r.netSales ?? netSales(r)) !== netSales(r) || (r.finalProfit ?? finalProfit(r)) !== finalProfit(r)) flags.push(`${entry.name}の日報の計算が合わない`);
    for (const k of ['sales', 'refunds', 'cogs', 'waste', 'wages', 'rent', 'upkeep', 'utilities', 'repairs', 'hiring', 'interest', 'served', 'customers', 'balked', 'lost'] as const) {
      const v = r[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
        flags.push(`${entry.name}の日報の値（${k}）が不正`);
        break;
      }
    }
  }
  const sumLines = cr.stores.reduce((a, x) => a + x.netSales, 0);
  const sumReports = reports.reduce((a, x) => a + (x.r.netSales ?? netSales(x.r)), 0);
  if (cr.netSales !== sumLines || cr.netSales !== sumReports) flags.push('会社の日報と店の日報の売上が合わない');
  if (cr.operatingProfit !== reports.reduce((a, x) => a + x.r.operatingProfit, 0)) flags.push('会社の日報と店の日報の営業利益が合わない');
  // 売上は売上の取引と同じ（日報の売上を水増しできない）
  // 台帳: 前の状態のあとの売上はすべてその日（d）のもの（前の状態は前の日の確定のあと。閉店後は売上が立たない）
  const saleTx = flows.mode === 'ledger' ? flows.net('sale') : newTx.filter((t) => t.type === 'sale' && t.day === d).reduce((a, t) => a + t.amount, 0);
  const salesInReports = reports.reduce((a, x) => a + x.r.sales, 0);
  if (Math.abs(saleTx - salesInReports) > V().moneyEps) flags.push(`日報の売上（¥${salesInReports}）が売上の取引（¥${saleTx}）と合わない`);
  // 上限: 席・客の見込み・値段
  for (const { entry, r } of reports) {
    const st = ns.find((x) => x.id === entry.id);
    // その日に閉めた店は席の数がもうわからない（会社の日報の合計だけ確かめる）
    if (!st) continue;
    // 1席の上限は11〜15時（4時間）の値。営業時間が長い店は時間に比例させる（じろ1 5.1）
    const hf = Math.max(1, openMinutesOf(entry.hours ?? DEFAULT_HOURS) / openMinutesOf(DEFAULT_HOURS));
    const seatsMax = Math.max(st.seatsInstalled, STAGES[st.stage]?.seats.length ?? 0) * V().servedPerSeat * hf + V().servedSlack;
    if (r.served > seatsMax) flags.push(`${entry.name}: 提供（${r.served}杯）が席数の上限（${Math.round(seatsMax)}杯）を超える`);
    if (r.sales > r.served * MAX_PRICE + V().moneyEps) flags.push(`${entry.name}: 売上が提供×最高の値段を超える`);
  }
  // 知名度が1日で上がりすぎている（大バズ・神話級の伝説が重なっても届かない幅）
  const awUp = (next.fame?.awareness ?? 0) - (prev.fame?.awareness ?? 0);
  if (next.company.activeStoreId === prev.company.activeStoreId && awUp > V().awarenessPerDay) flags.push(`知名度が1日で上がりすぎている（+${awUp.toFixed(1)}）`);
  const active = reports.find((x) => x.entry.id === next.company.activeStoreId && x.r.managed === undefined);
  // 見込みは、その日にプレイヤーがいた店の前の日の中身で出す（前の日の閉店後に店を移った日は、前の状態ではしまってある店。
  // 前は移る前の店の中身で出していたので、移った日の来客が上限を超えたことになり、順位から外れていた）
  const pv = active ? storeAsActive(prev, active.entry.id) : null;
  if (active && pv) {
    const bound = arrivalBound(morningOf(pv, d), next, ticket.demand[active.entry.id] ?? 1, active.r.ads ?? 0, d);
    const came = active.r.customers + active.r.balked;
    if (came > bound) flags.push(`来客（${came}人）が見込みの上限（${Math.round(bound)}人）を超える`);
  }
  return res();
}

/**
 * 前の状態を、その店にプレイヤーがいる形で見る（読むだけの浅い複製。店の中身を差し替える）。前の状態になかった店は null
 */
function storeAsActive(prev: GameState, storeId: string): GameState | null {
  if (prev.company.activeStoreId === storeId) return prev;
  const entry = prev.company.stores.find((x) => x.id === storeId);
  const snap = entry?.snapshot;
  if (!snap) return null;
  const { stage, ...rest } = snap;
  return { ...prev, ...rest, career: { ...prev.career, stage }, company: { ...prev.company, activeStoreId: storeId } } as GameState;
}

/**
 * プレイヤーがいる店の、その日の来客（入った客＋帰った客）の上限。
 * 同じ式（arrivalRate を営業時間で積分。イベントの効果を入れる）で、値段を下げた分・評判が上がった分の余裕を足す
 */
export function arrivalBound(prev: GameState, next: GameState, demand: number, ads = 0, day = prev.day): number {
  // その日に払った広告費の分も入れる（開店の前の状態では、まだ払っていない）
  const base = expectedDailyArrivals(prev, { events: true }) * adFactor(ads);
  const priceUp = Math.max(1, priceDemandFactor(next) / Math.max(0.05, priceDemandFactor(prev)));
  // 知名度・話題性（じろ7 Phase 7）: 翌朝の動画の公開・営業中の伝説で上がった分を許す。営業中は上がるだけ（薄れるのは朝だけ）なので、
  // その日の終わりの値がその日のいちばん高い値になる
  const fameUp = Math.max(1, fameDemandFactor(next) / Math.max(0.05, fameDemandFactor(prev)));
  return base * priceUp * fameUp * buzzAllowance(next, day) * Math.max(0, demand) * V().arrivalMult + V().arrivalSlack;
}

/**
 * 営業日 day の朝として見た前日の状態。サーバーにある前日の状態が閉店後（営業の終わりで送った日。じろ7 5）なら、
 * 日付と今日の営業時間だけを次の日の朝に合わせた浅い複製（客の見込みの曜日・営業時間を合わせる。元の状態は変えない）
 */
function morningOf(prev: GameState, day: number): GameState {
  if (prev.phase !== 'closed' || prev.day === day) return prev;
  return { ...prev, day, openT: 0, todayHours: JSON.parse(JSON.stringify(storeHoursOf(prev))) as GameState['todayHours'] };
}

/**
 * その日に SNS のバズが起きていたら、バズの分の来客の余裕（朝の状態の見込みには入らない）。
 * バズは1〜3時間（じろ1 5.9）なので、いちばん長いときの倍率まで許す: 1 + (倍率 − 1) × 最長の時間 ÷ 営業時間
 */
function buzzAllowance(next: GameState, day: number): number {
  const B = BALANCE.events.buzz;
  if (next.events?.stats.sns_buzz?.lastDay !== day) return 1;
  const dayMin = openMinutesOf(todayHours(next));
  return 1 + (B.arrivalMult - 1) * Math.min(1, B.durationMinTo / dayMin);
}

/**
 * 緑色の魔人の工作（統合修正 v2.0 VIP-005・006）: その日の工作をすべて受けたか、奪われた額・壊された店・営業妨害が
 * 日の条件と合うか、壊された店がお金を払わずに直っていないか・営業していないか、再建費の支払いが合うか
 */
function checkSabotage(prev: GameState, next: GameState, ticket: VerifyTicket, flows: MoneyFlows, reject: string[]): void {
  const orders = ticket.sabotage ?? [];
  const eps = V().moneyEps;
  const log = new Map((next.sabotageLog ?? []).map((x) => [x.id, x]));
  let robbed = 0;
  for (const o of orders) {
    const card = log.get(o.id);
    if (!card) {
      reject.push('緑色の魔人の工作が入っていない');
      continue;
    }
    if (card.storeId !== o.storeId || card.level !== o.level || (card.success && !o.success)) reject.push('緑色の魔人の工作の中身が違う');
    const r = card.robbed ?? 0;
    if (r < 0 || !Number.isFinite(r) || r > (o.level === 2 && o.success ? (o.loot?.amount ?? 0) : 0) + eps) reject.push('緑色の魔人に奪われた額が合わない');
    robbed += Math.max(0, r);
  }
  if (Math.abs(-flows.out('robbery') - robbed) > eps) reject.push('緑色の魔人に奪われたお金が記録と合わない');
  if (flows.in('robbery') > 0) reject.push('入金にならない取引の種類（robbery）');
  const d = ticket.gameDate;
  let paid = 0;
  for (const e of next.company.stores) {
    const p = prev.company.stores.find((x) => x.id === e.id);
    const w = e.wreck;
    const pw = p?.wreck;
    if (w) {
      if (!pw || pw.id !== w.id) {
        // 新しく壊された: その日の店舗破壊の成功と同じ id・店・再建費
        const o = orders.find((x) => x.id === w.id);
        if (!o || o.level !== 3 || !o.success || o.storeId !== e.id || (o.rebuild !== undefined && o.rebuild !== w.cost)) reject.push('工作の記録のない壊された店がある');
        if (w.paidDay !== undefined) paid += w.cost;
      } else {
        if (w.cost !== pw.cost) reject.push('再建費が変わっている');
        if (pw.paidDay !== undefined && w.paidDay !== pw.paidDay) reject.push('再建の工事の日が変わっている');
        if (pw.paidDay === undefined && w.paidDay !== undefined) paid += w.cost;
      }
    }
    if (pw && pw.paidDay === undefined) {
      // 前の日から壊れたまま（再建費が未払い）: 払わずに直っていない・その日は営業していない
      if (!w || w.id !== pw.id) reject.push('再建費を払わずに直った店がある');
      const r = storeReport(next, e, d);
      if (r && r.sales > 0) reject.push('壊された店が営業している');
    }
    const h = e.harass;
    const ph = p?.harass;
    // 次の日の朝まで進めて送った日（前の版の端末）は、前の日で終わった営業妨害が朝に消えている
    if (ph && ph.untilDay >= next.day && (!h || h.untilDay < ph.untilDay || h.mult > ph.mult)) reject.push('営業妨害が途中で消えている');
    if (h && (!ph || ph.id !== h.id)) {
      const o = orders.find((x) => x.id === h.id);
      if (!o || o.level !== 1 || !o.success || o.storeId !== e.id) reject.push('工作の記録のない営業妨害がある');
    }
  }
  if (Math.abs(-flows.out('rebuild') - paid) > eps) reject.push('再建費の支払いが合わない');
}
