// 地下のバーで自分で作る 1 杯（docs/BAR_PLAN.md。2026-12-24 の 2 回目）: 制作の回・採点・作品・順位・展示・他人の作品の注文・★。
// ・3 万円は始めるときに一度だけ引く（同じ鍵）。種（目当て）はサーバーが決め、端末は工程ごとに手つきの記録だけを送る。
// ・途中の様子は工程ごとに DO の保存へ 1 行だけ書く（休止・再起動・通信切れのあと、10 分以内なら続きから）。出来上がれば消す。
// ・点・名前・作品はサーバーだけが作る。D1 に残せなければ全額返す

import {
  addStep,
  BAR,
  BAR_WORK,
  CRAFT,
  CRAFT_FORM,
  craftRecord,
  makeWork,
  nextStage,
  workDrink,
  workFor,
  type BarAnswer,
  type BarAsk,
  type BarBoard,
  type BarDrink,
  type BarMakerRow,
  type BarBoardRow,
  type CraftStep,
  type CraftView,
} from '@jiro/core';
import { boardRows, claimRoyalty, countOrder, dropWork, makerRows, newWorkId, rateWork, readBoard, readInventory, readMyRank, readShow, readWork, showItems, writeWork, type BoardData, type Inventory, type StoredWork } from './bar-db';
import type { BarHooks, BarOpResult } from './ug-bar';
import { log } from './util';

/** 制作の回（DO の保存に 1 人 1 行） */
interface CraftSession {
  /** 手つきの記録の形（CRAFT_FORM。ない = 1 つ目の形） */
  v?: number;
  seed: number;
  steps: CraftStep[];
  /** 払いの鍵（同じ鍵で返す） */
  key: string;
  /** 出来る作品の id */
  id: string;
  by: string;
  /** 始めた時刻・前の工程が済んだ時刻・混ぜ終わった時刻 */
  start: number;
  at: number;
  mixed: number;
  /** 立っていた所（切れて戻ったら、ここへ） */
  pos: [number, number, number];
  /** 通信が切れた・やめたのは端末のほう（この印がなく期限が切れたら、サーバーの都合で止まったもの） */
  lost?: number;
  /** 返すお金が残っている */
  back?: true;
}

export interface CraftHooks extends BarHooks {
  storage: { get<T>(k: string): Promise<T | undefined>; put(k: string, v: unknown): Promise<void>; delete(k: string): Promise<boolean> };
  /** D1（表の用意が済んだもの。使えなければ null） */
  db(): Promise<D1Database | null>;
  marketId(): string | null;
}

/** 順位・展示を読み直す間隔（ms） */
const BOARD_MS = 2 * 60_000;
const SHOW_MS = 10 * 60_000;
const BUSY = 'カクテルを作っている途中です';
export const CRAFT_BUSY = BUSY;
const DB_DOWN = 'いまは作品の棚を開けられません。少しあとでお試しください';

export class UgCraft {
  private live = new Map<string, CraftSession>();
  private busy = new Set<string>();
  private inv = new Map<string, Inventory & { orders: number }>();
  private boards = new Map<BarBoard, { at: number; d: BoardData; mine: Map<string, BarBoardRow | BarMakerRow | null> }>();
  private show: { at: number; list: Awaited<ReturnType<typeof readShow>> } | null = null;

  constructor(private hooks: CraftHooks) {}

  /** 作っている途中（席に着く・買い物・扉などを断る） */
  crafting(pid: string): boolean {
    return this.live.has(pid);
  }

  /** 休止から戻った: 添え書きに「作っている途中」とある人の分を読む */
  async restore(pid: string): Promise<void> {
    const s = await this.hooks.storage.get<CraftSession>(`craft:${pid}`);
    // 前の形の回は続けられない（次に地下へ入ったときに全額返す）
    if (s && s.v === CRAFT_FORM) this.live.set(pid, s);
  }

  private async end(pid: string): Promise<void> {
    this.live.delete(pid);
    await this.hooks.storage.delete(`craft:${pid}`);
  }

  /** 全額返す（引けていたときだけ。同じ鍵）。市場につながらなければ、印を残して次に来たときに返す */
  private async refund(pid: string, s: CraftSession): Promise<number | undefined> {
    try {
      const r = await this.hooks.money(pid, BAR.price, `${s.key}:back`, 'バー 制作の取り消し', s.key);
      await this.end(pid);
      return r.money;
    } catch (e) {
      log('warn', 'ug_craft_refund_failed', { error: String(e) });
      this.live.delete(pid);
      await this.hooks.storage.put(`craft:${pid}`, { ...s, back: true });
      return undefined;
    }
  }

