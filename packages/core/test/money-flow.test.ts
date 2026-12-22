// お金の流れの一元化（オーナーの指示 2026-12-08）: サーバーが会社の状態を動かすのは company-money.ts の入口だけ。
// 差分の記録から、端末はまるごと読み直さずに追いつける。地下で稼いだお金はそのまま地上の所持金に入り、
// 閉店後に手元でした変更（まだ送っていない）は消えない。次の日も、確かめで受け取られる
import { describe, expect, it } from 'vitest';
import {
  applyDeliveries,
  applyServerOp,
  autoPlayDay,
  blackMarketBuy,
  cash,
  casinoMoney,
  checkMoney,
  commitDay,
  commitServerOp,
  createMarket,
  marketCatchUp,
  marketCreditInbox,
  moneyBase,
  opsSince,
  playerCompany,
  runSync,
  serverCash,
  startDay,
  tradeExecute,
  ugEnter,
  ugLeave,
  ugMoney,
  TSUKE_REASON,
  WEAPONS,
  type GameState,
  type MarketState,
} from '../src';
import { clone } from './helpers';

const T0 = Date.UTC(2026, 11, 8, 1, 0, 0);
const mk = (): MarketState => createMarket({ id: 'm', name: 'お金の市場', seed: 11, now: T0, settings: { aiFill: false }, creator: { ownerId: 'u1', companyName: '一号店' } });

/** 端末の 1 日（日の条件をもらって営業し、送る） */
function playAndCommit(m: MarketState, owner: string, dev: GameState, token: string, version: number, now: number) {
  const t = startDay(m, owner, now, token, version);
  if (!t.ok) throw new Error(`${t.code}: ${t.reason}`);
  autoPlayDay(dev, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
  // 送るのは文字列にした状態（サーバーの状態と端末の状態は別のもの）
  const r = commitDay(m, owner, now + 1000, token, clone(dev));
  return { t, r };
}

describe('サーバーが動かした差分（company-money.ts）', () => {
  it('差分は版でつながる。記録に残さない変更があれば、つながらない（まるごと読み直す）', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    const v0 = c.progress.stateVersion;
    expect(opsSince(m, c, v0)).toEqual([]);
    serverCash(m, c, 'casino', 1000, '配当', 'ug:a');
    serverCash(m, c, 'casino', -300, '賭け', 'ug:b');
    expect(c.progress.stateVersion).toBe(v0 + 2);
    expect(opsSince(m, c, v0)?.map((o) => [o.f, o.t])).toEqual([
      [v0, v0 + 1],
      [v0 + 1, v0 + 2],
    ]);
    expect(opsSince(m, c, v0 + 1)?.length).toBe(1);
    // 同じ鍵は二度動かさない
    expect(serverCash(m, c, 'casino', 1000, '配当', 'ug:a')).toBe(false);
    // 記録に残さない変更（経営の画面の操作など）で版が進んだ
    c.progress.stateVersion += 1;
    expect(opsSince(m, c, v0)).toBeNull();
    expect(marketCatchUp(m, 'u1', v0)).toEqual({ version: c.progress.stateVersion, reload: true });
    // そのあとの差分は、新しい版から始まる
    serverCash(m, c, 'casino', 500, '配当', 'ug:c');
    expect(opsSince(m, c, v0 + 3)?.length).toBe(1);
  });

  it('端末に差分を入れると、サーバーと同じお金・台帳・保管庫になる。同じ差分は二度入れない。取引の id は端末の番号とぶつからない', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    c.state.money = 600_000_000;
    const dev = clone(c.state);
    const v0 = c.progress.stateVersion;
    expect(ugEnter(m, 'u1', T0, dev.money).ok).toBe(true);
    expect(casinoMoney(m, 'u1', -50_000, 'bj:1:bet', 'BJ の賭け', T0).ok).toBe(true);
    expect(casinoMoney(m, 'u1', 120_000, 'bj:1:win', 'BJ の配当', T0).ok).toBe(true);
    expect(blackMarketBuy(m, 'u1', 'pistol', 1, 'b1', T0).ok).toBe(true);
    expect(blackMarketBuy(m, 'u1', 'ammo:pistol', 5, 'b2', T0).ok).toBe(true);
    const sync = marketCatchUp(m, 'u1', v0);
    if (!sync || 'reload' in sync) throw new Error('つながらない');
    for (const op of sync.ops) applyServerOp(dev, op);
    expect(dev.money).toBe(c.state.money);
    expect(dev.ledger).toEqual(c.state.ledger);
    expect(dev.armory?.owned).toEqual(['pistol']);
    expect(dev.armory?.ammo?.pistol).toBe(5);
    expect(dev.nextId).toBe(c.state.nextId);
    expect(c.state.transactions.filter((t) => t.key.startsWith('ug:') || t.key.startsWith('bm:')).every((t) => t.id.startsWith('S'))).toBe(true);
    // もう一度入れても変わらない
    const money = dev.money;
    for (const op of sync.ops) applyServerOp(dev, op);
    expect(dev.money).toBe(money);
    expect(dev.armory?.ammo?.pistol).toBe(5);
  });
});

