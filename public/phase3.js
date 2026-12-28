/* Phase 3 — موقع العراق (7ayawi)
 * 1) المساعد الاستراتيجي الذكي (Gemini AI Chat + التقرير الفوري للأرقام الحية)
 * 2) محاكي القتال والعتاد (8h / 24h) + مُحسّن الشركات والمنتجات (G/PP) من أسعار السوق الحية
 * 3) وضع مبسّط / متقدّم (Simple / Advanced Mode)
 */
(function () {
  const MODE_KEY = "iraq_warera_simple_mode";
  const CHAT_KEY = "iraq_warera_ai_chat_v1";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  };

  /** Safely renders plain text with minimal bold (**text**) and line breaks without raw HTML injection */
  function formatSafeText(raw) {
    return esc(raw)
      .replace(/\*\*([^*\n]{1,200})\*\*/g, "<strong>$1</strong>")
      .replace(/\n/g, "<br>");
  }

  const ITEM_AR = {
    limestone: "حجر جيري", grain: "حبوب", livestock: "ماشية", fish: "سمك",
    iron: "حديد", coca: "كوكا", lead: "رصاص", petroleum: "بترول خام",
    wood: "خشب", concrete: "خرسانة", steel: "فولاذ", bread: "خبز",
    steak: "ستيك", cookedFish: "سمك مطبوخ", lightAmmo: "ذخيرة خفيفة",
    ammo: "ذخيرة متوسطة", heavyAmmo: "ذخيرة ثقيلة", oil: "نفط مكرر",
    paper: "ورق", cocain: "منشّط",
  };

  const QUICK_PROMPTS = [
    "لخّص وضع العراق الآن وأعطني أهم 3 أولويات.",
    "رشّح لي أفضل كايد اقتصادي من مقالات WarEra واشرحه بالعراقي.",
    "اكتب لي إعلان ديسكورد عاجل وجاهز للنسخ لتوجيه المقاتلين اليوم.",
    "ما أفضل استثمار للشركات العراقية حالياً حسب أسعار السوق؟",
    "ما أقرب مورد استراتيجي للتوسع وكيف نتعامل مع المخابئ؟",
    "كيف نرفع نشاط اللاعبين الجدد ونمنع أخطاء توزيع المهارات؟",
  ];

  function loadChat() {
    try {
      const v = JSON.parse(localStorage.getItem(CHAT_KEY) || "[]");
      return Array.isArray(v) ? v.slice(-20) : [];
    } catch {
      return [];
    }
  }
  function saveChat(list) {
    try { localStorage.setItem(CHAT_KEY, JSON.stringify(list.slice(-20))); } catch {}
  }

  const p3 = {
    simSub: "combat", // combat | economy
    sim: {
      hours: 8,
      attack: 120,
      maxHp: 100,
      hpPerHit: 10,
      critChance: 15,
      critDmg: 100,
      ammoType: "ammo", // none | lightAmmo | ammo | heavyAmmo
      foodType: "bread", // bread | steak | cookedFish
      pillBonus: 0, // 0 | 20 | 35
      hitsPerHour: 12,
      bountyPer1k: 0.05,
      lootBonusPer1k: 0.02,
      workers: 5,
      ppPerWorker: 40,
      toolBonusPct: 10,
    },
    advisorOpen: false,
    advisorTab: "ai", // ai | kb | guides | brief
    aiFastMode: true, // Instant Knowledge Bank first (<50ms), fallback/upgrade to Gemini
    aiMessages: loadChat(),
    aiLoading: false,
    aiErr: "",
    aiStatus: null, // { configured, model, guidesCount, kbCount, pricesLoaded }
    kbList: [],
    kbLoading: false,
    kbSearch: "",
    guidesList: [],
    guidesLoading: false,
    guidesErr: "",
    guideStyle: "auto", // auto | iraqi | fusha | summary
    guideResult: null, // { title, url, detectedLanguage, operation, reply }
    guideTranslating: false,
    guidePasteTitle: "",
    guidePasteText: "",
    simpleMode: localStorage.getItem(MODE_KEY) === "1",
    helpers: {
      showToast: (m) => alert(m),
      getAppData: () => null,
      getCurrentTab: () => "overview",
      rerender: () => {},
    },
  };

  function toast(msg) { p3.helpers.showToast?.(msg); }
  async function copyText(txt, ok = "تم النسخ لديسكورد!") {
    try { await navigator.clipboard.writeText(txt); toast(ok); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = txt; document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); ta.remove(); toast(ok);
    }
  }

  function applySimpleMode() {
    document.documentElement.classList.toggle("simple-mode", p3.simpleMode);
    const btn = document.getElementById("p3-mode-toggle");
    if (btn) {
      btn.classList.toggle("active", p3.simpleMode);
      const lbl = btn.querySelector(".btn-label");
      if (lbl) lbl.textContent = p3.simpleMode ? "وضع مبسّط" : "وضع متقدّم";
    }
  }

  /* ===================== SIMULATOR & G/PP OPTIMIZER ===================== */
  function calcCombatSim() {
    const intel = window.Phase2?.getIntel?.();
    const prices = intel?.burn?.prices || {};
    const s = p3.sim;
    const ammoMult = { none: 1, lightAmmo: 1.1, ammo: 1.25, heavyAmmo: 1.45 }[s.ammoType] || 1;
    const ammoPrice = s.ammoType === "none" ? 0 : Number(prices[s.ammoType] ?? { lightAmmo: 0.21, ammo: 0.82, heavyAmmo: 3.12 }[s.ammoType]);
    const foodPrice = Number(prices[s.foodType] ?? { bread: 1.58, steak: 3.73, cookedFish: 6.5 }[s.foodType]);
    const foodHealPct = { bread: 10, steak: 20, cookedFish: 35 }[s.foodType] || 10;

    const totalHits = Math.max(1, Math.round(s.hours * s.hitsPerHour));
    const critFactor = 1 + (Math.min(100, Math.max(0, s.critChance)) / 100) * (Math.max(0, s.critDmg) / 100);
    const avgHitDmg = s.attack * ammoMult * (1 + s.pillBonus / 100) * critFactor;
    const totalDmg = avgHitDmg * totalHits;

    const maxHp = Math.max(50, Number(s.maxHp || 100));
    const hpPerHit = Math.max(1, Number(s.hpPerHit || 10));
    const hpRestoredPerFood = (maxHp * foodHealPct) / 100;
    const foodNeeded = Math.ceil((totalHits * hpPerHit) / Math.max(1, hpRestoredPerFood));
    const ammoCost = totalHits * ammoPrice;
    const foodCost = foodNeeded * foodPrice;
    const totalCost = ammoCost + foodCost;
    const bountyRev = (totalDmg / 1000) * s.bountyPer1k;
    const lootRev = (totalDmg / 1000) * s.lootBonusPer1k;
    const totalRev = bountyRev + lootRev;
    const net = totalRev - totalCost;
    const costPer1k = totalDmg > 0 ? totalCost / (totalDmg / 1000) : 0;

    return { totalHits, avgHitDmg, totalDmg, foodNeeded, hpRestoredPerFood, maxHp, hpPerHit, ammoCost, foodCost, totalCost, bountyRev, lootRev, totalRev, net, costPer1k, ammoPrice, foodPrice, livePrices: Boolean(intel?.burn?.prices) };
  }

  function renderSimTab() {
    window.Phase2?.ensureIntel?.();
    const intel = window.Phase2?.getIntel?.();
    const iState = window.Phase2?.getIntelState?.() || {};
    const items = intel?.burn?.economyItems || [];

    const combatView = (() => {
      const r = calcCombatSim();
      const s = p3.sim;
      return `
        <div class="p3-profit-banner ${r.net >= 0 ? "pos" : "neg"}">
          <div>
            <div style="font-size:0.82rem;color:var(--text-muted);font-weight:700">النتيجة المتوقعة لجلسة ${s.hours} ساعات (${r.livePrices ? "أسعار السوق الحية" : "أسعار مرجعية — انتظر تحميل البيانات"})</div>
            <div class="mono" style="font-size:1.5rem;font-weight:900;color:${r.net >= 0 ? "#34d399" : "#f87171"}">${r.net >= 0 ? "+" : ""}$${fmtShort(r.net)} صافي</div>
          </div>
          <div class="p2-btn-row">
            <button type="button" class="p2-btn-ghost" data-p3-preset="8">8 ساعات</button>
            <button type="button" class="p2-btn-ghost" data-p3-preset="24">24 ساعة</button>
            <button type="button" class="btn-primary" id="p3-sim-copy">📋 نسخ لديسكورد</button>
          </div>
        </div>

        <div class="p1-kpi-grid">
          <div class="p1-kpi gold"><span class="p1-kpi-label">إجمالي الضرر المتوقع</span><span class="p1-kpi-val mono">${fmtShort(r.totalDmg)}</span><span class="p1-kpi-sub">${fmt(r.totalHits)} ضربة · متوسط ${fmtShort(r.avgHitDmg)}</span></div>
          <div class="p1-kpi crimson"><span class="p1-kpi-label">إجمالي التكلفة</span><span class="p1-kpi-val mono">$${fmtShort(r.totalCost)}</span><span class="p1-kpi-sub">ذخيرة: $${fmtShort(r.ammoCost)} · أكل: $${fmtShort(r.foodCost)} (${r.foodNeeded} · +${r.hpRestoredPerFood.toFixed(0)} HP)</span></div>
          <div class="p1-kpi emerald"><span class="p1-kpi-label">العائد المتوقع</span><span class="p1-kpi-val mono">$${fmtShort(r.totalRev)}</span><span class="p1-kpi-sub">بونتي: $${fmtShort(r.bountyRev)} · لوت: $${fmtShort(r.lootRev)}</span></div>
          <div class="p1-kpi cyan"><span class="p1-kpi-label">تكلفة كل 1K ضرر</span><span class="p1-kpi-val mono">$${r.costPer1k.toFixed(3)}</span><span class="p1-kpi-sub">نقطة التعادل: $${r.costPer1k.toFixed(3)} / 1K</span></div>
        </div>

        <section class="p2-card">
          <div class="p2-section-title" style="margin-bottom:10px">⚙️ إعدادات البيلد والمحاكي</div>
          <div class="p3-sim-grid">
            <div class="p2-field"><label>الهجوم (Attack)</label><input class="p2-input mono" type="number" id="p3-attack" value="${s.attack}" /></div>
            <div class="p2-field"><label>أقصى صحة (Max HP)</label><input class="p2-input mono" type="number" min="50" id="p3-maxhp" value="${s.maxHp}" /></div>
            <div class="p2-field"><label>استهلاك HP / ضربة</label><input class="p2-input mono" type="number" min="1" id="p3-hpph" value="${s.hpPerHit}" /></div>
            <div class="p2-field"><label>فرصة الحرجة %</label><input class="p2-input mono" type="number" id="p3-crit" value="${s.critChance}" /></div>
            <div class="p2-field"><label>ضرر الحرجة %</label><input class="p2-input mono" type="number" id="p3-critdmg" value="${s.critDmg}" /></div>
            <div class="p2-field"><label>ضربات / ساعة</label><input class="p2-input mono" type="number" id="p3-hph" value="${s.hitsPerHour}" /></div>
            <div class="p2-field"><label>نوع الذخيرة</label>
              <select class="p2-select" id="p3-ammo">
                <option value="none" ${s.ammoType === "none" ? "selected" : ""}>بدون ذخيرة</option>
                <option value="lightAmmo" ${s.ammoType === "lightAmmo" ? "selected" : ""}>خفيفة (+10%)</option>
                <option value="ammo" ${s.ammoType === "ammo" ? "selected" : ""}>متوسطة (+25%)</option>
                <option value="heavyAmmo" ${s.ammoType === "heavyAmmo" ? "selected" : ""}>ثقيلة (+45%)</option>
              </select>
            </div>
            <div class="p2-field"><label>نوع الأكل</label>
              <select class="p2-select" id="p3-food">
                <option value="bread" ${s.foodType === "bread" ? "selected" : ""}>خبز (+10% من Max HP)</option>
                <option value="steak" ${s.foodType === "steak" ? "selected" : ""}>ستيك (+20% من Max HP)</option>
                <option value="cookedFish" ${s.foodType === "cookedFish" ? "selected" : ""}>سمك مطبوخ (+35% من Max HP)</option>
              </select>
            </div>
            <div class="p2-field"><label>بونص الحبة %</label>
              <select class="p2-select" id="p3-pill">
                <option value="0" ${s.pillBonus === 0 ? "selected" : ""}>بدون حبة</option>
                <option value="20" ${s.pillBonus === 20 ? "selected" : ""}>+20%</option>
                <option value="35" ${s.pillBonus === 35 ? "selected" : ""}>+35%</option>
              </select>
            </div>
            <div class="p2-field"><label>بونتي لكل 1K ($)</label><input class="p2-input mono" step="0.01" type="number" id="p3-bounty" value="${s.bountyPer1k}" /></div>
            <div class="p2-field"><label>قيمة لوت متوقعة / 1K</label><input class="p2-input mono" step="0.01" type="number" id="p3-loot" value="${s.lootBonusPer1k}" /></div>
          </div>
          <p class="p2-note" style="margin:0">💡 معادلة الأكل الدقيقة: <span class="mono">عدد الأكل = (الضربات × HP/ضربة) ÷ (Max HP × نسبة الشفاء%)</span> — حالياً الحبة الواحدة تعيد <span class="mono">+${r.hpRestoredPerFood.toFixed(1)} HP</span>.</p>
        </section>
      `;
    })();

    const ecoView = (() => {
      const totalDailyPp = p3.sim.workers * p3.sim.ppPerWorker * (1 + p3.sim.toolBonusPct / 100);
      return `
        <section class="p2-card p2-card-gold">
          <div class="p2-section-head">
            <div class="p2-section-title">🏭 مُحسّن الشركات والمنتجات (G/PP — أسعار حية)</div>
            <button type="button" class="p2-btn-ghost" id="p3-eco-copy">📋 نسخ أفضل 5 منتجات</button>
          </div>
          <div class="p3-sim-grid">
            <div class="p2-field"><label>عدد العمال</label><input class="p2-input mono" type="number" id="p3-workers" value="${p3.sim.workers}" /></div>
            <div class="p2-field"><label>إنتاجية العامل (PP/يوم)</label><input class="p2-input mono" type="number" id="p3-ppw" value="${p3.sim.ppPerWorker}" /></div>
            <div class="p2-field"><label>بونص الأدوات %</label><input class="p2-input mono" type="number" id="p3-tool" value="${p3.sim.toolBonusPct}" /></div>
            <div class="p1-kpi emerald" style="margin:0;padding:8px 12px"><span class="p1-kpi-label">إجمالي PP اليومي</span><span class="p1-kpi-val mono">${fmt(Math.round(totalDailyPp))}</span></div>
          </div>
          ${items.length ? `
            <div class="p2-table-scroll">
              <table class="p2-table">
                <thead><tr><th>المنتج</th><th>سعر السوق</th><th>نقاط PP</th><th>تكلفة الخامات</th><th>Gross G/PP</th><th>صافي Net G/PP</th><th>ربح اليوم المقدر</th></tr></thead>
                <tbody>
                  ${items.map((it) => {
                    const dayProfit = it.netGpp * totalDailyPp;
                    return `
                      <tr>
                        <td><strong>${esc(ITEM_AR[it.code] || it.code)}</strong> <span class="mono" style="font-size:0.72rem;color:var(--text-muted)">${esc(it.code)}</span></td>
                        <td class="mono">$${it.price.toFixed(3)}</td>
                        <td class="mono">${it.pp}</td>
                        <td class="mono">${it.inputCost ? "$" + it.inputCost.toFixed(3) : "—"}</td>
                        <td class="mono">$${it.grossGpp.toFixed(3)}</td>
                        <td class="mono ${it.netGpp >= 0 ? "emerald-text" : "crimson-text"}"><strong>$${it.netGpp.toFixed(3)}</strong></td>
                        <td class="mono ${dayProfit >= 0 ? "gold-text" : "crimson-text"}"><strong>$${fmtShort(dayProfit)}</strong></td>
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>
            </div>
          ` : iState.err
            ? `<div class="panel" style="text-align:center"><p class="crimson-text" style="margin-bottom:10px">تعذّر تحميل الأسعار الحية: ${esc(iState.err)}</p><button type="button" class="btn-primary" id="p3-intel-retry">إعادة المحاولة</button></div>`
            : `<div class="loading-box"><div class="spinner"></div><p>جاري تحميل أسعار السوق الحية من WarEra...</p></div>`}
        </section>
      `;
    })();

    const showIntelErr = (p3.simSub === "combat" || p3.simSub === "economy") && iState.err;
    const errBanner = showIntelErr
      ? `<div class="p2-note" style="border-color:rgba(239,68,68,0.45);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><span class="crimson-text">⚠️ تعذّر تحديث الأسعار الحية (${esc(iState.err)}) — تُستخدم أسعار مرجعية مؤقتاً.</span><button type="button" class="p2-btn-ghost" id="p3-intel-retry">↻ إعادة المحاولة</button></div>`
      : "";

    let bodyHtml = ecoView;
    if (p3.simSub === "combat") bodyHtml = combatView;
    else if (p3.simSub === "profit") bodyHtml = window.Phase6?.renderProfitSection?.() || "";
    else if (p3.simSub === "edging") bodyHtml = window.Phase6?.renderEdgingSection?.() || "";
    else if (p3.simSub === "cases") bodyHtml = window.Phase6?.renderCasesCraftingSection?.() || "";
    else if (p3.simSub === "market") bodyHtml = window.Phase6?.renderMarketSection?.() || "";

    return `
      <div class="p1-toolbar">
        <div class="p1-subtabs">
          <button type="button" class="p1-subtab ${p3.simSub === "combat" ? "active" : ""}" data-p3-sub="combat">⚔️ محاكي القتال (8h / 24h)</button>
          <button type="button" class="p1-subtab ${p3.simSub === "profit" ? "active" : ""}" data-p3-sub="profit">💰 ربح المعركة الحية</button>
          <button type="button" class="p1-subtab ${p3.simSub === "edging" ? "active" : ""}" data-p3-sub="edging">⏱️ الاستنزاف (AFK)</button>
          <button type="button" class="p1-subtab ${p3.simSub === "cases" ? "active" : ""}" data-p3-sub="cases">📦 الصناديق والصناعة</button>
          <button type="button" class="p1-subtab ${p3.simSub === "market" ? "active" : ""}" data-p3-sub="market">📈 السوق ودفتر الأوامر</button>
          <button type="button" class="p1-subtab ${p3.simSub === "economy" ? "active" : ""}" data-p3-sub="economy">🏭 مُحسّن الشركات (G/PP)</button>
        </div>
      </div>
      ${errBanner}
      ${bodyHtml}
    `;
  }

  /* ===================== LIVE CONTEXT FOR AI ASSISTANT ===================== */
  function collectLiveContext() {
    const app = p3.helpers.getAppData?.();
    const intel = window.Phase2?.getIntel?.();
    const stock = window.Phase2?.getStock?.() || {};
    const ctx = {
      currentTab: p3.helpers.getCurrentTab?.() || "overview",
      iraq: app?.iraq ? {
        name: app.iraq.name,
        money: app.iraq.money,
        population: app.iraq.currentPopulation,
        activePopulation: app.iraq.rankings?.countryActivePopulation?.value ?? 0,
        development: app.iraq.currentDevelopment,
        taxes: app.iraq.taxes,
      } : null,
      alliance: app?.alliance ? { name: app.alliance.name, memberCount: app.alliance.memberCount } : null,
      government: app?.government ? {
        president: app.government.president?.username || null,
        vicePresident: app.government.vicePresident?.username || null,
        ministersCount: (app.government.ministers || []).length,
      } : null,
      treasuryStock: Number(stock.updatedAt || 0) > 0 ? {
        paper: stock.paper,
        oil: stock.oil,
        orgCoins: stock.orgCoins,
      } : "لم يُدخل المخزون الحقيقي بعد",
      burn: intel?.burn ? {
        oilPerDay: intel.burn.oilPerDay,
        dailyOilCostUsd: intel.burn.dailyOilCostUsd,
        paperPerOrder: intel.burn.paperPerOrder,
        topEconomyItems: (intel.burn.economyItems || []).slice(0, 5).map((it) => ({
          item: ITEM_AR[it.code] || it.code,
          code: it.code,
          price: it.price,
          netGpp: Number(it.netGpp?.toFixed?.(3) || it.netGpp),
        })),
      } : null,
      heatmap: intel?.heatmap ? {
        liveBattlesCount: intel.heatmap.liveCount,
        iraqLiveBattlesCount: intel.heatmap.iraqLiveCount,
        totalLiveBounty: intel.heatmap.totalLiveBounty,
      } : null,
      closestStrategicTargets: (intel?.pathfinder?.closestOverall || []).slice(0, 5).map((t) => ({
        name: t.name,
        resource: t.labelAr,
        hops: t.hops,
        owner: t.ownerName,
        relation: t.ownerRelation,
        totalBunkers: t.totalBunkers,
      })),
      activeBattles: (app?.battles || []).slice(0, 6).map((b) => ({
        attacker: b.attacker?.name,
        defender: b.defender?.name,
        isIraq: b.isIraq,
      })),
    };
    return ctx;
  }

  async function checkAiStatus() {
    if (p3.aiStatus !== null) return;
    try {
      const r = await fetch("/api/ai-advisor?kb=1");
      const data = await r.json();
      p3.aiStatus = data;
      if (Array.isArray(data.knowledgeBase)) p3.kbList = data.knowledgeBase;
      if (p3.advisorOpen) renderAdvisorDrawer();
    } catch {
      p3.aiStatus = { configured: false };
    }
  }

  async function loadKb() {
    if (p3.kbLoading || p3.kbList.length) return;
    p3.kbLoading = true;
    try {
      const r = await fetch("/api/ai-advisor?kb=1");
      const data = await r.json().catch(() => ({}));
      if (Array.isArray(data.knowledgeBase)) p3.kbList = data.knowledgeBase;
      p3.aiStatus = p3.aiStatus || data;
    } catch {}
    finally {
      p3.kbLoading = false;
      if (p3.advisorOpen) renderAdvisorDrawer();
    }
  }

  async function loadGuides(force) {
    if (p3.guidesLoading || (p3.guidesList.length && !force)) return;
    p3.guidesLoading = true;
    p3.guidesErr = "";
    if (p3.advisorOpen) renderAdvisorDrawer();
    try {
      const r = await fetch("/api/ai-advisor?guides=1");
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      p3.aiStatus = {
        configured: Boolean(data.configured),
        model: data.model,
        guidesCount: data.guidesCount || (data.guides || []).length,
        pricesLoaded: Boolean(data.pricesLoaded),
        lastLearnedAt: data.lastLearnedAt || Date.now(),
      };
      p3.guidesList = Array.isArray(data.guides) ? data.guides : [];
    } catch (e) {
      p3.guidesErr = e.message || String(e);
    } finally {
      p3.guidesLoading = false;
      if (p3.advisorOpen) renderAdvisorDrawer();
    }
  }

  async function translateGuide({ articleId, title, text, style }) {
    if (p3.guideTranslating) return;
    p3.advisorOpen = true;
    p3.advisorTab = "guides";
    p3.guideTranslating = true;
    p3.guidesErr = "";
    p3.guideResult = { title: title || "جاري تحميل المقال...", reply: "", loading: true };
    renderAdvisorDrawer();

    try {
      const res = await fetch("/api/ai-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "translate_guide",
          articleId: articleId || undefined,
          title: title || undefined,
          text: text || undefined,
          style: style || p3.guideStyle || "auto",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.reply) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      p3.guideResult = {
        title: data.title || title || "مقال مترجم",
        url: data.url || null,
        detectedLanguage: data.detectedLanguage || "en",
        operation: data.operation || "translate",
        reply: data.reply,
        cached: Boolean(data.cached),
      };
    } catch (e) {
      p3.guideResult = null;
      p3.guidesErr = e.message || String(e);
    } finally {
      p3.guideTranslating = false;
      if (p3.advisorOpen) {
        renderAdvisorDrawer();
        const body = document.querySelector("#p3-advisor-overlay .p3-drawer-body");
        if (body) body.scrollTop = 0;
      }
    }
  }

  async function sendAiMessage(text, opts = {}) {
    const msg = String(text || "").trim();
    if (!msg || p3.aiLoading) return;
    const skipKb = Boolean(opts.forceGemini);
    p3.aiErr = "";
    if (!skipKb) {
      p3.aiMessages.push({ role: "user", text: msg, at: Date.now() });
      saveChat(p3.aiMessages);
    }
    p3.aiLoading = true;
    renderAdvisorDrawer();

    try {
      // Fast hybrid mode: try instant built-in Knowledge Bank first (<50ms, zero Gemini latency!)
      if (!skipKb && p3.aiFastMode) {
        const qRes = await fetch("/api/ai-advisor", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "quick_answer", message: msg }),
        });
        const qData = await qRes.json().catch(() => ({}));
        if (qRes.ok && qData.matched && qData.reply) {
          p3.aiMessages.push({
            role: "assistant",
            text: qData.reply,
            instant: true,
            sourceQuery: msg,
            at: Date.now(),
          });
          saveChat(p3.aiMessages);
          return;
        }
      }

      const history = p3.aiMessages.slice(0, -1).slice(-6).map((m) => ({ role: m.role, text: m.text }));
      const res = await fetch("/api/ai-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: msg,
          history,
          context: collectLiveContext(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.reply) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      p3.aiMessages.push({ role: "assistant", text: data.reply, at: Date.now() });
      saveChat(p3.aiMessages);
    } catch (e) {
      p3.aiErr = e.message || String(e);
    } finally {
      p3.aiLoading = false;
      renderAdvisorDrawer();
      const body = document.querySelector("#p3-advisor-overlay .p3-drawer-body");
      if (body) body.scrollTop = body.scrollHeight;
    }
  }

  /* ===================== RULE-BASED INSTANT BRIEF ===================== */
  function buildAdvisorBrief() {
    const tab = p3.helpers.getCurrentTab?.() || "overview";
    const app = p3.helpers.getAppData?.();
    const intel = window.Phase2?.getIntel?.();
    const iState = window.Phase2?.getIntelState?.() || {};
    const stock = window.Phase2?.getStock?.() || {};
    const hasRealStock = Number(stock.updatedAt || 0) > 0;
    const tips = [];
    const cmdLines = [`📣 **توجيه قيادي — موقع العراق (7ayawi)**`];

    if (iState.err && !intel) {
      tips.push({ cls: "crit", title: "⚠️ تعذّر جلب البيانات الحية", text: iState.err });
    }

    if (intel?.burn) {
      const b = intel.burn;
      if (!hasRealStock) {
        tips.push({ cls: "warn", title: "🛢️ لم يُدخل المخزون الحقيقي بعد", text: `الاستهلاك اليومي الفعلي ${fmt(b.oilPerDay)} نفط ($${fmt(b.dailyOilCostUsd)}) — أدخل مخزون الورق والنفط الحقيقي في تبويب «التوسع والموارد» لتفعيل تحذيرات النقص الدقيقة.` });
      } else {
        const oilDays = b.oilPerHour > 0 ? Number(stock.oil || 0) / (b.oilPerHour * 24) : 99;
        if (oilDays < 3) {
          tips.push({ cls: "crit", title: "🛢️ تحذير نفط حرج!", text: `النفط المسجّل (${fmt(stock.oil)}) يكفي تقريباً ${oilDays.toFixed(1)} يوم فقط (الاستهلاك ${fmt(b.oilPerDay)}/يوم).` });
          cmdLines.push(`• عاجل لوزارة الاقتصاد: تزويد الخزينة بـ **${fmt(Math.ceil(b.oilPerDay * 3))} نفط** لتغطية 3 أيام.`);
        } else {
          tips.push({ cls: "", title: "🛢️ وضع النفط مستقر", text: `الاستهلاك اليومي ${fmt(b.oilPerDay)} نفط ($${fmt(b.dailyOilCostUsd)}). خزينة العراق: $${fmt(b.countryMoney)}.` });
        }
      }
      if (b.economyItems?.length) {
        const best = b.economyItems[0];
        tips.push({ cls: "warn", title: "🏭 أفضل منتج ربحية الآن (G/PP)", text: `منتج **${ITEM_AR[best.code] || best.code}** يحقق صافي $${best.netGpp.toFixed(3)} لكل PP بسعر سوق $${best.price.toFixed(3)}.` });
        cmdLines.push(`• نصيحة للشركات: أعلى ربح الآن هو **${ITEM_AR[best.code] || best.code}** ($${best.netGpp.toFixed(3)}/PP).`);
      }
    }

    if (intel?.pathfinder?.closestOverall?.length) {
      const top = intel.pathfinder.closestOverall[0];
      tips.push({ cls: "warn", title: "🧭 أقرب هدف استراتيجي", text: `${top.icon} ${top.labelAr} في **${top.name}** على بُعد ${top.hops} قفزة (${top.ownerName}).` });
      cmdLines.push(`• أولوية التوسع: **${top.name}** (${top.labelAr} — ${top.hops} قفزة).`);
    }

    if (intel?.heatmap) {
      const hm = intel.heatmap;
      tips.push({ cls: hm.iraqLiveCount > 0 ? "crit" : "", title: "🔥 الجبهات النشطة", text: `${hm.liveCount} معركة حية (${hm.iraqLiveCount} للعراق) بمجموع بونتي $${fmtShort(hm.totalLiveBounty)}.` });
      if (hm.iraqLiveCount > 0) cmdLines.push(`• نداء قتال: توجد **${hm.iraqLiveCount} معركة نشطة للعراق** حالياً — راجعوا رادار اللوت.`);
    }

    if (app?.iraq) {
      const active = app.iraq.rankings?.countryActivePopulation?.value ?? 0;
      const pop = app.iraq.currentPopulation ?? 0;
      tips.push({ cls: "", title: "👥 نبض السكان", text: `النشطون: ${fmt(active)} من ${fmt(pop)} مواطن (${pop ? Math.round((active / pop) * 100) : 0}%).` });
    }

    if (!tips.length) {
      tips.push({ cls: "", title: "ℹ️ جاري جمع الأرقام", text: "سيُحدّث المستشار توصياته تلقائياً فور وصول البيانات الحية من WarEra." });
    }

    return { tab, tips, commandText: cmdLines.join("\n") };
  }

  function renderAdvisorDrawer() {
    let el = document.getElementById("p3-advisor-overlay");
    if (!p3.advisorOpen) { if (el) el.remove(); return; }
    window.Phase2?.ensureIntel?.();
    checkAiStatus();
    if (!el) {
      el = document.createElement("div");
      el.id = "p3-advisor-overlay";
      el.className = "p3-drawer-backdrop";
      document.body.appendChild(el);
      el.addEventListener("click", (e) => { if (e.target === el) { p3.advisorOpen = false; renderAdvisorDrawer(); } });
    }

    const brainPill = `
      <div class="p3-brain-pill">
        <span>🧠 بنك المعلومات (${p3.kbList.length || p3.aiStatus?.kbCount || 8} بطاقة فورية) · ${p3.aiStatus?.guidesCount || 0} دليل</span>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" class="p3-msg-copy ${p3.aiFastMode ? "active-fast" : ""}" id="p3-fast-toggle">${p3.aiFastMode ? "⚡ سريع: فوري أولاً" : "🤖 Gemini مباشر"}</button>
          <button type="button" class="p3-msg-copy" id="p3-go-kb">🧠 البنك</button>
        </div>
      </div>`;

    const aiView = `
      <div class="p3-drawer-body">
        ${p3.aiStatus && !p3.aiStatus.configured ? `<div class="p3-msg err">⚠️ <strong>مفتاح الذكاء الاصطناعي غير مضبوط بعد على الخادم.</strong><br>يمكنك استخدام تبويب <strong>🧠 بنك المعلومات</strong> أو <strong>⚡ التقرير الفوري</strong> بدون أي مفتاح أو انتظار!</div>` : ""}
        ${brainPill}
        <div class="p3-quick-prompts">
          ${QUICK_PROMPTS.map((qp, idx) => `<button type="button" class="p3-qp" data-p3-qp="${idx}">${esc(qp.split("،")[0].slice(0, 34))}${qp.length > 34 ? "…" : ""}</button>`).join("")}
        </div>
        <div class="p3-chat-list">
          ${p3.aiMessages.length
            ? p3.aiMessages.map((m, i) => `
              <div class="p3-msg ${m.role === "user" ? "user" : m.instant ? "assistant instant" : "assistant"}">
                <div class="p3-msg-head">
                  <span>${m.role === "user" ? "أنت" : m.instant ? "⚡ بنك المعلومات الفوري (<0.1ث)" : "🤖 المستشار الذكي (Gemini)"}</span>
                  <div style="display:flex;gap:4px">
                    ${m.instant && m.sourceQuery ? `<button type="button" class="p3-msg-copy" style="border-color:rgba(212,165,58,0.5);color:var(--gold-bright)" data-p3-deep="${i}">✨ تحليل أعمق بـ Gemini</button>` : ""}
                    ${m.role === "assistant" ? `<button type="button" class="p3-msg-copy" data-p3-copy-msg="${i}">📋 نسخ</button>` : ""}
                  </div>
                </div>
                <div>${formatSafeText(m.text)}</div>
              </div>
            `).join("")
            : `<div class="p2-note" style="margin:0;text-align:center">👋 أهلاً بك! الوضع السريع مفعّل — الأسئلة الشائعة عن البيلدات (>50%)، الحبوب، الأكل، G/PP، الرؤساء، والجدد تُجاب فوراً من <strong>بنك المعلومات الداخلي</strong> دون انتظار، أو اضغط زر Gemini للتحليل العميق!</div>`}
          ${p3.aiLoading ? `<div class="p3-msg assistant"><div class="p3-msg-head"><span>🤖 جاري الرد...</span></div><div>جاري المعالجة السريعة...</div></div>` : ""}
          ${p3.aiErr ? `<div class="p3-msg err">⚠️ ${esc(p3.aiErr)}</div>` : ""}
        </div>
      </div>
      <form class="p3-chat-form" id="p3-ai-form">
        <textarea class="p3-chat-input" id="p3-ai-input" rows="1" placeholder="اسأل عن العراق، البيلدات، الاقتصاد، أو اطلب كايد..." ${p3.aiLoading ? "disabled" : ""}></textarea>
        <button type="submit" class="p3-send-btn" ${p3.aiLoading ? "disabled" : ""}>إرسال</button>
      </form>
    `;

    if (p3.advisorTab === "kb" && !p3.kbList.length && !p3.kbLoading) loadKb();
    const kbQuery = p3.kbSearch.trim().toLowerCase();
    const filteredKb = p3.kbList.filter((c) => {
      if (!kbQuery) return true;
      return (
        String(c.title || "").toLowerCase().includes(kbQuery) ||
        String(c.summary || "").toLowerCase().includes(kbQuery) ||
        (c.keywords || []).some((k) => String(k).toLowerCase().includes(kbQuery)) ||
        (c.bullets || []).some((b) => String(b).toLowerCase().includes(kbQuery))
      );
    });
    const kbView = `
      <div class="p3-drawer-body">
        <div class="p2-note" style="margin:0">⚡ إجابات فورية جاهزة داخل الموقع (<strong>0 انتظار</strong> — لا تحتاج استدعاء Gemini لكل سؤال أساسي).</div>
        <input id="p3-kb-search" class="p3-kb-search" type="search" placeholder="ابحث في بنك المعلومات (حربي، حبوب، G/PP، رؤساء، لوت...)" value="${esc(p3.kbSearch)}" />
        ${p3.kbLoading ? `<div class="p2-note" style="text-align:center">جاري تحميل بنك المعلومات...</div>` : ""}
        ${filteredKb.length
          ? filteredKb.map((c, idx) => `
            <div class="p3-kb-card">
              <div class="p3-guide-top">
                <span class="p3-kb-cat">${esc(c.categoryAr)}</span>
                <div style="display:flex;gap:5px">
                  <button type="button" class="p3-msg-copy" data-p3-kb-copy="${idx}">📋 نسخ</button>
                  <button type="button" class="p3-msg-copy" style="border-color:rgba(212,165,58,0.5);color:var(--gold-bright)" data-p3-kb-ask="${idx}">✨ اسأل Gemini</button>
                </div>
              </div>
              <div class="p3-guide-title">${esc(c.icon)} ${esc(c.title)}</div>
              <div class="p3-kb-sum">${formatSafeText(c.summary)}</div>
              <ul class="p3-kb-bullets">
                ${(c.bullets || []).map((b) => `<li>${formatSafeText(b)}</li>`).join("")}
              </ul>
            </div>
          `).join("")
          : `<div class="p2-note" style="text-align:center">لا توجد بطاقة مطابقة لبحثك — جرّب إرسال سؤالك في تبويب «💬 محادثة».</div>`}
      </div>
    `;

    if (p3.advisorTab === "guides" && !p3.guidesList.length && !p3.guidesLoading && !p3.guidesErr) {
      loadGuides(false);
    }

    const guidesView = `
      <div class="p3-drawer-body">
        <div class="p2-note" style="margin:0">اختر أي دليل/مقال من WarEra — إذا كان <strong>إنجليزي يترجمه للعربي</strong> وإذا كان <strong>عربي يعرّقه ويلخّصه</strong> مع ربط النصيحة بوضع العراق وأسعار السوق الحية!</div>
        <div class="p3-style-row">
          <button type="button" class="p3-style-chip ${p3.guideStyle === "auto" ? "active" : ""}" data-p3-style="auto">✨ تلقائي ذكي</button>
          <button type="button" class="p3-style-chip ${p3.guideStyle === "iraqi" ? "active" : ""}" data-p3-style="iraqi">🇮🇶 باللهجة العراقية</button>
          <button type="button" class="p3-style-chip ${p3.guideStyle === "fusha" ? "active" : ""}" data-p3-style="fusha">📘 فصحى منظّمة</button>
          <button type="button" class="p3-style-chip ${p3.guideStyle === "summary" ? "active" : ""}" data-p3-style="summary">⚡ خلاصة سريعة</button>
        </div>

        ${p3.guidesErr ? `<div class="p3-msg err">⚠️ ${esc(p3.guidesErr)}</div>` : ""}

        ${p3.guideResult ? `
          <div class="p3-msg assistant">
            <div class="p3-msg-head">
              <span>${p3.guideResult.loading ? "⏳ جاري جلب المقال الكامل وتحليله..." : p3.guideResult.operation === "iraqify" ? "🇮🇶 تعريق وشرح مقال عربي" : "🇬🇧 ← 🇮🇶 ترجمة وتعريق دليل"}</span>
              ${!p3.guideResult.loading && p3.guideResult.reply ? `
                <div style="display:flex;gap:5px">
                  <button type="button" class="p3-msg-copy" id="p3-guide-copy">📋 نسخ لديسكورد</button>
                  <button type="button" class="p3-msg-copy" id="p3-guide-close">إخفاء</button>
                </div>
              ` : ""}
            </div>
            <div style="font-weight:800;color:var(--gold-bright);margin-bottom:6px">${esc(p3.guideResult.title)}</div>
            ${p3.guideResult.loading
              ? `<div>انتظر لحظات — جاري قراءة النص الكامل وتطبيق الأسلوب المختار...</div>`
              : `<div>${formatSafeText(p3.guideResult.reply)}</div>
                 ${p3.guideResult.url ? `<div style="margin-top:8px"><a href="${esc(p3.guideResult.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--cyan);font-size:0.78rem;font-weight:700">فتح المقال الأصلي في WarEra ↗</a></div>` : ""}`}
          </div>
        ` : ""}

        <div class="p3-paste-box">
          <div style="font-size:0.8rem;font-weight:800;color:var(--gold-bright)">📝 أو الصق أي مقال / كايد للترجمة والتعريق</div>
          <input id="p3-paste-title" type="text" placeholder="عنوان المقال (اختياري)" value="${esc(p3.guidePasteTitle)}" />
          <textarea id="p3-paste-text" rows="2" placeholder="الصق النص الإنجليزي أو العربي هنا...">${esc(p3.guidePasteText)}</textarea>
          <button type="button" class="p3-send-btn" id="p3-paste-go" style="padding:7px 12px;align-self:flex-start" ${p3.guideTranslating ? "disabled" : ""}>🤖 ترجم / عرّق الآن</button>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:2px">
          <span style="font-size:0.8rem;font-weight:800;color:var(--text-muted)">📚 أشهر الأدلة والمقالات الحية (WarEra)</span>
          <button type="button" class="p3-msg-copy" id="p3-guides-refresh">↻ تحديث القائمة</button>
        </div>
        ${p3.guidesLoading
          ? `<div class="p2-note" style="margin:0;text-align:center">جاري جلب أفضل الأدلة من WarEra...</div>`
          : p3.guidesList.length
            ? p3.guidesList.map((g) => `
              <div class="p3-guide-item">
                <div class="p3-guide-top">
                  <span>${g.language === "ar" ? "🇮🇶 عربي" : `🌐 ${esc(String(g.language || "en").toUpperCase())}`} · 👍 ${fmt(g.likes)}</span>
                  <a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--cyan);text-decoration:none">الأصلي ↗</a>
                </div>
                <div class="p3-guide-title">${esc(g.title)}</div>
                ${g.preview ? `<div class="p3-guide-prev">${esc(g.preview)}…</div>` : ""}
                <div class="p3-guide-actions">
                  <button type="button" class="p3-msg-copy" style="border-color:rgba(212,165,58,0.5);color:var(--gold-bright)" data-p3-tr-id="${esc(g.id)}" data-p3-tr-title="${esc(g.title)}" ${p3.guideTranslating ? "disabled" : ""}>
                    ${g.language === "ar" ? "🇮🇶 عرّق ولخّص" : "🤖 ترجم وعرّق"}
                  </button>
                </div>
              </div>
            `).join("")
            : `<div class="p2-note" style="margin:0;text-align:center">لا توجد أدلة محمّلة حالياً — اضغط «تحديث القائمة».</div>`}
      </div>
    `;

    const brief = buildAdvisorBrief();
    const briefView = `
      <div class="p3-drawer-body">
        <div class="p2-note" style="margin:0">تحليل لحظي فوري من الأرقام الحية الحالية دون أي انتظار.</div>
        ${brief.tips.map((t) => `<div class="p3-tip ${t.cls}"><div class="p3-tip-title">${esc(t.title)}</div><div>${esc(t.text)}</div></div>`).join("")}
        <div>
          <div style="font-weight:800;font-size:0.84rem;margin-bottom:6px">📋 أمر ديسكورد جاهز للنسخ</div>
          <pre class="p3-cmd-pre">${esc(brief.commandText)}</pre>
          <button type="button" class="btn-primary" id="p3-adv-copy" style="margin-top:8px;width:100%">نسخ التوجيه لديسكورد</button>
        </div>
      </div>
    `;

    el.innerHTML = `
      <div class="p3-drawer">
        <div class="p3-drawer-head">
          <strong>🤖 المساعد الاستراتيجي الذكي</strong>
          <div style="display:flex;gap:6px">
            ${p3.advisorTab === "ai" && p3.aiMessages.length ? `<button type="button" class="p2-btn-ghost" id="p3-ai-clear">مسح</button>` : ""}
            <button type="button" class="p2-btn-ghost" id="p3-adv-close">إغلاق ×</button>
          </div>
        </div>
        <div class="p3-drawer-tabs">
          <button type="button" class="p3-dtab ${p3.advisorTab === "ai" ? "active" : ""}" data-p3-dtab="ai">💬 محادثة</button>
          <button type="button" class="p3-dtab ${p3.advisorTab === "kb" ? "active" : ""}" data-p3-dtab="kb">🧠 بنك المعلومات</button>
          <button type="button" class="p3-dtab ${p3.advisorTab === "guides" ? "active" : ""}" data-p3-dtab="guides">📚 الترجمة</button>
          <button type="button" class="p3-dtab ${p3.advisorTab === "brief" ? "active" : ""}" data-p3-dtab="brief">⚡ التقرير</button>
        </div>
        ${p3.advisorTab === "ai" ? aiView : p3.advisorTab === "kb" ? kbView : p3.advisorTab === "guides" ? guidesView : briefView}
      </div>
    `;

    el.querySelector("#p3-adv-close")?.addEventListener("click", () => { p3.advisorOpen = false; renderAdvisorDrawer(); });
    el.querySelector("#p3-ai-clear")?.addEventListener("click", () => { p3.aiMessages = []; p3.aiErr = ""; saveChat([]); renderAdvisorDrawer(); });
    el.querySelector("#p3-go-guides")?.addEventListener("click", () => { p3.advisorTab = "guides"; renderAdvisorDrawer(); });
    el.querySelector("#p3-go-kb")?.addEventListener("click", () => { p3.advisorTab = "kb"; renderAdvisorDrawer(); });
    el.querySelector("#p3-fast-toggle")?.addEventListener("click", () => {
      p3.aiFastMode = !p3.aiFastMode;
      toast(p3.aiFastMode ? "⚡ الوضع السريع: بنك المعلومات الفوري أولاً" : "🤖 الوضع المباشر: Gemini لكل سؤال");
      renderAdvisorDrawer();
    });
    el.querySelectorAll("[data-p3-dtab]").forEach((b) =>
      b.addEventListener("click", () => { p3.advisorTab = b.dataset.p3Dtab; renderAdvisorDrawer(); }),
    );
    el.querySelector("#p3-adv-copy")?.addEventListener("click", () => copyText(brief.commandText));
    el.querySelectorAll("[data-p3-qp]").forEach((b) =>
      b.addEventListener("click", () => sendAiMessage(QUICK_PROMPTS[Number(b.dataset.p3Qp)])),
    );
    el.querySelectorAll("[data-p3-copy-msg]").forEach((b) =>
      b.addEventListener("click", () => {
        const m = p3.aiMessages[Number(b.dataset.p3CopyMsg)];
        if (m) copyText(m.text);
      }),
    );
    el.querySelectorAll("[data-p3-deep]").forEach((b) =>
      b.addEventListener("click", () => {
        const m = p3.aiMessages[Number(b.dataset.p3Deep)];
        if (m?.sourceQuery) sendAiMessage(m.sourceQuery, { forceGemini: true });
      }),
    );
    const kbInp = el.querySelector("#p3-kb-search");
    if (kbInp) {
      kbInp.addEventListener("input", (e) => {
        p3.kbSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderAdvisorDrawer();
        const next = document.getElementById("p3-kb-search");
        if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
      });
    }
    el.querySelectorAll("[data-p3-kb-copy]").forEach((b) =>
      b.addEventListener("click", () => {
        const c = filteredKb[Number(b.dataset.p3KbCopy)];
        if (c) copyText(c.discordTip || `${c.icon} **${c.title}**\n${c.summary}`);
      }),
    );
    el.querySelectorAll("[data-p3-kb-ask]").forEach((b) =>
      b.addEventListener("click", () => {
        const c = filteredKb[Number(b.dataset.p3KbAsk)];
        if (!c) return;
        p3.advisorTab = "ai";
        sendAiMessage(`أعطني شرحاً عملياً مفصلاً مع ربط بوضع العراق الحالي حول: ${c.title}`, { forceGemini: true });
      }),
    );

    // Guides translator bindings
    el.querySelectorAll("[data-p3-style]").forEach((b) =>
      b.addEventListener("click", () => { p3.guideStyle = b.dataset.p3Style; renderAdvisorDrawer(); }),
    );
    el.querySelector("#p3-guides-refresh")?.addEventListener("click", () => loadGuides(true));
    el.querySelector("#p3-guide-copy")?.addEventListener("click", () => {
      if (p3.guideResult?.reply) copyText(p3.guideResult.reply);
    });
    el.querySelector("#p3-guide-close")?.addEventListener("click", () => { p3.guideResult = null; renderAdvisorDrawer(); });
    el.querySelectorAll("[data-p3-tr-id]").forEach((b) =>
      b.addEventListener("click", () => {
        translateGuide({ articleId: b.dataset.p3TrId, title: b.dataset.p3TrTitle, style: p3.guideStyle });
      }),
    );
    const pasteTitleEl = el.querySelector("#p3-paste-title");
    const pasteTextEl = el.querySelector("#p3-paste-text");
    pasteTitleEl?.addEventListener("input", () => { p3.guidePasteTitle = pasteTitleEl.value; });
    pasteTextEl?.addEventListener("input", () => { p3.guidePasteText = pasteTextEl.value; });
    el.querySelector("#p3-paste-go")?.addEventListener("click", () => {
      const txt = (pasteTextEl?.value || p3.guidePasteText || "").trim();
      const ttl = (pasteTitleEl?.value || p3.guidePasteTitle || "").trim();
      if (txt.length < 15) return toast("الصق نص المقال أولاً (15 حرفاً على الأقل).");
      translateGuide({ title: ttl, text: txt, style: p3.guideStyle });
    });

    const form = el.querySelector("#p3-ai-form");
    const inp = el.querySelector("#p3-ai-input");
    if (form && inp) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const val = inp.value;
        inp.value = "";
        sendAiMessage(val);
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const val = inp.value;
          inp.value = "";
          sendAiMessage(val);
        }
      });
    }
  }

  function bindEvents(root) {
    root.querySelectorAll("[data-p3-sub]").forEach((b) => b.addEventListener("click", () => { p3.simSub = b.dataset.p3Sub; p3.helpers.rerender(); }));
    if (["profit", "edging", "cases", "market"].includes(p3.simSub)) {
      window.Phase6?.bindEvents?.(root);
    }
    root.querySelectorAll("[data-p3-preset]").forEach((b) => b.addEventListener("click", () => { p3.sim.hours = Number(b.dataset.p3Preset); p3.helpers.rerender(); }));

    const bindNum = (id, key) => {
      const el = root.querySelector(id);
      if (el) el.addEventListener("change", (e) => { p3.sim[key] = Number(e.target.value || 0); p3.helpers.rerender(); });
    };
    const bindStr = (id, key) => {
      const el = root.querySelector(id);
      if (el) el.addEventListener("change", (e) => { p3.sim[key] = e.target.value; p3.helpers.rerender(); });
    };
    bindNum("#p3-attack", "attack");
    bindNum("#p3-maxhp", "maxHp");
    bindNum("#p3-hpph", "hpPerHit");
    bindNum("#p3-crit", "critChance");
    bindNum("#p3-critdmg", "critDmg");
    bindNum("#p3-hph", "hitsPerHour");
    bindStr("#p3-ammo", "ammoType");
    bindStr("#p3-food", "foodType");
    bindNum("#p3-pill", "pillBonus");
    bindNum("#p3-bounty", "bountyPer1k");
    bindNum("#p3-loot", "lootBonusPer1k");
    bindNum("#p3-workers", "workers");
    bindNum("#p3-ppw", "ppPerWorker");
    bindNum("#p3-tool", "toolBonusPct");

    root.querySelectorAll("#p3-intel-retry").forEach((btn) => {
      btn.addEventListener("click", () => window.Phase2?.retryIntel?.());
    });

    const sc = root.querySelector("#p3-sim-copy");
    if (sc) sc.addEventListener("click", () => {
      const r = calcCombatSim();
      copyText(`⚔️ **محاكاة قتال ${p3.sim.hours} ساعات (موقع العراق — 7ayawi)**\n• الهجوم: ${p3.sim.attack} · Max HP: ${r.maxHp} · الحرجة: ${p3.sim.critChance}% (${p3.sim.critDmg}%)\n• الضرر المتوقع: **${fmtShort(r.totalDmg)}** (${r.totalHits} ضربة)\n• الأكل المطلوب: **${r.foodNeeded}** · التكلفة: **$${fmtShort(r.totalCost)}** · العائد: **$${fmtShort(r.totalRev)}**\n• الصافي: **${r.net >= 0 ? "+" : ""}$${fmtShort(r.net)}**`);
    });
    const ec = root.querySelector("#p3-eco-copy");
    if (ec) ec.addEventListener("click", () => {
      const items = window.Phase2?.getIntel?.()?.burn?.economyItems || [];
      const top5 = items.slice(0, 5).map((it, i) => `${i + 1}. **${ITEM_AR[it.code] || it.code}** — صافي $${it.netGpp.toFixed(3)}/PP`).join("\n");
      copyText(`🏭 **أفضل 5 منتجات G/PP الآن — موقع العراق (7ayawi)**\n${top5}`);
    });
  }

  function mountFab() {
    if (document.getElementById("p3-adv-fab")) return;
    const fab = document.createElement("button");
    fab.id = "p3-adv-fab";
    fab.type = "button";
    fab.className = "p3-fab";
    fab.innerHTML = `<span>🤖</span><span>المساعد الذكي AI</span>`;
    fab.addEventListener("click", () => { p3.advisorOpen = true; renderAdvisorDrawer(); });
    document.body.appendChild(fab);
  }

  const SIMPLE_HIDDEN_TABS = ["readiness", "newcomers", "strategy", "analytics", "api"];

  window.Phase3 = {
    configure(h) {
      Object.assign(p3.helpers, h);
      applySimpleMode();
      mountFab();
      document.getElementById("p3-mode-toggle")?.addEventListener("click", () => {
        p3.simpleMode = !p3.simpleMode;
        localStorage.setItem(MODE_KEY, p3.simpleMode ? "1" : "0");
        applySimpleMode();
        if (p3.simpleMode && SIMPLE_HIDDEN_TABS.includes(p3.helpers.getCurrentTab?.())) {
          p3.helpers.switchTab?.("overview");
        }
        toast(p3.simpleMode ? "تم تفعيل الوضع المبسّط (إخفاء التبويبات المتقدمة)" : "تم تفعيل الوضع المتقدّم (عرض كل التبويبات)");
      });
    },
    renderSimTab,
    openSimSub(sub) {
      p3.simSub = sub;
    },
    bindEvents,
    openAdvisor: (tab) => { if (tab) p3.advisorTab = tab; p3.advisorOpen = true; renderAdvisorDrawer(); },
    refreshAdvisor: () => { if (p3.advisorOpen && p3.advisorTab === "brief") renderAdvisorDrawer(); },
    translateArticle: ({ articleId, title, text, style }) => translateGuide({ articleId, title, text, style }),
  };
})();
