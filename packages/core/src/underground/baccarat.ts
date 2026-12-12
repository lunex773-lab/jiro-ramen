// 高級カジノのバカラ（統合カジノ G6 2026-12-11。計画 docs/GRAND_CASINO_PLAN.md 8 章・14 章）。
//
// ■ 決まり（オーナーの回答 Q9・Q10 と 2026-12-11 の指示）
//   ・プント・バンコ。8 デッキのシュー。3 枚目の決まりは標準（下の bcDraw）。ペアの賭けはない
//   ・配当（賭け金を含めて戻る額）: プレイヤー 2 倍・バンカー 1.95 倍（勝ちの 5% が手数料。1 円未満は切り捨て）・タイ 9 倍。
//     タイのとき、プレイヤーとバンカーへの賭けは返す
//   ・1 台 ¥1,000,000 から（プレイヤー・バンカーは 1 か所 ¥100万 から、タイは ¥10万 から。タイだけでも賭けられる）。上限はない
//     （通信の決まりの 1 か所 ¥10兆 まで）。同じ勝負でプレイヤーとバンカーの両方には賭けられない（タイは一緒に置ける）
//   ・4 席。賭けは最初の賭けが届いてから 20 秒（席の全員が賭けたらすぐ）で締め切り、そのときサーバーがシューから配る（結果はここで決まる）
//   ・絞り: 賭けた人は自分の画面で自分の側のカードを絞る（画面だけの演出。結果は変わらない）。最初の 2 枚は 10 秒、3 枚目は 1 枚 6 秒。
//     開け終わった人は合図を 1 回送り、賭けた人が全員開けたら時間を待たずに次へ（1 勝負で 1 人 2 回まで: 最初の 2 枚・3 枚目）
//   ・結果と配当を見せるのは 6 秒。シューの残りが少なくなったら、その勝負のあとでシューを替える（混ぜる・最初の 1 枚の数だけ捨てる）
//   ・端末は置いたチップをまとめて送る（1 回の賭けで 1 回の支払い）。締め切りの前なら足して送れる・取り消せる（全部返す）
//   ・切れた人の賭けもそのまま勝負する（絞りは待たない）。60 秒戻らない人は勝負の終わりで席を立つ
// この決まりは純粋な関数で、お金は「払う・戻す」の指示（BjMoney）として返し、地下のサーバーが市場の会社のお金を動かしてから当てる（二重にしない鍵つき）

import { cardPoint, newShoe, type BjMoney, type Rand } from './blackjack';

export const BC = {
  minBetDefault: 1_000_000,
  seats: 4,
  decks: 8,
  /** 最初の賭けが届いてから締め切るまで */
  betSec: 20,
  /** 4 枚を配る動き（締め切りから絞れるまで） */
  dealMs: 3_000,
  /** 最初の 2 枚を絞る時間 */
  squeezeSec: 10,
  /** 3 枚目を配る動き */
  thirdDealMs: 1_200,
  /** 3 枚目を絞る時間（1 枚あたり） */
  thirdSec: 6,
  /** 結果と配当を見せる時間（次の賭けまで） */
  showSec: 6,
  /** シューを替える（混ぜる）動き */
  shuffleMs: 5_000,
  /** シューの残りがこの枚数より少なくなったら、その勝負のあとで替える（カットカード） */
  cutCards: 16,
  /** 切れたまま席を立たせるまで */
  awaySec: 60,
  /** 1 か所の上限（通信の決まりの上限。配当の 9 倍でも安全な整数に収まる） */
  maxSpot: 1e13,
  /** 罫線に残す勝負の数（1 シュー分。8 デッキでも 100 勝負ほど） */
  roadMax: 120,
} as const;

/** 賭ける所 */
export type BcSpot = 'player' | 'banker' | 'tie';
export const BC_SPOTS: readonly BcSpot[] = ['player', 'banker', 'tie'];
export const BC_SPOT_LABEL: Record<BcSpot, string> = { player: 'プレイヤー', banker: 'バンカー', tie: 'タイ' };

