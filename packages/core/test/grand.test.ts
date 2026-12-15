// 高級カジノ（地下 2 階）と VIP の入場の決まり（統合カジノの計画 docs/GRAND_CASINO_PLAN.md。オーナーの回答 2026-12-11）:
// 総資産（純資産＋他社株）1 億円以上で隠しエレベーターに乗れる。VIP は 100 億円以上＋日本時間の 1 日ごとの入場料 1 億円（二重に払わない）。
// 地下 2 階は地下 1 階と歩いてはつながらず、エレベーターの着く所から全部の場所・扉へ歩いて行ける
import { describe, expect, it } from 'vitest';
import {
  BALANCE,
  GRAND,
  UG_B2_Z,
  UG_MAP,
  createMarket,
  enterpriseValue,
  holdingsValue,
  jstMidnight,
  moveShares,
  playerCompany,
  ugAreaAt,
  ugAssets,
  ugEnter,
  ugGate,
  ugGateCheck,
  ugGateDist,
  ugLevelOf,
  ugLeave,
  ugRenew,
  ugWalkable,
  ugWalls,
  type HolderId,
  type MarketState,
  type Vec2,
} from '../src';

const R = BALANCE.player.radius;
const T0 = jstMidnight('2026-12-11') + 22 * 3_600_000;
const mk = (): MarketState => createMarket({ id: 'm', name: '高級の市場', seed: 5, now: T0, settings: {}, creator: { ownerId: 'u1', companyName: '金持ち亭' } });

/** 0.2m の格子で、start から歩いて行ける所 */
function reachable(start: Vec2): Set<string> {
  const G = 0.2;
  const key = (x: number, z: number) => `${x},${z}`;
  const sx = Math.round(start.x / G);
  const sz = Math.round(start.z / G);
  const seen = new Set<string>([key(sx, sz)]);
  const q: [number, number][] = [[sx, sz]];
  while (q.length) {
    const [x, z] = q.pop()!;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx!;
      const nz = z + dz!;
      const k = key(nx, nz);
      if (seen.has(k) || !ugWalkable({ x: nx * G, z: nz * G }, R)) continue;
      seen.add(k);
      q.push([nx, nz]);
    }
  }
  return seen;
}
const pts = (set: Set<string>) => [...set].map((k) => k.split(',').map((v) => Number(v) * 0.2) as [number, number]);
const nearAny = (set: Set<string>, f: (p: Vec2) => boolean) => pts(set).some(([x, z]) => f({ x, z }));

