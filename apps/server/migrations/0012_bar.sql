-- 地下のバーの作品（2026-12-24。docs/BAR_PLAN.md）。自分で作ったカクテル・順位・制作者・★の評価・作者の取り分。
-- 作品の id は先頭が作った時刻（36 進 9 桁）なので、主キーの順 = 作った順（新着はそのまま後ろから読める）。
-- data: 作品の中身の JSON（名前・説明・材料と量・技法・見た目・得点と内訳）。画像は持たない（端末が見た目の文字から描く）。
-- kept: インベントリにある（0 は、捨てたが順位に載っているので残している）。fame: ★ の平均を人数で割り引いた数 × 1000
CREATE TABLE IF NOT EXISTS bar_works (
  id TEXT NOT NULL PRIMARY KEY,
  maker TEXT NOT NULL,
  market_id TEXT NOT NULL,
  kept INTEGER NOT NULL DEFAULT 1,
  star_sum INTEGER NOT NULL DEFAULT 0,
  star_n INTEGER NOT NULL DEFAULT 0,
  fame INTEGER NOT NULL DEFAULT 0,
  orders INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS bar_works_maker ON bar_works(maker, id);
CREATE INDEX IF NOT EXISTS bar_works_fame ON bar_works(fame) WHERE star_n > 0;
-- 期間ごとの、その人のいちばん良い作品（scope: 'T' 世界・'W2026-12-21' 週〔月曜日〕・'M2026-12' 月。日本時間）。total は得点 × 100
CREATE TABLE IF NOT EXISTS bar_best (
  maker TEXT NOT NULL,
  scope TEXT NOT NULL,
  work TEXT NOT NULL,
  total INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (maker, scope)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS bar_best_board ON bar_best(scope, total DESC, at);
-- 制作者: 作った数・いちばん良い 5 作品の点（top は JSON の並び、top_sum は合計 × 100）
CREATE TABLE IF NOT EXISTS bar_makers (
  maker TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  made INTEGER NOT NULL,
  top TEXT NOT NULL,
  top_sum INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS bar_makers_made ON bar_makers(made);
CREATE INDEX IF NOT EXISTS bar_makers_top ON bar_makers(top_sum);
-- ★ の評価（1 人 1 作品に 1 つ。付け直せる）
CREATE TABLE IF NOT EXISTS bar_reviews (
  work TEXT NOT NULL,
  pid TEXT NOT NULL,
  star INTEGER NOT NULL,
  PRIMARY KEY (work, pid)
) WITHOUT ROWID;
-- 作者の取り分: 作った市場ごとに、頼まれた回数・払い済みの回数・いま払っている回数（途中で止まっても二重に払わない）
CREATE TABLE IF NOT EXISTS bar_royalty (
  maker TEXT NOT NULL,
  market_id TEXT NOT NULL,
  orders INTEGER NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  claim INTEGER,
  PRIMARY KEY (maker, market_id)
) WITHOUT ROWID;