/** 賭け（所 → 円） */
export type BcBets = Partial<Record<BcSpot, number>>;

/** 勝負の結果: P プレイヤー・B バンカー・T タイ */
export type BcWinner = 'P' | 'B' | 'T';

/** カードの点（A は 1、10・絵札は 0） */
export function bcValue(c: number): number {
  return cardPoint(c) % 10;
}

/** 手の点（合計の 1 の位） */
export function bcTotal(cards: readonly number[]): number {
  let t = 0;
  for (const c of cards) t += bcValue(c);
  return t % 10;
}

/**
 * 標準の 3 枚目の決まり。draw はシューから 1 枚引く。配る順は P・B・P・B、そのあと P の 3 枚目、B の 3 枚目
 *   ・どちらかの 2 枚が 8・9（ナチュラル）なら、どちらも引かない
 *   ・プレイヤー: 0〜5 は引く、6・7 は引かない
 *   ・プレイヤーが引かなかったとき、バンカーは 0〜5 で引き、6・7 で引かない
 *   ・プレイヤーが引いたとき、バンカーはプレイヤーの 3 枚目の点 x で決める:
 *     0〜2 は引く / 3 は x が 8 以外なら引く / 4 は x が 2〜7 / 5 は x が 4〜7 / 6 は x が 6・7 / 7 は引かない
 */
export function bcDraw(draw: () => number): { player: number[]; banker: number[] } {
  const p = [draw()];
  const b = [draw()];
  p.push(draw());
  b.push(draw());
  const pt = bcTotal(p);
  const bt = bcTotal(b);
  if (pt >= 8 || bt >= 8) return { player: p, banker: b };
  let x: number | null = null;
  if (pt <= 5) {
    const c = draw();
    p.push(c);
    x = bcValue(c);
  }
  if (bcBankerDraws(bt, x)) b.push(draw());
  return { player: p, banker: b };
}

/** バンカーが 3 枚目を引くか（bt: バンカーの 2 枚の点、x: プレイヤーの 3 枚目の点。引かなかったら null） */
export function bcBankerDraws(bt: number, x: number | null): boolean {
  if (x === null) return bt <= 5;
  if (bt <= 2) return true;
  if (bt === 3) return x !== 8;
  if (bt === 4) return x >= 2 && x <= 7;
  if (bt === 5) return x >= 4 && x <= 7;
  if (bt === 6) return x === 6 || x === 7;
  return false;
}

/** 勝ち負け */
export function bcWinner(player: readonly number[], banker: readonly number[]): BcWinner {
  const p = bcTotal(player);
  const b = bcTotal(banker);
  return p > b ? 'P' : b > p ? 'B' : 'T';
}

/** その所に bet 賭けて、結果 w のときに戻る額（賭け金を含む。外れは 0） */
export function bcReturn(spot: BcSpot, bet: number, w: BcWinner): number {
  if (spot === 'tie') return w === 'T' ? bet * 9 : 0;
  if (w === 'T') return bet; // タイのときは返す
  if (spot === 'player') return w === 'P' ? bet * 2 : 0;
  // バンカーは勝ちの 5% が手数料（1 円未満は切り捨て）
  return w === 'B' ? bet + Math.floor((bet * 95) / 100) : 0;
}

/** 賭けた形で結果 w のときに戻る額（賭け金を含む） */
export function bcPayout(bets: BcBets, w: BcWinner): number {
  let pay = 0;
  for (const s of BC_SPOTS) {
    const v = bets[s];
    if (v) pay += bcReturn(s, v, w);
  }
  return pay;
}

export function bcBetsTotal(b: BcBets): number {
  let t = 0;
  for (const s of BC_SPOTS) t += b[s] ?? 0;
  return t;
}

/** 賭けを合わせる（足した新しい形） */
export function bcMerge(a: BcBets, b: BcBets): BcBets {
  const out: BcBets = { ...a };
  for (const s of BC_SPOTS) if (b[s]) out[s] = (out[s] ?? 0) + b[s]!;
  return out;
}

