// 地下の闇取引所（地下の計画 2026-12-01）: 地下にいる共通市場の会社だけが買え、買った物は保管庫に入る。
// 同じ鍵の買い物は二度払わない。端末の1日で武器を買う・保管庫に増やすと、市場は受け取らない
import { describe, expect, it } from 'vitest';
import { applyAction, blackMarketBuy, BALANCE, commitDay, createMarket, makeCtx, nextDay, playerCompany, startDay, step, ugEnter, ugLeave, verifyCommit, WEAPONS, ARMORY_DOOR_ID, ARMORY_RACK_ID, armoryDoorPos, stageOf, listVerbs } from '../src';
import { clone } from './helpers';

const T0 = Date.UTC(2026, 11, 2, 1, 0, 0);
const mk = () => createMarket({ id: 'm', name: '闇の市場', seed: 5, now: T0, settings: { aiFill: false }, creator: { ownerId: 'u1', companyName: '一号店' } });

describe('闇取引所', () => {
  it('地下にいるときだけ買え、保管庫に入る。お金は闇取引所の取引として減る。同じ鍵は二度払わない', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    // 統合修正 v2.0: 弾道ミサイルZ（¥100億）を 1 発だけ買える所持金
    const START = BALANCE.missile.price + 600_000_000;
    c.state.money = START;
    // 地下にいないと買えない
    expect(blackMarketBuy(m, 'u1', 'pistol', 1, 'k0', T0).ok).toBe(false);
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    const v0 = c.progress.stateVersion;
    const r = blackMarketBuy(m, 'u1', 'pistol', 1, 'k1', T0);
    expect(r.ok).toBe(true);
    expect(c.state.money).toBe(START - WEAPONS.pistol!.price);
    expect(c.state.armory?.owned).toContain('pistol');
    expect(c.state.ledger?.blackmarket?.[1]).toBe(-WEAPONS.pistol!.price);
    expect(c.progress.stateVersion).toBe(v0 + 1);
    // 同じ鍵（届き直し）は二度払わない
    const again = blackMarketBuy(m, 'u1', 'pistol', 1, 'k1', T0);
    expect(again.ok && again.duplicate).toBe(true);
    expect(c.state.money).toBe(START - WEAPONS.pistol!.price);
    // 持っている武器は買えない。弾は銃を持っていれば買える（何発でも）
    expect(blackMarketBuy(m, 'u1', 'pistol', 1, 'k2', T0).ok).toBe(false);
    expect(blackMarketBuy(m, 'u1', 'ammo:shotgun', 3, 'k3', T0).ok).toBe(false);
    expect(blackMarketBuy(m, 'u1', 'ammo:pistol', 12, 'k4', T0).ok).toBe(true);
    expect(c.state.armory?.ammo?.pistol).toBe(12);
    expect(blackMarketBuy(m, 'u1', 'bomb', 3, 'k5', T0).ok).toBe(true);
    expect(c.state.armory?.bombStock).toBe(3);
    // 弾道ミサイルZ（¥100億。統合修正 v2.0。前の核ミサイルの置き換えで、品物の id は同じ）
    expect(blackMarketBuy(m, 'u1', 'missile', 1, 'k6', T0).ok).toBe(true);
    expect(c.state.armory?.missiles).toBe(1);
    // お金が足りなければ買えない
    expect(blackMarketBuy(m, 'u1', 'missile', 1, 'k7', T0).ok).toBe(false);
    expect(c.state.money).toBe(START - WEAPONS.pistol!.price - WEAPONS.pistol!.ammoPrice! * 12 - WEAPONS.bomb!.price * 3 - BALANCE.missile.price);
    ugLeave(m, c.id);
    expect(blackMarketBuy(m, 'u1', 'knife', 1, 'k8', T0).ok).toBe(false);
  });

  it('共通市場の会社の保管庫には「買う」がない。端末の1日で武器を買った・保管庫に増やした日は受け取らない', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    c.state.money = 50_000_000;
    const t = startDay(m, 'u1', T0, 'tok1', c.progress.stateVersion);
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    const s = clone(c.state);
    s.onlineMarket = true;
    s.tutorial = null;
    s.marketDemand = { ...t.ticket.demand };
    const ctx = makeCtx();
    const p = s.players[0]!;
    const d = armoryDoorPos(stageOf(s));
    p.pos = { x: d.x + 0.6, z: d.z };
    expect(applyAction(s, 'p1', { type: 'interact', targetId: ARMORY_DOOR_ID, verb: 'armory_door' }, ctx).ok).toBe(true);
    expect(listVerbs(s, 'p1', ARMORY_RACK_ID).some((v) => v.verb.startsWith('buy_'))).toBe(false);
    expect(applyAction(s, 'p1', { type: 'interact', targetId: ARMORY_RACK_ID, verb: 'buy_weapon:knife' }, ctx).ok).toBe(false);
    // 状態を書き換えて武器を増やしても受け取らない
    const tampered = clone(s);
    tampered.armory = { ...tampered.armory!, owned: ['katana'], missiles: 3 };
    expect(applyAction(tampered, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    for (let i = 0; i < 40000 && (tampered.phase as string) !== 'closed'; i++) step(tampered, 0.25, ctx);
    expect(applyAction(tampered, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
    const v = verifyCommit(c.state, tampered, { gameDate: t.ticket.gameDate, demand: t.ticket.demand });
    expect(v.reject).toContain('買っていない武器が保管庫にある');
    expect(v.reject).toContain('弾道ミサイルZの数が変わっている');
    const r = commitDay(m, 'u1', T0 + 60_000, 'tok1', tampered);
    expect(r.ok).toBe(false);
    void nextDay;
  });
});
