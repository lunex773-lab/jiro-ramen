// 地下のブラックジャック（地下の計画 2026-12-01。オーナーの判断「本格」。docs/UNDERGROUND_PLAN.md 4 章）。
// 決まり:
//   ・最大 4 人。全員が個別にディーラー（バーテンダー）と勝負。賭け金は自由（最低 ¥1,000・上限なし）
//   ・勝ちは賭け金の 2 倍、ブラックジャックは 2.5 倍を返す（賭け金を含めた額）。引き分けは賭け金を返す。バストは負け（ディーラーもバストしても）
//   ・ダブルダウン可（最初の 2 枚。スプリット後も可）。スプリットは 3 回まで（4 手）。A を分けた手も、ほかの手と同じように
//     ヒット・ダブル・再スプリットできる（オーナーの判断 2026-12-09。前はカジノの標準どおり 1 枚ずつ配って終わりだった）。
//     スプリット後の 21 はブラックジャックではない（2 倍）。同じ数のカード（10・J・Q・K は同じ 10）なら分けられる。合計 21 の手は自動でスタンド
//   ・サレンダー（最初の 2 枚のときだけ。賭け金の半分を返して降りる）・インシュランス（ディーラーの表が A のとき、賭け金の半分まで。ディーラーが BJ なら掛けた額の 3 倍が戻る）
//   ・6 デッキ。ディーラーはソフト 17 で止まる。表が A か 10 のとき、ディーラーは裏を見て BJ ならすぐ精算（サレンダーはそのあと）
//   ・全員の操作が終わってからディーラーの番。ディーラーは裏のカードをめくり、1 枚ずつ間をあけて引く（オーナーの指示 2026-12-09
//     「親は一枚ずつカードをめくり、プレイヤーに緊張感を与えられるように」）。段階はサーバーが進める（どの端末でも同じ早さ）
//   ・賭けは 20 秒、操作は 1 手 30 秒。時間切れはスタンド（切れている人も同じ）。60 秒戻らない人は、その勝負の終わりで席を立つ
// カードの山はサーバーだけが持ち（端末には送らない）、混ぜるのはサーバーの暗号の乱数。この決まりは純粋な関数で、お金は「払う・返す」の
// 指示（BjMoney）として返し、地下のサーバーが市場の会社のお金を動かしてから当てる（二重にしない鍵つき）

export const BJ = {
  decks: 6,
  minBetDefault: 1000,
  betSec: 20,
  insuranceSec: 12,
  actSec: 30,
  /** 精算を見せる時間（次の賭けまで） */
  showSec: 5,
  /** 全員の操作が終わってから、ディーラーが裏のカードをめくるまで */
  revealMs: 900,
  /** ディーラーが 1 枚めくるごとの間（次のカード・精算まで） */
  dealerStepMs: 1100,
  maxHands: 4,
  /** 山の残りがこれより少なくなったら混ぜ直す（割合） */
  reshuffleAt: 0.25,
  /** 切れたまま席を立たせるまで */
  awaySec: 60,
} as const;

export type BjPhase = 'idle' | 'betting' | 'insurance' | 'playing' | 'dealer' | 'settle';

export interface BjHand {
  cards: number[];
  bet: number;
  doubled: boolean;
  done: boolean;
  surrendered: boolean;
  /** スプリットでできた手（21 でもブラックジャックではない） */
  split: boolean;
  /** A を分けた手（記録だけ。2026-12-09 からは、ほかの手と同じように続けて引ける） */
  splitAces: boolean;
  /** 精算の結果（settle のあと） */
  result?: 'win' | 'blackjack' | 'push' | 'lose' | 'bust' | 'surrender';
  payout?: number;
}

export interface BjSeat {
  pid: string;
  name: string;
  /** その勝負の賭け金（まだ賭けていなければ 0） */
  bet: number;
  hands: BjHand[];
  insurance: number;
  /** インシュランスを決めた */
  insured: boolean;
  /** 切れた時刻（つながっていれば null） */
  awaySince: number | null;
  /** 勝負の終わりで席を立つ */
  leaving: boolean;
}

/** お金の指示（地下のサーバーが市場の会社のお金を動かす。key は二重にしない鍵） */
export interface BjMoney {
  key: string;
  pid: string;
  /** 負は払う（賭ける）、正は戻す（配当） */
  amount: number;
  memo: string;
}