/** タイの最低（台の最低額の 1/10） */
export function bcTieMin(minBet: number): number {
  return Math.ceil(minBet / 10);
}

/**
 * 賭けの形が決まりに合うか（合えば null）: プレイヤー・バンカーは 1 か所ごとに最低額以上、タイは最低額の 1/10 から。
 * プレイヤーとバンカーの両方には賭けられない
 */
export function bcLayoutProblem(bets: BcBets, minBet: number): string | null {
  const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
  const keys = Object.keys(bets);
  if (keys.length === 0) return '賭けがありません';
  for (const k of keys) {
    if (!(BC_SPOTS as readonly string[]).includes(k)) return '賭けられない所です';
    const v = bets[k as BcSpot];
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > BC.maxSpot) return '賭け金が正しくありません';
  }
  if (bets.player && bets.banker) return 'プレイヤーとバンカーの両方には賭けられません';
  for (const s of ['player', 'banker'] as const) if (bets[s] && bets[s]! < minBet) return `${BC_SPOT_LABEL[s]}は ${yen(minBet)} からです`;
  if (bets.tie && bets.tie < bcTieMin(minBet)) return `タイは ${yen(bcTieMin(minBet))} からです`;
  return null;
}

// ───────────────────────── 罫線の記録 ─────────────────────────

/** 1 勝負の記録（罫線に出す） */
export interface BcResult {
  w: BcWinner;
  /** プレイヤー・バンカーの点 */
  p: number;
  b: number;
}

/** 罫線の記録を短い文字列にする（1 勝負 3 文字: 勝ち・P の点・B の点。例 "P75B68T44"） */
export function bcEncodeRoad(rs: readonly BcResult[]): string {
  return rs.map((r) => `${r.w}${r.p}${r.b}`).join('');
}

export function bcDecodeRoad(s: string): BcResult[] {
  const out: BcResult[] = [];
  for (let i = 0; i + 2 < s.length; i += 3) {
    const w = s[i] as BcWinner;
    if (w !== 'P' && w !== 'B' && w !== 'T') break;
    out.push({ w, p: Number(s[i + 1]), b: Number(s[i + 2]) });
  }
  return out;
}

// ───────────────────────── 台 ─────────────────────────

/**
 * 段階: 待つ（だれもいない）→ 賭け → 配る・最初の 2 枚を絞る（deal）→ 3 枚目を配る・絞る（third。あるときだけ）→
 * 結果を見せる（settle）→（シューを替える shuffle）→ 賭け …
 */
export type BcPhase = 'idle' | 'shuffle' | 'betting' | 'deal' | 'third' | 'settle';

export interface BcSeat {
  pid: string;
  name: string;
  /** この勝負の賭け（払い済み） */
  bets: BcBets;
  /** この勝負で払った合計 */
  staked: number;
  /** 賭けを送った（席の全員が送ったら締め切る） */
  done: boolean;
  /** 開け終わった段階（0: まだ・1: 最初の 2 枚・2: 3 枚目） */
  opened: number;
  /** 精算で戻った額（settle のあと。賭けていなければ null） */
  payout: number | null;
  /** 切れた時刻（つながっていれば null） */
  awaySince: number | null;
  /** 勝負の終わりで席を立つ */
  leaving: boolean;
}

