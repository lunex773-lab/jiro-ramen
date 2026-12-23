// 地下のカジノの台の画面（オーナーの指示 2026-12-02: かぶっているところがないように）: 6 人のポーカー（長い名前・チップ・吹き出し・
// 自分の番・ショーダウン）とブラックジャック（スプリット・結果）を偽の様子で描き、文字・カード・ボタンどうしが重ならないこと、
// 安全な範囲（切り欠き・ホームバー）からはみ出さないことを確かめる。名前の札に重ねている頭文字の丸は数えない。
// 麻雀（オーナーの指示 2026-12-02: 写真の形の画面）も、打牌・鳴き・和了・順位・流局・終局・待ちの画面で同じように確かめる
// スロット（オーナーの指示 2026-12-02）も、通常・JIRO! ランプ・ボーナス・ジャックポットの画面で確かめる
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

// 自分の席は分けた 2 手（2026-12-15 からスプリットは 1 回だけ。前は 3 手で試していた）
function bjView(kind: string): any {
  const hand = (cards: number[], bet: number, total: number, extra: Record<string, unknown> = {}) => ({ cards, bet, total, soft: false, doubled: false, done: false, result: null, payout: 0, ...extra });
  const seats = [
    { pid: 'p1', name: long[1], bet: 10_000, insurance: 5000, insured: true, away: false, leaving: false, hands: [hand([9, 22], 10_000, 20, kind === 'settle' ? { result: 'win', payout: 20_000 } : {})] },
    { pid: 'me', name: long[0], bet: 10_000, insurance: 0, insured: true, away: false, leaving: false, hands: [hand([8, 21, 3], 10_000, 21, kind === 'settle' ? { result: 'blackjack', payout: 25_000 } : {}), hand([8, 4], 10_000, 15, kind === 'settle' ? { result: 'bust', payout: 0, doubled: true } : { doubled: true })] },
    { pid: 'p3', name: long[3], bet: 1_000_000, insurance: 0, insured: true, away: true, leaving: true, hands: [hand([0, 12], 1_000_000, 21, kind === 'settle' ? { result: 'blackjack', payout: 2_500_000 } : {})] },
    { pid: 'p4', name: long[5], bet: 10_000, insurance: 0, insured: true, away: false, leaving: false, hands: [hand([5, 6, 7, 2], 10_000, 26, kind === 'settle' ? { result: 'bust' } : {})] },
  ];
  return {
    id: 'bj2', game: 'blackjack', minBet: 10_000,
    phase: kind === 'settle' ? 'settle' : kind === 'betting' ? 'betting' : kind === 'dealer' ? 'dealer' : 'playing',
    deadline: Date.now() + 25_000,
    // ディーラーの番: 1 枚ずつ引いて 5 枚・バースト（2026-12-09）
    dealer: kind === 'settle' ? [11, 6, 2] : kind === 'dealer' ? [1, 2, 3, 4, 12] : [11, null],
    dealerTotal: kind === 'settle' ? 20 : kind === 'dealer' ? 24 : 10,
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
  ['ブラックジャック ディーラーの番', 'bj', () => bjView('dealer')],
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

/** 麻雀の偽の様子（長い名前・長い河・鳴き・リーチ） */
function mjView(kind: string): any {
  const T = (k: number, n = 0) => k * 4 + n;
  const names = long.slice(0, 4);
  const now = Date.now();
  const river = (start: number, n: number) => Array.from({ length: n }, (_, i) => ({ tile: T((start + i * 5) % 34, i % 4), riichi: i === 7, called: i === 3 }));
  const seats = names.map((name, i) => ({
    pid: i === 0 ? 'me' : `p${i}`,
    name,
    points: [16_900, 30_200, 27_900, 25_000][i],
    wind: 27 + ((i + 3) % 4),
    handCount: i === 1 ? 10 : 13,
    hand: null,
    melds: i === 1 ? [{ type: 'pon', kind: 31, tiles: [T(31, 0), T(31, 1), T(31, 2)], from: 2, called: T(31, 1) }] : [],
    river: river(i * 3, [22, 15, 24, 21][i]!),
    riichi: i === 2,
    away: i === 3,
    leaving: false,
  }));
  const myHand = [T(6), T(9), T(10), T(11, 1), T(12, 1), T(13, 0), T(19), T(20), T(21), T(29), T(32), T(32, 1), T(32, 2)];
  const base = {
    id: 'mj1', game: 'mahjong', length: 'tonpu', rate: 1000, deposit: 100_000,
    phase: 'turn', deadline: now + 18_000, round: 0, hand: 1, honba: 1, riichiSticks: 1, dealer: 1, turn: 0, wallLeft: 42,
    doraIndicators: [T(14, 2)], seats, myHand, drawn: T(24, 3),
    turnOptions: { tsumo: false, riichi: [T(29)], ankan: [], kakan: [], kyuushu: false, discardable: [...myHand, T(24, 3)] },
    callOption: null, pendingTile: null, result: null, final: null, log: [], extended: false,
  };
  if (kind === 'call') return { ...base, phase: 'call', turn: 3, drawn: null, turnOptions: null, callOption: { ron: true, pon: true, kan: false, chi: [[T(10), T(11, 1)], [T(11, 1), T(12, 1)]] }, pendingTile: T(12, 2) };
  if (kind === 'win' || kind === 'rank') {
    const result = {
      kind: 'win', reason: null, tenpai: [], deltas: [-2900, 0, 3900, 0],
      winners: [{ seat: 2, tsumo: false, from: 0, points: 3900, winTile: T(4, 0), hand: [T(2), T(3), T(4, 0), T(5), T(6), T(7), T(18), T(19), T(20), T(23), T(24), T(25), T(1), T(1, 1)], melds: [], result: { yaku: [{ name: '立直', han: 1 }, { name: '断幺九', han: 1 }, { name: '赤ドラ', han: 1 }, { name: 'ドラ', han: 2 }, { name: '一発', han: 1 }], han: 6, fu: 30, yakuman: 0, base: 3000, limit: '跳満' } }],
      doraIndicators: [T(14, 2)], uraIndicators: [T(8, 1)],
    };
    // 順位の画面は結果の締め切りの 4 秒前から
    return { ...base, phase: 'result', deadline: now + (kind === 'rank' ? 3000 : 9000), turnOptions: null, drawn: null, result };
  }
  if (kind === 'draw') {
    const s2 = seats.map((x, i) => (i === 1 || i === 2 ? { ...x, hand: [T(2), T(3), T(4, 1), T(5), T(6), T(7), T(18), T(19), T(20), T(23), T(24), T(1), T(1, 1)] } : x));
    return { ...base, seats: s2, phase: 'result', deadline: now + 9000, turnOptions: null, drawn: null, result: { kind: 'draw', reason: '荒牌流局', tenpai: [1, 2], deltas: [-1500, 1500, 1500, -1500], winners: [], doraIndicators: [T(14, 2)], uraIndicators: [] } };
  }
  if (kind === 'final') {
    return {
      ...base, phase: 'waiting', seats: [null, null, null, null], turnOptions: null, drawn: null, myHand: null,
      final: [
        { seat: 1, pid: 'p1', name: names[1], points: 42_000, rank: 1, score: 52, yen: 52_000 },
        { seat: 0, pid: 'me', name: names[0], points: 30_200, rank: 2, score: 10.2, yen: 10_200 },
        { seat: 2, pid: 'p2', name: names[2], points: 18_000, rank: 3, score: -22, yen: -22_000 },
        { seat: 3, pid: 'p3', name: names[3], points: 9800, rank: 4, score: -40.2, yen: -40_200 },
      ],
      log: names.map((n, i) => `精算 ${n}: ${['+¥52,000', '+¥10,200', '−¥22,000', '−¥40,200'][i]}`),
    };
  }
  if (kind === 'wait') return { ...base, phase: 'waiting', seats: [{ ...seats[0], river: [] }, { ...seats[1], river: [], melds: [] }, null, null], turnOptions: null, drawn: null, myHand: null };
  return base;
}

const MJ_SCENES: [string, string][] = [
  ['麻雀 自分の番', 'turn'],
  ['麻雀 鳴き（ロン・ポン・チー）', 'call'],
  ['麻雀 和了', 'win'],
  ['麻雀 順位', 'rank'],
  ['麻雀 流局', 'draw'],
  ['麻雀 終局', 'final'],
  ['麻雀 待ち', 'wait'],
];

for (const [label, kind] of MJ_SCENES) {
  test(`カジノの画面が重ならない: ${label}`, async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.app');
    const view = mjView(kind);
    const overlaps = await page.evaluate(async ({ view }: { view: any }) => {
      document.querySelectorAll('.cas').forEach((e) => e.remove());
      const app = document.querySelector('.app')!;
      const holder = document.createElement('div');
      holder.className = 'ug-ui';
      app.appendChild(holder);
      const { MahjongUi } = await import(/* @vite-ignore */ '/src/underground/mahjong-ui.ts' as string);
      const ui = new MahjongUi('me', { act() {}, sit() {}, leave() {}, close() {}, money: () => 1_542_007 });
      holder.appendChild(ui.el);
      ui.update(view);
      ui.tick();
      await new Promise((r) => setTimeout(r, 200));
      // 滑り込む・弾む動きが終わってから測る（重い機械では 200ミリ秒では終わらない。ずっと続く動きは待たない）
      await Promise.all(
        (ui.el as HTMLElement)
          .getAnimations({ subtree: true })
          .filter((x) => Number.isFinite(Number(x.effect?.getComputedTiming().endTime)))
          .map((x) => x.finished.catch(() => null)),
      );
      const sel =
        '.mjx-riv-row, .mjx-pl-top, .mjx-dora, .mjx-auto, .mjx-acts, .mjx-hand, .cas-right, .mjx-hid-top, .mjx-pl-melds, .mjx-riichi, .mjx-cp, .mjx-hid, .mjx-wait, .mjx-res-who, .mjx-res-hand, .mjx-res-dora, .mjx-res-yaku, .mjx-res-pts, .mjx-ok, .mjx-rank-pl, .mjx-rank-round, .mjx-final-row, .mjx-settle, .mjx-final-btns, .mjx-res-title, .mjx-res-tenpai, .mjx-deltas';
      // 結果・順位・終局の画面が出ているときは、その中だけを調べる（下の卓は隠れている）
      const overlay = (ui.el as HTMLElement).querySelector('.mjx-res, .mjx-rank, .mjx-final');
      const root = overlay ?? (ui.el as HTMLElement);
      const els = [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (overlay || !e.closest('.mjx-res, .mjx-rank, .mjx-final'));
      });
      // 同じ河の段どうしは、卓を傾けているので箱が少し重なって見える（実際は重ならない）
      const sameRiver = (a: Element, b: Element) => a.classList.contains('mjx-riv-row') && b.classList.contains('mjx-riv-row') && a.parentElement === b.parentElement;
      const name = (e: Element) => `${e.className.split(' ').slice(0, 2).join('.')}:${(e.textContent || '').slice(0, 10)}`;
      const res: string[] = [];
      for (let i = 0; i < els.length; i++) {
        for (let j = i + 1; j < els.length; j++) {
          const a = els[i]!, b = els[j]!;
          if (a.contains(b) || b.contains(a) || sameRiver(a, b)) continue;
          const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ox > 2 && oy > 2) res.push(`${name(a)} × ${name(b)} (${Math.round(ox)}×${Math.round(oy)})`);
        }
      }
      const cs = getComputedStyle(document.querySelector('.app')!);
      const sal = parseFloat(cs.getPropertyValue('--sal')) || 0, sar = parseFloat(cs.getPropertyValue('--sar')) || 0, sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
      for (const e of els) {
        if (e.closest('.mjx-stage')) continue;
        const r = e.getBoundingClientRect();
        if (r.left < sal - 1 || r.right > innerWidth - sar + 1 || r.bottom > innerHeight - sab + 1 || r.top < -1) res.push(`OUT ${name(e)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
      }
      return res;
    }, { view });
    expect(overlaps, overlaps.join('\n')).toEqual([]);
  });
}

/** スロットの偽の様子（長い名前・データカウンター・履歴・ランプ・ボーナス） */
function slotView(kind: string): any {
  const data = (games: number) => ({ block: 82000, games, big: 3, reg: 2, since: 128, hist: [{ kind: 'big', g: 312 }, { kind: 'reg', g: 88 }, { kind: 'big', g: 45 }, { kind: 'reg', g: 501 }, { kind: 'big', g: 210 }, { kind: 'reg', g: 1234 }] });
  return {
    id: 'sl7', game: 'slot', model: 'high_roller', phase: kind === 'bonus' ? 'bonus' : 'idle', name: 'HIGH ROLLER', bet: 50, bigCap: 9000, regCap: 2000, note: '',
    seat: { pid: 'me', name: long[5], credits: 1_234_567, away: false },
    lamp: kind === 'lamp', bonus: kind === 'bonus' ? { kind: 'big', cap: 27000, paid: 12600, games: 18, mult: 3 } : null, replay: false,
    // 統合修正 v2.0 PHASE 3: 1〜3BET・最近のゲーム（長い数字）
    replayMult: 1, mults: [1, 2, 3],
    log: Array.from({ length: 10 }, (_, i) => ({ at: i, m: 1 + (i % 3), b: i === 3 ? 0 : 50 * (1 + (i % 3)), p: [0, 390, 0, 0, 105, 0, 705, 0, 0, 27000][i]!, k: [null, 'bell', null, 'replay', 'cherry', null, 'melon', 'big', null, 'bell'][i], l: [0, 1, 0, 6, 1, 0, 4, 7, 0, 2][i]!, ...(i === 9 ? { bn: 'big' } : {}), ...(i === 8 ? { j: 1_234_567 } : {}) })),
    spin: null, reels: [0, 5, 12], lastPay: 130, lastLever: 0,
    cur: data(12345), prev: kind === 'prev' ? data(800) : null, jp: { coins: 1_234_567, last: null },
  };
}

for (const [label, kind] of [
  ['スロット 通常', 'idle'],
  ['スロット JIRO! ランプ', 'lamp'],
  ['スロット BIG ボーナス', 'bonus'],
  ['スロット ジャックポット', 'jp'],
  ['スロット 最近のゲーム', 'log'],
] as const) {
  test(`カジノの画面が重ならない: ${label}`, async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.app');
    const overlaps = await page.evaluate(
      async ({ view, kind }: { view: any; kind: string }) => {
        document.querySelectorAll('.cas').forEach((e) => e.remove());
        const app = document.querySelector('.app')!;
        const holder = document.createElement('div');
        holder.className = 'ug-ui';
        app.appendChild(holder);
        const { SlotUi } = await import(/* @vite-ignore */ '/src/underground/slot-ui.ts' as string);
        const { SlotSound } = await import(/* @vite-ignore */ '/src/underground/slot-sound.ts' as string);
        const ui = new SlotUi('me', { spin: async () => true, stop() {}, buy() {}, leave() {}, money: () => 1_542_007 }, new SlotSound(() => false, () => 0));
        holder.appendChild(ui.el);
        ui.update(view);
        ui.tick();
        if (kind === 'jp') ui.jackpot(54_321);
        if (kind === 'log') (ui.el as HTMLElement).querySelector<HTMLElement>('[data-slot-tab="log"]')!.click();
        await new Promise((r) => setTimeout(r, 200));
        const sel = '.slx-left, .slx-machine, .slx-right, .slx-topbar > *, .slx-bet, .slx-mults, .slx-betinfo, .slx-lever, .slx-stop, .slx-lamp, .slx-disp, .slx-lcd, .slx-window, .slx-data, .slx-buy, .cas-right, .slx-jp-box';
        const els = [...(ui.el as HTMLElement).querySelectorAll<HTMLElement>(sel)].filter((e) => {
          const r = e.getBoundingClientRect();
          // ジャックポットの画面が出ているときは、その下の台は数えない（重ねて出す）
          return r.width > 0 && r.height > 0 && (kind !== 'jp' || !!e.closest('.slx-jp'));
        });
        const name = (e: Element) => `${e.className.split(' ')[0]}:${(e.textContent || '').slice(0, 10)}`;
        const res: string[] = [];
        for (let i = 0; i < els.length; i++) {
          for (let j = i + 1; j < els.length; j++) {
            const a = els[i]!, b = els[j]!;
            if (a.contains(b) || b.contains(a)) continue;
            const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
            const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
            const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
            if (ox > 2 && oy > 2) res.push(`${name(a)} × ${name(b)} (${Math.round(ox)}×${Math.round(oy)})`);
          }
        }
        const cs = getComputedStyle(document.querySelector('.app')!);
        const sal = parseFloat(cs.getPropertyValue('--sal')) || 0, sar = parseFloat(cs.getPropertyValue('--sar')) || 0, sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
        for (const e of els) {
          const r = e.getBoundingClientRect();
          if (r.left < sal - 1 || r.right > innerWidth - sar + 1 || r.bottom > innerHeight - sab + 1 || r.top < -1) res.push(`OUT ${name(e)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
        }
        ui.dispose();
        return res;
      },
      { view: slotView(kind), kind },
    );
    expect(overlaps, overlaps.join('\n')).toEqual([]);
  });
}

/** チンチロの偽の様子（オーナーの指示 2026-12-08。長い名前・目なしの振り直し・ゾロ目・ヒフミ・ションベン・精算・ツケ。2026-12-09 から子が先・親が最後） */
function chView(kind: string): any {
  const now = Date.now();
  const hand = (k: string, n = 0) => ({ kind: k, n });
  const th = (dice: number[], k: string, n: number, seq: number, out = -1) => ({ dice, out, hand: hand(k, n), seq });
  const seat = (pid: string, name: string, o: any = {}) => ({ pid, name, bet: 0, deposit: 0, throws: [], hand: null, result: null, mult: 0, net: 0, fee: 0, tsuke: 0, away: false, leaving: false, ...o });
  const base = { id: 'ch2', game: 'chinchiro', minBet: 10000, phase: 'betting', deadline: now + 15000, rollingUntil: 0, dealer: { throws: [], hand: null }, turn: null, seats: [null, null, null, null], log: [], round: 3 };
  // 親は子が全員振ったあと（seq が最後）
  const dealer = { throws: [th([4, 4, 2], 'me', 2, 8)], hand: hand('me', 2) };
  if (kind === 'betting') return { ...base, seats: [seat('a', long[1]!, { bet: 20000, deposit: 20000 }), seat('me', long[0]!), null, seat('c', long[5]!, { away: true, leaving: true })] };
  if (kind === 'myturn')
    return {
      ...base,
      phase: 'players',
      round: 4,
      turn: 1,
      seats: [seat('a', long[1]!, { bet: 20000, deposit: 20000, throws: [th([1, 2, 5], 'menashi', 0, 2), th([6, 6, 3], 'me', 3, 3)], hand: hand('me', 3) }), seat('me', long[0]!, { bet: 10000, deposit: 10000, throws: [th([1, 3, 6], 'menashi', 0, 4)] }), seat('b', long[3]!, { bet: 10000, deposit: 10000 }), seat('c', long[5]!, { bet: 50000, deposit: 50000 })],
    };
  return {
    ...base,
    phase: 'settle',
    round: 4,
    deadline: now + 5000,
    dealer,
    seats: [
      seat('a', long[1]!, { bet: 20000, deposit: 20000, throws: [th([6, 6, 3], 'me', 3, 3)], hand: hand('me', 3), result: 'win', mult: 1, net: 19000, fee: 1000 }),
      seat('me', long[0]!, { bet: 10000, deposit: 10000, throws: [th([1, 3, 6], 'menashi', 0, 4), th([2, 2, 2], 'zorome', 2, 5)], hand: hand('zorome', 2), result: 'win', mult: 3, net: 28500, fee: 1500 }),
      seat('b', long[3]!, { bet: 1_000_000, deposit: 1_000_000, throws: [th([1, 2, 3], 'hifumi', 0, 6)], hand: hand('hifumi'), result: 'lose', mult: 2, net: -2_000_000, tsuke: 750_000 }),
      seat('c', long[5]!, { bet: 50000, deposit: 50000, throws: [th([5, 1, 2], 'shonben', 0, 7, 1)], hand: hand('shonben'), result: 'lose', mult: 1, net: -50000 }),
    ],
    log: ['親 2の目', `${long[1]} 3の目 勝ち +¥19,000`, `${long[0]} ゾロ目 3倍 +¥28,500`, `${long[3]} ヒフミ −¥2,000,000`, `${long[5]} ションベン −¥50,000`, `${long[3]}: ¥750,000 はツケ（次の日の支払い。払えなければ破産）`],
  };
}

/** チンチロの台の画面を、本物と同じ 3D の座卓と丼の上に出す（three は台の画面と同じものを使う） */
async function openChinchiro(page: import('@playwright/test').Page, view: any): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('.app');
  await page.evaluate(async (view: any) => {
    document.querySelectorAll('.cas').forEach((e) => e.remove());
    const app = document.querySelector('.app')!;
    for (const c of app.children) (c as HTMLElement).style.visibility = 'hidden';
    const src = await (await fetch('/src/underground/chinchiro-stage.ts')).text();
    const THREE = await import(/* @vite-ignore */ src.match(/from "(\/node_modules\/\.vite\/deps\/three\.js[^"]*)"/)![1]!);
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;visibility:visible';
    app.appendChild(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
    renderer.setSize(app.clientWidth, app.clientHeight, false);
    const holder = document.createElement('div');
    holder.className = 'ug-ui';
    holder.style.visibility = 'visible';
    app.appendChild(holder);
    const { ChinchiroUi } = await import(/* @vite-ignore */ '/src/underground/chinchiro-ui.ts' as string);
    const w = window as any;
    w.__chSounds = [];
    w.__chBets = [];
    const ui = new ChinchiroUi('me', { bet: (a: number) => w.__chBets.push(a), roll() {}, leave() {}, money: () => 1_542_007 }, renderer, (id: string) => w.__chSounds.push(id));
    w.__ch = ui;
    holder.appendChild(ui.el);
    ui.update(view);
    for (let i = 0; i < 3; i++) ui.draw(1 / 60);
    ui.tick();
  }, view);
}

for (const [label, kind] of [
  ['チンチロ 賭け', 'betting'],
  ['チンチロ 自分の番（目なしのあと）', 'myturn'],
  ['チンチロ 精算', 'settle'],
] as const) {
  test(`カジノの画面が重ならない: ${label}`, async ({ page }) => {
    await openChinchiro(page, chView(kind));
    await page.waitForTimeout(200);
    const overlaps = await page.evaluate(() => {
      const root = document.querySelector('.cas-ch')!;
      const sel = '.chx-plate, .cas-av, .chx-throw, .chx-hand, .chx-res, .cas-btn, .cas-coin, .cas-info, .cas-money, .cas-bar, .cas-amount, .chx-rules, .chx-seat.empty';
      const els = [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const name = (e: Element) => {
        const seat = e.closest('[data-ch-seat]');
        return `${e.className.split(' ')[0]}${seat ? `@${seat.getAttribute('data-ch-seat')}` : ''}:${(e.textContent || '').slice(0, 12)}`;
      };
      const res: string[] = [];
      for (let i = 0; i < els.length; i++) {
        for (let j = i + 1; j < els.length; j++) {
          const a = els[i]!, b = els[j]!;
          if (a.contains(b) || b.contains(a)) continue;
          const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ox > 2 && oy > 2) res.push(`${name(a)} × ${name(b)} (${Math.round(ox)}×${Math.round(oy)})`);
        }
      }
      const cs = getComputedStyle(document.querySelector('.app')!);
      const sal = parseFloat(cs.getPropertyValue('--sal')) || 0, sar = parseFloat(cs.getPropertyValue('--sar')) || 0, sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
      for (const e of els) {
        const r = e.getBoundingClientRect();
        if (r.left < sal - 1 || r.right > innerWidth - sar + 1 || r.bottom > innerHeight - sab + 1 || r.top < 0) res.push(`OUT ${name(e)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
      }
      return res;
    });
    expect(overlaps, overlaps.join('\n')).toEqual([]);
    if (kind === 'betting') {
      // 前金はなし。いちばん大きい負け（10倍）とツケの案内と、賭けるボタン
      await expect(page.locator('.cas-ch .cas-bar-label').first()).toContainText('負けは最大 ¥10万（10倍。払えない分はツケ）');
      await page.locator('[data-ch-bet]').click();
      expect(await page.evaluate(() => (window as any).__chBets)).toEqual([10000]);
    }
    if (kind === 'myturn') await expect(page.locator('[data-ch-roll]')).toBeEnabled();
    if (kind === 'settle') {
      await expect(page.locator('[data-ch-seat="1"] .chx-res')).toContainText('WIN');
      await expect(page.locator('[data-ch-seat="2"] .chx-res')).toContainText('LOSE');
      await expect(page.locator('[data-ch-seat="2"] [data-ch-tsuke]')).toHaveText('うちツケ ¥75万');
    }
  });
}

test('チンチロ: 子が振ったあと親が最後に振る。サイコロが丼の中を転がって音が鳴り、止まってから役（ピンゾロ）を大きな文字で出し、そのあとで席の勝ち負け（ツケ）を出す。次の勝負の賭けでサイコロを片付ける', async ({ page }) => {
  const v = chView('betting');
  v.phase = 'dealer';
  v.round = 4;
  v.seats = [null, { pid: 'me', name: long[0], bet: 10000, deposit: 10000, throws: [{ dice: [3, 3, 5], out: -1, hand: { kind: 'me', n: 5 }, seq: 8 }], hand: { kind: 'me', n: 5 }, result: null, mult: 0, net: 0, fee: 0, tsuke: 0, away: false, leaving: false }, null, null];
  await openChinchiro(page, v);
  await expect(page.locator('[data-ch-phase="dealer"]')).toBeVisible();
  // 親の振り（ピンゾロ）と、続けてすぐ届いた精算（子は 5 倍の負け。払えない分はツケ）
  const v2 = JSON.parse(JSON.stringify(v));
  v2.dealer = { throws: [{ dice: [1, 1, 1], out: -1, hand: { kind: 'pinzoro', n: 1 }, seq: 9 }], hand: { kind: 'pinzoro', n: 1 } };
  v2.rollingUntil = Date.now() + 2600;
  const v3 = JSON.parse(JSON.stringify(v2));
  v3.phase = 'settle';
  Object.assign(v3.seats[1], { result: 'lose', mult: 5, net: -50000, tsuke: 25000 });
  const before = await page.evaluate(
    ([v2, v3]) => {
      const ui = (window as any).__ch;
      ui.update(v2);
      for (let i = 0; i < 6; i++) ui.draw(1 / 60);
      ui.update(v3);
      for (let i = 0; i < 2; i++) ui.draw(1 / 60);
      return { call: document.querySelectorAll('[data-ch-call]').length, hand: document.querySelectorAll('[data-ch-dealer-hand]').length, res: document.querySelectorAll('.chx-res').length };
    },
    [v2, v3],
  );
  // 転がっている間は、役も勝ち負けも出さない（出目の字も）
  expect(before).toEqual({ call: 0, hand: 0, res: 0 });
  await page.evaluate(() => {
    const ui = (window as any).__ch;
    for (let i = 0; i < 200; i++) ui.draw(1 / 60);
  });
  await expect(page.locator('[data-ch-call="pinzoro"]')).toContainText('ピンゾロ');
  await expect(page.locator('[data-ch-call="pinzoro"]')).toContainText('勝てば 5 倍');
  await expect(page.locator('[data-ch-dealer-hand="pinzoro"]')).toBeVisible();
  await expect(page.locator('[data-ch-seat="1"] .chx-res')).toContainText('LOSE');
  await expect(page.locator('[data-ch-seat="1"] .chx-res')).toContainText('（5倍）');
  await expect(page.locator('[data-ch-seat="1"] [data-ch-tsuke]')).toHaveText('うちツケ ¥2.5万');
  const sounds: string[] = await page.evaluate(() => (window as any).__chSounds);
  expect(sounds).toContain('diceBowl');
  expect(sounds).toContain('chinBig');
  // 次の勝負の賭け: サイコロと大きな文字を片付ける
  const v4 = JSON.parse(JSON.stringify(v));
  v4.phase = 'betting';
  v4.round = 5;
  await page.evaluate((v4) => (window as any).__ch.update(v4), v4);
  await expect(page.locator('[data-ch-call]')).toHaveCount(0);
});
