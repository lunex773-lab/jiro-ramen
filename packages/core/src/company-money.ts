// 会社のお金の流れ（共通市場。オーナーの指示 2026-12-08「お金の流れを一元的に管理」「裏カジノで稼いだものはそのまま地上でも一致するように」）
//
// 会社の状態（お金・取引・保管庫）を動かすのは、次の 2 つだけ:
//   1. 端末: その日の営業（と閉店後の作業）。日の終わりにまとめて送り、サーバーが前の日の状態から確かめて受け取る（market.ts commitDay・verify.ts）
//   2. サーバー: このファイルの commitServerOp（とその上の serverCash）を通るものだけ
//        ・企業間の貸し借り・銀行（credit.ts payInCompany / payOutCompany → 端末で営業中なら届け物、そうでなければここ）
//        ・地下カジノの賭け金・配当・チンチロのツケ（underground/market-link.ts casinoMoney）
//        ・闇取引所（underground/blackmarket.ts）・プレイヤー間取引（underground/trade.ts）・核ミサイルを撃つ（market-missile.ts）
//        ・JIRO BANK の預金・引き出し（bank/ops.ts）
//        ・SELECTION POKER の店舗の卓で動いた店（underground/selection-market.ts。店の中身の付け直しは store-move.ts）
//
// サーバーが動かすと会社の状態の版が 1 つ進み、同じ動き（差分）を記録に残す。
// 端末は、版が進んだとき（地下から戻った・開店しようとしたら版が違った）に、まるごと読み直す代わりに差分だけを受け取り、
// サーバーと同じ関数（applyServerOp）で手元の状態に入れる。だから:
//   ・閉店後に手元でした変更（掃除・発注・設備の購入など。まだ送っていない）が消えない（前は前の日の営業後に戻っていた）
//   ・地下で動いたお金が、そのまま地上の所持金に入る（前は次の日を始めるまで地上の所持金が古いままだった）
// サーバーが作る取引の id は「S」＋鍵（端末の取引の id（T＋番号）とぶつからない）。差分の記録がつながらない
// （日の確定・0時の計算・経営の画面の操作など、まるごと替わった）ときだけ、まるごと読み直す

import type { MarketCompany, MarketState } from './market';
import type { Arrear, GameState, Id, StoreEntry, Txn, TxnType } from './types';
import { pushTxn, recordPL, type PLField } from './sim/economy';
import { storeDigest } from './store-move';

/** 保管庫の動き（足す・減らす） */
export interface ArmoryDelta {
  /** 持つようになった武器 */
  add?: string[];
  /** 手放した武器 */
  remove?: string[];
  /** 弾（武器の id → 増減） */
  ammo?: Record<string, number>;
  bombs?: number;
  /** 弾道ミサイルZ */
  missiles?: number;
  /** 核ミサイル超 */
  superNukes?: number;
}

/**
 * 店の動き（SELECTION POKER の店舗の卓。2026-12-22）。out: 渡した店（sig は渡したときの中身の印。端末の中身と違えば、端末はまるごと読み直す）、
 * in: 受け取った店の中身、inIds: 差分の記録に残す受け取った店の id（中身は会社の状態にあるので、端末へ送るときに入れる。記録を大きくしない）
 */
export interface StoreMoveDelta {
  out?: { id: Id; sig: string }[];
  in?: StoreEntry[];
  inIds?: Id[];
}

/** サーバーが会社の状態を動かした 1 回分の差分（版 f → t） */
export interface ServerOp {
  f: number;
  t: number;
  /** 入れた取引（id・鍵はサーバーが決めたもの。同じ取引は二度入れない） */
  tx?: Txn[];
  /** 損益に計上した額（現金は tx で動く） */
  pl?: Partial<Record<PLField, number>>;
  arm?: ArmoryDelta;
  /** 足した未払金（地下のチンチロのツケ。id はサーバーが鍵から決める。同じ id は二度足さない） */
  ar?: Arrear[];
  /** 企業間の貸し借りの残り（credit.ts refreshCreditBook）。owed・lent が 0 で blocked が null なら消す */
  credit?: { owed: number; lent: number; blocked: string | null };
  /** 預金の写し（JIRO BANK。dep = 預金残高・x = 送金の差し引きの累計。どちらも 0 なら消す） */
  bank?: { dep: number; x: number };
  /** 動いた店 */
  st?: StoreMoveDelta;
}

