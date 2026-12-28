/* Phase 6: Simple Utility Tools (Crafting/Cases, Senate View, Writer, Edging, Bounties/Giveaways) */
(function () {
  "use strict";

  const DRAFT_KEY = "iraq_writer_draft_v1";
  const GIVEAWAY_KEY = "iraq_giveaways_joined_v1";

  let cfg = {
    showToast: () => {},
    rerender: () => {},
    getTab: () => "",
    getAppData: () => null,
    getCountry: () => ({ code: "iq", nameAr: "العراق" }),
    getProfile: () => null,
  };

  const loadJoined = () => {
    try { return new Set(JSON.parse(localStorage.getItem(GIVEAWAY_KEY) || "[]")); } catch { return new Set(); }
  };
  const saveJoined = (set) => {
    try { localStorage.setItem(GIVEAWAY_KEY, JSON.stringify([...set])); } catch {}
  };

  const state = {
    sub: "economy", // economy | senate | writer | edging | bounties
    loading: false,
    error: null,
    data: null,
    // Crafting & Cases
    caseCode: "case1",
    caseAvgDrop: 4.5,
    luckQuery: "",
    luckLoading: false,
    luckResult: null,
    luckError: "",
    // Senate
    senateSearch: "",
    // Writer
    writerTitle: localStorage.getItem(DRAFT_KEY + "_t") || "",
    writerBody: localStorage.getItem(DRAFT_KEY + "_b") || "",
    // Edging Calculator
    hpCur: 60,
    hpMax: 100,
    hgCur: 3,
    hgMax: 10,
    afkHours: 8,
    regenPerHour: 10,
    // Bounties & Gear Hunter
    bountyScope: "high", // high | managed | all
    sendingDiscord: false,
    joinedGiveaways: loadJoined(),
  };

  function avatarHtml(profile, fallbackName) {
    const name = String(profile?.username || fallbackName || "?").trim();
    const init = esc(name.slice(0, 2).toUpperCase());
    const url = profile?.avatarUrl;
    if (url) {
      return `<img class="p6-avatar" src="/api/img-proxy?url=${encodeURIComponent(url)}" alt="${esc(name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'" /><span class="p6-avatar-fb" style="display:none">${init}</span>`;
    }
    return `<span class="p6-avatar-fb">${init}</span>`;
  }

  function ministerRoleMeta(m) {
    const raw = String(m?.title || m?.role || m?.type || "").trim();
    const custom = String(m?.customTitle || "").trim();
    const key = raw.toLowerCase();
    if (key.includes("defense") || key.includes("war")) return { cls: "p6-role-defense", color: "#e11d48", label: custom || "وزير الدفاع" };
    if (key.includes("econ") || key.includes("financ") || key.includes("treas")) return { cls: "p6-role-economy", color: "#f59e0b", label: custom || "وزير الاقتصاد" };
    if (key.includes("foreign") || key.includes("diplom")) return { cls: "p6-role-foreign", color: "#38bdf8", label: custom || "وزير الخارجية" };
    if (key.includes("inter") || key.includes("secur")) return { cls: "p6-role-interior", color: "#f97316", label: custom || "وزير الداخلية" };
    if (key.includes("educ")) return { cls: "p6-role-advisor", color: "#a855f7", label: custom || "وزير التعليم" };
    if (key.includes("advis")) return { cls: "p6-role-advisor", color: "#a855f7", label: custom || "مستشار" };
    return { cls: "p6-role-advisor", color: "#a855f7", label: custom || raw || "وزير" };
  }

  function getLeaderToken() {
    try {
      return localStorage.getItem("iraq_leader_token") || localStorage.getItem("leaderToken") || sessionStorage.getItem("iraq_leader_token") || "";
    } catch { return ""; }
  }

  async function sendDiscordAlert(payload) {
    if (state.sendingDiscord) return;
    state.sendingDiscord = true;
    cfg.rerender();
    try {
      const headers = { "Content-Type": "application/json" };
      const tok = getLeaderToken();
      if (tok) headers.Authorization = `Bearer ${tok}`;
      const res = await fetch(`/api/tools-pack?country=${encodeURIComponent(cfg.getCountry()?.code || "iq")}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      cfg.showToast(json?.message || "تم الإرسال إلى ديسكورد ✓");
    } catch (e) {
      cfg.showToast(e instanceof Error ? e.message : "تعذّر الإرسال إلى ديسكورد");
    } finally {
      state.sendingDiscord = false;
      cfg.rerender();
    }
  }

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const fmt = (n, d = 2) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: d });

  const P6_ACTIVE_TABS = new Set(["radar", "sim", "phase4", "api"]);

  function ensureLoaded() {
    if (!state.data && !state.loading && !state.error) {
      fetchPack(false);
    }
  }

  async function fetchPack(force = false) {
    if (state.loading) return;
    state.loading = true;
    state.error = null;
    if (P6_ACTIVE_TABS.has(cfg.getTab())) cfg.rerender();
    try {
      const res = await fetch(`/api/tools-pack${force ? "?refresh=1" : ""}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      state.data = json;
      const c1 = (json.cases || []).find((c) => c.code === state.caseCode);
      if (c1 && state.caseAvgDrop === 4.5) {
        state.caseAvgDrop = Math.round(c1.marketPrice * 100) / 100;
      }
      if (force) cfg.showToast("تم تحديث الأسعار والعقود وحالة الخوادم");
    } catch (e) {
      state.error = e instanceof Error ? e.message : "تعذّر جلب بيانات الأدوات";
    } finally {
      state.loading = false;
      if (P6_ACTIVE_TABS.has(cfg.getTab())) cfg.rerender();
    }
  }

  async function runLuckLookup(username) {
    const q = String(username || "").trim();
    if (!q) return;
    state.luckLoading = true;
    state.luckError = "";
    state.luckResult = null;
    cfg.rerender();
    try {
      const res = await fetch(`/api/tools-pack?lookup=${encodeURIComponent(q)}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "لم يتم العثور على اللاعب");
      state.luckResult = json.player;
    } catch (e) {
      state.luckError = e instanceof Error ? e.message : "خطأ أثناء البحث";
    } finally {
      state.luckLoading = false;
      cfg.rerender();
    }
  }

  function renderEconomySub() {
    ensureLoaded();
    const d = state.data;
    if (state.loading && !d) return `<div class="p6-card"><div class="p6-empty">جاري تحميل أسعار السوق ووصفات الصناعة...</div></div>`;
    if (state.error && !d) return `<div class="p6-card"><div class="p6-empty">${esc(state.error)}<br/><br/><button type="button" class="p6-btn p6-btn-primary" id="p6-retry">إعادة المحاولة</button></div></div>`;
    if (!d) return "";

    const selCase = (d.cases || []).find((c) => c.code === state.caseCode) || d.cases?.[0];
    const openCost = Number(selCase?.marketPrice || 0);
    const estEv = Number(state.caseAvgDrop || 0);
    const caseDiff = estEv - openCost;
    const caseRoi = openCost > 0 ? Math.round((caseDiff / openCost) * 1000) / 10 : 0;

    return `
      <div class="p6-grid-2">
        <section class="p6-card">
          <div class="p6-card-title">فاحص الصناديق (Cases) وتكلفة الدمج</div>
          <div class="p6-card-sub">أسعار حية من سوق اللعبة · أدخل متوسط العائد الذي تتوقعه لمعرفة الربحية قبل الفتح</div>
          <div class="p6-grid-3" style="margin-bottom:12px">
            ${(d.cases || []).map((c) => `
              <div class="p6-mini-box">
                <div class="p6-mini-lbl">${esc(c.nameAr)}</div>
                <div class="p6-mini-val">${c.marketPrice > 0 ? `${fmt(c.marketPrice)} g` : "غير قابل للبيع"}</div>
              </div>
            `).join("")}
          </div>
          <div class="p6-row" style="margin-bottom:10px">
            <div style="flex:1;min-width:140px">
              <label class="p6-label">نوع الصندوق</label>
              <select class="p6-select" id="p6-case-code">
                ${(d.cases || []).map((c) => `<option value="${esc(c.code)}" ${c.code === state.caseCode ? "selected" : ""}>${esc(c.nameAr)}</option>`).join("")}
              </select>
            </div>
            <div style="flex:1;min-width:140px">
              <label class="p6-label">متوسط العائد المتوقع (ذهب)</label>
              <input class="p6-input mono" id="p6-case-ev" type="number" step="0.1" value="${esc(state.caseAvgDrop)}" />
            </div>
          </div>
          <div class="p6-mini-box" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <span class="p6-mini-lbl">الفرق المتوقع عن سعر السوق (${fmt(openCost)} g)</span>
            <strong class="${caseDiff >= 0 ? "p6-pos" : "p6-neg"} mono">${caseDiff >= 0 ? "+" : ""}${fmt(caseDiff)} g (${caseRoi}%)</strong>
          </div>
          <div style="margin-top:14px">
            <div class="p6-card-title" style="font-size:.86rem">تكلفة الدمج بالخردة (سعر Scrap الحالي: <span class="mono">${fmt(d.scrapPrice, 3)} g</span>)</div>
            <div class="p6-row" style="margin-top:6px">
              ${(d.merging || []).map((m) => `<span class="p6-mini-lbl">${esc(m.rarity)}: <strong class="mono">${m.scrapsNeeded}</strong> (${fmt(m.estimatedCost)}g)</span>`).join(" · ")}
            </div>
          </div>
        </section>

        <section class="p6-card">
          <div class="p6-card-title">فاحص الصناديق للاعب (Luck Inspector)</div>
          <div class="p6-card-sub">ابحث باسم أي لاعب لعرض عدد الصناديق التي فتحها، ترتيبه العالمي، ومستوى مهارة الحظ (Loot)</div>
          <form class="p6-row" id="p6-luck-form" style="margin-bottom:12px">
            <input class="p6-input" id="p6-luck-input" type="text" value="${esc(state.luckQuery)}" placeholder="مثال: ahmed_adnan" style="flex:1;min-width:160px" />
            <button type="submit" class="p6-btn p6-btn-primary">${state.luckLoading ? "جاري البحث..." : "فحص"}</button>
          </form>
          ${state.luckError ? `<div class="p6-neg" style="font-size:.84rem">${esc(state.luckError)}</div>` : ""}
          ${state.luckResult ? `
            <div class="p6-grid-2">
              <div class="p6-mini-box">
                <div class="p6-mini-lbl">اللاعب (المستوى ${state.luckResult.level})</div>
                <div style="font-weight:800;font-size:1rem;margin-top:2px">${esc(state.luckResult.username)}</div>
              </div>
              <div class="p6-mini-box">
                <div class="p6-mini-lbl">الصناديق المفتوحة</div>
                <div class="p6-mini-val">${fmt(state.luckResult.casesOpened, 0)}</div>
              </div>
              <div class="p6-mini-box">
                <div class="p6-mini-lbl">الترتيب العالمي للصناديق</div>
                <div class="p6-mini-val">${state.luckResult.casesRank ? `#${fmt(state.luckResult.casesRank, 0)}` : "—"}</div>
              </div>
              <div class="p6-mini-box">
                <div class="p6-mini-lbl">مهارة الحظ (Loot) / الثروة</div>
                <div class="p6-mini-val">L${state.luckResult.lootSkillLevel} · ${fmt(state.luckResult.wealth, 0)}g</div>
              </div>
            </div>
          ` : `<div class="p6-empty" style="padding:18px 0">أدخل اسم لاعب لمعرفة إحصائيات فتح الصناديق المباشرة.</div>`}
        </section>
      </div>

      <section class="p6-card">
        <div class="p6-card-title">فاحص ربحية الصناعة (Crafting EV) — أسعار حية</div>
        <div class="p6-card-sub">مقارنة تكلفة المواد الخام بسعر بيع المنتج في السوق مرتّبة حسب الربح لكل نقطة إنتاج (Gold / PP)</div>
        <div class="p6-table-scroll">
          <table class="p6-table">
            <thead>
              <tr>
                <th>المنتج</th>
                <th>المواد المطلوبة</th>
                <th class="num">تكلفة المواد</th>
                <th class="num">سعر البيع</th>
                <th class="num">صافي الربح</th>
                <th class="num">الهامش</th>
                <th class="num">G/PP</th>
              </tr>
            </thead>
            <tbody>
              ${(d.crafting || []).map((c) => `
                <tr>
                  <td><strong>${esc(c.nameAr)}</strong></td>
                  <td style="font-size:.78rem;color:var(--text-muted)">${c.needs.map((n) => `${n.qty}× ${esc(n.nameAr)}`).join(" + ")}</td>
                  <td class="num">${fmt(c.inputCost, 3)}</td>
                  <td class="num">${fmt(c.sellPrice, 3)}</td>
                  <td class="num ${c.profitable ? "p6-pos" : "p6-neg"}">${c.profit >= 0 ? "+" : ""}${fmt(c.profit, 3)}</td>
                  <td class="num ${c.profitable ? "p6-pos" : "p6-neg"}">${c.marginPct}%</td>
                  <td class="num">${fmt(c.goldPerPP, 4)}</td>
                </tr>
              `).join("") || `<tr><td colspan="7" class="p6-empty">لا توجد بيانات صناعة متاحة حالياً.</td></tr>`}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderSenateSub() {
    const appData = cfg.getAppData();
    const mc = cfg.getCountry();
    const gov = appData?.government || {};
    const parties = Array.isArray(appData?.parties) ? appData.parties : [];
    const congress = Array.isArray(gov.congressMembers) ? gov.congressMembers : [];
    const ministers = Array.isArray(gov.ministers) ? gov.ministers : [];

    const partyById = new Map();
    for (const p of parties) if (p?._id) partyById.set(p._id, p);

    const palette = ["#14b8a6", "#d4a53a", "#38bdf8", "#e11d48", "#a855f7", "#1f9d6b", "#f59e0b"];
    const seatCounts = new Map();
    for (const m of congress) {
      const pid = m?.party || "ind";
      seatCounts.set(pid, (seatCounts.get(pid) || 0) + 1);
    }

    const partyGroups = [...seatCounts.entries()]
      .map(([pid, count], i) => {
        const p = partyById.get(pid);
        return {
          pid,
          name: p?.name || "أعضاء البرلمان",
          count,
          color: p?.color || palette[i % palette.length],
        };
      })
      .sort((a, b) => b.count - a.count);

    // Build semicircular SVG Senate dots
    const seatDots = [];
    for (const g of partyGroups) {
      for (let i = 0; i < g.count; i++) seatDots.push(g.color);
    }
    const total = Math.max(1, seatDots.length);
    const rows = total <= 12 ? 1 : total <= 30 ? 2 : 3;
    const circles = [];
    let placed = 0;
    for (let r = 0; r < rows; r++) {
      const radius = 115 + r * 30;
      const share = r === rows - 1 ? total - placed : Math.max(1, Math.round((total / rows) * (radius / 135)));
      const cnt = Math.min(total - placed, share);
      for (let j = 0; j < cnt; j++) {
        const angle = Math.PI - (cnt === 1 ? Math.PI / 2 : (j / (cnt - 1)) * Math.PI);
        const cx = 240 + Math.cos(angle) * radius;
        const cy = 195 - Math.sin(angle) * radius;
        circles.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8" fill="${esc(seatDots[placed] || "#64748b")}" opacity="0.92" />`);
        placed++;
      }
    }

    const q = state.senateSearch.trim().toLowerCase();
    const filtMin = ministers.filter((m) => {
      if (!q) return true;
      const rm = ministerRoleMeta(m);
      const txt = `${rm.label} ${m?.title || ""} ${m?.customTitle || ""} ${m?.profile?.username || ""}`.toLowerCase();
      return txt.includes(q);
    });
    const filtCong = congress.filter((m) => {
      if (!q) return true;
      const pName = partyById.get(m?.party)?.name || "عضو برلمان";
      return `${m?.username || ""} ${pName}`.toLowerCase().includes(q);
    });

    return `
      <section class="p6-card">
        <div class="p6-card-title">البرلمان والحكومة (Senate View) — ${esc(mc.nameAr)}</div>
        <div class="p6-card-sub">صور أعضاء الحكومة وألوان المناصب الوزارية وتوزيع مقاعد البرلمان</div>

        <div class="p6-senate-wrap">
          ${seatDots.length ? `
            <svg viewBox="0 0 480 215" class="p6-senate-svg" aria-label="توزيع مقاعد البرلمان">
              ${circles.join("")}
              <text x="240" y="182" text-anchor="middle" fill="var(--text)" font-size="22" font-weight="800">${congress.length}</text>
              <text x="240" y="200" text-anchor="middle" fill="var(--text-muted)" font-size="11">إجمالي مقاعد البرلمان</text>
            </svg>
          ` : `<div class="p6-empty">لا توجد مقاعد برلمانية مسجلة حالياً لهذه الدولة.</div>`}
          <div class="p6-legend">
            <span class="p6-legend-item"><span class="p6-swatch" style="background:#d4a53a"></span>رئيس الدولة</span>
            <span class="p6-legend-item"><span class="p6-swatch" style="background:#1f9d6b"></span>نائب الرئيس</span>
            <span class="p6-legend-item"><span class="p6-swatch" style="background:#e11d48"></span>الدفاع</span>
            <span class="p6-legend-item"><span class="p6-swatch" style="background:#f59e0b"></span>الاقتصاد</span>
            <span class="p6-legend-item"><span class="p6-swatch" style="background:#38bdf8"></span>الخارجية</span>
            <span class="p6-legend-item"><span class="p6-swatch" style="background:#a855f7"></span>مستشار/تعليم</span>
            <span class="p6-legend-item"><span class="p6-swatch" style="background:#14b8a6"></span>برلمان</span>
          </div>
        </div>

        <div class="p6-row" style="margin:12px 0">
          <input type="search" class="p6-input" id="p6-senate-search" value="${esc(state.senateSearch)}" placeholder="ابحث عن وزير أو منصب أو نائب..." style="max-width:340px" />
        </div>

        <div class="p6-grid-2" style="margin-bottom:14px">
          <div class="p6-member p6-role-card p6-role-president">
            ${avatarHtml(gov.president, gov.president?.username || "P")}
            <div class="p6-member-body">
              <div class="p6-member-name">${esc(gov.president?.username || "غير محدد")}</div>
              <div class="p6-member-meta"><span class="p6-role-label">رئيس الدولة</span>${gov.president?.level ? ` · L${gov.president.level}` : ""}</div>
            </div>
          </div>
          <div class="p6-member p6-role-card p6-role-vp">
            ${avatarHtml(gov.vicePresident, gov.vicePresident?.username || "VP")}
            <div class="p6-member-body">
              <div class="p6-member-name">${esc(gov.vicePresident?.username || "غير محدد")}</div>
              <div class="p6-member-meta"><span class="p6-role-label">نائب الرئيس</span>${gov.vicePresident?.level ? ` · L${gov.vicePresident.level}` : ""}</div>
            </div>
          </div>
        </div>

        ${filtMin.length ? `
          <div class="p6-card-title" style="font-size:.9rem;margin-bottom:8px">الوزراء والمستشارون (${filtMin.length})</div>
          <div class="p6-members-grid" style="margin-bottom:14px">
            ${filtMin.map((m) => {
              const rm = ministerRoleMeta(m);
              return `
                <div class="p6-member p6-role-card ${rm.cls}">
                  ${avatarHtml(m?.profile, m?.profile?.username || "M")}
                  <div class="p6-member-body">
                    <div class="p6-member-name">${esc(m?.profile?.username || "—")}</div>
                    <div class="p6-member-meta"><span class="p6-role-label">${esc(rm.label)}</span> · L${m?.profile?.level || "—"}</div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        ` : ""}

        <div class="p6-card-title" style="font-size:.9rem;margin-bottom:8px">أعضاء البرلمان (${filtCong.length})</div>
        <div class="p6-members-grid">
          ${filtCong.map((m) => {
            const pName = partyById.get(m?.party)?.name || "عضو برلمان";
            return `
              <div class="p6-member p6-role-card p6-role-congress">
                ${avatarHtml(m, m?.username || "C")}
                <div class="p6-member-body">
                  <div class="p6-member-name">${esc(m?.username || "—")}</div>
                  <div class="p6-member-meta"><span class="p6-role-label">${esc(pName)}</span> · L${m?.level || "—"}</div>
                </div>
              </div>
            `;
          }).join("") || `<div class="p6-empty">لا يوجد أعضاء مطابقون للبحث.</div>`}
        </div>
      </section>
    `;
  }

  function buildTemplate(kind) {
    const appData = cfg.getAppData();
    const mc = cfg.getCountry();
    const c = appData?.country || appData?.iraq || {};
    const pres = appData?.government?.president?.username || "—";
    const battles = (appData?.battles || []).filter((b) => b.isTargetCountry || b.isIraq);
    const today = new Date().toLocaleDateString("ar-IQ", { year: "numeric", month: "long", day: "numeric" });

    if (kind === "war") {
      return {
        title: `تقرير الجبهة اليومي — ${mc.nameAr} (${today})`,
        body: `بسم الله الرحمن الرحيم\n\nإليكم الملخص اليومي لجبهات ${mc.nameAr}:\n• المعارك النشطة حالياً: ${battles.length}\n• الرئيس الحالي: ${pres}\n• التطوير: ${fmt(c.currentDevelopment, 1)} | السكان: ${fmt(c.currentPopulation, 0)}\n\n${battles.slice(0, 4).map((b) => `- ${b.attacker?.name || "?"} ضد ${b.defender?.name || "?"}`).join("\n") || "- لا توجد معارك نشطة حالياً، استمروا بالتجهيز والتدريب."}\n\nالرجاء الالتزام بأوامر القيادة وتفعيل الحبة قبل الدخول للقتال.`,
      };
    }
    if (kind === "eco") {
      return {
        title: `البيان الاقتصادي للخزينة — ${mc.nameAr}`,
        body: `تحديث الوضع الاقتصادي اليوم (${today}):\n• رصيد الخزينة: ${fmt(c.money, 2)} ذهب\n• الإيراد اليومي: ${fmt(c.income?.total || 0, 2)} ذهب\n• إجمالي المواطنين: ${fmt(c.currentPopulation, 0)}\n• التطوير الكلي: ${fmt(c.currentDevelopment, 1)}\n\nشكراً لكل المتبرعين والداعمين لاقتصاد ${mc.nameAr}.`,
      };
    }
    if (kind === "recruit") {
      return {
        title: `نداء تجنيد وتعبئة — وحدات ${mc.nameAr}`,
        body: `إخوتنا أبطال ${mc.nameAr}،\nندعو جميع المقاتلين النشطين بدون وحدة عسكرية للانضمام فوراً إلى وحداتنا الفعّالة لرفع الترتيب في الدوري الأسبوعي وتوحيد الضرر.\n\nشروط الأولوية:\n- تخصص حربي أو نشاط قتالي يومي.\n- متابعة أوامر القتال الرسمية.\n\nمعاً نحو القمة!`,
      };
    }
    return {
      title: `نشرة التحركات والتطورات — ${mc.nameAr}`,
      body: `ملخص التحركات والمستجدات بتاريخ ${today}:\n• نرحب بكل المنضمين الجدد إلى ${mc.nameAr}.\n• للتواصل وتنسيق الانضمام للوحدات راجعوا القيادة أو قناة الديسكورد الرسمية.\n\nوزارة الإعلام — ${mc.nameAr}`,
    };
  }

  function renderWriterSub() {
    const chars = (state.writerTitle + state.writerBody).length;
    return `
      <section class="p6-card">
        <div class="p6-card-title">محرر أخبار وزارة الإعلام (War Era Writer)</div>
        <div class="p6-card-sub">جهّز مقالك اليومي من قوالب جاهزة ممتلئة ببيانات الدولة الحالية ثم انسخه مباشرة لجريدة اللعبة</div>

        <div class="p6-row" style="margin-bottom:12px">
          <button type="button" class="p6-btn" data-p6-tpl="war">قالب تقرير الجبهة</button>
          <button type="button" class="p6-btn" data-p6-tpl="eco">قالب البيان الاقتصادي</button>
          <button type="button" class="p6-btn" data-p6-tpl="recruit">قالب نداء التجنيد</button>
          <button type="button" class="p6-btn" data-p6-tpl="news">قالب التحركات</button>
        </div>

        <div class="p6-grid-2">
          <div style="display:flex;flex-direction:column;gap:8px">
            <input class="p6-input" id="p6-w-title" value="${esc(state.writerTitle)}" placeholder="عنوان المقال..." />
            <div class="p6-row">
              <button type="button" class="p6-btn" data-p6-ins="**نص عريض**">عريض</button>
              <button type="button" class="p6-btn" data-p6-ins="\n• نقطة جديدة">نقطة</button>
              <button type="button" class="p6-btn" data-p6-ins="\n────────────────\n">فاصل</button>
            </div>
            <textarea class="p6-textarea" id="p6-w-body" placeholder="اكتب تقريرك هنا...">${esc(state.writerBody)}</textarea>
            <div class="p6-row" style="justify-content:space-between">
              <span class="p6-mini-lbl">${chars} حرف (يُحفظ تلقائياً في المتصفح)</span>
              <div class="p6-row">
                <button type="button" class="p6-btn" id="p6-w-clear">مسح</button>
                <button type="button" class="p6-btn p6-btn-primary" id="p6-w-copy">نسخ المقال للعبة</button>
              </div>
            </div>
          </div>
          <div>
            <div class="p6-label">معاينة النص الجاهز للنسخ</div>
            <div class="p6-preview"><strong>${esc(state.writerTitle || "العنوان يظهر هنا")}</strong>\n\n${esc(state.writerBody || "ابدأ بالكتابة أو اختر أحد القوالب أعلاه.")}</div>
          </div>
        </div>
      </section>
    `;
  }

  function renderEdgingSub() {
    const missingHp = Math.max(0, state.hpMax - state.hpCur);
    const hrsToFullHp = state.regenPerHour > 0 ? missingHp / state.regenPerHour : 0;
    const hpAfterAfk = Math.min(state.hpMax, state.hpCur + state.afkHours * state.regenPerHour);
    const overflowHrs = Math.max(0, state.afkHours - hrsToFullHp);
    const foodNeededHp = Math.max(0, state.hpMax - hpAfterAfk);

    const blocks = Array.from({ length: 24 }, (_, h) => {
      if (h < state.afkHours) {
        return `<div class="p6-hour ${h >= Math.ceil(hrsToFullHp) ? "overflow" : "regen"}" title="ساعة ${h + 1}"></div>`;
      }
      return `<div class="p6-hour" title="ساعة ${h + 1}"></div>`;
    }).join("");

    return `
      <section class="p6-card">
        <div class="p6-card-title">حاسبة التوقيت والاستنزاف قبل الخروج (Edging Calculator)</div>
        <div class="p6-card-sub">اعرف متى تمتلىء صحتك أثناء غيابك حتى لا يضيع وقت التجديد المجاني أو البف</div>

        <div class="p6-grid-3" style="margin-bottom:12px">
          <div><label class="p6-label">الصحة الحالية</label><input class="p6-input mono" type="number" id="p6-e-hp" value="${state.hpCur}" /></div>
          <div><label class="p6-label">الصحة القصوى</label><input class="p6-input mono" type="number" id="p6-e-hpmax" value="${state.hpMax}" /></div>
          <div><label class="p6-label">معدل التجديد / ساعة</label><input class="p6-input mono" type="number" id="p6-e-regen" value="${state.regenPerHour}" /></div>
          <div><label class="p6-label">الأكل الحالي</label><input class="p6-input mono" type="number" id="p6-e-hg" value="${state.hgCur}" /></div>
          <div><label class="p6-label">الحد الأقصى للأكل</label><input class="p6-input mono" type="number" id="p6-e-hgmax" value="${state.hgMax}" /></div>
          <div><label class="p6-label">ساعات الغياب (AFK)</label><input class="p6-input mono" type="number" min="1" max="24" id="p6-e-afk" value="${state.afkHours}" /></div>
        </div>

        <div class="p6-grid-3">
          <div class="p6-mini-box">
            <div class="p6-mini-lbl">الوقت حتى امتلاء الصحة</div>
            <div class="p6-mini-val">${fmt(hrsToFullHp, 1)} h</div>
          </div>
          <div class="p6-mini-box">
            <div class="p6-mini-lbl">ساعات الهدر بعد الامتلاء</div>
            <div class="p6-mini-val ${overflowHrs > 0 ? "p6-neg" : "p6-pos"}">${fmt(overflowHrs, 1)} h</div>
          </div>
          <div class="p6-mini-box">
            <div class="p6-mini-lbl">الصحة الناقصة عند العودة</div>
            <div class="p6-mini-val">${fmt(foodNeededHp, 0)} HP</div>
          </div>
        </div>

        <div class="p6-timeline">${blocks}</div>
        <div class="p6-mini-lbl">أخضر: تجديد مستفاد · أحمر: هدر بعد الامتلاء الكامل (اضرب أكثر أو قلّل وقت الغياب).</div>
      </section>
    `;
  }

  function renderWarBountiesOnly() {
    ensureLoaded();
    const d = state.data;
    if (state.loading && !d) {
      return `
        ${window.Phase6Extra ? window.Phase6Extra.renderAutoAlertPanel(cfg) : ""}
        <div class="p6-card"><div class="p6-empty">جاري فحص المعارك والعتاد السهل وعقود الباونتي...</div></div>
      `;
    }
    if (state.error && !d) {
      return `
        ${window.Phase6Extra ? window.Phase6Extra.renderAutoAlertPanel(cfg) : ""}
        <div class="p6-card"><div class="p6-empty">${esc(state.error)}<br/><br/><button type="button" class="p6-btn p6-btn-primary" id="p6-retry">إعادة المحاولة</button></div></div>
      `;
    }
    if (!d) return window.Phase6Extra ? window.Phase6Extra.renderAutoAlertPanel(cfg) : "";

    const allBounties = d.bounties || [];
    const highBounties = allBounties.filter((b) => b.isHighBounty);
    const list = allBounties.filter((b) => {
      if (state.bountyScope === "high") return b.isHighBounty;
      if (state.bountyScope === "managed") return b.isManaged;
      return true;
    });
    const gearList = d.easyGearBattles || [];

    return `
      ${window.Phase6Extra ? window.Phase6Extra.renderAutoAlertPanel(cfg) : ""}
      <section class="p6-card" style="margin-bottom:14px">
        <div class="p6-row" style="justify-content:space-between;margin-bottom:10px">
          <div>
            <div class="p6-card-title">صائد المعارك والعتاد السهل (بنفسجي T4 / ذهبي T5–T6 بدمج ≤ 100,000)</div>
            <div class="p6-card-sub" style="margin-bottom:0">تم فحص ${d.scannedBattlesForGear || 0} معركة نشطة · يرصد أي عتاد بنفسجي أو ذهبي بدمج 10K–100K أو أقل</div>
          </div>
          <div class="p6-row">
            <button type="button" class="p6-btn" id="p6-refresh">↻ تحديث الرادار</button>
            <button type="button" class="p6-btn p6-btn-discord" id="p6-send-all-gear" ${state.sendingDiscord || !gearList.length ? "disabled" : ""}>إرسال الكل (@everyone)</button>
          </div>
        </div>
        <div class="p6-item-list">
          ${gearList.map((g, i) => {
            const bi = g.bestItem || {};
            const isGold = bi.tier >= 5;
            return `
              <div class="p6-item ${isGold ? "p6-item-gold" : "p6-item-epic"}">
                <div style="flex:1;min-width:200px">
                  <div style="font-weight:800;font-size:.87rem">
                    <span class="${isGold ? "p6-gear-gold" : "p6-gear-epic"}">${esc(bi.labelAr)} — ${esc(bi.nameAr)}</span>
                    · ${esc(g.countryName)} (${esc(g.sideLabelAr)}) ضد ${esc(g.opponentName)}
                  </div>
                  <div class="p6-mini-lbl">${esc(g.regionName)} · أقل دمج مطلوب: <strong class="mono">${fmt(bi.damage, 0)}</strong>${g.allHitsCount > 1 ? ` · إجمالي فرص العتاد: ${g.allHitsCount}` : ""}</div>
                </div>
                <div class="p6-row">
                  <button type="button" class="p6-btn p6-btn-discord" data-p6-send-gear="${i}" ${state.sendingDiscord ? "disabled" : ""}>ديسكورد @everyone</button>
                  <button type="button" class="p6-btn" data-p6-copy-gear="${i}">نسخ</button>
                  <a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">دخول المعركة</a>
                </div>
              </div>
            `;
          }).join("") || `<div class="p6-empty">لا يوجد عتاد بنفسجي أو ذهبي بدمج ≤ 100,000 حالياً في المعارك المفحوصة.</div>`}
        </div>
      </section>

      <section class="p6-card">
        <div class="p6-row" style="justify-content:space-between;margin-bottom:10px">
          <div>
            <div class="p6-card-title">صائد العقود والمكافآت (Bounty Hunter)</div>
            <div class="p6-card-sub" style="margin-bottom:0">رصد تلقائي لأي باونتي ≥ 40 عملة/مليون وبمبلغ متبقي &gt; 50 عملة</div>
          </div>
          <button type="button" class="p6-btn p6-btn-discord" id="p6-send-high-bounties" ${state.sendingDiscord || !highBounties.length ? "disabled" : ""}>إرسال العالية (${highBounties.length}) @everyone</button>
        </div>
        <div class="p6-seg" style="margin-bottom:10px">
          <button type="button" class="p6-seg-btn ${state.bountyScope === "high" ? "active" : ""}" data-p6-bscope="high">عالية 40+/1M (${highBounties.length})</button>
          <button type="button" class="p6-seg-btn ${state.bountyScope === "managed" ? "active" : ""}" data-p6-bscope="managed">دولنا فقط</button>
          <button type="button" class="p6-seg-btn ${state.bountyScope === "all" ? "active" : ""}" data-p6-bscope="all">الكل (${allBounties.length})</button>
        </div>
        <div class="p6-item-list">
          ${list.slice(0, 25).map((b) => {
            const origIdx = allBounties.indexOf(b);
            return `
              <div class="p6-item ${b.isHighBounty ? "p6-item-high" : ""}">
                <div style="flex:1;min-width:190px">
                  <div style="font-weight:700;font-size:.86rem">${b.isHighBounty ? "باونتي عالية · " : ""}${esc(b.countryName)} (${esc(b.sideLabelAr)}) ضد ${esc(b.opponentName)}</div>
                  <div class="p6-mini-lbl">${esc(b.regionName)} · <strong class="mono">${fmt(b.moneyPer1mDamages, 1)} g / 1M</strong> · متبقي <strong class="mono">${fmt(b.moneyPool, 1)} g</strong></div>
                </div>
                <div class="p6-row">
                  <button type="button" class="p6-btn p6-btn-discord" data-p6-send-bounty="${origIdx}" ${state.sendingDiscord ? "disabled" : ""}>إرسال لديسكورد</button>
                  <button type="button" class="p6-btn" data-p6-copy-bounty="${origIdx}">نسخ</button>
                  <a href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">دخول</a>
                </div>
              </div>
            `;
          }).join("") || `<div class="p6-empty">لا توجد عقود مكافأة مطابقة حالياً ضمن هذا الفلتر.</div>`}
        </div>
      </section>
    `;
  }

  function renderWriterAndGiveawaysSection() {
    ensureLoaded();
    const d = state.data;
    const giveaways = d?.giveaways || [];
    return `
      <div style="display:flex;flex-direction:column;gap:14px">
        ${renderWriterSub()}
        <section class="p6-card">
          <div class="p6-row" style="justify-content:space-between;margin-bottom:8px">
            <div>
              <div class="p6-card-title">صائد السحوبات والهدايا (Giveaway Finder)</div>
              <div class="p6-card-sub" style="margin-bottom:0">${d ? `تم فحص آخر ${d.scannedArticlesCount || 0} مقالات حديثة في WarEra` : "جاري فحص أحدث مقالات السحوبات في WarEra..."}</div>
            </div>
            <button type="button" class="p6-btn" id="p6-refresh">↻ فحص السحوبات</button>
          </div>
          <div class="p6-item-list">
            ${giveaways.map((g) => {
              const done = state.joinedGiveaways.has(g._id);
              return `
                <div class="p6-item" style="${done ? "opacity:.6" : ""}">
                  <div style="flex:1;min-width:180px">
                    <div style="font-weight:700;font-size:.85rem">${esc(g.title)}</div>
                    <div class="p6-mini-lbl">${esc(g.language)} · ${esc(g.excerpt.slice(0, 90))}</div>
                  </div>
                  <div class="p6-row">
                    <button type="button" class="p6-btn" data-p6-gw="${esc(g._id)}">${done ? "تم الاشتراك ✓" : "تحديد كمشترك"}</button>
                    <a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">فتح</a>
                  </div>
                </div>
              `;
            }).join("") || `<div class="p6-empty">${state.loading && !d ? "جاري فحص المقالات..." : `لا توجد مقالات سحوبات مطابقة في آخر ${d?.scannedArticlesCount || 40} مقالة.`}</div>`}
          </div>
        </section>
      </div>
    `;
  }

  function renderServerStatusSection() {
    ensureLoaded();
    const st = state.data?.status;
    const stCls = !st ? "" : !st.ok ? "bad" : st.latencyMs < 1500 ? "ok" : "warn";
    return `
      <div class="p6-card" style="margin-bottom:18px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
        <div class="p6-status">حالة خوادم WarEra الحية: <strong class="${stCls}">${st ? `${esc(st.labelAr)} · ${st.latencyMs}ms` : "جاري الفحص..."}</strong></div>
        <button type="button" class="p6-btn" id="p6-refresh">↻ فحص الاستجابة الآن</button>
      </div>
    `;
  }



  function bindEvents(root) {
    root.querySelector("#p6-refresh")?.addEventListener("click", () => fetchPack(true));
    root.querySelector("#p6-retry")?.addEventListener("click", () => fetchPack(true));

    root.querySelectorAll("[data-p6-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sub = btn.dataset.p6Sub;
        cfg.rerender();
      });
    });

    // Economy / Cases
    root.querySelector("#p6-case-code")?.addEventListener("change", (e) => {
      state.caseCode = e.target.value;
      const found = (state.data?.cases || []).find((c) => c.code === state.caseCode);
      if (found && found.marketPrice > 0) state.caseAvgDrop = found.marketPrice;
      cfg.rerender();
    });
    root.querySelector("#p6-case-ev")?.addEventListener("change", (e) => {
      state.caseAvgDrop = Number(e.target.value || 0);
      cfg.rerender();
    });
    root.querySelector("#p6-luck-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      state.luckQuery = root.querySelector("#p6-luck-input")?.value || "";
      runLuckLookup(state.luckQuery);
    });

    // Senate search
    const senSearch = root.querySelector("#p6-senate-search");
    if (senSearch) {
      senSearch.addEventListener("input", () => {
        const pos = senSearch.selectionStart;
        state.senateSearch = senSearch.value;
        cfg.rerender();
        const next = document.getElementById("p6-senate-search");
        if (next) {
          next.focus();
          try { next.setSelectionRange(pos, pos); } catch {}
        }
      });
    }

    // Writer
    root.querySelectorAll("[data-p6-tpl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tpl = buildTemplate(btn.dataset.p6Tpl);
        state.writerTitle = tpl.title;
        state.writerBody = tpl.body;
        try {
          localStorage.setItem(DRAFT_KEY + "_t", state.writerTitle);
          localStorage.setItem(DRAFT_KEY + "_b", state.writerBody);
        } catch {}
        cfg.rerender();
      });
    });
    root.querySelector("#p6-w-title")?.addEventListener("input", (e) => {
      state.writerTitle = e.target.value;
      try { localStorage.setItem(DRAFT_KEY + "_t", state.writerTitle); } catch {}
    });
    root.querySelector("#p6-w-body")?.addEventListener("input", (e) => {
      state.writerBody = e.target.value;
      try { localStorage.setItem(DRAFT_KEY + "_b", state.writerBody); } catch {}
    });
    root.querySelectorAll("[data-p6-ins]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.writerBody += btn.dataset.p6Ins;
        try { localStorage.setItem(DRAFT_KEY + "_b", state.writerBody); } catch {}
        cfg.rerender();
      });
    });
    root.querySelector("#p6-w-clear")?.addEventListener("click", () => {
      state.writerTitle = "";
      state.writerBody = "";
      try {
        localStorage.removeItem(DRAFT_KEY + "_t");
        localStorage.removeItem(DRAFT_KEY + "_b");
      } catch {}
      cfg.rerender();
    });
    root.querySelector("#p6-w-copy")?.addEventListener("click", async () => {
      const full = `${state.writerTitle}\n\n${state.writerBody}`.trim();
      if (!full) return cfg.showToast("اكتب المقال أولاً");
      try {
        await navigator.clipboard.writeText(full);
        cfg.showToast("تم نسخ المقال — الصقه في جريدة اللعبة ✓");
      } catch {
        cfg.showToast("تعذّر النسخ التلقائي");
      }
    });

    // Edging inputs
    const bindNum = (id, key) => {
      root.querySelector(id)?.addEventListener("change", (e) => {
        state[key] = Math.max(0, Number(e.target.value || 0));
        cfg.rerender();
      });
    };
    bindNum("#p6-e-hp", "hpCur");
    bindNum("#p6-e-hpmax", "hpMax");
    bindNum("#p6-e-regen", "regenPerHour");
    bindNum("#p6-e-hg", "hgCur");
    bindNum("#p6-e-hgmax", "hgMax");
    bindNum("#p6-e-afk", "afkHours");

    // Bounties, Easy Gear Hunter & Giveaways
    root.querySelectorAll("[data-p6-bscope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bountyScope = btn.dataset.p6Bscope;
        cfg.rerender();
      });
    });

    root.querySelector("#p6-send-high-bounties")?.addEventListener("click", () => {
      const highs = (state.data?.bounties || []).filter((b) => b.isHighBounty);
      sendDiscordAlert({ action: "send_high_bounties", bounties: highs, mentionEveryone: true });
    });

    root.querySelectorAll("[data-p6-send-bounty]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = (state.data?.bounties || [])[Number(btn.dataset.p6SendBounty)];
        if (b) sendDiscordAlert({ action: "send_bounty", bounty: b, mentionEveryone: Boolean(b.isHighBounty) });
      });
    });

    root.querySelectorAll("[data-p6-copy-bounty]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const b = (state.data?.bounties || [])[Number(btn.dataset.p6CopyBounty)];
        if (!b) return;
        const txt = `${b.isHighBounty ? "@everyone 🔥 باونتي عالية!\n" : "💰 عقد / مكافأة معركة\n"}${b.countryName} (${b.sideLabelAr}) ضد ${b.opponentName} — ${b.regionName}\nالمكافأة: ${fmt(b.moneyPer1mDamages, 1)} عملة/مليون | المتبقي: ${fmt(b.moneyPool, 1)} عملة\n${b.url}`;
        try { await navigator.clipboard.writeText(txt); cfg.showToast("تم نسخ تفاصيل الباونتي ✓"); } catch { cfg.showToast("تعذّر النسخ"); }
      });
    });

    root.querySelector("#p6-send-all-gear")?.addEventListener("click", () => {
      sendDiscordAlert({ action: "send_easy_gear", items: state.data?.easyGearBattles || [], mentionEveryone: true });
    });

    root.querySelectorAll("[data-p6-send-gear]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = (state.data?.easyGearBattles || [])[Number(btn.dataset.p6SendGear)];
        if (item) sendDiscordAlert({ action: "send_easy_gear", item, mentionEveryone: true });
      });
    });

    root.querySelectorAll("[data-p6-copy-gear]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const g = (state.data?.easyGearBattles || [])[Number(btn.dataset.p6CopyGear)];
        if (!g) return;
        const bi = g.bestItem || {};
        const txt = `@everyone 🎯 عتاد سهل: ${bi.labelAr} (${bi.nameAr})\n${g.countryName} (${g.sideLabelAr}) ضد ${g.opponentName} — ${g.regionName}\nالدمج المطلوب: ${fmt(bi.damage, 0)}\n${g.url}`;
        try { await navigator.clipboard.writeText(txt); cfg.showToast("تم نسخ تفاصيل العتاد ✓"); } catch { cfg.showToast("تعذّر النسخ"); }
      });
    });

    root.querySelectorAll("[data-p6-gw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.p6Gw;
        if (state.joinedGiveaways.has(id)) state.joinedGiveaways.delete(id);
        else state.joinedGiveaways.add(id);
        saveJoined(state.joinedGiveaways);
        cfg.rerender();
      });
    });

    if (window.Phase6Extra) window.Phase6Extra.bindEvents(root, cfg);
  }

  window.Phase6 = {
    configure(nextCfg) {
      cfg = { ...cfg, ...nextCfg };
    },
    ensureLoaded,
    getData: () => state.data,
    renderSenateSection: renderSenateSub,
    renderWarBountiesSection: renderWarBountiesOnly,
    renderCasesCraftingSection: renderEconomySub,
    renderEdgingSection: renderEdgingSub,
    renderWriterGiveawaysSection: renderWriterAndGiveawaysSection,
    renderServerStatusSection,
    renderWorkersSection: () => (window.Phase6Extra ? window.Phase6Extra.renderWorkersSub(cfg) : ""),
    renderMarketSection: () => (window.Phase6Extra ? window.Phase6Extra.renderMarketSub(cfg) : ""),
    renderCompareSection: () => (window.Phase6Extra ? window.Phase6Extra.renderCompareSub(cfg) : ""),
    renderProfitSection: () => {
      ensureLoaded();
      return window.Phase6Extra ? window.Phase6Extra.renderProfitSub(cfg, state.data) : "";
    },
    bindEvents,
    refresh() {
      return fetchPack(true);
    },
  };
})();
