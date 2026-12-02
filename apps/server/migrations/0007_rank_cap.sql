-- 時価総額のランキング（docs/STOCK_PLAN.md。オーナーの判断 2026-12-02: 全国の順位にも出す・上場している会社だけ・総合評価には入れない）。
-- 期間（JST の1日）の終わりの時価総額を、今ある行に列として足す（行を増やさない: D1 の書き込みの回数を増やさないため）。
-- 上場していない会社は NULL（ランキングに載らない）。列がすでにあれば足さない（Worker の適用は列の有無を確かめてから実行する。src/schema.ts）
ALTER TABLE company_period_ext ADD COLUMN cap_end INTEGER;
ALTER TABLE rank_agg ADD COLUMN cap_end INTEGER;
