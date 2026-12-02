// 地下のカジノ（地下の計画 2026-12-01）: 地下の DO の中のゲーム台。決まりは core（underground/blackjack.ts・holdem.ts）、ここは
//   ・台の状態を DO のストレージに保存する（カードの山もここだけ。端末に送らない。混ぜるのは暗号の乱数）
//   ・賭け金・配当・持ち込み・チップの戻しは市場の DO の会社のお金で動かす（鍵つきで一度だけ）。払う前に「払う途中」を保存し、
//     DO が途中で止まったら、勝負を中止して賭けた分・チップを返し、払う途中だったものは「本当に払っていたら戻す」で取り消す
//   ・時間切れの自動の操作（切れている人も）・配当とチップの戻し

import {
  BJ,
  bjActionCost,
  bjApply,
  bjAway,
  bjBetProblem,
  bjKey,
  bjNewTable,
  bjPayoutsDone,
  bjPlaceBet,
  bjRefundAll,
  bjSeatOf,
  bjSit,
  bjStand,
  bjTick,
  bjView,
  heAct,
  heAdd,
  heAddProblem,
  heAway,
  heCashoutsDone,
  heCloseAll,
  heKey,
  heLeave,
  heNewTable,
  heSeatOf,
  heSit,
  heSitProblem,
  heTick,
  heView,
  UG_MAP,
  ugTable,
  type BjAction,
  type BjMoney,
  type BjTable,
  type HeAction,
  type HeTable,
  type Rand,
  type UgTableOp,
  type UgTableView,
} from '@jiro/core';
import { log } from './util';

/** 暗号の乱数で 0〜n-1（偏りが出ないよう棄却する） */
export const cryptoRand: Rand = (n) => {
  if (n <= 1) return 0;
  const lim = Math.floor(0x1_0000_0000 / n) * n;
  const a = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(a);
    if (a[0]! < lim) return a[0]! % n;
  }
};

interface PendingDebit {
  key: string;
  pid: string;
  amount: number;
}

type TableRec = { kind: 'bj'; t: BjTable; pending: PendingDebit[] } | { kind: 'he'; t: HeTable; pending: PendingDebit[] };

interface Saved {
  tables: Record<string, TableRec>;
  /** 席にいる人の会社（切れても札を延ばし続ける） */
  companies: Record<string, string>;
}

export interface CasinoHooks {
  /** 会社のお金を動かす（市場の DO。負は払う） */
  money(pid: string, delta: number, key: string, memo: string, ifKey?: string): Promise<{ ok: boolean; reason?: string; money?: number }>;
  /** 台の様子が変わった（見る人ごとの形は viewFor で作る） */
  onTable(id: string): void;
  /** その人の所持金が変わった */
  onMoney(pid: string, money: number): void;
  /** 席を立った（勝負の終わりで立った人・戻らない人も） */
  onUnseat(pid: string, companyId: string): void;
}

export type TableOpResult = { ok: boolean; reason?: string; money?: number; seat?: number };

const BJ_ACTIONS: readonly string[] = ['hit', 'stand', 'double', 'split', 'surrender', 'insurance', 'noInsurance'];
const HE_ACTIONS: readonly string[] = ['fold', 'check', 'call', 'raise', 'allin'];

export class UgCasino {
  private recs = new Map<string, TableRec>();
  private companies = new Map<string, string>();
  private paying = new Set<string>();
  private dirty = false;

  constructor(
    private storage: DurableObjectStorage,
    private hooks: CasinoHooks,
  ) {}