export interface BjTable {
  id: string;
  minBet: number;
  phase: BjPhase;
  seats: (BjSeat | null)[];
  dealer: number[];
  /** 裏のカードを見せているか */
  holeOpen: boolean;
  /** カードの山（サーバーだけ。端末に送らない） */
  shoe: number[];
  shoeSize: number;
  /** 今の番（席と手） */
  turn: { seat: number; hand: number } | null;
  /** 今の段階の締め切り（ms） */
  deadline: number;
  round: number;
  /** 精算で戻すお金（地下のサーバーが当てて、済んだら空にする） */
  payouts: BjMoney[];
  /** 最後の勝負の知らせ（画面に出す） */
  log: string[];
}

export type Rand = (n: number) => number;

// ───────────────────────── カード ─────────────────────────

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];

export function cardRank(c: number): number {
  return c % 13;
}

export function cardLabel(c: number): string {
  return `${SUITS[Math.floor(c / 13) % 4]}${RANKS[c % 13]}`;
}

/** カードの点（A は 1、絵札は 10） */
export function cardPoint(c: number): number {
  const r = c % 13;
  return r === 0 ? 1 : r >= 9 ? 10 : r + 1;
}

/** 手の点数（A を 11 にできれば soft） */
export function handValue(cards: readonly number[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardPoint(c);
    if (c % 13 === 0) aces++;
  }
  if (aces > 0 && total + 10 <= 21) return { total: total + 10, soft: true };
  return { total, soft: false };
}

/** ナチュラルのブラックジャック（最初の 2 枚で 21。スプリットした手は除く） */
export function isNatural(h: Pick<BjHand, 'cards' | 'split'>): boolean {
  return !h.split && h.cards.length === 2 && handValue(h.cards).total === 21;
}

/** 混ぜた山（6 デッキ）。rand(n) は 0〜n-1 の一様な乱数（サーバーは暗号の乱数） */
export function newShoe(rand: Rand, decks: number = BJ.decks): number[] {
  const shoe: number[] = [];
  for (let d = 0; d < decks; d++) for (let c = 0; c < 52; c++) shoe.push(c);
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    const t = shoe[i]!;
    shoe[i] = shoe[j]!;
    shoe[j] = t;
  }
  return shoe;
}

// ───────────────────────── 台 ─────────────────────────

export function bjNewTable(id: string, minBet: number, rand: Rand): BjTable {
  const shoe = newShoe(rand);
  return { id, minBet, phase: 'idle', seats: [null, null, null, null], dealer: [], holeOpen: false, shoe, shoeSize: shoe.length, turn: null, deadline: 0, round: 0, payouts: [], log: [] };
}

function draw(t: BjTable): number {
  const c = t.shoe.pop();
  if (c === undefined) throw new Error('shoe empty');
  return c;
}

