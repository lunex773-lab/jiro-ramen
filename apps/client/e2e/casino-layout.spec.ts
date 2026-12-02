// 地下のカジノの台の画面（オーナーの指示 2026-12-02: かぶっているところがないように）: 6 人のポーカー（長い名前・チップ・吹き出し・
// 自分の番・ショーダウン）とブラックジャック（スプリット・結果）を偽の様子で描き、文字・カード・ボタンどうしが重ならないこと、
// 安全な範囲（切り欠き・ホームバー）からはみ出さないことを確かめる。名前の札に重ねている頭文字の丸は数えない
import { expect, test } from './fixtures';

/* eslint-disable @typescript-eslint/no-explicit-any */
const long = ['子宮規模でパイパン亭', '復活のセックス・ピストルズ', 'ちんちん亭痒痒', '食欲マシマシ亭', 'ラーメン二郎風の店・本店', 'とても長い名前の会社株式会社'];

function heView(kind: string): any {
  const seats = [0, 1, 2, 3, 4, 5].map((i) => ({
    pid: i === 0 ? 'me' : `p${i}`,
    name: long[i],
    stack: [94_000, 98_000, 100_000, 200_000, 1_234_567, 55_000][i],
    inHand: true,
    folded: i === 4 && kind !== 'showdown',
    allIn: i === 5,
    bet: kind === 'showdown' ? 0 : [4000, 4000, 0, 2000, 0, 55_000][i],
    committed: 8000,
    hole: i === 0 || kind === 'showdown' ? [12 + i, 25 + i] : [null, null],
    away: i === 3,
    leaving: i === 2,
    won: kind === 'showdown' && i === 1 ? 128_000 : 0,
    handName: kind === 'showdown' ? 'フルハウス' : null,
    act: kind === 'showdown' ? null : ['bet', 'call', 'check', 'raise', 'fold', 'allin'][i],
    blind: i === 1 ? 'sb' : i === 2 ? 'bb' : null,
  }));
  return {
    id: 'pk1', game: 'holdem', sb: 1000, bb: 2000, minBuyIn: 40_000,
    phase: kind === 'showdown' ? 'showdown' : 'flop',
    deadline: Date.now() + 25_000,
    board: kind === 'showdown' ? [9, 22, 35, 48, 3] : [9, 22, 35],
    pot: 128_000, button: 5, toAct: kind === 'myturn' ? 0 : 1, currentBet: 4000,
    seats,
    options: kind === 'myturn' ? { canCheck: false, toCall: 2000, canRaise: true, minTo: 8000, maxTo: 40_000 } : null,
    log: kind === 'showdown' ? ['復活のセックス・ピストルズ: 128,000 円分のチップを取った（フルハウス）'] : [],
    hand: 3,
    myHand: kind === 'showdown' ? null : 'ワンペア',
  };
}

function bjView(kind: string): any {
  const hand = (cards: number[], bet: number, total: number, extra: Record<string, unknown> = {}) => ({ cards, bet, total, soft: false, doubled: false, done: false, result: null, payout: 0, ...extra });
  const seats = [
    { pid: 'p1', name: long[1], bet: 10_000, insurance: 5000, insured: true, away: false, leaving: false, hands: [hand([9, 22], 10_000, 20, kind === 'settle' ? { result: 'win', payout: 20_000 } : {})] },
    { pid: 'me', name: long[0], bet: 10_000, insurance: 0, insured: true, away: false, leaving: false, hands: [hand([8, 21, 3], 10_000, 21, kind === 'settle' ? { result: 'blackjack', payout: 25_000 } : {}), hand([8, 4], 10_000, 15, kind === 'settle' ? { result: 'bust', payout: 0, doubled: true } : { doubled: true }), hand([8, 12], 10_000, 19, kind === 'settle' ? { result: 'push', payout: 10_000 } : {})] },
    { pid: 'p3', name: long[3], bet: 1_000_000, insurance: 0, insured: true, away: true, leaving: true, hands: [hand([0, 12], 1_000_000, 21, kind === 'settle' ? { result: 'blackjack', payout: 2_500_000 } : {})] },
    { pid: 'p4', name: long[5], bet: 10_000, insurance: 0, insured: true, away: false, leaving: false, hands: [hand([5, 6, 7, 2], 10_000, 26, kind === 'settle' ? { result: 'bust' } : {})] },
  ];
  return {
    id: 'bj2', game: 'blackjack', minBet: 10_000,
    phase: kind === 'settle' ? 'settle' : kind === 'betting' ? 'betting' : 'playing',
    deadline: Date.now() + 25_000,
    dealer: kind === 'settle' ? [11, 6, 2] : [11, null],
    dealerTotal: kind === 'settle' ? 20 : 10,
    turn: kind === 'myturn' ? { seat: 1, hand: 1 } : kind === 'playing' ? { seat: 0, hand: 0 } : null,
    seats: kind === 'betting' ? seats.map((s, i) => ({ ...s, bet: i === 0 ? 10_000 : 0, hands: [] })) : seats,
    log: kind === 'settle' ? ['子宮規模でパイパン亭: ブラックジャック ¥25,000', '復活のセックス・ピストルズ: 勝ち ¥20,000', 'とても長い名前の会社株式会社: バースト'] : [],
    round: 4,
  };
}


