// 地下カジノのブラックジャックの胴元の取り分を、基本戦略で大量に試して測る（統合カジノ G10 2026-12-15）。
// 進め方と基本戦略は packages/core/test/bj-reference.ts（エンジンと同じ山で同じ結果になることを casino-economy.test.ts が確かめている）。
// 山は 6 デッキ・残り 25% 未満で混ぜ直す（エンジンと同じ）。
// 使い方: node scripts/bj-house-edge.mjs 400000000 game（ほかに saOne: A を分けたら 1 枚ずつ・h17: ソフト 17 で引く・noSur: サレンダーなし）
// 結果（2026-12-15、4 億回）: 胴元の取り分 0.118〜0.120% ± 0.006%（2 回測った。saOne 0.36〜0.37%・h17 0.31%）
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { BJ_GAME_RULES, bjRefHand } from '../packages/core/test/bj-reference.ts';

const DECKS = 6;
const SHOE = DECKS * 52;
const BET = 2;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate(hands, seed, rules) {
  const rand = rng(seed);
  const shoe = new Int8Array(SHOE);
  let pos = SHOE;
  const fresh = () => {
    let k = 0;
    for (let d = 0; d < DECKS * 4; d++) for (let r = 1; r <= 13; r++) shoe[k++] = r > 10 ? 10 : r;
    for (let i = SHOE - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = shoe[i];
      shoe[i] = shoe[j];
      shoe[j] = t;
    }
    pos = 0;
  };
  const draw = () => shoe[pos++];
  let net = 0;
  let net2 = 0;
  for (let n = 0; n < hands; n++) {
    if (SHOE - pos < SHOE * 0.25) fresh();
    const r = bjRefHand(draw, BET, rules);
    net += r;
    net2 += r * r;
  }
  return { hands, net, net2 };
}

if (isMainThread) {
  const total = Number(process.argv[2] ?? 4e7);
  const variant = process.argv[3] ?? 'game';
  const rules = { ...BJ_GAME_RULES };
  if (variant === 'h17') rules.h17 = true;
  if (variant === 'saOne') rules.splitAcesOneCard = true;
  if (variant === 'noSur') rules.surrender = false;
  const W = 4;
  const per = Math.ceil(total / W);
  const t0 = Date.now();
  const res = await Promise.all(
    Array.from(
      { length: W },
      (_, i) =>
        new Promise((ok, ng) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: { hands: per, seed: 0x1234567 + i * 7919 + variant.length * 104729, rules } });
          w.on('message', ok);
          w.on('error', ng);
        }),
    ),
  );
  const hands = res.reduce((a, r) => a + r.hands, 0);
  const net = res.reduce((a, r) => a + r.net, 0);
  const net2 = res.reduce((a, r) => a + r.net2, 0);
  const mean = net / hands / BET;
  const sd = Math.sqrt(net2 / hands / (BET * BET) - mean * mean);
  const se = sd / Math.sqrt(hands);
  console.log(JSON.stringify({ variant, hands, houseEdgePct: -mean * 100, sePct: se * 100, sd, sec: (Date.now() - t0) / 1000 }));
} else {
  const { hands, seed, rules } = workerData;
  parentPort.postMessage(simulate(hands, seed, rules));
}
