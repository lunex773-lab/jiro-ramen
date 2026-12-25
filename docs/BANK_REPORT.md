# JIRO BANK 実装の報告（指示書 PART 14 の 10 項目）

公開: 2026-12-25 09:54（日本時間）。版 `dba56a2`。設計とオーナーの判断は `BANK_PLAN.md`、遊ぶ人から見た変更は `CHANGELOG.md`。

## 1. 変更したファイル（50）

- `apps/client/e2e/fixtures.ts`
- `apps/client/e2e/market.spec.ts`
- `apps/client/src/game/app.ts`
- `apps/client/src/game/market-play.ts`
- `apps/client/src/game/targeting.ts`
- `apps/client/src/net/api.ts`
- `apps/client/src/render/models/shop.ts`
- `apps/client/src/styles.css`
- `apps/client/src/ui/hud.ts`
- `apps/client/src/ui/market.ts`
- `apps/client/src/ui/ranking.ts`
- `apps/client/src/ui/verb-face.ts`
- `apps/client/src/underground/intel-ui.ts`
- `apps/server/src/api/market.ts`
- `apps/server/src/audit.ts`
- `apps/server/src/index.ts`
- `apps/server/src/market.ts`
- `apps/server/src/rank-store.ts`
- `apps/server/src/ranking.ts`
- `apps/server/src/ug-casino.ts`
- `apps/server/src/underground.ts`
- `apps/server/test/cf-usage.test.ts`
- `apps/server/test/ranking.test.ts`
- `apps/server/test/storage-cost.test.ts`
- `apps/server/test/underground.test.ts`
- `apps/server/test/v1-format.ts`
- `docs/CHANGELOG.md`
- `docs/STOCK_PLAN.md`
- `packages/core/src/company-money.ts`
- `packages/core/src/credit.ts`
- `packages/core/src/geometry.ts`
- `packages/core/src/index.ts`
- `packages/core/src/intel.ts`
- `packages/core/src/market.ts`
- `packages/core/src/sim/armory.ts`
- `packages/core/src/sim/interact.ts`
- `packages/core/src/sim/metrics.ts`
- `packages/core/src/types.ts`
- `packages/core/src/underground/grand.ts`
- `packages/core/src/underground/vip.ts`
- `packages/core/src/verify.ts`
- `packages/core/test/baccarat.test.ts`
- `packages/core/test/casino-stats.test.ts`
- `packages/core/test/craps.test.ts`
- `packages/core/test/fix-v2-intel.test.ts`
- `packages/core/test/grand.test.ts`
- `packages/core/test/helpers.ts`
- `packages/core/test/market.test.ts`
- `packages/core/test/roulette.test.ts`
- `packages/core/test/sicbo.test.ts`

## 2. 新規作成したファイル（22。この報告を除く）

- `apps/client/src/render/models/bank.ts`
- `apps/client/src/ui/bank-charts.ts`
- `apps/client/src/ui/bank-icons.ts`
- `apps/client/src/ui/bank.ts`
- `apps/server/test/bank-casino.test.ts`
- `apps/server/test/bank.test.ts`
- `apps/server/test/stock-retire.test.ts`
- `docs/BANK_PLAN.md`
- `packages/core/src/bank/config.ts`
- `packages/core/src/bank/index.ts`
- `packages/core/src/bank/interest.ts`
- `packages/core/src/bank/model.ts`
- `packages/core/src/bank/ops.ts`
- `packages/core/src/bank/outbox.ts`
- `packages/core/src/bank/rate.ts`
- `packages/core/src/bank/revenue.ts`
- `packages/core/src/bank/view.ts`
- `packages/core/src/stock-retire.ts`
- `packages/core/test/bank-market.test.ts`
- `packages/core/test/bank-outbox.test.ts`
- `packages/core/test/bank.test.ts`
- `packages/core/test/stock-retire.test.ts`

## 3. 廃止した株式関連機能

売買（注文・1 日 5 回の成立）・株価とチャート・AI の投資家 7 人・株式会社化・新株・配当・自社株買い・公開買付け・子会社と経営指導料・持ち株の一覧・「証券」タブ・証券の建物の画面・時価総額のランキング・`/stocks` の API・探偵の報告の株の項目。

削除したファイル（21）:

- `apps/client/src/render/models/securities.ts`
- `apps/client/src/ui/stocks.ts`
- `apps/server/test/stocks.test.ts`
- `packages/core/src/stock/auction.ts`
- `packages/core/src/stock/clock.ts`
- `packages/core/src/stock/corp.ts`
- `packages/core/src/stock/exit.ts`
- `packages/core/src/stock/index.ts`
- `packages/core/src/stock/investors.ts`
- `packages/core/src/stock/model.ts`
- `packages/core/src/stock/ops.ts`
- `packages/core/src/stock/orders.ts`
- `packages/core/src/stock/setup.ts`
- `packages/core/src/stock/tob.ts`
- `packages/core/src/stock/value.ts`
- `packages/core/src/stock/view.ts`
- `packages/core/test/fix-v2-stock.test.ts`
- `packages/core/test/stock-corp.test.ts`
- `packages/core/test/stock-econ.test.ts`
- `packages/core/test/stock-market.test.ts`
- `packages/core/test/stock.test.ts`

残したもの: 市場ごとに 1 回だけの精算（`stock-retire.ts`）、前の版の株の記録（市場の保存の `stocks`・`stockLog`・`stockCandles` の行。精算のときに `stocks` を 1 回読むだけ）、取引の種類の名前（昔の取引を表示するため）、D1 の `cap_end` の列、もらった称号。