export interface BcTable {
  id: string;
  minBet: number;
  phase: BcPhase;
  seats: (BcSeat | null)[];
  /** 締め切り・段階の終わりの時刻（ms）。賭けの段階でまだだれも賭けていなければ 0（締め切りなし） */
  deadline: number;
  /** 今の段階が始まった時刻（配る動きを合わせる） */
  stageAt: number;
  round: number;
  /** シュー（サーバーだけ。端末に送らない）。引くのは末尾から */
  shoe: number[];
  /** シューの番号（替えるたびに 1 つ進む。罫線もそこで新しくする） */
  shoeNo: number;
  /** 最初にめくって捨てた札と、捨てた枚数（めくった札を含まない） */
  burn: { card: number; n: number } | null;
  /** この勝負のカード（締め切ったときに全部決める。端末には段階ごとに見せる） */
  player: number[];
  banker: number[];
  winner: BcWinner | null;
  /** このシューの罫線の記録（bcEncodeRoad の文字列） */
  roads: string;
  /** 精算で戻すお金（地下のサーバーが当てて、済んだら空にする） */
  payouts: BjMoney[];
  /** 最後の勝負の知らせ（画面に出す） */
  log: string[];
}

/** 新しいシュー（混ぜて、最初の 1 枚をめくり、その数〔10・絵札は 10〕だけ捨てる） */
function freshShoe(t: BcTable, rand: Rand): void {
  t.shoe = newShoe(rand, BC.decks);
  const first = t.shoe.pop()!;
  const n = cardPoint(first);
  t.shoe.length -= n;
  t.burn = { card: first, n };
  t.shoeNo += 1;
  t.roads = '';
}

export function bcNewTable(id: string, minBet: number, rand: Rand): BcTable {
  const t: BcTable = {
    id,
    minBet,
    phase: 'idle',
    seats: Array.from({ length: BC.seats }, () => null),
    deadline: 0,
    stageAt: 0,
    round: 0,
    shoe: [],
    shoeNo: 0,
    burn: null,
    player: [],
    banker: [],
    winner: null,
    roads: '',
    payouts: [],
    log: [],
  };
  freshShoe(t, rand);
  return t;
}

export function bcSeatOf(t: BcTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

function openBetting(t: BcTable): void {
  t.phase = 'betting';
  t.deadline = 0;
  t.player = [];
  t.banker = [];
  t.winner = null;
  for (const s of t.seats) {
    if (!s) continue;
    s.bets = {};
    s.staked = 0;
    s.done = false;
    s.opened = 0;
    s.payout = null;
  }
}

/** 座る（空いている席。すでに座っていればその席） */
export function bcSit(t: BcTable, pid: string, name: string): { seat: number } | { error: string } {
  const cur = bcSeatOf(t, pid);
  if (cur >= 0) return { seat: cur };
  const seat = t.seats.findIndex((s) => s === null);
  if (seat < 0) return { error: `満席です（${BC.seats}人まで）` };
  t.seats[seat] = { pid, name, bets: {}, staked: 0, done: false, opened: 0, payout: null, awaySince: null, leaving: false };
  if (t.phase === 'idle') openBetting(t);
  return { seat };
}

/** 賭けの鍵（勝負ごと・人ごと） */
export function bcKey(t: BcTable, pid: string, what: string): string {
  return `bc:${t.id}:${t.round}:${pid}:${what}`;
}

/** 賭けを足せるか（足せるなら null）。今の賭けと合わせた形で決まりを確かめる */
export function bcBetProblem(t: BcTable, pid: string, add: BcBets): string | null {
  const s = t.seats[bcSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'betting') return '今は賭けられません（次の勝負を待ってください）';
  if (s.leaving) return '席を立つところです';
  const keys = Object.keys(add);
  if (keys.length === 0) return '賭けがありません';
  for (const k of keys) {
    if (!(BC_SPOTS as readonly string[]).includes(k)) return '賭けられない所です';
    const v = add[k as BcSpot];
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > BC.maxSpot) return '賭け金が正しくありません';
  }
  const merged = bcMerge(s.bets, add);
  for (const s2 of BC_SPOTS) if ((merged[s2] ?? 0) > BC.maxSpot) return '1 か所に賭けられる額を超えています';
  return bcLayoutProblem(merged, t.minBet);
}

