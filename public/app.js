const fmtYen = (n) => `¥${Math.round(n).toLocaleString("ja-JP")}`;
const fmtMan = (n) => `${(n / 10000).toFixed(n % 10000 === 0 ? 0 : 1)}万`;
const fmtPct = (n) => `${n.toFixed(2)}%`;

let activeFilter = "all";
let lastSnapshot = null;

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove("show"), 2600);
}

function renderDeadlines() {
  const el = document.getElementById("deadline-strip");
  if (!el) return;
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const events = [
    { title: "STORES 年契約切替締切", sub: "年契約で年43,560円差（2027/1/31）", date: new Date(2027, 0, 31) },
    { title: "楽天市場・STORES 値上げ施行", sub: "基本出店料 約36〜39%増（2027/2/1）", date: new Date(2027, 1, 1) },
    { title: "楽天 経過措置終了・満額適用", sub: "既存店舗の満額請求開始（2027/6/1）", date: new Date(2027, 5, 1) },
  ];
  el.innerHTML = events
    .map((ev) => {
      const diffDays = Math.ceil((ev.date.getTime() - todayMidnight) / (1000 * 60 * 60 * 24));
      const badge = diffDays > 0 ? `あと ${diffDays}日` : diffDays === 0 ? "本日施行" : "施行済";
      const cls = diffDays >= 0 && diffDays <= 45 ? "deadline-days urgent" : "deadline-days";
      return `
        <div class="deadline-item">
          <div class="deadline-title">${ev.title}<small>${ev.sub}</small></div>
          <span class="${cls}">${badge}</span>
        </div>
      `;
    })
    .join("");
}

function progressiveFee(amount, brackets, rates) {
  let prev = 0;
  let fee = 0;
  for (let i = 0; i < brackets.length; i++) {
    if (amount > prev) {
      const chunk = Math.min(amount, brackets[i]) - prev;
      fee += chunk * rates[i];
      prev = brackets[i];
    }
  }
  return fee;
}

function calcRakutenPay(salesIncl) {
  return progressiveFee(
    salesIncl,
    [1_000_000, 3_000_000, 5_000_000, 10_000_000, Infinity],
    [0.035, 0.034, 0.033, 0.032, 0.030]
  );
}

function calcChannelCost(ch, ctx, master) {
  const tax = master.tax_rate;
  const salesIncl = ctx.salesIncl;
  const salesExcl = salesIncl / (1 + tax);
  const orders = ctx.orders;
  const fixedIncl = ch.fixed_tax_type === "excl" ? ch.monthly_fixed_jpy * (1 + tax) : ch.monthly_fixed_jpy;
  let varIncl = 0;

  if (ch.calc_type === "rakuten_ganbare") {
    const pcSales = salesExcl * (1 - ctx.mobileRatio);
    const mbSales = salesExcl * ctx.mobileRatio;
    const sysExcl =
      progressiveFee(pcSales, [500_000, 1_000_000, 5_000_000, 10_000_000, Infinity], [0.065, 0.060, 0.055, 0.045, 0.035]) +
      progressiveFee(mbSales, [500_000, 1_000_000, 5_000_000, 10_000_000, Infinity], [0.070, 0.065, 0.060, 0.050, 0.040]);
    const payExcl = calcRakutenPay(salesIncl);
    const secExcl = salesExcl * ch.security_rate;
    const affExcl = salesExcl * 0.15 * ch.aff_rate;
    const point = salesExcl * ch.point_rate * 0.95;
    varIncl = (sysExcl + payExcl + secExcl + affExcl) * (1 + tax) + point;
  } else if (ch.calc_type === "rakuten_std") {
    const pcSales = salesExcl * (1 - ctx.mobileRatio);
    const mbSales = salesExcl * ctx.mobileRatio;
    const sysExcl =
      progressiveFee(pcSales, [1_000_000, 3_000_000, 5_000_000, Infinity], [0.040, 0.030, 0.025, 0.020]) +
      progressiveFee(mbSales, [1_000_000, 3_000_000, 5_000_000, Infinity], [0.045, 0.035, 0.030, 0.025]);
    const payExcl = calcRakutenPay(salesIncl);
    const secExcl = salesExcl * ch.security_rate;
    const affExcl = salesExcl * 0.15 * ch.aff_rate;
    const point = salesExcl * ch.point_rate * 0.95;
    varIncl = (sysExcl + payExcl + secExcl + affExcl) * (1 + tax) + point;
  } else if (ch.calc_type === "yahoo_2026") {
    const royaltyExcl = salesExcl * ch.royalty_rate;
    const payExcl = salesIncl * ch.payment_rate;
    const affExcl = salesExcl * 0.20 * (ch.aff_reward_rate * ch.aff_fee_multiplier);
    const point = salesExcl * ch.point_rate;
    varIncl = (royaltyExcl + payExcl + affExcl) * (1 + tax) + point;
  } else if (ch.calc_type === "amazon_pro") {
    const cat = master.amazon_categories.find((c) => c.id === ctx.amazonCatId) || master.amazon_categories[1];
    const rate = ctx.avgOrder <= 750 ? cat.under_750 : ctx.avgOrder <= 1500 ? cat.under_1500 : cat.over_1500;
    varIncl = Math.max(30 * orders, salesIncl * rate) * (1 + tax);
  } else {
    varIncl = salesIncl * (ch.service_rate + ch.payment_rate) + orders * ch.per_order_fee_jpy;
    return {
      ...ch,
      fixedIncl: fixedIncl + ch.transfer_fee_jpy,
      varIncl,
      totalIncl: fixedIncl + ch.transfer_fee_jpy + varIncl,
    };
  }
  return { ...ch, fixedIncl, varIncl, totalIncl: fixedIncl + varIncl };
}

