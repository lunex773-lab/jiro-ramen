// JIRO BANK（docs/BANK_PLAN.md 7 章・指示書 PART 12）: 口座・預金・引き出し・送金と、会社のお金・日の確定・順位・破産・引退とのつながり
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyDeliveries,
  applyServerOp,
  auditBank,
  autoPlayDay,
  awayMoney,
  bankAdvance,
  bankExit,
  bankIngest,
  bankOf,
  bankOp,
  bankView,
  checkpointOwn,
  commitDay,
  createMarket,
  depositable,
  enterpriseValue,
  exportCompany,
  ensureEvents,
  finishSync,
  hasPrepSnapshot,
  joinMarket,
  jstMidnight,
  makeCtx,
  marketCreditAck,
  marketCreditInbox,
  marketView,
  opsSince,
  parseBankOp,
  playerCompany,
  rankValue,
  resetAccident,
  retireCompany,
  runSync,
  startDay,
  startNextDay,
  ugEnter,
  ugLeave,
  ugMoney,
  ugSpendable,
  type BankOp,
  type GameState,
  type MarketCompany,
  type MarketState,
} from '../src';
import { clone } from './helpers';

const P0 = '2026-12-25';
const H = 3_600_000;
const T0 = jstMidnight(P0) + 10 * H;
const OKU = 100_000_000;
let tok = 0;
let m: MarketState;
let me: MarketCompany;
let you: MarketCompany;

beforeEach(() => {
  m = createMarket({ id: 'bk', name: 'bk', seed: 7, now: T0, settings: { aiFill: false, maxCompanies: 4 }, creator: { ownerId: 'u1', companyName: '預け亭' } });
  expect(joinMarket(m, 'u2', '受け軒', T0).ok).toBe(true);
  me = playerCompany(m, 'u1')!;
  you = playerCompany(m, 'u2')!;
  me.state.money = 10_000_000;
});

const act = (c: MarketCompany, op: BankOp, now = T0, device?: number) => bankOp(m, c, op, now, device);
const good = (c: MarketCompany, op: BankOp, now = T0, device?: number) => {
  const r = act(c, op, now, device);
  if (!r.ok) throw new Error(r.reason);
  return r;
};
const bal = (c: MarketCompany) => m.bank!.accounts[c.id]?.bal ?? null;
const audit = () => expect(auditBank(m.bank!)).toEqual([]);
const profit = (net: number, at = T0, n = (m.bank?.src?.n ?? 0) + 1) => {
  const { b, log } = bankOf(m, at);
  bankIngest(b, log, 'e', [{ n, id: `rl1:${n}:${at}`, g: 'roulette', tb: 'rl1', at, bet: Math.max(0, net), pay: Math.max(0, -net), ref: 0, net }], at);
};
const begin = (c: MarketCompany, now = T0) => {
  const t = startDay(m, c.ownerId!, now, `t${++tok}`, c.progress.stateVersion);
  if (!t.ok) throw new Error(t.reason);
  return { ticket: t.ticket, dev: clone(c.state) as GameState };
};
/** 端末の代わり: 届け物を受け取って入れ、返事をする */
const deviceSync = (c: MarketCompany, dev: GameState, now = T0 + 500) => {
  const acks = applyDeliveries(dev, marketCreditInbox(m, c.ownerId!));
  expect(marketCreditAck(m, c.ownerId!, acks.map((a) => ({ id: a.id, applied: a.applied })), now).ok).toBe(true);
  return acks;
};
const sync = (now: number) => {
  for (;;) {
    const r = runSync(m, now);
    if (r.status === 'more') continue;
    if (r.status === 'ranking') finishSync(m, now);
    return;
  }
};