describe('地下で稼いだお金はそのまま地上でも一致する（オーナーの報告 2026-12-08）', () => {
  it('閉店後に手元で使ったお金を残したまま、地下の収支が地上の所持金に入り、次の日も受け取られる', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    c.state.money = 10_000_000;
    // 1 日目を送る
    const dev = clone(c.state);
    const d1 = playAndCommit(m, 'u1', dev, 'tok1', c.progress.stateVersion, T0);
    expect(d1.r.ok, JSON.stringify(d1.r)).toBe(true);
    let version = d1.r.ok ? d1.r.stateVersion! : 0;
    expect(c.state.money).toBe(dev.money);
    // 日を送ったあと、次の日の条件をすぐもらっておく（端末の流れ）
    expect(startDay(m, 'u1', T0 + 2000, 'tok2', version).ok).toBe(true);
    // 閉店後に手元でお金を使う（まだ送っていない）
    expect(cash(dev, 'advertising', -30_000, '閉店後のチラシ', 'local:ad')).toBe(true);
    const local = dev.money;
    expect(local).toBe(c.state.money - 30_000);
    // 地下に入る: 端末の所持金を送る。地下の画面は地上と同じ所持金。賭けられるのは少ない方（手元で使った分は使えない）
    const e = ugEnter(m, 'u1', T0 + 3000, dev.money);
    expect(e.ok).toBe(true);
    if (e.ok) expect(e.money).toBe(local);
    expect(c.openDay).toBeNull();
    expect(casinoMoney(m, 'u1', -c.state.money, 'all-in', '全部賭ける', T0 + 3100)).toEqual({ ok: false, reason: 'お金が足りません' });
    expect(casinoMoney(m, 'u1', -200_000, 'bj:1:bet', 'BJ の賭け', T0 + 3200).ok).toBe(true);
    const win = casinoMoney(m, 'u1', 500_000, 'bj:1:win', 'BJ の配当', T0 + 3300);
    expect(win.ok).toBe(true);
    if (win.ok) expect(win.money).toBe(local + 300_000);
    expect(blackMarketBuy(m, 'u1', 'knife', 1, 'k1', T0 + 3400).ok).toBe(true);
    const shown = ugMoney(c);
    expect(shown).toBe(local + 300_000 - WEAPONS.knife!.price);
    ugLeave(m, c.id);
    // 地上に戻る: 差分だけ受け取って手元に入れる（まるごと読み直さない）
    const sync = marketCatchUp(m, 'u1', version);
    if (!sync || 'reload' in sync) throw new Error('つながらない');
    for (const op of sync.ops) applyServerOp(dev, op);
    version = sync.version;
    expect(dev.money).toBe(shown);
    expect(dev.transactions.some((t) => t.key === 'local:ad')).toBe(true);
    expect(dev.armory?.owned).toContain('knife');
    // 次の日を始められ（版が合う）、営業して送ると受け取られる
    const d2 = playAndCommit(m, 'u1', dev, 'tok3', version, T0 + 5000);
    expect(d2.r.ok, JSON.stringify(d2.r)).toBe(true);
    expect(c.state.money).toBe(dev.money);
    expect(c.state.transactions.some((t) => t.key === 'local:ad')).toBe(true);
  });

  it('チンチロのツケ（オーナーの指示 2026-12-09）: 払えるだけ払い、足りない分は未払金。端末も差分で受け取り、次の日の支払いで払えなければ破産', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    const dev = clone(c.state);
    const d1 = playAndCommit(m, 'u1', dev, 'tok1', c.progress.stateVersion, T0);
    expect(d1.r.ok, JSON.stringify(d1.r)).toBe(true);
    let version = d1.r.ok ? d1.r.stateVersion! : 0;
    expect(ugEnter(m, 'u1', T0 + 3000, dev.money).ok).toBe(true);
    const day = c.state.day;
    // 払える額ならツケにしない（取引だけ）
    const before = c.state.money;
    expect(casinoMoney(m, 'u1', -800, 'ch:ch1:1:u1:bet1:owe', 'チンチロ: 2倍の負けの残り', T0 + 3050, undefined, true, true)).toEqual({ ok: true, money: dev.money - 800, paid: 800, owed: 0 });
    expect(c.state.money).toBe(before - 800);
    expect(c.state.arrears).toEqual([]);
    const have = c.state.money;
    // 所持金より大きな負けの残り: 所持金を全部払い、残りはツケ（期限はその日 = 次の日の支払い）
    const big = have + 50_000_000;
    const r = casinoMoney(m, 'u1', -big, 'ch:ch1:2:u1:bet2:owe', 'チンチロ: 10倍の負けの残り', T0 + 3100, undefined, true, true);
    expect(r).toEqual({ ok: true, money: 0, paid: have, owed: 50_000_000 });
    expect(c.state.money).toBe(0);
    expect(c.state.arrears).toEqual([{ id: 'ug:ch:ch1:2:u1:bet2:owe:ar', amount: 50_000_000, reason: TSUKE_REASON, sinceDay: day, dueDay: day }]);
    // 送り直し（返事が届かなかった）: 二重にしない。ツケの額も返す
    expect(casinoMoney(m, 'u1', -big, 'ch:ch1:2:u1:bet2:owe', 'チンチロ: 10倍の負けの残り', T0 + 3200, undefined, true, true)).toMatchObject({ ok: true, duplicate: true, paid: have, owed: 50_000_000 });
    expect(c.state.arrears.length).toBe(1);
    ugLeave(m, c.id);
    // 端末は差分で受け取る（所持金・未払金がサーバーと同じ）。同じ差分は二度入れない
    const sync = marketCatchUp(m, 'u1', version);
    if (!sync || 'reload' in sync) throw new Error('つながらない');
    for (const op of sync.ops) applyServerOp(dev, op);
    for (const op of sync.ops) applyServerOp(dev, op);
    version = sync.version;
    expect(dev.money).toBe(c.state.money);
    expect(dev.arrears).toEqual(c.state.arrears);
    // 次の日は始められ（期限はまだ）、営業して送ると受け取られる（売上で払える分は払う）
    const d2 = playAndCommit(m, 'u1', dev, 'tok3', version, T0 + 5000);
    expect(d2.r.ok, JSON.stringify(d2.r)).toBe(true);
    expect(dev.arrears.reduce((a, x) => a + x.amount, 0)).toBeGreaterThan(0);
    expect(dev.arrears.reduce((a, x) => a + x.amount, 0)).toBeLessThan(50_000_000);
    // その次の日へ進むとき、期限を過ぎたツケを払えない（設備の売却・融資を合わせても）: 破産
    const v2 = d2.r.ok ? d2.r.stateVersion! : 0;
    const d3 = playAndCommit(m, 'u1', dev, 'tok4', v2, T0 + 9000);
    expect(d3.r).toMatchObject({ ok: true, bankrupt: true });
    expect(c.status).toBe('bankrupt');
  });

  it('プレイヤー間取引: 両方の端末が差分で追いつき、次の日も受け取られる', () => {
    const m = mk();
    m.companies.push({ ...clone(playerCompany(m, 'u1')!), id: 'c2', ownerId: 'u2', name: '二号店' });
    const A = playerCompany(m, 'u1')!;
    const B = playerCompany(m, 'u2')!;
    A.state.money = 5_000_000;
    B.state.money = 5_000_000;
    const devA = clone(A.state);
    const devB = clone(B.state);
    const va = A.progress.stateVersion;
    const vb = B.progress.stateVersion;
    expect(ugEnter(m, 'u1', T0, devA.money).ok).toBe(true);
    expect(ugEnter(m, 'u2', T0, devB.money).ok).toBe(true);
    expect(blackMarketBuy(m, 'u1', 'pistol', 1, 'p', T0).ok).toBe(true);
    const r = tradeExecute(m, 'u1', { money: 0, weapons: ['pistol'], ammo: {}, bombs: 0 }, 'u2', { money: 800_000, weapons: [], ammo: {}, bombs: 0 }, 'tr1', T0);
    expect(r.ok).toBe(true);
    for (const [owner, dev, v] of [['u1', devA, va], ['u2', devB, vb]] as const) {
      const sync = marketCatchUp(m, owner, v);
      if (!sync || 'reload' in sync) throw new Error('つながらない');
      for (const op of sync.ops) applyServerOp(dev, op);
    }
    expect(devA.money).toBe(A.state.money);
    expect(devB.money).toBe(B.state.money);
    expect(devA.armory?.owned ?? []).not.toContain('pistol');
    expect(devB.armory?.owned).toContain('pistol');
    ugLeave(m, A.id);
    ugLeave(m, B.id);
    const a = playAndCommit(m, 'u1', devA, 'ta', A.progress.stateVersion, T0 + 5000);
    expect(a.r.ok, JSON.stringify(a.r)).toBe(true);
    const b = playAndCommit(m, 'u2', devB, 'tb', B.progress.stateVersion, T0 + 5000);
    expect(b.r.ok, JSON.stringify(b.r)).toBe(true);
  });

  it('記録に残さない変更があったときは、つながらず読み直しになる（古い差分を入れない）', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    const v0 = c.progress.stateVersion;
    commitServerOp(m, c, { arm: { missiles: 1 } });
    c.progress.stateVersion += 1;
    expect(marketCatchUp(m, 'u1', v0)).toEqual({ version: v0 + 2, reload: true });
  });

  it('地下の勝負の配当が、地上で営業している日に届いたら届け物になり、確定で受け取られる', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    c.state.money = 3_000_000;
    const t = startDay(m, 'u1', T0, 'tok1', c.progress.stateVersion);
    if (!t.ok) throw new Error(t.reason);
    const dev = clone(c.state);
    const v = c.progress.stateVersion;
    expect(casinoMoney(m, 'u1', 70_000, 'mj:9:settle', '麻雀の精算', T0 + 10).ok).toBe(true);
    // 営業中の会社の状態は動かさない（版も進まない）
    expect(c.progress.stateVersion).toBe(v);
    expect(m.creditDeliveries?.some((d) => d.id === 'ug:mj:9:settle' && d.amount === 70_000)).toBe(true);
    // 二度目は届け物を見て二重にしない
    expect(casinoMoney(m, 'u1', 70_000, 'mj:9:settle', '麻雀の精算', T0 + 20)).toMatchObject({ ok: true, duplicate: true });
    // 端末が届け物を入れて営業し、送ると受け取られる
    applyDeliveries(dev, marketCreditInbox(m, 'u1'));
    autoPlayDay(dev, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
    const r = commitDay(m, 'u1', T0 + 1000, 'tok1', clone(dev));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(c.state.transactions.some((x) => x.key === 'ug:mj:9:settle')).toBe(true);
  });
});