  private viewOf(s: CraftSession, now: number): CraftView {
    return { seed: s.seed, steps: s.steps, left: Math.max(0, s.start + CRAFT.keepMs - now) };
  }

  /** 地下に入った: 前の制作が残っていれば、続き・返金・終わりを決める */
  async enter(pid: string, now: number): Promise<{ craft?: CraftView; pos?: [number, number, number]; note?: string; money?: number }> {
    const s = await this.hooks.storage.get<CraftSession>(`craft:${pid}`);
    if (!s) return {};
    if (s.back) return { money: await this.refund(pid, s), note: '前の制作はお店の都合で止まったので、代金 3 万円をお返ししました' };
    if (now > s.start + CRAFT.keepMs) {
      if (s.lost === undefined) return { money: await this.refund(pid, s), note: '前の制作はお店の都合で止まったので、代金 3 万円をお返ししました' };
      await this.end(pid);
      return { note: '前の制作は、10 分を過ぎたので終わりになりました' };
    }
    if (s.v !== CRAFT_FORM) return { money: await this.refund(pid, s), note: '作り方が新しくなったので、作りかけの一杯の代金 3 万円をお返ししました' };
    // 切れていた間は、ぬるくならない・操作の時間にも数えない
    const off = Math.max(0, now - (s.lost ?? s.at));
    if (s.mixed > 0) s.mixed += off;
    s.at = now;
    delete s.lost;
    this.live.set(pid, s);
    return { craft: this.viewOf(s, now), pos: s.pos };
  }

  /** 通信が切れた（自分で戻ったときは quit）。続きから作れるように残す */
  async lost(pid: string, now: number): Promise<void> {
    this.inv.delete(pid);
    const s = this.live.get(pid);
    if (!s) return;
    this.live.delete(pid);
    s.lost = now;
    await this.hooks.storage.put(`craft:${pid}`, s);
  }

  /** やめる（お金は戻らない） */
  async quit(pid: string): Promise<BarOpResult> {
    if (this.busy.has(pid)) return { ok: false, reason: 'いま出来上がるところです' };
    if (this.live.has(pid)) await this.end(pid);
    return { ok: true };
  }

  /** 始める: 棚の空きを確かめてから 3 万円を引く */
  async start(pid: string, by: string, pos: [number, number, number], key: string, now: () => number): Promise<BarOpResult> {
    if (this.busy.has(pid)) return { ok: false, reason: '準備をしているところです' };
    this.busy.add(pid);
    try {
      const old = this.live.get(pid);
      if (old && now() <= old.start + CRAFT.keepMs) return { ok: true, bar: { craft: this.viewOf(old, now()) } };
      if (old) await this.end(pid);
      const db = await this.hooks.db();
      const inv = db ? await this.inventory(db, pid) : null;
      if (!inv) return { ok: false, reason: DB_DOWN };
      if (inv.works.length >= BAR_WORK.keep) return { ok: false, reason: `作品が ${BAR_WORK.keep} 個あります。☰ メニューのインベントリで 1 つ捨ててからどうぞ` };
      const t = now();
      const s: CraftSession = { v: CRAFT_FORM, seed: crypto.getRandomValues(new Uint32Array(1))[0]!, steps: [], key, id: newWorkId(t), by, start: t, at: t, mixed: 0, pos };
      // 先に残す（払ったあとに止まっても、次に来たときに返せるように）
      await this.hooks.storage.put(`craft:${pid}`, s);
      let r: Awaited<ReturnType<BarHooks['money']>>;
      try {
        r = await this.hooks.money(pid, -BAR.price, key, 'バー カクテルの制作');
      } catch {
        await this.refund(pid, s);
        return { ok: false, reason: '市場につながりませんでした。もう一度お試しください' };
      }
      if (!r.ok || r.duplicate) {
        await this.end(pid);
        return { ok: false, reason: r.ok ? 'この申し込みはもう受けています' : r.reason, money: r.money };
      }
      s.at = s.start = now();
      this.live.set(pid, s);
      return { ok: true, money: r.money, bar: { craft: this.viewOf(s, now()) } };
    } catch (e) {
      log('warn', 'ug_craft_start_failed', { error: String(e) });
      return { ok: false, reason: DB_DOWN };
    } finally {
      this.busy.delete(pid);
    }
  }

