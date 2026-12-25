// JIRO BANK（docs/BANK_PLAN.md 7 章）: 口座の開設・預金・引き出し・送金・自動の支払い・口座を閉じる。市場のサーバーだけが動かす。
//
// 会社のお金は、今あるただ一つの入口（company-money.ts）と、営業中の端末への届け物（credit.ts）で動かす。
//   預金: 会社のお金を出す → 出せたら残高に足す（営業中は、端末がお金を出したと返事をしてから足す）
//   引き出し: 残高から引く → 会社のお金に入れる（営業中は端末へ届ける）
//   送金: 口座から口座へ（会社のお金は動かない）
// 会社の状態には預金の写し（GameState.bank）を置く。決めるのはサーバーだけで、端末の値は使わない。
//   dep = 残高 ＋ 会社のお金に入れている途中の引き出し ＋ 会社のお金から出たが、まだ残高に足していない預金
//   x   = 受け取った送金 − 送った送金 の累計（ランキングの企業価値から除く。オーナーの判断 2026-12-25）

import type { GameState, Id } from '../types';
import type { MarketCompany, MarketState } from '../market';
import { validCheckpoint } from '../market';
import { ackDeliveries, companyBusy, deliveriesOf, onBookRefresh, onDeliveryThen, payInCompany, payOutCompany, settleIdle } from '../credit';
import { commitServerOp, serverCash } from '../company-money';
import { hashString } from '../util';
import { BANK } from './config';
import { newBank, newBankLog, type BankAccount, type BankLog, type BankState, type BankTxKind } from './model';
import { bankAdvance, creditInterest, nextBankId, pushLog, settleInterest } from './interest';
import { refreshRate } from './rate';

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

export type BankOp =
  /** 口座を開く */
  | { k: 'open' }
  | { k: 'deposit'; amount: number }
  /** 引き出し（amount が null なら全額。auto は期限を過ぎた支払いのための自動の引き出し） */
  | { k: 'withdraw'; amount: number | null; auto?: boolean }
  | { k: 'transfer'; to: Id; amount: number };

export type BankOpResult = { ok: true; text: string; amount?: number; pending?: boolean } | { ok: false; reason: string };

/** 端末からの操作の形を確かめる（だめなら null） */
export function parseBankOp(v: unknown): BankOp | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const amount = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 1 && x <= BANK.maxAmount;
  if (o.k === 'open') return { k: 'open' };
  if (o.k === 'deposit' && amount(o.amount)) return { k: 'deposit', amount: o.amount };
  if (o.k === 'withdraw' && (o.amount === null || amount(o.amount))) return { k: 'withdraw', amount: o.amount, ...(o.auto === true ? { auto: true } : {}) };
  if (o.k === 'transfer' && amount(o.amount) && typeof o.to === 'string' && o.to.length > 0 && o.to.length <= 64) return { k: 'transfer', to: o.to, amount: o.amount };
  return null;
}

/** 銀行（なければ開業する）。時計を now まで進める */
export function bankOf(m: MarketState, now: number): { b: BankState; log: BankLog } {
  const log = (m.bankLog ??= newBankLog());
  if (!m.bank) {
    m.bank = newBank(now);
    refreshRate(m.bank, now);
  }
  bankAdvance(m.bank, log, now);
  return { b: m.bank, log };
}

/** 口座番号（店番 3 桁 − 7 桁。市場の中で重ならない） */
function accountNo(m: MarketState, b: BankState, id: Id): string {
  const used = new Set(Object.values(b.accounts).map((a) => a.no));
  for (let i = 0; ; i++) {
    const h = hashString(`${m.seed}:bank:${id}:${i}`) >>> 0;
    const no = `001-${String(1_000_000 + (h % 9_000_000))}`;
    if (!used.has(no)) return no;
  }
}

function openAccount(m: MarketState, b: BankState, c: MarketCompany, now: number, joined: boolean): BankAccount {
  const a: BankAccount = { id: c.id, no: accountNo(m, b, c.id), openedAt: now, joined: joined ? now : null, bal: 0, idx: b.idx, rem: 0, due: 0, cum: 0, x: c.state.bank?.x ?? 0, h: [] };
  b.accounts[c.id] = a;
  return a;
}

/** 残高を動かして、取引の記録に残す（利息は先に残高へ入れる） */
function move(b: BankState, log: BankLog, a: BankAccount, k: BankTxKind, amt: number, now: number, who?: string): void {
  a.bal += amt;
  b.dep += amt;
  pushLog(log.tx, a.id, { id: nextBankId(b), at: now, k, amt, bal: a.bal, ...(who ? { who } : {}) }, BANK.keepTx);
}

