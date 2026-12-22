-- SELECTION POKER の対戦履歴（2026-12-22。docs/SELECTION_POKER_PLAN.md）。地下のサーバーが 1 勝負に 1 行だけ書く（結果が出たとき）。
-- 主キーの順に並べた表（WITHOUT ROWID）にして、1 勝負の書き込みを 1 行にする。読むのは市場ごとに新しい順の数十件だけ。
-- data: 1 勝負の中身の JSON（場の額・勝ち方・チョイス権・人ごとの賭け金と手札と収支）。90 日より古い行は書くときに少しずつ消す
CREATE TABLE IF NOT EXISTS selection_games (
  market_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (market_id, at, id)
) WITHOUT ROWID;