  /** 工程を 1 つ済ませる。最後の工程なら採点して作品にする */
  async step(pid: string, st: CraftStep, now: () => number): Promise<BarOpResult> {
    const s = this.live.get(pid);
    if (!s) return { ok: false, reason: '制作は終わっています' };
    if (this.busy.has(pid)) return { ok: false, reason: '前の工程を片付けています' };
    this.busy.add(pid);
    try {
      const t = now();
      if (t > s.start + CRAFT.keepMs) {
        await this.end(pid);
        return { ok: false, reason: '10 分を過ぎたので、制作は終わりになりました' };
      }
      const bad = addStep(s, st, t - s.at);
      if (bad) return { ok: false, reason: bad };
      const was = { at: s.at, mixed: s.mixed };
      s.at = t;
      // 混ぜ終わり（混ぜない作りなら注ぎ終わり）から、出すまでの長さを測る
      if (st.s === 'mix' || (st.s === 'pour' && nextStage(s.steps) !== 'mix')) s.mixed = t;
      if (nextStage(s.steps) !== null) {
        try {
          await this.hooks.storage.put(`craft:${pid}`, s);
        } catch (e) {
          // 残せなかった工程は、時計もふくめてなかったことにする（端末がもう一度送る）
          log('warn', 'ug_craft_step_failed', { error: String(e) });
          s.steps.pop();
          Object.assign(s, was);
          return { ok: false, reason: 'いまの工程を残せませんでした。もう一度お願いします' };
        }
        return { ok: true };
      }
      return await this.finish(pid, s, t);
    } finally {
      this.busy.delete(pid);
    }
  }

  private async finish(pid: string, s: CraftSession, now: number): Promise<BarOpResult> {
    const r = craftRecord(s, (now - s.mixed) / 1000);
    const mid = this.hooks.marketId();
    let last: unknown = null;
    if (r && mid) {
      for (let i = 0; i < 3; i++) {
        try {
          const db = await this.hooks.db();
          if (!db) break;
          const inv = await this.inventory(db, pid);
          const { work, tip } = makeWork(s.id, s.by, r, now, new Set(inv.works.map((x) => x.w.en)));
          const best = await writeWork(db, work, pid, mid, now);
          await this.end(pid);
          inv.works.unshift({ w: work, maker: pid, market: mid });
          inv.made++;
          // 自分の新しい作品がすぐ見えるように、順位と展示を読み直す
          this.boards.clear();
          this.show = null;
          return { ok: true, bar: { work: workFor(work, true), tip, best } };
        } catch (e) {
          last = e;
          this.inv.delete(pid);
        }
      }
    }
    log('warn', 'ug_craft_save_failed', { error: String(last) });
    const money = await this.refund(pid, s);
    return { ok: false, reason: '作品を残せませんでした。代金 3 万円はお返しします', money };
  }

  // ───────────────────────── 作品 ─────────────────────────

  private async inventory(db: D1Database, pid: string): Promise<Inventory & { orders: number }> {
    const had = this.inv.get(pid);
    if (had) return had;
    const v = { ...(await readInventory(db, pid)), orders: 0 };
    this.inv.set(pid, v);
    return v;
  }

  private async find(db: D1Database, id: string): Promise<StoredWork | null> {
    for (const v of this.inv.values()) for (const x of v.works) if (x.w.id === id) return x;
    for (const b of this.boards.values()) if (b.d.kind === 'work') for (const x of b.d.rows) if (x.w.id === id) return x;
    for (const x of this.show?.list ?? []) if (x.w.w.id === id) return x.w;
    return readWork(db, id);
  }

  /** 飲む・頼む作品を探す（mine = 自分の作品） */
  async pick(pid: string, id: string): Promise<{ x: StoredWork; mine: boolean; drink: BarDrink } | { reason: string }> {
    try {
      const db = await this.hooks.db();
      const x = db ? await this.find(db, id) : null;
      if (!db) return { reason: DB_DOWN };
      return x ? { x, mine: x.maker === pid, drink: workDrink(x.w) } : { reason: 'この作品はもうありません' };
    } catch (e) {
      log('warn', 'ug_bar_work_failed', { error: String(e) });
      return { reason: DB_DOWN };
    }
  }

  /** 他人の作品が頼まれた（回数と作者の取り分。書けなくても、出した 1 杯はそのまま） */
  async ordered(x: StoredWork): Promise<void> {
    try {
      const db = await this.hooks.db();
      if (!db) return;
      await countOrder(db, x);
      x.w.or = (x.w.or ?? 0) + 1;
    } catch (e) {
      log('warn', 'ug_bar_order_count_failed', { error: String(e) });
    }
  }

