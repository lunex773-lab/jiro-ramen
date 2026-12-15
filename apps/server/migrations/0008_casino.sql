-- 全国のカジノ収支ランキング（統合カジノ G10 2026-12-15。docs/GRAND_CASINO_PLAN.md 18 章）。
-- 地下のサーバー（市場ごとの UndergroundRoom）が 1 日 1 回（日本時間 0 時すぎ）、前に書いたあとに遊んだ人の分だけ書く。
-- 値は書いた時点の合計（差分ではない）なので、同じ行を何度書いても同じ（INSERT OR REPLACE）。
-- scope_key: 'W2026-12-14'（週。月曜日）・'T'（生涯）。entry: 市場の種類（communities.entry。新規 fresh・育成 grown で分けて並べる）
CREATE TABLE IF NOT EXISTS casino_agg (
  scope_key TEXT NOT NULL,
  market_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  entry TEXT NOT NULL,
  name TEXT NOT NULL,
  net INTEGER NOT NULL,
  games INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope_key, market_id, player_id)
);
CREATE INDEX IF NOT EXISTS casino_agg_board ON casino_agg(scope_key, entry, net);