describe('地下 2 階の地図', () => {
  const b1 = reachable(UG_MAP.elevator.spawn);
  const b2 = reachable(ugGate('liftB1')!.to);
  const vip = reachable(ugGate('vipIn')!.to);

  it('地下 1 階からは歩いて地下 2 階・VIP へ行けない（行き来はエレベーターと扉だけ）。地下 2 階からも VIP へ歩いては入れない', () => {
    expect(nearAny(b1, (p) => ugLevelOf(p) === 2)).toBe(false);
    expect(nearAny(b2, (p) => ugAreaAt(p) === 'vip')).toBe(false);
    expect(nearAny(vip, (p) => ugAreaAt(p) === 'grand')).toBe(false);
    // 隠しエレベーターのかごは歩けない（棚の扉が閉まっていても開いていても、地下 1 階から入れない）
    expect(ugWalkable({ x: 7.8, z: 32 }, R)).toBe(false);
    expect(ugWalkable({ x: 0, z: UG_B2_Z - 0.8 }, R)).toBe(false);
  });

  it('どの扉も、その扉のある所から歩いて近づける。出る所はどれも立てる所で、反対の扉からは離れている', () => {
    const where = { liftB1: b1, liftB2: b2, vipIn: b2, vipOut: vip } as const;
    for (const g of UG_MAP.gates) {
      expect(nearAny(where[g.id], (p) => ugGateDist(g, p) <= g.reach - 0.1), g.id).toBe(true);
      expect(ugWalkable(g.to, R), g.id).toBe(true);
    }
    // 着いた所で、すぐ同じ扉に戻されない（出る所は反対の扉の手の届く所の外か、少なくとも別の階・部屋）
    expect(ugLevelOf(ugGate('liftB1')!.to)).toBe(2);
    expect(ugLevelOf(ugGate('liftB2')!.to)).toBe(1);
    expect(ugAreaAt(ugGate('vipIn')!.to)).toBe('vip');
    expect(ugAreaAt(ugGate('vipOut')!.to)).toBe('grand');
    expect(ugAreaAt(ugGate('liftB2')!.to)).toBe('market');
  });

  it('高級カジノは広く（30m × 22m）、VIP は 24m × 14m（統合カジノ G9 で広げた）。地下 1 階の広さはそのまま', () => {
    expect(b2.size * 0.04).toBeGreaterThan(550);
    expect(vip.size * 0.04).toBeGreaterThan(200);
    const vf = UG_MAP.floors.find((f) => f.id === 'vip')!;
    expect([vf.x1 - vf.x0, vf.z1 - vf.z0]).toEqual([24, 14]);
    expect(b1.size * 0.04).toBeGreaterThan(600);
    // かごと部屋のつなぎ目（開いた扉）には壁がない。闇取引所の東の壁は扉の所だけ開いている
    const walls = ugWalls();
    const east = walls.filter((w) => w.x0 === 7 && w.x1 === 7 && Math.min(w.z0, w.z1) < 35 && Math.max(w.z0, w.z1) > 29);
    expect(east.some((w) => Math.min(w.z0, w.z1) < 32 && Math.max(w.z0, w.z1) > 32)).toBe(false);
    expect(east.length).toBeGreaterThan(0);
  });
});

