# 多モールEC＆自社カート4販路・損益分岐 比較診断シミュレーター v3 完成版（EC実務OSラボ）

Cloudflare Pages へそのまま公開できる本番完成版パッケージです。

## v3 完成版の主な機能
- **ダークネイビー×ティール ブランド統一UI**（専用OGP `1200×630`・`favicon.svg`・`apple-touch-icon.png`・`404.html`・`_headers` 完備）
- **2027年重要改定ライブカウントダウン**（STORES年契約締切 1/31・楽天/STORES値上げ施行 2/1・経過措置終了 6/1）
- **「現在のメイン販路」比較モード＆2027年値上げ回収ライン自動試算**（必要上積み月商・必要値上げ幅％）
- **損益分岐SVGグラフ**（現在条件に合わせて楽天プラン逆転ラインを動的計算・描画）
- **4販路11プラン＋物流代行・OMS（FBA/RSL/STOCKCREW/オープンロジ＋NE/LOGILESS/BOSS）比較**
- **景表法・二重価格「8週間・過半・14日ルール」1SKU無料クイック判定チェッカー**
- **条件URLコピー・Excel対応CSV保存・X結果シェア・社内稟議用PDF印刷**
- **GitHub Actions 自動バリデーション＆デプロイ後スモークテスト**（`.github/workflows/verify-site.yml`）

## ASP・Shopifyリンクの設定方法（今後はここだけ編集すれば安全）
`public/data/affiliate-links.json` の該当サービスへURLを貼ってコミットするだけです。
`pricing-master.json` を将来更新してもアフィリエイトURLが消える事故を防げます。

## 上書き時の注意（1か所のみ）
`public/index.html` の `<head>` 内に、既存の `impact-site-verification` および Google Search Console のメタタグを戻してからプッシュしてください。
