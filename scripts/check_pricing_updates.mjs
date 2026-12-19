import fs from "node:fs";
import crypto from "node:crypto";

// 監視対象（1ドメイン1リクエスト・3秒間隔で礼儀正しく更新有無のみ確認）
const TARGETS = [
  { name: "楽天市場 出店プラン", url: "https://www.rakuten.co.jp/ec/plan/" },
  { name: "Yahoo!ショッピング 料金", url: "https://business-ec.yahoo.co.jp/shopping/cost/" },
  { name: "Amazon 出品料金", url: "https://sell.amazon.co.jp/pricing" },
  { name: "Shopify 日本料金", url: "https://www.shopify.com/jp/pricing" },
  { name: "STORES 料金", url: "https://stores.fun/ec/pricing" },
  { name: "カラーミーショップ 料金", url: "https://shop-pro.jp/plans/" }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const lines = [
    "## 週次 公式料金ページ監視レポート",
    "※著作権法30条の4および各社規約に配慮し、本文の保存・転載は行わず更新有無・改定キーワード検知のみを実施しています。",
    ""
  ];
  let hasAlerts = false;

  for (const t of TARGETS) {
    try {
      const res = await fetch(t.url, {
        headers: { "User-Agent": "EC-Jitsumu-OS-Lab-Monitor/1.0 (+https://ecjitsumuosrabo.stores.jp/)" }
      });
      const lastMod = res.headers.get("last-modified") || "N/A";
      const etag = res.headers.get("etag") || "N/A";
      const html = await res.text();
      const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const hasRevisionWord = /2027年|改定|値上げ|料金変更/.test(plain);
      const fingerprint = crypto.createHash("sha256").update(`${res.status}:${lastMod}:${etag}`).digest("hex").slice(0, 12);

      if (res.status !== 200 || hasRevisionWord) {
        hasAlerts = true;
      }
      lines.push(`- **${t.name}** ([公式ページ](${t.url})): HTTP ${res.status} / Last-Modified: \`${lastMod}\` / 改定語句検知: ${hasRevisionWord ? "あり（目視確認推奨）" : "なし"} / FP: \`${fingerprint}\``);
    } catch (err) {
      hasAlerts = true;
      lines.push(`- **${t.name}** (${t.url}): 取得エラー（手動確認要） - ${err.message}`);
    }
    await sleep(3000);
  }

  lines.push(
    "",
    "### 次のアクション",
    "1. 改定語句やヘッダー変更があった公式ページをブラウザで開き、一次資料PDF/画面をGemini Notebookへ追加する。",
    "2. 客観数値の変更があれば `public/data/pricing-master.json` とスプレッドシート `05_Master` を同期更新して `git push` する（Cloudflare Pages自動デプロイ）。"
  );
  fs.writeFileSync("monitor-report.md", lines.join("\n"), "utf8");

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `has_alerts=${hasAlerts}\n`);
  }
}

run();
