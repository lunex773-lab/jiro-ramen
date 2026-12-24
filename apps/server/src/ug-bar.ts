// 地下のバー（docs/BAR_PLAN.md。2026-12-24）: おまかせ注文・飲む・酔い・倒れる。
// お金は市場の DO が動かす（同じ rid は一度だけ）。グラスと酔いはこの DO のメモリと、接続の添え書きだけに持つ（保存しない）。
// 地上へ戻って入り直しても、酔いと倒れている残り時間は続く（メモリに残っている間。グラスは、自分で戻ったときだけ置いていく）

import { BAR, classicDrink, drink, drunkLevel, isDown, pickClassic, type BarDrink, type BarMood, type BarRes, type DrunkState } from '@jiro/core';

/** 手に持っているグラス */
export interface BarGlass {
  /** 酒の id（前と同じ物を続けて出さないため） */
  id: string;
  look: string;
  /** 1 口の純アルコール（g） */
  sip: number;
  left: number;
  at: number;
}

/** 1 人のバーの様子（接続の添え書きにも残す。休止から戻ったとき・切れて戻ったときに使う） */
export interface BarState extends DrunkState {
  glass: BarGlass | null;
  /** 前に出した酒 */
  last?: string;
  /** ラウンジのシャンパン: 残りの口数と、次のグラスが来る時刻 */
  champ?: { left: number; next: number };
}

export interface BarHooks {
  money(pid: string, delta: number, key: string, memo: string, ifKey?: string): Promise<{ ok: boolean; reason?: string; money?: number; duplicate?: boolean }>;
  /** 0〜1（試験で決まった値にするため） */
  random?(): number;
}

export type BarOpResult = { ok: boolean; reason?: string; money?: number; bar?: BarRes };

export const DOWN_REASON = '酔いつぶれて動けません';

export class UgBar {
  private st = new Map<string, BarState>();
  private ordering = new Set<string>();
  private orderedAt = new Map<string, number>();

  constructor(private hooks: BarHooks) {}

  /** 今の様子（しらふでグラスもなければ null） */
  get(pid: string, now: number): BarState | null {
    const s = this.st.get(pid);
    if (!s) return null;
    if (s.glass && now - s.glass.at > BAR.holdMs) s.glass = null;
    if (!s.glass && s.soberAt <= now && s.downUntil <= now && !(s.champ && s.champ.next > now)) {
      this.st.delete(pid);
      return null;
    }
    return s;
  }

  isDown(pid: string, now: number): boolean {
    return isDown(this.st.get(pid), now);
  }

  /** 休止から戻った: 添え書きから */
  restore(pid: string, s: BarState): void {
    this.st.set(pid, s);
  }

  /** 地上へ戻った: グラスは置いていく（酔いは残る）。通信が切れただけなら置いていかない（戻れば続きを飲める） */
  leave(pid: string): void {
    const s = this.st.get(pid);
    if (!s) return;
    s.glass = null;
    delete s.champ;
  }

  /** 覚めた人・グラスを片付けた人を忘れる（人が出るたびに。数は地下に来た人の分だけ） */
  sweep(now: number): void {
    for (const k of [...this.st.keys()]) this.get(k, now);
    for (const [k, at] of this.orderedAt) if (now - at >= BAR.orderGapMs) this.orderedAt.delete(k);
  }

  private ensure(pid: string): BarState {
    let s = this.st.get(pid);
    if (!s) this.st.set(pid, (s = { soberAt: 0, downUntil: 0, glass: null }));
    return s;
  }

  /** おまかせ注文: 3 万円を引いて 1 杯出す */
  async order(pid: string, mood: BarMood | null, key: string, now: () => number): Promise<BarOpResult> {
    const c = pickClassic(mood, (this.hooks.random ?? Math.random)(), this.get(pid, now())?.last);
    return this.sell(pid, c.id, classicDrink(c), key, now);
  }