describe('口座・預金・引き出し', () => {
  it('口座を開いて預けると会社のお金が減って残高が増える。企業価値は変わらない', () => {
    expect(act(me, { k: 'deposit', amount: 100 })).toMatchObject({ ok: false });
    good(me, { k: 'open' });
    expect(act(me, { k: 'open' }).ok).toBe(false);
    const v = enterpriseValue(me.state);
    good(me, { k: 'deposit', amount: 3_000_000 });
    expect([me.state.money, bal(me), me.state.bank]).toEqual([7_000_000, 3_000_000, { dep: 3_000_000, x: 0 }]);
    expect(enterpriseValue(me.state)).toBe(v);
    good(me, { k: 'withdraw', amount: 1_000_000 });
    expect([me.state.money, bal(me)]).toEqual([8_000_000, 2_000_000]);
    good(me, { k: 'withdraw', amount: null });
    expect([me.state.money, bal(me), me.state.bank]).toEqual([10_000_000, 0, undefined]);
    expect(enterpriseValue(me.state)).toBe(v);
    audit();
  });

  it('足りない額・0 円・小数・負の額はできない', () => {
    good(me, { k: 'open' });
    expect(act(me, { k: 'deposit', amount: 10_000_001 }).ok).toBe(false);
    expect(act(me, { k: 'withdraw', amount: 1 }).ok).toBe(false);
    expect(act(me, { k: 'withdraw', amount: null }).ok).toBe(false);
    for (const amount of [0, -5, 1.5, NaN, Infinity, '100', null, 2 ** 60]) expect(parseBankOp({ k: 'deposit', amount })).toBeNull();
    expect(parseBankOp({ k: 'withdraw', amount: null })).toEqual({ k: 'withdraw', amount: null });
    expect(parseBankOp({ k: 'transfer', amount: 5, to: '' })).toBeNull();
    expect(parseBankOp({ k: 'steal', amount: 5 })).toBeNull();
    expect(parseBankOp([])).toBeNull();
    // 端末の手元のお金（まだ送っていない支出のあと）より多くは預けられない
    expect(act(me, { k: 'deposit', amount: 5_000_000 }, T0, 4_000_000).ok).toBe(false);
    expect([me.state.money, bal(me)]).toEqual([10_000_000, 0]);
    audit();
  });

  it('営業していない間の動きは、差分で端末が追いつける', () => {
    const since = me.progress.stateVersion;
    const dev = clone(me.state) as GameState;
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 3_000_000 });
    good(me, { k: 'withdraw', amount: 500_000 });
    const ops = opsSince(m, me, since)!;
    expect(ops).not.toBeNull();
    for (const op of ops) applyServerOp(dev, op);
    expect([dev.money, dev.bank]).toEqual([7_500_000, { dep: 2_500_000, x: 0 }]);
    expect(dev.ledger).toEqual(me.state.ledger);
  });

  it('営業中: 端末がお金を出してから残高に入る。引き出しは端末へ届く。日の確定でそのまま受け取られる', () => {
    good(me, { k: 'open' });
    const { ticket, dev } = begin(me);
    expect(good(me, { k: 'deposit', amount: 4_000_000 }, T0, dev.money).pending).toBe(true);
    expect(bal(me)).toBe(0);
    expect(deviceSync(me, dev).map((a) => a.applied)).toEqual([true]);
    expect([dev.money, dev.bank?.dep, bal(me)]).toEqual([6_000_000, 4_000_000, 4_000_000]);
    expect(me.state.money).toBe(10_000_000);
    good(me, { k: 'withdraw', amount: 1_000_000 }, T0 + 600);
    expect(bal(me)).toBe(3_000_000);
    deviceSync(me, dev);
    expect([dev.money, dev.bank?.dep]).toEqual([7_000_000, 3_000_000]);
    autoPlayDay(dev, ticket.gameDate, ticket.demand, { allowLoan: false });
    const end = dev.money;
    // 端末が預金の写しを書き換えても、サーバーの口座から作り直す
    dev.bank = { dep: 999 * OKU, x: -5 };
    const r = commitDay(m, 'u1', T0 + 1_000, ticket.token, dev);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect([me.state.money, me.state.bank]).toEqual([end, { dep: 3_000_000, x: 0 }]);
    audit();
  });

  it('営業中に返事が届かないまま確定しても、預金は一度だけ残高に入る', () => {
    good(me, { k: 'open' });
    const { ticket, dev } = begin(me);
    good(me, { k: 'deposit', amount: 4_000_000 }, T0, dev.money);
    // 端末は入れたが、返事が届かなかった
    applyDeliveries(dev, marketCreditInbox(m, 'u1'));
    applyDeliveries(dev, marketCreditInbox(m, 'u1'));
    autoPlayDay(dev, ticket.gameDate, ticket.demand, { allowLoan: false });
    const v = enterpriseValue({ ...dev, bank: { dep: 4_000_000, x: 0 } });
    expect(commitDay(m, 'u1', T0 + 1_000, ticket.token, dev).ok).toBe(true);
    expect([bal(me), me.state.bank?.dep, enterpriseValue(me.state)]).toEqual([4_000_000, 4_000_000, v]);
    // 日の記録の企業価値にも入っている
    expect(me.days[me.days.length - 1]!.value).toBe(v);
    audit();
  });

  it('営業中に端末のお金が足りなければ断られ、何も動かない。届く前に営業が終わればサーバーが入れる', () => {
    good(me, { k: 'open' });
    const { ticket, dev } = begin(me);
    good(me, { k: 'deposit', amount: 9_000_000 }, T0);
    dev.money -= 0; // 端末はそのまま
    const poor = clone(dev) as GameState;
    poor.money = 1_000;
    const acks = applyDeliveries(poor, marketCreditInbox(m, 'u1'));
    expect(acks[0]!.applied).toBe(false);
    marketCreditAck(m, 'u1', acks, T0 + 10);
    expect(bal(me)).toBe(0);
    good(me, { k: 'deposit', amount: 2_000_000 }, T0 + 20);
    autoPlayDay(dev, ticket.gameDate, ticket.demand, { allowLoan: false });
    const end = dev.money;
    expect(commitDay(m, 'u1', T0 + 1_000, ticket.token, dev).ok).toBe(true);
    expect([bal(me), me.state.money]).toEqual([2_000_000, end - 2_000_000]);
    audit();
  });

  it('営業中に預けられるのは、サーバーが確かめたお金まで（今日の売上は、営業を終えてから）', () => {
    good(me, { k: 'open' });
    begin(me);
    expect(depositable(m, me)).toBe(10_000_000);
    // 端末が「500 億円ある」と言っても、その日の始まりのお金より多くは預けられない
    const r = act(me, { k: 'deposit', amount: 500 * OKU }, T0, 500 * OKU);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('営業を終えてから');
    good(me, { k: 'deposit', amount: 6_000_000 }, T0, 500 * OKU);
    expect(depositable(m, me)).toBe(4_000_000);
    expect(act(me, { k: 'deposit', amount: 4_000_001 }, T0, 500 * OKU).ok).toBe(false);
    marketCreditAck(m, 'u1', marketCreditInbox(m, 'u1').map((d) => ({ id: d.id, applied: true })), T0);
    good(me, { k: 'withdraw', amount: 1_000_000 }, T0 + 1);
    expect(depositable(m, me)).toBe(4_000_000);
    marketCreditAck(m, 'u1', marketCreditInbox(m, 'u1').map((d) => ({ id: d.id, applied: true })), T0);
    expect(depositable(m, me)).toBe(5_000_000);
    audit();
  });

  it('預けてから営業の日を取り消しても、お金は増えも減りもしない', () => {
    good(me, { k: 'open' });
    begin(me);
    good(me, { k: 'deposit', amount: 10_000_000 }, T0, 10_000_000);
    marketCreditAck(m, 'u1', marketCreditInbox(m, 'u1').map((d) => ({ id: d.id, applied: true })), T0);
    good(me, { k: 'transfer', to: you.id, amount: 10_000_000 }, T0 + 1);
    const y0 = you.state.money;
    // 端末が日を送らないまま引退した（その日は取り消し）
    expect(retireCompany(m, 'u1', T0 + 2).ok).toBe(true);
    expect(me.state.money).toBe(0);
    good(you, { k: 'withdraw', amount: null }, T0 + 3);
    expect(you.state.money).toBe(y0 + 10_000_000);
    audit();
  });
});

