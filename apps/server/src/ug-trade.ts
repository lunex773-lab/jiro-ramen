// 地下のプレイヤー間取引（地下の計画 2026-12-01）: 申し込み → 相手が受ける → 双方が渡す物を決める（変えると承認はやり直し）→
// 双方が承認すると、市場の DO が両方の会社の状態を一度に動かす。切れたら取り消し。1 人は同時に 1 つの取引だけ
import { EMPTY_GIVE, giveShapeProblem, type ArmorySummary, type TradeGive, type UgTradeOp, type UgTradeView } from '@jiro/core';

interface Session {
  id: string;
  status: UgTradeView['status'];
  a: { pid: string; name: string; give: TradeGive; approved: boolean };
  b: { pid: string; name: string; give: TradeGive; approved: boolean };
  busy: boolean;
}

export type TradeExecResult = { ok: true; a: { money: number; armory: ArmorySummary }; b: { money: number; armory: ArmorySummary } } | { ok: false; reason: string };

export interface TradeHooks {
  /** その人に取引の様子を送る */
  send(pid: string, view: UgTradeView): void;
  /** 相手の名前と、近くにいるか（申し込める距離） */
  member(pid: string): { name: string; x: number; z: number } | null;
  /** 市場の DO で成立させる */
  execute(a: string, aGive: TradeGive, b: string, bGive: TradeGive, key: string): Promise<TradeExecResult>;
}

let seq = 0;

export class UgTrades {
  private sessions = new Map<string, Session>();

  constructor(private hooks: TradeHooks) {}

  /** 取引の途中（休止すると取引が消えるので、地下のサーバーを休ませない） */
  busy(): boolean {
    return this.sessions.size > 0;
  }

  private of(pid: string): Session | null {
    for (const s of this.sessions.values()) if (s.a.pid === pid || s.b.pid === pid) return s;
    return null;
  }

  private view(s: Session, extra: Partial<UgTradeView> = {}): UgTradeView {
    return { id: s.id, status: s.status, a: { ...s.a, give: { ...s.a.give, ammo: { ...s.a.give.ammo } } }, b: { ...s.b, give: { ...s.b.give, ammo: { ...s.b.give.ammo } } }, ...extra };
  }

  private broadcast(s: Session): void {
    this.hooks.send(s.a.pid, this.view(s));
    this.hooks.send(s.b.pid, this.view(s));
  }

  private close(s: Session, reason: string): void {
    s.status = 'closed';
    this.hooks.send(s.a.pid, this.view(s, { reason }));
    this.hooks.send(s.b.pid, this.view(s, { reason }));
    this.sessions.delete(s.id);
  }

  /** 切れた・地下から出た人の取引は取り消し */
  drop(pid: string, reason = '相手が地下を出たので、取引は取り消しになりました'): void {
    const s = this.of(pid);
    if (s) this.close(s, reason);
  }

  async op(pid: string, op: UgTradeOp): Promise<{ ok: boolean; reason?: string }> {
    if (op.k === 'ask') {
      if (op.to === pid) return { ok: false, reason: '自分とは取引できません' };
      if (this.of(pid)) return { ok: false, reason: 'ほかの取引の途中です' };
      if (this.of(op.to)) return { ok: false, reason: '相手はほかの取引の途中です' };
      const me = this.hooks.member(pid);
      const you = this.hooks.member(op.to);
      if (!me || !you) return { ok: false, reason: '相手が見つかりません' };
      if (Math.hypot(me.x - you.x, me.z - you.z) > 3.5) return { ok: false, reason: '相手に近づいてください' };
      const s: Session = { id: `tr${Date.now().toString(36)}${(++seq).toString(36)}`, status: 'asking', a: { pid, name: me.name, give: { ...EMPTY_GIVE, ammo: {} }, approved: false }, b: { pid: op.to, name: you.name, give: { ...EMPTY_GIVE, ammo: {} }, approved: false }, busy: false };
      this.sessions.set(s.id, s);
      this.broadcast(s);
      return { ok: true };
    }
    const s = this.sessions.get(op.id);
    if (!s || (s.a.pid !== pid && s.b.pid !== pid)) return { ok: false, reason: '取引が見つかりません' };
    const side = s.a.pid === pid ? s.a : s.b;
    switch (op.k) {
      case 'answer':
        if (s.status !== 'asking' || side !== s.b) return { ok: false, reason: '答えられません' };
        if (!op.accept) {
          this.close(s, `${s.b.name}は取引を断りました`);
          return { ok: true };
        }
        s.status = 'open';
        this.broadcast(s);
        return { ok: true };
      case 'offer': {
        if (s.status !== 'open' || s.busy) return { ok: false, reason: '今は変えられません' };
        const bad = giveShapeProblem(op.give);
        if (bad) return { ok: false, reason: bad };
        side.give = { money: op.give.money, weapons: [...op.give.weapons], ammo: { ...op.give.ammo }, bombs: op.give.bombs };
        // 中身が変わったら承認はやり直し
        s.a.approved = false;
        s.b.approved = false;
        this.broadcast(s);
        return { ok: true };
      }
      case 'approve': {
        if (s.status !== 'open' || s.busy) return { ok: false, reason: '今は承認できません' };
        side.approved = true;
        this.broadcast(s);
        if (!(s.a.approved && s.b.approved)) return { ok: true };
        s.busy = true;
        const r = await this.hooks.execute(s.a.pid, s.a.give, s.b.pid, s.b.give, s.id);
        s.busy = false;
        if (!r.ok) {
          s.a.approved = false;
          s.b.approved = false;
          this.hooks.send(s.a.pid, this.view(s, { reason: `成立しませんでした: ${r.reason}` }));
          this.hooks.send(s.b.pid, this.view(s, { reason: `成立しませんでした: ${r.reason}` }));
          return { ok: true };
        }
        s.status = 'done';
        this.hooks.send(s.a.pid, this.view(s, { money: r.a.money, armory: r.a.armory }));
        this.hooks.send(s.b.pid, this.view(s, { money: r.b.money, armory: r.b.armory }));
        this.sessions.delete(s.id);
        return { ok: true };
      }
      case 'cancel':
        if (s.busy) return { ok: false, reason: '成立の途中です' };
        this.close(s, `${side.name}が取引をやめました`);
        return { ok: true };
    }
  }
}
