// 地下のカジノ（地下の計画 2026-12-01）: 地下の DO の中のゲーム台。決まりは core（underground/blackjack.ts）、ここは
//   ・台の状態を DO のストレージに保存する（カードの山もここだけ。端末に送らない。混ぜるのは暗号の乱数）
//   ・賭け金・配当は市場の DO の会社のお金で動かす（鍵つきで一度だけ）。払う前に「払う途中」を保存し、
//     DO が途中で止まったら、勝負の中止として賭けた分を返し、払う途中だったものは「本当に払っていたら戻す」で取り消す
//   ・時間切れの自動の操作（切れている人も）・配当の支払い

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
  UG_MAP,
  ugTable,
  type BjMoney,
  type BjTable,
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

interface TableRec {
  t: BjTable;
  /** 払う途中（市場の DO に払いを頼んで、答えを待っている） */
  pending: PendingDebit[];
}

interface Saved {
  tables: Record<string, TableRec>;
  /** 席にいる人の会社（切れても札を延ばし続ける） */
  companies: Record<string, string>;
}

export interface CasinoHooks {
  /** 会社のお金を動かす（市場の DO。負は払う） */
  money(pid: string, delta: number, key: string, memo: string, ifKey?: string): Promise<{ ok: boolean; reason?: string; money?: number }>;
  /** 台の様子が変わった */
  onTable(view: UgTableView): void;
  /** その人の所持金が変わった */
  onMoney(pid: string, money: number): void;
  /** 席を立った（勝負の終わりで立った人・戻らない人も） */
  onUnseat(pid: string, companyId: string): void;
}

export type TableOpResult = { ok: boolean; reason?: string; money?: number; seat?: number };

export class UgCasino {
  private recs = new Map<string, TableRec>();
  private companies = new Map<string, string>();
  private paying = new Set<string>();
  private dirty = false;

  constructor(
    private storage: DurableObjectStorage,
    private hooks: CasinoHooks,
  ) {}