  /** 起動時: 保存した台を読み、途中だった勝負は中止して返金する（ホールデムは全員のチップを会社に戻す） */
  async load(now: number): Promise<void> {
    const saved = await this.storage.get<Saved>('casino');
    for (const def of UG_MAP.tables) {
      const old = saved?.tables[def.id];
      if (def.game === 'blackjack') this.recs.set(def.id, old?.kind === 'bj' ? old : { kind: 'bj', t: bjNewTable(def.id, def.minBet ?? BJ.minBetDefault, cryptoRand), pending: [] });
      // 古い保存（kind のない形）も読む
      else if (def.game === 'holdem') this.recs.set(def.id, old?.kind === 'he' ? old : { kind: 'he', t: heNewTable(def.id, def.blinds![0], def.blinds![1]), pending: [] });
    }
    const legacy = saved?.tables as Record<string, { kind?: string; t: BjTable; pending: PendingDebit[] }> | undefined;
    for (const [id, r] of Object.entries(legacy ?? {})) if (!r.kind && this.recs.get(id)?.kind === 'bj') this.recs.set(id, { kind: 'bj', t: r.t, pending: r.pending });
    for (const [pid, cid] of Object.entries(saved?.companies ?? {})) this.companies.set(pid, cid);
    if (!saved) return;
    for (const rec of this.recs.values()) {
      // 払う途中だったもの: 本当に払っていたら戻す
      for (const p of rec.pending) await this.hooks.money(p.pid, p.amount, `undo:${p.key}`, 'カジノ: 取り消し（払う途中で止まった）', p.key);
      rec.pending = [];
      if (rec.kind === 'bj') {
        // 勝負の途中: 中止して、賭けた分をすべて返す
        for (const m of bjRefundAll(rec.t, now)) await this.credit(m);
      } else {
        // 手を中止し、全員を立たせてチップを会社に戻す
        heCloseAll(rec.t, now);
      }
      await this.payOut(rec);
    }
    this.dirty = true;
    await this.save();
  }

  async save(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    const tables: Record<string, TableRec> = {};
    for (const [id, r] of this.recs) tables[id] = r;
    await this.storage.put('casino', { tables, companies: Object.fromEntries(this.companies) } satisfies Saved);
  }

  ids(): string[] {
    return [...this.recs.keys()];
  }

  /** 見る人ごとの形（ホールデムのホールカードは本人だけ） */
  viewFor(id: string, pid: string | null): UgTableView | null {
    const r = this.recs.get(id);
    if (!r) return null;
    return r.kind === 'bj' ? bjView(r.t) : heView(r.t, pid);
  }

  seatedCompanies(): string[] {
    return [...this.companies.values()];
  }

  private seatOf(r: TableRec, pid: string): number {
    return r.kind === 'bj' ? bjSeatOf(r.t, pid) : heSeatOf(r.t, pid);
  }

  isSeated(pid: string): boolean {
    return [...this.recs.values()].some((r) => this.seatOf(r, pid) >= 0);
  }

  /** 切れた・戻った */
  away(pid: string, away: boolean, now: number): void {
    for (const r of this.recs.values()) {
      if (this.seatOf(r, pid) < 0) continue;
      if (r.kind === 'bj') bjAway(r.t, pid, away, now);
      else heAway(r.t, pid, away, now);
      this.changed(r);
    }
  }

  /** 台の操作 */
  async op(pid: string, name: string, companyId: string, rid: string, tableId: string, op: UgTableOp, now: () => number, near: boolean): Promise<TableOpResult> {
    const def = ugTable(tableId);
    const rec = this.recs.get(tableId);
    if (!def || !rec) return { ok: false, reason: def ? 'このゲームは準備中です（まもなく遊べるようになります）' : '台が見つかりません' };
    if (op.k === 'sit') {
      if (!near) return { ok: false, reason: '台に近づいてください' };
      if ([...this.recs.values()].some((r) => r !== rec && this.seatOf(r, pid) >= 0)) return { ok: false, reason: 'ほかの台に座っています' };
    }
    return rec.kind === 'bj' ? this.bjOp(rec, pid, name, companyId, rid, def.name, op, now) : this.heOp(rec, pid, name, companyId, rid, op, now);
  }