describe('端末の外で動いたお金の食い違い（オーナーの報告 2026-12-25「預けても手持ちのお金が変わらない」）', () => {
  /** アプリを開き直す: 途中のセーブがなければ、サーバーの会社の状態から始める */
  const reopen = (c: MarketCompany, now = T0 + 5_000) => {
    const { ticket, dev } = begin(c, now);
    applyDeliveries(dev, ticket.applied ?? []);
    return { ticket, dev };
  };
  /** 地下から戻った端末: 差分を受け取って入れる */
  const catchUp = (c: MarketCompany, dev: GameState, since: number) => {
    for (const op of opsSince(m, c, since)!) applyServerOp(dev, op);
  };

  it('預けたあと、途中のセーブがないままアプリを閉じて開き直しても、手持ちのお金は減ったまま', () => {
    good(me, { k: 'open' });
    const a = begin(me);
    good(me, { k: 'deposit', amount: 4_000_000 }, T0, a.dev.money);
    deviceSync(me, a.dev);
    expect(a.dev.money).toBe(6_000_000);
    // 市場の画面の「現金」にも入る
    expect(me.state.money + (marketView(m, 'u1', T0 + 1_000).mine!.moved ?? 0)).toBe(6_000_000);
    const b = reopen(me);
    expect(b.ticket.resumed).toBe(true);
    expect(b.dev.money).toBe(6_000_000);
    expect(b.dev.bank?.dep).toBe(4_000_000);
    // 同じ条件をもう一度入れても、二重には引かない
    applyDeliveries(b.dev, b.ticket.applied ?? []);
    expect(b.dev.money).toBe(6_000_000);
    // 引き出しも同じ
    good(me, { k: 'withdraw', amount: 1_000_000 }, T0 + 6_000);
    deviceSync(me, b.dev, T0 + 6_500);
    const c = reopen(me, T0 + 7_000);
    expect(c.dev.money).toBe(7_000_000);
    // 日の確定: そのまま受け取られ、お金は合う
    autoPlayDay(c.dev, c.ticket.gameDate, c.ticket.demand, { allowLoan: false });
    const r = commitDay(m, 'u1', T0 + 60_000, c.ticket.token, c.dev);
    expect(r).toMatchObject({ ok: true });
    expect(me.state.money).toBe(c.dev.money);
    expect(bal(me)).toBe(3_000_000);
    expect(marketView(m, 'u1', T0 + 61_000).mine!.moved ?? 0).toBe(0);
    audit();
  });

  it('次の日の条件をもらってある間に引き出したお金は、地下で使える。預けたお金は使えない', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 6_000_000 });
    const since = me.progress.stateVersion;
    const a = begin(me);
    expect(a.dev.money).toBe(4_000_000);
    good(me, { k: 'withdraw', amount: 5_000_000 });
    deviceSync(me, a.dev);
    good(me, { k: 'deposit', amount: 2_000_000 }, T0 + 600, a.dev.money);
    deviceSync(me, a.dev, T0 + 700);
    expect(a.dev.money).toBe(7_000_000);
    const r = ugEnter(m, 'u1', T0 + 1_000, a.dev.money);
    expect(r).toMatchObject({ ok: true, money: 7_000_000 });
    expect(ugMoney(me)).toBe(7_000_000);
    expect(ugSpendable(me)).toBe(7_000_000);
    ugLeave(m, me.id);
    // 地上に戻る: 差分に同じお金が入っていても、二重には入れない。二度は預けられない
    catchUp(me, a.dev, since);
    expect(a.dev.money).toBe(7_000_000);
    expect(depositable(m, me)).toBe(7_000_000);
    expect(act(me, { k: 'deposit', amount: 7_000_001 }, T0 + 1_500)).toMatchObject({ ok: false });
    // 次の日の確定で、端末の取引とサーバーの取引（同じ鍵）を別のお金と数えない
    const t = startDay(m, 'u1', T0 + 2_000, `t${++tok}`, me.progress.stateVersion);
    if (!t.ok) throw new Error(t.reason);
    autoPlayDay(a.dev, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
    const d = commitDay(m, 'u1', T0 + 60_000, t.ticket.token, a.dev);
    expect(d.reject ?? []).toEqual([]);
    expect(d.ok).toBe(true);
    expect(me.state.money).toBe(a.dev.money);
    expect(bal(me)).toBe(3_000_000);
    audit();
  });

  it('端末がまだ受け取っていない引き出しがあるまま地下に入っても、二重にならず、あとで届く', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 6_000_000 });
    const since = me.progress.stateVersion;
    const a = begin(me);
    good(me, { k: 'withdraw', amount: 1_000_000 });
    // 端末は受け取っていない（手元は 400 万円のまま）
    expect(ugEnter(m, 'u1', T0 + 1_000, a.dev.money)).toMatchObject({ ok: true, money: 5_000_000 });
    expect(ugSpendable(me)).toBe(5_000_000);
    ugLeave(m, me.id);
    catchUp(me, a.dev, since);
    expect(a.dev.money).toBe(5_000_000);
    expect(me.state.money).toBe(5_000_000);
    expect(bal(me)).toBe(5_000_000);
  });

  it('店を開いていない端末（市場の画面）から: 営業中の日が残っていても、その場で残高に入り、次に店を開いた端末の手元から引かれている', () => {
    good(me, { k: 'open' });
    begin(me);
    expect(awayMoney(m, me)).toBe(10_000_000);
    expect(bankOp(m, me, { k: 'deposit', amount: 4_000_000 }, T0, undefined, true)).toEqual({ ok: true, text: '¥4,000,000 を預け入れました', amount: 4_000_000 });
    expect([bal(me), awayMoney(m, me), depositable(m, me), marketView(m, 'u1', T0).mine!.moved]).toEqual([4_000_000, 6_000_000, 6_000_000, -4_000_000]);
    expect(bankOp(m, me, { k: 'deposit', amount: 6_000_001 }, T0, undefined, true).ok).toBe(false);
    expect(bankOp(m, me, { k: 'withdraw', amount: 1_000_000 }, T0, undefined, true)).toMatchObject({ ok: true, amount: 1_000_000 });
    expect(marketCreditInbox(m, 'u1')).toEqual([]);
    const a = reopen(me);
    expect([a.dev.money, a.dev.bank?.dep, bal(me)]).toEqual([7_000_000, 3_000_000, 3_000_000]);
    autoPlayDay(a.dev, a.ticket.gameDate, a.ticket.demand, { allowLoan: false });
    expect(commitDay(m, 'u1', T0 + 60_000, a.ticket.token, a.dev)).toMatchObject({ ok: true });
    expect(me.state.money).toBe(a.dev.money);
    audit();
  });

  it('店を開いていない端末から: 途中のセーブで使ったお金までは預けられない。セーブに入っている・いない届け物を二重に数えない。前の版のセーブなら店を開くまで待つ', () => {
    good(me, { k: 'open' });
    const a = begin(me);
    good(me, { k: 'deposit', amount: 1_000_000 }, T0, a.dev.money);
    deviceSync(me, a.dev);
    // 店で 700 万円使って、途中のセーブをして閉じた（手元 200 万円）
    a.dev.money -= 7_000_000;
    const meta = { rev: 1, baseVersion: me.progress.stateVersion, token: a.ticket.token, savedAt: T0, day: a.dev.day, phase: a.dev.phase, sum: '', length: 0 };
    me.checkpoint = { ...meta, own: checkpointOwn(m, me, a.dev) };
    expect(awayMoney(m, me)).toBe(2_000_000);
    expect(bankOp(m, me, { k: 'deposit', amount: 2_000_001 }, T0, undefined, true)).toMatchObject({ ok: false });
    expect(bankOp(m, me, { k: 'deposit', amount: 500_000 }, T0, undefined, true).ok).toBe(true);
    expect([awayMoney(m, me), bal(me)]).toEqual([1_500_000, 1_500_000]);
    // 途中のセーブから続ける: セーブに入っている 100 万円は二度引かず、入っていない 50 万円だけ引く
    const t = startDay(m, 'u1', T0 + 1_000, 'x', me.progress.stateVersion);
    if (!t.ok) throw new Error(t.reason);
    applyDeliveries(a.dev, t.ticket.applied ?? []);
    expect(a.dev.money).toBe(1_500_000);
    // 前の版のセーブ（手元のお金が分からない）: 今までどおり、店を開いたときに動く
    me.checkpoint = meta;
    expect(awayMoney(m, me)).toBeNull();
    expect(bankOp(m, me, { k: 'deposit', amount: 500_000 }, T0, undefined, true)).toMatchObject({ ok: true, pending: true });
    expect(bal(me)).toBe(1_500_000);
    // 新しいセーブが届いたあとの操作で、待っていた分も一緒に動く
    me.checkpoint = { ...meta, own: checkpointOwn(m, me, a.dev) };
    expect(bankOp(m, me, { k: 'deposit', amount: 300_000 }, T0, undefined, true)).toMatchObject({ ok: true, amount: 300_000 });
    expect([bal(me), awayMoney(m, me), marketCreditInbox(m, 'u1').length]).toEqual([2_300_000, 700_000, 0]);
    audit();
  });

  it('爆発事故のリセットで仕込みの前に戻しても、その日に預けた・引き出したお金は戻らない', () => {
    good(me, { k: 'open' });
    const a = begin(me);
    const s = a.dev;
    startNextDay(s, makeCtx());
    expect(hasPrepSnapshot(s)).toBe(true);
    const start = s.money;
    good(me, { k: 'deposit', amount: 4_000_000 }, T0, s.money);
    deviceSync(me, s);
    good(me, { k: 'withdraw', amount: 1_000_000 }, T0 + 100);
    deviceSync(me, s, T0 + 600);
    s.money -= 123;
    ensureEvents(s).accident = { id: 'ac1', eventId: null, day: s.day, stage: 'destroyed', t: 9_999 } as never;
    expect(resetAccident(s, s.players[0]!.id, 'ac1', makeCtx())).toMatchObject({ ok: true });
    expect([s.money, s.bank?.dep, s.appliedCredits?.length]).toEqual([start - 3_000_000, 3_000_000, 2]);
    autoPlayDay(s, a.ticket.gameDate, a.ticket.demand, { allowLoan: false });
    const r = commitDay(m, 'u1', T0 + 60_000, a.ticket.token, s);
    expect(r.reject ?? []).toEqual([]);
    expect([me.state.money, bal(me)]).toEqual([s.money, 3_000_000]);
    audit();
  });

  it('前の版で、会社の状態に入れないまま残っていた届け物: 次の日を始めるとき・銀行を使うときに片付ける', () => {
    good(me, { k: 'open' });
    const a = begin(me);
    good(me, { k: 'deposit', amount: 4_000_000 }, T0, a.dev.money);
    deviceSync(me, a.dev);
    // 前の版の地下: 次の日の条件だけを取り消していた
    me.openDay = null;
    const old = clone(m);
    // 銀行: 同じお金を二度は預けられない
    expect(act(me, { k: 'deposit', amount: 6_000_001 }, T0 + 1_000)).toMatchObject({ ok: false });
    expect(me.state.money).toBe(6_000_000);
    // 次の日を始める: 状態を新しくしてから、もう一度始めてもらう
    const c = playerCompany(old, 'u1')!;
    const v = c.progress.stateVersion;
    expect(startDay(old, 'u1', T0 + 1_000, 'again', v)).toMatchObject({ ok: false, code: 'stale' });
    expect(c.state.money).toBe(6_000_000);
    expect(startDay(old, 'u1', T0 + 1_000, 'again', c.progress.stateVersion).ok).toBe(true);
  });
});