  /** 起動時: 保存した台を読み、途中だった勝負は中止して返金する */
  async load(now: number): Promise<void> {
    const saved = await this.storage.get<Saved>('casino');
    for (const def of UG_MAP.tables) {
      if (def.game !== 'blackjack') continue;
      const rec = saved?.tables[def.id] ?? { t: bjNewTable(def.id, def.minBet ?? BJ.minBetDefault, cryptoRand), pending: [] };
      this.recs.set(def.id, rec);
    }
    for (const [pid, cid] of Object.entries(saved?.companies ?? {})) this.companies.set(pid, cid);
    if (!saved) return;
    for (const rec of this.recs.values()) {
      // 払う途中だったもの: 本当に払っていたら戻す
      for (const p of rec.pending) await this.hooks.money(p.pid, p.amount, `undo:${p.key}`, 'カジノ: 取り消し（払う途中で止まった）', p.key);
      rec.pending = [];
      // 勝負の途中: 中止して、賭けた分をすべて返す
      for (const m of bjRefundAll(rec.t, now)) await this.credit(m);
      // 精算で戻す途中の配当
      await this.payOut(rec.t);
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

  views(): UgTableView[] {
    return [...this.recs.values()].map((r) => bjView(r.t));
  }

  seatedCompanies(): string[] {
    return [...this.companies.values()];
  }

  isSeated(pid: string): boolean {
    return [...this.recs.values()].some((r) => bjSeatOf(r.t, pid) >= 0);
  }

  /** 切れた・戻った */
  away(pid: string, away: boolean, now: number): void {
    for (const r of this.recs.values()) {
      if (bjSeatOf(r.t, pid) < 0) continue;
      bjAway(r.t, pid, away, now);
      this.dirty = true;
      this.hooks.onTable(bjView(r.t));
    }
  }

  /** 台の操作 */
  async op(pid: string, name: string, companyId: string, rid: string, tableId: string, op: UgTableOp, now: () => number, near: boolean): Promise<TableOpResult> {
    const def = ugTable(tableId);
    const rec = this.recs.get(tableId);
    if (!def || !rec) return { ok: false, reason: def ? 'このゲームは準備中です（まもなく遊べるようになります）' : '台が見つかりません' };
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        if (!near) return { ok: false, reason: '台に近づいてください' };
        if ([...this.recs.values()].some((r) => r !== rec && bjSeatOf(r.t, pid) >= 0)) return { ok: false, reason: 'ほかの台に座っています' };
        const r = bjSit(t, pid, name, now());
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(t);
        return { ok: true, seat: r.seat };
      }
      case 'leave': {
        bjStand(t, pid, now());
        this.changed(t);
        this.unseatCheck();
        return { ok: true };
      }
      case 'bet': {
        const bad = bjBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER);
        if (bad) return { ok: false, reason: bad };
        const key = bjKey(t, pid, 'bet');
        const r = await this.debit(rec, pid, op.amount, key, `ブラックジャック: 賭け金（${def.name}）`);
        if (!r.ok) return r;
        // 払っている間に締め切りが過ぎて配った（または席を立った）: 返す
        if (bjBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER)) {
          await this.credit({ key: `late:${key}`, pid, amount: op.amount, memo: 'ブラックジャック: 締め切りに間に合わなかった賭け金を返す' });
          return { ok: false, reason: '締め切りに間に合いませんでした（賭け金は返しました）' };
        }
        bjPlaceBet(t, pid, op.amount);
        this.changed(t);
        return { ok: true, money: r.money };
      }
      case 'act': {
        const c = bjActionCost(t, pid, op.action, op.amount ?? 0);
        if ('error' in c) return { ok: false, reason: c.error };
        let money: number | undefined;
        if (c.cost > 0) {
          const key = bjKey(t, pid, `${op.action}:${rid}`);
          const r = await this.debit(rec, pid, c.cost, key, `ブラックジャック: ${op.action === 'double' ? 'ダブルダウン' : op.action === 'split' ? 'スプリット' : 'インシュランス'}`);
          if (!r.ok) return r;
          money = r.money;
          // 払っている間に時間切れになった: 返す
          const again = bjActionCost(t, pid, op.action, op.amount ?? 0);
          if ('error' in again || again.cost !== c.cost) {
            await this.credit({ key: `late:${key}`, pid, amount: c.cost, memo: 'ブラックジャック: 間に合わなかった分を返す' });
            return { ok: false, reason: '時間切れでした（払った分は返しました）' };
          }
        }
        const back = bjApply(t, pid, op.action, now(), op.amount ?? 0);
        for (const m of back) await this.credit(m);
        this.changed(t);
        await this.payOut(t);
        return { ok: true, money };
      }
    }
  }

  /** 0.25 秒ごと: 締め切り・ディーラー・精算 */
  async tick(now: number): Promise<void> {
    for (const rec of this.recs.values()) {
      if (bjTick(rec.t, now, cryptoRand)) this.changed(rec.t);
      if (rec.t.payouts.length > 0) await this.payOut(rec.t);
    }
    this.unseatCheck();
    await this.save();
  }

  /** 勝負をしている台がある（DO を起こしておく） */
  busy(): boolean {
    return [...this.recs.values()].some((r) => r.t.phase !== 'idle' || r.t.seats.some((s) => s));
  }

  private changed(t: BjTable): void {
    this.dirty = true;
    this.hooks.onTable(bjView(t));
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

  /** 精算の配当を会社に入れる（入れられたものから消す。入れられなければ次の tick でもう一度） */
  private async payOut(t: BjTable): Promise<void> {
    if (t.payouts.length === 0 || this.paying.has(t.id)) return;
    this.paying.add(t.id);
    try {
      const done: string[] = [];
      for (const p of [...t.payouts]) if (await this.credit(p)) done.push(p.key);
      if (done.length > 0) {
        bjPayoutsDone(t, done);
        this.changed(t);
        await this.save();
      }
    } finally {
      this.paying.delete(t.id);
    }
  }
}
