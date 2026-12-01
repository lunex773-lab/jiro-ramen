// Worker / Durable Object に渡されるバインディングと環境変数（wrangler.jsonc と対応させる）。

import type { GameRoom } from './room';
import type { MarketRoom } from './market';
import type { UndergroundRoom } from './underground';

export interface Env {
  /** 共同経営ルーム（1ルーム = 1 Durable Object） */
  ROOMS: DurableObjectNamespace<GameRoom>;
  /** オンライン市場（1市場 = 1 Durable Object。市場の経済の状態はここだけが確定する） */
  MARKETS: DurableObjectNamespace<MarketRoom>;
  /** 地下（市場ごとに 1 つ。地下の計画 2026-12-01） */
  UNDERGROUND: DurableObjectNamespace<UndergroundRoom>;
  /** プロフィール・セーブ（本体も）・ルーム記録と保存の控え・監査記録（R2 は使わない） */
  DB: D1Database;
  GAME_VERSION: string;
  MIN_CLIENT_VERSION: string;
  /** CORS を許可するオリジン（カンマ区切り） */
  ALLOWED_ORIGINS: string;
  /** 参加トークンの HMAC 鍵（secret。リポジトリに書かない） */
  SESSION_SECRET: string;
}
