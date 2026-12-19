# 多モールEC＆自社カート4販路・損益分岐 比較診断シミュレーター（EC実務OSラボ）

Cloudflare Pages へビルドコマンド不要でそのまま公開できる静的比較診断サイト一式です。
（※お問い合わせフォームURL・STORES URL・note URL はすべて反映済みです）

## 公開後に書き換える箇所（合計2か所）

1. **`public/index.html`**（公開URL確定後）
   - 構造化データ内の `"url": "https://ec-profit-simulator.pages.dev/"` が実際の公開URLと異なる場合のみ差し替え
2. **`public/data/pricing-master.json`**（ASP提携承認後）
   - 各チャネルの `"affiliate_url": ""` にASPで取得したアフィリエイトURLを貼り付け
   - ※未入力のままでも自動的に各社公式ページへ安全にリンクされるため、リンク切れゼロでそのままASP審査に出せます。

## Cloudflare Pages デプロイ設定

- **Framework preset**: `None`
- **Build command**: （空欄）
- **Build output directory**: `public`