  async star(pid: string, id: string, n: number): Promise<BarOpResult> {
    if (this.busy.has(pid)) return { ok: false, reason: '少しお待ちください' };
    this.busy.add(pid);
    try {
      const db = await this.hooks.db();
      const st = db ? await rateWork(db, id, pid, n) : null;
      if (!st) return { ok: false, reason: db ? 'この作品はもうありません' : DB_DOWN };
      for (const b of this.boards.values()) if (b.d.kind === 'work') for (const x of b.d.rows) if (x.w.id === id) x.w.st = st;
      for (const x of this.show?.list ?? []) if (x.w.w.id === id) x.w.w.st = st;
      return { ok: true, bar: { st } };
    } catch (e) {
      log('warn', 'ug_bar_star_failed', { error: String(e) });
      return { ok: false, reason: DB_DOWN };
    } finally {
      this.busy.delete(pid);
    }
  }

  async drop(pid: string, id: string): Promise<BarOpResult> {
    if (this.busy.has(pid)) return { ok: false, reason: '少しお待ちください' };
    this.busy.add(pid);
    try {
      const db = await this.hooks.db();
      if (!db) return { ok: false, reason: DB_DOWN };
      if (!(await dropWork(db, id, pid))) return { ok: false, reason: 'この作品はもうありません' };
      const v = this.inv.get(pid);
      if (v) v.works = v.works.filter((x) => x.w.id !== id);
      this.show = null;
      return { ok: true };
    } catch (e) {
      log('warn', 'ug_bar_drop_failed', { error: String(e) });
      return { ok: false, reason: DB_DOWN };
    } finally {
      this.busy.delete(pid);
    }
  }

  // ───────────────────────── 見る ─────────────────────────

  /** 自分の作品・展示・順位。自分の作品を開いたときに、頼まれた分の取り分を払う */
  async ask(pid: string, v: BarAsk, now: number): Promise<{ bar: BarAnswer | null; money?: number }> {
    try {
      const db = await this.hooks.db();
      if (!db) return { bar: null };
      if (v === 'inv') {
        const inv = await this.inventory(db, pid);
        const roy = await this.royalty(db, pid);
        inv.orders = Math.max(inv.orders, roy.orders);
        return {
          bar: { v: 'inv', works: inv.works.map((x) => workFor(x.w, true)), made: inv.made, orders: inv.orders, ...(roy.yen > 0 ? { paid: roy.yen } : {}) },
          ...(roy.money !== undefined ? { money: roy.money } : {}),
        };
      }
      if (v === 'show') {
        if (!this.show || now - this.show.at > SHOW_MS) this.show = { at: now, list: await readShow(db, now) };
        return { bar: { v, items: showItems(this.show.list, pid) } };
      }
      let c = this.boards.get(v);
      if (!c || now - c.at > BOARD_MS) this.boards.set(v, (c = { at: now, d: await readBoard(db, v, now), mine: new Map() }));
      const rows = c.d.kind === 'work' ? boardRows(c.d, pid) : makerRows(c.d, pid);
      const inTop = c.d.rows.some((x) => x.maker === pid);
      let mine = c.mine.get(pid);
      if (!inTop && mine === undefined) c.mine.set(pid, (mine = await readMyRank(db, c.d, pid)));
      return { bar: { v, rows, ...(!inTop && mine ? { mine } : {}) } as BarAnswer };
    } catch (e) {
      log('warn', 'ug_bar_ask_failed', { v, error: String(e) });
      return { bar: null };
    }
  }

  private paying = new Set<string>();
  /** 作者の取り分（この市場で作った作品が頼まれた分）を、この市場の会社へ払う */
  private async royalty(db: D1Database, pid: string): Promise<{ yen: number; orders: number; money?: number }> {
    const mid = this.hooks.marketId();
    if (!mid || this.paying.has(pid)) return { yen: 0, orders: 0 };
    this.paying.add(pid);
    let money: number | undefined;
    try {
      const r = await claimRoyalty(db, pid, mid, async (yen, key, n) => {
        const p = await this.hooks.money(pid, yen, key, `バー 作品が ${n} 回頼まれた`);
        money = p.money;
        return p.ok;
      });
      return { ...r, ...(money !== undefined ? { money } : {}) };
    } catch (e) {
      log('warn', 'ug_bar_royalty_failed', { error: String(e) });
      return { yen: 0, orders: 0 };
    } finally {
      this.paying.delete(pid);
    }
  }
}