describe('送金', () => {
  it('口座から口座へ動く。順位に使う企業価値は、送った側も受け取った側も変わらない', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 5_000_000 });
    const v = [me, you].map((c) => rankValue(c.state));
    const e = [me, you].map((c) => enterpriseValue(c.state));
    good(me, { k: 'transfer', to: you.id, amount: 2_000_000 });
    expect([bal(me), bal(you)]).toEqual([3_000_000, 2_000_000]);
    expect([me, you].map((c) => rankValue(c.state))).toEqual(v);
    expect([me, you].map((c) => enterpriseValue(c.state))).toEqual([e[0]! - 2_000_000, e[1]! + 2_000_000]);
    // 引き出しても、送り返しても同じ
    good(you, { k: 'withdraw', amount: 1_500_000 });
    good(you, { k: 'transfer', to: me.id, amount: 500_000 });
    expect([me, you].map((c) => rankValue(c.state))).toEqual(v);
    audit();
  });

  it('相手に口座がなくても送れる（相手の口座ができる）。口座のあるなしは相手に送っても分からない', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 1_000 });
    const r1 = good(me, { k: 'transfer', to: you.id, amount: 10 });
    const r2 = good(me, { k: 'transfer', to: you.id, amount: 10 });
    expect(r1.text).toBe(r2.text);
    expect(bankView(m, you.id, T0).me).toMatchObject({ bal: 20, auto: true });
    good(you, { k: 'open' });
    expect(bankView(m, you.id, T0).me!.auto).toBeUndefined();
    expect(bankView(m, you.id, T0).me!.tx.map((t) => [t.k, t.amt, t.who])).toEqual([
      ['recv', 10, '預け亭'],
      ['recv', 10, '預け亭'],
    ]);
  });

  it('自分・いない会社・足りない額・引退した会社には送れない', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 1_000 });
    expect(act(me, { k: 'transfer', to: me.id, amount: 1 }).ok).toBe(false);
    expect(act(me, { k: 'transfer', to: 'c99', amount: 1 }).ok).toBe(false);
    expect(act(me, { k: 'transfer', to: you.id, amount: 1_001 }).ok).toBe(false);
    retireCompany(m, 'u2', T0);
    expect(act(me, { k: 'transfer', to: you.id, amount: 1 }).ok).toBe(false);
    expect(bal(me)).toBe(1_000);
    audit();
  });

  it('同時に送り合っても、残高は合う', () => {
    for (const c of [me, you]) {
      c.state.money = 1_000_000;
      good(c, { k: 'open' });
      good(c, { k: 'deposit', amount: 1_000_000 });
    }
    for (let i = 0; i < 50; i++) {
      good(me, { k: 'transfer', to: you.id, amount: 7 + i }, T0 + i);
      good(you, { k: 'transfer', to: me.id, amount: 3 + i }, T0 + i);
    }
    expect([bal(me), bal(you)]).toEqual([1_000_000 - 200, 1_000_000 + 200]);
    expect(m.bank!.accounts[me.id]!.x + m.bank!.accounts[you.id]!.x).toBe(0);
    audit();
  });

  it('日の記録（ランキングのもと）の企業価値にも、送金は入らない', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 5_000_000 });
    const { ticket, dev } = begin(you);
    autoPlayDay(dev, ticket.gameDate, ticket.demand, { allowLoan: false });
    const v = enterpriseValue(dev);
    good(me, { k: 'transfer', to: you.id, amount: 5_000_000 });
    expect(commitDay(m, 'u2', T0 + 1_000, ticket.token, dev).ok).toBe(true);
    expect(you.state.bank).toEqual({ dep: 5_000_000, x: 5_000_000 });
    expect(you.days[0]!.value).toBe(v);
  });
});

