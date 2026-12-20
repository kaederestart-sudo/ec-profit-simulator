import fs from "node:fs";
import path from "node:path";

const fail = (msg) => {
  console.error("❌ FAIL:", msg);
  process.exitCode = 1;
};
const pass = (msg) => console.log("✅ PASS:", msg);

// 1. Required files check
const requiredFiles = [
  "public/index.html",
  "public/styles.css",
  "public/app.js",
  "public/privacy.html",
  "public/404.html",
  "public/favicon.svg",
  "public/ogp.png",
  "public/apple-touch-icon.png",
  "public/robots.txt",
  "public/sitemap.xml",
  "public/_headers",
  "public/data/pricing-master.json",
  "public/data/affiliate-links.json",
];
for (const f of requiredFiles) {
  if (!fs.existsSync(f)) fail(`Missing required file: ${f}`);
}
pass("All 13 required public files exist");

// 2. JSON syntax & schema check
let master;
try {
  master = JSON.parse(fs.readFileSync("public/data/pricing-master.json", "utf8"));
  if (!Array.isArray(master.channels) || master.channels.length !== 11) {
    fail(`Expected 11 channels in pricing-master.json, got ${master.channels?.length}`);
  } else {
    pass("pricing-master.json valid (11 channels)");
  }
} catch (e) {
  fail(`pricing-master.json invalid JSON: ${e.message}`);
}

try {
  const aff = JSON.parse(fs.readFileSync("public/data/affiliate-links.json", "utf8"));
  for (const [k, v] of Object.entries(aff.channels || {})) {
    if (v && !v.startsWith("http")) fail(`Invalid affiliate URL for channel ${k}: ${v}`);
  }
  pass("affiliate-links.json valid");
} catch (e) {
  fail(`affiliate-links.json invalid JSON: ${e.message}`);
}

// 3. HTML / JS ID consistency check
const html = fs.readFileSync("public/index.html", "utf8");
const js = fs.readFileSync("public/app.js", "utf8");
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const jsIds = new Set([...js.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]));
for (const id of jsIds) {
  if (!htmlIds.has(id)) fail(`app.js references missing HTML id: ${id}`);
}
pass(`All ${jsIds.size} DOM IDs referenced in app.js exist in index.html`);

// 4. Placeholder leak check
const privacy = fs.readFileSync("public/privacy.html", "utf8");
if (privacy.includes("#YOUR_CONTACT_FORM_URL")) fail("Unreplaced contact form placeholder in privacy.html");
else pass("No unreplaced placeholders in privacy.html");

if (!process.exitCode) {
  console.log("\n🎉 All static validations passed!");
}