/** 賭けを足す（お金を払ってから呼ぶ）。最初の賭けで締め切りの時計が動き出す */
export function bcPlaceBets(t: BcTable, pid: string, add: BcBets, now: number): void {
  const s = t.seats[bcSeatOf(t, pid)];
  if (!s) return;
  s.bets = bcMerge(s.bets, add);
  s.staked += bcBetsTotal(add);
  s.done = true;
  if (t.deadline === 0) t.deadline = now + BC.betSec * 1000;
}

/** 締め切りの前に賭けを取り消す（払った分をすべて戻す指示を返す。返す指示は payouts にも積む） */
export function bcClearBets(t: BcTable, pid: string, uid: string): BjMoney | null {
  const s = t.seats[bcSeatOf(t, pid)];
  if (!s || t.phase !== 'betting' || s.staked <= 0) return null;
  const m: BjMoney = { key: bcKey(t, pid, `back:${uid}`), pid, amount: s.staked, memo: 'バカラ: 締め切りの前に取り消した賭け金を返す' };
  t.payouts.push(m);
  s.bets = {};
  s.staked = 0;
  s.done = false;
  if (!t.seats.some((x) => x && x.staked > 0)) t.deadline = 0;
  return m;
}

/** 席を立つ。配っている間（絞りの間）はその勝負の終わりで立つ。賭けの段階で賭けていたら返す（返す指示は payouts に積む） */
export function bcStand(t: BcTable, pid: string, uid: string): void {
  const i = bcSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  if ((t.phase === 'deal' || t.phase === 'third') && s.staked > 0) {
    s.leaving = true;
    return;
  }
  if (t.phase === 'betting' && s.staked > 0) bcClearBets(t, pid, uid);
  t.seats[i] = null;
  if (t.seats.every((x) => x === null)) {
    if (t.phase === 'betting' || t.phase === 'shuffle') {
      t.phase = 'idle';
      t.deadline = 0;
    }
  } else if (t.phase === 'betting' && !t.seats.some((x) => x && x.staked > 0)) t.deadline = 0;
}

/** 切れた・戻った */
export function bcAway(t: BcTable, pid: string, away: boolean, now: number): void {
  const s = t.seats[bcSeatOf(t, pid)];
  if (s) s.awaySince = away ? (s.awaySince ?? now) : null;
}

/**
 * 開け終わった合図（stage 1: 最初の 2 枚・2: 3 枚目）。今の段階と合わない合図・賭けていない人の合図は無視する。
 * 戻り値は「変わった」
 */
export function bcOpen(t: BcTable, pid: string, stage: number): boolean {
  const s = t.seats[bcSeatOf(t, pid)];
  const cur = t.phase === 'deal' ? 1 : t.phase === 'third' ? 2 : 0;
  if (!s || s.staked <= 0 || cur === 0 || stage !== cur || s.opened >= stage) return false;
  s.opened = stage;
  return true;
}

function betting(t: BcTable): BcSeat[] {
  return t.seats.filter((s): s is BcSeat => !!s && s.staked > 0);
}

/** 3 枚目の数 */
export function bcThirds(player: readonly number[], banker: readonly number[]): number {
  return Math.max(0, player.length - 2) + Math.max(0, banker.length - 2);
}

/** 締め切って配る（カードはここで全部決める） */
function close(t: BcTable, now: number): void {
  t.round += 1;
  const hand = bcDraw(() => {
    const c = t.shoe.pop();
    if (c === undefined) throw new Error('shoe empty');
    return c;
  });
  t.player = hand.player;
  t.banker = hand.banker;
  t.winner = null;
  t.phase = 'deal';
  t.stageAt = now;
  t.deadline = now + BC.dealMs + BC.squeezeSec * 1000;
  t.log = [];
}

/** 賭けた人（切れていない人）が全員、その段階を開け終わったか */
function allOpened(t: BcTable, stage: number): boolean {
  return betting(t)
    .filter((s) => s.awaySince === null)
    .every((s) => s.opened >= stage);
}

