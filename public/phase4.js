/* Phase 4 — موقع العراق (7ayawi)
 * 1) قارئ الأخبار الداخلية والعالمية (/api/news — article.getArticlesPaginated)
 * 2) مسح شركات المواطنين داخل وخارج العراق (/api/companies — company.getCompanies + getById)
 * 3) مُحسّن توزيع العمال والأدوات لكل شركة
 * 4) محاكي 5,000 محاكاة (Monte Carlo) مع مخطط SVG للتوزيع الاحتمالي
 * 5) آلة الزمن للخريطة (Time Machine) + أرشيف العهدات الرئاسية (/api/map/history + /api/presidents)
 */
(function () {
  "use strict";

  const IRAQ_ID = "683ddd2c24b5a2e114af15c3";
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  };
  const flagUrl = (code) => `https://flagcdn.com/w40/${String(code || "iq").toLowerCase()}.png`;
  const fmtDate = (t) => {
    if (!t) return "—";
    const d = new Date(t);
    return isNaN(d.getTime()) ? "—" : d.toLocaleString("ar-IQ", { dateStyle: "medium", timeStyle: "short", hour12: false });
  };

  const CAT_AR = {
    news: "أخبار",
    military: "عسكري",
    economy: "اقتصاد",
    election: "انتخابات",
    stats: "إحصائيات",
    entertainment: "ترفيه",
    begging: "مساعدات",
    guide: "أدلة وشروحات",
    politics: "سياسة",
    official: "رسمي",
    giveaway: "توزيعات",
    other: "عام",
  };

  const ERA_BADGES = {
    golden: { label: "🏆 العهد الذهبي", cls: "gold" },
    expansion: { label: "⚔️ عهد التوسع", cls: "crimson" },
    building: { label: "🏗️ عهد البناء", cls: "" },
    founding: { label: "🌱 عهد التأسيس", cls: "cyan" },
    stability: { label: "🛡️ عهد الاستقرار", cls: "" },
    crisis: { label: "⚠️ عهد التحديات", cls: "crimson" },
    custom: { label: "⭐ عهد مميّز", cls: "gold" },
  };

  const ERA_TAG_PRESETS = [
    { badge: "golden", label: "🏆 العهد الذهبي" },
    { badge: "expansion", label: "⚔️ عهد التوسع" },
    { badge: "building", label: "🏗️ عهد البناء" },
    { badge: "founding", label: "🌱 عهد التأسيس" },
    { badge: "custom", label: "👑 الوريثة الشرعية" },
    { badge: "crisis", label: "🚩 شيوعية" },
    { badge: "crisis", label: "😤 قامع الشعب" },
    { badge: "crisis", label: "💸 سارق أموال الشعب" },
    { badge: "custom", label: "🚫 كاره أوفرسيل" },
    { badge: "crisis", label: "⚠️ عهد التحديات" },
  ];

  const toDateInput = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime()) || d.getUTCFullYear() < 1900) return "";
    return d.toISOString().slice(0, 10);
  };

  const ITEM_AR = {
    grain: "قمح",
    fish: "سمك",
    bread: "خبز",
    steak: "ستيك",
    iron: "حديد",
    oil: "نفط",
    wood: "خشب",
    limestone: "حجر جيري",
    concrete: "خرسانة",
    lead: "رصاص",
    heavyAmmo: "ذخيرة ثقيلة",
    lightAmmo: "ذخيرة خفيفة",
    ammo: "ذخيرة",
    steel: "فولاذ",
    case1: "صندوق عادي",
    case2: "صندوق متقدم",
    paper: "ورق",
    cocain: "منشطات",
    coca: "كوكا",
    livestock: "ماشية",
    petroleum: "بترول",
    scraps: "خردة",
    diamonds: "ألماس",
    uranium: "يورانيوم",
    gold: "ذهب",
    coal: "فحم",
  };

  const p4 = {
    helpers: {},
    sub: "news", // news | companies | optimizer | montecarlo | archive

    // News
    newsData: null,
    newsLoading: false,
    newsErr: "",
    newsScope: "ar", // ar | iraq | all
    newsType: "last", // last | daily | weekly | top
    newsCat: "all",

    // Companies
    compData: null,
    compLoading: false,
    compErr: "",
    compFilter: "all", // all | inside | outside
    compLimit: 120,

    // Optimizer
    opt: {
      workers: 100,
      companies: 2,
      autoEngineLvl: 3,
      breakRoomLvl: 2,
      toolBonusPct: 20,
      ppPerWorker: 10,
      netGpp: 0.14,
      wagePerWorker: 0.8,
    },

    // Monte Carlo
    mc: {
      trials: 5000,
      hits: 100,
      winProb: 55,
      critChance: 15,
      critMult: 2.0,
      rewardPerWin: 2.8,
      lootBonusPerHit: 0.65,
      costPerHit: 1.9,
      lastResult: null,
    },

    // Time Machine & Presidents
    mapData: null,
    mapLoading: false,
    mapErr: "",
    mapIndex: 0,
    mapCompareToday: true,
    presData: null,
    presLoading: false,
    presErr: "",
    presEditKey: null, // electionId or "new"
    presSaving: false,
    presShowAll: false,
  };

  function getCountry() {
    return p4.helpers.getCountry?.() || { id: IRAQ_ID, code: "iq", nameAr: "العراق", isProxy: false };
  }
  function toast(msg) {
    if (p4.helpers.showToast) p4.helpers.showToast(msg);
  }
  function copyText(text) {
    navigator.clipboard?.writeText(text).then(
      () => toast("تم النسخ لديسكورد!"),
      () => toast("تعذّر النسخ تلقائياً."),
    );
  }
  function rerender() {
    if (p4.helpers.rerender) p4.helpers.rerender();
  }

  /* ================= FETCHERS ================= */
  async function loadNews(force) {
    if (p4.newsLoading) return;
    p4.newsLoading = true;
    p4.newsErr = "";
    if (force) rerender();
    try {
      const url = `/api/news?scope=${encodeURIComponent(p4.newsScope)}&type=${encodeURIComponent(p4.newsType)}&limit=40${force ? "&refresh=1" : ""}`;
      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
      p4.newsData = data;
    } catch (e) {
      p4.newsErr = e.message || String(e);
    } finally {
      p4.newsLoading = false;
      rerender();
    }
  }

  async function loadCompanies(force) {
    if (p4.compLoading) return;
    const mc = getCountry();
    p4.compLoading = true;
    p4.compErr = "";
    if (force) rerender();
    try {
      const qs = new URLSearchParams({ country: mc.code, limit: String(p4.compLimit) });
      if (force) qs.set("refresh", "1");
      const res = await fetch(`/api/companies?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
      p4.compData = data;
    } catch (e) {
      p4.compErr = e.message || String(e);
    } finally {
      p4.compLoading = false;
      rerender();
    }
  }

  async function loadArchive(force) {
    if (p4.mapLoading || p4.presLoading) return;
    const mc = getCountry();
    p4.mapLoading = true;
    p4.presLoading = true;
    p4.mapErr = "";
    p4.presErr = "";
    if (force) rerender();
    try {
      const pQs = new URLSearchParams({ country: mc.code });
      if (force) pQs.set("refresh", "1");
      const [mRes, pRes] = await Promise.all([
        fetch(`/api/map/history?country=${encodeURIComponent(mc.code)}&countryId=${encodeURIComponent(mc.id)}&days=90`).then((r) => r.json()),
        fetch(`/api/presidents?${pQs.toString()}`).then((r) => r.json()),
      ]);
      p4.mapData = mRes;
      p4.mapIndex = Math.max(0, (mRes?.snapshots?.length || 1) - 1);
      p4.presData = pRes;
    } catch (e) {
      p4.mapErr = e.message || String(e);
      p4.presErr = e.message || String(e);
    } finally {
      p4.mapLoading = false;
      p4.presLoading = false;
      rerender();
    }
  }

  async function triggerManualSnapshot() {
    try {
      toast("جاري حفظ لقطة جديدة للخريطة...");
      const res = await fetch("/api/map/snapshot");
      const data = await res.json();
      if (!res.ok || data.error) {
        toast(data.error || "يتطلب تسجيل دخول وزارة الإعلام أو ضبط CRON_SECRET.");
        return;
      }
      toast(`تم حفظ لقطة (${data.iraqRegions} منطقة عراقية) بنجاح!`);
      loadArchive(true);
    } catch {
      toast("تعذّر حفظ اللقطة الآن.");
    }
  }

  /* ================= 1) NEWS ================= */
  function renderNewsView() {
    if (!p4.newsData && !p4.newsLoading && !p4.newsErr) loadNews(false);
    const controls = `
      <div class="p4-card">
        <div class="p4-card-head">
          <div class="p4-card-title">📰 قارئ الأخبار والمقالات الحية (WarEra)</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="p4-btn-ghost" id="p4-news-copy">📋 نسخ العناوين لديسكورد</button>
            <button type="button" class="p4-btn-ghost" id="p4-news-refresh">↻ تحديث</button>
          </div>
        </div>
        <div class="p4-chip-row">
          <span style="font-size:0.78rem;color:var(--text-muted);font-weight:700">النطاق:</span>
          <button type="button" class="p4-chip ${p4.newsScope === "ar" ? "active" : ""}" data-p4-nscope="ar">عربي</button>
          <button type="button" class="p4-chip ${p4.newsScope === "iraq" ? "active" : ""}" data-p4-nscope="iraq">كتّاب العراق</button>
          <button type="button" class="p4-chip ${p4.newsScope === "guides" ? "active" : ""}" data-p4-nscope="guides">📚 الأدلة والشروحات</button>
          <button type="button" class="p4-chip ${p4.newsScope === "en" ? "active" : ""}" data-p4-nscope="en">إنجليزي</button>
          <button type="button" class="p4-chip ${p4.newsScope === "all" ? "active" : ""}" data-p4-nscope="all">عالمي</button>
          <span style="margin-inline-start:8px;font-size:0.78rem;color:var(--text-muted);font-weight:700">الترتيب:</span>
          <button type="button" class="p4-chip ${p4.newsType === "last" ? "active" : ""}" data-p4-ntype="last">الأحدث</button>
          <button type="button" class="p4-chip ${p4.newsType === "daily" ? "active" : ""}" data-p4-ntype="daily">اليومي</button>
          <button type="button" class="p4-chip ${p4.newsType === "weekly" ? "active" : ""}" data-p4-ntype="weekly">الأسبوعي</button>
          <button type="button" class="p4-chip ${p4.newsType === "top" ? "active" : ""}" data-p4-ntype="top">الأعلى تقييماً</button>
        </div>
    `;

    if (p4.newsLoading) return controls + `<div class="p4-loading">جاري جلب الأخبار من خادم WarEra...</div></div>`;
    if (p4.newsErr) return controls + `<div class="p4-error">⚠️ ${esc(p4.newsErr)}</div></div>`;
    const allItems = p4.newsData?.items || [];
    const cats = [...new Set(allItems.map((x) => x.category).filter(Boolean))];
    const items = p4.newsCat === "all" ? allItems : allItems.filter((x) => x.category === p4.newsCat);

    const catRow = cats.length
      ? `<div class="p4-chip-row">
          <button type="button" class="p4-chip ${p4.newsCat === "all" ? "active" : ""}" data-p4-ncat="all">الكل (${allItems.length})</button>
          ${cats.map((c) => `<button type="button" class="p4-chip ${p4.newsCat === c ? "active" : ""}" data-p4-ncat="${esc(c)}">${esc(CAT_AR[c] || c)}</button>`).join("")}
        </div>`
      : "";

    const body = items.length
      ? `<div class="p4-news-grid">${items
          .map(
            (n) => `
          <article class="p4-news-card ${n.isIraq ? "iraq" : ""}">
            ${n.imageUrl ? `<img src="${esc(n.imageUrl)}" alt="" class="p4-news-thumb" loading="lazy" onerror="this.style.display='none'" />` : ""}
            <div class="p4-news-meta">
              <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">
                <span class="p4-badge ${n.category === "military" ? "crimson" : n.category === "economy" ? "gold" : ""}">${esc(CAT_AR[n.category] || n.category)}</span>
                ${n.isIraq ? `<span class="p4-badge">🇮🇶 عراقي</span>` : ""}
              </div>
              <span class="mono">${esc(fmtDate(n.createdAt))}</span>
            </div>
            <h3 class="p4-news-title">${esc(n.title)}</h3>
            <p class="p4-news-body">${esc(n.body || "بدون معاينة نصية.")}${n.fullBodyLength > 600 ? "…" : ""}</p>
            <div class="p4-news-foot">
              <div class="p4-author">
                ${n.authorAvatar ? `<img src="${esc(n.authorAvatar)}" class="p4-av" alt="" onerror="this.style.display='none'" />` : ""}
                ${n.countryCode ? `<img src="${flagUrl(n.countryCode)}" class="flag-xs" alt="" />` : ""}
                <span>${esc(n.authorName)}</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <span class="mono" title="إعجابات">👍 ${fmt(n.likes)}</span>
                ${n.id ? `<button type="button" class="p4-ai-btn" data-p4-ai-id="${esc(n.id)}" data-p4-ai-title="${esc(n.title)}">${n.language === "ar" ? "🇮🇶 عرّق" : "🤖 ترجم"}</button>` : ""}
                ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer" class="p4-news-link">فتح ↗</a>` : ""}
              </div>
            </div>
          </article>`,
          )
          .join("")}</div>`
      : `<div class="p4-empty">لا توجد مقالات مطابقة لهذا النطاق حالياً.</div>`;

    return controls + catRow + body + `</div>`;
  }

  /* ================= 2) COMPANIES ================= */
  function renderCompaniesView() {
    if (!p4.compData && !p4.compLoading && !p4.compErr) loadCompanies(false);

    const head = `
      <div class="p4-card">
        <div class="p4-card-head">
          <div class="p4-card-title">🏭 مسح شركات المواطنين داخل وخارج العراق</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <select id="p4-comp-limit" style="padding:6px 8px;border-radius:8px;border:1px solid var(--border-subtle);background:var(--bg-elev);color:var(--text);font-family:inherit;font-size:0.78rem">
              <option value="80" ${p4.compLimit === 80 ? "selected" : ""}>مسح 80 مواطن</option>
              <option value="120" ${p4.compLimit === 120 ? "selected" : ""}>مسح 120 مواطن</option>
              <option value="200" ${p4.compLimit === 200 ? "selected" : ""}>مسح 200 مواطن</option>
            </select>
            <button type="button" class="p4-btn-ghost" id="p4-comp-copy">📋 نسخ التقرير لديسكورد</button>
            <button type="button" class="p4-btn-ghost" id="p4-comp-refresh">↻ إعادة المسح</button>
          </div>
        </div>
    `;

    if (p4.compLoading) {
      return head + `<div class="p4-loading">جاري مسح شركات المواطنين العراقيين عبر WarEra (قد يستغرق 10–20 ثانية)...</div></div>`;
    }
    if (p4.compErr) {
      return head + `<div class="p4-error">⚠️ ${esc(p4.compErr)}</div></div>`;
    }
    const d = p4.compData;
    if (!d) return head + `</div>`;

    const pctIn = d.total > 0 ? Math.round((d.insideIraq / d.total) * 100) : 0;
    const pctOut = 100 - pctIn;

    let list = d.topCompanies || [];
    if (p4.compFilter === "inside") list = list.filter((c) => c.insideIraq);
    if (p4.compFilter === "outside") list = list.filter((c) => !c.insideIraq);

    return (
      head +
      `
        <div class="p4-kpi-grid">
          <div class="p4-kpi"><div class="p4-kpi-val">${fmt(d.total)}</div><div class="p4-kpi-lbl">إجمالي الشركات المفحوصة (من ${fmt(d.requestedOwners)} مواطن)</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val emerald">${fmt(d.insideIraq)} (${pctIn}%)</div><div class="p4-kpi-lbl">داخل العراق 🇮🇶</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val">${fmt(d.outsideIraq)} (${pctOut}%)</div><div class="p4-kpi-lbl">خارج العراق 🌍</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val cyan">$${fmtShort(d.totalEstimatedValue)}</div><div class="p4-kpi-lbl">إجمالي القيمة التقديرية</div></div>
        </div>

        <div class="p4-split-bar" title="داخل العراق ${pctIn}% / خارج العراق ${pctOut}%">
          <div class="p4-split-in" style="width:${pctIn}%"></div>
          <div class="p4-split-out" style="width:${pctOut}%"></div>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:0.76rem;color:var(--text-muted);margin-bottom:14px">
          <span>🟢 داخل العراق: ${pctIn}%</span>
          <span>🟡 خارج العراق: ${pctOut}%</span>
        </div>

        <div class="p4-card-head" style="margin-top:8px">
          <div class="p4-card-title" style="font-size:0.92rem">📦 التوزيع حسب نوع الصناعة</div>
        </div>
        <div class="p4-table-scroll" style="margin-bottom:16px">
          <table class="p4-table">
            <thead><tr><th>المنتج / الصناعة</th><th>العدد</th><th>داخل العراق</th><th>خارج العراق</th><th>الإنتاج/دورة</th><th>القيمة التقديرية</th></tr></thead>
            <tbody>
              ${(d.byType || [])
                .slice(0, 15)
                .map(
                  (t) => `<tr>
                    <td><strong>${esc(ITEM_AR[t.type] || t.type)}</strong></td>
                    <td class="mono">${fmt(t.count)}</td>
                    <td class="mono" style="color:var(--emerald)">${fmt(t.inside)}</td>
                    <td class="mono" style="color:var(--gold-bright)">${fmt(t.outside)}</td>
                    <td class="mono">${t.production.toFixed(2)}</td>
                    <td class="mono">$${fmtShort(t.value)}</td>
                  </tr>`,
                )
                .join("")}
            </tbody>
          </table>
        </div>

        <div class="p4-card-head">
          <div class="p4-card-title" style="font-size:0.92rem">🌍 التوزيع الجغرافي للشركات</div>
        </div>
        <div class="p4-chip-row" style="margin-bottom:16px">
          ${(d.byCountry || [])
            .slice(0, 12)
            .map(
              (c) => `<span class="p4-badge ${c.insideIraq ? "" : "gold"}">
                <img src="${flagUrl(c.code)}" class="flag-xs" alt="" /> ${esc(c.name)} · <span class="mono">${fmt(c.count)}</span>
              </span>`,
            )
            .join("")}
        </div>

        <div class="p4-card-head">
          <div class="p4-card-title" style="font-size:0.92rem">🏆 أعلى الشركات قيمةً</div>
          <div class="p4-chip-row" style="margin:0">
            <button type="button" class="p4-chip ${p4.compFilter === "all" ? "active" : ""}" data-p4-cfilter="all">الكل</button>
            <button type="button" class="p4-chip ${p4.compFilter === "inside" ? "active" : ""}" data-p4-cfilter="inside">داخل العراق</button>
            <button type="button" class="p4-chip ${p4.compFilter === "outside" ? "active" : ""}" data-p4-cfilter="outside">خارج العراق</button>
          </div>
        </div>
        <div class="p4-table-scroll">
          <table class="p4-table">
            <thead><tr><th>الشركة</th><th>المنتج</th><th>المالك</th><th>الموقع</th><th>الترقيات (S/A/B)</th><th>الإنتاج</th><th>القيمة</th></tr></thead>
            <tbody>
              ${list.length
                ? list
                    .map(
                      (c) => `<tr>
                        <td><strong>${esc(c.name)}</strong></td>
                        <td>${esc(ITEM_AR[c.type] || c.type)}</td>
                        <td>${esc(c.ownerName)}</td>
                        <td><img src="${flagUrl(c.countryCode)}" class="flag-xs" alt="" /> ${esc(c.regionName)}</td>
                        <td class="mono">${c.storageLvl}/${c.autoEngineLvl}/${c.breakRoomLvl}</td>
                        <td class="mono">${c.production.toFixed(2)}</td>
                        <td class="mono" style="color:var(--gold-bright)">$${fmtShort(c.estimatedValue)}</td>
                      </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">لا توجد شركات ضمن هذا الفلتر.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`
    );
  }

  /* ================= 3) WORKERS & TOOLS OPTIMIZER ================= */
  function calcOptimizer() {
    const o = p4.opt;
    const workers = Math.max(0, Number(o.workers || 0));
    const nComp = Math.max(1, Math.min(20, Math.round(Number(o.companies || 1))));
    const autoBonus = 1 + 0.08 * Number(o.autoEngineLvl || 0);
    const breakBonus = 1 + 0.05 * Number(o.breakRoomLvl || 0);
    const toolBonus = 1 + Number(o.toolBonusPct || 0) / 100;
    const basePer = Math.floor(workers / nComp);
    const rem = workers % nComp;

    const alloc = [];
    let totalPP = 0;
    for (let i = 0; i < nComp; i++) {
      const w = basePer + (i < rem ? 1 : 0);
      // Soft diminishing return above 25 workers per company
      const effMult = w <= 25 ? 1 : 25 / w + (1 - 25 / w) * 0.65;
      const pp = w * Number(o.ppPerWorker || 10) * autoBonus * breakBonus * toolBonus * effMult;
      totalPP += pp;
      alloc.push({ index: i + 1, workers: w, effPct: Math.round(effMult * 100), pp });
    }
    const grossRev = totalPP * Number(o.netGpp || 0);
    const totalWages = workers * Number(o.wagePerWorker || 0);
    const netProfit = grossRev - totalWages;
    const totalMult = autoBonus * breakBonus * toolBonus;
    // Compare against putting everyone in 1 company
    const singleEff = workers <= 25 ? 1 : 25 / Math.max(1, workers) + (1 - 25 / Math.max(1, workers)) * 0.65;
    const singlePP = workers * Number(o.ppPerWorker || 10) * totalMult * singleEff;
    const gainVsSingle = singlePP > 0 ? ((totalPP - singlePP) / singlePP) * 100 : 0;
    return { alloc, totalPP, grossRev, totalWages, netProfit, totalMult, gainVsSingle };
  }

  function renderOptimizerView() {
    const o = p4.opt;
    const r = calcOptimizer();
    return `
      <div class="p4-card">
        <div class="p4-card-head">
          <div class="p4-card-title">⚙️ مُحسّن توزيع العمال والأدوات لكل شركة</div>
          <button type="button" class="p4-btn-ghost" id="p4-opt-copy">📋 نسخ الخطة لديسكورد</button>
        </div>
        <div class="p4-form-grid">
          <label class="p4-field">إجمالي العمال<input id="p4-opt-workers" type="number" min="0" value="${o.workers}" /></label>
          <label class="p4-field">عدد الشركات<input id="p4-opt-companies" type="number" min="1" max="20" value="${o.companies}" /></label>
          <label class="p4-field">مستوى المحرك الآلي (0–5)<input id="p4-opt-auto" type="number" min="0" max="5" value="${o.autoEngineLvl}" /></label>
          <label class="p4-field">مستوى غرفة الاستراحة (0–5)<input id="p4-opt-break" type="number" min="0" max="5" value="${o.breakRoomLvl}" /></label>
          <label class="p4-field">بونص الأدوات (%)<input id="p4-opt-tool" type="number" min="0" max="200" value="${o.toolBonusPct}" /></label>
          <label class="p4-field">PP لكل عامل<input id="p4-opt-ppw" type="number" min="1" step="0.5" value="${o.ppPerWorker}" /></label>
          <label class="p4-field">صافي G/PP للمنتج ($)<input id="p4-opt-gpp" type="number" step="0.01" value="${o.netGpp}" /></label>
          <label class="p4-field">الأجر اليومي/عامل ($)<input id="p4-opt-wage" type="number" step="0.1" value="${o.wagePerWorker}" /></label>
        </div>

        <div class="p4-kpi-grid">
          <div class="p4-kpi"><div class="p4-kpi-val">×${r.totalMult.toFixed(2)}</div><div class="p4-kpi-lbl">مضاعف الترقيات والأدوات</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val cyan">${fmtShort(r.totalPP)} PP</div><div class="p4-kpi-lbl">إجمالي الإنتاج اليومي</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val ${r.netProfit >= 0 ? "emerald" : "crimson"}">${r.netProfit >= 0 ? "+" : ""}$${fmtShort(r.netProfit)}</div><div class="p4-kpi-lbl">صافي الربح اليومي</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val emerald">+${r.gainVsSingle.toFixed(1)}%</div><div class="p4-kpi-lbl">تحسّن مقارنةً بشركة واحدة</div></div>
        </div>

        <div class="p4-table-scroll">
          <table class="p4-table">
            <thead><tr><th>الشركة</th><th>العمال المخصصون</th><th>كفاءة السقف</th><th>الإنتاج (PP)</th><th>الإيراد التقديري</th></tr></thead>
            <tbody>
              ${r.alloc
                .map(
                  (a) => `<tr>
                    <td><strong>شركة #${a.index}</strong></td>
                    <td class="mono">${fmt(a.workers)}</td>
                    <td class="mono">${a.effPct}%</td>
                    <td class="mono">${fmtShort(a.pp)}</td>
                    <td class="mono" style="color:var(--gold-bright)">$${fmtShort(a.pp * Number(o.netGpp || 0))}</td>
                  </tr>`,
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ================= 4) MONTE CARLO (5,000 TRIALS) ================= */
  function runMonteCarlo() {
    const m = p4.mc;
    const trials = Math.max(500, Math.min(20000, Math.round(Number(m.trials || 5000))));
    const hits = Math.max(1, Math.min(2000, Math.round(Number(m.hits || 100))));
    const pWin = Math.max(0, Math.min(1, Number(m.winProb || 50) / 100));
    const pCrit = Math.max(0, Math.min(1, Number(m.critChance || 0) / 100));
    const cMult = Math.max(1, Number(m.critMult || 1));
    const rew = Number(m.rewardPerWin || 0);
    const loot = Number(m.lootBonusPerHit || 0);
    const cost = Number(m.costPerHit || 0);

    const outcomes = new Float64Array(trials);
    let sum = 0;
    let profitCount = 0;
    for (let t = 0; t < trials; t++) {
      let net = 0;
      for (let h = 0; h < hits; h++) {
        const won = Math.random() < pWin;
        const crit = Math.random() < pCrit;
        const hitRev = (won ? rew : 0) * (crit ? cMult : 1) + loot;
        net += hitRev - cost;
      }
      outcomes[t] = net;
      sum += net;
      if (net > 0) profitCount++;
    }
    const sorted = Array.from(outcomes).sort((a, b) => a - b);
    const mean = sum / trials;
    const p5 = sorted[Math.floor(trials * 0.05)];
    const p10 = sorted[Math.floor(trials * 0.1)];
    const p50 = sorted[Math.floor(trials * 0.5)];
    const p90 = sorted[Math.floor(trials * 0.9)];
    const p95 = sorted[Math.floor(trials * 0.95)];
    const min = sorted[0];
    const max = sorted[trials - 1];

    // Build 24 histogram bins
    const binsCount = 24;
    const span = Math.max(1e-6, max - min);
    const bins = new Array(binsCount).fill(0);
    for (let i = 0; i < trials; i++) {
      const idx = Math.min(binsCount - 1, Math.floor(((sorted[i] - min) / span) * binsCount));
      bins[idx]++;
    }
    const maxBin = Math.max(1, ...bins);

    m.lastResult = {
      trials,
      hits,
      mean,
      p5,
      p10,
      p50,
      p90,
      p95,
      min,
      max,
      profitPct: (profitCount / trials) * 100,
      bins,
      maxBin,
    };
    return m.lastResult;
  }

  function renderMonteCarloSvg(res) {
    const W = 680;
    const H = 210;
    const padL = 24;
    const padR = 24;
    const padT = 18;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const bw = plotW / res.bins.length;
    const span = Math.max(1e-6, res.max - res.min);

    const bars = res.bins
      .map((cnt, i) => {
        const valCenter = res.min + ((i + 0.5) / res.bins.length) * span;
        const bh = (cnt / res.maxBin) * plotH;
        const x = padL + i * bw + 1;
        const y = padT + (plotH - bh);
        const fill = valCenter >= 0 ? "#10b981" : "#d94848";
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${fill}" fill-opacity="0.82"><title>${fmtShort(valCenter)}$ (${cnt} تجربة)</title></rect>`;
      })
      .join("");

    const zeroX = res.min <= 0 && res.max >= 0 ? padL + ((0 - res.min) / span) * plotW : null;
    const p50X = padL + ((res.p50 - res.min) / span) * plotW;

    return `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="توزيع أرباح محاكاة مونت كارلو">
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.2)" />
        ${bars}
        ${zeroX !== null ? `<line x1="${zeroX.toFixed(1)}" y1="${padT}" x2="${zeroX.toFixed(1)}" y2="${padT + plotH}" stroke="#f0c65f" stroke-dasharray="4 3" stroke-width="1.5" /><text x="${zeroX.toFixed(1)}" y="12" fill="#f0c65f" font-size="10" text-anchor="middle">التعادل 0$</text>` : ""}
        <line x1="${p50X.toFixed(1)}" y1="${padT}" x2="${p50X.toFixed(1)}" y2="${padT + plotH}" stroke="#38bdf8" stroke-width="2" />
        <text x="${padL}" y="${H - 12}" fill="#9eb5aa" font-size="11" text-anchor="start">$${fmtShort(res.min)}</text>
        <text x="${W / 2}" y="${H - 12}" fill="#38bdf8" font-size="11" font-weight="bold" text-anchor="middle">الوسيط P50: $${fmtShort(res.p50)}</text>
        <text x="${W - padR}" y="${H - 12}" fill="#9eb5aa" font-size="11" text-anchor="end">$${fmtShort(res.max)}</text>
      </svg>
    `;
  }

  function renderMonteCarloView() {
    const m = p4.mc;
    const res = m.lastResult || runMonteCarlo();
    return `
      <div class="p4-card">
        <div class="p4-card-head">
          <div class="p4-card-title">🎲 محاكي Monte Carlo للمعارك (5,000 محاكاة عشوائية)</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="p4-btn" id="p4-mc-run">▶ تشغيل ${fmt(m.trials)} محاكاة</button>
            <button type="button" class="p4-btn-ghost" id="p4-mc-copy">📋 نسخ النتائج لديسكورد</button>
          </div>
        </div>
        <div class="p4-form-grid">
          <label class="p4-field">عدد المحاكيات<input id="p4-mc-trials" type="number" min="500" max="20000" step="500" value="${m.trials}" /></label>
          <label class="p4-field">عدد الضربات بالجولة<input id="p4-mc-hits" type="number" min="1" max="2000" value="${m.hits}" /></label>
          <label class="p4-field">احتمال الفوز/النجاح (%)<input id="p4-mc-win" type="number" min="0" max="100" value="${m.winProb}" /></label>
          <label class="p4-field">فرصة الضربة الحرجة (%)<input id="p4-mc-crit" type="number" min="0" max="100" value="${m.critChance}" /></label>
          <label class="p4-field">مضاعف الحرجة (×)<input id="p4-mc-cmult" type="number" step="0.1" min="1" value="${m.critMult}" /></label>
          <label class="p4-field">عائد الفوز/ضربة ($)<input id="p4-mc-rew" type="number" step="0.1" value="${m.rewardPerWin}" /></label>
          <label class="p4-field">لوت إضافي/ضربة ($)<input id="p4-mc-loot" type="number" step="0.05" value="${m.lootBonusPerHit}" /></label>
          <label class="p4-field">تكلفة الضربة ($)<input id="p4-mc-cost" type="number" step="0.1" value="${m.costPerHit}" /></label>
        </div>

        <div class="p4-kpi-grid">
          <div class="p4-kpi"><div class="p4-kpi-val ${res.profitPct >= 50 ? "emerald" : "crimson"}">${res.profitPct.toFixed(1)}%</div><div class="p4-kpi-lbl">احتمال تحقيق ربح</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val ${res.mean >= 0 ? "emerald" : "crimson"}">${res.mean >= 0 ? "+" : ""}$${fmtShort(res.mean)}</div><div class="p4-kpi-lbl">متوسط الربح المتوقع</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val crimson">$${fmtShort(res.p10)}</div><div class="p4-kpi-lbl">سيناريو متشائم (P10)</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val cyan">$${fmtShort(res.p50)}</div><div class="p4-kpi-lbl">الوسيط (P50)</div></div>
          <div class="p4-kpi"><div class="p4-kpi-val emerald">$${fmtShort(res.p90)}</div><div class="p4-kpi-lbl">سيناريو متفائل (P90)</div></div>
        </div>

        <div class="p4-mc-chart">${renderMonteCarloSvg(res)}</div>
        <div class="p4-note" style="margin-top:10px;margin-bottom:0">
          أفضل تجربة: <strong>$${fmtShort(res.max)}</strong> · أسوأ تجربة: <strong>$${fmtShort(res.min)}</strong> · VaR 5% (P5): <strong>$${fmtShort(res.p5)}</strong>.
        </div>
      </div>
    `;
  }

  /* ================= 5) TIME MACHINE & PRESIDENTS ARCHIVE ================= */
  function renderArchiveView() {
    if (!p4.mapData && !p4.mapLoading && !p4.mapErr) loadArchive(false);

    const md = p4.mapData;
    const pd = p4.presData;
    const snaps = md?.snapshots || [];
    const live = md?.live || null;
    const chosenSnap = snaps.length ? snaps[Math.min(p4.mapIndex, snaps.length - 1)]?.data : live;

    // Compare chosen snapshot vs today (live)
    const diffTiles = [];
    if (chosenSnap?.ownership && live?.ownership) {
      const ids = new Set([...(live.iraqRegions || []), ...(chosenSnap.iraqRegions || [])]);
      for (const id of ids) {
        const cur = live.ownership[id];
        const old = chosenSnap.ownership[id];
        if (!cur && !old) continue;
        const wasIq = old?.c === "iq";
        const isIq = cur?.c === "iq";
        let cls = "";
        let tag = "مستقرة";
        if (p4.mapCompareToday && snaps.length) {
          if (!wasIq && isIq) { cls = "gained"; tag = "🟢 مُكتسبة حديثاً"; }
          else if (wasIq && !isIq) { cls = "lost"; tag = "🔴 مفقودة"; }
        }
        diffTiles.push({
          id,
          name: cur?.n || old?.n || id,
          code: cur?.c || old?.c || "iq",
          dev: cur?.dev ?? old?.dev ?? 0,
          res: cur?.res || old?.res || null,
          cls,
          tag,
        });
      }
    }

    const curGov = pd?.current || null;
    const terms = pd?.terms || [];

    return `
      <div class="p4-card">
        <div class="p4-card-head">
          <div class="p4-card-title">🕰️ آلة الزمن لخريطة العراق (Time Machine)</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="p4-btn-ghost" id="p4-tm-snap">📸 أخذ لقطة اليوم (للقادة)</button>
            <button type="button" class="p4-btn-ghost" id="p4-arch-refresh">↻ تحديث</button>
          </div>
        </div>
        ${md?.dbOffline ? `<div class="p4-note">ℹ️ قاعدة بيانات Neon غير متصلة حالياً — يتم عرض اللقطة الحية لليوم. بعد ضبط <code>DATABASE_URL</code> وتطبيق ملف <code>sql/migrations/001_advanced.sql</code> سيتم تخزين اللقطات اليومية تلقائياً (آخر 90 يوماً).</div>` : ""}
        ${p4.mapLoading ? `<div class="p4-loading">جاري تحميل اللقطات التاريخية...</div>` : `
          <div class="p4-kpi-grid">
            <div class="p4-kpi"><div class="p4-kpi-val">${fmt(chosenSnap?.iraqCount ?? live?.iraqCount ?? 0)}</div><div class="p4-kpi-lbl">مناطق العراق في اللقطة</div></div>
            <div class="p4-kpi"><div class="p4-kpi-val emerald">${fmt(live?.iraqCount ?? 0)}</div><div class="p4-kpi-lbl">مناطق العراق اليوم</div></div>
            <div class="p4-kpi"><div class="p4-kpi-val cyan">${fmtShort(live?.iraqDevelopment ?? 0)}</div><div class="p4-kpi-lbl">التطوير الحالي</div></div>
            <div class="p4-kpi"><div class="p4-kpi-val">${fmt(snaps.length)}</div><div class="p4-kpi-lbl">عدد اللقطات المحفوظة</div></div>
          </div>

          ${snaps.length > 1 ? `
            <div>
              <div style="display:flex;justify-content:space-between;font-size:0.8rem;color:var(--text-muted)">
                <span>اللقطة المختارة: <strong>${esc(fmtDate(snaps[Math.min(p4.mapIndex, snaps.length - 1)]?.takenAt))}</strong></span>
                <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" id="p4-tm-cmp" ${p4.mapCompareToday ? "checked" : ""} /> إبراز التغييرات مقارنةً باليوم</label>
              </div>
              <input id="p4-tm-slider" type="range" min="0" max="${snaps.length - 1}" value="${Math.min(p4.mapIndex, snaps.length - 1)}" class="p4-tm-slider" />
            </div>
          ` : `<div class="p4-note">توجد حالياً ${snaps.length} لقطة محفوظة. سيعمل جدول Cron اليومي (<code>/api/map/snapshot</code>) تلقائياً كل يوم الساعة 03:00 UTC.</div>`}

          <div class="p4-region-grid">
            ${diffTiles.map((t) => `
              <div class="p4-region-tile ${t.cls}">
                <div style="display:flex;align-items:center;gap:5px;font-weight:800">
                  <img src="${flagUrl(t.code)}" class="flag-xs" alt="" />
                  <span>${esc(t.name)}</span>
                </div>
                <div style="font-size:0.72rem;color:var(--text-muted);margin-top:3px">تطوير: <span class="mono">${fmt(t.dev)}</span> ${t.res ? `· ${esc(t.res)}` : ""}</div>
                ${t.cls ? `<div style="font-size:0.72rem;margin-top:2px;font-weight:700">${t.tag}</div>` : ""}
              </div>
            `).join("")}
          </div>
        `}
      </div>

      <div class="p4-card">
        <div class="p4-card-head">
          <div class="p4-card-title">🏛️ أرشيف الحكومات والعهدات الرئاسية لجمهورية العراق</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <span class="p4-badge gold">الكونغرس: ${fmt(curGov?.congressCount || 0)} مقعد</span>
            <button type="button" class="p4-btn-ghost" id="p4-open-featured">🌟 الشخصيات البارزة (khaleesi)</button>
            <button type="button" class="p4-btn-ghost" id="p4-pres-add-new">➕ إضافة / توثيق عهدة (للقادة)</button>
          </div>
        </div>

        ${curGov?.president ? `
          <div class="p4-pres-item open" style="margin-bottom:12px">
            <div style="display:flex;align-items:center;gap:10px">
              ${curGov.president.avatarUrl ? `<img src="${esc(curGov.president.avatarUrl)}" class="avatar-xs" alt="" onerror="this.style.display='none'" />` : ""}
              <div>
                <div style="font-weight:800;color:var(--gold-bright)">👑 الرئيس الحالي: ${esc(curGov.president.username)}</div>
                <div style="font-size:0.78rem;color:var(--text-muted)">
                  النائب: <strong>${esc(curGov.vicePresident?.username || "—")}</strong> · الوزراء: <strong>${(curGov.ministers || []).length}</strong>
                </div>
              </div>
            </div>
            <span class="p4-badge">عهدة نشطة</span>
          </div>
        ` : ""}
        ${(curGov?.ministers || []).length ? `
          <div class="p4-chip-row" style="margin-bottom:14px">
            ${curGov.ministers.map((m) => `<span class="p4-badge cyan">${esc(m.labelAr)}: ${esc(m.user?.username || "—")}</span>`).join("")}
          </div>
        ` : ""}

        ${(() => {
          const sum = pd?.summary || null;
          if (!sum) return "";
          const g = sum.goldenEra;
          const peak = sum.peakTurnoutTerm;
          const fmtDay = (d) => d ? new Date(d).toLocaleDateString("ar-IQ", { year: "numeric", month: "long", day: "numeric" }) : "—";
          return `
            <div class="p4-kpi-grid" style="margin-bottom:12px">
              <div class="p4-kpi"><div class="p4-kpi-val">${fmt(sum.electedTermsCount || 0)}</div><div class="p4-kpi-lbl">عهدات منتخبة (منذ ${esc(sum.foundingElectionAt ? new Date(sum.foundingElectionAt).toLocaleDateString("ar-IQ", { year: "numeric", month: "short" }) : "2025")})</div></div>
              <div class="p4-kpi"><div class="p4-kpi-val cyan">${fmt(sum.uniquePresidentsCount || 0)}</div><div class="p4-kpi-lbl">عدد الرؤساء الفعليين</div></div>
              <div class="p4-kpi"><div class="p4-kpi-val emerald">${esc(sum.mostElected?.username || "—")}</div><div class="p4-kpi-lbl">الأكثر انتخاباً (${fmt(sum.mostElected?.count || 0)} دورات)</div></div>
              <div class="p4-kpi"><div class="p4-kpi-val">${fmt(peak?.totalVotes || 0)} صوت</div><div class="p4-kpi-lbl">أعلى إقبال (${esc(peak?.username || "—")})</div></div>
            </div>

            ${g ? (() => {
              const gKey = g.electionId || (g.dbId ? `manual:${g.dbId}` : "");
              return `
              <div class="p4-golden-card">
                <div style="flex:1;min-width:220px">
                  <div class="p4-golden-title">🏆 ${esc(g.eraLabel || "العهد الذهبي")}: ${esc(g.username || "—")}</div>
                  <div style="font-size:0.78rem;color:var(--text-muted);margin-top:3px">بدأت: ${esc(fmtDay(g.startedAt))} ${g.regionsCount != null ? `· المناطق: <strong>${fmt(g.regionsCount)}</strong>` : ""} ${g.devScore != null ? `· التطوير: <strong>${fmtShort(g.devScore)}</strong>` : ""} ${g.editedBy ? `· <span class="p4-editor-tag">✍️ المسؤول: ${esc(g.editedBy)}</span>` : ""}</div>
                  ${g.highlights ? `<div style="font-size:0.82rem;color:var(--text);margin-top:5px">${esc(g.highlights)}</div>` : ""}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                  <span class="p4-badge gold">معتمد من القيادة</span>
                  ${gKey ? `<button type="button" class="p4-btn-ghost" style="padding:4px 9px;font-size:0.74rem" data-p4-pres-edit="${esc(gKey)}">✏️ تعديل</button>` : ""}
                  ${g.dbId ? `<button type="button" class="p4-btn-ghost" style="padding:4px 9px;font-size:0.74rem;color:#fca5a5" data-p4-pres-del="${esc(g.dbId)}" data-p4-pres-del-kind="${esc(g.source === "manual_verified" ? "manual" : "annotation")}">${g.source === "manual_verified" ? "🗑️ حذف" : "🗑️ مسح الوسام"}</button>` : ""}
                </div>
              </div>`;
            })() : peak ? `
              <div class="p4-golden-card">
                <div>
                  <div class="p4-golden-title">⭐ أعلى دورة انتخابية إقبالاً (مرشّح للعهد الذهبي): ${esc(peak.username || "—")}</div>
                  <div style="font-size:0.78rem;color:var(--text-muted);margin-top:3px">بتاريخ ${esc(fmtDay(peak.startedAt))} — حصل على <strong>${fmt(peak.winnerVotes)}</strong> من <strong>${fmt(peak.totalVotes)}</strong> صوت (${peak.votePct ?? 0}%). يمكن للقيادة (7ayawi / الرئيس) اعتماد أي عهدة أخرى (مثلاً قبل شهرين) كـ <strong>«العهد الذهبي»</strong> وتوثيق مناطقها وتطويرها بالزر بجانبها.</div>
                </div>
                <span class="p4-badge gold">إحصائية حقيقية</span>
              </div>
            ` : ""}
          `;
        })()}

        ${p4.presEditKey === "new" ? `
          <form class="p4-pres-editor" id="p4-pres-form" style="margin-bottom:14px">
            <div style="font-weight:800;color:var(--gold-bright);margin-bottom:8px">➕ إضافة / توثيق عهدة تاريخية</div>
            <div class="p4-tag-presets">
              <span class="muted" style="font-size:0.72rem;font-weight:700">وسوم سريعة:</span>
              ${ERA_TAG_PRESETS.map((tp) => `<button type="button" class="p4-tag-chip" data-p4-tag-badge="${esc(tp.badge)}" data-p4-tag-label="${esc(tp.label)}">${esc(tp.label)}</button>`).join("")}
            </div>
            <div class="p4-form-grid" style="margin-bottom:8px">
              <label class="p4-field">اسم الرئيس<input name="username" required placeholder="مثال: Jubx4" /></label>
              <label class="p4-field">تاريخ البداية<input name="startedAt" type="date" min="2020-01-01" required /></label>
              <label class="p4-field">تاريخ النهاية (اختياري)<input name="endedAt" type="date" min="2020-01-01" /></label>
              <label class="p4-field">تصنيف العهدة
                <select name="eraBadge">
                  <option value="">بدون تصنيف</option>
                  <option value="golden">🏆 العهد الذهبي</option>
                  <option value="expansion">⚔️ عهد التوسع</option>
                  <option value="building">🏗️ عهد البناء</option>
                  <option value="founding">🌱 عهد التأسيس</option>
                  <option value="stability">🛡️ عهد الاستقرار</option>
                  <option value="crisis">⚠️ عهد التحديات / سلبي</option>
                  <option value="custom">⭐ مخصّص حر</option>
                </select>
              </label>
              <label class="p4-field">الوسام / العنوان المخصّص<input name="eraLabel" placeholder="مثال: شيوعية، كاره أوفرسيل، العهد الذهبي..." /></label>
              <label class="p4-field">عدد المناطق في العهدة<input name="regionsCount" type="number" min="0" placeholder="مثال: 12" /></label>
              <label class="p4-field">مستوى التطوير<input name="devScore" type="number" step="0.1" min="0" placeholder="مثال: 2100" /></label>
              <label class="p4-field">تعديل من المسؤول (اختياري)<input name="editedBy" placeholder="اتركه فارغاً لاستخدام اسمك المسجل" /></label>
            </div>
            <label class="p4-field" style="margin-bottom:8px">أبرز الإنجازات أو الملاحظات<input name="highlights" placeholder="اكتب الإنجازات أو الملاحظات الموثقة لهذه الحكومة..." /></label>
            <label style="display:flex;align-items:center;gap:6px;font-size:0.8rem;margin-bottom:10px;cursor:pointer"><input name="isGoldenEra" type="checkbox" /> تثبيت هذه العهدة في البطاقة العلوية (<strong>🏆 العهد الذهبي / المميزة</strong>)</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="submit" class="p4-btn" ${p4.presSaving ? "disabled" : ""}>${p4.presSaving ? "جاري الحفظ..." : "💾 حفظ في Neon"}</button>
              <button type="button" class="p4-btn-ghost" id="p4-pres-cancel">إلغاء</button>
            </div>
          </form>
        ` : ""}

        <div class="p4-card-head" style="margin-bottom:8px">
          <div class="p4-card-title" style="font-size:0.9rem">📜 السجل الكامل لرؤساء العراق من WarEra (${terms.length} دورة انتخابية)</div>
          <span style="font-size:0.74rem;color:var(--text-muted)">المصدر: انتخابات العراق الرسمية + توثيق القادة</span>
        </div>
        ${terms.length ? (() => {
          const shown = p4.presShowAll ? terms : terms.slice(0, 12);
          const fmtDay = (d) => d ? new Date(d).toLocaleDateString("ar-IQ", { year: "numeric", month: "short", day: "numeric" }) : "—";
          return `
          <div class="p4-pres-timeline">
            ${shown.map((t) => {
              const eKey = t.electionId || `manual:${t.dbId}`;
              const badgeInfo = t.isGoldenEra ? { label: t.eraLabel || "🏆 العهد الذهبي", cls: "gold" } : t.eraBadge && ERA_BADGES[t.eraBadge] ? { label: t.eraLabel || ERA_BADGES[t.eraBadge].label, cls: ERA_BADGES[t.eraBadge].cls } : null;
              const isEditing = p4.presEditKey === eKey;
              return `
                <div class="p4-pres-item ${t.isGoldenEra ? "golden" : t.isCurrent ? "open" : ""}">
                  <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:220px">
                    ${t.avatarUrl ? `<img src="${esc(t.avatarUrl)}" class="avatar-xs" alt="" onerror="this.style.display='none'" />` : `<span style="width:28px;height:28px;border-radius:50%;background:var(--bg-elev);display:inline-flex;align-items:center;justify-content:center;font-size:0.8rem">🏛️</span>`}
                    <div style="flex:1">
                      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                        <strong>${t.username ? esc(t.username) : "دورة بدون مرشحين"}</strong>
                        ${t.isCurrent ? `<span class="p4-badge">الرئيس الحالي</span>` : ""}
                        ${badgeInfo ? `<span class="p4-badge ${badgeInfo.cls}">${esc(badgeInfo.label)}</span>` : ""}
                        ${t.source === "manual_verified" ? `<span class="p4-badge cyan">موثق يدوياً</span>` : ""}
                      </div>
                      <div class="p4-pres-meta">
                        <span>من: ${esc(fmtDay(t.startedAt))}</span>
                        <span>${t.endedAt ? `إلى: ${esc(fmtDay(t.endedAt))}` : t.isCurrent ? "— مستمرة حالياً" : ""}</span>
                        ${t.totalVotes > 0 ? `<span class="mono">🗳️ ${fmt(t.winnerVotes)}/${fmt(t.totalVotes)} (${t.votePct ?? 0}%)</span>` : ""}
                        ${t.candidatesCount > 0 ? `<span>مرشحون: ${fmt(t.candidatesCount)}</span>` : ""}
                        ${t.regionsCount != null ? `<span>🗺️ ${fmt(t.regionsCount)} منطقة</span>` : ""}
                        ${t.devScore != null ? `<span>📈 تطوير ${fmtShort(t.devScore)}</span>` : ""}
                        ${t.editedBy ? `<span class="p4-editor-tag">✍️ عُدّل بواسطة: ${esc(t.editedBy)}</span>` : ""}
                      </div>
                      ${t.highlights ? `<div class="p4-pres-note">${esc(t.highlights)}</div>` : ""}
                    </div>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                    ${t.username ? `<button type="button" class="p4-btn-ghost" style="padding:4px 9px;font-size:0.74rem" data-p4-pres-edit="${esc(eKey)}">✏️ ${t.source === "manual_verified" ? "تعديل" : "تصنيف / تعديل"}</button>` : ""}
                    ${t.dbId && t.source === "manual_verified" ? `<button type="button" class="p4-btn-ghost" style="padding:4px 9px;font-size:0.74rem;color:#fca5a5" data-p4-pres-del="${esc(t.dbId)}" data-p4-pres-del-kind="manual">🗑️ حذف</button>` : ""}
                    ${t.dbId && t.source !== "manual_verified" && t.hasManualMeta ? `<button type="button" class="p4-btn-ghost" style="padding:4px 9px;font-size:0.74rem;color:#fca5a5" data-p4-pres-del="${esc(t.dbId)}" data-p4-pres-del-kind="annotation">🗑️ مسح التصنيف</button>` : ""}
                  </div>
                  ${isEditing ? `
                    <form class="p4-pres-editor" data-p4-pres-save="${esc(eKey)}" data-p4-db-id="${esc(t.source === "manual_verified" ? (t.dbId || "") : "")}" data-p4-election-id="${esc(t.electionId || "")}" data-p4-user-id="${esc(t.userId || "")}" data-p4-username="${esc(t.username || "")}" data-p4-start="${esc(t.startedAt || "")}" data-p4-end="${esc(t.endedAt || "")}">
                      <div class="p4-tag-presets">
                        <span class="muted" style="font-size:0.72rem;font-weight:700">وسوم سريعة:</span>
                        ${ERA_TAG_PRESETS.map((tp) => `<button type="button" class="p4-tag-chip" data-p4-tag-badge="${esc(tp.badge)}" data-p4-tag-label="${esc(tp.label)}">${esc(tp.label)}</button>`).join("")}
                      </div>
                      <div class="p4-form-grid" style="margin-bottom:8px">
                        ${t.source === "manual_verified" ? `
                          <label class="p4-field">اسم الرئيس<input name="username" required value="${esc(t.username || "")}" /></label>
                          <label class="p4-field">تاريخ البداية<input name="startedAt" type="date" min="2020-01-01" value="${esc(toDateInput(t.startedAt))}" /></label>
                          <label class="p4-field">تاريخ النهاية<input name="endedAt" type="date" min="2020-01-01" value="${esc(toDateInput(t.endedAt))}" /></label>
                        ` : ""}
                        <label class="p4-field">وسام العهدة
                          <select name="eraBadge">
                            <option value="" ${!t.eraBadge ? "selected" : ""}>بدون تصنيف</option>
                            <option value="golden" ${t.eraBadge === "golden" || t.isGoldenEra ? "selected" : ""}>🏆 العهد الذهبي</option>
                            <option value="expansion" ${t.eraBadge === "expansion" ? "selected" : ""}>⚔️ عهد التوسع</option>
                            <option value="building" ${t.eraBadge === "building" ? "selected" : ""}>🏗️ عهد البناء</option>
                            <option value="founding" ${t.eraBadge === "founding" ? "selected" : ""}>🌱 عهد التأسيس</option>
                            <option value="stability" ${t.eraBadge === "stability" ? "selected" : ""}>🛡️ عهد الاستقرار</option>
                            <option value="crisis" ${t.eraBadge === "crisis" ? "selected" : ""}>⚠️ عهد التحديات / سلبي</option>
                            <option value="custom" ${t.eraBadge === "custom" ? "selected" : ""}>⭐ مخصّص حر</option>
                          </select>
                        </label>
                        <label class="p4-field">الوسام / العنوان المخصّص<input name="eraLabel" value="${esc(t.eraLabel || "")}" placeholder="مثال: شيوعية، كاره أوفرسيل، العهد الذهبي..." /></label>
                        <label class="p4-field">عدد المناطق<input name="regionsCount" type="number" min="0" value="${t.regionsCount != null ? esc(t.regionsCount) : ""}" /></label>
                        <label class="p4-field">مستوى التطوير<input name="devScore" type="number" step="0.1" min="0" value="${t.devScore != null ? esc(t.devScore) : ""}" /></label>
                        <label class="p4-field">تعديل من المسؤول<input name="editedBy" value="${esc(t.editedBy || "")}" placeholder="اتركه فارغاً لاستخدام اسمك" /></label>
                      </div>
                      <label class="p4-field" style="margin-bottom:8px">أبرز الإنجازات أو الملاحظات<input name="highlights" value="${esc(t.highlights || "")}" placeholder="توسع، اقتصاد، حروب، تحالفات، ملاحظات..." /></label>
                      <label style="display:flex;align-items:center;gap:6px;font-size:0.8rem;margin-bottom:10px;cursor:pointer"><input name="isGoldenEra" type="checkbox" ${t.isGoldenEra ? "checked" : ""} /> تثبيت في البطاقة العلوية (<strong>🏆 العهد الذهبي / المميزة</strong>)</label>
                      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                        <button type="submit" class="p4-btn" ${p4.presSaving ? "disabled" : ""}>${p4.presSaving ? "جاري الحفظ..." : "💾 حفظ التعديل"}</button>
                        ${t.dbId ? `<button type="button" class="p4-btn-ghost" style="color:#fca5a5" data-p4-pres-del="${esc(t.dbId)}" data-p4-pres-del-kind="${esc(t.source === "manual_verified" ? "manual" : "annotation")}">${t.source === "manual_verified" ? "🗑️ حذف السجل" : "🗑️ مسح التصنيف"}</button>` : ""}
                        <button type="button" class="p4-btn-ghost" id="p4-pres-cancel">إلغاء</button>
                      </div>
                    </form>
                  ` : ""}
                </div>
              `;
            }).join("")}
          </div>
          ${terms.length > 12 ? `<button type="button" class="p4-btn-ghost" id="p4-pres-more" style="margin-top:10px;width:100%;justify-content:center">${p4.presShowAll ? "عرض أحدث 12 دورة فقط" : `عرض كل الدورات (${terms.length})`}</button>` : ""}
          <div class="p4-note" style="margin-top:10px;margin-bottom:0">ℹ️ بيانات الفائزين وعدد الأصوات تُجلب تلقائياً من WarEra (منذ تأسيس العراق). أما أرقام المناطق والتطوير للعهود القديمة قبل بدء <strong>آلة الزمن</strong> فيمكن للقيادة (بعد تسجيل الدخول من <strong>الإعلام</strong>) توثيقها وتصنيف أي حكومة كـ <strong>العهد الذهبي</strong> بالضغط على <strong>«✏️ تصنيف»</strong>.</div>
        `;
        })() : `<div class="p4-note" style="margin:0">جاري جلب تاريخ الانتخابات الرئاسية من WarEra...</div>`}
      </div>
    `;
  }

  /* ================= MAIN TAB RENDER ================= */
  function renderPhase4Tab() {
    let view = "";
    if (p4.sub === "news") view = renderNewsView();
    else if (p4.sub === "mojaz") {
      window.Mojaz?.configure?.({ rerender, showToast: p4.helpers.showToast });
      view = window.Mojaz?.renderSection?.() || `<div class="panel">جاري تحميل استوديو الموجز...</div>`;
    }
    else if (p4.sub === "weekly") {
      window.WeeklyReport?.configure?.({ rerender, showToast: p4.helpers.showToast });
      view = window.WeeklyReport?.renderSection?.() || `<div class="panel">جاري تحميل التقرير الحربي الأسبوعي...</div>`;
    }
    else if (p4.sub === "companies") view = renderCompaniesView();
    else if (p4.sub === "optimizer") view = renderOptimizerView();
    else if (p4.sub === "workers") view = window.Phase6?.renderWorkersSection?.() || "";
    else if (p4.sub === "writer") view = window.Phase6?.renderWriterGiveawaysSection?.() || "";
    else if (p4.sub === "montecarlo") view = renderMonteCarloView();
    else if (p4.sub === "archive") view = renderArchiveView();

    return `
      <div class="p4-toolbar">
        <div class="p4-subtabs">
          <button type="button" class="p4-subtab ${p4.sub === "news" ? "active" : ""}" data-p4-sub="news">📰 الأخبار</button>
          <button type="button" class="p4-subtab ${p4.sub === "mojaz" ? "active" : ""}" data-p4-sub="mojaz">🔒 الموجز اليومي (إعلام)</button>
          <button type="button" class="p4-subtab ${p4.sub === "weekly" ? "active" : ""}" data-p4-sub="weekly">🔒 التقرير الأسبوعي (إعلام)</button>
          <button type="button" class="p4-subtab ${p4.sub === "companies" ? "active" : ""}" data-p4-sub="companies">🏭 شركات المواطنين</button>
          <button type="button" class="p4-subtab ${p4.sub === "optimizer" ? "active" : ""}" data-p4-sub="optimizer">⚙️ مُحسّن العمال</button>
          <button type="button" class="p4-subtab ${p4.sub === "workers" ? "active" : ""}" data-p4-sub="workers">👷 موزّع العمال والمطارق</button>
          <button type="button" class="p4-subtab ${p4.sub === "writer" ? "active" : ""}" data-p4-sub="writer">✍️ محرر الأخبار والسحوبات</button>
          <button type="button" class="p4-subtab ${p4.sub === "montecarlo" ? "active" : ""}" data-p4-sub="montecarlo">🎲 محاكي Monte Carlo</button>
          <button type="button" class="p4-subtab ${p4.sub === "archive" ? "active" : ""}" data-p4-sub="archive">🕰️ آلة الزمن والرؤساء</button>
        </div>
      </div>
      ${view}
    `;
  }

  /* ================= EVENTS ================= */
  function bindEvents(root) {
    root.querySelectorAll("[data-p4-sub]").forEach((b) =>
      b.addEventListener("click", () => {
        p4.sub = b.dataset.p4Sub;
        rerender();
      }),
    );

    if (p4.sub === "mojaz") {
      window.Mojaz?.configure?.({ rerender, showToast: p4.helpers.showToast });
      window.Mojaz?.bindDynamic?.(root);
    }
    if (p4.sub === "weekly") {
      window.WeeklyReport?.configure?.({ rerender, showToast: p4.helpers.showToast });
      window.WeeklyReport?.bindDynamic?.(root);
    }
    if (["workers", "writer"].includes(p4.sub)) {
      window.Phase6?.bindEvents?.(root);
    }

    // News events
    root.querySelectorAll("[data-p4-nscope]").forEach((b) =>
      b.addEventListener("click", () => {
        p4.newsScope = b.dataset.p4Nscope;
        p4.newsCat = "all";
        loadNews(true);
      }),
    );
    root.querySelectorAll("[data-p4-ntype]").forEach((b) =>
      b.addEventListener("click", () => {
        p4.newsType = b.dataset.p4Ntype;
        loadNews(true);
      }),
    );
    root.querySelectorAll("[data-p4-ncat]").forEach((b) =>
      b.addEventListener("click", () => {
        p4.newsCat = b.dataset.p4Ncat;
        rerender();
      }),
    );
    root.querySelector("#p4-news-refresh")?.addEventListener("click", () => loadNews(true));
    root.querySelector("#p4-news-copy")?.addEventListener("click", () => {
      const items = (p4.newsData?.items || []).slice(0, 8);
      if (!items.length) return toast("لا أخبار للنسخ.");
      copyText(`📰 **آخر أخبار WarEra (${p4.newsScope === "ar" ? "عربي" : p4.newsScope === "iraq" ? "العراق" : p4.newsScope === "guides" ? "الأدلة" : p4.newsScope === "en" ? "إنجليزي" : "عالمي"}) — موقع العراق (7ayawi)**\n` + items.map((n, i) => `${i + 1}. **${n.title}** — ${n.authorName} (👍 ${n.likes})`).join("\n"));
    });
    root.querySelectorAll("[data-p4-ai-id]").forEach((b) =>
      b.addEventListener("click", () => {
        if (window.Phase3?.translateArticle) {
          window.Phase3.translateArticle({ articleId: b.dataset.p4AiId, title: b.dataset.p4AiTitle });
        } else {
          toast("المساعد الذكي غير جاهز بعد.");
        }
      }),
    );

    // Companies events
    root.querySelector("#p4-comp-refresh")?.addEventListener("click", () => loadCompanies(true));
    root.querySelector("#p4-comp-limit")?.addEventListener("change", (e) => {
      p4.compLimit = Number(e.target.value || 120);
      loadCompanies(true);
    });
    root.querySelectorAll("[data-p4-cfilter]").forEach((b) =>
      b.addEventListener("click", () => {
        p4.compFilter = b.dataset.p4Cfilter;
        rerender();
      }),
    );
    root.querySelector("#p4-comp-copy")?.addEventListener("click", () => {
      const d = p4.compData;
      if (!d) return toast("لا توجد بيانات شركات للنسخ.");
      const top = (d.byType || []).slice(0, 5).map((t) => `• ${ITEM_AR[t.type] || t.type}: **${t.count}** (داخل ${t.inside} / خارج ${t.outside})`).join("\n");
      copyText(`🏭 **مسح شركات المواطنين العراقيين — موقع العراق (7ayawi)**\n• إجمالي المفحوصة: **${d.total}** (داخل العراق: **${d.insideIraq}** | خارج العراق: **${d.outsideIraq}**)\n• إجمالي القيمة التقديرية: **$${fmtShort(d.totalEstimatedValue)}**\n${top}`);
    });

    // Optimizer events
    const bindOpt = (sel, key) => {
      const el = root.querySelector(sel);
      if (!el) return;
      el.addEventListener("change", () => {
        p4.opt[key] = Number(el.value || 0);
        rerender();
      });
    };
    bindOpt("#p4-opt-workers", "workers");
    bindOpt("#p4-opt-companies", "companies");
    bindOpt("#p4-opt-auto", "autoEngineLvl");
    bindOpt("#p4-opt-break", "breakRoomLvl");
    bindOpt("#p4-opt-tool", "toolBonusPct");
    bindOpt("#p4-opt-ppw", "ppPerWorker");
    bindOpt("#p4-opt-gpp", "netGpp");
    bindOpt("#p4-opt-wage", "wagePerWorker");
    root.querySelector("#p4-opt-copy")?.addEventListener("click", () => {
      const r = calcOptimizer();
      copyText(`⚙️ **خطة توزيع العمال والأدوات — موقع العراق (7ayawi)**\n• العمال: ${p4.opt.workers} موزعين على **${p4.opt.companies}** شركات\n• المضاعف: **×${r.totalMult.toFixed(2)}**\n• الإنتاج اليومي: **${fmtShort(r.totalPP)} PP** · الصافي: **$${fmtShort(r.netProfit)}** (+${r.gainVsSingle.toFixed(1)}% عن شركة واحدة)`);
    });

    // Monte Carlo events
    const bindMc = (sel, key) => {
      const el = root.querySelector(sel);
      if (!el) return;
      el.addEventListener("change", () => {
        p4.mc[key] = Number(el.value || 0);
      });
    };
    bindMc("#p4-mc-trials", "trials");
    bindMc("#p4-mc-hits", "hits");
    bindMc("#p4-mc-win", "winProb");
    bindMc("#p4-mc-crit", "critChance");
    bindMc("#p4-mc-cmult", "critMult");
    bindMc("#p4-mc-rew", "rewardPerWin");
    bindMc("#p4-mc-loot", "lootBonusPerHit");
    bindMc("#p4-mc-cost", "costPerHit");
    root.querySelector("#p4-mc-run")?.addEventListener("click", () => {
      runMonteCarlo();
      rerender();
    });
    root.querySelector("#p4-mc-copy")?.addEventListener("click", () => {
      const res = p4.mc.lastResult || runMonteCarlo();
      copyText(`🎲 **نتائج محاكاة Monte Carlo (${fmt(res.trials)} تجربة) — موقع العراق (7ayawi)**\n• احتمال الربح: **${res.profitPct.toFixed(1)}%**\n• متوسط الربح: **$${fmtShort(res.mean)}**\n• P10: $${fmtShort(res.p10)} | P50: $${fmtShort(res.p50)} | P90: $${fmtShort(res.p90)}`);
    });

    // Archive events
    root.querySelector("#p4-arch-refresh")?.addEventListener("click", () => loadArchive(true));
    root.querySelector("#p4-tm-snap")?.addEventListener("click", triggerManualSnapshot);
    root.querySelector("#p4-tm-slider")?.addEventListener("input", (e) => {
      p4.mapIndex = Number(e.target.value || 0);
      rerender();
    });
    root.querySelector("#p4-tm-cmp")?.addEventListener("change", (e) => {
      p4.mapCompareToday = Boolean(e.target.checked);
      rerender();
    });
    root.querySelector("#p4-pres-more")?.addEventListener("click", () => {
      p4.presShowAll = !p4.presShowAll;
      rerender();
    });
    root.querySelector("#p4-pres-add-new")?.addEventListener("click", () => {
      p4.presEditKey = p4.presEditKey === "new" ? null : "new";
      rerender();
    });
    root.querySelectorAll("[data-p4-pres-edit]").forEach((b) =>
      b.addEventListener("click", () => {
        const key = b.dataset.p4PresEdit;
        p4.presEditKey = p4.presEditKey === key ? null : key;
        rerender();
      }),
    );
    root.querySelectorAll("#p4-pres-cancel").forEach((b) =>
      b.addEventListener("click", () => {
        p4.presEditKey = null;
        rerender();
      }),
    );
    root.querySelectorAll("[data-p4-tag-badge]").forEach((chip) =>
      chip.addEventListener("click", () => {
        const form = chip.closest("form");
        if (!form) return;
        const badgeSel = form.querySelector('select[name="eraBadge"]');
        const labelInp = form.querySelector('input[name="eraLabel"]');
        if (badgeSel) badgeSel.value = chip.dataset.p4TagBadge || "custom";
        if (labelInp) labelInp.value = chip.dataset.p4TagLabel || "";
      }),
    );
    root.querySelectorAll("[data-p4-pres-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.dataset.p4PresDel;
        const kind = b.dataset.p4PresDelKind || "manual";
        const r = await fetch(`/api/presidents?id=${encodeURIComponent(id)}`, { method: "DELETE" });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error) return toast(d.error || "يتطلب تسجيل دخول القادة من بوابة الإعلام.");
        toast(kind === "manual" ? "تم حذف السجل اليدوي بنجاح." : "تم مسح التصنيف بنجاح.");
        p4.presEditKey = null;
        loadArchive(true);
      }),
    );
    const savePresForm = async (form, extra = {}) => {
      const fd = new FormData(form);
      const payload = {
        dbId: extra.dbId ? Number(extra.dbId) : undefined,
        electionId: extra.electionId || undefined,
        userId: extra.userId || undefined,
        username: String(fd.get("username") || extra.username || "").trim(),
        startedAt: String(fd.get("startedAt") || extra.startedAt || "").trim() || undefined,
        endedAt: fd.has("endedAt") ? (String(fd.get("endedAt") || "").trim() || null) : (extra.endedAt || undefined),
        eraBadge: String(fd.get("eraBadge") || "").trim() || undefined,
        eraLabel: String(fd.get("eraLabel") || "").trim() || undefined,
        regionsCount: fd.get("regionsCount") !== "" ? fd.get("regionsCount") : null,
        devScore: fd.get("devScore") !== "" ? fd.get("devScore") : null,
        highlights: String(fd.get("highlights") || "").trim() || undefined,
        editedBy: String(fd.get("editedBy") || "").trim() || undefined,
        isGoldenEra: Boolean(fd.get("isGoldenEra")),
      };
      p4.presSaving = true;
      rerender();
      try {
        const r = await fetch("/api/presidents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error) {
          toast(d.error || "يتطلب تسجيل دخول القادة من بوابة الإعلام.");
          return;
        }
        toast(payload.isGoldenEra ? "🏆 تم حفظ وتثبيت العهدة بنجاح!" : "تم حفظ التعديلات والتصنيف بنجاح!");
        p4.presEditKey = null;
        await loadArchive(true);
      } catch {
        toast("تعذّر حفظ البيانات حالياً.");
      } finally {
        p4.presSaving = false;
        rerender();
      }
    };
    const newPresForm = root.querySelector("#p4-pres-form");
    if (newPresForm) {
      newPresForm.addEventListener("submit", (e) => {
        e.preventDefault();
        savePresForm(newPresForm);
      });
    }
    root.querySelectorAll("[data-p4-pres-save]").forEach((form) => {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        savePresForm(form, {
          dbId: form.dataset.p4DbId,
          electionId: form.dataset.p4ElectionId,
          userId: form.dataset.p4UserId,
          username: form.dataset.p4Username,
          startedAt: form.dataset.p4Start,
          endedAt: form.dataset.p4End,
        });
      });
    });
    const openFeaturedBtn = root.querySelector("#p4-open-featured");
    if (openFeaturedBtn) {
      openFeaturedBtn.addEventListener("click", () => {
        if (typeof p4.helpers.switchTab === "function") {
          p4.helpers.switchTab("gov");
          setTimeout(() => {
            document.getElementById("featured-figures")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 120);
        }
      });
    }
  }

  window.Phase4 = {
    configure(h) {
      Object.assign(p4.helpers, h);
    },
    setCountry() {
      p4.compData = null;
      p4.compErr = "";
      p4.compLoading = false;
      p4.mapData = null;
      p4.mapErr = "";
      p4.mapLoading = false;
      p4.presData = null;
      p4.presErr = "";
      p4.presLoading = false;
      p4.presEditKey = null;
      if (p4.helpers.getTab?.() === "phase4") {
        if (p4.sub === "companies") loadCompanies(false);
        else if (p4.sub === "archive") loadArchive(false);
      }
    },
    renderPhase4Tab,
    bindEvents,
    openSub(sub) {
      p4.sub = sub;
    },
  };
})();
