/* SkoPack — High-priority SkoSpy upgrades for موقع العراق (7ayawi)
 * 1) Interactive Mutual Defense Pact (MPP) Network Graph (Degree 1 & 2 SVG)
 * 2) Zero-AI Smart Context Report Packager (copy straight to Discord / AI)
 * 3) Political Party Rankings & Comparison Table (sort/filter/KPIs)
 * 4) Pre-War Quick Firepower Simulation Bar (inside Readiness)
 * 5) Unified "المزيد" Header Dropdown (Report, Screenshot PNG, Guide, Timezone, Export JSON)
 */
(function () {
  "use strict";

  const TZ_KEY = "iraq_warera_tz_pref";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  };
  const flagUrl = (code) => `https://flagcdn.com/w40/${String(code || "iq").toLowerCase()}.png`;
  const proxyImg = (url) => {
    const u = String(url || "").trim();
    if (!u || (!u.startsWith("https://") && !u.startsWith("http://"))) return "";
    return `/api/img-proxy?url=${encodeURIComponent(u)}`;
  };
  const PARTY_HONORARY_RULES = [
    { id: "6a73c35d9b7e078fa6f4c1dc", match: "النضال الوطني", labels: ["عضال", "حزب طافي", "حزب 56"] },
  ];
  const getHonoraryTitles = (p) => {
    const set = new Set(Array.isArray(p?.honoraryTitles) ? p.honoraryTitles : []);
    const pid = String(p?.id || p?._id || "");
    const pname = String(p?.name || "");
    for (const rule of PARTY_HONORARY_RULES) {
      if ((rule.id && pid === rule.id) || (rule.match && pname.includes(rule.match))) {
        for (const l of rule.labels) set.add(l);
      }
    }
    return [...set];
  };
  const partyInitial = (name) => {
    const clean = String(name || "ح").replace(/^حزب\s+/, "").trim();
    return (clean[0] || "ح").toUpperCase();
  };
  const partyAvatarHtml = (p, lg = false) => {
    const src = proxyImg(p?.avatarUrl);
    const cls = lg ? "sko-party-avatar-lg" : "sko-party-avatar";
    const fbStyle = lg ? "width:68px;height:68px;border-radius:16px;font-size:1.5rem;border:2px solid var(--gold);" : "";
    const init = esc(partyInitial(p?.name));
    if (!src) {
      return `<span class="sko-party-avatar-fb" style="${fbStyle}">${init}</span>`;
    }
    return `<img class="${cls}" src="${esc(src)}" alt="${esc(p?.name || "حزب")}" loading="lazy" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='inline-flex';" /><span class="sko-party-avatar-fb" style="display:none;${fbStyle}">${init}</span>`;
  };
  const honoraryBadgesHtml = (titles) => {
    if (!Array.isArray(titles) || !titles.length) return "";
    return `<div class="sko-party-badges">${titles.map((t, i) => `<span class="sko-honor-badge${i === 1 ? " t1" : i === 2 ? " t2" : ""}">${esc(t)}</span>`).join("")}</div>`;
  };
  async function trpcClient(proc, input) {
    const url = `/api/trpc/${encodeURIComponent(proc)}?input=${encodeURIComponent(JSON.stringify(input || {}))}`;
    const res = await fetch(url, { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error?.message || json?.error || `HTTP ${res.status}`);
    return json?.result?.data?.json ?? json?.result?.data ?? json?.data ?? json;
  }

  const sko = {
    mpp: null,
    mppCountry: "",
    mppLoading: false,
    mppErr: "",

    partyData: null,
    partyCountry: "",
    partyLoading: false,
    partyErr: "",
    partySort: "weeklyDmg", // weeklyDmg | totalDmg | memberCount | score | donations7d | avgWeeklyDmg | activePct
    partySearch: "",
    globalPartyQuery: "",
    globalPartyLoading: false,
    globalPartyErr: "",
    globalPartyResults: [],

    intel: null,
    intelCountry: "",
    intelLoading: false,
    intelErr: "",
    intelView: "cohesion", // cohesion | matrix | resources
    intelResSort: "totalLevels", // totalLevels | coal | lithium | gold | rareEarths | diamonds | uranium

    fire: {
      countryOrder: true,   // +10%
      muOrder: true,        // +10%
      nationalDef: false,   // +20%
      pill: true,           // +60%
      heavyAmmo: false,     // +40%
      cookedFish: false,    // +20% effective stamina/hits
    },

    cfg: {
      showToast: () => {},
      rerender: () => {},
      getAppData: () => null,
      getCountry: () => ({ code: "iq", nameAr: "العراق", id: "683ddd2c24b5a2e114af15c3" }),
    },
  };

  function toast(msg) { sko.cfg.showToast?.(msg); }

  function getCountryCode() {
    return String(sko.cfg.getCountry?.()?.code || "iq").toLowerCase();
  }

  function formatNowWithTz() {
    const tz = localStorage.getItem(TZ_KEY) || "Asia/Baghdad";
    const opts = { dateStyle: "medium", timeStyle: "short", timeZone: tz === "local" ? undefined : tz };
    try { return new Date().toLocaleString("ar-IQ", opts); } catch { return new Date().toLocaleString("ar-IQ"); }
  }

  async function copyText(text, okMsg = "تم النسخ!") {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(okMsg);
    }
  }

  /* ===================== 1) MPP NETWORK GRAPH ===================== */
  async function fetchMpp(force = false) {
    const cc = getCountryCode();
    if (sko.mppLoading) return;
    sko.mppLoading = true;
    sko.mppErr = "";
    sko.cfg.rerender();
    try {
      const res = await fetch(`/api/mpp-network?country=${encodeURIComponent(cc)}${force ? "&refresh=1" : ""}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
      sko.mpp = data;
      sko.mppCountry = cc;
    } catch (e) {
      sko.mppErr = e.message || "تعذر جلب شبكة الدفاع المشترك.";
    } finally {
      sko.mppLoading = false;
      sko.cfg.rerender();
    }
  }

  function buildMppSvg(data) {
    const W = 640, H = 640, CX = 320, CY = 320;
    const R1 = 148, R2 = 258;
    const d1 = data.degree1 || [];
    const d2 = data.degree2 || [];
    const pos = new Map();
    pos.set(data.root.id, { x: CX, y: CY });

    d1.forEach((n, i) => {
      const a = (i / Math.max(1, d1.length)) * Math.PI * 2 - Math.PI / 2;
      pos.set(n.id, { x: CX + R1 * Math.cos(a), y: CY + R1 * Math.sin(a) });
    });
    d2.forEach((n, i) => {
      const a = (i / Math.max(1, d2.length)) * Math.PI * 2 - Math.PI / 2 + 0.08;
      pos.set(n.id, { x: CX + R2 * Math.cos(a), y: CY + R2 * Math.sin(a) });
    });

    const lines = [];
    // D1 <-> D2 subtle links
    (data.edges?.d1ToD2 || []).forEach(([a, b]) => {
      const pa = pos.get(a), pb = pos.get(b);
      if (pa && pb) lines.push(`<line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="rgba(56,189,248,0.22)" stroke-width="1" />`);
    });
    // D1 <-> D1 mesh
    (data.edges?.d1ToD1 || []).forEach(([a, b]) => {
      const pa = pos.get(a), pb = pos.get(b);
      if (pa && pb) lines.push(`<line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="rgba(212,165,58,0.28)" stroke-width="1.2" />`);
    });
    // Root <-> D1 direct links
    d1.forEach((n) => {
      const p = pos.get(n.id);
      if (p) lines.push(`<line x1="${CX}" y1="${CY}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="rgba(34,197,94,0.68)" stroke-width="2" />`);
    });

    const defs = [];
    const nodes = [];
    const addFlagNode = (n, x, y, r, stroke, label) => {
      const cid = `clip-mpp-${n.id.replace(/[^a-z0-9]/gi, "")}`;
      defs.push(`<clipPath id="${cid}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" /></clipPath>`);
      nodes.push(`
        <g>
          <title>${esc(label)}</title>
          <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r + 2.5}" fill="#0a1f17" stroke="${stroke}" stroke-width="2.2" />
          <image href="${flagUrl(n.code)}" x="${(x - r).toFixed(1)}" y="${(y - r).toFixed(1)}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})" />
        </g>`);
    };

    d2.forEach((n) => {
      const p = pos.get(n.id);
      if (p) addFlagNode(n, p.x, p.y, 12, "#38bdf8", `${n.name} (${n.code.toUpperCase()}) — درجة 2 (${n.bridges.length} جسور)`);
    });
    d1.forEach((n) => {
      const p = pos.get(n.id);
      if (p) addFlagNode(n, p.x, p.y, 17, "#22c55e", `${n.name} (${n.code.toUpperCase()}) — دفاع مباشر · تطوير: ${n.dev}`);
    });
    addFlagNode(data.root, CX, CY, 28, "#f0c65f", `${data.root.name} (المركز)`);

    return `
      <svg viewBox="0 0 ${W} ${H}" class="sko-mpp-svg" role="img" aria-label="شبكة الدفاع المشترك">
        <defs>${defs.join("")}</defs>
        <circle cx="${CX}" cy="${CY}" r="${R1}" fill="none" stroke="rgba(34,197,94,0.22)" stroke-dasharray="5 5" />
        <circle cx="${CX}" cy="${CY}" r="${R2}" fill="none" stroke="rgba(56,189,248,0.2)" stroke-dasharray="5 5" />
        ${lines.join("")}
        ${nodes.join("")}
      </svg>`;
  }

  function renderMppSection() {
    const cc = getCountryCode();
    if ((!sko.mpp || sko.mppCountry !== cc) && !sko.mppLoading && !sko.mppErr) {
      fetchMpp(false);
    }
    if (sko.mppLoading && (!sko.mpp || sko.mppCountry !== cc)) {
      return `<div class="panel" style="text-align:center;padding:30px"><div class="spinner" style="margin:0 auto 10px"></div><p>جاري بناء مخطط شبكة الدفاع المشترك (الدرجة 1 و 2) من WarEra...</p></div>`;
    }
    if (sko.mppErr && (!sko.mpp || sko.mppCountry !== cc)) {
      return `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(sko.mppErr)}</p><button type="button" class="btn-primary" id="sko-mpp-refresh">إعادة المحاولة</button></div>`;
    }
    const d = sko.mpp;
    if (!d) return "";
    const s = d.stats || {};

    return `
      <div class="sko-mpp-kpis">
        <div class="sko-kpi-card"><span>تغطية دول العالم</span><strong class="mono emerald-text">${s.globalCoveragePct}%</strong><small>${fmt(s.networkReach)} دولة ضمن الشبكة</small></div>
        <div class="sko-kpi-card"><span>دفاع مشترك مباشر (درجة 1)</span><strong class="mono gold-text">${fmt(s.degree1Count)}</strong><small>معاهدات موقعة مباشرة</small></div>
        <div class="sko-kpi-card"><span>امتداد الشبكة (درجة 2)</span><strong class="mono" style="color:#38bdf8">${fmt(s.degree2Count)}</strong><small>حلفاء عبر الدفاع المشترك</small></div>
        <div class="sko-kpi-card"><span>حروب نشطة / دول مستقلة</span><strong class="mono crimson-text">${fmt(s.warsCount)} / ${fmt(s.independentCountries)}</strong><small>من أصل ${fmt(s.totalCountries)} دولة</small></div>
      </div>

      <div class="panel" style="margin-bottom:16px">
        <div class="panel-head">
          <h3>🕸️ شجرة ومخطط شبكة الدفاع المشترك — ${esc(d.root.name)}</h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn-secondary" id="sko-mpp-copy">📋 نسخ تقرير MPP</button>
            <button type="button" class="btn-secondary" id="sko-mpp-refresh">🔄 تحديث</button>
          </div>
        </div>
        <div class="sko-mpp-legend">
          <span><i class="sko-mpp-dot" style="background:#f0c65f"></i>الدولة المركزية (${esc(d.root.name)})</span>
          <span><i class="sko-mpp-dot" style="background:#22c55e"></i>دفاع مباشر — الدرجة 1 (${d.degree1.length})</span>
          <span><i class="sko-mpp-dot" style="background:#38bdf8"></i>امتداد الشبكة — الدرجة 2 (${d.degree2.length})</span>
        </div>
        <div class="sko-mpp-svg-wrap">${buildMppSvg(d)}</div>
        <div class="sko-flag-cloud" style="margin-top:6px">
          <strong style="font-size:0.74rem;color:var(--text-muted);width:100%">معاهدات الدرجة الأولى المباشرة:</strong>
          ${d.degree1.map((c) => `<span class="sko-flag-pill"><img src="${flagUrl(c.code)}" alt="${esc(c.name)}" />${esc(c.name)}</span>`).join("") || `<span class="muted">لا توجد معاهدات حالياً</span>`}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>🌍 التحالفات الكبرى في العالم (${d.majorAlliances?.length || 0})</h3>
          <span class="chip emerald">${fmt(s.countriesInAlliance)} دولة داخل تحالفات</span>
        </div>
        <div class="sko-alliances-grid">
          ${(d.majorAlliances || []).map((a) => `
            <div class="sko-alliance-card ${a.isOurs ? "ours" : ""}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <strong style="font-size:0.9rem">${a.isOurs ? "⭐ " : ""}${esc(a.name)}</strong>
                <span class="chip ${a.isOurs ? "gold" : "emerald"}" style="font-size:0.65rem">${a.memberCount} دولة</span>
              </div>
              <div style="font-size:0.74rem;color:var(--text-muted);margin-top:3px">إجمالي التطوير: <strong class="mono">${fmtShort(a.totalDev)}</strong></div>
              <div class="sko-flag-cloud">
                ${(a.members || []).map((m) => `<span class="sko-flag-pill"><img src="${flagUrl(m.code)}" alt="${esc(m.name)}" />${esc(m.code.toUpperCase())}</span>`).join("")}
              </div>
            </div>
          `).join("")}
        </div>
      </div>`;
  }

  /* ===================== 1B) ALLIANCE INTELLIGENCE (COHESION · MATRIX · RESOURCES) ===================== */
  async function fetchAllianceIntel(force = false) {
    const cc = getCountryCode();
    if (sko.intelLoading) return;
    sko.intelLoading = true;
    sko.intelErr = "";
    sko.cfg.rerender();
    try {
      const res = await fetch(`/api/alliance-intel?country=${encodeURIComponent(cc)}${force ? "&refresh=1" : ""}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
      sko.intel = data;
      sko.intelCountry = cc;
    } catch (e) {
      sko.intelErr = e.message || "تعذر جلب استخبارات التحالف.";
    } finally {
      sko.intelLoading = false;
      sko.cfg.rerender();
    }
  }

  function renderAllianceIntelSection() {
    const cc = getCountryCode();
    if ((!sko.intel || sko.intelCountry !== cc) && !sko.intelLoading && !sko.intelErr) {
      fetchAllianceIntel(false);
    }
    if (sko.intelLoading && (!sko.intel || sko.intelCountry !== cc)) {
      return `<div class="panel" style="text-align:center;padding:30px"><div class="spinner" style="margin:0 auto 10px"></div><p>جاري تحليل تماسك التحالف، مصفوفة «من يشيل من؟»، الموارد الاستراتيجية، والتحويلات المالية من WarEra...</p></div>`;
    }
    if (sko.intelErr && (!sko.intel || sko.intelCountry !== cc)) {
      return `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(sko.intelErr)}</p><button type="button" class="btn-primary" id="sko-intel-refresh">إعادة المحاولة</button></div>`;
    }
    const d = sko.intel;
    if (!d) return "";
    const coh = d.cohesion || {};
    const tot = Math.max(1, Number(coh.totalBattleDmg || 0));
    const ownPct = Math.round((Number(coh.ownWarsDmg || 0) / tot) * 1000) / 10;
    const alPct = Math.round((Number(coh.alliedHelpDmg || 0) / tot) * 1000) / 10;
    const othPct = Math.round((Number(coh.otherWarsDmg || 0) / tot) * 1000) / 10;
    const agPct = Math.round((Number(coh.againstAlliesDmg || 0) / tot) * 1000) / 10;

    const myResRow = (d.strategicResources?.byAlliance || []).find((a) => a.isOurs);
    const view = sko.intelView || "cohesion";
    const resKeys = d.strategicResources?.keys || [];
    const resSort = sko.intelResSort || "totalLevels";
    const sortedAlliances = [...(d.strategicResources?.byAlliance || [])].sort((a, b) => {
      if (resSort === "totalLevels") return (b.totalLevels - a.totalLevels) || (b.totalCopies - a.totalCopies);
      const ac = a.resources?.[resSort]?.copies || 0;
      const bc = b.resources?.[resSort]?.copies || 0;
      return (bc - ac) || (b.totalLevels - a.totalLevels);
    });

    const wcw = d.whoCarriesWhom || {};
    const mMembers = wcw.matrixMembers || [];
    const mRows = wcw.matrixRows || [];
    const tagMap = {
      carrier: `<span class="sko-tag-carrier">يعطي أكثر مما يأخذ</span>`,
      supported: `<span class="sko-tag-supported">يعتمد على الحلفاء</span>`,
      balanced: `<span class="sko-tag-balanced">متوازن</span>`,
      solo: `<span class="muted" style="font-size:0.68rem">قتال منفرد</span>`,
    };

    const flagMini = (c) => `<img class="sko-flag-xs" src="${flagUrl(c?.code)}" alt="${esc(c?.name || "")}" />`;

    return `
      <div class="sko-mpp-kpis">
        <div class="sko-kpi-card">
          <span>تماسك الدامج داخل التحالف</span>
          <strong class="mono emerald-text">${coh.battleCohesionPct ?? 0}%</strong>
          <small>حروبنا + مساعدة الحلفاء (${fmtShort(coh.totalBattleDmg || 0)})</small>
        </div>
        <div class="sko-kpi-card">
          <span>تحويلات الخزينة الداخلية</span>
          <strong class="mono gold-text">${coh.transfersKeptInsidePct != null ? `${coh.transfersKeptInsidePct}%` : "—"}</strong>
          <small>داخل: $${fmtShort(coh.transfersInside || 0)} · خارج: $${fmtShort(coh.transfersToOutside || 0)}</small>
        </div>
        <div class="sko-kpi-card">
          <span>الموارد الاستراتيجية (${esc(d.alliance?.name || "")})</span>
          <strong class="mono" style="color:#38bdf8">${myResRow ? `${myResRow.totalLevels} / 18` : "0 / 18"}</strong>
          <small>${myResRow ? `${myResRow.totalCopies} نسخة بيد أعضاء التحالف` : "لا توجد نسخ مسجلة"}</small>
        </div>
        <div class="sko-kpi-card">
          <span>نطاق الرصد المباشر</span>
          <strong class="mono">${fmt(d.sample?.battlesScanned || 0)} معركة</strong>
          <small>${fmt(d.sample?.battlesInvolvingOurs || 0)} تشمل تحالفنا · ${fmt(d.sample?.transfersScanned || 0)} تحويل</small>
        </div>
      </div>

      <div class="panel" style="margin-bottom:14px">
        <div class="panel-head">
          <h3>🧠 استخبارات التحالف — ${esc(d.alliance?.name || d.root?.name)}</h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn-secondary" id="sko-intel-copy">📋 نسخ الملخص لديسكورد</button>
            <button type="button" class="btn-secondary" id="sko-intel-refresh">🔄 تحديث</button>
          </div>
        </div>
        <div class="p1-chip-row" style="margin-bottom:12px">
          <button type="button" class="p1-chip ${view === "cohesion" ? "active" : ""}" data-sko-iview="cohesion">🧭 التماسك والتكتلات والأعداء</button>
          <button type="button" class="p1-chip ${view === "matrix" ? "active" : ""}" data-sko-iview="matrix">⚖️ من يشيل من؟ (المصفوفة)</button>
          <button type="button" class="p1-chip ${view === "resources" ? "active" : ""}" data-sko-iview="resources">💎 الموارد الاستراتيجية (18 مستوى)</button>
        </div>

        ${view === "cohesion" ? `
          <div style="margin-bottom:14px">
            <strong style="font-size:0.86rem">توزيع دامج أعضاء تحالف ${esc(d.alliance?.name || "")} في آخر ${fmt(d.sample?.battlesScanned || 0)} معركة</strong>
            <div class="sko-intel-bar" role="img" aria-label="توزيع الدامج">
              <span class="sko-seg-own" style="width:${ownPct}%" title="حروب الدولة نفسها: ${ownPct}%"></span>
              <span class="sko-seg-allied" style="width:${alPct}%" title="مساعدة الحلفاء: ${alPct}%"></span>
              <span class="sko-seg-other" style="width:${othPct}%" title="حروب خارجية: ${othPct}%"></span>
              <span class="sko-seg-against" style="width:${agPct}%" title="ضد الحلفاء: ${agPct}%"></span>
            </div>
            <div class="sko-intel-legend">
              <span><i class="sko-mpp-dot" style="background:#22c55e"></i>حروب الدولة نفسها: <strong class="mono">${ownPct}%</strong> (${fmtShort(coh.ownWarsDmg || 0)})</span>
              <span><i class="sko-mpp-dot" style="background:#f0c65f"></i>مساعدة الحلفاء: <strong class="mono">${alPct}%</strong> (${fmtShort(coh.alliedHelpDmg || 0)})</span>
              <span><i class="sko-mpp-dot" style="background:#64748b"></i>حروب خارجية: <strong class="mono">${othPct}%</strong> (${fmtShort(coh.otherWarsDmg || 0)})</span>
              <span><i class="sko-mpp-dot" style="background:#ef4444"></i>ضد الحلفاء: <strong class="mono">${agPct}%</strong> (${fmtShort(coh.againstAlliesDmg || 0)})</span>
            </div>
          </div>

          <h4 style="margin:12px 0 6px;font-size:0.88rem">⚔️ التكتلات الفعلية — من يقاتل معنا ومن ضدنا</h4>
          ${(d.allianceTies || []).length ? `
            <div class="sko-party-table-wrap">
              <table class="sko-party-table">
                <thead><tr><th>التحالف</th><th>الأعضاء</th><th>قاتل معنا</th><th>قاتل ضدنا</th><th>دفاع مشترك</th><th>أعداء لدودون</th></tr></thead>
                <tbody>
                  ${d.allianceTies.map((t) => `
                    <tr>
                      <td><strong>${esc(t.name)}</strong></td>
                      <td class="mono">${fmt(t.memberCount)}</td>
                      <td class="mono emerald-text">${t.togetherDmg ? fmtShort(t.togetherDmg) : "—"}</td>
                      <td class="mono crimson-text">${t.againstDmg ? fmtShort(t.againstDmg) : "—"}</td>
                      <td class="mono gold-text">${t.pactsCount || "—"}</td>
                      <td class="mono" style="color:${t.swornCount ? "#f87171" : "var(--text-muted)"}">${t.swornCount || "—"}</td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          ` : `<p class="muted" style="font-size:0.8rem">لا توجد اشتباكات مسجّلة مع تحالفات أخرى ضمن آخر معارك.</p>`}

          <h4 style="margin:14px 0 6px;font-size:0.88rem">💢 الأعداء اللدودون (Sworn Enemies)</h4>
          <div class="sko-pair-grid">
            ${(d.swornEnemies || []).length ? d.swornEnemies.slice(0, 12).map((se) => `
              <div class="sko-pair-card ${se.involvingOurs ? "enemy" : ""}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                  <span>${flagMini(se.from)} <strong>${esc(se.from.name)}</strong> ← ${flagMini(se.to)} <strong>${esc(se.to.name)}</strong></span>
                  ${se.involvingOurs ? `<span class="chip crimson" style="font-size:0.62rem">يشمل تحالفنا</span>` : ""}
                </div>
                <div style="font-size:0.69rem;color:var(--text-muted);margin-top:3px">${esc(se.fromAlliance)} ضد ${esc(se.toAlliance)}</div>
              </div>
            `).join("") : `<div class="muted" style="font-size:0.8rem">لا توجد عداوات لدودة مسجلة حالياً.</div>`}
          </div>

          <h4 style="margin:14px 0 6px;font-size:0.88rem">💸 أحدث التحويلات المالية بين الخزائن (شملت تحالفنا)</h4>
          <div class="sko-pair-grid">
            ${(coh.recentTransfers || []).length ? coh.recentTransfers.map((tx) => `
              <div class="sko-pair-card">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                  <span>${flagMini(tx.from)} ${esc(tx.from.code.toUpperCase())} ← ${flagMini(tx.to)} ${esc(tx.to.code.toUpperCase())}</span>
                  <strong class="mono ${tx.inside ? "emerald-text" : "gold-text"}">$${fmtShort(tx.money)}</strong>
                </div>
                <div style="font-size:0.68rem;color:var(--text-muted);margin-top:3px">${tx.inside ? "✅ داخل التحالف" : "↗ خارج التحالف"}</div>
              </div>
            `).join("") : `<div class="muted" style="font-size:0.8rem">لا توجد تحويلات خزينة حديثة تشمل أعضاء التحالف ضمن آخر 200 تحويل.</div>`}
          </div>
        ` : ""}

        ${view === "matrix" ? `
          <p class="muted" style="font-size:0.79rem;margin:0 0 10px">يقيس لكل دولة عضو داخل <strong>${esc(d.alliance?.name || "")}</strong> نسبة ما أعطته لدول التحالف في معاركها مقابل ما استلمته من دعم الحلفاء.</p>
          ${(wcw.members || []).length ? `
            <div class="sko-party-table-wrap">
              <table class="sko-party-table">
                <thead><tr><th>الدولة</th><th>إجمالي الدامج</th><th>أعطت للحلفاء</th><th>استلمت من الحلفاء</th><th>الصافي</th><th>التصنيف</th></tr></thead>
                <tbody>
                  ${wcw.members.map((m) => `
                    <tr>
                      <td>${flagMini(m)} <strong>${esc(m.name)}</strong></td>
                      <td class="mono">${fmtShort(m.outDmg)}</td>
                      <td class="mono gold-text">${fmtShort(m.givesDmg)} <small>(${m.givesPct}%)</small></td>
                      <td class="mono" style="color:#38bdf8">${fmtShort(m.getsDmg)} <small>(${m.getsPct}%)</small></td>
                      <td class="mono ${m.netDmg >= 0 ? "emerald-text" : "crimson-text"}">${m.netDmg >= 0 ? "+" : ""}${fmtShort(m.netDmg)}</td>
                      <td>${tagMap[m.tag] || tagMap.solo}</td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          ` : `<p class="muted" style="font-size:0.8rem">لا توجد معارك مشتركة بين أعضاء التحالف ضمن العيّنة الحالية.</p>`}

          ${mRows.length >= 2 ? `
            <h4 style="margin:14px 0 4px;font-size:0.86rem">🔥 مصفوفة «من يشيل من؟» (الصف يعطي ← العمود يستلم)</h4>
            <div class="sko-matrix-wrap">
              <table class="sko-matrix-table">
                <thead>
                  <tr>
                    <th>المانح \\ المستلم</th>
                    ${mMembers.map((c) => `<th title="${esc(c.name)}"><img src="${flagUrl(c.code)}" alt="${esc(c.code)}" /><div>${esc(c.code.toUpperCase())}</div></th>`).join("")}
                  </tr>
                </thead>
                <tbody>
                  ${mRows.map((r) => `
                    <tr>
                      <td class="sko-m-row"><img src="${flagUrl(r.code)}" alt="${esc(r.code)}" /> ${esc(r.code.toUpperCase())}</td>
                      ${r.cells.map((cell) => {
                        if (cell.self) return `<td class="sko-m-self">—</td>`;
                        if (!cell.dmg) return `<td class="muted">·</td>`;
                        const alpha = Math.min(0.68, 0.14 + (cell.pct / 100) * 0.6);
                        return `<td class="mono" style="background:rgba(34,197,94,${alpha.toFixed(2)});color:#fff" title="${fmtShort(cell.dmg)} دامج (${cell.pct}%)"><strong>${cell.pct}%</strong><div style="font-size:0.62rem;opacity:0.9">${fmtShort(cell.dmg)}</div></td>`;
                      }).join("")}
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          ` : ""}

          ${(wcw.oneSidedPairs || []).length ? `
            <h4 style="margin:14px 0 4px;font-size:0.86rem">📌 أكبر ثنائيات الدعم داخل التحالف</h4>
            <div class="sko-pair-grid">
              ${wcw.oneSidedPairs.slice(0, 10).map((p) => `
                <div class="sko-pair-card">
                  <div style="display:flex;justify-content:space-between;gap:6px;align-items:center">
                    <span>${flagMini(p.from)} <strong>${esc(p.from.code.toUpperCase())}</strong> ← ${flagMini(p.to)} <strong>${esc(p.to.code.toUpperCase())}</strong></span>
                    <strong class="mono emerald-text">${fmtShort(p.damage)}</strong>
                  </div>
                  <div style="font-size:0.69rem;color:var(--text-muted);margin-top:3px">${p.shareOfFromPct}% من دامج ${esc(p.from.code.toUpperCase())} · رد الدعم: <span class="mono">${p.backDamage ? fmtShort(p.backDamage) : "0"}</span></div>
                </div>
              `).join("")}
            </div>
          ` : ""}
        ` : ""}

        ${view === "resources" ? `
          <h4 style="margin:0 0 8px;font-size:0.88rem">حصة تحالف ${esc(d.alliance?.name || "")} من الموارد الاستراتيجية الستة</h4>
          <div class="sko-res-grid">
            ${(d.strategicResources?.myBreakdown || []).map((r) => `
              <div class="sko-res-card lvl-${r.level}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <strong style="font-size:0.84rem">${r.icon} ${esc(r.label)}</strong>
                  <span class="sko-res-lvl l${r.level} mono">L${r.level}/3</span>
                </div>
                <div style="font-size:0.72rem;color:var(--text-muted);margin:4px 0">${r.copies} نسخة مملوكة للأعضاء</div>
                <div class="sko-flag-cloud">
                  ${r.holders.length ? r.holders.slice(0, 8).map((h) => `<span class="sko-flag-pill"><img src="${flagUrl(h.code)}" alt="${esc(h.name)}" />${esc(h.code.toUpperCase())}${h.copies > 1 ? ` ×${h.copies}` : ""}</span>`).join("") : `<span class="muted" style="font-size:0.69rem">غير مملوك</span>`}
                </div>
              </div>
            `).join("")}
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px">
            <h4 style="margin:0;font-size:0.88rem">ترتيب التحالفات العالمية بالموارد (من أصل 18 مستوى)</h4>
          </div>
          <div class="p1-chip-row" style="margin-bottom:10px">
            <button type="button" class="p1-chip ${resSort === "totalLevels" ? "active" : ""}" data-sko-rsort="totalLevels">الإجمالي (18)</button>
            ${resKeys.map((rk) => `<button type="button" class="p1-chip ${resSort === rk.key ? "active" : ""}" data-sko-rsort="${esc(rk.key)}">${rk.icon} ${esc(rk.label)}</button>`).join("")}
          </div>
          <div class="sko-party-table-wrap">
            <table class="sko-party-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>التحالف</th>
                  <th>المستويات</th>
                  <th>النسخ</th>
                  ${resKeys.map((rk) => `<th title="${esc(rk.label)}">${rk.icon}</th>`).join("")}
                </tr>
              </thead>
              <tbody>
                ${sortedAlliances.map((a, i) => `
                  <tr style="${a.isOurs ? "background:rgba(212,165,58,0.12)" : ""}">
                    <td class="mono">${i + 1}</td>
                    <td><strong>${a.isOurs ? "⭐ " : ""}${esc(a.name)}</strong> <small class="muted">(${a.memberCount})</small></td>
                    <td class="mono gold-text"><strong>${a.totalLevels}/18</strong></td>
                    <td class="mono">${a.totalCopies}</td>
                    ${resKeys.map((rk) => {
                      const info = a.resources?.[rk.key] || { copies: 0, level: 0 };
                      return `<td class="mono"><span class="sko-res-lvl l${info.level}" title="${info.copies} نسخة">L${info.level}</span></td>`;
                    }).join("")}
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : ""}
      </div>`;
  }

  /* ===================== 3) POLITICAL PARTY ANALYTICS TABLE ===================== */
  async function fetchPartyAnalytics(force = false) {
    const cc = getCountryCode();
    if (sko.partyLoading) return;
    sko.partyLoading = true;
    sko.partyErr = "";
    sko.cfg.rerender();
    try {
      const res = await fetch(`/api/party-analytics?country=${encodeURIComponent(cc)}${force ? "&refresh=1" : ""}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
      sko.partyData = data;
      sko.partyCountry = cc;
    } catch (e) {
      sko.partyErr = e.message || "تعذر تحليل الأحزاب.";
    } finally {
      sko.partyLoading = false;
      sko.cfg.rerender();
    }
  }

  function normalizeRemoteParty(raw, fallback) {
    const id = String(raw?._id || raw?.id || fallback?.id || "");
    const localMatch = (sko.partyData?.parties || []).find((x) => x.id === id);
    const members = Array.isArray(raw?.members) ? raw.members : null;
    const congress = Array.isArray(raw?.congressList) ? raw.congressList : null;
    const merged = {
      ...(localMatch || {}),
      ...(fallback || {}),
      id,
      name: String(raw?.name || fallback?.name || localMatch?.name || "حزب"),
      description: String(raw?.description ?? fallback?.description ?? localMatch?.description ?? "").trim(),
      avatarUrl: typeof raw?.avatarUrl === "string" && raw.avatarUrl ? raw.avatarUrl : (fallback?.avatarUrl || localMatch?.avatarUrl || ""),
      leaderId: String(raw?.leader || fallback?.leaderId || localMatch?.leaderId || ""),
      leaderName: fallback?.leaderName || localMatch?.leaderName || "—",
      leaderAvatarUrl: fallback?.leaderAvatarUrl || localMatch?.leaderAvatarUrl || "",
      memberCount: members ? members.length : Number(fallback?.memberCount ?? localMatch?.memberCount ?? 0),
      congressCount: congress ? congress.length : Number(fallback?.congressCount ?? localMatch?.congressCount ?? 0),
      isRuling: Boolean(fallback?.isRuling || localMatch?.isRuling),
      countryId: String(raw?.country || fallback?.countryId || ""),
    };
    merged.honoraryTitles = getHonoraryTitles(merged);
    return merged;
  }

  async function searchGlobalParties(rawQuery) {
    const q = String(rawQuery ?? sko.globalPartyQuery ?? "").trim();
    sko.globalPartyQuery = q;
    if (!q) {
      sko.globalPartyResults = [];
      sko.globalPartyErr = "";
      sko.cfg.rerender();
      return;
    }
    if (sko.globalPartyLoading) return;
    sko.globalPartyLoading = true;
    sko.globalPartyErr = "";
    sko.cfg.rerender();
    try {
      const sr = await trpcClient("search.searchAnything", { searchText: q });
      const ids = Array.isArray(sr?.partyIds) ? sr.partyIds.filter(Boolean).slice(0, 8) : [];
      if (!ids.length) {
        sko.globalPartyResults = [];
        sko.globalPartyErr = "لم يتم العثور على أحزاب مطابقة في اللعبة.";
        return;
      }
      const fetched = await Promise.allSettled(
        ids.map((id) => trpcClient("party.getById", { partyId: String(id) }))
      );
      const out = [];
      for (let i = 0; i < fetched.length; i++) {
        const res = fetched[i];
        if (res.status === "fulfilled" && res.value) {
          out.push(normalizeRemoteParty(res.value, { id: String(ids[i]) }));
        }
      }
      sko.globalPartyResults = out;
      if (!out.length) sko.globalPartyErr = "تم العثور على نتائج لكن تعذر جلب تفاصيلها من WarEra.";
    } catch (e) {
      sko.globalPartyErr = e.message || "تعذر البحث في قاعدة بيانات WarEra.";
      sko.globalPartyResults = [];
    } finally {
      sko.globalPartyLoading = false;
      sko.cfg.rerender();
    }
  }

  function openPartyProfileModal(partyInput) {
    document.getElementById("sko-party-modal")?.remove();
    let party = normalizeRemoteParty(partyInput, partyInput);
    let loading = false;

    const wrap = document.createElement("div");
    wrap.id = "sko-party-modal";
    wrap.className = "p1-modal-backdrop";
    document.body.appendChild(wrap);

    const close = () => wrap.remove();
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });

    const render = () => {
      const titles = getHonoraryTitles(party);
      const leaderImg = proxyImg(party.leaderAvatarUrl);
      const hasDmg = Number(party.weeklyDmg || 0) > 0 || Number(party.totalDmg || 0) > 0;
      wrap.innerHTML = `
        <div class="p1-modal p1-modal-wide">
          <div class="p1-modal-head">
            <h3 style="margin:0;font-size:1.02rem">🚩 ملف الحزب السياسي</h3>
            <button type="button" class="p1-btn xs" id="sko-pm-close">✕ إغلاق</button>
          </div>
          ${loading ? `<div class="p1-hydrate-banner">⏳ جاري استيراد أحدث تفاصيل الحزب والقائد مباشرة من WarEra...</div>` : ""}
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:12px">
            ${partyAvatarHtml(party, true)}
            <div style="min-width:180px;flex:1">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:1.18rem">${esc(party.name)}</strong>
                ${party.isRuling ? `<span class="sko-party-ruling">حزب حاكم</span>` : ""}
              </div>
              ${honoraryBadgesHtml(titles)}
              <div style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:0.8rem;color:var(--text-muted)">
                ${leaderImg ? `<img src="${esc(leaderImg)}" alt="" style="width:20px;height:20px;border-radius:50%;object-fit:cover;border:1px solid var(--border)" onerror="this.remove()" />` : ""}
                <span>القائد: <strong style="color:var(--text)">${esc(party.leaderName || "—")}</strong></span>
              </div>
            </div>
          </div>

          <div class="sko-mpp-kpis" style="margin-bottom:12px">
            <div class="sko-kpi-card"><span>عدد الأعضاء</span><strong class="mono">${fmt(party.memberCount || 0)}</strong><small>${party.sampled ? `مفحوص: ${fmt(party.sampled)}` : "من اللعبة مباشرة"}</small></div>
            <div class="sko-kpi-card"><span>قائمة الكونغرس</span><strong class="mono gold-text">${fmt(party.congressCount || 0)}</strong><small>${party.score ? `النقاط: ${fmt(party.score)}` : "مرشح/عضو"}</small></div>
            <div class="sko-kpi-card"><span>دامج الأسبوع</span><strong class="mono emerald-text">${hasDmg ? fmtShort(party.weeklyDmg || 0) : "—"}</strong><small>${party.avgWeeklyDmg ? `متوسط/عضو: ${fmtShort(party.avgWeeklyDmg)}` : "للأحزاب المحلّلة محلياً"}</small></div>
            <div class="sko-kpi-card"><span>النشاط والتبرعات (7ي)</span><strong class="mono">${party.activePct != null ? `${party.activePct}%` : "—"}</strong><small>${party.donations7d ? `تبرعات: $${fmtShort(party.donations7d)}` : (party.active7d != null ? `نشط: ${fmt(party.active7d)}` : "غير متوفر")}</small></div>
          </div>

          ${party.description ? `<div class="sko-party-desc">${esc(party.description)}</div>` : `<div class="sko-party-desc" style="color:var(--text-muted)">لا يوجد وصف مسجّل لهذا الحزب في اللعبة.</div>`}

          <div class="p1-modal-actions" style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="p1-btn gold" id="sko-pm-copy">📋 نسخ بطاقة الحزب لديسكورد</button>
            ${party.id ? `<a class="p1-btn primary" href="https://app.warera.io/party/${encodeURIComponent(party.id)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-flex;align-items:center">🔗 فتح الحزب في WarEra</a>` : ""}
          </div>
        </div>`;

      wrap.querySelector("#sko-pm-close")?.addEventListener("click", close);
      wrap.querySelector("#sko-pm-copy")?.addEventListener("click", () => {
        const lines = [
          `🚩 **${party.name}**${party.isRuling ? " (الحزب الحاكم)" : ""}`,
          titles.length ? `🏷️ الألقاب: ${titles.map((t) => `**${t}**`).join(" · ")}` : "",
          `👑 القائد: **${party.leaderName || "—"}**`,
          `👥 الأعضاء: \`${fmt(party.memberCount || 0)}\` | الكونغرس: \`${fmt(party.congressCount || 0)}\``,
          hasDmg ? `⚔️ دامج الأسبوع: \`${fmtShort(party.weeklyDmg || 0)}\` | الكلي: \`${fmtShort(party.totalDmg || 0)}\`` : "",
          party.description ? `📝 ${party.description.slice(0, 260)}` : "",
          party.id ? `🔗 https://app.warera.io/party/${party.id}` : "",
        ].filter(Boolean);
        copyText(lines.join("\n"), "تم نسخ معلومات الحزب لديسكورد!");
      });
    };

    render();

    if (party.id) {
      loading = true;
      render();
      (async () => {
        try {
          const fresh = await trpcClient("party.getById", { partyId: party.id });
          if (fresh) party = normalizeRemoteParty(fresh, party);
          if (party.leaderId && (!party.leaderName || party.leaderName === "—" || !party.leaderAvatarUrl)) {
            const u = await trpcClient("user.getUserLite", { userId: party.leaderId }).catch(() => null);
            if (u) {
              if (u.username) party.leaderName = String(u.username);
              if (typeof u.avatarUrl === "string" && u.avatarUrl) party.leaderAvatarUrl = u.avatarUrl;
            }
          }
        } catch {
          // keep local snapshot
        } finally {
          loading = false;
          if (document.body.contains(wrap)) render();
        }
      })();
    }
  }

  function renderPartiesSection() {
    const cc = getCountryCode();
    if ((!sko.partyData || sko.partyCountry !== cc) && !sko.partyLoading && !sko.partyErr) {
      fetchPartyAnalytics(false);
    }
    if (sko.partyLoading && (!sko.partyData || sko.partyCountry !== cc)) {
      return `<div class="panel" style="text-align:center;padding:30px"><div class="spinner" style="margin:0 auto 10px"></div><p>جاري تحليل ومقارنة جميع الأحزاب (الدامج، النشاط، التبرعات، والمستويات) من WarEra...</p></div>`;
    }
    if (sko.partyErr && (!sko.partyData || sko.partyCountry !== cc)) {
      return `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(sko.partyErr)}</p><button type="button" class="btn-primary" id="sko-party-refresh">إعادة المحاولة</button></div>`;
    }
    const d = sko.partyData;
    if (!d) return "";
    const s = d.summary || {};
    const q = sko.partySearch.trim().toLowerCase();
    const list = (d.parties || [])
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.leaderName.toLowerCase().includes(q))
      .sort((a, b) => (Number(b[sko.partySort]) || 0) - (Number(a[sko.partySort]) || 0));

    const sortDefs = [
      ["weeklyDmg", "دامج الأسبوع"],
      ["totalDmg", "الدامج الكلي"],
      ["score", "النقاط المجمّعة"],
      ["memberCount", "عدد الأعضاء"],
      ["donations7d", "تبرعات 7 أيام"],
      ["avgWeeklyDmg", "متوسط الدامج/عضو"],
      ["activePct", "نسبة النشطين"],
    ];

    return `
      <div class="sko-mpp-kpis">
        <div class="sko-kpi-card"><span>عدد الأحزاب</span><strong class="mono">${fmt(s.totalParties)}</strong><small>أحزاب مسجلة في ${esc(d.countryNameAr)}</small></div>
        <div class="sko-kpi-card"><span>الحزب المتصدر</span><strong style="font-size:1rem;color:var(--gold-bright)">${esc(s.leaderParty)}</strong><small>${fmt(s.leaderScore)} نقطة مركّبة</small></div>
        <div class="sko-kpi-card"><span>الأعضاء النشطون (7 أيام)</span><strong class="mono emerald-text">${fmt(s.totalActive7d)}</strong><small>من أصل ${fmt(s.totalMembers)} عضو</small></div>
        <div class="sko-kpi-card"><span>مجموع دامج الأسبوع</span><strong class="mono">${fmtShort(s.totalWeeklyDmg)}</strong><small>لأكبر 30 حزباً مفحوصاً</small></div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>🚩 جدول ترتيب ومقارنة الأحزاب السياسية</h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn-secondary" id="sko-party-copy">📋 نسخ الترتيب لديسكورد</button>
            <button type="button" class="btn-secondary" id="sko-party-refresh">🔄 تحديث</button>
          </div>
        </div>

        <div class="sko-global-search-box">
          <div style="font-size:0.82rem;font-weight:700;margin-bottom:7px">🌐 البحث والاستيراد المباشر من لعبة WarEra <span style="font-size:0.72rem;color:var(--text-muted);font-weight:500">(ابحث عن أي حزب في اللعبة لاستيراد صورته ومعلوماته الكاملة)</span></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input id="sko-global-party-input" class="search-input" style="flex:1;min-width:190px" type="search" placeholder="مثال: النضال، Mesopotamian، أو اسم أي حزب عالمي..." value="${esc(sko.globalPartyQuery)}" />
            <button type="button" class="btn-primary" id="sko-global-party-btn" ${sko.globalPartyLoading ? "disabled" : ""}>${sko.globalPartyLoading ? "⏳ جاري الاستيراد..." : "استيراد من اللعبة"}</button>
          </div>
          ${sko.globalPartyErr ? `<div style="font-size:0.78rem;color:#f87171;margin-top:8px">${esc(sko.globalPartyErr)}</div>` : ""}
          ${sko.globalPartyResults.length ? `
            <div class="sko-global-results">
              ${sko.globalPartyResults.map((gp) => `
                <button type="button" class="sko-global-card" data-sko-open-global-party="${esc(gp.id)}">
                  ${partyAvatarHtml(gp, false)}
                  <div style="min-width:0;flex:1">
                    <div style="font-weight:800;font-size:0.83rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(gp.name)}</div>
                    ${honoraryBadgesHtml(getHonoraryTitles(gp))}
                    <div style="font-size:0.7rem;color:var(--text-muted);margin-top:2px">الأعضاء: ${fmt(gp.memberCount)} · اضغط لعرض الملف</div>
                  </div>
                </button>
              `).join("")}
            </div>
          ` : ""}
        </div>

        <div class="controls" style="margin-bottom:10px">
          <input id="sko-party-search" class="search-input" type="search" placeholder="تصفية سريعة داخل الجدول المحلي (اسم الحزب أو القائد)..." value="${esc(sko.partySearch)}" />
        </div>

        <div class="p1-chip-row" style="margin-bottom:12px">
          ${sortDefs.map(([k, lbl]) => `<button type="button" class="p1-chip ${sko.partySort === k ? "active" : ""}" data-sko-psort="${k}">${lbl}</button>`).join("")}
        </div>

        <div class="sko-party-table-wrap">
          <table class="sko-party-table">
            <thead>
              <tr>
                <th>#</th>
                <th>الحزب / القائد</th>
                <th>النقاط</th>
                <th>الأعضاء</th>
                <th>دامج الأسبوع</th>
                <th>الدامج الكلي</th>
                <th>متوسط/عضو</th>
                <th>نشط 7ي / خامل</th>
                <th>L20+ / L30+</th>
                <th>تبرعات 7ي</th>
              </tr>
            </thead>
            <tbody>
              ${list.map((p, i) => `
                <tr class="sko-party-row-btn" data-sko-open-party="${esc(p.id)}" title="اضغط لعرض ملف الحزب الكامل وصورته">
                  <td class="mono">${i + 1}</td>
                  <td>
                    <div class="sko-party-cell">
                      ${partyAvatarHtml(p, false)}
                      <div style="min-width:0">
                        <div><strong>${esc(p.name)}</strong>${p.isRuling ? `<span class="sko-party-ruling">حاكم</span>` : ""}</div>
                        ${honoraryBadgesHtml(getHonoraryTitles(p))}
                        <div style="font-size:0.71rem;color:var(--text-muted);margin-top:2px">القائد: ${esc(p.leaderName)}${p.congressCount ? ` · قائمة الكونغرس: ${p.congressCount}` : ""}</div>
                      </div>
                    </div>
                  </td>
                  <td class="mono gold-text"><strong>${fmt(p.score)}</strong></td>
                  <td class="mono">${fmt(p.memberCount)}</td>
                  <td class="mono emerald-text"><strong>${fmtShort(p.weeklyDmg)}</strong></td>
                  <td class="mono">${fmtShort(p.totalDmg)}</td>
                  <td class="mono">${fmtShort(p.avgWeeklyDmg)}</td>
                  <td class="mono"><span style="color:#4ade80">${p.active7d}</span> / <span style="color:#f87171">${p.inactive7d}</span> <small>(${p.activePct}%)</small></td>
                  <td class="mono">${p.lv20} / ${p.lv30}</td>
                  <td class="mono">${p.donations7d ? `$${fmtShort(p.donations7d)}` : "—"}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  /* ===================== 4) PRE-WAR QUICK FIREPOWER BAR ===================== */
  function renderFirepowerBar(readiness) {
    const players = Array.isArray(readiness?.players) ? readiness.players : [];
    if (!players.length) return "";
    const f = sko.fire;
    const mult =
      (1 + (f.countryOrder ? 0.1 : 0) + (f.muOrder ? 0.1 : 0) + (f.nationalDef ? 0.2 : 0) + (f.pill ? 0.6 : 0) + (f.heavyAmmo ? 0.4 : 0));
    const foodMult = f.cookedFish ? 1.2 : 1;

    let baseReadyDmg = 0;
    let readyCount = 0;
    let activeNowCount = 0;
    let baseActiveDmg = 0;
    let totalAllBase = 0;

    for (const p of players) {
      const atk = Math.max(20, Number(p.attackTotal || 0) || (Number(p.level || 10) * 4));
      const crit = Number(p.critChance || 12) / 100;
      const critDmg = Number(p.critDamage || 100) / 100;
      const expHit = atk * (1 + crit * critDmg);
      // Estimate hits from HP bar (~10 dmg/hit baseline)
      const curHits = Math.max(0, Math.floor((Number(p.hpCur || 0)) / 10));
      const maxHits = Math.max(5, Math.floor((Number(p.hpMax || 100)) / 10));
      totalAllBase += expHit * maxHits;
      if (p.readyToFight) {
        readyCount++;
        baseReadyDmg += expHit * Math.max(3, curHits);
      }
      if (p.isActive) {
        activeNowCount++;
        baseActiveDmg += expHit * Math.max(5, curHits);
      }
    }

    const readyFire = Math.round(baseReadyDmg * mult);
    const readyWithFood = Math.round(baseReadyDmg * mult * foodMult);
    const activeFire = Math.round(baseActiveDmg * mult * foodMult);
    const fullCap = Math.round(totalAllBase * mult * foodMult);
    const pctBoost = Math.round((mult * foodMult - 1) * 100);

    return `
      <div class="sko-fire-bar" id="sko-fire-bar">
        <div class="sko-fire-head">
          <div>
            <strong style="font-size:0.95rem">🔥 حاسبة ومحاكاة القدرة النارية قبل المعركة</strong>
            <div style="font-size:0.74rem;color:var(--text-muted)">عدّل عوامل الحرب لتقدير الدامج الجاهز فوراً (مضاعف حالي: <span class="mono gold-text">+${pctBoost}%</span>)</div>
          </div>
          <span class="chip gold mono">⚡ ${fmt(readyCount)} جاهز · ${fmt(activeNowCount)} متصل</span>
        </div>
        <div class="sko-fire-metrics">
          <div class="sko-fire-box"><span>الدامج الجاهز فوراً</span><strong class="mono emerald-text">${fmtShort(readyFire)}</strong></div>
          <div class="sko-fire-box"><span>القدرة النارية مع الأكل</span><strong class="mono gold-text">${fmtShort(readyWithFood)}</strong></div>
          <div class="sko-fire-box"><span>المتصلون الآن (فوراً)</span><strong class="mono" style="color:#38bdf8">${fmtShort(activeFire)}</strong></div>
          <div class="sko-fire-box"><span>أقصى سعة للدولة</span><strong class="mono">${fmtShort(fullCap)}</strong></div>
        </div>
        <div class="sko-fire-toggles">
          <button type="button" class="sko-fire-chip ${f.countryOrder ? "on" : ""}" data-sko-fire="countryOrder">أمر الدولة (+10%)</button>
          <button type="button" class="sko-fire-chip ${f.muOrder ? "on" : ""}" data-sko-fire="muOrder">أمر الوحدة (+10%)</button>
          <button type="button" class="sko-fire-chip ${f.nationalDef ? "on gold" : ""}" data-sko-fire="nationalDef">دفاع وطني (+20%)</button>
          <button type="button" class="sko-fire-chip ${f.pill ? "on gold" : ""}" data-sko-fire="pill">منشط / حبوب (+60%)</button>
          <button type="button" class="sko-fire-chip ${f.heavyAmmo ? "on" : ""}" data-sko-fire="heavyAmmo">ذخيرة ثقيلة (+40%)</button>
          <button type="button" class="sko-fire-chip ${f.cookedFish ? "on" : ""}" data-sko-fire="cookedFish">أكل سمك مطبوخ (+20%)</button>
        </div>
      </div>`;
  }

  /* ===================== 2) ZERO-AI CONTEXT REPORT PACKAGER ===================== */
  function buildReportText(kind = "full") {
    const d = sko.cfg.getAppData?.();
    const mc = sko.cfg.getCountry?.() || { nameAr: "العراق" };
    if (!d) return "لا توجد بيانات محمّلة حالياً.";
    const c = d.country || d.iraq || {};
    const st = d.stats || {};
    const lines = [];
    lines.push(`📊 تقرير ${mc.nameAr} الاستراتيجي — منصة موقع العراق (7ayawi)`);
    lines.push(`🕒 التوقيت: ${formatNowWithTz()}`);
    lines.push(`─────────────────────────────`);

    if (kind === "full" || kind === "economy") {
      lines.push(`💰 الاقتصاد والخزينة:`);
      lines.push(`• الرصيد السائل بالخزينة: $${fmtShort(c.money || 0)}`);
      lines.push(`• التطوير الحالي: ${fmt(c.currentDevelopment || 0)} | السكان: ${fmt(c.currentPopulation || 0)}`);
      lines.push(`• عدد المتبرعين: ${fmt(d.donors?.length || 0)} | إجمالي اللاعبين: ${fmt(d.players?.length || 0)}`);
      if (d.donors?.length) {
        lines.push(`• أبرز المتبرعين: ${d.donors.slice(0, 5).map((x, i) => `${i + 1}) ${x.username} ($${fmtShort(x.amount)})`).join(" · ")}`);
      }
      lines.push("");
    }
    if (kind === "full" || kind === "war") {
      lines.push(`⚔️ الحرب والدبلوماسية:`);
      lines.push(`• التحالف: ${d.alliance?.name || "—"} (${d.alliance?.memberCount || 0} دولة)`);
      lines.push(`• الحلفاء: ${d.allies?.length || 0} | الدفاع المشترك: ${d.defensivePacts?.length || 0} | حروب نشطة: ${d.warsWith?.length || 0}`);
      lines.push(`• المناطق: ${d.regions?.length || 0} | المعارك النشطة: ${d.battles?.length || 0}`);
      if (sko.mpp?.stats) {
        lines.push(`• شبكة MPP (درجة 1 + 2): ${sko.mpp.stats.networkReach} دولة (${sko.mpp.stats.globalCoveragePct}% من العالم)`);
      }
      lines.push("");
    }
    if (kind === "full" || kind === "parties") {
      lines.push(`🏛️ القيادة والأحزاب:`);
      lines.push(`• الرئيس: ${d.government?.president?.username || "—"} | نائب الرئيس: ${d.government?.vicePresident?.username || "—"}`);
      lines.push(`• الأحزاب المسجلة: ${d.parties?.length || 0} | أعضاء الكونغرس: ${d.government?.congressMembers?.length || 0}`);
      if (sko.partyData?.parties?.length) {
        lines.push(`• أقوى الأحزاب: ${sko.partyData.parties.slice(0, 5).map((p, i) => `${i + 1}) ${p.name} (${fmtShort(p.weeklyDmg)})`).join(" · ")}`);
      } else {
        lines.push(`• إجمالي النقاط/الوحدات: ${fmt(st.totalBattles || d.battles?.length || 0)} معركة مرصودة`);
      }
    }
    lines.push(`─────────────────────────────`);
    lines.push(`✨ جاهز للصق في ديسكورد أو أي أداة AI للتحليل الفوري دون استهلاك رصيد.`);
    return lines.join("\n");
  }

  function openReportPackagerModal() {
    document.getElementById("sko-report-modal")?.remove();
    let kind = "full";
    const wrap = document.createElement("div");
    wrap.id = "sko-report-modal";
    wrap.className = "p1-modal-backdrop";
    document.body.appendChild(wrap);

    const draw = () => {
      const txt = buildReportText(kind);
      wrap.innerHTML = `
        <div class="p1-modal p1-modal-wide">
          <div class="p1-modal-head">
            <h3 style="margin:0;font-size:1.05rem">📄 مجمّع التقارير النصية (بدون استهلاك AI)</h3>
            <button type="button" class="p1-btn xs" id="sko-rep-close">✕ إغلاق</button>
          </div>
          <p class="muted" style="font-size:0.8rem;margin:0 0 10px">يجمع لك كل الأرقام الحية في مقال عربي مرتّب لتنسخه مباشرة إلى ديسكورد أو ChatGPT/Claude بدون استهلاك رصيد AI أو تصوير شاشات.</p>
          <div class="p1-chip-row" style="margin-bottom:10px">
            <button type="button" class="p1-chip ${kind === "full" ? "active" : ""}" data-rep-kind="full">📊 ملخص القيادة الكامل</button>
            <button type="button" class="p1-chip ${kind === "war" ? "active" : ""}" data-rep-kind="war">⚔️ تقرير الحرب والدفاع</button>
            <button type="button" class="p1-chip ${kind === "economy" ? "active" : ""}" data-rep-kind="economy">💰 تقرير الاقتصاد والخزينة</button>
            <button type="button" class="p1-chip ${kind === "parties" ? "active" : ""}" data-rep-kind="parties">🏛️ تقرير الأحزاب والقيادة</button>
          </div>
          <textarea class="sko-report-textarea" id="sko-rep-text" readonly>${esc(txt)}</textarea>
          <div class="p1-modal-actions" style="margin-top:10px">
            <button type="button" class="p1-btn gold" id="sko-rep-copy">📋 نسخ التقرير كاملاً</button>
            <button type="button" class="p1-btn primary" id="sko-rep-dl">⬇ تحميل .txt</button>
          </div>
        </div>`;
      wrap.querySelector("#sko-rep-close").addEventListener("click", () => wrap.remove());
      wrap.querySelectorAll("[data-rep-kind]").forEach((b) => b.addEventListener("click", () => { kind = b.dataset.repKind; draw(); }));
      wrap.querySelector("#sko-rep-copy").addEventListener("click", () => copyText(wrap.querySelector("#sko-rep-text").value, "تم نسخ التقرير الجاهز!"));
      wrap.querySelector("#sko-rep-dl").addEventListener("click", () => {
        const blob = new Blob([wrap.querySelector("#sko-rep-text").value], { type: "text/plain;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `7ayawi-report-${kind}.txt`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      });
    };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
    draw();
  }

  /* ===================== 5) HEADER "MORE" TOOLS (GUIDE, TZ, EXPORT, SNAPSHOT) ===================== */
  function openGuideModal() {
    document.getElementById("sko-guide-modal")?.remove();
    const wrap = document.createElement("div");
    wrap.id = "sko-guide-modal";
    wrap.className = "p1-modal-backdrop";
    wrap.innerHTML = `
      <div class="p1-modal">
        <div class="p1-modal-head">
          <h3 style="margin:0;font-size:1.05rem">📖 دليل استخدام موقع العراق (7ayawi)</h3>
          <button type="button" class="p1-btn xs" id="sko-g-close">✕ إغلاق</button>
        </div>
        <ul style="font-size:0.86rem;line-height:1.9;padding-right:18px;margin:0">
          <li><strong>البحث السريع (Ctrl+K):</strong> ابحث عن أي لاعب أو وحدة أو دولة فوراً من أي صفحة.</li>
          <li><strong>بطاقة اللاعب واستوديو PNG:</strong> اضغط زر البطاقة على أي لاعب أو «خاليسي» لفتح الـ 15 رانك والعتاد ومقارنة الأطقم وتصدير PNG.</li>
          <li><strong>شبكة الدفاع المشترك (MPP):</strong> داخل تبويب «التحالف والحلفاء» ← «شبكة MPP» لرؤية الدرجة الأولى والثانية.</li>
          <li><strong>مقارنة الأحزاب:</strong> داخل تبويب «القيادة والأحزاب» ← «جدول مقارنة الأحزاب» للترتيب حسب الدامج والتبرعات والنشاط.</li>
          <li><strong>حاسبة القدرة النارية:</strong> داخل «الجاهزية والوحدات» لمحاكاة الضربات قبل المعركة.</li>
          <li><strong>مستكشف البيانات الخام:</strong> داخل «بوابة API» لإرسال أي استعلام tRPC وتصديره JSON أو PNG.</li>
        </ul>
      </div>`;
    document.body.appendChild(wrap);
    wrap.querySelector("#sko-g-close").addEventListener("click", () => wrap.remove());
    wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
  }

  function openTimezoneModal() {
    document.getElementById("sko-tz-modal")?.remove();
    const cur = localStorage.getItem(TZ_KEY) || "Asia/Baghdad";
    const wrap = document.createElement("div");
    wrap.id = "sko-tz-modal";
    wrap.className = "p1-modal-backdrop";
    wrap.innerHTML = `
      <div class="p1-modal" style="max-width:460px">
        <div class="p1-modal-head">
          <h3 style="margin:0;font-size:1rem">⚙️ إعدادات التوقيت</h3>
          <button type="button" class="p1-btn xs" id="sko-tz-close">✕</button>
        </div>
        <p class="muted" style="font-size:0.8rem">الوقت الحالي بالتنسيق المختار: <strong class="mono">${esc(formatNowWithTz())}</strong></p>
        <div class="p1-chip-row">
          <button type="button" class="p1-chip ${cur === "Asia/Baghdad" ? "active" : ""}" data-tz="Asia/Baghdad">توقيت بغداد (UTC+3)</button>
          <button type="button" class="p1-chip ${cur === "UTC" ? "active" : ""}" data-tz="UTC">التوقيت العالمي (UTC)</button>
          <button type="button" class="p1-chip ${cur === "local" ? "active" : ""}" data-tz="local">توقيت جهازي</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.querySelector("#sko-tz-close").addEventListener("click", () => wrap.remove());
    wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
    wrap.querySelectorAll("[data-tz]").forEach((b) => b.addEventListener("click", () => {
      localStorage.setItem(TZ_KEY, b.dataset.tz);
      toast("تم حفظ إعداد التوقيت!");
      wrap.remove();
    }));
  }

  function exportCountryJson() {
    const d = sko.cfg.getAppData?.();
    if (!d) return toast("انتظر تحميل البيانات أولاً.");
    const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `7ayawi-${getCountryCode()}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast("تم تصدير بيانات الدولة بصيغة JSON!");
  }

  function exportSectionSnapshotPng() {
    // Crisp summary PNG card of whatever tab is currently open
    const mc = sko.cfg.getCountry?.() || { nameAr: "العراق" };
    const reportLines = buildReportText("full").split("\n").filter((l) => l.trim()).slice(0, 18);
    const canvas = document.createElement("canvas");
    const W = 900, H = 640;
    canvas.width = W * 2; canvas.height = H * 2;
    const ctx = canvas.getContext("2d");
    ctx.scale(2, 2);
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#081812"); grad.addColorStop(1, "#0f2c22");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#d4a53a"; ctx.lineWidth = 2.5;
    ctx.strokeRect(20, 20, W - 40, H - 40);
    ctx.direction = "rtl"; ctx.textAlign = "right";
    ctx.fillStyle = "#f0c65f"; ctx.font = "800 24px Cairo, sans-serif";
    ctx.fillText(`لقطة تقرير مباشر — ${mc.nameAr} (7ayawi)`, W - 44, 68);
    ctx.fillStyle = "#eef5f1"; ctx.font = "600 15px Cairo, sans-serif";
    reportLines.forEach((line, idx) => ctx.fillText(line.slice(0, 82), W - 44, 114 + idx * 27));
    const a = document.createElement("a");
    a.download = `7ayawi-snapshot-${getCountryCode()}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
    toast("تم تحميل لقطة التقرير كصورة PNG!");
  }

  function mountMoreMenu() {
    const btn = document.getElementById("sko-more-btn");
    const menu = document.getElementById("sko-more-menu");
    if (!btn || !menu || btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.classList.toggle("hidden");
    });
    document.addEventListener("click", (e) => {
      if (!menu.contains(e.target) && e.target !== btn) menu.classList.add("hidden");
    });
    menu.querySelectorAll("[data-sko-act]").forEach((item) => {
      item.addEventListener("click", () => {
        menu.classList.add("hidden");
        const act = item.dataset.skoAct;
        if (act === "report") openReportPackagerModal();
        else if (act === "snapshot") exportSectionSnapshotPng();
        else if (act === "guide") openGuideModal();
        else if (act === "tz") openTimezoneModal();
        else if (act === "export") exportCountryJson();
      });
    });
  }

  function bindDynamic(root) {
    if (!root) return;
    root.querySelector("#sko-mpp-refresh")?.addEventListener("click", () => fetchMpp(true));
    root.querySelector("#sko-mpp-copy")?.addEventListener("click", () => {
      if (!sko.mpp) return;
      const d = sko.mpp;
      const txt = [
        `🕸️ **شبكة الدفاع المشترك (MPP) — ${d.root.name}**`,
        `• تغطية دول العالم: **${d.stats.globalCoveragePct}%** (${d.stats.networkReach} دولة)`,
        `• درجة 1 (مباشر): **${d.stats.degree1Count}** دولة | درجة 2: **${d.stats.degree2Count}** دولة`,
        `• حروب نشطة: **${d.stats.warsCount}** | دول مستقلة: **${d.stats.independentCountries}**`,
        `• المباشرون: ${d.degree1.slice(0, 12).map((c) => c.name).join("، ")}`,
        `🔗 موقع العراق (7ayawi)`,
      ].join("\n");
      copyText(txt, "تم نسخ تقرير MPP لديسكورد!");
    });

    root.querySelector("#sko-party-refresh")?.addEventListener("click", () => fetchPartyAnalytics(true));
    root.querySelector("#sko-party-copy")?.addEventListener("click", () => {
      if (!sko.partyData?.parties?.length) return;
      const lines = sko.partyData.parties.slice(0, 10).map((p, i) => `${i + 1}. **${p.name}** — دامج: \`${fmtShort(p.weeklyDmg)}\` | أعضاء: \`${p.memberCount}\` | نقاط: \`${p.score}\``);
      copyText(`🚩 **ترتيب الأحزاب السياسية — ${sko.partyData.countryNameAr} (7ayawi)**\n${lines.join("\n")}`, "تم نسخ ترتيب الأحزاب!");
    });
    const ps = root.querySelector("#sko-party-search");
    if (ps) {
      ps.addEventListener("input", (e) => {
        sko.partySearch = e.target.value;
        sko.cfg.rerender();
        const el = document.getElementById("sko-party-search");
        if (el) { el.focus(); const l = sko.partySearch.length; el.setSelectionRange(l, l); }
      });
    }
    const gpi = root.querySelector("#sko-global-party-input");
    if (gpi) {
      gpi.addEventListener("input", (e) => { sko.globalPartyQuery = e.target.value; });
      gpi.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); searchGlobalParties(gpi.value); }
      });
    }
    root.querySelector("#sko-global-party-btn")?.addEventListener("click", () => {
      const val = root.querySelector("#sko-global-party-input")?.value ?? sko.globalPartyQuery;
      searchGlobalParties(val);
    });
    root.querySelectorAll("[data-sko-open-global-party]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.skoOpenGlobalParty;
        const hit = sko.globalPartyResults.find((x) => x.id === id);
        if (hit) openPartyProfileModal(hit);
      });
    });
    root.querySelectorAll("[data-sko-open-party]").forEach((tr) => {
      tr.addEventListener("click", () => {
        const id = tr.dataset.skoOpenParty;
        const hit = (sko.partyData?.parties || []).find((x) => x.id === id);
        if (hit) openPartyProfileModal(hit);
      });
    });

    root.querySelectorAll("[data-sko-psort]").forEach((b) => {
      b.addEventListener("click", () => { sko.partySort = b.dataset.skoPsort; sko.cfg.rerender(); });
    });
    root.querySelectorAll("[data-sko-fire]").forEach((b) => {
      b.addEventListener("click", () => {
        const k = b.dataset.skoFire;
        sko.fire[k] = !sko.fire[k];
        sko.cfg.rerender();
      });
    });

    root.querySelector("#sko-intel-refresh")?.addEventListener("click", () => fetchAllianceIntel(true));
    root.querySelector("#sko-intel-copy")?.addEventListener("click", () => {
      const d = sko.intel;
      if (!d) return;
      const coh = d.cohesion || {};
      const myRes = (d.strategicResources?.byAlliance || []).find((a) => a.isOurs);
      const topCarriers = (d.whoCarriesWhom?.members || []).filter((m) => m.tag === "carrier").slice(0, 4).map((m) => `${m.name} (+${fmtShort(m.netDmg)})`).join("، ");
      const txt = [
        `🧠 **استخبارات تحالف ${d.alliance?.name || d.root?.name}**`,
        `• تماسك الدامج: **${coh.battleCohesionPct ?? 0}%** (حروبنا: \`${fmtShort(coh.ownWarsDmg || 0)}\` | مساعدة الحلفاء: \`${fmtShort(coh.alliedHelpDmg || 0)}\` | ضد الحلفاء: \`${fmtShort(coh.againstAlliesDmg || 0)}\`)`,
        coh.transfersKeptInsidePct != null ? `• تحويلات الخزينة داخل التحالف: **${coh.transfersKeptInsidePct}%** ($${fmtShort(coh.transfersInside || 0)})` : "",
        `• الموارد الاستراتيجية: **${myRes ? `${myRes.totalLevels}/18` : "0/18"}** (${myRes?.totalCopies || 0} نسخة)`,
        topCarriers ? `• أبرز الداعمين (يعطي أكثر مما يأخذ): ${topCarriers}` : "",
        `• نطاق الرصد: ${d.sample?.battlesScanned || 0} معركة حديثة`,
        `🔗 موقع العراق (7ayawi)`,
      ].filter(Boolean).join("\n");
      copyText(txt, "تم نسخ ملخص استخبارات التحالف لديسكورد!");
    });
    root.querySelectorAll("[data-sko-iview]").forEach((b) => {
      b.addEventListener("click", () => { sko.intelView = b.dataset.skoIview; sko.cfg.rerender(); });
    });
    root.querySelectorAll("[data-sko-rsort]").forEach((b) => {
      b.addEventListener("click", () => { sko.intelResSort = b.dataset.skoRsort; sko.cfg.rerender(); });
    });
  }

  window.SkoPack = {
    configure(c) {
      sko.cfg = { ...sko.cfg, ...c };
      mountMoreMenu();
    },
    renderMppSection,
    renderAllianceIntelSection,
    renderPartiesSection,
    renderFirepowerBar,
    openReportPackagerModal,
    bindDynamic,
    mountMoreMenu,
  };

  if (document.readyState !== "loading") mountMoreMenu();
  else document.addEventListener("DOMContentLoaded", mountMoreMenu);
})();