describe('利息と時間', () => {
  it('利息は引き出しのときに残高へ入り、全額を引き出せる。0 時の同期で会社の写しに入る', () => {
    profit(200 * OKU);
    me.state.money = 100 * OKU;
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 100 * OKU });
    expect(m.bank!.bp).toBe(500);
    const view = bankView(m, me.id, T0 + 6 * H);
    expect(view.me!.due).toBe(3_424_657);
    expect(view.me!.day).toBe(3_424_657);
    m.pendingPeriods = [P0];
    sync(jstMidnight('2026-12-26') + 1_000);
    expect(me.state.bank!.dep).toBe(100 * OKU + 7_990_867);
    good(me, { k: 'withdraw', amount: null }, jstMidnight('2026-12-26') + H);
    expect(bal(me)).toBe(0);
    expect(me.state.money).toBeGreaterThan(100 * OKU + 7_990_867 + 500_000);
    const kinds = bankView(m, me.id, jstMidnight('2026-12-26') + H).me!.tx.map((t) => t.k);
    expect(kinds).toEqual(['withdraw', 'interest', 'interest', 'deposit', 'open']);
    audit();
  });

  it('端末の時計は使わない: 過去の時刻で呼ばれても、利息は戻りも増えもしない', () => {
    profit(200 * OKU);
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 10_000_000 });
    good(me, { k: 'withdraw', amount: 1 }, T0 + 5 * H);
    const a = JSON.stringify(m.bank!.accounts[me.id]);
    bankAdvance(m.bank!, m.bankLog!, T0 + H);
    expect(m.bank!.at).toBe(T0 + 5 * H);
    expect(JSON.stringify(m.bank!.accounts[me.id])).toBe(a);
  });

  it('保存して読み直しても（サーバーの再起動）、続きから同じ結果になる', () => {
    profit(200 * OKU);
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 9_999_999 });
    const saved = clone(m) as MarketState;
    // 片方は見に行くだけ（保存しない）で時計を進める
    for (let i = 1; i < 30; i++) bankView(m, me.id, T0 + i * 1_234_567);
    const a = bankView(m, me.id, T0 + 3 * 24 * H);
    const b = bankView(saved, me.id, T0 + 3 * 24 * H);
    expect(b).toEqual(a);
  });
});

