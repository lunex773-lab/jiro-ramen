// 地下と共通市場のつながり（地下の計画 2026-12-01）: 入れるのは閉店後だけ。始めていない次の日の条件は取り消す。
// 地下にいる（札の期限の中）間は次の日を始められない。出れば始められる。札は期限で外れる
import { describe, expect, it } from 'vitest';
import { createMarket, playerCompany, startDay, ugEnter, ugInside, ugLeave, ugRenew, UG_LEASE_MS } from '../src';

const T0 = Date.UTC(2026, 11, 2, 1, 0, 0);
const mk = () => createMarket({ id: 'm', name: '地下の市場', seed: 3, now: T0, settings: { aiFill: false }, creator: { ownerId: 'u1', companyName: '一号店' } });

describe('地下と共通市場', () => {
  it('入ると札が付き、その間は次の日を始められない。出れば始められる', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    const r = ugEnter(m, 'u1', T0);
    expect(r.ok).toBe(true);
    expect(ugInside(c, T0 + 1000)).toBe(true);
    const s = startDay(m, 'u1', T0 + 1000, 'tok1', c.progress.stateVersion);
    expect(s.ok).toBe(false);
    if (!s.ok) expect(s.code).toBe('underground');
    ugLeave(m, c.id);
    expect(startDay(m, 'u1', T0 + 2000, 'tok2', c.progress.stateVersion).ok).toBe(true);
  });

  it('札は延ばさなければ期限で外れる（地下のサーバーが落ちても、次の日を始められる）', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    ugRenew(m, [c.id], T0 + 60_000);
    expect(ugInside(c, T0 + 60_000 + UG_LEASE_MS - 1)).toBe(true);
    expect(ugInside(c, T0 + 60_000 + UG_LEASE_MS + 1)).toBe(false);
    expect(startDay(m, 'u1', T0 + 60_000 + UG_LEASE_MS + 1, 'tok', c.progress.stateVersion).ok).toBe(true);
  });

  it('まだ始めていない次の日の条件は取り消して入れる。途中のセーブがある日（始めている日）は入れない', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    const s = startDay(m, 'u1', T0, 'tok1', c.progress.stateVersion);
    expect(s.ok).toBe(true);
    expect(ugEnter(m, 'u1', T0 + 1000).ok).toBe(true);
    expect(c.openDay).toBeNull();
    ugLeave(m, c.id);
    // 始めている日（途中のセーブがある）
    const s2 = startDay(m, 'u1', T0 + 2000, 'tok2', c.progress.stateVersion);
    expect(s2.ok).toBe(true);
    c.checkpoint = { rev: 1, baseVersion: c.progress.stateVersion, token: 'tok2', savedAt: T0 + 3000, day: 1, phase: 'open', sum: 'x', length: 1, slot: 0 };
    const r = ugEnter(m, 'u1', T0 + 4000);
    expect(r.ok).toBe(false);
    expect(c.openDay?.token).toBe('tok2');
    expect(ugInside(c, T0 + 4000)).toBe(false);
  });

  it('閉店後に歩き回る間の途中のセーブ（送った日の閉店後のまま）があっても、次の日は始めていないので入れる（入れたり入れなかったりしたバグ）', () => {
    const m = mk();
    const c = playerCompany(m, 'u1')!;
    const s = startDay(m, 'u1', T0, 'tok1', c.progress.stateVersion);
    expect(s.ok).toBe(true);
    const gameDate = c.openDay!.gameDate;
    // 送った日（gameDate - 1）の閉店後のセーブ: 始めていない
    c.checkpoint = { rev: 3, baseVersion: c.progress.stateVersion, token: 'tok1', savedAt: T0 + 1000, day: gameDate - 1, phase: 'closed', sum: 'x', length: 1, slot: 0 };
    expect(ugEnter(m, 'u1', T0 + 2000).ok).toBe(true);
    expect(c.openDay).toBeNull();
    ugLeave(m, c.id);
    // 次の日の朝（仕込み）に進んだセーブ: 始めている
    expect(startDay(m, 'u1', T0 + 3000, 'tok2', c.progress.stateVersion).ok).toBe(true);
    c.checkpoint = { rev: 1, baseVersion: c.progress.stateVersion, token: 'tok2', savedAt: T0 + 4000, day: c.openDay!.gameDate, phase: 'prep', sum: 'x', length: 1, slot: 0 };
    expect(ugEnter(m, 'u1', T0 + 5000).ok).toBe(false);
  });
});