describe('入場の決まり', () => {
  it('総資産は純資産＋他社株（武器・核は数えない）。閉店後に端末で使った分は引く', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    const ai = Object.values(m.stocks!.listings)[0]!;
    moveShares(ai, Object.keys(ai.holdings).find((h) => h.startsWith('i:')) as HolderId, `c:${c.id}`, 1000);
    ai.lastPrice = 5000;
    ai.theoretical = 6000;
    expect(ugAssets(m, c)).toBe(enterpriseValue(c.state) + holdingsValue(m.stocks, c.id));
    expect(holdingsValue(m.stocks, c.id)).toBe(5_000_000);
    const before = ugAssets(m, c);
    c.state.armory = { ...(c.state.armory ?? {}), missiles: 50 } as typeof c.state.armory;
    expect(ugAssets(m, c)).toBe(before);
    expect(ugEnter(m, 'u1', T0, c.state.money - 300_000).ok).toBe(true);
    expect(ugAssets(m, c)).toBe(before - 300_000);
  });

  it('高級カジノ: 総資産 1 億円以上なら乗れる。足りなければ今の額と必要な額を返す。地下にいないと乗れない', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    expect(ugGateCheck(m, 'u1', 'grand', false, T0).ok).toBe(false);
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    c.state.money = 50_000_000;
    const no = ugGateCheck(m, 'u1', 'grand', false, T0);
    expect(no.ok).toBe(false);
    if (!no.ok) {
      expect(no.code).toBe('assets');
      expect(no.info!.need).toBe(100_000_000);
      expect(no.info!.value).toBe(ugAssets(m, c));
      expect(no.reason).toContain('¥100,000,000');
    }
    c.state.money = 100_000_000 - enterpriseValue(c.state) + c.state.money;
    expect(ugAssets(m, c)).toBe(100_000_000);
    const ok = ugGateCheck(m, 'u1', 'grand', false, T0);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.charged).toBe(false);
    // 借金は引く（借りたお金で入れない）
    c.state.loans.push({ id: 'L1', principal: 1, remaining: 1, rate: 0, dailyPayment: 0, takenDay: 1 } as unknown as (typeof c.state.loans)[number]);
    expect(ugGateCheck(m, 'u1', 'grand', false, T0).ok).toBe(false);
    ugLeave(m, c.id);
    c.state.loans = [];
    expect(ugGateCheck(m, 'u1', 'grand', false, T0).ok).toBe(false);
  });

  it('VIP: 100 億円以上で、入場料 1 億円を払う確認を求め、払うと今日のうちは出入り自由。同じ日に何度呼んでも二重に払わない。次の日はまた払う', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    c.state.money = 9_000_000_000;
    const poor = ugGateCheck(m, 'u1', 'vip', true, T0);
    expect(poor.ok).toBe(false);
    if (!poor.ok) expect(poor.code).toBe('assets');
    expect(c.state.money).toBe(9_000_000_000);
    c.state.money = 12_000_000_000;
    const ask = ugGateCheck(m, 'u1', 'vip', false, T0);
    expect(ask.ok).toBe(false);
    if (!ask.ok) {
      expect(ask.code).toBe('fee');
      expect(ask.info!.fee).toBe(GRAND.vipFee);
    }
    expect(c.state.money).toBe(12_000_000_000);
    const pay = ugGateCheck(m, 'u1', 'vip', true, T0);
    expect(pay.ok).toBe(true);
    if (pay.ok) {
      expect(pay.charged).toBe(true);
      expect(pay.money).toBe(12_000_000_000 - 100_000_000);
    }
    expect(c.state.money).toBe(11_900_000_000);
    expect(c.state.transactions.filter((t) => t.key === 'ug:vipfee:2026-12-11')).toHaveLength(1);
    expect(c.state.transactions.find((t) => t.key === 'ug:vipfee:2026-12-11')!.type).toBe('casino');
    // 同じ日: 払わずに入れる（何度でも）
    ugRenew(m, [c.id], T0 + 3_600_000);
    for (const p of [true, false, true]) {
      const again = ugGateCheck(m, 'u1', 'vip', p, T0 + 3_600_000);
      expect(again.ok).toBe(true);
      if (again.ok) {
        expect(again.charged).toBe(false);
        expect(again.info.paidToday).toBe(true);
      }
    }
    expect(c.state.money).toBe(11_900_000_000);
    // 地上に戻ってまた入っても、同じ日はそのまま
    ugLeave(m, c.id);
    expect(ugEnter(m, 'u1', T0 + 3_700_000).ok).toBe(true);
    expect(ugGateCheck(m, 'u1', 'vip', false, T0 + 3_700_000).ok).toBe(true);
    // 日本時間の次の日（0 時をまたぐ）: また払う
    const next = T0 + 2.5 * 3_600_000;
    ugLeave(m, c.id);
    expect(ugEnter(m, 'u1', next).ok).toBe(true);
    const ask2 = ugGateCheck(m, 'u1', 'vip', false, next);
    expect(ask2.ok).toBe(false);
    if (!ask2.ok) expect(ask2.code).toBe('fee');
    expect(ugGateCheck(m, 'u1', 'vip', true, next).ok).toBe(true);
    expect(c.state.money).toBe(11_800_000_000);
  });

  it('VIP: 総資産が足りても、入場料を払う現金がなければ入れない（借金にはしない）', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    c.state.money = 50_000_000;
    const ai = Object.values(m.stocks!.listings)[0]!;
    moveShares(ai, Object.keys(ai.holdings).find((h) => h.startsWith('i:')) as HolderId, `c:${c.id}`, ai.holdings[Object.keys(ai.holdings).find((h) => h.startsWith('i:')) as HolderId]!);
    ai.lastPrice = 1e9;
    ai.theoretical = 1e9;
    expect(ugAssets(m, c)).toBeGreaterThan(GRAND.vipMinAssets);
    const r = ugGateCheck(m, 'u1', 'vip', true, T0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('cash');
    expect(c.state.money).toBe(50_000_000);
    expect(c.ugVipDay).toBeUndefined();
  });
});