function calcOmsNextEngineExcl(orders) {
  let cost = 3000;
  if (orders > 200) cost += Math.min(orders - 200, 200) * 35;
  if (orders > 400) cost += Math.min(orders - 400, 600) * 30;
  if (orders > 1000) cost += Math.min(orders - 1000, 2000) * 25;
  if (orders > 3000) cost += (orders - 3000) * 20;
  return cost;
}

function calcOmsLogilessExcl(orders) {
  const calcOver = (free) => {
    const over = Math.max(0, orders - free);
    return Math.min(over, 5000 - free) * 25 + Math.max(0, orders - 5000) * 12;
  };
  return Math.min(20000 + calcOver(300), 25000 + calcOver(500));
}

function calcLogisticsOptions(ctx, master) {
  const tax = master.tax_rate;
  const sz = master.logistics.sizes[ctx.sizeKey];
  const orders = ctx.orders;
  const fbaShip = ctx.avgOrder <= 1000 ? sz.fba_under1000 : sz.fba_over1000;
  const fbaStorage = (sz.volume_cm3 / 1000) * master.logistics.fba_storage_per_1000cm3[ctx.seasonMode];
  const inbound = master.logistics.inbound_shipping_est_incl;

  const selfMonthly = orders * (sz.self_ship_incl + master.logistics.self_packing_and_labor_incl);
  const fbaMonthly = orders * (fbaShip + fbaStorage + inbound);
  const neIncl = calcOmsNextEngineExcl(orders) * (1 + tax);
  const llIncl = calcOmsLogilessExcl(orders) * (1 + tax);
  const bossIncl = (10000 + Math.round(orders * (1 - ctx.rakutenRatio)) * 25) * (1 + tax);

  const rslMonthly = orders * ((sz.rsl_excl + 18) * (1 + tax) + inbound) + bossIncl;
  const scNeMonthly = orders * ((sz.stockcrew_excl + 35) * (1 + tax)) + neIncl;
  const scLlMonthly = orders * ((sz.stockcrew_excl + 35) * (1 + tax)) + llIncl;
  const olNeMonthly = orders * ((sz.openlogi_excl + 18 + 30) * (1 + tax)) + neIncl;
  const olSuffix = sz.openlogi_is_est ? "（※80/100サイズは仮置き単価・個別見積要）" : "";
  const partners = master.logistics_partners || {};

  const list = [
    { id: "fba", name: "Amazon FBA（配送＋30日保管＋納品目安）", shortName: "Amazon FBA", monthly: fbaMonthly, note: "Amazon販売の単価最安。10〜12月は保管費約1.8倍・365日超は最低20円/点。" },
    { id: "rsl", name: "楽天RSL ＋ BOSS（楽天受注OMS無料）", shortName: "楽天RSL＋BOSS", monthly: rslMonthly, note: "365日出荷で『最強翌日配送』対応に最有力。月500件超＆楽天比率高で強み。" },
    { id: "sc_ne", name: "STOCKCREW ＋ ネクストエンジン", shortName: "STOCKCREW＋NE", monthly: scNeMonthly, note: "初期・固定費0円の独立3PL（公開単価積上）。月50〜300件の多モール一元管理で高コスパ。" },
    { id: "sc_ll", name: "STOCKCREW ＋ LOGILESS", shortName: "STOCKCREW＋LOGILESS", monthly: scLlMonthly, note: "OMS・WMS一体型。月500件以上の自動出荷ワークフロー構築に最適。" },
    { id: "ol_ne", name: "オープンロジ ＋ ネクストエンジン", shortName: "オープンロジ＋NE", monthly: olNeMonthly, note: `1個から従量課金で小ロットテスト向き。${olSuffix}` },
    { id: "self", name: "自社発送（契約送料＋資材＋人件費10分・モデル仮定）", shortName: "自社発送（人件費込）", monthly: selfMonthly, note: "梱包人件費（250円/件）まで含めると月50件時点から外注より高コスト。" },
  ].map((item) => ({
    ...item,
    unit: item.monthly / Math.max(1, orders),
    diffVsSelf: item.monthly - selfMonthly,
    affiliate: partners[item.id] || { enabled: false, label: "-", official_url: "", affiliate_url: "" },
  }));

  return list.sort((a, b) => a.monthly - b.monthly);
}

function getCtaProps(aff) {
  if (!aff || (!aff.affiliate_url && !aff.official_url)) return null;
  const hasAffiliateUrl = Boolean(aff.enabled && aff.affiliate_url && aff.affiliate_url.startsWith("http"));
  return {
    href: hasAffiliateUrl ? aff.affiliate_url : aff.official_url,
    label: hasAffiliateUrl ? (aff.pr_label || aff.label) : aff.label,
    cls: hasAffiliateUrl ? "link-cta" : "link-cta neutral",
    rel: hasAffiliateUrl ? "sponsored noopener noreferrer" : "noopener noreferrer",
  };
}