export type ServerOpBody = Omit<ServerOp, 'f' | 't'>;

/** 1 社の差分の記録に残す数（多すぎる分は古い方から捨てる。捨てた所より前の版の端末は、まるごと読み直す） */
export const JOURNAL_MAX = 300;

/** サーバーが作る取引（id は鍵から作り、会社の状態の番号（nextId）を使わない） */
export function serverTxn(s: GameState, type: TxnType, amount: number, memo: string, key: string): Txn {
  return { id: `S${key}`, day: s.day, t: Math.round((s.t ?? 0) * 10) / 10, type, amount: Math.round(amount), memo, key };
}

/** 保管庫の動きを入れる */
function applyArmory(s: GameState, d: ArmoryDelta): void {
  const a = (s.armory ??= { doorOpen: false, bombs: [] });
  if (d.add?.length || d.remove?.length) {
    const rm = new Set(d.remove ?? []);
    a.owned = [...new Set([...(a.owned ?? []).filter((w) => !rm.has(w)), ...(d.add ?? [])])];
  }
  if (d.ammo) {
    const ammo = { ...(a.ammo ?? {}) };
    for (const [id, n] of Object.entries(d.ammo)) ammo[id] = Math.max(0, (ammo[id] ?? 0) + n);
    a.ammo = ammo;
  }
  if (d.bombs) a.bombStock = Math.max(0, (a.bombStock ?? 0) + d.bombs);
  if (d.missiles) a.missiles = Math.max(0, (a.missiles ?? 0) + d.missiles);
  if (d.superNukes) a.superNukes = Math.max(0, (a.superNukes ?? 0) + d.superNukes);
}

/**
 * 差分を状態に入れる（サーバーと端末の両方が使う。同じ式なので、入れたあとのお金・台帳・保管庫は同じになる）。
 * 取引がもうある（同じ id・鍵）なら、その差分はもう入っている（二度入れない）
 */
export function applyServerOp(s: GameState, op: ServerOpBody): void {
  const txs = op.tx ?? [];
  if (txs.length > 0 && txs.every((t) => s.transactions.some((x) => x.id === t.id || x.key === t.key))) return;
  for (const t of txs) pushTxn(s, t);
  if (op.pl) for (const [k, v] of Object.entries(op.pl) as [PLField, number][]) if (v) recordPL(s, k, v);
  if (op.arm) applyArmory(s, op.arm);
  if (op.ar) for (const a of op.ar) if (!s.arrears.some((x) => x.id === a.id)) s.arrears.push({ ...a });
  if (op.credit) {
    const { owed, lent, blocked } = op.credit;
    if (owed === 0 && lent === 0) delete s.companyCredit;
    else s.companyCredit = { owed, lent };
    if (blocked) s.creditBlocked = blocked;
    else delete s.creditBlocked;
  }
  if (op.bank) {
    if (op.bank.dep === 0 && op.bank.x === 0) delete s.bank;
    else s.bank = { ...op.bank };
  }
  if (op.st) {
    const out = new Set((op.st.out ?? []).map((x) => x.id));
    if (out.size > 0) s.company.stores = s.company.stores.filter((e) => !out.has(e.id));
    for (const e of op.st.in ?? []) if (!s.company.stores.some((x) => x.id === e.id)) s.company.stores.push(JSON.parse(JSON.stringify(e)) as StoreEntry);
  }
}

/**
 * この差分を手元の状態に入れられないなら true（端末はまるごと読み直す）: 渡した店に手元で入っている・渡した店の中身が
 * サーバーと違う（異動・設備の売買などを手元でしていた）。ふつうは、手を加えた店は賭けられないので起きない
 */