/**
 * 今預けられる額の上限（サーバーが確かめたお金だけ）。営業中は、その日の始まりのお金に、その日に届けたお金を足し引きした額。
 * 端末だけが知っている今日の売上はまだ入れない（確かめる前のお金を預けてほかの人へ送り、その日を取り消すと、お金が増えてしまうため）
 */
export function depositable(m: MarketState, c: MarketCompany): number {
  let sum = c.state.money;
  if (companyBusy(c)) {
    for (const d of deliveriesOf(m)) {
      if (d.companyId !== c.id || d.status === 'refused') continue;
      if (d.amount < 0 || d.status === 'applied') sum += d.amount;
    }
  }
  return Math.max(0, Math.floor(sum));
}

/** 途中のセーブの中身のお金から、この日に届けたお金を除いた額（CheckpointMeta.own） */
export function checkpointOwn(m: MarketState, c: MarketCompany, s: GameState): number {
  const on = new Set(s.appliedCredits ?? []);
  let own = Math.floor(s.money);
  for (const d of deliveriesOf(m)) if (d.companyId === c.id && on.has(d.id)) own -= d.amount;
  return own;
}

/**
 * 営業中の日がある会社の、店を開いていない端末の手元のお金: 最後の途中のセーブ（なければサーバーの状態）に、この日に動いたお金を足し引きした額。
 * 次に店を開いた端末は、ここから始まる（DayTicket.applied）。まだ返事を待っている届け物は入れない。分からなければ null（前の版の途中のセーブ）
 */
export function awayMoney(m: MarketState, c: MarketCompany): number | null {
  const cp = validCheckpoint(c);
  const own = cp ? cp.own : c.state.money;
  if (typeof own !== 'number' || !Number.isFinite(own)) return null;
  let sum = own;
  for (const d of deliveriesOf(m)) if (d.companyId === c.id && d.status === 'applied') sum += d.amount;
  return Math.max(0, sum);
}

/** 店を開いていない端末からの操作: 返事を待っている銀行の届け物を、入れたことにして残高を動かす。手元のお金が分からない・足りないときは待つ（false） */
function settleAway(m: MarketState, c: MarketCompany, now: number): boolean {
  const hand = awayMoney(m, c);
  if (hand === null) return false;
  const wait = deliveriesOf(m).filter((d) => d.companyId === c.id && d.status === 'pending' && (d.type === 'bankDeposit' || d.type === 'bankWithdraw'));
  if (wait.reduce((a, d) => a + d.amount, hand) < 0) return false;
  if (wait.length > 0) ackDeliveries(m, c, wait.map((d) => ({ id: d.id, applied: true })), now);
  return true;
}

/** まだ残高・会社のお金に入り切っていない額（営業中の端末との間を動いているお金） */
function inTransit(m: MarketState, c: MarketCompany): number {
  let sum = 0;
  for (const d of deliveriesOf(m)) {
    if (d.companyId !== c.id || d.status !== 'pending') continue;
    const on = (c.state.appliedCredits ?? []).includes(d.id);
    if (d.type === 'bankWithdraw' && !on) sum += d.amount;
    else if (d.type === 'bankDeposit' && on) sum -= d.amount;
  }
  return sum;
}

/** 会社の状態に置く預金の写し（口座がなく、送金の累計もなければ null） */
export function bankMirror(m: MarketState, c: MarketCompany): { dep: number; x: number } | null {
  const a = m.bank?.accounts[c.id];
  const dep = (a?.bal ?? 0) + inTransit(m, c);
  const x = a?.x ?? c.state.bank?.x ?? 0;
  return dep === 0 && x === 0 ? null : { dep, x };
}

/** 営業中でない会社の写しを、今の残高に合わせる（変わった会社だけ版を上げる） */
export function refreshBankMirrors(m: MarketState): void {
  if (!m.bank) return;
  for (const c of m.companies) {
    if (c.kind !== 'player' || companyBusy(c)) continue;
    const to = bankMirror(m, c);
    const was = c.state.bank;
    if ((was?.dep ?? 0) === (to?.dep ?? 0) && (was?.x ?? 0) === (to?.x ?? 0)) continue;
    commitServerOp(m, c, { bank: to ?? { dep: 0, x: 0 } });
  }
}