function findRakutenBreakeven(ctx, master) {
  const chById = Object.fromEntries(master.channels.map((c) => [c.id, c]));
  const ganbare = chById["rakuten_ganbare_2027"];
  const std = chById["rakuten_std_2027"];
  if (!ganbare || !std) return 2590000;
  let lo = 500000;
  let hi = 5000000;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const tmp = { ...ctx, salesIncl: mid, orders: Math.max(1, Math.round(mid / ctx.avgOrder)) };
    const cg = calcChannelCost(ganbare, tmp, master).totalIncl;
    const cs = calcChannelCost(std, tmp, master).totalIncl;
    if (cg < cs) lo = mid;
    else hi = mid;
  }
  return Math.round((lo + hi) / 2);
}

function renderSvgChart(ctx, master) {
  const container = document.getElementById("cost-chart-container");
  const legendEl = document.getElementById("chart-legend");
  const noteEl = document.getElementById("chart-breakeven-note");
  if (!container || !legendEl) return;

  const salesPoints = [150000, 300000, 500000, 750000, 1000000, 1500000, 2000000, 2500000, 3000000, 4000000, 5000000];
  const chById = Object.fromEntries(master.channels.map((c) => [c.id, c]));

  const seriesDefs = [
    { id: "rakuten_ganbare_2027", label: "楽天 がんばれ！（改定後）", color: "#dc2626", dashed: false },
    { id: "rakuten_std_2027", label: "楽天 スタンダード（改定後）", color: "#991b1b", dashed: true },
    { id: "yahoo_shopping_2026", label: "Yahoo!ショッピング（有償化後）", color: "#d97706", dashed: false },
    { id: "shopify_basic_yr", label: "Shopify Basic（年払い）", color: "#0d9488", dashed: false },
    { id: "base_std", label: "BASE スタンダード（月額無料）", color: "#64748b", dashed: false },
  ];

  legendEl.innerHTML = seriesDefs
    .map((s) => `<span class="legend-item"><span class="legend-line ${s.dashed ? "dashed" : ""}" style="background:${s.color}"></span>${s.label}</span>`)
    .join("");

  const W = 760;
  const H = 290;
  const pad = { top: 22, right: 24, bottom: 38, left: 52 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const xMin = 150000;
  const xMax = 5000000;
  const yMin = 0;
  const yMax = 30;

  const xOf = (s) => pad.left + ((Math.min(xMax, Math.max(xMin, s)) - xMin) / (xMax - xMin)) * plotW;
  const yOf = (pct) => pad.top + plotH - (Math.min(yMax, Math.max(yMin, pct)) / yMax) * plotH;

  let gridSvg = "";
  [0, 5, 10, 15, 20, 25, 30].forEach((yVal) => {
    const y = yOf(yVal);
    gridSvg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
    gridSvg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${yVal}%</text>`;
  });

  [300000, 1000000, 2000000, 3000000, 4000000, 5000000].forEach((sVal) => {
    const x = xOf(sVal);
    gridSvg += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${H - pad.bottom}" stroke="#f1f5f9" stroke-width="1"/>`;
    gridSvg += `<text x="${x}" y="${H - pad.bottom + 18}" text-anchor="middle" font-size="11" fill="#64748b">${fmtMan(sVal)}</text>`;
  });

  let pathsSvg = "";
  seriesDefs.forEach((s) => {
    const ch = chById[s.id];
    if (!ch) return;
    const pts = salesPoints.map((sp) => {
      const tmpCtx = { ...ctx, salesIncl: sp, orders: Math.max(1, Math.round(sp / ctx.avgOrder)) };
      const r = calcChannelCost(ch, tmpCtx, master);
      const ratio = (r.totalIncl / sp) * 100;
      return [xOf(sp), yOf(ratio)];
    });
    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const dashAttr = s.dashed ? 'stroke-dasharray="6,4"' : "";
    pathsSvg += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.6" ${dashAttr} stroke-linejoin="round" stroke-linecap="round"/>`;
  });

  // Dynamic Rakuten breakeven point
  const beSales = findRakutenBreakeven(ctx, master);
  const beTmp = { ...ctx, salesIncl: beSales, orders: Math.max(1, Math.round(beSales / ctx.avgOrder)) };
  const beRatio = (calcChannelCost(chById["rakuten_ganbare_2027"], beTmp, master).totalIncl / beSales) * 100;
  const bx = xOf(beSales);
  const by = yOf(beRatio);
  const beSvg = `
    <circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4.5" fill="#dc2626" stroke="#fff" stroke-width="1.6"/>
    <text x="${bx.toFixed(1)}" y="${(by - 10).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#991b1b">楽天逆転 約${fmtMan(beSales)}</text>
  `;

  // Current sales vertical indicator
  const clampedSales = Math.min(xMax, Math.max(xMin, ctx.salesIncl));
  const cx = xOf(clampedSales);
  const labelText = ctx.salesIncl > xMax ? `入力 ${fmtMan(ctx.salesIncl)}（右端超）` : `入力月商 ${fmtMan(ctx.salesIncl)}`;
  const isRightSide = cx > W - 155;
  const rectX = isRightSide ? cx - 122 : cx + 4;
  const textX = rectX + 59;
  const markerSvg = `
    <line x1="${cx.toFixed(1)}" y1="${pad.top}" x2="${cx.toFixed(1)}" y2="${H - pad.bottom}" stroke="#0b172a" stroke-width="1.8" stroke-dasharray="4,3"/>
    <rect x="${rectX.toFixed(1)}" y="${pad.top + 1}" width="118" height="20" rx="4" fill="#0b172a"/>
    <text x="${textX.toFixed(1)}" y="${pad.top + 15}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#2dd4bf">${labelText}</text>
  `;

  container.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="月商15万円から500万円までの販路コスト率推移グラフ">
      ${gridSvg}
      ${pathsSvg}
      ${beSvg}
      ${markerSvg}
      <text x="${W / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="#475569">月商（税込・円）</text>
    </svg>
  `;

  if (noteEl) {
    noteEl.textContent = `※現在の入力条件（モバイル比率${Math.round(ctx.mobileRatio * 100)}%）では、楽天市場「がんばれ！」と「スタンダード」の損益分岐点は月商約${fmtMan(beSales)}です。無料カート（BASEスタンダード／STORESフリー）は注文単価${fmtYen(ctx.avgOrder)}で月商約9〜12万円前後に有料カートへ逆転されます。`;
  }
}

function renderVerdictsAndRecovery(ctx, chResults, logResults) {
  const listEl = document.getElementById("verdict-list");
  if (!listEl) return;

  const rGanbare = chResults.find((c) => c.id === "rakuten_ganbare_2027");
  const rStd = chResults.find((c) => c.id === "rakuten_std_2027");
  const bestCart = chResults.find((c) => c.category === "cart");
  const freeBase = chResults.find((c) => c.id === "base_std");
  const bestMultiLog = logResults.find((l) => l.id !== "fba" && l.id !== "self");
  const selfLog = logResults.find((l) => l.id === "self");

  // 2027/2 Hike recovery box (matches user's current Rakuten plan if selected, else optimal Rakuten)
  const useStdForHike = ctx.currentPlan === "rakuten_std_2027" || (ctx.currentPlan !== "rakuten_ganbare_2027" && rStd.totalIncl < rGanbare.totalIncl);
  const hikeMonthlyIncl = useStdForHike ? (90000 - 65000) * 1.1 : (34000 - 25000) * 1.1;
  const hikeAnnualIncl = hikeMonthlyIncl * 12;
  const neededExtraSales = hikeMonthlyIncl / Math.max(0.05, ctx.grossMargin);
  const neededExtraOrders = Math.ceil(neededExtraSales / Math.max(1, ctx.avgOrder));
  const priceIncreasePct = (hikeMonthlyIncl / Math.max(1, ctx.salesIncl)) * 100;
  const priceIncreasePerOrder = hikeMonthlyIncl / Math.max(1, ctx.orders);

  document.getElementById("rec-hike-annual").textContent = `+${fmtYen(hikeAnnualIncl)} /年`;
  document.getElementById("rec-hike-plan").textContent = useStdForHike
    ? `楽天スタンダード（月+${fmtYen(hikeMonthlyIncl)}税込）`
    : `楽天がんばれ！（月+${fmtYen(hikeMonthlyIncl)}税込）`;
  document.getElementById("rec-extra-sales").textContent = `+${fmtYen(neededExtraSales)} /月`;
  document.getElementById("rec-extra-orders").textContent = `粗利率${Math.round(ctx.grossMargin * 100)}%前提（約+${neededExtraOrders}件/月）`;
  document.getElementById("rec-price-up").textContent = `+${priceIncreasePct.toFixed(1)}%`;
  document.getElementById("rec-price-up-detail").textContent = `1注文あたり +${fmtYen(priceIncreasePerOrder)} の単価改定で相殺`;

  const isGanbareBetter = rGanbare.totalIncl <= rStd.totalIncl;
  const rDiff = Math.abs(rGanbare.totalIncl - rStd.totalIncl);
  const v1 = isGanbareBetter
    ? `<li class="v-red"><span class="verdict-tag">楽天プラン判定</span>この月商では<strong>「がんばれ！」がスタンダードより月${fmtYen(rDiff)}（年${fmtYen(rDiff * 12)}）割安</strong>です。月商259万円未満でスタンダード継続中の場合は、6月の満額適用前にダウングレード検討が有効です。</li>`
    : `<li class="v-red"><span class="verdict-tag">楽天プラン判定</span>損益分岐点を超えているため<strong>「スタンダード」ががんばれ！より月${fmtYen(rDiff)}（年${fmtYen(rDiff * 12)}）割安</strong>です。値上げ分は単価+${priceIncreasePct.toFixed(1)}%または月商+${fmtYen(neededExtraSales)}で回収設計を行います。</li>`;

  const freeDiffAnnual = (freeBase.totalIncl - bestCart.totalIncl) * 12;
  const v2 = freeDiffAnnual > 0
    ? `<li class="v-teal"><span class="verdict-tag">自社EC最適化</span>自社カート最安は<strong>「${bestCart.short_name}」（月${fmtYen(bestCart.totalIncl)}・売上比${fmtPct((bestCart.totalIncl / ctx.salesIncl) * 100)}）</strong>。月額無料のBASEスタンダードと比べ、<strong>年間${fmtYen(freeDiffAnnual)}</strong>の固定＋変動コスト差が出ます。</li>`
    : `<li class="v-teal"><span class="verdict-tag">自社EC最適化</span>この売上規模では固定費ゼロの<strong>「${bestCart.short_name}」</strong>が最安です。月商9〜12万円を超えるタイミングで有料カート（Shopify Basic等）へ切り替えると利益が逆転します。</li>`;

  const monthlySavedLog = selfLog.monthly - bestMultiLog.monthly;
  const savedHours = (ctx.orders * 10) / 60;
  const v3 = monthlySavedLog > 0
    ? `<li class="v-amber"><span class="verdict-tag">物流＋OMS</span>月${ctx.orders.toLocaleString("ja-JP")}件出荷なら、自社発送より<strong>「${bestMultiLog.shortName}」が月${fmtYen(monthlySavedLog)}（年${fmtYen(monthlySavedLog * 12)}）割安</strong>。さらに月あたり約<strong>${savedHours.toFixed(1)}時間</strong>の梱包・出荷作業を削減できます。</li>`
    : `<li class="v-amber"><span class="verdict-tag">物流＋OMS</span>月${ctx.orders.toLocaleString("ja-JP")}件の小規模帯では自社発送も選択肢ですが、月50件に近づくと外注（${bestMultiLog.shortName}等）が総単価で逆転します。</li>`;

  const bestRakuten = isGanbareBetter ? rGanbare : rStd;
  const shift30pctSaving = ((bestRakuten.totalIncl - bestCart.totalIncl) * 0.3) * 12;
  const v4 = `<li><span class="verdict-tag">リピート移行</span>モール獲得客の<strong>30%を自社EC（${bestCart.short_name}）でリピート化</strong>できた場合だけでも、単純計算で年間約<strong>${fmtYen(shift30pctSaving)}</strong>の粗利改善余地が生まれます。</li>`;

  listEl.innerHTML = v1 + v2 + v3 + v4;
}

function renderLogisticsBars(logResults) {
  const el = document.getElementById("logistics-bars");
  if (!el) return;
  const maxUnit = Math.max(...logResults.map((x) => x.unit), 1000);
  el.innerHTML = logResults
    .map((item, idx) => {
      const pct = Math.min(100, (item.unit / maxUnit) * 100);
      const color = item.id === "self" ? "#dc2626" : idx === 0 ? "#0d9488" : "#1e3a5f";
      return `
        <div class="lbar-row">
          <div class="lbar-name">${item.shortName}</div>
          <div class="lbar-track"><div class="lbar-fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
          <div class="lbar-val" style="color:${color}">${fmtYen(item.unit)}/件</div>
        </div>
      `;
    })
    .join("");
}

function renderKeihyouChecker() {
  const isNew = document.getElementById("kh-new-item").value === "under8w";
  const elapsedWrap = document.getElementById("kh-elapsed-wrap");
  elapsedWrap.hidden = !isNew;

  const baseWindow = isNew ? Math.max(1, Math.min(55, Number(document.getElementById("kh-elapsed-days").value) || 28)) : 56;
  const minMajority = Math.floor(baseWindow / 2) + 1;
  const soldDays = Math.max(0, Math.min(baseWindow, Number(document.getElementById("kh-sold-days").value) || 0));
  const lastSold = Math.max(0, Number(document.getElementById("kh-last-sold").value) || 0);

  const c1 = soldDays >= minMajority;
  const c2 = soldDays >= 14;
  const c3 = lastSold <= 14;
  const allPass = c1 && c2 && c3;

  const box = document.getElementById("kh-result-box");
  const badge = document.getElementById("kh-status-badge");
  const summary = document.getElementById("kh-summary-text");
  const checks = document.getElementById("kh-check-list");

  box.className = `keihyou-result ${allPass ? "is-ok" : "is-ng"}`;
  badge.textContent = allPass ? "✅ 判定：OK（通常価格の二重価格表示 要件クリア）" : "⚠️ 判定：NG（有利誤認・二重価格違反リスクあり）";

  if (allPass) {
    summary.textContent = `直前${baseWindow}日間の販売実績・最終販売日の3条件を満たしています。販売価格の画面スクショ・受注ログ等の証跡を保存してセールを実施してください。`;
  } else {
    const reasons = [];
    if (!c1) reasons.push(`過半（${minMajority}日以上）にあと${minMajority - soldDays}日不足`);
    if (!c2) reasons.push(`通算14日以上にあと${14 - soldDays}日不足`);
    if (!c3) reasons.push(`最終販売日から14日超（${lastSold}日前）が経過`);
    summary.textContent = `このまま「当店通常価格」を表示すると景表法違反リスクがあります（${reasons.join("／")}）。通常価格表示は避け、単独セール価格またはクーポン訴求へ切り替えてください。`;
  }

  checks.innerHTML = `
    <li class="${c1 ? "pass" : "fail"}">${c1 ? "✓" : "✕"} 条件① 過半ルール：${soldDays}日 / 必要 ${minMajority}日以上（対象期間${baseWindow}日）</li>
    <li class="${c2 ? "pass" : "fail"}">${c2 ? "✓" : "✕"} 条件② 通算ルール：${soldDays}日 / 必要 14日以上</li>
    <li class="${c3 ? "pass" : "fail"}">${c3 ? "✓" : "✕"} 条件③ 直近ルール：最終販売 ${lastSold}日前 / 基準 14日以内</li>
  `;
}

function applyUrlParams() {
  const p = new URLSearchParams(window.location.search);
  const setVal = (id, key) => {
    if (p.has(key) && document.getElementById(id)) {
      document.getElementById(id).value = p.get(key);
    }
  };
  setVal("monthly-sales", "sales");
  setVal("current-plan", "plan");
  setVal("avg-order", "aov");
  setVal("gross-margin", "margin");
  setVal("amazon-cat", "cat");
  setVal("pkg-size", "size");
  setVal("season-mode", "season");
  setVal("rakuten-ratio", "rr");
  setVal("mobile-ratio", "mr");
}

function buildShareUrl(ctx) {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("sales", String(ctx.salesIncl));
  url.searchParams.set("plan", ctx.currentPlan);
  url.searchParams.set("aov", String(ctx.avgOrder));
  url.searchParams.set("margin", String(Math.round(ctx.grossMargin * 100)));
  url.searchParams.set("cat", ctx.amazonCatId);
  url.searchParams.set("size", ctx.sizeKey);
  url.searchParams.set("season", ctx.seasonMode);
  url.searchParams.set("rr", String(Math.round(ctx.rakutenRatio * 100)));
  url.searchParams.set("mr", String(Math.round(ctx.mobileRatio * 100)));
  return url.toString();
}

function exportCsv(snapshot) {
  if (!snapshot) return;
  const { ctx, chResults, logResults } = snapshot;
  const rows = [
    ["EC実務OSラボ 4販路・物流 損益分岐試算レポート"],
    ["想定月商(税込)", ctx.salesIncl, "平均注文単価(税込)", ctx.avgOrder, "月間注文数", ctx.orders, "粗利率(%)", Math.round(ctx.grossMargin * 100)],
    [],
    ["【4販路・全11プラン比較（税込）】"],
    ["種別", "販路・プラン", "固定費(税込)", "変動費(税込)", "月間総コスト(税込)", "売上比率(%)", "販路後粗利(物流前)"],
  ];
  chResults.forEach((r) => {
    const ratio = ((r.totalIncl / ctx.salesIncl) * 100).toFixed(2);
    const profit = Math.round(ctx.salesIncl * ctx.grossMargin - r.totalIncl);
    rows.push([r.category === "mall" ? "モール" : "自社EC", r.name, Math.round(r.fixedIncl), Math.round(r.varIncl), Math.round(r.totalIncl), ratio, profit]);
  });
  rows.push([], ["【物流代行＋OMS比較（税込）】"], ["構成", "1出荷あたり総単価", "月間総コスト", "自社発送比差額"]);
  logResults.forEach((l) => {
    rows.push([l.name, Math.round(l.unit), Math.round(l.monthly), Math.round(l.diffVsSelf)]);
  });

  const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `ec-profit-sim_${ctx.salesIncl}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("試算レポートCSVを保存しました");
}

async function loadMasterWithAffiliates() {
  const res = await fetch("./data/pricing-master.json");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const master = await res.json();

  // Merge optional dedicated affiliate-links.json if present
  try {
    const affRes = await fetch("./data/affiliate-links.json");
    if (affRes.ok) {
      const aff = await affRes.json();
      if (aff.channels) {
        master.channels.forEach((ch) => {
          const overrideUrl = aff.channels[ch.id];
          if (overrideUrl && overrideUrl.startsWith("http")) {
            ch.affiliate.enabled = true;
            ch.affiliate.affiliate_url = overrideUrl;
          }
        });
      }
      if (aff.logistics && master.logistics_partners) {
        Object.entries(aff.logistics).forEach(([k, url]) => {
          if (url && url.startsWith("http") && master.logistics_partners[k]) {
            master.logistics_partners[k].enabled = true;
            master.logistics_partners[k].affiliate_url = url;
          }
        });
      }
    }
  } catch {
    // Graceful fallback if affiliate-links.json does not exist
  }
  return master;
}

async function init() {
  renderDeadlines();
  let master;
  try {
    master = await loadMasterWithAffiliates();
  } catch {
    document.getElementById("last-verified").textContent = "データ読込エラー";
    document.getElementById("verdict-list").innerHTML = `<li class="v-red">料金マスタ（public/data/pricing-master.json）の読み込みに失敗しました。配置パスをご確認ください。</li>`;
    return;
  }

  document.getElementById("last-verified").textContent = master.last_verified_at;

  const ctaStores = document.getElementById("cta-stores");
  const ctaBooth = document.getElementById("cta-booth");
  const ctaArticle = document.getElementById("cta-article");
  if (master.kit_cta.stores_url) ctaStores.href = master.kit_cta.stores_url;
  else ctaStores.hidden = true;
  if (master.kit_cta.booth_url) {
    ctaBooth.href = master.kit_cta.booth_url;
    ctaBooth.hidden = false;
  } else {
    ctaBooth.hidden = true;
  }
  if (master.kit_cta.note_article_url || master.kit_cta.note_entry_url) {
    ctaArticle.href = master.kit_cta.note_article_url || master.kit_cta.note_entry_url;
  }

  const catSel = document.getElementById("amazon-cat");
  master.amazon_categories.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = c.label;
    if (c.id === "sports_hobby") opt.selected = true;
    catSel.appendChild(opt);
  });

  const sizeSel = document.getElementById("pkg-size");
  Object.entries(master.logistics.sizes).forEach(([k, v]) => {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = v.label;
    if (k === "size60") opt.selected = true;
    sizeSel.appendChild(opt);
  });

  applyUrlParams();

  const salesInput = document.getElementById("monthly-sales");
  const salesSlider = document.getElementById("monthly-sales-slider");
  salesSlider.value = Math.min(5000000, Math.max(100000, Number(salesInput.value) || 1000000));

  const syncPresetActive = (val) => {
    document.querySelectorAll(".preset").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.sales) === Number(val));
    });
  };

  const render = () => {
    const salesIncl = Math.max(10000, Number(salesInput.value) || 1000000);
    const avgOrder = Math.max(100, Number(document.getElementById("avg-order").value) || 5000);
    const grossMargin = Math.min(99, Math.max(1, Number(document.getElementById("gross-margin").value) || 45)) / 100;
    const orders = Math.max(1, Math.round(salesIncl / avgOrder));
    const currentPlan = document.getElementById("current-plan").value;
    document.getElementById("calc-orders").textContent = orders.toLocaleString("ja-JP");
    syncPresetActive(salesIncl);

    const ctx = {
      salesIncl,
      currentPlan,
      avgOrder,
      orders,
      grossMargin,
      amazonCatId: catSel.value,
      sizeKey: sizeSel.value,
      seasonMode: document.getElementById("season-mode").value,
      rakutenRatio: (Number(document.getElementById("rakuten-ratio").value) || 50) / 100,
      mobileRatio: (Number(document.getElementById("mobile-ratio").value) || 75) / 100,
    };

    const chResults = master.channels
      .map((ch) => calcChannelCost(ch, ctx, master))
      .sort((a, b) => a.totalIncl - b.totalIncl);

    const bestCart = chResults.find((c) => c.category === "cart");
    const bestMall = chResults.find((c) => c.category === "mall");
    const bestRakuten = chResults.filter((c) => c.id.startsWith("rakuten_"))[0];
    const currentObj = chResults.find((c) => c.id === currentPlan) || bestRakuten;
    const annualDiff = (currentObj.totalIncl - bestCart.totalIncl) * 12;

    document.getElementById("best-cart-name").textContent = bestCart.short_name;
    document.getElementById("best-cart-detail").textContent = `月間 ${fmtYen(bestCart.totalIncl)}（売上比 ${fmtPct((bestCart.totalIncl / salesIncl) * 100)}）`;
    const bestCartCta = getCtaProps(bestCart.affiliate);
    document.getElementById("best-cart-cta-wrap").innerHTML = bestCartCta
      ? `<a class="${bestCartCta.cls}" href="${bestCartCta.href}" target="_blank" rel="${bestCartCta.rel}">${bestCartCta.label} →</a>`
      : "";

    document.getElementById("best-mall-name").textContent = bestMall.short_name;
    document.getElementById("best-mall-detail").textContent = `月間 ${fmtYen(bestMall.totalIncl)}（売上比 ${fmtPct((bestMall.totalIncl / salesIncl) * 100)}）`;

    const isNewStore = currentPlan === "new_store";
    document.getElementById("saving-label").textContent = isNewStore
      ? "自社EC選択による年間手数料差（対楽天）"
      : `${currentObj.short_name}→自社EC切替の年間差額`;
    document.getElementById("annual-saving").textContent = annualDiff > 0 ? fmtYen(annualDiff) : "最安水準";
    document.getElementById("saving-detail").textContent = annualDiff > 0
      ? `${currentObj.short_name} → ${bestCart.short_name} 切替時の年間手数料差`
      : `現在の${currentObj.short_name}はすでに最安帯です`;

    const logResults = calcLogisticsOptions(ctx, master);
    renderVerdictsAndRecovery(ctx, chResults, logResults);
    renderSvgChart(ctx, master);
    renderLogisticsBars(logResults);

    const filteredCh = activeFilter === "all" ? chResults : chResults.filter((r) => r.category === activeFilter);
    const tbody = document.querySelector("#channel-table tbody");
    tbody.innerHTML = "";
    const maxRatio = Math.max(...chResults.map((r) => (r.totalIncl / salesIncl) * 100), 25);

    filteredCh.forEach((r, idx) => {
      const ratio = (r.totalIncl / salesIncl) * 100;
      const profitAfterChannel = salesIncl * grossMargin - r.totalIncl;
      const isCurrent = r.id === currentPlan;
      const tr = document.createElement("tr");
      if (isCurrent) tr.className = "row-current";
      else if (idx === 0) tr.className = "row-best";

      const tag = r.category === "mall" ? '<span class="tag-mall">モール</span>' : '<span class="tag-cart">自社EC</span>';
      const bestTag = idx === 0 ? '<span class="tag-best">最安</span>' : "";
      const curTag = isCurrent ? '<span class="tag-current">現在利用中</span>' : "";
      const barColor = r.id.startsWith("rakuten") ? "#dc2626" : r.id.startsWith("yahoo") ? "#d97706" : r.category === "mall" ? "#eab308" : "#0d9488";
      const cta = getCtaProps(r.affiliate);

      tr.innerHTML = `
        <td>${tag}<strong>${r.name}</strong>${bestTag}${curTag}<div class="cell-note">${r.notes}</div></td>
        <td class="num">${fmtYen(r.fixedIncl)}</td>
        <td class="num">${fmtYen(r.varIncl)}</td>
        <td class="num"><strong>${fmtYen(r.totalIncl)}</strong></td>
        <td class="num">
          ${fmtPct(ratio)}
          <div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, (ratio / maxRatio) * 100)}%;background:${barColor}"></div></div>
        </td>
        <td class="num" style="color:${profitAfterChannel < 0 ? "#dc2626" : "#0f766e"}"><strong>${fmtYen(profitAfterChannel)}</strong></td>
        <td class="no-print">${cta ? `<a class="${cta.cls}" href="${cta.href}" target="_blank" rel="${cta.rel}">${cta.label}</a>` : "-"}</td>
      `;
      tbody.appendChild(tr);
    });

    const bestMulti = logResults.find((x) => x.id !== "fba" && x.id !== "self");
    document.getElementById("logistics-verdict").textContent =
      `月間${orders.toLocaleString("ja-JP")}件出荷時の多モール物流最安構成は「${bestMulti.name}」（${fmtYen(bestMulti.unit)}/件・月${fmtYen(bestMulti.monthly)}）です。${master.logistics.assumptions_note}`;

    const lbody = document.querySelector("#logistics-table tbody");
    lbody.innerHTML = "";
    logResults.forEach((item, idx) => {
      const tr = document.createElement("tr");
      if (idx === 0) tr.className = "row-best";
      const diffColor = item.diffVsSelf < 0 ? "#0f766e" : "#64748b";
      const diffSign = item.diffVsSelf > 0 ? "+" : "";
      const lcta = getCtaProps(item.affiliate);
      tr.innerHTML = `
        <td><strong>${item.name}</strong></td>
        <td class="num"><strong>${fmtYen(item.unit)} /件</strong></td>
        <td class="num">${fmtYen(item.monthly)}</td>
        <td class="num" style="color:${diffColor}"><strong>${diffSign}${fmtYen(item.diffVsSelf)}</strong></td>
        <td class="cell-note">${item.note}</td>
        <td class="no-print">${lcta ? `<a class="${lcta.cls}" href="${lcta.href}" target="_blank" rel="${lcta.rel}">${lcta.label}</a>` : "-"}</td>
      `;
      lbody.appendChild(tr);
    });

    lastSnapshot = { ctx, chResults, logResults, bestCart, bestMall, currentObj, annualDiff };
  };

  salesSlider.addEventListener("input", () => {
    salesInput.value = salesSlider.value;
    render();
  });
  salesInput.addEventListener("input", () => {
    const v = Number(salesInput.value) || 0;
    if (v >= 100000 && v <= 5000000) salesSlider.value = v;
    render();
  });

  document.querySelectorAll("#sec-input input:not(#monthly-sales):not(#monthly-sales-slider), #sec-input select").forEach((el) => {
    el.addEventListener("input", render);
  });
  document.querySelectorAll("#sec-keihyou input, #sec-keihyou select").forEach((el) => {
    el.addEventListener("input", renderKeihyouChecker);
  });

  document.querySelectorAll(".preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      salesInput.value = btn.dataset.sales;
      salesSlider.value = btn.dataset.sales;
      render();
    });
  });

  document.querySelectorAll(".filter-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeFilter = tab.dataset.filter;
      document.querySelectorAll(".filter-tab").forEach((t) => {
        const isOn = t === tab;
        t.classList.toggle("active", isOn);
        t.setAttribute("aria-selected", String(isOn));
      });
      render();
    });
  });

  document.getElementById("btn-copy-url").addEventListener("click", async () => {
    if (!lastSnapshot) return;
    const shareUrl = buildShareUrl(lastSnapshot.ctx);
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast("この試算条件のURLをコピーしました");
    } catch {
      window.prompt("以下のURLをコピーしてください", shareUrl);
    }
  });

  document.getElementById("btn-export-csv").addEventListener("click", () => exportCsv(lastSnapshot));

  document.getElementById("btn-share-x").addEventListener("click", () => {
    if (!lastSnapshot) return;
    const { ctx, bestCart, currentObj, annualDiff } = lastSnapshot;
    const shareUrl = buildShareUrl(ctx);
    const diffLine = annualDiff > 0 ? `・${currentObj.short_name}→自社EC切替で年間手数料差 ${fmtYen(annualDiff)}` : `・${currentObj.short_name}が最安水準`;
    const text = `【EC4販路コスト診断】月商${fmtMan(ctx.salesIncl)}・単価${fmtYen(ctx.avgOrder)}で試算👇
・自社EC最安：${bestCart.short_name}（月${fmtYen(bestCart.totalIncl)}）
${diffLine}

2026年Yahoo!有償化・2027年楽天値上げ対応の無料シミュレーター #EC運営 #EC実務OSラボ`;
    window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(shareUrl)}`, "_blank", "noopener,noreferrer");
  });

  document.getElementById("btn-print").addEventListener("click", () => window.print());

  render();
  renderKeihyouChecker();
}

init();