export function serverOpConflict(s: GameState, op: ServerOpBody): boolean {
  return (op.st?.out ?? []).some((x) => {
    const e = s.company.stores.find((y) => y.id === x.id);
    return !!e && (e.id === s.company.activeStoreId || storeDigest(e) !== x.sig);
  });
}

/** サーバーが会社の状態を動かす（ただ一つの入口）: 入れて、状態の版を上げ、差分の記録に残す */
export function commitServerOp(m: MarketState, c: MarketCompany, body: ServerOpBody): void {
  const f = c.progress.stateVersion;
  applyServerOp(c.state, body);
  c.progress.stateVersion = f + 1;
  const list = ((m.journals ??= {})[c.id] ??= []);
  // 前の差分とつながらない（記録に残さない変更で版が進んでいた）: 前の記録はもう使えない
  if (list.length > 0 && list[list.length - 1]!.t !== f) list.length = 0;
  const { st, ...rest } = body;
  list.push({ f, t: f + 1, ...rest, ...(st ? { st: { ...(st.out ? { out: st.out } : {}), ...(st.in ? { inIds: st.in.map((e) => e.id) } : {}) } } : {}) });
  if (list.length > JOURNAL_MAX) list.splice(0, list.length - JOURNAL_MAX);
}

/** サーバーがお金を動かす（取引 1 つ。key で二重にしない）。もうあれば false */
export function serverCash(m: MarketState, c: MarketCompany, type: TxnType, amount: number, memo: string, key: string, extra: Omit<ServerOpBody, 'tx'> = {}): boolean {
  if (c.state.transactions.some((t) => t.key === key)) return false;
  commitServerOp(m, c, { tx: [serverTxn(c.state, type, amount, memo, key)], ...extra });
  return true;
}

/**
 * 端末が持っている版（since）から今の版までの差分。同じ版なら空。つながらない（記録がない・記録に残さない変更があった）なら null
 * （端末はまるごと読み直す）
 */
export function opsSince(m: MarketState, c: MarketCompany, since: number): ServerOp[] | null {
  const cur = c.progress.stateVersion;
  if (since === cur) return [];
  if (!Number.isInteger(since) || since > cur) return null;
  const list = m.journals?.[c.id] ?? [];
  const i = list.findIndex((o) => o.f === since);
  if (i < 0) return null;
  const out: ServerOp[] = [];
  let v = since;
  for (let j = i; j < list.length; j++) {
    const o = list[j]!;
    if (o.f !== v) return null;
    out.push(withStores(c.state, o));
    v = o.t;
    if (v === cur) return out;
  }
  return null;
}

/** 受け取った店の中身を、今の会社の状態から入れる（そのあとまた渡した店は、もうないので入れない。渡した差分があとに続く） */
function withStores(s: GameState, o: ServerOp): ServerOp {
  if (!o.st?.inIds) return o;
  const { inIds, ...st } = o.st;
  return { ...o, st: { ...st, in: inIds.flatMap((id) => s.company.stores.find((e) => e.id === id) ?? []) } };
}

/** 会社の状態をまるごと替えた（日の確定・0時の計算）: 差分の記録を捨てる */
export function dropJournal(m: MarketState, c: MarketCompany): void {
  if (m.journals?.[c.id]) delete m.journals[c.id];
}

/**
 * お金の元手 = 所持金 − 台帳（取引の種類ごとの累計）の合計。
 * お金は取引と一緒にしか動かない（sim/economy.ts の appendTxn）ので、会社ができてからずっと同じはず
 */
export function moneyBase(s: GameState): number {
  let sum = 0;
  for (const row of Object.values(s.ledger ?? {})) sum += row[0] + row[1];
  return s.money - sum;
}

/**
 * 残高と台帳の合計が合っているか（オーナーの判断 2026-12-17: 確かめて記録するだけ。お金も計算の結果も変えない）。
 * 前に確かめたときからの食い違い（円。0 = 合っている）を返し、今の元手を覚える（同じ食い違いは 1 回だけ知らせる）
 */
export function checkMoney(c: MarketCompany): number {
  const base = moneyBase(c.state);
  const was = c.moneyBase;
  c.moneyBase = base;
  return was === undefined ? 0 : base - was;
}