/**
 * プレイヤーの会社の操作。device は営業中の端末の手元のお金（足りないときに、その場で理由つきで断るため）。
 * away は店を開いていない端末（市場の画面）からの操作: 営業中の日が残っていても、お金を受け取る端末がいないので、返事を待たずにその場で動かす
 * （次に店を開いた端末は、日の条件と一緒に受け取る。オーナーの報告 2026-12-25「預けても手持ちのお金が変わらない」）
 */
export function bankOp(m: MarketState, c: MarketCompany, op: BankOp, now: number, device?: number, away = false): BankOpResult {
  if (c.kind !== 'player' || c.status !== 'active') return { ok: false, reason: '営業しているプレイヤーの会社だけが利用できます' };
  const { b, log } = bankOf(m, now);
  settleIdle(m, c, now);
  // 前の版で市場の画面から預けて、店を開くのを待っていた分があれば、先に動かす
  const absent = away && companyBusy(c) && settleAway(m, c, now);
  let r = run(m, b, log, c, op, now, device ?? (absent ? awayMoney(m, c)! : undefined));
  if (r.ok && r.pending && absent && settleAway(m, c, now)) {
    r = { ok: true, text: op.k === 'deposit' ? `${yen(op.amount)} を預け入れました` : r.text, ...(r.amount !== undefined ? { amount: r.amount } : {}) };
  }
  if (r.ok) {
    refreshRate(b, now);
    refreshBankMirrors(m);
  }
  return r;
}

function run(m: MarketState, b: BankState, log: BankLog, c: MarketCompany, op: BankOp, now: number, device?: number): BankOpResult {
  const own = b.accounts[c.id];
  if (op.k === 'open') {
    if (own?.joined != null) return { ok: false, reason: 'もう口座があります' };
    if (own) own.joined = now;
    const a = own ?? openAccount(m, b, c, now, true);
    if (!own) pushLog(log.tx, a.id, { id: nextBankId(b), at: now, k: 'open', amt: 0, bal: 0 }, BANK.keepTx);
    return { ok: true, text: `口座を開設しました（口座番号 ${a.no}）` };
  }
  if (!own) return { ok: false, reason: '口座がありません。先に口座を開設してください' };
  if (op.k === 'deposit') {
    if (typeof device === 'number' && Number.isFinite(device)) {
      const waiting = deliveriesOf(m).reduce((a, d) => (d.companyId === c.id && d.status === 'pending' && d.amount < 0 ? a - d.amount : a), 0);
      if (device - waiting < op.amount) return { ok: false, reason: `お金が足りません（手元のお金 ${yen(device)}${waiting > 0 ? ` のうち ${yen(waiting)} は、先の支払いに使います` : ''}）` };
    }
    const sure = depositable(m, c);
    if (sure < op.amount) {
      return { ok: false, reason: companyBusy(c) ? `今日の売上は、営業を終えてから預けられます（今預けられるのは ${yen(sure)} まで）` : `お金が足りません（今 ${yen(sure)}）` };
    }
    if (own.joined == null) own.joined = now;
    const id = nextBankId(b);
    const r = payOutCompany(m, c, op.amount, 'bankDeposit', 'JIRO BANK へ預け入れ', `bank:dep:${id}`, `bankdep:${id}`, now);
    if (r === 'short') return { ok: false, reason: `お金が足りません（今 ${yen(c.state.money)}）` };
    if (r === 'pending') return { ok: true, text: `${yen(op.amount)} を預け入れます`, amount: op.amount, pending: true };
    credit(b, log, own, op.amount, now);
    return { ok: true, text: `${yen(op.amount)} を預け入れました`, amount: op.amount };
  }
  creditInterest(b, log, own, now);
  if (op.k === 'withdraw') {
    const amt = op.amount ?? own.bal;
    if (amt <= 0) return { ok: false, reason: '引き出せる預金がありません' };
    if (own.bal < amt) return { ok: false, reason: `預金残高が足りません（今 ${yen(own.bal)}）` };
    takeOut(m, b, log, c, own, amt, op.auto ? 'cover' : 'withdraw', now);
    return { ok: true, text: op.auto ? `期限を過ぎた支払いのため、預金から ${yen(amt)} を引き出しました` : `${yen(amt)} を引き出しました`, amount: amt, ...(companyBusy(c) ? { pending: true } : {}) };
  }
  // 送金（口座から口座へ。上限・手数料なし）
  if (op.to === c.id) return { ok: false, reason: '自分の口座には送金できません' };
  const to = m.companies.find((x) => x.id === op.to);
  if (!to || to.kind !== 'player' || to.status !== 'active') return { ok: false, reason: '送り先の会社が見つかりません' };
  if (own.bal < op.amount) return { ok: false, reason: `預金残高が足りません（今 ${yen(own.bal)}）` };
  const dest = b.accounts[to.id] ?? openAccount(m, b, to, now, false);
  creditInterest(b, log, dest, now);
  move(b, log, own, 'send', -op.amount, now, to.name);
  move(b, log, dest, 'recv', op.amount, now, c.name);
  own.x -= op.amount;
  dest.x += op.amount;
  b.totals.sent += op.amount;
  b.totals.sends += 1;
  return { ok: true, text: `${to.name}へ ${yen(op.amount)} を送金しました`, amount: op.amount };
}

