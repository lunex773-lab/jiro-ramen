// JIRO BANK（docs/BANK_PLAN.md 3 章・6 章）: カジノの純利益を受け取る（168 個の時間の集計と、資金の区分への配分）。
//
// 1 件の決済は一度だけ数える: 送り元の印（e）と通し番号（n）で、受け取り終わった番号までは読み飛ばす。
// 送り元が作り直されて番号が戻ったときのために、最近の決済の id でも確かめる。
// 遅れて届いた決済は「確定した時刻」の時間に入れる。7 日より古ければ金利の計算には入れず、資金の区分にだけ入れる。

import { BANK, HOUR_MS } from './config';
import { BANK_GAMES, type BankLog, type BankState, type CasinoSettle } from './model';
import { bankAdvance } from './interest';
import { refreshRate } from './rate';

const GAMES: ReadonlySet<string> = new Set(BANK_GAMES);
const yen = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** 決済の形と計算（賭け金 − 払戻金 − 返金 = 純利益）が正しいか */
export function validSettle(v: unknown): v is CasinoSettle {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Partial<CasinoSettle>;
  return (
    Number.isSafeInteger(e.n) &&
    e.n! >= 1 &&
    typeof e.id === 'string' &&
    e.id.length > 0 &&
    e.id.length <= 80 &&
    GAMES.has(e.g as string) &&
    typeof e.tb === 'string' &&
    typeof e.at === 'number' &&
    Number.isFinite(e.at) &&
    e.at >= 0 &&
    yen(e.bet) &&
    yen(e.pay) &&
    yen(e.ref) &&
    e.net === e.bet - e.pay - e.ref
  );
}

/**
 * 純利益を資金の区分に分ける（赤字は同じ割合で引く）。
 * 利益: 繰り越した損を先に埋め、残りを区分に足す。赤字: 区分にある分から引き、足りない分を繰り越す（どの区分も 0 円より下がらない）
 */
export function allocateProfit(b: BankState, net: number): void {
  const n = Math.abs(net);
  if (n === 0) return;
  const toReserve = Math.floor((n * BANK.share.reserve) / 10_000);
  const own = n - toReserve;
  if (net > 0) {
    const fillR = Math.min(b.debtReserve, toReserve);
    b.debtReserve -= fillR;
    b.reserve += toReserve - fillR;
    const fillO = Math.min(b.debtOwn, own);
    b.debtOwn -= fillO;
    const left = own - fillO;
    const retained = Math.floor((left * BANK.share.retained) / (BANK.share.retained + BANK.share.house));
    b.retained += retained;
    b.house += left - retained;
    return;
  }
  const r = Math.min(b.reserve, toReserve);
  b.reserve -= r;
  b.debtReserve += toReserve - r;
  const h = Math.min(b.house, own);
  b.house -= h;
  const k = Math.min(b.retained, own - h);
  b.retained -= k;
  b.debtOwn += own - h - k;
}

/** 確定した時刻の時間に純利益を足す（7 日より古ければ false。先の時刻は今の時間に入れる） */
function addHour(b: BankState, at: number, net: number, now: number): boolean {
  const cur = Math.floor(now / HOUR_MS);
  const hour = Math.min(cur, Math.floor(at / HOUR_MS));
  if (hour <= cur - BANK.windowHours) return false;
  let i = b.hours.length;
  while (i > 0 && b.hours[i - 1]![0] > hour) i--;
  const row = b.hours[i - 1];
  if (row && row[0] === hour) {
    row[1] += net;
    row[2] += 1;
  } else b.hours.splice(i, 0, [hour, net, 1]);
  b.sum += net;
  return true;
}

/** 1 件の決済を入れる（銀行の時計は now まで進んでいること。金利はまとめて計算し直す） */
function record(b: BankState, e: CasinoSettle, now: number): void {
  if (!addHour(b, e.at, e.net, now)) b.totals.late += 1;
  allocateProfit(b, e.net);
  const t = b.totals;
  t.n += 1;
  t.bet += e.bet;
  t.pay += e.pay;
  t.ref += e.ref;
  t.net += e.net;
  const g = (b.games[e.g] ??= [0, 0, 0]);
  g[0] += 1;
  g[1] += e.bet;
  g[2] += e.net;
}

export interface IngestResult {
  /** ここまで受け取り終わった（送り元はこの番号までを「未送の一覧」から消してよい） */
  ack: number;
  /** 新しく数えた数・もう数えてあった数・形が正しくなくて捨てた数 */
  added: number;
  dup: number;
  bad: number;
  /** 実際の金利が変わった */
  changed: boolean;
}

/** 決済のまとまりを受け取る（同じものを何度受け取っても一度だけ数える） */
export function bankIngest(b: BankState, log: BankLog, epoch: string, events: readonly unknown[], now: number): IngestResult {
  const was = b.bp;
  bankAdvance(b, log, now);
  if (!b.src || b.src.e !== epoch) b.src = { e: epoch, n: 0 };
  const src = b.src;
  const out: IngestResult = { ack: src.n, added: 0, dup: 0, bad: 0, changed: false };
  const seen = new Set(b.ids);
  const list = events.filter((x): x is { n: number } => typeof x === 'object' && x !== null && Number.isSafeInteger((x as { n?: unknown }).n)).sort((a, z) => a.n - z.n);
  out.bad += events.length - list.length;
  for (const raw of list) {
    if (raw.n <= src.n) {
      out.dup += 1;
      continue;
    }
    src.n = raw.n;
    if (!validSettle(raw)) {
      out.bad += 1;
      continue;
    }
    if (seen.has(raw.id)) {
      out.dup += 1;
      continue;
    }
    seen.add(raw.id);
    b.ids.push(raw.id);
    record(b, raw, now);
    out.added += 1;
  }
  if (b.ids.length > BANK.keepIds) b.ids.splice(0, b.ids.length - BANK.keepIds);
  out.ack = src.n;
  if (out.added > 0) refreshRate(b, now);
  out.changed = b.bp !== was;
  return out;
}
