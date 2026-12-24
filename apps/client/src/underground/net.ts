// 地下（地下の計画 2026-12-01）の通信: 地下の Durable Object との WebSocket。
// 位置は動いているときだけ 4Hz で送る。切れたら知らせる（地下ではつなぎ直さず、地上に戻す）

import { type BarAsk, UG_HEARTBEAT_MS, UG_POS_INTERVAL, UG_PROTOCOL, type BarOp, type CsPeriod, type IntelOp, type SabotageOp, type UgClientMsg, type UgGateId, type UgGesture, type UgServerMsg, type UgTableOp, type UgTradeOp } from '@jiro/core';

export interface UgHandlers {
  onMessage(m: UgServerMsg): void;
  /** 切れた（自分で出たときも）。bye を受けていればその理由 */
  onClosed(reason: string | null): void;
}

export class UgConnection {
  private ws: WebSocket | null = null;
  private posAcc = 0;
  private lastSent: { x: number; z: number; yaw: number; mv: boolean } | null = null;
  private byeText: string | null = null;
  private done = false;
  private hb: number | null = null;

  constructor(
    private url: string,
    private h: UgHandlers,
  ) {}

  open(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.finish('地下につながりませんでした');
      return;
    }
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.send({ t: 'hello', v: UG_PROTOCOL });
      // 動いていなくても生きていることを知らせる（届かないと、地下のサーバーは通信が途切れたものとして出す）
      this.hb = window.setInterval(() => this.send({ t: 'hb' }), UG_HEARTBEAT_MS);
    });
    ws.addEventListener('message', (ev) => {
      let m: UgServerMsg;
      try {
        m = JSON.parse(String(ev.data)) as UgServerMsg;
      } catch {
        return;
      }
      if (m.t === 'bye') this.byeText = m.message;
      this.h.onMessage(m);
    });
    ws.addEventListener('close', () => this.finish(this.byeText));
    ws.addEventListener('error', () => {
      // close が続いて来る
    });
  }

  private finish(reason: string | null): void {
    if (this.hb !== null) window.clearInterval(this.hb);
    this.hb = null;
    if (this.done) return;
    this.done = true;
    this.h.onClosed(reason);
  }

  private send(m: UgClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** 毎フレーム呼ぶ。動いているときだけ 4Hz で位置を送る（止まったら 1 回だけ送る） */
  updatePos(dt: number, x: number, z: number, yaw: number, moving: boolean): void {
    this.posAcc += dt;
    if (this.posAcc < UG_POS_INTERVAL) return;
    const l = this.lastSent;
    const changed = !l || Math.abs(l.x - x) > 0.01 || Math.abs(l.z - z) > 0.01 || Math.abs(l.yaw - yaw) > 0.05 || l.mv !== moving;
    if (!changed) return;
    this.posAcc = 0;
    const p = { x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, yaw: Math.round(yaw * 100) / 100, mv: moving };
    this.lastSent = p;
    this.send({ t: 'pos', ...p });
  }

  /** サーバーに戻された位置を、次に送るときの基準にする */
  corrected(x: number, z: number): void {
    this.lastSent = { x, z, yaw: this.lastSent?.yaw ?? 0, mv: false };
  }

  /** 闇取引所で買う（rid は送り直しても一度だけ買う鍵） */
  buy(rid: string, item: string, qty: number): void {
    this.send({ t: 'buy', rid, item, qty });
  }

  /** ゲーム台の操作 */
  table(rid: string, table: string, op: UgTableOp): void {
    this.send({ t: 'table', rid, table, op });
  }

  /** プレイヤー間取引の操作 */
  trade(rid: string, op: UgTradeOp): void {
    this.send({ t: 'trade', rid, op });
  }

  /** 階を移る扉（隠しエレベーター・VIP の扉）。pay: VIP の今日の入場料を払ってよい */
  gate(rid: string, gate: UgGateId, pay: boolean): void {
    this.send({ t: 'gate', rid, gate, ...(pay ? { pay: true } : {}) });
  }

  /** ☰ メニュー: 収支のランキング（今週・先週・生涯。この地下・全国 G10）・自分の収支と履歴（統合カジノ G2） */
  menu(q: 'rank' | 'nrank' | 'me' | 'wins' | 'sphist' | 'nzhist', period: CsPeriod = 'week'): void {
    this.send(q === 'rank' || q === 'nrank' ? { t: 'menu', q, period } : { t: 'menu', q });
  }

  /** バーの作品（自分のインベントリ・展示・順位） */
  barAsk(v: BarAsk): void {
    this.send({ t: 'menu', q: 'bar', v });
  }

  /** ニム零式: 終わったラウンドのシャッフルの検証のデータ */
  nimProof(table: string, round: number): void {
    this.send({ t: 'menu', q: 'nzproof', table, round });
  }

  gesture(g: UgGesture): void {
    this.send({ t: 'gesture', g });
  }

  /** VIP の探偵への依頼（統合修正 v2.0 VIP-001〜003。rid は送り直しても一度だけ払う鍵） */
  intel(rid: string, op: IntelOp): void {
    this.send({ t: 'intel', rid, op });
  }

  /** VIP の緑色の魔人への依頼（統合修正 v2.0 VIP-005・006。rid は送り直しても一度だけ払う鍵） */
  sabotage(rid: string, op: SabotageOp): void {
    this.send({ t: 'sabotage', rid, op });
  }

  /** 地下のバー（2026-12-24）: おまかせ注文・飲む・グラスを置く。rid は送り直しても一度だけ払う鍵 */
  bar(rid: string, op: BarOp): void {
    this.send({ t: 'bar', rid, op });
  }

  /** VIP のラウンジの席に座る（seat = -1 で立つ。統合カジノ G9） */
  lounge(rid: string, seat: number): void {
    this.send({ t: 'lounge', rid, seat });
  }

  leave(): void {
    this.send({ t: 'leave' });
    const ws = this.ws;
    // 送り終えてから閉じる
    setTimeout(() => {
      try {
        ws?.close(1000, 'leave');
      } catch {
        // もう閉じている
      }
    }, 150);
  }

  close(): void {
    this.done = true;
    if (this.hb !== null) window.clearInterval(this.hb);
    this.hb = null;
    try {
      this.ws?.close(1000, 'close');
    } catch {
      // もう閉じている
    }
  }
}
