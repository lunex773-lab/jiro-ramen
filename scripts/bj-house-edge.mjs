// 地下カジノのブラックジャックの胴元の取り分を、基本戦略で大量に試して測る（統合カジノ G10 2026-12-15）。
// 進め方と基本戦略は packages/core/test/bj-reference.ts（エンジンと同じ山で同じ結果になることを casino-economy.test.ts が確かめている）。
// 山は残り 25% 未満で混ぜ直す（エンジンと同じ）。
// 使い方: node scripts/bj-house-edge.mjs 400000000 game（game は今の決まり。old は 2026-12-15 より前の決まり〔d6 と一緒に〕）
//   組み合わせは ',' でつなぐ: d6（6 デッキ。既定 8）・saOne（A を分けたら 1 枚ずつ）・h17（ソフト 17 で引く）・noSur／sur（サレンダーなし／あり）・
//   split1（分けるのは 1 回だけ）・noRSA（A はもう分けない）・enhc（ヨーロッパ式: ピークなし、ディーラーのブラックジャックにはダブル・スプリットの分も負け）
// 結果（2026-12-15、各 4 億回・± は標準誤差 0.006%）:
//   今の決まり game（ネットの一般的な台。オーナーの判断 2026-12-15: 8 デッキ・S17・ピーク・3:2・DAS・分けるのは 1 回・A は 1 枚ずつ・サレンダーなし）: 0.49%
//     ＋レイトサレンダー 0.43%・6 デッキなら 0.48%・ヨーロッパ式（enhc）なら 0.61%
//   前の決まり old,d6（6 デッキ・S17・ピーク・3:2・DAS・4 手まで・A をまた分けられ A もヒット可・レイトサレンダー）: 0.112〜0.119%（8 デッキなら 0.13%）
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { BJ_GAME_RULES, BJ_OLD_RULES, bjRefHand } from '../packages/core/test/bj-reference.ts';

// デッキの数は 3 つ目の引数の後ろに付けた ',d6' などで変える（既定 8）
const DECKS = Number((process.argv[3] ?? '').match(/(?:^|,)d(\d+)/)?.[1] ?? 8);
const SHOE = DECKS * 52;
const BET = 2;

// 乱数は xoshiro128**（周期 2^128 − 1）。種は splitmix32 で広げる。
// （前の mulberry32 は周期が 2^32 しかなく、4 億回では 1 つの作業が周期の 1〜2 割を使い、作業どうしの並びが重なっていた）
function rng(seed) {
  let s = seed >>> 0;
  const mix = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
  let a = mix();
  let b = mix();
  let c = mix();
  let d = mix();
  const rotl = (x, k) => (x << k) | (x >>> (32 - k));
  return () => {
    const r = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0;
    const t = b << 9;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = rotl(d, 11);
    return r / 4294967296;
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
  // 組み合わせは ',' でつなぐ（例: net = 8 デッキ・1 回だけ分ける・A は 1 枚ずつ・サレンダーなし）
  for (const v of variant.split(',')) {
    if (v === 'old') Object.assign(rules, BJ_OLD_RULES);
    if (v === 'h17') rules.h17 = true;
    if (v === 'saOne') rules.splitAcesOneCard = true;
    if (v === 'noSur') rules.surrender = false;
    if (v === 'sur') rules.surrender = true;
    if (v === 'split1') rules.maxHands = 2;
    if (v === 'noRSA') rules.resplitAces = false;
    if (v === 'enhc') rules.enhc = true;
  }
  const W = 4;
  const per = Math.ceil(total / W);
  const t0 = Date.now();
  const res = await Promise.all(
    Array.from(
      { length: W },
      (_, i) =>
        new Promise((ok, ng) => {
          const w = new Worker(fileURLToPath(import.meta.url), { argv: process.argv.slice(2), workerData: { hands: per, seed: 0x1234567 + i * 7919 + variant.length * 104729, rules } });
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