function settle(t: BcTable, now: number): void {
  const w = bcWinner(t.player, t.banker);
  t.winner = w;
  const rs = bcDecodeRoad(t.roads);
  rs.push({ w, p: bcTotal(t.player), b: bcTotal(t.banker) });
  t.roads = bcEncodeRoad(rs.slice(-BC.roadMax));
  t.log = [];
  const label = w === 'P' ? 'プレイヤー' : w === 'B' ? 'バンカー' : 'タイ';
  for (const s of betting(t)) {
    const pay = bcPayout(s.bets, w);
    s.payout = pay;
    // 鍵は締め切ったときの勝負の番号。1 人 1 回にまとめて入れる
    if (pay > 0) t.payouts.push({ key: bcKey(t, s.pid, 'pay'), pid: s.pid, amount: pay, memo: `バカラ: ${label}の勝ち（${bcTotal(t.player)} 対 ${bcTotal(t.banker)}）の配当` });
    const net = pay - s.staked;
    t.log.push(`${s.name}: ${net > 0 ? `+¥${net.toLocaleString('ja-JP')}` : net < 0 ? `−¥${(-net).toLocaleString('ja-JP')}` : '±0'}${pay > 0 ? `（戻り ¥${pay.toLocaleString('ja-JP')}）` : ''}`);
  }
  t.phase = 'settle';
  t.stageAt = now;
  t.deadline = now + BC.showSec * 1000;
}

function dropAway(t: BcTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s && s.awaySince !== null && now - s.awaySince >= BC.awaySec * 1000) t.seats[i] = null;
  }
}

/**
 * 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。締め切り・絞り・結果・シューの入れ替え・次の勝負。戻り値は「変わった」
 */
export function bcTick(t: BcTable, now: number, rand: Rand): boolean {
  switch (t.phase) {
    case 'idle':
      if (t.seats.some((s) => s)) {
        openBetting(t);
        return true;
      }
      return false;
    case 'shuffle':
      if (now < t.deadline) return false;
      if (t.seats.some((s) => s)) openBetting(t);
      else {
        t.phase = 'idle';
        t.deadline = 0;
      }
      return true;
    case 'betting': {
      const seated = t.seats.filter((s): s is BcSeat => !!s);
      if (seated.length === 0) {
        t.phase = 'idle';
        t.deadline = 0;
        return true;
      }
      if (betting(t).length === 0) {
        if (t.deadline !== 0) {
          t.deadline = 0;
          return true;
        }
        const before = seated.length;
        dropAway(t, now);
        if (t.seats.filter((s) => s).length !== before) {
          if (t.seats.every((s) => s === null)) t.phase = 'idle';
          return true;
        }
        return false;
      }
      const allIn = seated.filter((s) => s.awaySince === null).every((s) => s.done);
      if (allIn || now >= t.deadline) {
        close(t, now);
        return true;
      }
      return false;
    }
    case 'deal': {
      // 配る動きのあと、賭けた人が全員開けたら（または時間で）次へ
      if (now < t.deadline && !(now >= t.stageAt + BC.dealMs && allOpened(t, 1))) return false;
      const n = bcThirds(t.player, t.banker);
      if (n > 0) {
        t.phase = 'third';
        t.stageAt = now;
        t.deadline = now + BC.thirdDealMs + BC.thirdSec * 1000 * n;
      } else settle(t, now);
      return true;
    }
    case 'third':
      if (now < t.deadline && !(now >= t.stageAt + BC.thirdDealMs && allOpened(t, 2))) return false;
      settle(t, now);
      return true;
    case 'settle':
      if (now >= t.deadline && t.payouts.length === 0) {
        for (let i = 0; i < t.seats.length; i++) if (t.seats[i]?.leaving) t.seats[i] = null;
        dropAway(t, now);
        const low = t.shoe.length < BC.cutCards;
        if (low) freshShoe(t, rand);
        if (t.seats.every((s) => s === null)) {
          t.phase = 'idle';
          t.deadline = 0;
          t.player = [];
          t.banker = [];
          t.winner = null;
        } else if (low) {
          t.phase = 'shuffle';
          t.stageAt = now;
          t.deadline = now + BC.shuffleMs;
          t.player = [];
          t.banker = [];
          t.winner = null;
        } else openBetting(t);
        return true;
      }
      return false;
  }
}