  /** 3 万円を引いて、決まった 1 杯を出す（おまかせ・他人の作品） */
  async sell(pid: string, id: string, d: BarDrink, key: string, now: () => number): Promise<BarOpResult> {
    if (this.ordering.has(pid)) return { ok: false, reason: '注文を作っているところです' };
    if (this.get(pid, now())?.glass) return { ok: false, reason: '先に、手に持っているグラスを空けてください' };
    const before = this.orderedAt.get(pid);
    if (before !== undefined && now() - before < BAR.orderGapMs) return { ok: false, reason: 'ただいま準備をしています。少しお待ちください' };
    this.orderedAt.set(pid, now());
    this.ordering.add(pid);
    try {
      const paid = await this.pay(pid, key, `バー ${d.name}`);
      if (!paid.ok) return { ok: false, reason: paid.reason, money: paid.money };
      // 同じ注文が二度届いた（送り直し）: 新しい酒は出さない
      if (paid.duplicate) return { ok: false, reason: 'この注文はもう受けています', money: paid.money };
      return { ok: true, money: paid.money, bar: this.serve(pid, id, d, now()) };
    } finally {
      this.ordering.delete(pid);
    }
  }

  /** グラスを渡す（自分の作品は、お金を引かずにここから） */
  serve(pid: string, id: string, d: BarDrink, now: number): BarRes {
    const s = this.ensure(pid);
    s.glass = { id, look: d.look, sip: d.grams / BAR.sips, left: BAR.sips, at: now };
    s.last = id;
    return { drink: d, left: BAR.sips };
  }

  /** 代金を引く。市場につながらなければ、引けていたときだけ戻す（同じ鍵。二重に引かない・取りっぱなしにしない） */
  private async pay(pid: string, key: string, memo: string): Promise<{ ok: boolean; reason?: string; money?: number; duplicate?: boolean }> {
    try {
      return await this.hooks.money(pid, -BAR.price, key, memo);
    } catch {
      for (let i = 0; i < 2; i++) {
        try {
          await this.hooks.money(pid, BAR.price, `${key}:back`, 'バー 注文の取り消し', key);
          break;
        } catch {
          // もう一度だけ
        }
      }
      return { ok: false, reason: '市場につながりませんでした。もう一度ご注文ください' };
    }
  }

  /** 飲む。lounge = VIP のラウンジの席に座っている（グラスが無ければシャンパンを飲む） */
  sip(pid: string, all: boolean, lounge: boolean, now: number): BarOpResult {
    const cur = this.get(pid, now);
    if (cur?.glass) {
      const g = cur.glass;
      const n = all ? g.left : 1;
      g.left -= n;
      const r = drink(cur, g.sip * n, now);
      cur.soberAt = r.soberAt;
      cur.downUntil = r.downUntil;
      const left = r.fell ? 0 : g.left;
      if (left <= 0) cur.glass = null;
      return { ok: true, bar: { left, ...(r.fell ? { fell: true } : {}) } };
    }
    if (!lounge) return { ok: false, reason: 'グラスを持っていません' };
    const s = this.ensure(pid);
    if (!s.champ || (s.champ.left <= 0 && now >= s.champ.next)) s.champ = { left: BAR.sips, next: 0 };
    if (s.champ.left <= 0) return { ok: false, reason: '次のグラスをお持ちするまで、少しお待ちください' };
    const n = all ? s.champ.left : 1;
    s.champ.left -= n;
    if (s.champ.left <= 0) s.champ.next = now + BAR.champRefillMs;
    const r = drink(s, BAR.champSip * n, now);
    s.soberAt = r.soberAt;
    s.downUntil = r.downUntil;
    return { ok: true, bar: { left: s.champ.left, ...(r.fell ? { fell: true } : {}) } };
  }

  /** グラスを置く（残りは捨てる） */
  put(pid: string, now: number): BarOpResult {
    const s = this.get(pid, now);
    if (s) s.glass = null;
    return { ok: true, bar: { left: 0 } };
  }

  /** 人の様子に付ける項目（酔いの残り・倒れている残りの秒数・グラス） */
  view(pid: string, now: number): { dk?: number; dn?: number; gl?: [string, number] } {
    const s = this.get(pid, now);
    if (!s) return {};
    const dk = Math.max(0, Math.round((s.soberAt - now) / 100) / 10);
    const dn = Math.max(0, Math.round((s.downUntil - now) / 100) / 10);
    return { ...(dk > 0 ? { dk } : {}), ...(dn > 0 ? { dn } : {}), ...(s.glass ? { gl: [s.glass.look, s.glass.left] as [string, number] } : {}) };
  }

  /** 残っている量（g。試験・記録用） */
  level(pid: string, now: number): number {
    return drunkLevel(this.st.get(pid), now);
  }
}