export function bjSeatOf(t: BjTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

/** 座る（空いている席。すでに座っていればその席） */
export function bjSit(t: BjTable, pid: string, name: string, now: number): { seat: number } | { error: string } {
  const cur = bjSeatOf(t, pid);
  if (cur >= 0) return { seat: cur };
  const seat = t.seats.findIndex((s) => s === null);
  if (seat < 0) return { error: '満席です（4人まで）' };
  t.seats[seat] = { pid, name, bet: 0, hands: [], insurance: 0, insured: false, awaySince: null, leaving: false };
  if (t.phase === 'idle') startBetting(t, now);
  return { seat };
}

/** 席を立つ。勝負の途中なら、その勝負の終わりで立つ */
export function bjStand(t: BjTable, pid: string, now: number): void {
  const i = bjSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  // 精算のあと（配当は席ではなく payouts で払う）はすぐ立てる
  const inPlay = s.bet > 0 && (t.phase === 'insurance' || t.phase === 'playing' || t.phase === 'dealer');
  if (inPlay) {
    // 勝負の終わりで立つ。残りの手はスタンド、インシュランスは掛けない
    s.leaving = true;
    s.insured = true;
    for (const h of s.hands) h.done = true;
    if (t.phase === 'playing' && t.turn?.seat === i) nextTurn(t, now);
    else if (t.phase === 'insurance' && betting(t).every((x) => x.insured)) afterInsurance(t, now);
  } else {
    t.seats[i] = null;
    if (t.seats.every((x) => x === null)) t.phase = 'idle';
  }
}

/** 切れた・戻った */
export function bjAway(t: BjTable, pid: string, away: boolean, now: number): void {
  const s = t.seats[bjSeatOf(t, pid)];
  if (s) s.awaySince = away ? (s.awaySince ?? now) : null;
}

function startBetting(t: BjTable, now: number): void {
  t.phase = 'betting';
  t.deadline = now + BJ.betSec * 1000;
  t.dealer = [];
  t.holeOpen = false;
  t.turn = null;
  for (const s of t.seats) {
    if (!s) continue;
    s.bet = 0;
    s.hands = [];
    s.insurance = 0;
    s.insured = false;
  }
}

/** 賭けられるか（賭けられるなら null）。money は会社の今の所持金 */
export function bjBetProblem(t: BjTable, pid: string, amount: number, money: number): string | null {
  const s = t.seats[bjSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'betting') return '今は賭けられません（次の勝負を待ってください）';
  if (s.bet > 0) return 'もう賭けています';
  if (!Number.isInteger(amount) || amount < t.minBet) return `賭け金は ¥${t.minBet.toLocaleString('ja-JP')} 以上です`;
  if (amount > money) return 'お金が足りません';
  return null;
}

/** 賭けを置く（お金を払ってから呼ぶ） */
export function bjPlaceBet(t: BjTable, pid: string, amount: number): void {
  const s = t.seats[bjSeatOf(t, pid)];
  if (s) s.bet = amount;
}

/** 賭けのお金の鍵（勝負ごと・人ごと） */
export function bjKey(t: BjTable, pid: string, what: string): string {
  return `bj:${t.id}:${t.round}:${pid}:${what}`;
}

function betting(t: BjTable): BjSeat[] {
  return t.seats.filter((s): s is BjSeat => !!s && s.bet > 0);
}

/** 配る（賭けの締め切り・全員が賭けた） */
function deal(t: BjTable, now: number, rand: Rand): void {
  if (t.shoe.length < t.shoeSize * BJ.reshuffleAt) {
    t.shoe = newShoe(rand);
    t.shoeSize = t.shoe.length;
  }
  for (const s of betting(t)) s.hands = [{ cards: [], bet: s.bet, doubled: false, done: false, surrendered: false, split: false, splitAces: false }];
  for (let k = 0; k < 2; k++) {
    for (const s of betting(t)) s.hands[0]!.cards.push(draw(t));
    t.dealer.push(draw(t));
  }
  t.holeOpen = false;
  // 表が A ならインシュランスの時間
  if (cardRank(t.dealer[0]!) === 0) {
    t.phase = 'insurance';
    t.deadline = now + BJ.insuranceSec * 1000;
    return;
  }
  afterInsurance(t, now);
}

/** インシュランスのあと（または表が A でないとき）: ディーラーが裏を見て、BJ ならすぐ精算 */
function afterInsurance(t: BjTable, now: number): void {
  const up = t.dealer[0]!;
  if ((cardRank(up) === 0 || cardPoint(up) === 10) && handValue(t.dealer).total === 21) {
    t.holeOpen = true;
    settle(t, now);
    return;
  }
  // インシュランスは負け（払ったお金は戻らない。精算で知らせる）。ナチュラルの手は終わり
  for (const s of betting(t)) s.hands[0]!.done = isNatural(s.hands[0]!);
  t.phase = 'playing';
  t.turn = null;
  nextTurn(t, now);
}

/** 次の番へ（終わっていない手の最初） */
function nextTurn(t: BjTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (!s || s.bet <= 0) continue;
    for (let k = 0; k < s.hands.length; k++) {
      if (!s.hands[k]!.done) {
        t.turn = { seat: i, hand: k };
        t.deadline = now + BJ.actSec * 1000;
        return;
      }
    }
  }
  t.turn = null;
  startDealer(t, now);
}

/** ディーラーの番の始め: 少し間をあけてから裏をめくる（bjTick が 1 枚ずつ進める） */
function startDealer(t: BjTable, now: number): void {
  t.phase = 'dealer';
  t.holeOpen = false;
  t.deadline = now + BJ.revealMs;
}

