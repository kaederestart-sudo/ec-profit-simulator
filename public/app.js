const fmtYen = (n) => `¥${Math.round(n).toLocaleString("ja-JP")}`;
const fmtPct = (n) => `${n.toFixed(2)}%`;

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

  const list = [
    { name: "Amazon FBA（配送＋30日保管＋納品目安）", monthly: fbaMonthly, note: "Amazon販売の単価最安。10〜12月は保管費約1.8倍・365日超は最低20円/点。" },
    { name: "楽天RSL ＋ BOSS（楽天受注OMS無料）", monthly: rslMonthly, note: "365日出荷で『最強翌日配送』対応に最有力。月500件超＆楽天比率高で強み。" },
    { name: "STOCKCREW ＋ ネクストエンジン", monthly: scNeMonthly, note: "初期・固定費0円の独立3PL（公開単価積上）。月50〜300件の多モール一元管理で高コスパ。" },
    { name: "STOCKCREW ＋ LOGILESS", monthly: scLlMonthly, note: "OMS・WMS一体型。月500件以上の自動出荷ワークフロー構築に最適。" },
    { name: "オープンロジ ＋ ネクストエンジン", monthly: olNeMonthly, note: `1個から従量課金で小ロットテスト向き。${olSuffix}` },
    { name: "自社発送（契約送料＋資材＋人件費10分・モデル仮定）", monthly: selfMonthly, note: "梱包人件費（250円/件）まで含めると月50件時点から外注より高コスト。" },
  ].map((item) => ({
    ...item,
    unit: item.monthly / Math.max(1, orders),
    diffVsSelf: item.monthly - selfMonthly,
  }));

  return list.sort((a, b) => a.monthly - b.monthly);
}