describe('残高と台帳の合計の確かめ（docs/CLOUDFLARE_OPTIMIZATION_PLAN.md 5.4）', () => {
  it('営業・サーバーの入出金・0時の計算では、元手（所持金 − 台帳の合計）が変わらない', () => {
    // AI の会社もいる市場
    const m = createMarket({ id: 'm', name: 'お金の市場', seed: 11, now: T0, creator: { ownerId: 'u1', companyName: '一号店' } });
    const c = playerCompany(m, 'u1')!;
    const base = moneyBase(c.state);
    for (const x of m.companies) expect(checkMoney(x)).toBe(0);
    let now = T0;
    for (let d = 0; d < 5; d++) {
      now += 60_000;
      const { r } = playAndCommit(m, 'u1', clone(c.state), `t${d}`, c.progress.stateVersion, now);
      expect(r.ok, r.reason).toBe(true);
      serverCash(m, c, 'casino', 12_345, '配当', `ug:w${d}`);
      serverCash(m, c, 'casino', -2_000, '賭け', `ug:l${d}`);
      expect(checkMoney(c)).toBe(0);
    }
    // 次の日の 0 時の計算（全社の日付をそろえる）
    const ai = m.companies.filter((x) => x.kind === 'ai');
    expect(ai.length).toBeGreaterThan(0);
    const before = ai.map((x) => x.state.money);
    let r = runSync(m, T0 + 26 * 3_600_000);
    while (r.status === 'more') r = runSync(m, T0 + 26 * 3_600_000);
    expect(r.status).toBe('ranking');
    expect(ai.map((x) => x.state.money)).not.toEqual(before);
    for (const x of m.companies) expect(checkMoney(x), x.name).toBe(0);
    expect(moneyBase(c.state)).toBe(base);
  });

  it('取引のないお金の動きを見つける（1 回だけ知らせる。お金は変えない）', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    expect(checkMoney(c)).toBe(0);
    c.state.money += 777;
    const money = c.state.money;
    expect(checkMoney(c)).toBe(777);
    expect(checkMoney(c)).toBe(0);
    expect(c.state.money).toBe(money);
  });
});