  private async bjOp(rec: Extract<TableRec, { kind: 'bj' }>, pid: string, name: string, companyId: string, rid: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const r = bjSit(t, pid, name, now());
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat: r.seat };
      }
      case 'leave':
        bjStand(t, pid, now());
        this.changed(rec);
        this.unseatCheck();
        return { ok: true };
      case 'bet': {
        const bad = bjBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER);
        if (bad) return { ok: false, reason: bad };
        const key = bjKey(t, pid, 'bet');
        const r = await this.debit(rec, pid, op.amount, key, `ブラックジャック: 賭け金（${tableName}）`);
        if (!r.ok) return r;
        // 払っている間に締め切りが過ぎて配った（または席を立った）: 返す
        if (bjBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER)) {
          await this.credit({ key: `late:${key}`, pid, amount: op.amount, memo: 'ブラックジャック: 締め切りに間に合わなかった賭け金を返す' });
          return { ok: false, reason: '締め切りに間に合いませんでした（賭け金は返しました）' };
        }
        bjPlaceBet(t, pid, op.amount);
        this.changed(rec);
        return { ok: true, money: r.money };
      }
      case 'add':
        return { ok: false, reason: 'ブラックジャックにはありません' };
      case 'act': {
        if (!BJ_ACTIONS.includes(op.action)) return { ok: false, reason: 'できない操作です' };
        const action = op.action as BjAction;
        const c = bjActionCost(t, pid, action, op.amount ?? 0);
        if ('error' in c) return { ok: false, reason: c.error };
        let money: number | undefined;
        if (c.cost > 0) {
          const key = bjKey(t, pid, `${action}:${rid}`);
          const r = await this.debit(rec, pid, c.cost, key, `ブラックジャック: ${action === 'double' ? 'ダブルダウン' : action === 'split' ? 'スプリット' : 'インシュランス'}`);
          if (!r.ok) return r;
          money = r.money;
          const again = bjActionCost(t, pid, action, op.amount ?? 0);
          if ('error' in again || again.cost !== c.cost) {
            await this.credit({ key: `late:${key}`, pid, amount: c.cost, memo: 'ブラックジャック: 間に合わなかった分を返す' });
            return { ok: false, reason: '時間切れでした（払った分は返しました）' };
          }
        }
        const back = bjApply(t, pid, action, now(), op.amount ?? 0);
        for (const m of back) await this.credit(m);
        this.changed(rec);
        await this.payOut(rec);
        return { ok: true, money };
      }
    }
  }

  private async heOp(rec: Extract<TableRec, { kind: 'he' }>, pid: string, name: string, companyId: string, rid: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const amount = op.amount ?? 0;
        const bad = heSitProblem(t, pid, amount);
        if (bad) return { ok: false, reason: bad };
        const key = heKey(t, pid, `buyin:${rid}`);
        const r = await this.debit(rec, pid, amount, key, 'ホールデム: 持ち込み（チップにする）');
        if (!r.ok) return r;
        // 払っている間に満席になった: 返す
        if (heSitProblem(t, pid, amount)) {
          await this.credit({ key: `late:${key}`, pid, amount, memo: 'ホールデム: 座れなかったので持ち込みを返す' });
          return { ok: false, reason: '満席になりました（持ち込みは返しました）' };
        }
        const seat = heSit(t, pid, name, amount);
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat, money: r.money };
      }
      case 'add': {
        const bad = heAddProblem(t, pid, op.amount);
        if (bad) return { ok: false, reason: bad };
        const key = heKey(t, pid, `add:${rid}`);
        const r = await this.debit(rec, pid, op.amount, key, 'ホールデム: 足しチップ');
        if (!r.ok) return r;
        if (heAddProblem(t, pid, op.amount)) {
          await this.credit({ key: `late:${key}`, pid, amount: op.amount, memo: 'ホールデム: 足しチップを返す（手が始まった）' });
          return { ok: false, reason: '手が始まりました（足しチップは返しました。手の合間にどうぞ）' };
        }
        heAdd(t, pid, op.amount);
        this.changed(rec);
        return { ok: true, money: r.money };
      }
      case 'leave':
        heLeave(t, pid);
        this.changed(rec);
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      case 'bet':
        return { ok: false, reason: 'ホールデムにはありません' };
      case 'act': {
        if (!HE_ACTIONS.includes(op.action)) return { ok: false, reason: 'できない操作です' };
        const err = heAct(t, pid, op.action as HeAction, now(), op.amount ?? 0);
        if (err) return { ok: false, reason: err };
        this.changed(rec);
        return { ok: true };
      }
    }
  }

  /** 0.25 秒ごと: 締め切り・ディーラー・精算・チップの戻し */
  async tick(now: number): Promise<void> {
    for (const rec of this.recs.values()) {
      const changed = rec.kind === 'bj' ? bjTick(rec.t, now, cryptoRand) : heTick(rec.t, now, cryptoRand);
      if (changed) this.changed(rec);
      await this.payOut(rec);
    }
    this.unseatCheck();
    await this.save();
  }

  /** 勝負をしている台がある（DO を起こしておく） */
  busy(): boolean {
    return [...this.recs.values()].some((r) => (r.kind === 'bj' ? r.t.phase !== 'idle' : r.t.phase !== 'waiting') || r.t.seats.some((s) => s));
  }

  private changed(rec: TableRec): void {
    this.dirty = true;
    this.hooks.onTable(rec.t.id);
  }

  /** 席を立った人（勝負の終わり・戻らない）の会社の札を外せるように知らせる */
  private unseatCheck(): void {
    for (const [pid, cid] of this.companies) {
      if (this.isSeated(pid)) continue;
      this.companies.delete(pid);
      this.dirty = true;
      this.hooks.onUnseat(pid, cid);
    }
  }

  /** 払う（払う途中を保存してから市場の DO に頼む） */
  private async debit(rec: TableRec, pid: string, amount: number, key: string, memo: string): Promise<{ ok: boolean; reason?: string; money?: number }> {
    rec.pending.push({ key, pid, amount });
    this.dirty = true;
    await this.save();
    let r: { ok: boolean; reason?: string; money?: number };
    try {
      r = await this.hooks.money(pid, -amount, key, memo);
    } catch (e) {
      log('warn', 'ug_debit_failed', { error: String(e) });
      r = { ok: false, reason: '市場につながりませんでした。もう一度お試しください' };
      // 払えたかわからない: 払っていたら戻す
      await this.hooks.money(pid, amount, `undo:${key}`, 'カジノ: 取り消し', key).catch(() => undefined);
    }
    rec.pending = rec.pending.filter((p) => p.key !== key);
    this.dirty = true;
    if (r.ok && typeof r.money === 'number') this.hooks.onMoney(pid, r.money);
    return r;
  }

  private async credit(m: BjMoney): Promise<boolean> {
    try {
      const r = await this.hooks.money(m.pid, m.amount, m.key, m.memo);
      if (r.ok && typeof r.money === 'number') this.hooks.onMoney(m.pid, r.money);
      return r.ok;
    } catch (e) {
      log('warn', 'ug_credit_failed', { error: String(e) });
      return false;
    }
  }

  /** 配当・チップの戻しを会社に入れる（入れられたものから消す。入れられなければ次の tick でもう一度） */
  private async payOut(rec: TableRec): Promise<void> {
    const list = rec.kind === 'bj' ? rec.t.payouts : rec.t.cashouts;
    if (list.length === 0 || this.paying.has(rec.t.id)) return;
    this.paying.add(rec.t.id);
    try {
      const done: string[] = [];
      for (const p of [...list]) if (await this.credit(p)) done.push(p.key);
      if (done.length > 0) {
        if (rec.kind === 'bj') bjPayoutsDone(rec.t, done);
        else heCashoutsDone(rec.t, done);
        this.changed(rec);
        await this.save();
      }
    } finally {
      this.paying.delete(rec.t.id);
    }
  }
}