export type BjAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender' | 'insurance' | 'noInsurance';

/** その操作に要るお金（ダブル・スプリット・インシュランス）。要らなければ 0。できなければ理由 */
export function bjActionCost(t: BjTable, pid: string, a: BjAction, amount = 0): { cost: number } | { error: string } {
  const si = bjSeatOf(t, pid);
  const s = t.seats[si];
  if (!s || s.bet <= 0) return { error: 'この勝負に賭けていません' };
  if (a === 'insurance' || a === 'noInsurance') {
    if (t.phase !== 'insurance') return { error: '今はインシュランスを掛けられません' };
    if (s.insured) return { error: 'もう決めました' };
    if (a === 'noInsurance') return { cost: 0 };
    const max = Math.floor(s.bet / 2);
    if (!Number.isInteger(amount) || amount < 1 || amount > max) return { error: `インシュランスは ¥1〜¥${max.toLocaleString('ja-JP')}（賭け金の半分まで）` };
    return { cost: amount };
  }
  if (t.phase !== 'playing' || !t.turn || t.turn.seat !== si) return { error: 'あなたの番ではありません' };
  const h = s.hands[t.turn.hand]!;
  switch (a) {
    case 'hit':
    case 'stand':
      return { cost: 0 };
    case 'double':
      if (h.cards.length !== 2) return { error: 'ダブルダウンは最初の2枚のときだけです' };
      return { cost: h.bet };
    case 'split': {
      if (h.cards.length !== 2 || cardPoint(h.cards[0]!) !== cardPoint(h.cards[1]!)) return { error: '同じ数の2枚のときだけ分けられます' };
      if (s.hands.length >= BJ.maxHands) return { error: 'スプリットは3回までです' };
      return { cost: h.bet };
    }
    case 'surrender':
      if (h.cards.length !== 2 || s.hands.length > 1) return { error: 'サレンダーは最初の2枚のときだけです' };
      return { cost: 0 };
  }
}

/**
 * 操作を当てる（要るお金は払ってから）。返り値は戻すお金（サレンダーの半分）
 */
export function bjApply(t: BjTable, pid: string, a: BjAction, now: number, amount = 0): BjMoney[] {
  const si = bjSeatOf(t, pid);
  const s = t.seats[si]!;
  const out: BjMoney[] = [];
  if (a === 'insurance' || a === 'noInsurance') {
    s.insured = true;
    s.insurance = a === 'insurance' ? amount : 0;
    if (betting(t).every((x) => x.insured)) afterInsurance(t, now);
    return out;
  }
  const h = s.hands[t.turn!.hand]!;
  switch (a) {
    case 'hit': {
      h.cards.push(draw(t));
      const v = handValue(h.cards).total;
      if (v >= 21) h.done = true;
      break;
    }
    case 'stand':
      h.done = true;
      break;
    case 'double':
      h.bet *= 2;
      h.doubled = true;
      h.cards.push(draw(t));
      h.done = true;
      break;
    case 'split': {
      const aces = cardRank(h.cards[0]!) === 0;
      const second = h.cards.pop()!;
      const nh: BjHand = { cards: [second], bet: h.bet, doubled: false, done: false, surrendered: false, split: true, splitAces: aces };
      h.split = true;
      h.splitAces = aces;
      s.hands.splice(t.turn!.hand + 1, 0, nh);
      h.cards.push(draw(t));
      nh.cards.push(draw(t));
      // 21 になった手は終わり（A を分けた手も、ほかの手と同じように続けて引ける。オーナーの判断 2026-12-09）
      for (const x of [h, nh]) if (handValue(x.cards).total === 21) x.done = true;
      break;
    }
    case 'surrender':
      h.surrendered = true;
      h.done = true;
      h.result = 'surrender';
      h.payout = Math.floor(h.bet / 2);
      out.push({ key: bjKey(t, pid, 'surrender'), pid, amount: h.payout, memo: 'ブラックジャック: サレンダー（半分を戻す）' });
      break;
  }
  if (h.done) nextTurn(t, now);
  else t.deadline = now + BJ.actSec * 1000;
  return out;
}

/** ディーラーが引く必要があるか（勝負の残っている手がある・ソフト 17 未満） */
function dealerMustDraw(t: BjTable): boolean {
  const live = betting(t).some((s) => s.hands.some((h) => !h.surrendered && handValue(h.cards).total <= 21 && !isNatural(h)));
  return live && handValue(t.dealer).total < 17;
}