## 4. 銀行の構成

- `packages/core/src/bank/`: 決まり。`config`（金利の表・20%・10 倍などの設定）・`model`（型）・`revenue`（168 個の 1 時間ごとの集計と資金の区分）・`rate`（金利の表と、準備金で 7 日分を払える上限）・`interest`（遅延精算の利息）・`outbox`（決済の「まだ届けていない一覧」）・`ops`（口座・預金・引き出し・送金）・`view`（画面に返す形）
- 台のサーバー（UndergroundRoom）: 勝負が決まったら、台の結果と同じ保存に決済を入れ、数秒分をまとめて市場のサーバーへ送る。返事が来るまで消さない
- 市場のサーバー（MarketRoom。市場ごとに 1 つ）: 会社のお金と口座を同じ保存で動かす（途中で止まっても片方だけ動くことがない）。金利はここだけで決める
- 画面: `ui/bank.ts`・`ui/bank-charts.ts`・`ui/bank-icons.ts`、建物 `render/models/bank.ts`

## 5. DB の変更

- D1: 表・列の変更なし。監査記録に種類を足した（株の精算・送金など）
- 市場のサーバーの保存: `bank`（集計・口座・資金）と `bankLog`（取引・金利の記録）の 2 行を足した
- 地下のサーバーの保存: 台の保存の中に、決済の「まだ届けていない一覧」を足した（行は増えない）
- 前の版の株の行は、消さずに残した

## 6. API の変更

| | 道 | 中身 |
|---|---|---|
| 新 | `GET /api/v1/market/:id/bank` | 口座・金利・取引・利息・統計（指示書の account・rates・transactions・interest・statistics を 1 回で返す。要求の数を減らすため） |
| 新 | `POST /api/v1/market/:id/bank` | `open`・`deposit`・`withdraw`・`transfer`。要求の番号つきで、送り直しても 1 回だけ |
| 新 | `GET /api/v1/market/:id/bank/ws` | 金利の知らせ（銀行の画面を開いている間だけ） |
| 廃止 | `GET`・`POST /api/v1/market/:id/stocks` | |

決済を受け取る入口は、サーバーどうしの内部の道だけ（外からは送れない）。

## 7. サーバー負荷対策

- 決済は台の保存に相乗りし、まとめて送る。市場の保存は 1 回 2 行まで（試験で確かめている）
- 集計は 1 時間ごとの 168 個だけ。履歴の読み直しはしない
- 利息は、操作のときと毎日 0 時にだけ計算する。毎秒の更新はない（画面の増えていく数字は端末の計算）
- 金利の知らせは、画面を開いている人に、変わったときだけ。閉じる・隠すと接続を切る
- 株の成立のための 1 日 5 回の起動と保存がなくなった
- Queues は使わない（オーナーの判断。無料枠の回数を別に使わず、同じ保存で欠落を防げるため）

## 8. テストの結果

- 単体: core 1,097・画面 201・サーバー 269 件合格、失敗 0（以前から止めてある 5 件は対象外）
- E2E（公開した版 `dba56a2` の全体）: iPhone 172 件・PC 166 件合格、失敗 0（対象外は 1 件・7 件）。公開前の回では各 1 件が失敗した。どちらもなくした「時価総額」を選ぶ古い試験で、直してから公開した
- 本番用のビルド: 成功

## 9. 残っている課題

- 本番の結果（市場「受験生」。2026-12-25 10:54）: 株の買い取り 773,905 円（払った額と受け取った額は同じ・預かりの返金 0）、銀行の開業（年利 5%）、口座の開設と預け入れは成功。エラーなし
- 開業のときに引き継いだ今週のカジノの純利益は 35,657,756,000 円。12/25 0:14 の全国ランキングの記録より約 180 億円多い（そのあと朝まで 3 社が遊んでいる）
- 12/26 0:14 の全国ランキングの記録: カジノの純利益は 28,586,816,000 円。引き継いだ額より 7,070,940,000 円少ない。引き継ぎのあとも地下で遊んだ人がいる（決済の送信は 75 件以上、失敗 0）ので、差はその間のお客の勝ち分と見られる。銀行の中の数字は外から直接読めないため、1 円までの突き合わせはしていない
- 12/26 0:30 の「受験生」の 0 時の計算: 正常に終わった（自動営業 316 日分）。銀行の失敗の記録（bank_open_failed・bank_bad_settles・ug_bank_failed・ug_bank_outbox_full）は 0
- 12/25 19:35 に「預けても手持ちのお金が減らずに見える」のを直して公開（`docs/CHANGELOG.md`）。全 E2E は失敗 0（iPhone 174・PC 168）。公開後に本番の銀行を使った人は、12/26 0:35 の時点でまだいない
- 12/25 12:06 の確認: 買い取りと開業のエラーは 0。12:00 に動いた予約は、済んだ「受験生」の前の版のもの（二重の買い取りなし）
- まだ株の精算と銀行の開業をしていない市場: 「Earth114514」「練習用」「ばけ」「わわわわ」。次にだれかが開いたときに動く（「Earth114514」は 12/26 0 時に動く見込みと書いていたが、計算する日が残っていないので 0 時の予約がなかった）
- 実機の iPhone では確かめていない（試験は iPhone の大きさのブラウザ）
- 銀行は共通市場の会社だけ。ひとりプレイ・共同経営では使えない

## 10. デプロイに必要な操作

なし（公開済み。D1 の移行も、新しい設定や鍵もいらない）。
