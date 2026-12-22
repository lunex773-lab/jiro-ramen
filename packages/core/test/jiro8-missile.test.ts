// じろ8: 核ミサイルと核シェルター（共通市場。docs/JIRO8_PLAN.md）
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyAutoStrike,
  autoPlayDay,
  BALANCE,
  commitDay,
  createMarket,
  joinMarket,
  jstMidnight,
  launchMissile,
  makeCtx,
  nextDay,
  playerCompany,
  shelterState,
  startDay,
  step,
  strikeView,
  type GameState,
  type MarketState,
} from '../src';
import { addBot, clone } from './helpers';

const X = BALANCE.missile;
const at = (day: string, h = 10) => jstMidnight(day) + h * 3_600_000;
const T0 = at('2026-12-02');
const mk = (): MarketState =>
  createMarket({ id: 'm', name: '核の市場', seed: 9, now: T0, settings: { aiFill: true, maxCompanies: 3, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '撃つ亭' } });

let tok = 0;
/** 端末で1日を営業する（細かいシミュレーションを店長代わりのボットなしで進める）。着弾の指示は日の条件から入れる */
function deviceDay(m: MarketState, owner: string, now: number, opts: { play?: (s: GameState) => void; drop?: boolean } = {}) {
  const c = playerCompany(m, owner)!;
  const t = startDay(m, owner, now, `t${++tok}`, c.progress.stateVersion);
  if (!t.ok) throw new Error(t.reason);
  const s = clone(c.state);
  const ctx = makeCtx();
  if (s.phase === 'closed') expect(nextDay(s, ctx).ok).toBe(true);
  s.marketDemand = { ...t.ticket.demand };
  s.strikeOrder = opts.drop ? null : (t.ticket.strike ?? null);
  s.tutorial = null;
  if (s.phase === 'prep') {
    expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    opts.play?.(s);
    for (let i = 0; i < 40000 && (s.phase as string) !== 'closed'; i++) step(s, 0.25, ctx);
  }
  expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
  return { ticket: t.ticket, state: s, result: commitDay(m, owner, now + 60_000, t.ticket.token, s) };
}

function setup() {
  const m = mk();
  expect(joinMarket(m, 'u2', '狙われ亭', T0).ok).toBe(true);
  const a = playerCompany(m, 'u1')!;
  const b = playerCompany(m, 'u2')!;
  a.state.money = 800_000_000;
  // 核ミサイルは地下の闇取引所で買って保管庫に入れておく（地下の計画 2026-12-01）
  a.state.armory = { doorOpen: false, bombs: [], missiles: 2 };
  return { m, a, b };
}

