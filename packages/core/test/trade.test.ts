// 地下のプレイヤー間取引（地下の計画 2026-12-01）: お金・武器・弾・爆弾をまとめて交換できる（片方だけ渡すのも可）。
// 両方が地下にいるときだけ。どちらかが足りなければ何も動かさない。同じ鍵は一度だけ。核ミサイルは渡せない
import { describe, expect, it } from 'vitest';
import { createMarket, giveShapeProblem, joinMarket, playerCompany, tradeExecute, ugEnter, type TradeGive } from '../src';

const T0 = Date.UTC(2026, 11, 2, 1, 0, 0);
function setup() {
  const m = createMarket({ id: 'm', name: '取引の市場', seed: 7, now: T0, settings: { aiFill: false }, creator: { ownerId: 'u1', companyName: 'あ亭' } });
  expect(joinMarket(m, 'u2', 'い亭', T0).ok).toBe(true);
  const a = playerCompany(m, 'u1')!;
  const b = playerCompany(m, 'u2')!;
  a.state.money = 1_000_000;
  b.state.money = 500_000;
  a.state.armory = { doorOpen: false, bombs: [], owned: ['pistol', 'katana'], ammo: { pistol: 10 }, bombStock: 2, missiles: 1 };
  b.state.armory = { doorOpen: false, bombs: [], owned: ['bat'], ammo: {}, bombStock: 0 };
  return { m, a, b };
}
const give = (g: Partial<TradeGive>): TradeGive => ({ money: 0, weapons: [], ammo: {}, bombs: 0, ...g });

describe('プレイヤー間取引', () => {
  it('両方が地下にいるときだけ、まとめて交換できる。同じ鍵は一度だけ', () => {
    const { m, a, b } = setup();
    expect(tradeExecute(m, 'u1', give({ weapons: ['pistol'] }), 'u2', give({ money: 300_000 }), 'k1', T0).ok).toBe(false);
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    expect(ugEnter(m, 'u2', T0).ok).toBe(true);
    const r = tradeExecute(m, 'u1', give({ weapons: ['pistol'], ammo: { pistol: 4 }, bombs: 1 }), 'u2', give({ money: 300_000, weapons: ['bat'] }), 'k1', T0);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(a.state.money).toBe(1_300_000);
    expect(b.state.money).toBe(200_000);
    expect(a.state.armory?.owned?.sort()).toEqual(['bat', 'katana']);
    expect(b.state.armory?.owned?.sort()).toEqual(['pistol']);
    expect(a.state.armory?.ammo?.pistol).toBe(6);
    expect(b.state.armory?.ammo?.pistol).toBe(4);
    expect(a.state.armory?.bombStock).toBe(1);
    expect(b.state.armory?.bombStock).toBe(1);
    // 受け取った 30 万円と、二度しないための印（金額 0。端末も同じ差分で入れるので台帳が合う。company-money.ts）
    expect(a.state.ledger?.trade).toEqual([300_000, 0, 2]);
    // 同じ鍵（届き直し）は二度しない
    const again = tradeExecute(m, 'u1', give({ weapons: ['pistol'] }), 'u2', give({ money: 300_000 }), 'k1', T0);
    expect(again.ok && again.duplicate).toBe(true);
    expect(a.state.money).toBe(1_300_000);
  });

  it('片方だけ渡す（無償譲渡）もできる。足りなければ何も動かさない。相手がもう持っている武器は渡せない。核ミサイルは渡せない', () => {
    const { m, a, b } = setup();
    ugEnter(m, 'u1', T0);
    ugEnter(m, 'u2', T0);
    expect(tradeExecute(m, 'u1', give({ money: 50_000 }), 'u2', give({}), 'g1', T0).ok).toBe(true);
    expect(b.state.money).toBe(550_000);
    // b は 1,000,000 を持っていない → a の拳銃も動かない
    const bad = tradeExecute(m, 'u1', give({ weapons: ['pistol'] }), 'u2', give({ money: 1_000_000 }), 'g2', T0);
    expect(bad.ok).toBe(false);
    expect(a.state.armory?.owned).toContain('pistol');
    b.state.armory!.owned = ['katana'];
    expect(tradeExecute(m, 'u1', give({ weapons: ['katana'] }), 'u2', give({}), 'g3', T0).ok).toBe(false);
    expect(giveShapeProblem({ money: 0, weapons: ['missile'], ammo: {}, bombs: 0 })).not.toBeNull();
    expect(giveShapeProblem({ money: 0, weapons: ['bomb'], ammo: {}, bombs: 0 })).not.toBeNull();
    expect(tradeExecute(m, 'u1', give({}), 'u2', give({}), 'g4', T0).ok).toBe(false);
  });
});
