// JIRO BANK（docs/BANK_PLAN.md 6 章・指示書 PART 12）: カジノの決済の「未送の一覧」（送り直し・返事の紛失・再起動）と、今週の実績の引き継ぎ
import { describe, expect, it } from 'vitest';
import {
  OUTBOX,
  auditBank,
  bankCarry,
  bcHouse,
  bankIngest,
  csNewRow,
  csRecord,
  jstMidnight,
  newBank,
  newBankLog,
  newOutbox,
  outboxAck,
  outboxPush,
  slotHouse,
  validSettle,
  type BankOutbox,
  type BcTable,
  type CasinoStatRow,
  type UgGame,
} from '../src';

const H = 3_600_000;
const T0 = jstMidnight('2026-12-25') + 12 * H;
const add = (o: BankOutbox, net: number, at = T0) => outboxPush(o, 'roulette', 'rl1', `r${o.n}`, at, { bet: Math.max(net, 0), pay: Math.max(-net, 0), ref: 0 });

describe('未送の一覧', () => {
  it('番号は 1 ずつ増える。返事が来た所までだけ消える。違う印・おかしな返事では消えない', () => {
    const o = newOutbox('E1');
    for (const n of [100, -50, 30]) add(o, n);
    expect(o.q.map((x) => [x.n, x.net])).toEqual([
      [1, 100],
      [2, -50],
      [3, 30],
    ]);
    expect(o.q.every(validSettle)).toBe(true);
    expect(outboxAck(o, { e: 'E0', n: 3 })).toBe(0);
    expect(outboxAck(o, null)).toBe(0);
    expect(outboxAck(o, { e: 'E1' })).toBe(0);
    expect(outboxAck(o, { e: 'E1', n: 2 })).toBe(2);
    expect(o.q.map((x) => x.n)).toEqual([3]);
    add(o, 5);
    expect(o.n).toBe(4);
    // 賭けも払いもない勝負は入れない
    outboxPush(o, 'craps', 'cr1', 'r9', T0, { bet: 0, pay: 0, ref: 0 });
    expect(o.n).toBe(4);
  });

  it('通信の失敗・返事の紛失・再起動・遅れが重なっても、全部がちょうど一度だけ銀行に入る', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff);
    let o = newOutbox('E1');
    let saved = JSON.stringify(o);
    const b = newBank(T0);
    const log = newBankLog();
    let now = T0;
    let want = 0;
    let count = 0;
    for (let i = 0; i < 3_000; i++) {
      now += Math.floor(rnd() * 60_000);
      if (rnd() < 0.6) {
        const net = Math.round((rnd() - 0.45) * 1_000_000);
        if (net !== 0) {
          add(o, net, now);
          want += net;
          count += 1;
        }
        saved = JSON.stringify(o); // 台と一緒に保存してから送る
      }
      const batch = o.q.slice(0, 1 + Math.floor(rnd() * 20));
      const x = rnd();
      if (x < 0.2) {
        // 届かなかった
      } else if (x < 0.5) {
        bankIngest(b, log, o.e, JSON.parse(JSON.stringify(batch)) as unknown[], now); // 届いたが、返事がなくなった
      } else outboxAck(o, { e: o.e, n: bankIngest(b, log, o.e, batch, now).ack });
      if (rnd() < 0.05) o = JSON.parse(saved) as BankOutbox; // 再起動（消した分が戻る）
    }
    while (o.q.length > 0) outboxAck(o, { e: o.e, n: bankIngest(b, log, o.e, o.q.slice(0, OUTBOX.batch), now).ack });
    expect([b.totals.net, b.totals.n]).toEqual([want, count]);
    expect(auditBank(b)).toEqual([]);
  });

  it('たまりすぎたら古いものから捨てて、捨てた数を返す', () => {
    const o = newOutbox('E1');
    for (let i = 0; i < OUTBOX.max; i++) expect(add(o, 10)).toBe(0);
    expect(add(o, 10)).toBe(1);
    expect([o.q.length, o.q[0]!.n]).toEqual([OUTBOX.max, 2]);
  });

  it('バカラのタイ: プレイヤー・バンカーに賭けた分は返金になり、純利益に入らない', () => {
    const t = { winner: 'T', seats: [{ staked: 30, payout: 110, bets: { player: 10, banker: 10, tie: 10 } }, null] } as unknown as BcTable;
    expect(bcHouse(t)).toEqual({ bet: 30, ref: 20, pay: 90 });
  });

  it('スロット: 買ったコインと円に戻したコインの差', () => {
    expect(slotHouse(100, 30, 10_000)).toEqual({ bet: 1_000_000, pay: 300_000, ref: 0 });
  });
});

describe('今週の実績の引き継ぎ', () => {
  const play = (rows: Map<string, CasinoStatRow>, pid: string, game: UgGame, net: number, at: number) => {
    const row = rows.get(pid) ?? csNewRow(pid, pid, at);
    rows.set(pid, row);
    csRecord(row, { pid, name: pid, game, table: `${game}1`, net, n: 1, at });
  };

  it('胴元の純利益の合計が合う。履歴に残っている分は時刻の時間に、残っていない分は週のはじめに入る', () => {
    const rows = new Map<string, CasinoStatRow>();
    // 前の週の分は入らない
    play(rows, 'a', 'blackjack', -9_999_999, jstMidnight('2026-12-20') + H);
    let house = 0;
    // 履歴（30 件）からあふれるほど遊ぶ。間は 11 分（別のまとまりになる）
    for (let i = 0; i < 80; i++) {
      const net = i % 3 === 0 ? 40_000 : -30_000;
      play(rows, 'a', i % 2 === 0 ? 'blackjack' : 'baccarat', net, jstMidnight('2026-12-21') + H + i * 11 * 60_000);
      house -= net;
    }
    play(rows, 'b', 'roulette', 500_000, T0 - 2 * H);
    house -= 500_000;
    // プレイヤー同士の卓は、足すと 0
    play(rows, 'a', 'holdem', 700_000, T0 - H);
    play(rows, 'b', 'holdem', -700_000, T0 - H);
    // 先週だけ遊んだ人
    play(rows, 'c', 'craps', 123_456, jstMidnight('2026-12-15'));
    const list = bankCarry([...rows.values()], T0);
    const net = list.reduce((a, x) => a + x.round.bet - x.round.pay, 0);
    expect(net).toBe(house);
    expect(list[0]).toMatchObject({ g: 'carry', at: jstMidnight('2026-12-21') });
    expect(list.some((x) => x.g === 'roulette' && x.round.pay === 500_000)).toBe(true);
    // 銀行に入れると、直近 7 日間の純利益と、その 20% の準備金になる
    const o = newOutbox('E1');
    for (const x of list) outboxPush(o, x.g, x.tb, x.mark, x.at, x.round);
    const b = newBank(T0);
    bankIngest(b, newBankLog(), o.e, o.q, T0);
    expect(b.sum).toBe(house);
    expect(b.totals.late).toBe(0);
    expect(b.reserve - b.debtReserve).toBeCloseTo(house * 0.2, -3);
    expect(auditBank(b)).toEqual([]);
  });

  it('だれも遊んでいなければ空', () => {
    expect(bankCarry([], T0)).toEqual([]);
  });
});