async function init() {
  const res = await fetch("./data/pricing-master.json");
  const master = await res.json();

  document.getElementById("last-verified").textContent = master.last_verified_at;

  const ctaStores = document.getElementById("cta-stores");
  const ctaBooth = document.getElementById("cta-booth");
  const ctaNote = document.getElementById("cta-note");

  if (master.kit_cta.stores_url) {
    ctaStores.href = master.kit_cta.stores_url;
  } else {
    ctaStores.hidden = true;
  }
  if (master.kit_cta.booth_url) {
    ctaBooth.href = master.kit_cta.booth_url;
    ctaBooth.hidden = false;
  } else {
    ctaBooth.hidden = true;
  }
  if (master.kit_cta.note_entry_url) {
    ctaNote.href = master.kit_cta.note_entry_url;
  } else {
    ctaNote.hidden = true;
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

  const render = () => {
    const salesIncl = Math.max(10000, Number(document.getElementById("monthly-sales").value) || 1000000);
    const avgOrder = Math.max(100, Number(document.getElementById("avg-order").value) || 5000);
    const grossMargin = Math.min(99, Math.max(1, Number(document.getElementById("gross-margin").value) || 45)) / 100;
    const orders = Math.max(1, Math.round(salesIncl / avgOrder));
    document.getElementById("calc-orders").textContent = orders.toLocaleString("ja-JP");

    const ctx = {
      salesIncl,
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
    const annualDiff = (bestRakuten.totalIncl - bestCart.totalIncl) * 12;

    document.getElementById("best-cart-name").textContent = bestCart.short_name;
    document.getElementById("best-cart-detail").textContent = `月間 ${fmtYen(bestCart.totalIncl)}（売上比 ${fmtPct((bestCart.totalIncl / salesIncl) * 100)}）`;
    document.getElementById("best-mall-name").textContent = bestMall.short_name;
    document.getElementById("best-mall-detail").textContent = `月間 ${fmtYen(bestMall.totalIncl)}（売上比 ${fmtPct((bestMall.totalIncl / salesIncl) * 100)}）`;
    document.getElementById("annual-saving").textContent = fmtYen(annualDiff);
    document.getElementById("saving-detail").textContent = `${bestRakuten.short_name} → ${bestCart.short_name} 切替時の年間手数料差`;

    const tbody = document.querySelector("#channel-table tbody");
    tbody.innerHTML = "";
    const maxRatio = Math.max(...chResults.map((r) => (r.totalIncl / salesIncl) * 100), 25);

    chResults.forEach((r, idx) => {
      const ratio = (r.totalIncl / salesIncl) * 100;
      const profitAfterChannel = salesIncl * grossMargin - r.totalIncl;
      const tr = document.createElement("tr");
      if (idx === 0) tr.className = "row-best";
      const tag = r.category === "mall" ? '<span class="tag-mall">モール</span>' : '<span class="tag-cart">自社EC</span>';
      const barColor = r.id.startsWith("rakuten") ? "#d93025" : r.id.startsWith("yahoo") ? "#fa903e" : r.category === "mall" ? "#eab308" : "#1a73e8";

      // アフィリエイトURL設定済みならPRリンク、未設定なら公式ページへ安全に誘導（リンク切れ防止）
      const hasAffiliateUrl = Boolean(r.affiliate.enabled && r.affiliate.affiliate_url && r.affiliate.affiliate_url.startsWith("http"));
      const targetUrl = hasAffiliateUrl ? r.affiliate.affiliate_url : r.affiliate.official_url;
      const linkLabel = hasAffiliateUrl ? (r.affiliate.pr_label || r.affiliate.label) : r.affiliate.label;
      const ctaClass = hasAffiliateUrl ? "link-cta" : "link-cta neutral";
      const relAttr = hasAffiliateUrl ? "sponsored noopener noreferrer" : "noopener noreferrer";

      tr.innerHTML = `
        <td>${tag}<strong>${r.name}</strong><div style="font-size:0.75rem;color:#575b5f">${r.notes}</div></td>
        <td class="num">${fmtYen(r.fixedIncl)}</td>
        <td class="num">${fmtYen(r.varIncl)}</td>
        <td class="num"><strong>${fmtYen(r.totalIncl)}</strong></td>
        <td class="num">
          ${fmtPct(ratio)}
          <div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, (ratio / maxRatio) * 100)}%;background:${barColor}"></div></div>
        </td>
        <td class="num" style="color:${profitAfterChannel < 0 ? "#d93025" : "#0f766e"}"><strong>${fmtYen(profitAfterChannel)}</strong></td>
        <td><a class="${ctaClass}" href="${targetUrl}" target="_blank" rel="${relAttr}">${linkLabel}</a></td>
      `;
      tbody.appendChild(tr);
    });

    const logResults = calcLogisticsOptions(ctx, master);
    const bestMulti = logResults.find((x) => !x.name.startsWith("Amazon FBA") && !x.name.startsWith("自社発送"));
    document.getElementById("logistics-verdict").textContent =
      `月間${orders.toLocaleString("ja-JP")}件出荷時の多モール物流最安構成は「${bestMulti.name}」（${fmtYen(bestMulti.unit)}/件・月${fmtYen(bestMulti.monthly)}）です。${master.logistics.assumptions_note}`;

    const lbody = document.querySelector("#logistics-table tbody");
    lbody.innerHTML = "";
    logResults.forEach((item, idx) => {
      const tr = document.createElement("tr");
      if (idx === 0) tr.className = "row-best";
      const diffColor = item.diffVsSelf < 0 ? "#0f766e" : "#575b5f";
      const diffSign = item.diffVsSelf > 0 ? "+" : "";
      tr.innerHTML = `
        <td><strong>${item.name}</strong></td>
        <td class="num"><strong>${fmtYen(item.unit)} /件</strong></td>
        <td class="num">${fmtYen(item.monthly)}</td>
        <td class="num" style="color:${diffColor}">${diffSign}${fmtYen(item.diffVsSelf)}</td>
        <td style="font-size:0.82rem;color:#575b5f">${item.note}</td>
      `;
      lbody.appendChild(tr);
    });
  };

  document.querySelectorAll("input, select").forEach((el) => el.addEventListener("input", render));
  document.querySelectorAll(".preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("monthly-sales").value = btn.dataset.sales;
      render();
    });
  });
  render();
}

init();