const SCENES: [string, 'poker' | 'bj', () => any][] = [
  ['ポーカー フロップ', 'poker', () => heView('flop')],
  ['ポーカー 自分の番', 'poker', () => heView('myturn')],
  ['ポーカー ショーダウン', 'poker', () => heView('showdown')],
  ['ブラックジャック プレイ中', 'bj', () => bjView('playing')],
  ['ブラックジャック 自分の番（スプリット）', 'bj', () => bjView('myturn')],
  ['ブラックジャック 賭け', 'bj', () => bjView('betting')],
  ['ブラックジャック 精算', 'bj', () => bjView('settle')],
];

for (const [label, kind, make] of SCENES) {
  test(`カジノの画面が重ならない: ${label}`, async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.app');
    const view = make();
    const overlaps = await page.evaluate(async ({ kind, view }: { kind: string; view: any }) => {
      document.querySelectorAll('.cas').forEach((e) => e.remove());
      const app = document.querySelector('.app')!;
      const holder = document.createElement('div');
      holder.className = 'ug-ui';
      app.appendChild(holder);
      const ops = { act() {}, add() {}, leave() {}, bet() {}, money: () => 1_542_007 };
      let ui: any;
      if (kind === 'poker') {
        const { PokerUi } = await import(/* @vite-ignore */ '/src/underground/poker-ui.ts' as string);
        ui = new PokerUi('me', ops);
      } else {
        const { BlackjackUi } = await import(/* @vite-ignore */ '/src/underground/blackjack-ui.ts' as string);
        ui = new BlackjackUi('me', ops);
      }
      holder.appendChild(ui.el);
      ui.update(view);
      await new Promise((r) => setTimeout(r, 200));
      // 重なりを調べる: 見える部品（文字・カード・ボタン・チップ・印）どうしの箱が重なるもの
      const sel = '.pc, .cas-chip, .pk-act, .pk-plate, .cas-av, .pk-d, .pk-blind, .pk-handname, .pk-won, .cas-btn, .cas-coin, .pk-pre, .cas-info, .cas-money, .bjx-res, .cas-total, .bjx-plate, .bjx-pay, .bjx-tag, .pk-pot, .pk-empty, .bjx-ring, .cas-bar, .pk-size, .cas-amount, .pk-slider, .cas-bar-label, .cas-log';
      const els = [...(ui.el as HTMLElement).querySelectorAll<HTMLElement>(sel)].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const inside = (a: Element, b: Element) => a.contains(b) || b.contains(a);
      // 同じ席・同じ手のカードどうしの重なり（扇形に重ねている）は数えない
      const sameGroup = (a: Element, b: Element) => (a.classList.contains('pc') && b.classList.contains('pc') && a.parentElement === b.parentElement);
      const res: string[] = [];
      const name = (e: Element) => {
        const seat = e.closest('[data-he-seat],[data-bj-seat]');
        return `${e.className.split(' ')[0]}${seat ? `@${seat.getAttribute('data-he-seat') ?? seat.getAttribute('data-bj-seat')}` : ''}:${(e.textContent || '').slice(0, 12)}`;
      };
      for (let i = 0; i < els.length; i++) {
        for (let j = i + 1; j < els.length; j++) {
          const a = els[i]!, b = els[j]!;
          if (inside(a, b) || sameGroup(a, b)) continue;
          const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ox > 2 && oy > 2) res.push(`${name(a)} × ${name(b)} (${Math.round(ox)}×${Math.round(oy)})`);
        }
      }
      // 安全な範囲の外にはみ出した部品
      const cs = getComputedStyle(document.querySelector('.app')!);
      const sal = parseFloat(cs.getPropertyValue('--sal')) || 0, sar = parseFloat(cs.getPropertyValue('--sar')) || 0, sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
      const W = innerWidth, H = innerHeight;
      for (const e of els) {
        const r = e.getBoundingClientRect();
        if (r.left < sal - 1 || r.right > W - sar + 1 || r.bottom > H - sab + 1 || r.top < 0) res.push(`OUT ${name(e)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
      }
      return res;
    }, { kind, view });
    // 頭文字の丸は名前の札の左の端に重ねている（わざと）
    const real = overlaps.filter((o) => !/^cas-av@\d+:.* × (pk-plate|bjx-plate)@/.test(o));
    expect(real, real.join('\n')).toEqual([]);
  });
}