/** 会社のお金から出た預金を、残高に足す */
function credit(b: BankState, log: BankLog, a: BankAccount, amt: number, now: number): void {
  settleInterest(b, a);
  move(b, log, a, 'deposit', amt, now);
  b.totals.in += amt;
}

/** 残高から引いて、会社のお金に入れる（営業中なら端末へ届ける） */
function takeOut(m: MarketState, b: BankState, log: BankLog, c: MarketCompany, a: BankAccount, amt: number, k: 'withdraw' | 'cover', now: number): void {
  move(b, log, a, k, -amt, now);
  b.totals.out += amt;
  payInCompany(m, c, amt, 'bankWithdraw', k === 'cover' ? 'JIRO BANK から自動で引き出し（期限を過ぎた支払い）' : 'JIRO BANK から引き出し', `bank:out:${nextBankId(b)}`, now);
}

/** 営業中の端末がお金を出した（断った）ときの続き: 出したら残高に足す。口座がもうなければ会社のお金に返す */
onDeliveryThen('bankdep', (m, d, now) => {
  if (d.status !== 'applied') return;
  const c = m.companies.find((x) => x.id === d.companyId);
  const { b, log } = bankOf(m, now);
  const a = b.accounts[d.companyId];
  if (!a) {
    if (c) payInCompany(m, c, -d.amount, 'bankWithdraw', 'JIRO BANK へ預け入れの返金（口座がない）', `${d.id}:back`, now);
    return;
  }
  credit(b, log, a, -d.amount, now);
  refreshRate(b, now);
});
// 届け物の片付け・返事のあと（貸し借りの残りを書くのと同じ所）で、預金の写しを合わせる
onBookRefresh(refreshBankMirrors);

/**
 * 期限を過ぎた支払いのために、預金から足りない分を引き出して会社のお金に入れる（サーバーが 0 時に会社を進めるとき。営業中でないこと）。
 * 引き出した額を返す
 */
export function bankCover(m: MarketState, c: MarketCompany, need: number, now: number): number {
  const a = m.bank?.accounts[c.id];
  if (!a || need <= 0 || companyBusy(c)) return 0;
  const { b, log } = bankOf(m, now);
  creditInterest(b, log, a, now);
  const amt = Math.min(a.bal, Math.ceil(need));
  if (amt <= 0) return 0;
  takeOut(m, b, log, c, a, amt, 'cover', now);
  refreshRate(b, now);
  refreshBankMirrors(m);
  return amt;
}

/**
 * 口座を閉じて、利息と残高の全額を会社のお金に戻す（引退・破産・別の市場への移動の前に。営業中でないこと）。戻した額を返す。
 * 送金の累計（x）は会社の状態に残す（移った先のランキングでも、受け取った送金を企業価値の伸びに数えない）
 */
export function bankExit(m: MarketState, c: MarketCompany, now: number): number {
  if (!m.bank?.accounts[c.id]) return 0;
  const { b, log } = bankOf(m, now);
  const a = b.accounts[c.id]!;
  // 取り消した営業の日に端末との間を動いていたお金: 出たことになっている預金は引き、届いていない引き出しは入れる
  const mine = deliveriesOf(m).filter((d) => d.companyId === c.id && (d.type === 'bankDeposit' || d.type === 'bankWithdraw'));
  if (mine.length > 0) {
    m.creditDeliveries = deliveriesOf(m).filter((d) => !mine.includes(d));
    for (const d of mine) if (d.type === 'bankWithdraw' ? d.status !== 'refused' : d.status === 'applied') serverCash(m, c, d.type, d.amount, d.memo, d.id);
  }
  creditInterest(b, log, a, now);
  const amt = a.bal;
  if (amt > 0) takeOut(m, b, log, c, a, amt, 'withdraw', now);
  delete b.accounts[c.id];
  delete log.tx[c.id];
  delete log.interest[c.id];
  commitServerOp(m, c, { bank: { dep: 0, x: a.x } });
  refreshRate(b, now);
  return amt;
}