describe('期限を過ぎた支払い・破産・引退・移動', () => {
  const owe = (c: MarketCompany, amount: number) => c.state.arrears.push({ id: `ar${amount}`, amount, reason: 'カジノのツケ', sinceDay: 0, dueDay: -1 });

  it('自動営業の日: 期限を過ぎた未払金が払えなければ、預金から足りない分だけ引き出して払う（破産しない）', () => {
    // 相手だけが手動で 1 日進み、自分は 0 時に自動営業になる
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 10_000_000 });
    owe(me, 4_000_000);
    const { ticket, dev } = begin(you);
    autoPlayDay(dev, ticket.gameDate, ticket.demand, { allowLoan: false });
    expect(commitDay(m, 'u2', T0 + 1_000, ticket.token, dev).ok).toBe(true);
    sync(jstMidnight('2026-12-26') + 1_000);
    expect(me.status).toBe('active');
    expect(me.state.arrears.some((a) => a.id === 'ar4000000')).toBe(false);
    const tx = bankView(m, me.id, jstMidnight('2026-12-26') + 2_000).me!.tx.find((t) => t.k === 'cover')!;
    expect(-tx.amt).toBeGreaterThan(0);
    expect(-tx.amt).toBeLessThanOrEqual(4_000_000);
    expect(bal(me)).toBe(10_000_000 + tx.amt);
    audit();
  });

  it('自動営業の日: 預金を足しても払えなければ破産し、残りの預金は会社のお金に戻る', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 10_000_000 });
    owe(me, 50 * OKU);
    const { ticket, dev } = begin(you);
    autoPlayDay(dev, ticket.gameDate, ticket.demand, { allowLoan: false });
    commitDay(m, 'u2', T0 + 1_000, ticket.token, dev);
    sync(jstMidnight('2026-12-26') + 1_000);
    expect(me.status).toBe('bankrupt');
    expect(m.bank!.accounts[me.id]).toBeUndefined();
    audit();
  });

  it('営業中の端末: 自動の引き出しは届け物で届き、未払金を払って次の日へ進める', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 9_990_000 });
    const { dev } = begin(me);
    owe({ ...me, state: dev }, 5_000_000);
    good(me, { k: 'withdraw', amount: 4_990_000, auto: true }, T0 + 1);
    deviceSync(me, dev);
    expect(dev.money).toBe(5_000_000);
    expect(m.bankLog!.tx[me.id]!.at(-1)!.k).toBe('cover');
  });

  it('引退すると預金は会社のお金に戻り、借金の返済に使われる。口座と記録はなくなる', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 10_000_000 });
    const d0 = m.bank!.dep;
    expect(retireCompany(m, 'u1', T0 + 10).ok).toBe(true);
    expect(me.state.money).toBe(10_000_000);
    expect(m.bank!.dep).toBe(d0 - 10_000_000);
    expect(m.bank!.accounts[me.id]).toBeUndefined();
    expect(m.bankLog!.tx[me.id]).toBeUndefined();
    audit();
  });

  it('営業中で届く途中の引き出しがあるまま引退しても、お金はなくならない', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 10_000_000 });
    begin(me);
    good(me, { k: 'withdraw', amount: 7_000_000 }, T0 + 1);
    expect(marketCreditInbox(m, 'u1')).toHaveLength(1);
    expect(retireCompany(m, 'u1', T0 + 10).ok).toBe(true);
    expect(me.state.money).toBe(10_000_000);
    expect(marketCreditInbox(m, 'u1')).toHaveLength(0);
    audit();
  });

  it('別の市場へ移るとき、預金は全額持っていく。送金の累計は残り、順位の企業価値は変わらない', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 10_000_000 });
    good(me, { k: 'transfer', to: you.id, amount: 4_000_000 });
    const v = rankValue(me.state);
    m.settings.endsAt = T0 + 1;
    const r = exportCompany(m, 'u1', T0 + 10);
    expect(r.ok).toBe(true);
    expect(r.company!.state.money).toBe(6_000_000);
    expect(r.company!.state.bank).toEqual({ dep: 0, x: -4_000_000 });
    expect(rankValue(r.company!.state)).toBe(v);
    expect(bankExit(m, me, T0 + 11)).toBe(0);
    audit();
  });
});

describe('画面に渡す形', () => {
  it('ほかの人の預金額は入らない（合計だけ）', () => {
    good(me, { k: 'open' });
    good(me, { k: 'deposit', amount: 1_234_567 });
    good(you, { k: 'open' });
    const v = bankView(m, you.id, T0);
    expect(JSON.stringify({ ...v, funds: null, totals: null })).not.toContain('1234567');
    expect(v.funds.dep).toBe(1_234_567);
    expect(v.to).toEqual([{ id: me.id, name: me.name }]);
    expect(v.accounts).toBe(2);
    expect(bankView(m, null, T0).me).toBeNull();
  });
});