/**
 * ディーラーの番を 1 段進める（締め切りごと）: 裏をめくる → 引く必要があれば 1 枚引く → …… → 精算。
 * 1 段ごとに間をあける（端末はめくる・配る動きを見せる。オーナーの指示 2026-12-09）
 */
function dealerStep(t: BjTable, now: number): void {
  if (!t.holeOpen) {
    t.holeOpen = true;
    t.deadline = now + BJ.dealerStepMs;
    return;
  }
  if (dealerMustDraw(t)) {
    t.dealer.push(draw(t));
    t.deadline = now + BJ.dealerStepMs;
    return;
  }
  settle(t, now);
}

/** 精算（配当を payouts に入れる。地下のサーバーが会社のお金に入れる） */
function settle(t: BjTable, now: number): void {
  t.holeOpen = true;
  const dv = handValue(t.dealer).total;
  const dealerBJ = t.dealer.length === 2 && dv === 21;
  t.log = [];
  for (const s of betting(t)) {
    // インシュランス: ディーラーが BJ なら 3 倍が戻る
    if (s.insurance > 0 && dealerBJ) {
      t.payouts.push({ key: bjKey(t, s.pid, 'insurance'), pid: s.pid, amount: s.insurance * 3, memo: 'ブラックジャック: インシュランス' });
      t.log.push(`${s.name}: インシュランスの勝ち ¥${(s.insurance * 3).toLocaleString('ja-JP')}`);
    } else if (s.insurance > 0) t.log.push(`${s.name}: インシュランスは負け`);
    s.hands.forEach((h, k) => {
      if (h.surrendered) return;
      const v = handValue(h.cards).total;
      let res: BjHand['result'];
      let pay = 0;
      if (v > 21) res = 'bust';
      else if (isNatural(h) && !dealerBJ) {
        res = 'blackjack';
        pay = Math.floor(h.bet * 2.5);
      } else if (dealerBJ) {
        res = isNatural(h) ? 'push' : 'lose';
        pay = isNatural(h) ? h.bet : 0;
      } else if (dv > 21 || v > dv) {
        res = 'win';
        pay = h.bet * 2;
      } else if (v === dv) {
        res = 'push';
        pay = h.bet;
      } else res = 'lose';
      h.result = res;
      h.payout = pay;
      if (pay > 0) t.payouts.push({ key: bjKey(t, s.pid, `pay${k}`), pid: s.pid, amount: pay, memo: `ブラックジャック: ${RESULT_LABEL[res]}` });
      t.log.push(`${s.name}${s.hands.length > 1 ? `（${k + 1}手目）` : ''}: ${RESULT_LABEL[res]}${pay > 0 ? ` ¥${pay.toLocaleString('ja-JP')}` : ''}`);
    });
  }
  t.phase = 'settle';
  t.turn = null;
  t.deadline = now + BJ.showSec * 1000;
}

export const RESULT_LABEL: Record<NonNullable<BjHand['result']>, string> = {
  win: '勝ち',
  blackjack: 'ブラックジャック！',
  push: '引き分け（賭け金を返す）',
  lose: '負け',
  bust: 'バスト（負け）',
  surrender: 'サレンダー（半分を返す）',
};

/**
 * 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。締め切り（賭け・インシュランス・操作）を過ぎたら自動で進め、
 * ディーラーの番と精算をする。戻り値は「変わった」
 */