/** 精算の配当を当て終わった（地下のサーバーが会社のお金に入れたあと） */
export function bcPayoutsDone(t: BcTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/**
 * 締め切りの前にサーバーが止まったとき: 賭けた分をすべて返す（返す指示を返す）。台は賭けの前に戻す。
 * 配った・絞っている・結果を見せている勝負は、カードが決まっているのでそのまま続ける（止まって戻ったら精算する）
 */
export function bcRefundBetting(t: BcTable, uid: string): BjMoney[] {
  if (t.phase !== 'betting') return [];
  const out: BjMoney[] = [];
  for (const s of betting(t)) out.push({ key: bcKey(t, s.pid, `refund:${uid}`), pid: s.pid, amount: s.staked, memo: 'バカラ: 勝負の中止（賭け金を返す）' });
  openBetting(t);
  return out;
}

/** 1 勝負の精算（phase が settle のとき）。戻った額 − 賭けた額（統合カジノ G2 の収支・G3 の大当たり） */
export function bcRoundResults(t: BcTable): { pid: string; name: string; net: number }[] {
  if (t.phase !== 'settle') return [];
  return betting(t).map((s) => ({ pid: s.pid, name: s.name, net: (s.payout ?? 0) - s.staked }));
}

/** 画面に出す形 */
export interface BcView {
  id: string;
  game: 'baccarat';
  minBet: number;
  phase: BcPhase;
  deadline: number;
  stageAt: number;
  round: number;
  /** 見せてよいカード（deal: 2 枚ずつ。third・settle: 3 枚目まで。締め切ったあとなので、見えても賭けには使えない） */
  player: number[];
  banker: number[];
  /** 勝ち（settle のときだけ） */
  winner: BcWinner | null;
  /** このシューの罫線の記録（bcEncodeRoad の文字列） */
  roads: string;
  shoeNo: number;
  /** シューの残り（枚） */
  shoeLeft: number;
  /** 最初にめくって捨てた札（シューを替えたとき） */
  burn: { card: number; n: number } | null;
  seats: ({ pid: string; name: string; bets: BcBets; staked: number; done: boolean; opened: number; payout: number | null; away: boolean; leaving: boolean } | null)[];
  log: string[];
}

export function bcView(t: BcTable): BcView {
  const shown = t.phase === 'deal' ? 2 : t.phase === 'third' || t.phase === 'settle' ? 3 : 0;
  return {
    id: t.id,
    game: 'baccarat',
    minBet: t.minBet,
    phase: t.phase,
    deadline: t.deadline,
    stageAt: t.stageAt,
    round: t.round,
    player: t.player.slice(0, shown),
    banker: t.banker.slice(0, shown),
    winner: t.phase === 'settle' ? t.winner : null,
    roads: t.roads,
    shoeNo: t.shoeNo,
    shoeLeft: t.shoe.length,
    burn: t.burn ? { ...t.burn } : null,
    seats: t.seats.map((s) =>
      s ? { pid: s.pid, name: s.name, bets: { ...s.bets }, staked: s.staked, done: s.done, opened: s.opened, payout: s.payout, away: s.awaySince !== null, leaving: s.leaving } : null,
    ),
    log: [...t.log],
  };
}

/**
 * 絞る側（画面の演出）: 賭けた側のカードを自分で絞る。プレイヤーかバンカーに賭けていればその側、タイだけなら両方。
 * 賭けていなければ null（ディーラーがめくるのを見るだけ）
 */
export function bcSqueezeSide(bets: BcBets | null | undefined): 'player' | 'banker' | 'both' | null {
  if (!bets) return null;
  if (bets.player) return 'player';
  if (bets.banker) return 'banker';
  if (bets.tie) return 'both';
  return null;
}