describe('核ミサイル', () => {
  it('保管庫の核ミサイルで都道府県を選んで撃つと、その都道府県に店がある会社すべて（撃った会社も）に、各社の5営業日後の着弾の予定ができる。撃った会社の名前で知らせる', () => {
    const { m, a, b } = setup();
    const before = a.state.money;
    const v0 = a.progress.stateVersion;
    const r = launchMissile(m, 'u1', '13', T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // お金は払わない（買ったときに払っている）。保管庫の核ミサイルが1発減り、会社の状態の版が進む
    expect(a.state.money).toBe(before);
    expect(a.state.armory?.missiles).toBe(1);
    expect(a.progress.stateVersion).toBe(v0 + 1);
    expect(r.strike.prefName).toBe('東京都');
    // 撃った会社も巻き込まれる・AI 企業も対象
    expect(Object.keys(r.strike.schedule)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(r.strike.schedule[b.id]!.day).toBe(b.progress.lastProcessedGameDate + X.delayDays);
    const v = strikeView(m, 'u2', T0);
    expect(v.incoming[0]).toMatchObject({ attackerName: '撃つ亭', prefName: '東京都', daysLeft: X.delayDays - 1 });
    expect(v.news[0]?.attackerName).toBe('撃つ亭');
    // 店のない都道府県へも撃てる（誰にも当たらない）
    const r2 = launchMissile(m, 'u1', '47', T0);
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(Object.keys(r2.strike.schedule)).toHaveLength(0);
    // 核ミサイルがなければ撃てない・都道府県が不正なら撃てない
    expect(launchMissile(m, 'u1', '13', T0).ok).toBe(false);
    a.state.armory!.missiles = 1;
    expect(launchMissile(m, 'u1', '99', T0).ok).toBe(false);
    // 営業中（始めている日がある）は撃てない。まだ始めていない次の日の条件は取り消して撃てる
    const t = startDay(m, 'u1', T0, 'tokx', a.progress.stateVersion);
    expect(t.ok).toBe(true);
    a.checkpoint = { rev: 1, baseVersion: a.progress.stateVersion, token: 'tokx', savedAt: T0, day: 1, phase: 'open', sum: 'x', length: 1, slot: 0 };
    expect(launchMissile(m, 'u1', '13', T0).ok).toBe(false);
    a.checkpoint = null;
    expect(launchMissile(m, 'u1', '13', T0).ok).toBe(true);
    expect(a.openDay).toBeNull();
  });

  it('閉店後の途中のセーブ（2 分ごと・画面を閉じるとき）があっても撃てる。次の日の仕込みを始めたセーブがあれば撃てない', () => {
    const { m, a } = setup();
    a.state.armory!.missiles = 2;
    // 日を送ったあと、端末はすぐ次の日の条件をもらい、閉店後の状態を途中のセーブとして保存する
    const open = (token: string) => {
      const t = startDay(m, 'u1', T0, token, a.progress.stateVersion);
      expect(t.ok, JSON.stringify(t)).toBe(true);
      return a.openDay!.gameDate;
    };
    const save = (token: string, day: number, phase: 'closed' | 'prep') => {
      a.checkpoint = { rev: 1, baseVersion: a.progress.stateVersion, token, savedAt: T0, day, phase, sum: 'x', length: 1, slot: 0 };
    };
    const day = open('tok-a');
    save('tok-a', day, 'prep');
    expect(launchMissile(m, 'u1', '13', T0)).toMatchObject({ ok: false, reason: expect.stringContaining('営業中は撃てません') });
    expect(a.openDay?.token).toBe('tok-a');
    save('tok-a', day - 1, 'closed');
    const r = launchMissile(m, 'u1', '13', T0);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(a.openDay).toBeNull();
    expect(a.state.armory!.missiles).toBe(1);
    // 続けて 2 発目も撃てる
    save('tok-b', open('tok-b') - 1, 'closed');
    expect(launchMissile(m, 'u1', '47', T0).ok).toBe(true);
  });

  it('着弾の日: 営業中に当たり、店は吹き飛んで営業が終わり、設備は壊れ、次の日から7営業日休業。サーバーは受け取る（当てていない日は受け取らない）', { timeout: 180_000 }, () => {
    const { m, a, b } = setup();
    expect(launchMissile(m, 'u1', '13', T0).ok).toBe(true);
    let now = T0;
    // 4日はふつうに営業（着弾なし）
    for (let i = 0; i < X.delayDays - 1; i++) {
      now += 3_600_000;
      const d = deviceDay(m, 'u2', now);
      expect(d.ticket.strike ?? null).toBeNull();
      expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    }
    // 5日目: 着弾の指示が届く。当てずに送ると受け取らない
    now += 3_600_000;
    const dropped = deviceDay(m, 'u2', now, { drop: true });
    expect(dropped.ticket.strike?.stores).toEqual([b.state.company.stores[0]!.id]);
    expect(dropped.result.ok).toBe(false);
    expect(dropped.result.reject?.some((x) => x.includes('ミサイル'))).toBe(true);
    now += 3_600_000;
    const d5 = deviceDay(m, 'u2', now);
    expect(d5.result.ok, JSON.stringify(d5.result)).toBe(true);
    const s = d5.state;
    expect(s.strikesTaken).toContain(d5.ticket.strike!.id);
    expect(s.strikeFx?.shelter).toBe(false);
    // 設備は壊れる（状態は上限まで下がり、冷蔵庫などは状態から不調になる）
    expect(s.equipment.every((e) => e.condition <= X.conditionAfter && (e.status === 'broken' || e.status === 'faulty'))).toBe(true);
    // 営業は途中で終わった（閉店の時刻より前に）
    expect(s.company.stores[0]!.strikeHit?.pendingClose).toBe(true);
    // 次の日から休業（復旧工事）
    const ctx = makeCtx();
    const s2 = clone(s);
    expect(nextDay(s2, ctx).ok).toBe(true);
    expect(s2.phase).toBe('closed');
    expect(s2.closedForConstruction).toBe(X.closeDays - 1);
  });

  it('シェルターがあれば守られ、7日のあいだ起動したまま営業して消える。休業も設備の故障もない', { timeout: 180_000 }, () => {
    const { m, a, b } = setup();
    b.state.money = X.shelterPrice + 300_000_000;
    // 開店前に市場の画面からシェルターを買う
    const sid = b.state.company.stores[0]!.id;
    expect(launchMissile(m, 'u1', '13', T0).ok).toBe(true);
    let now = T0;
    for (let i = 0; i < X.delayDays - 1; i++) {
      now += 3_600_000;
      const d = deviceDay(m, 'u2', now, {
        play: i === 0 ? (s) => void s : undefined,
      });
      expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    }
    // 着弾の前の日の閉店後にシェルターを買う（端末で）
    const c = playerCompany(m, 'u2')!;
    now += 3_600_000;
    const t = startDay(m, 'u2', now, `t${++tok}`, c.progress.stateVersion);
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    const s = clone(c.state);
    const ctx = makeCtx();
    if (s.phase === 'closed') expect(nextDay(s, ctx).ok).toBe(true);
    s.marketDemand = { ...t.ticket.demand };
    s.strikeOrder = t.ticket.strike ?? null;
    expect(applyAction(s, 'p1', { type: 'buyShelter', storeId: sid }, ctx).ok).toBe(true);
    expect(shelterState(s.company.stores[0], s.day)).toBe('ready');
    expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    for (let i = 0; i < 40000 && (s.phase as string) !== 'closed'; i++) step(s, 0.25, ctx);
    expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
    const r = commitDay(m, 'u2', now + 60_000, t.ticket.token, s);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(s.strikeFx?.shelter).toBe(true);
    expect(s.company.stores[0]!.shelter).toMatchObject({ status: 'active', strikeId: t.ticket.strike!.id });
    expect(s.equipment.some((e) => e.status === 'broken' && e.condition <= X.conditionAfter)).toBe(false);
    // 7日のあいだ起動中、そのあと消える
    const s2 = clone(s);
    for (let i = 0; i < X.shelterDays; i++) {
      expect(nextDay(s2, ctx).ok).toBe(true);
      expect(shelterState(s2.company.stores[0], s2.day)).toBe('active');
      s2.phase = 'closed';
    }
    expect(nextDay(s2, ctx).ok).toBe(true);
    expect(s2.company.stores[0]!.shelter).toBeUndefined();
  });

  it('営業しなかった会社（0時の自動営業）とAI 企業にも当たる。AI はお金が足りればシェルターを買う', () => {
    const { m, a, b } = setup();
    const ai = m.companies.find((c) => c.kind === 'ai' && c.status === 'active')!;
    ai.state.money = X.shelterPrice + X.aiReserve + 1;
    expect(launchMissile(m, 'u1', '13', T0).ok).toBe(true);
    expect(shelterState(ai.state.company.stores[0], ai.state.day)).toBe('ready');
    // b の自動営業: 着弾の日に当たる
    const s = clone(b.state);
    const day = b.progress.lastProcessedGameDate + X.delayDays;
    void a;
    for (let d = b.progress.lastProcessedGameDate + 1; d < day; d++) autoPlayDay(s, d, {}, { allowLoan: false });
    expect(s.company.stores[0]!.strikeHit).toBeUndefined();
    // 着弾の日の朝に当たり、その日から休業（設備は壊れる）。休業でも社員の日給はかかる
    const full = addBot(s, 'cook', 0.7, 9000);
    full.profile.employment = 'full';
    const r = autoPlayDay(s, day, {}, { allowLoan: false, morning: (st) => void applyAutoStrike(m, b, st, day) });
    expect(r.bankrupt).toBe(false);
    expect(s.company.stores[0]!.strikeHit?.day).toBe(day);
    expect(s.strikesTaken?.length).toBe(1);
    expect(s.history.find((x) => x.day === day)?.served ?? 0).toBe(0);
    expect(s.closedForConstruction).toBeGreaterThan(0);
    expect(s.history.find((x) => x.day === day)!.wages).toBeGreaterThan(0);
  });
});