export function bjTick(t: BjTable, now: number, rand: Rand): boolean {
  switch (t.phase) {
    case 'idle':
      if (t.seats.some((s) => s)) {
        startBetting(t, now);
        return true;
      }
      return false;
    case 'betting': {
      const seated = t.seats.filter((s): s is BjSeat => !!s);
      if (seated.length === 0) {
        t.phase = 'idle';
        return true;
      }
      const allIn = seated.filter((s) => s.awaySince === null).every((s) => s.bet > 0);
      if (betting(t).length > 0 && (allIn || now >= t.deadline)) {
        t.round += 1;
        deal(t, now, rand);
        return true;
      }
      if (now >= t.deadline) {
        // 誰も賭けなかった: 続けて待つ（切れたままの人は席を立たせる）
        dropAway(t, now);
        startBetting(t, now);
        return true;
      }
      return false;
    }
    case 'insurance':
      if (now >= t.deadline) {
        for (const s of betting(t)) s.insured = true;
        afterInsurance(t, now);
        return true;
      }
      return false;
    case 'playing':
      if (t.turn && now >= t.deadline) {
        // 時間切れ（切れている人も）: スタンド
        const s = t.seats[t.turn.seat]!;
        s.hands[t.turn.hand]!.done = true;
        nextTurn(t, now);
        return true;
      }
      if (!t.turn) {
        startDealer(t, now);
        return true;
      }
      return false;
    case 'dealer':
      if (now < t.deadline) return false;
      dealerStep(t, now);
      return true;
    case 'settle':
      if (now >= t.deadline && t.payouts.length === 0) {
        // 次の勝負へ。席を立つ人・戻らない人を立たせる
        for (let i = 0; i < t.seats.length; i++) if (t.seats[i]?.leaving) t.seats[i] = null;
        dropAway(t, now);
        if (t.seats.every((s) => s === null)) t.phase = 'idle';
        else startBetting(t, now);
        return true;
      }
      return false;
  }
}

function dropAway(t: BjTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s && s.awaySince !== null && now - s.awaySince >= BJ.awaySec * 1000) t.seats[i] = null;
  }
}

/** 精算の配当を当て終わった（地下のサーバーが会社のお金に入れたあと） */
export function bjPayoutsDone(t: BjTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/**
 * 勝負の途中でサーバーが止まったとき: 賭けたお金をすべて返す（ダブル・スプリット・インシュランスの分も）。
 * 返すお金の指示を返し、台は賭けの前に戻す
 */
export function bjRefundAll(t: BjTable, now: number): BjMoney[] {
  const out: BjMoney[] = [];
  if (t.phase === 'insurance' || t.phase === 'playing' || t.phase === 'dealer' || (t.phase === 'betting' && betting(t).length > 0)) {
    for (const s of betting(t)) {
      const handBets = s.hands.length > 0 ? s.hands.reduce((a, h) => a + h.bet - (h.surrendered ? (h.payout ?? 0) : 0), 0) : s.bet;
      const total = handBets + s.insurance;
      if (total > 0) out.push({ key: bjKey(t, s.pid, `refund:${now}`), pid: s.pid, amount: total, memo: 'ブラックジャック: 勝負の中止（賭け金を返す）' });
    }
    startBetting(t, now);
  }
  return out;
}

/** 画面に出す形（山と、表になっていない裏のカードは出さない） */
export interface BjView {
  id: string;
  game: 'blackjack';
  minBet: number;
  phase: BjPhase;
  deadline: number;
  dealer: (number | null)[];
  dealerTotal: number | null;
  turn: { seat: number; hand: number } | null;
  seats: ({ pid: string; name: string; bet: number; insurance: number; insured: boolean; away: boolean; leaving: boolean; hands: { cards: number[]; bet: number; total: number; soft: boolean; doubled: boolean; done: boolean; result: BjHand['result'] | null; payout: number }[] } | null)[];
  log: string[];
  round: number;
}

export function bjView(t: BjTable): BjView {
  return {
    id: t.id,
    game: 'blackjack',
    minBet: t.minBet,
    phase: t.phase,
    deadline: t.deadline,
    dealer: t.dealer.map((c, i) => (i === 1 && !t.holeOpen ? null : c)),
    dealerTotal: t.dealer.length === 0 ? null : t.holeOpen ? handValue(t.dealer).total : handValue([t.dealer[0]!]).total,
    turn: t.turn,
    seats: t.seats.map((s) =>
      s
        ? {
            pid: s.pid,
            name: s.name,
            bet: s.bet,
            insurance: s.insurance,
            insured: s.insured,
            away: s.awaySince !== null,
            leaving: s.leaving,
            hands: s.hands.map((h) => {
              const v = handValue(h.cards);
              return { cards: [...h.cards], bet: h.bet, total: v.total, soft: v.soft, doubled: h.doubled, done: h.done, result: h.result ?? null, payout: h.payout ?? 0 };
            }),
          }
        : null,
    ),
    log: [...t.log],
    round: t.round,
  };
}
