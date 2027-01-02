/* Weekly Coalition War Report Studio (التقرير الحربي الأسبوعي)
 * Exclusive to authorized publishers (same verification as Mojaz / Media Hub).
 * - Rolling 7-day accumulator (8-day safety buffer) synced with server + localStorage.
 * - Dual language: Arabic (RTL) + English (LTR) switching BOTH article & Canvas posters.
 * - 2 Museum-Grade 1600x960 JPEG Canvas posters (Honor Roll dark + Weekly Harvest cream).
 * - Accurate WarEra Mention Engine based on verified Himegimi guides:
 *   * Players:    :/user/{id}   (NO @, NO trailing space/Enter; save as draft & refresh!)
 *   * Companies:  :/company/{id}
 *   * MUs:        @mu:{id}
 *   * Countries:  @country:{id}
 *   * Regions:    @region:{id}
 *   * Battles:    @battle:{id}
 *   * Parties:    @party:{id}
 *   * Alliances:  @ally:{id}
 *   * Articles:   @article:{id}
 */
(function () {
  "use strict";

  const ARCHIVE_KEY = "weekly_war_archive_v1";
  const POOL_KEY = "weekly_war_pool_v1";
  const BASELINE_KEY = "weekly_war_baselines_v1";
  const PREFS_KEY = "weekly_war_prefs_v6";
  const EIGHT_DAYS_MS = 8 * 86400 * 1000;
  const WARERA_MAX_KB = 2048;

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const lri = (s) => `\u2066${String(s)}\u2069`;
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(2) + "k";
    return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  };
  const flagUrl = (code) => `https://flagcdn.com/w80/${String(code || "iq").toLowerCase()}.png`;
  const proxyImg = (url) => `/api/img-proxy?url=${encodeURIComponent(url)}`;

  const WARERA_COLORS = [
    "#E6EDF3", "#FAF6EE", "#E87A82", "#E3A07A", "#D8B86A",
    "#9EC27D", "#6EC294", "#6CC2D6", "#9B8AE6",
  ];
  const FONT_SIZES = [
    ["0.85em", "Small (0.85em)"],
    ["1em", "Normal (1em)"],
    ["1.15em", "Medium (1.15em)"],
    ["1.35em", "Large (1.35em)"],
    ["1.6em", "X-Large (1.6em)"],
    ["1.875em", "Huge (1.875em)"],
  ];

  const MENTION_MODES = [
    ["hybrid_live", "منشن حي (@country / @mu) + أسماء الأبطال الواضحة (الأفضل)"],
    ["article_user_colon", "تجريبي: :/user/ID في سطر مستقل بدون تنسيق"],
    ["names", "أسماء واضحة فقط (بدون أي منشن)"],
    ["native", "وسم WarEra الأصلي (data-content-link)"],
    ["link", "روابط قابلة للنقر (app.warera.io)"],
    ["id", "الاسم مع المعرّف (@ID)"],
    ["url", "الاسم مع الرابط الكامل"],
  ];

  const THEMES = {
    gold: {
      id: "gold", label: "الذهبي الملكي", swatch: "#D8B86A",
      head: "#D8B86A", win: "#6EC294", loss: "#E87A82", accent: "#D8B86A", meta: "#6CC2D6", hero: "#FAF6EE", body: "#E6EDF3", muted: "#9BA8B4",
    },
    crimson: {
      id: "crimson", label: "الياقوتي العسكري", swatch: "#E87A82",
      head: "#E87A82", win: "#D8B86A", loss: "#E3A07A", accent: "#E87A82", meta: "#6CC2D6", hero: "#FAF6EE", body: "#E6EDF3", muted: "#9BA8B4",
    },
    emerald: {
      id: "emerald", label: "الزمردي الدبلوماسي", swatch: "#6EC294",
      head: "#6EC294", win: "#D8B86A", loss: "#E87A82", accent: "#6EC294", meta: "#6CC2D6", hero: "#FAF6EE", body: "#E6EDF3", muted: "#9BA8B4",
    },
    cyan: {
      id: "cyan", label: "الفيروزي الاستخباري", swatch: "#6CC2D6",
      head: "#6CC2D6", win: "#9EC27D", loss: "#E87A82", accent: "#6CC2D6", meta: "#9B8AE6", hero: "#FAF6EE", body: "#E6EDF3", muted: "#9BA8B4",
    },
    bronze: {
      id: "bronze", label: "النحاسي الأرشيفي", swatch: "#E3A07A",
      head: "#E3A07A", win: "#9EC27D", loss: "#E87A82", accent: "#D8B86A", meta: "#6CC2D6", hero: "#FAF6EE", body: "#E6EDF3", muted: "#9BA8B4",
    },
    violet: {
      id: "violet", label: "البنفسجي القيادي", swatch: "#9B8AE6",
      head: "#9B8AE6", win: "#6EC294", loss: "#E87A82", accent: "#D8B86A", meta: "#6CC2D6", hero: "#FAF6EE", body: "#E6EDF3", muted: "#9BA8B4",
    },
  };
  const THEME_KEYS = Object.keys(THEMES);

  const LAYOUT_STYLES = [
    ["editorial", "صحفي أنيق (◆)"],
    ["tactical", "بطاقات عسكرية (⚔)"],
    ["chronicle", "مجلة فاخرة (✦)"],
  ];

  const TEXT_SCALES = [
    ["normal", "عادي", { body: "1em", lead: "1.08em", h3: "1.28em", h2: "1.62em", kicker: "0.95em" }],
    ["large", "كبير (مريح)", { body: "1.1em", lead: "1.18em", h3: "1.38em", h2: "1.78em", kicker: "1.02em" }],
    ["xlarge", "ضخم", { body: "1.2em", lead: "1.28em", h3: "1.48em", h2: "1.9em", kicker: "1.08em" }],
  ];
  const getTheme = () => THEMES[wk.theme] || THEMES.gold;
  const getScale = () => (TEXT_SCALES.find(([k]) => k === wk.textScale) || TEXT_SCALES[1])[2];

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      /* ignore quota */
    }
  }

  const savedPrefs = loadJson(PREFS_KEY, {});

  const wk = {
    helpers: { rerender: () => {}, showToast: () => {} },
    token: "",
    session: null,
    authChecked: false,
    authMode: "code",
    authBusy: false,
    authErr: "",
    lang: savedPrefs.lang === "en" ? "en" : "ar",
    mentionMode: MENTION_MODES.some(([k]) => k === savedPrefs.mentionMode) ? savedPrefs.mentionMode : "hybrid_live",
    theme: THEMES[savedPrefs.theme] ? savedPrefs.theme : "gold",
    layoutStyle: LAYOUT_STYLES.some(([k]) => k === savedPrefs.layoutStyle) ? savedPrefs.layoutStyle : "editorial",
    textScale: TEXT_SCALES.some(([k]) => k === savedPrefs.textScale) ? savedPrefs.textScale : "large",
    includeCover: savedPrefs.includeCover !== false,
    includeHarvest: savedPrefs.includeHarvest !== false,
    includeHonor: savedPrefs.includeHonor !== false,
    includeShare: savedPrefs.includeShare !== false,
    includeBattles: savedPrefs.includeBattles !== false,
    includeAid: savedPrefs.includeAid !== false,
    includeSources: savedPrefs.includeSources !== false,
    sizeSaver: savedPrefs.sizeSaver !== false,
    compactText: savedPrefs.compactText === true,
    imgbbApiKey: typeof savedPrefs.imgbbApiKey === "string" ? savedPrefs.imgbbApiKey : "",
    issueNumber: Math.max(1, Number(savedPrefs.issueNumber || 1)),
    loading: false,
    uploading: false,
    error: "",
    data: null,
    htmlAr: "",
    htmlEn: "",
    editedAr: false,
    editedEn: false,
    posters: {
      cover: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
      honor: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
      harvest: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
      share: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
      battles: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
      aid: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
    },
    archive: loadJson(ARCHIVE_KEY, []),
    showMentionGuide: false,
  };

  function persistPrefs() {
    saveJson(PREFS_KEY, {
      lang: wk.lang,
      mentionMode: wk.mentionMode,
      theme: wk.theme,
      layoutStyle: wk.layoutStyle,
      textScale: wk.textScale,
      includeCover: wk.includeCover,
      includeHarvest: wk.includeHarvest,
      includeHonor: wk.includeHonor,
      includeShare: wk.includeShare,
      includeBattles: wk.includeBattles,
      includeAid: wk.includeAid,
      includeSources: wk.includeSources,
      sizeSaver: wk.sizeSaver,
      compactText: wk.compactText,
      imgbbApiKey: wk.imgbbApiKey,
      issueNumber: wk.issueNumber,
    });
  }

  function enabledPosterKinds() {
    const out = [];
    if (wk.includeCover) out.push("cover");
    if (wk.includeHarvest) out.push("harvest");
    if (wk.includeHonor) out.push("honor");
    if (wk.includeShare) out.push("share");
    if (wk.includeBattles) out.push("battles");
    if (wk.includeAid) out.push("aid");
    return out;
  }

  function toast(msg) {
    if (wk.helpers.showToast) wk.helpers.showToast(msg);
  }
  function rerender() {
    if (wk.helpers.rerender) wk.helpers.rerender();
  }

  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    const t = wk.token || window.MediaHub?.getToken?.() || "";
    if (t) h["Authorization"] = `Bearer ${t}`;
    return h;
  }

  async function copyRich(html, plain) {
    const cleanPlain = String(plain || "").replace(/[ \t\r\n]+$/, "");
    if (navigator.clipboard && window.ClipboardItem) {
      try {
        const item = new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([cleanPlain], { type: "text/plain" }),
        });
        await navigator.clipboard.write([item]);
        return true;
      } catch {
        /* fallback below */
      }
    }
    return copyText(cleanPlain);
  }

  async function copyText(str) {
    // CRITICAL: preserve exact ending with ZERO accidental trailing spaces/newlines
    const exact = String(str ?? "").replace(/[ \t\r\n]+$/, "");
    try {
      await navigator.clipboard.writeText(exact);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = exact;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }

  function formatArabicDateShort(iso) {
    try {
      const d = new Date((iso || "2027-01-01") + "T12:00:00Z");
      return new Intl.DateTimeFormat("ar-IQ", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(d);
    } catch {
      return iso || "";
    }
  }

  /* ===================== MENTION FORMATTER ===================== */
  function fmtEntityMention(kind, id, label, mode) {
    const safeLabel = esc(label);
    const cleanId = String(id || "").trim();
    if (!cleanId || mode === "names") {
      return `<span style="color:#FAF6EE;font-weight:700;">${safeLabel}</span>`;
    }
    if (mode === "hybrid_live") {
      // Proven live on WarEra articles via raw HTML copy:
      // - Country:  @country:ID (WORKS live)
      // - MU:       @mu:ID      (WORKS live)
      // - Alliance: @ally:ID
      // - Player:   clean bold name (avoids permanent empty dark-grey :/user/ID skeleton bars!)
      if (kind === "mu") return ` @mu:${esc(cleanId)}`;
      if (kind === "country") return ` @country:${esc(cleanId)}`;
      if (kind === "alliance") return ` @ally:${esc(cleanId)}`;
      return `<span style="color:#FAF6EE;font-weight:700;">${safeLabel}</span>`;
    }
    if (mode === "article_user_colon" || mode === "article_safe" || mode === "mobile_colon") {
      if (kind === "mu") return ` @mu:${esc(cleanId)}`;
      if (kind === "country") return ` @country:${esc(cleanId)}`;
      if (kind === "alliance") return ` @ally:${esc(cleanId)}`;
      if (kind === "company") return `:/company/${esc(cleanId)}`;
      return `:/user/${esc(cleanId)}`;
    }
    if (mode === "native") {
      const ct = kind === "user" ? "userMention" : kind;
      return `<span data-content-link="true" data-content-type="${ct}" data-content-id="${esc(cleanId)}" style="color:#6CC2D6;font-weight:700;">${safeLabel}</span>`;
    }
    if (mode === "link") {
      const url = `https://app.warera.io/${kind}/${encodeURIComponent(cleanId)}`;
      return `<a href="${url}" style="color:#6CC2D6;font-weight:700;text-decoration:none;">${safeLabel}</a>`;
    }
    if (mode === "id") {
      const tag = kind === "user" ? `@${cleanId}` : `@${kind}:${cleanId}`;
      return `<span style="color:#FAF6EE;font-weight:700;">${safeLabel}</span> <span style="color:#9BA8B4;">(${esc(tag)})</span>`;
    }
    if (mode === "url") {
      const url = `https://app.warera.io/${kind}/${encodeURIComponent(cleanId)}`;
      return `<span style="color:#FAF6EE;font-weight:700;">${safeLabel}</span> <span style="color:#6CC2D6;">${esc(url)}</span>`;
    }
    return `<span style="color:#FAF6EE;font-weight:700;">${safeLabel}</span>`;
  }

  /* ===================== ROLLING POOL MERGE ===================== */
  function mergeClientPool(serverEvents) {
    const cutoff = Date.now() - EIGHT_DAYS_MS;
    const localPool = loadJson(POOL_KEY, []);
    const map = new Map();
    for (const e of [...localPool, ...(Array.isArray(serverEvents) ? serverEvents : [])]) {
      if (e?.id && Number(e.ts || 0) >= cutoff) map.set(String(e.id), e);
    }
    const merged = [...map.values()].sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0)).slice(0, 400);
    saveJson(POOL_KEY, merged);
    return merged;
  }

  /* ===================== CLIENT SNAPSHOT FALLBACK FOR DELTAS ===================== */
  function mergeClientBaselines(json) {
    if (!json || typeof json !== "object") return json;
    const todayDate = String(json.weekEnd || new Date().toISOString().slice(0, 10));
    const snaps = loadJson(BASELINE_KEY, []);
    const list = Array.isArray(snaps) ? snaps.filter((s) => s?.snapDate) : [];
    const curSnap = {
      snapDate: todayDate,
      countries: (json.topCountries || []).map((c) => ({ id: c.id, rank: c.rank, value: Number(c.value || 0) })),
      mus: (json.topMus || []).map((m) => ({ id: m.id, rank: m.rank, value: Number(m.value || 0) })),
      fighters: (json.topFighters || []).map((f) => ({ id: f.id, rank: f.rank, value: Number(f.value || 0) })),
    };
    const nextList = [curSnap, ...list.filter((s) => s.snapDate !== todayDate)]
      .sort((a, b) => String(b.snapDate).localeCompare(String(a.snapDate)))
      .slice(0, 16);
    saveJson(BASELINE_KEY, nextList);

    if (json.hasBaseline) return json;
    const older = nextList.filter((s) => String(s.snapDate) < todayDate);
    if (!older.length) return json;
    const targetMs = new Date(`${todayDate}T12:00:00Z`).getTime() - 7 * 86400000;
    const base = older.reduce((best, s) => {
      const sd = Math.abs(new Date(`${s.snapDate}T12:00:00Z`).getTime() - targetMs);
      const bd = Math.abs(new Date(`${best.snapDate}T12:00:00Z`).getTime() - targetMs);
      return sd < bd ? s : best;
    }, older[0]);

    const applyLocal = (items, baseArr) => {
      const bMap = new Map((baseArr || []).map((b) => [String(b.id), b]));
      return (items || []).map((x) => {
        const prev = bMap.get(String(x.id));
        if (!prev) return { ...x, prevRank: null, rankDelta: null, dmgDelta: null, isNew: true };
        return {
          ...x,
          prevRank: prev.rank,
          rankDelta: prev.rank - x.rank,
          dmgDelta: Number(x.value || 0) - Number(prev.value || 0),
          isNew: false,
        };
      });
    };

    json.topCountries = applyLocal(json.topCountries, base.countries);
    json.topMus = applyLocal(json.topMus, base.mus);
    json.topFighters = applyLocal(json.topFighters, base.fighters);
    json.hasBaseline = true;
    json.baselineDate = base.snapDate;
    if (json.awards && Array.isArray(json.topFighters) && json.topFighters.length) {
      const star =
        [...json.topFighters].filter((f) => typeof f.rankDelta === "number" && f.rankDelta > 0).sort((a, b) => b.rankDelta - a.rankDelta)[0] ||
        json.topFighters.find((f) => f.isNew) ||
        null;
      if (star) {
        json.awards.risingStar = {
          name: star.username,
          sub: `${star.countryNameAr} · #${star.rank}`,
          rankDelta: star.rankDelta,
          isNew: star.isNew,
          value: star.value,
        };
      }
    }
    return json;
  }

  /* ===================== AUTH & DATA FETCH ===================== */
  async function checkAuth() {
    try {
      const res = await fetch("/api/media-auth", { headers: authHeaders(), credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      wk.authChecked = true;
      wk.session = json.authenticated ? json.session : null;
      if (!wk.session) wk.token = "";
      if (wk.session && !wk.data && !wk.loading) {
        loadArchiveServer();
        fetchWeeklyReport(false);
      } else {
        rerender();
      }
    } catch {
      wk.authChecked = true;
      rerender();
    }
  }

  async function submitAuth(payload) {
    wk.authBusy = true;
    wk.authErr = "";
    rerender();
    try {
      const res = await fetch("/api/media-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        wk.authErr = json.error || "فشل التحقق.";
        return;
      }
      wk.token = json.token || "";
      wk.session = json.session || null;
      toast(`أهلاً بك يا ${wk.session?.username || ""} ✓`);
      loadArchiveServer();
      await fetchWeeklyReport(false);
    } catch {
      wk.authErr = "تعذر الاتصال بالخادم.";
    } finally {
      wk.authBusy = false;
      rerender();
    }
  }

  async function fetchWeeklyReport(force) {
    wk.loading = true;
    wk.error = "";
    rerender();
    try {
      const res = await fetch(`/api/weekly/report${force ? "?refresh=1" : ""}`, {
        headers: authHeaders(),
        credentials: "same-origin",
        cache: "no-store",
      });
      if (res.status === 401) {
        wk.session = null;
        wk.token = "";
        wk.loading = false;
        rerender();
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        wk.error = json.error || "تعذر جلب التقرير الأسبوعي.";
        return;
      }
      const mergedPool = mergeClientPool(json.poolEvents);
      if (json.summary && mergedPool.length > (json.summary.eventsCount || 0)) {
        json.summary.eventsCount = mergedPool.length;
      }
      mergeClientBaselines(json);
      wk.data = json;
      wk.editedAr = false;
      wk.editedEn = false;
      wk.htmlAr = buildArticleHtml("ar");
      wk.htmlEn = buildArticleHtml("en");
      // Reset poster cache for fresh data
      wk.posters = {
        cover: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
        honor: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
        harvest: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
        share: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
        battles: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
        aid: { ar: { dataUrl: "", url: "", sizeKb: 0 }, en: { dataUrl: "", url: "", sizeKb: 0 } },
      };
      rerender();
      await renderPostersForLang(wk.lang);
      toast("تم تحديث الحصاد الأسبوعي وتصميم اللوحات الست ✓");
    } catch {
      wk.error = "تعذر الاتصال بخادم التقرير الأسبوعي.";
    } finally {
      wk.loading = false;
      rerender();
    }
  }

  async function loadArchiveServer() {
    try {
      const res = await fetch("/api/weekly/archive", { headers: authHeaders(), credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (Array.isArray(json.items) && json.items.length) {
        const map = new Map();
        for (const it of [...wk.archive, ...json.items]) {
          if (it?.id) map.set(it.id, it);
        }
        wk.archive = [...map.values()].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0, 24);
        saveJson(ARCHIVE_KEY, wk.archive);
        rerender();
      }
    } catch {
      /* localStorage archive remains available */
    }
  }

  /* ===================== ARTICLE BUILDER (AR + EN) ===================== */
  function buildArticleHtml(lang) {
    const d = wk.data;
    if (!d) return "";
    const isAr = lang === "ar";
    const mMode = wk.mentionMode;
    const isLiveTail = mMode === "hybrid_live" || mMode === "article_user_colon" || mMode === "article_safe" || mMode === "mobile_colon";
    const isUserPlainLine = mMode === "article_user_colon";
    const P = getTheme();
    const S = getScale();
    const layout = wk.layoutStyle || "editorial";
    const sum = d.summary || {};
    const topC = d.topCountries?.[0];
    const topMu = d.topMus?.[0];
    const topF = d.topFighters?.[0];

    const cName = (c) => (isAr ? c?.nameAr || c?.name || "—" : c?.name || c?.nameAr || "—");
    const posterCoverSlot = wk.includeCover ? `<p data-wk-slot="cover" style="text-align:center;">[[WK_POSTER_COVER]]</p>` : "";
    const posterHarvestSlot = wk.includeHarvest ? `<p data-wk-slot="harvest" style="text-align:center;">[[WK_POSTER_HARVEST]]</p>` : "";
    const posterHonorSlot = wk.includeHonor ? `<p data-wk-slot="honor" style="text-align:center;">[[WK_POSTER_HONOR]]</p>` : "";
    const posterShareSlot = wk.includeShare ? `<p data-wk-slot="share" style="text-align:center;">[[WK_POSTER_SHARE]]</p>` : "";
    const posterBattlesSlot = wk.includeBattles ? `<p data-wk-slot="battles" style="text-align:center;">[[WK_POSTER_BATTLES]]</p>` : "";
    const posterAidSlot = wk.includeAid ? `<p data-wk-slot="aid" style="text-align:center;">[[WK_POSTER_AID]]</p>` : "";
    const fightersList = wk.compactText ? (d.topFighters || []).slice(0, 5) : (d.topFighters || []);
    const battlesList = wk.compactText ? (d.topBattles || []).slice(0, 3) : (d.topBattles || []);

    // Layout-specific markers & dividers
    const bullet = layout === "tactical" ? "▪" : layout === "chronicle" ? "▸" : "▫️";
    const icons =
      layout === "tactical"
        ? { c: "◈", mu: "🛡", f: "🏅", aw: "🏆", bat: "⚔", aid: "💰", src: "📡" }
        : layout === "chronicle"
          ? { c: "✦", mu: "✦", f: "✦", aw: "✦", bat: "✦", aid: "✦", src: "✦" }
          : { c: "◆", mu: "◆", f: "◆", aw: "◆", bat: "◆", aid: "◆", src: "◆" };
    const divider =
      layout === "chronicle"
        ? `<p style="text-align:center;"><span style="color:${P.head};font-size:${S.body};">━━━━━━━━━━━━━━</span></p>`
        : `<hr>`;
    const rankBadge = (r) => (layout === "tactical" ? lri(`[#${r}]`) : lri(`#${r}`));

    // Strictly FLAT sibling <span> elements inside <p>/<h2> (TipTap native TextStyle schema — NO nested spans!).
    // Keeps @country:ID / @mu:ID / @ally:ID outside <span> with space boundaries.
    // Only h3 headings get <u> INSIDE <span><strong><u>...</u></strong></span> (per follower SCHNYIDER).
    const sp = (color, text, bold = false, size = "") =>
      `<span style="color:${color};${size ? `font-size:${size};` : ""}">${bold ? `<strong>${text}</strong>` : text}</span>`;

    const splitMentionsOut = (rawText, size, color) => {
      const src = String(rawText ?? "");
      if (!src) return "";
      const mRe = /(\s*@(?:country|mu|ally|region|battle|party|article):[a-zA-Z0-9_-]+\s*|\s*:\/(?:user|company)\/[a-zA-Z0-9_-]+\s*)/g;
      const parts = [];
      let last = 0;
      let mm;
      while ((mm = mRe.exec(src)) !== null) {
        if (mm.index > last) {
          const chunk = src.slice(last, mm.index);
          if (chunk) parts.push(`<span style="color:${color};font-size:${size};">${chunk}</span>`);
        }
        parts.push(` ${mm[0].trim()} `);
        last = mm.index + mm[0].length;
      }
      if (last < src.length) {
        const tail = src.slice(last);
        if (tail) parts.push(`<span style="color:${color};font-size:${size};">${tail}</span>`);
      }
      return parts.join("");
    };

    const flatSpans = (htmlStr, size, fallbackColor) => {
      const src = String(htmlStr ?? "");
      if (!src) return "";
      const out = [];
      const re = /<span\b[^>]*style=["']([^"']*)["'][^>]*>([\s\S]*?)<\/span>/gi;
      let last = 0;
      let m;
      while ((m = re.exec(src)) !== null) {
        if (m.index > last) {
          out.push(splitMentionsOut(src.slice(last, m.index), size, fallbackColor));
        }
        const styleStr = m[1] || "";
        const cMatch = styleStr.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
        const sMatch = styleStr.match(/(?:^|;)\s*font-size\s*:\s*([^;]+)/i);
        const bMatch = styleStr.match(/(?:^|;)\s*font-weight\s*:\s*(700|bold)/i);
        const c = (cMatch ? cMatch[1] : fallbackColor).trim();
        const sz = (sMatch ? sMatch[1] : size).trim();
        let body = m[2] || "";
        if (bMatch && !/^\s*<strong\b/i.test(body)) body = `<strong>${body}</strong>`;
        out.push(`<span style="color:${c};font-size:${sz};">${body}</span>`);
        last = m.index + m[0].length;
      }
      if (last < src.length) {
        out.push(splitMentionsOut(src.slice(last), size, fallbackColor));
      }
      return out.join("").replace(/ {2,}/g, " ");
    };

    const buildTail = (tailRaw, size, color) => {
      const t = String(tailRaw || "");
      if (!t) return "";
      if (/^\s*(?:@(?:country|mu|ally|region|battle|party|article):|:\/(?:user|company)\/)/.test(t)) {
        return ` ${t.trim()}`;
      }
      return flatSpans(t, size, color);
    };

    const pRtl = (inner, align = "right", size = S.body, color = P.body, tailRaw = "") => {
      const body = flatSpans(inner, size, color);
      const tail = buildTail(tailRaw, size, color);
      const joined = (body + tail).replace(/ +$/, "");
      return `<p dir="rtl" style="text-align:${align};">${joined}</p>`;
    };
    const pLtr = (inner, align = "left", size = S.body, color = P.body, tailRaw = "") => {
      const body = flatSpans(inner, size, color);
      const tail = buildTail(tailRaw, size, color);
      const joined = (body + tail).replace(/ +$/, "");
      return `<p dir="ltr" style="text-align:${align};">${joined}</p>`;
    };
    const h2Rtl = (inner) =>
      `<h2 dir="rtl" style="text-align:center;"><span style="color:${P.head};font-size:${S.h2};"><strong>${inner}</strong></span></h2>`;
    const h2Ltr = (inner) =>
      `<h2 dir="ltr" style="text-align:center;"><span style="color:${P.head};font-size:${S.h2};"><strong>${inner}</strong></span></h2>`;
    const h3Rtl = (icon, title) =>
      `<h3 dir="rtl" style="text-align:right;margin-top:14px;"><span style="color:${P.head};font-size:${S.h3};"><strong><u>${icon} ${title}</u></strong></span></h3>`;
    const h3Ltr = (icon, title) =>
      `<h3 dir="ltr" style="text-align:left;margin-top:14px;"><span style="color:${P.head};font-size:${S.h3};"><strong><u>${icon} ${title}</u></strong></span></h3>`;

    const useLiveEntityMentions = mMode === "hybrid_live" || isLiveTail;
    const mEntity = (kind, id, label, color = P.hero, bold = true) => {
      const cleanId = String(id || "").trim();
      if (cleanId && useLiveEntityMentions) {
        const tagKind = kind === "alliance" ? "ally" : kind;
        return ` @${tagKind}:${esc(cleanId)} `;
      }
      if (cleanId && mMode !== "names") {
        return fmtEntityMention(kind, cleanId, label, mMode);
      }
      return sp(color, esc(label || "—"), bold);
    };

    const fmtDeltaHtml = (item) => {
      if (!d.hasBaseline || !item) return "";
      if (item.isNew) return ` · ${sp(P.head, isAr ? "جديد" : "NEW", true)}`;
      const parts = [];
      if (typeof item.rankDelta === "number" && item.rankDelta > 0) {
        parts.push(sp(P.win, lri(`▲ +${item.rankDelta}`), true));
      } else if (typeof item.rankDelta === "number" && item.rankDelta < 0) {
        parts.push(sp(P.loss, lri(`▼ ${item.rankDelta}`), true));
      }
      if (typeof item.dmgDelta === "number" && item.dmgDelta > 0) {
        parts.push(sp(P.meta, lri(`+${fmtShort(item.dmgDelta)}`), false));
      }
      return parts.length ? ` (${parts.join(" · ")})` : "";
    };

    const aw = d.awards || {};
    const battles = d.topBattles || [];
    const totalB = Number(sum.wins || 0) + Number(sum.losses || 0);
    const winPct = totalB > 0 ? Math.round((Number(sum.wins || 0) / totalB) * 100) : 0;
    const allyTokAr = mEntity("alliance", d.allianceId, lri(d.allianceName || "P.A.S.T.A."), P.head, true);
    const allyTokEn = mEntity("alliance", d.allianceId, d.allianceName || "P.A.S.T.A.", P.head, true);

    const lines = [];
    if (isAr) {
      lines.push(
        pRtl(
          sp(P.head, `التقرير الحربي الأسبوعي للتحالف · ${lri(d.weekStart)} ← ${lri(d.weekEnd)} · العدد ${lri(wk.issueNumber)}`, true, S.kicker),
          "center",
          S.kicker,
          P.head,
        ),
      );
      lines.push(h2Rtl(`حصاد الأسبوع العسكري لأبطال العراق وتحالف ${lri(esc(d.allianceName))}`));
      lines.push(
        pRtl(
          `مرصود على مدار ${sp(P.accent, `${lri(sum.daysTracked || 1)} أيام`, true)} · ${sp(P.win, `${lri(sum.wins || 0)} انتصار`, true)} مقابل ${sp(P.loss, `${lri(sum.losses || 0)} خسارة`, true)} (${lri(`${winPct}%`)}) · استنزاف العدو ${sp(P.accent, `${lri(fmtShort(sum.enemyDrainTotal || 0))} عملة`, true)}`,
          "center",
          S.body,
        ),
      );

      if (posterCoverSlot) lines.push(posterCoverSlot);

      const baselineNoteAr = d.hasBaseline && d.baselineDate ? ` · مقارنة مرجعية مع ${lri(d.baselineDate)}` : "";
      const summaryInner = `${sp(P.head, "ملخص الحصاد الأسبوعي:", true)} تحالف ${allyTokAr} · الدولة المتصدرة ${mEntity("country", topC?.id, cName(topC))} (${sp(P.win, lri(fmtShort(topC?.value || 0)), true)}) · أقوى وحدة عسكرية ${mEntity("mu", topMu?.id, topMu?.name || "—")} (${sp(P.win, lri(fmtShort(topMu?.value || 0)), true)}) · نجم الأسبوع ${sp(P.hero, lri(esc(topF?.username || "—")), true)} (${sp(P.accent, lri(fmtShort(topF?.value || 0)), true)})${baselineNoteAr}.`;
      if (layout === "editorial") {
        lines.push(`<blockquote>${pRtl(summaryInner, "right", S.lead)}</blockquote>`);
      } else if (layout === "chronicle") {
        lines.push(pRtl(`❝ ${summaryInner} ❞`, "center", S.lead));
      } else {
        lines.push(pRtl(summaryInner, "right", S.lead));
      }

      lines.push(divider);
      lines.push(h3Rtl(icons.c, `أفضل ${lri(5)} دول بالدمج في التحالف`));
      for (const c of d.topCountries || []) {
        const rankTxt = c.globalRank ? ` (عالمياً ${lri("#" + c.globalRank)})` : "";
        const dlt = fmtDeltaHtml(c);
        const cLabel = fmtEntityMention("country", c.id, cName(c), mMode);
        lines.push(
          isLiveTail
            ? pRtl(`${bullet} ${sp(P.accent, rankBadge(c.rank), true)} · ضرر أسبوعي ${sp(P.win, lri(fmtShort(c.value)), true)}${rankTxt}${dlt} — `, "right", S.body, P.body, cLabel)
            : pRtl(`${bullet} ${sp(P.accent, rankBadge(c.rank), true)} · ضرر أسبوعي ${sp(P.win, lri(fmtShort(c.value)), true)}${rankTxt}${dlt} — ${cLabel}`, "right", S.body),
        );
      }
      if (posterHarvestSlot) lines.push(posterHarvestSlot);

      lines.push(h3Rtl(icons.mu, `أفضل ${lri(5)} وحدات عسكرية (${lri("MU")}) في التحالف`));
      for (const m of d.topMus || []) {
        const dlt = fmtDeltaHtml(m);
        const mLabel = fmtEntityMention("mu", m.id, m.name, mMode);
        lines.push(
          isLiveTail
            ? pRtl(`${bullet} ${sp(P.accent, rankBadge(m.rank), true)} · ضرر ${sp(P.win, lri(fmtShort(m.value)), true)} (${esc(m.countryNameAr)} · ${lri(m.memberCount)} عضو)${dlt} — `, "right", S.body, P.body, mLabel)
            : pRtl(`${bullet} ${sp(P.accent, rankBadge(m.rank), true)} · ضرر ${sp(P.win, lri(fmtShort(m.value)), true)} (${esc(m.countryNameAr)} · ${lri(m.memberCount)} عضو)${dlt} — ${mLabel}`, "right", S.body),
        );
      }

      lines.push(h3Rtl(icons.f, `قائمة الشرف: أفضل ${lri(fightersList.length || 10)} مقاتلين بالدمج`));
      for (const f of fightersList) {
        const fcText = esc(f.countryNameAr);
        const muText = f.muName ? ` · ${lri(esc(f.muName))}` : "";
        const meta = `${fcText}${muText}`;
        const dlt = fmtDeltaHtml(f);
        if (isUserPlainLine) {
          lines.push(
            pRtl(`${bullet} ${sp(P.accent, rankBadge(f.rank), true)} · ${sp(P.hero, lri(esc(f.username)), true)} · دمج ${sp(P.win, lri(fmtShort(f.value)), true)} (${meta})${dlt}`, "right", S.body),
          );
          if (f.id) lines.push(`<p>:/user/${esc(String(f.id).trim())}</p>`);
        } else if (mMode === "hybrid_live") {
          lines.push(
            pRtl(`${bullet} ${sp(P.accent, rankBadge(f.rank), true)} · ${sp(P.hero, lri(esc(f.username)), true)} · دمج ${sp(P.win, lri(fmtShort(f.value)), true)} (${meta})${dlt}`, "right", S.body),
          );
        } else {
          const fLabel = fmtEntityMention("user", f.id, f.username, mMode);
          lines.push(
            pRtl(`${bullet} ${sp(P.accent, rankBadge(f.rank), true)} · دمج ${sp(P.win, lri(fmtShort(f.value)), true)} (${meta})${dlt} — ${fLabel}`, "right", S.body),
          );
        }
      }
      if (posterHonorSlot) lines.push(posterHonorSlot);

      lines.push(h3Rtl(icons.aw, "جوائز الأسبوع وشهادات التقدير"));
      if (aw.mvp) {
        lines.push(
          pRtl(`${bullet} ${sp(P.head, "بطل التحالف (MVP):", true)} ${sp(P.hero, lri(esc(aw.mvp.name)), true)} — ${sp(P.win, `${lri(fmtShort(aw.mvp.value))} دمج`, true)} (${esc(aw.mvp.sub)})`, "right", S.body),
        );
      }
      if (aw.cohesiveMu) {
        lines.push(
          pRtl(`${bullet} ${sp(P.head, "أقوى وحدة متماسكة (معدل الفرد):", true)} ${mEntity("mu", aw.cohesiveMu.id, aw.cohesiveMu.name)} — متوسط ${sp(P.win, `${lri(fmtShort(aw.cohesiveMu.avgPerMember))} / فرد`, true)} (إجمالي ${lri(fmtShort(aw.cohesiveMu.value))})`, "right", S.body),
        );
      }
      if (aw.risingStar) {
        const starNote = typeof aw.risingStar.rankDelta === "number" && aw.risingStar.rankDelta > 0
          ? `تقدّم ${lri("+" + aw.risingStar.rankDelta)} مراكز`
          : aw.risingStar.isNew
            ? "دخول جديد لقائمة النخبة"
            : esc(aw.risingStar.sub || "");
        lines.push(
          pRtl(`${bullet} ${sp(P.head, "النجم الصاعد:", true)} ${sp(P.hero, lri(esc(aw.risingStar.name)), true)} — ${sp(P.meta, starNote, true)} (${sp(P.accent, lri(fmtShort(aw.risingStar.value)), true)})`, "right", S.body),
        );
      }
      if (aw.shieldOrSpear) {
        const awCountry = mEntity("country", aw.shieldOrSpear.id, aw.shieldOrSpear.name);
        if (aw.shieldOrSpear.kind === "aid") {
          lines.push(
            pRtl(`${bullet} ${sp(P.head, "درع التكافل المالي:", true)} ${awCountry} — دعم ${sp(P.accent, `${lri(fmtShort(aw.shieldOrSpear.value))} عملة`, true)} (${lri(aw.shieldOrSpear.count)} تحويل)`, "right", S.body),
          );
        } else {
          lines.push(
            pRtl(`${bullet} ${sp(P.head, "رأس حربة الجبهات:", true)} ${awCountry} — ${sp(P.win, `${lri(aw.shieldOrSpear.value)} انتصار حاسم`, true)}`, "right", S.body),
          );
        }
      }

      if (posterShareSlot) lines.push(posterShareSlot);

      lines.push(h3Rtl(icons.bat, "أبرز معارك الأسبوع وحصيلة الاستنزاف"));
      if (!battlesList.length) {
        lines.push(pRtl(sp(P.muted, "لم تُحسم معارك مباشرة للتحالف ضد أطراف خارجية خلال نافذة الأيام السبعة المرصودة."), "right", S.body));
      } else {
        for (const b of battlesList) {
          const outcome = b.allyWon ? sp(P.win, "انتصار", true) : sp(P.loss, "خسارة", true);
          const reg = b.regionName ? ` · إقليم ${sp(P.meta, lri(esc(b.regionName)), true)}` : "";
          const allySide = mEntity("country", b.allyCountry?.id, b.allyCountry?.nameAr || b.allyCountry?.name || "—");
          const enemySide = mEntity("country", b.enemyCountry?.id, b.enemyCountry?.nameAr || b.enemyCountry?.name || "—", P.body, false);
          const drainTxt = b.enemyDrain > 0 ? ` · استنزاف العدو ${sp(P.accent, `${lri(fmtShort(b.enemyDrain))} عملة`, true)}` : "";
          const dmgTxt = b.totalDmg > 0 ? ` · حجم القتال ${lri(fmtShort(b.totalDmg))}` : "";
          lines.push(
            pRtl(`${bullet} ${outcome}${reg}: ${allySide} أمام ${enemySide}${drainTxt}${dmgTxt}`, "right", S.body),
          );
        }
      }
      if (posterBattlesSlot) lines.push(posterBattlesSlot);

      lines.push(h3Rtl(icons.aid, `أكثر ${lri(3)} دول بالتحالف دعماً للخارج`));
      if (!(d.topSenders || []).length) {
        lines.push(pRtl(sp(P.muted, "لم تُسجّل تحويلات خارجية مرصودة خلال نافذة الأيام السبعة — تركزت الموارد للدفاع الذاتي."), "right", S.body));
      } else {
        for (const s of d.topSenders) {
          const sLabel = fmtEntityMention("country", s.id, s.nameAr, mMode);
          const recTxt = (s.topRecipients || [])
            .map((r) => `${esc(r.nameAr)} (${lri(fmtShort(r.amount))})`)
            .join("، ");
          lines.push(
            isLiveTail
              ? pRtl(`${bullet} ${sp(P.accent, rankBadge(s.rank), true)} · دعم ${sp(P.accent, `${lri(fmtShort(s.total))} عملة`, true)} (${lri(s.count)} عملية${recTxt ? ` · أبرز المستلمين: ${recTxt}` : ""}) — `, "right", S.body, P.body, sLabel)
              : pRtl(`${bullet} ${sp(P.accent, rankBadge(s.rank), true)} · دعم ${sp(P.accent, `${lri(fmtShort(s.total))} عملة`, true)} (${lri(s.count)} عملية${recTxt ? ` · أبرز المستلمين: ${recTxt}` : ""}) — ${sLabel}`, "right", S.body),
          );
        }
      }
      if (posterAidSlot) lines.push(posterAidSlot);

      if (wk.includeSources) {
        lines.push(
          pRtl(
            `${sp(P.muted, "المصادر:", true)} ${sp(P.meta, lri("warera.tools/sim"), false)} · ${sp(P.meta, lri("intel.warera.wiki"), false)} · ${sp(P.head, "موجز العراق", true)} ${allyTokAr}`,
            "center",
            S.kicker,
            P.muted,
          ),
        );
      }
    } else {
      lines.push(
        pLtr(sp(P.head, `COALITION WEEKLY MILITARY REPORT · ${d.weekStart} → ${d.weekEnd} · ISSUE #${wk.issueNumber}`, true, S.kicker), "center", S.kicker, P.head),
      );
      lines.push(h2Ltr(`Iraq &amp; ${esc(d.allianceName)} Weekly War Roundup`));
      lines.push(
        pLtr(
          `${sum.daysTracked || 1} days tracked · ${sp(P.win, `${sum.wins || 0} Wins`, true)} vs ${sp(P.loss, `${sum.losses || 0} Losses`, true)} (${winPct}%) · Enemy Drain: ${sp(P.accent, fmtShort(sum.enemyDrainTotal || 0), true)}`,
          "center",
          S.body,
        ),
      );

      if (posterCoverSlot) lines.push(posterCoverSlot);

      const baselineNoteEn = d.hasBaseline && d.baselineDate ? ` · Compared vs ${d.baselineDate}` : "";
      const enSum = `${sp(P.head, "Weekly Snapshot:", true)} Coalition ${allyTokEn} · Top Country: ${mEntity("country", topC?.id, cName(topC))} (${sp(P.win, fmtShort(topC?.value || 0), true)}) · Top MU: ${mEntity("mu", topMu?.id, topMu?.name || "—")} (${sp(P.win, fmtShort(topMu?.value || 0), true)}) · MVP: ${sp(P.hero, esc(topF?.username || "—"), true)} (${sp(P.accent, fmtShort(topF?.value || 0), true)})${baselineNoteEn}.`;
      if (layout === "editorial") {
        lines.push(`<blockquote>${pLtr(enSum, "left", S.lead)}</blockquote>`);
      } else if (layout === "chronicle") {
        lines.push(pLtr(`❝ ${enSum} ❞`, "center", S.lead));
      } else {
        lines.push(pLtr(enSum, "left", S.lead));
      }

      lines.push(divider);
      lines.push(h3Ltr(icons.c, "Top 5 Alliance Countries by Weekly Damage"));
      for (const c of d.topCountries || []) {
        const rankTxt = c.globalRank ? ` (World #${c.globalRank})` : "";
        const dlt = fmtDeltaHtml(c);
        const cLabel = fmtEntityMention("country", c.id, cName(c), mMode);
        lines.push(
          pLtr(`${bullet} ${sp(P.accent, rankBadge(c.rank), true)} · Weekly Damage ${sp(P.win, fmtShort(c.value), true)}${esc(rankTxt)}${dlt} —${isLiveTail ? "" : " "}`, "left", S.body, P.body, cLabel),
        );
      }
      if (posterHarvestSlot) lines.push(posterHarvestSlot);

      lines.push(h3Ltr(icons.mu, "Top 5 Alliance Military Units (MU)"));
      for (const m of d.topMus || []) {
        const dlt = fmtDeltaHtml(m);
        const mLabel = fmtEntityMention("mu", m.id, m.name, mMode);
        lines.push(
          pLtr(`${bullet} ${sp(P.accent, rankBadge(m.rank), true)} · ${sp(P.win, `${fmtShort(m.value)} dmg`, true)} (${esc(m.countryName)} · ${m.memberCount} members)${dlt} —${isLiveTail ? "" : " "}`, "left", S.body, P.body, mLabel),
        );
      }

      lines.push(h3Ltr(icons.f, `Hall of Honor: Top ${fightersList.length || 10} Coalition Damage Dealers`));
      for (const f of fightersList) {
        const meta = `${esc(f.countryName)}${f.muName ? ` · ${esc(f.muName)}` : ""}`;
        const dlt = fmtDeltaHtml(f);
        const fLabel = fmtEntityMention("user", f.id, f.username, mMode);
        if (isUserPlainLine) {
          lines.push(
            pLtr(`${bullet} ${sp(P.accent, rankBadge(f.rank), true)} · ${sp(P.hero, esc(f.username), true)} · ${sp(P.win, `${fmtShort(f.value)} dmg`, true)} (${meta})${dlt}`, "left", S.body),
          );
          if (f.id) lines.push(`<p>:/user/${esc(String(f.id).trim())}</p>`);
        } else if (mMode === "hybrid_live") {
          lines.push(
            pLtr(`${bullet} ${sp(P.accent, rankBadge(f.rank), true)} · ${sp(P.hero, esc(f.username), true)} · ${sp(P.win, `${fmtShort(f.value)} dmg`, true)} (${meta})${dlt}`, "left", S.body),
          );
        } else {
          lines.push(
            pLtr(`${bullet} ${sp(P.accent, rankBadge(f.rank), true)} · ${sp(P.win, `${fmtShort(f.value)} dmg`, true)} (${meta})${dlt} — ${fLabel}`, "left", S.body),
          );
        }
      }
      if (posterHonorSlot) lines.push(posterHonorSlot);

      lines.push(h3Ltr(icons.aw, "Weekly Coalition Awards"));
      if (aw.mvp) {
        lines.push(
          pLtr(`${bullet} ${sp(P.head, "Coalition MVP:", true)} ${sp(P.hero, esc(aw.mvp.name), true)} — ${sp(P.win, `${fmtShort(aw.mvp.value)} dmg`, true)} (${esc(aw.mvp.sub)})`, "left", S.body),
        );
      }
      if (aw.cohesiveMu) {
        lines.push(
          pLtr(`${bullet} ${sp(P.head, "Most Cohesive MU (Per Member):", true)} ${mEntity("mu", aw.cohesiveMu.id, aw.cohesiveMu.name)} — ${sp(P.win, `${fmtShort(aw.cohesiveMu.avgPerMember)} / member`, true)} (Total ${fmtShort(aw.cohesiveMu.value)})`, "left", S.body),
        );
      }
      if (aw.risingStar) {
        const starNoteEn = typeof aw.risingStar.rankDelta === "number" && aw.risingStar.rankDelta > 0
          ? `Climbed +${aw.risingStar.rankDelta} spots`
          : aw.risingStar.isNew
            ? "New Elite Top-10 Entry"
            : esc(aw.risingStar.sub || "");
        lines.push(
          pLtr(`${bullet} ${sp(P.head, "Rising Star:", true)} ${sp(P.hero, esc(aw.risingStar.name), true)} — ${sp(P.meta, starNoteEn, true)} (${sp(P.accent, fmtShort(aw.risingStar.value), true)})`, "left", S.body),
        );
      }
      if (aw.shieldOrSpear) {
        const awCountryEn = mEntity("country", aw.shieldOrSpear.id, aw.shieldOrSpear.nameEn || aw.shieldOrSpear.name);
        if (aw.shieldOrSpear.kind === "aid") {
          lines.push(
            pLtr(`${bullet} ${sp(P.head, "Shield of Solidarity:", true)} ${awCountryEn} — Sent ${sp(P.accent, fmtShort(aw.shieldOrSpear.value), true)} (${aw.shieldOrSpear.count} transfers)`, "left", S.body),
          );
        } else {
          lines.push(
            pLtr(`${bullet} ${sp(P.head, "Frontline Spearhead:", true)} ${awCountryEn} — ${sp(P.win, `${aw.shieldOrSpear.value} decisive wins`, true)}`, "left", S.body),
          );
        }
      }

      if (posterShareSlot) lines.push(posterShareSlot);

      lines.push(h3Ltr(icons.bat, "Top Decisive Coalition Battles & Drain"));
      if (!battlesList.length) {
        lines.push(pLtr(sp(P.muted, "No direct coalition-vs-external battles concluded during this 7-day rolling window."), "left", S.body));
      } else {
        for (const b of battlesList) {
          const outcome = b.allyWon ? sp(P.win, "WIN", true) : sp(P.loss, "LOSS", true);
          const reg = b.regionName ? ` · ${sp(P.meta, esc(b.regionName), true)}` : "";
          const allySideEn = mEntity("country", b.allyCountry?.id, b.allyCountry?.name || b.allyCountry?.nameAr || "—");
          const enemySideEn = mEntity("country", b.enemyCountry?.id, b.enemyCountry?.name || b.enemyCountry?.nameAr || "—", P.body, false);
          const drainTxt = b.enemyDrain > 0 ? ` · Enemy Drain ${sp(P.accent, fmtShort(b.enemyDrain), true)}` : "";
          const dmgTxt = b.totalDmg > 0 ? ` · Vol ${fmtShort(b.totalDmg)}` : "";
          lines.push(
            pLtr(`${bullet} ${outcome}${reg}: ${allySideEn} vs ${enemySideEn}${drainTxt}${dmgTxt}`, "left", S.body),
          );
        }
      }
      if (posterBattlesSlot) lines.push(posterBattlesSlot);

      lines.push(h3Ltr(icons.aid, "Financial Aid Evidence: Top 3 Outbound Senders"));
      if (!(d.topSenders || []).length) {
        lines.push(pLtr(sp(P.muted, "No outbound alliance transfers recorded during this 7-day rolling window — resources focused inward."), "left", S.body));
      } else {
        for (const s of d.topSenders) {
          const sLabel = fmtEntityMention("country", s.id, s.name, mMode);
          const recTxt = (s.topRecipients || [])
            .map((r) => `${esc(r.name)} (${fmtShort(r.amount)})`)
            .join(", ");
          lines.push(
            pLtr(`${bullet} ${sp(P.accent, rankBadge(s.rank), true)} · Sent ${sp(P.accent, fmtShort(s.total), true)} (${s.count} transfers${recTxt ? ` · Top: ${recTxt}` : ""}) —${isLiveTail ? "" : " "}`, "left", S.body, P.body, sLabel),
          );
        }
      }
      if (posterAidSlot) lines.push(posterAidSlot);

      if (wk.includeSources) {
        lines.push(
          pLtr(
            `${sp(P.muted, "Sources:", true)} ${sp(P.meta, "warera.tools/sim", false)} · ${sp(P.meta, "intel.warera.wiki", false)} · ${sp(P.head, "Mojaz Iraq", true)} ${allyTokEn}`,
            "center",
            S.kicker,
            P.muted,
          ),
        );
      }
    }
    return lines.join("");
  }

  /* ===================== CANVAS HELPERS ===================== */
  const imgCache = new Map();
  function loadImg(src) {
    if (!src) return Promise.resolve(null);
    if (imgCache.has(src)) return imgCache.get(src);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
    imgCache.set(src, p);
    return p;
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawCircleImage(ctx, img, cx, cy, r, fallbackText, bg = "#1c334b") {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.clip();
    if (img) {
      const ratio = Math.max((r * 2) / img.width, (r * 2) / img.height);
      const dw = img.width * ratio;
      const dh = img.height * ratio;
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      ctx.fillStyle = "#faf6ee";
      ctx.font = `800 ${Math.round(r * 0.72)}px Cairo, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(fallbackText || "?").slice(0, 2).toUpperCase(), cx, cy + 1);
    }
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(216,184,106,0.42)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  function drawFlag(ctx, img, x, y, w, h) {
    ctx.save();
    roundRect(ctx, x, y, w, h, 3);
    ctx.clip();
    if (img) ctx.drawImage(img, x, y, w, h);
    else {
      ctx.fillStyle = "#2b3a4a";
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
    ctx.save();
    roundRect(ctx, x, y, w, h, 3);
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  function drawCompass(ctx, cx, cy, r, ink = "#1b1d1c") {
    ctx.save();
    ctx.fillStyle = "#e6ddcb";
    ctx.strokeStyle = "rgba(27,29,28,0.25)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.8;
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const len = i % 2 === 0 ? r * 0.72 : r * 0.44;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
      ctx.stroke();
    }
    ctx.fillStyle = "#8b1e24";
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function exportCompressedJpeg(canvas) {
    const maxBinaryBytes = wk.sizeSaver ? 42 * 1024 : 95 * 1024;
    const encodeScaled = (targetW, startQ, minQ, stepQ) => {
      const targetH = Math.round((canvas.height * targetW) / canvas.width);
      const out = document.createElement("canvas");
      out.width = targetW;
      out.height = targetH;
      const octx = out.getContext("2d");
      octx.drawImage(canvas, 0, 0, targetW, targetH);
      let q = startQ;
      let dataUrl = out.toDataURL("image/jpeg", q);
      while (dataUrl.length * 0.75 > maxBinaryBytes && q > minQ) {
        q -= stepQ;
        dataUrl = out.toDataURL("image/jpeg", q);
      }
      return dataUrl;
    };
    let dataUrl = wk.sizeSaver
      ? encodeScaled(860, 0.72, 0.38, 0.06)
      : encodeScaled(1060, 0.82, 0.48, 0.07);
    if (wk.sizeSaver && dataUrl.length * 0.75 > 45 * 1024) {
      dataUrl = encodeScaled(720, 0.56, 0.32, 0.06);
    }
    return { dataUrl, sizeKb: Math.round((dataUrl.length * 0.75) / 1024) };
  }

  /* ===================== POSTER 1: WEEKLY HONOR ROLL (DARK OPS ROOM) ===================== */
  async function drawHonorPoster(lang) {
    const d = wk.data;
    if (!d) return;
    const isAr = lang === "ar";
    const W = 1600, H = 960;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Preload images in parallel
    const fighterImgs = await Promise.all(
      (d.topFighters || []).map((f) => loadImg(f.avatarUrl ? proxyImg(f.avatarUrl) : "")),
    );
    const fighterFlags = await Promise.all(
      (d.topFighters || []).map((f) => loadImg(proxyImg(flagUrl(f.countryCode)))),
    );
    const muImgs = await Promise.all(
      (d.topMus || []).map((m) => loadImg(m.avatarUrl ? proxyImg(m.avatarUrl) : "")),
    );
    const muFlags = await Promise.all(
      (d.topMus || []).map((m) => loadImg(proxyImg(flagUrl(m.countryCode)))),
    );

    // Background outer dark slate
    ctx.fillStyle = "#0b1219";
    ctx.fillRect(0, 0, W, H);
    // Subtle radial spotlight
    const grd = ctx.createRadialGradient(W * 0.5, H * 0.35, 80, W * 0.5, H * 0.5, 950);
    grd.addColorStop(0, "rgba(216,184,106,0.09)");
    grd.addColorStop(1, "rgba(11,18,25,0)");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, W, H);

    // Top archival paper masthead strip
    ctx.fillStyle = "#f3efe3";
    ctx.fillRect(0, 0, W, 118);
    ctx.fillStyle = "#8b1e24";
    ctx.fillRect(0, 118, W, 5);

    // Masthead Left / Right
    ctx.textBaseline = "middle";
    if (isAr) {
      drawCompass(ctx, W - 92, 59, 32);
      ctx.fillStyle = "#191c1b";
      ctx.textAlign = "right";
      ctx.font = "800 32px Amiri, Cairo, serif";
      ctx.fillText("موجز العراق", W - 142, 46);
      ctx.fillStyle = "#5c574b";
      ctx.font = "600 16px Cairo, sans-serif";
      ctx.fillText("الحقائق أولاً · نشرة WarEra الأسبوعية", W - 142, 78);

      ctx.textAlign = "center";
      ctx.fillStyle = "#191c1b";
      ctx.font = "800 22px Cairo, sans-serif";
      ctx.fillText(`العدد ${wk.issueNumber}`, W / 2, 48);
      ctx.fillStyle = "#6c6556";
      ctx.font = "600 15px Cairo, sans-serif";
      ctx.fillText(formatArabicDateShort(d.weekEnd), W / 2, 76);

      roundRect(ctx, 56, 36, 330, 46, 4);
      ctx.fillStyle = "#8b1e24";
      ctx.fill();
      ctx.fillStyle = "#faf6ee";
      ctx.font = "800 21px Cairo, sans-serif";
      ctx.fillText("لوحة الشرف الأسبوعية", 221, 59);
    } else {
      drawCompass(ctx, 92, 59, 32);
      ctx.fillStyle = "#191c1b";
      ctx.textAlign = "left";
      ctx.font = "800 32px Georgia, serif";
      ctx.fillText("Iraq Briefing", 142, 46);
      ctx.fillStyle = "#5c574b";
      ctx.font = "600 15px sans-serif";
      ctx.fillText("Facts First · WarEra Weekly Report", 142, 78);

      ctx.textAlign = "center";
      ctx.fillStyle = "#191c1b";
      ctx.font = "800 20px sans-serif";
      ctx.fillText(`ISSUE #${wk.issueNumber}`, W / 2, 48);
      ctx.fillStyle = "#6c6556";
      ctx.font = "600 15px sans-serif";
      ctx.fillText(d.weekEnd, W / 2, 76);

      roundRect(ctx, W - 386, 36, 330, 46, 4);
      ctx.fillStyle = "#8b1e24";
      ctx.fill();
      ctx.fillStyle = "#faf6ee";
      ctx.font = "800 18px sans-serif";
      ctx.fillText("WEEKLY HONOR ROLL", W - 221, 59);
    }

    // Masthead vertical rules
    ctx.strokeStyle = "rgba(25,28,27,0.22)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(460, 22); ctx.lineTo(460, 96);
    ctx.moveTo(W - 460, 22); ctx.lineTo(W - 460, 96);
    ctx.stroke();

    // Hero Headline
    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.textAlign = "center";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "900 48px Cairo, sans-serif" : "800 46px Georgia, serif";
    ctx.fillText(
      isAr ? "أبطال التحالف الأسبوعي: أفضل 10 مقاتلين و5 وحدات عسكرية" : "Alliance Weekly Champions: Top 10 Players & 5 MUs",
      W / 2,
      180,
    );
    ctx.fillStyle = "#a5b4c4";
    ctx.font = isAr ? "600 20px Cairo, sans-serif" : "italic 19px Georgia, serif";
    ctx.fillText(
      isAr
        ? `الحصاد التراكمي (${d.weekStart} إلى ${d.weekEnd}) · خاص بدول وأعضاء ${d.allianceName} فقط`
        : `Rolling 7-day report (${d.weekStart} to ${d.weekEnd}) · Exclusive to ${d.allianceName} members`,
      W / 2,
      224,
    );
    ctx.direction = "ltr";

    // Two Column Layout
    const leftX = 56;
    const rightX = 1044;
    const colY = 258;
    const colH = 632;

    // Fighters Box (Wider: 958px) & MU Box (500px) — mirrored for AR/EN
    const fBox = isAr ? { x: W - 56 - 958, w: 958 } : { x: leftX, w: 958 };
    const mBox = isAr ? { x: leftX, w: 500 } : { x: rightX, w: 500 };

    // Fighter Panel
    roundRect(ctx, fBox.x, colY, fBox.w, colH, 10);
    ctx.fillStyle = "#101a25";
    ctx.fill();
    ctx.strokeStyle = "rgba(216,184,106,0.32)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Fighter Header Bar
    roundRect(ctx, fBox.x, colY, fBox.w, 50, 10);
    ctx.fillStyle = "#8b1e24";
    ctx.fill();
    ctx.fillRect(fBox.x, colY + 30, fBox.w, 20);
    ctx.fillStyle = "#faf6ee";
    ctx.textAlign = "center";
    ctx.font = isAr ? "800 22px Cairo, sans-serif" : "800 20px sans-serif";
    ctx.fillText(
      isAr ? "أفضل 10 مقاتلين بالدمج الأسبوعي في التحالف" : "Top 10 Coalition Damage Dealers (Weekly)",
      fBox.x + fBox.w / 2,
      colY + 26,
    );

    const fighters = d.topFighters || [];
    const maxF = Math.max(1, ...fighters.map((x) => Number(x.value || 0)));
    fighters.forEach((f, i) => {
      const ry = colY + 62 + i * 56;
      const pct = Math.max(0.1, Number(f.value || 0) / maxF);

      roundRect(ctx, fBox.x + 14, ry, fBox.w - 28, 48, 6);
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.015)";
      ctx.fill();

      // Subtle progress bar fill
      roundRect(ctx, fBox.x + 14, ry, Math.round((fBox.w - 28) * pct * 0.58), 48, 6);
      ctx.fillStyle = i === 0 ? "rgba(216,184,106,0.16)" : "rgba(59,165,120,0.12)";
      ctx.fill();

      const rankColor = i === 0 ? "#d8b86a" : i === 1 ? "#cbd5e1" : i === 2 ? "#cd8a52" : "#253445";
      const rankInk = i <= 2 ? "#0d151d" : "#dce6f0";

      if (isAr) {
        roundRect(ctx, fBox.x + fBox.w - 72, ry + 7, 46, 34, 5);
        ctx.fillStyle = rankColor;
        ctx.fill();
        ctx.fillStyle = rankInk;
        ctx.font = "800 18px IBM Plex Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(`#${f.rank}`, fBox.x + fBox.w - 49, ry + 25);

        drawCircleImage(ctx, fighterImgs[i], fBox.x + fBox.w - 104, ry + 24, 18, f.username);
        drawFlag(ctx, fighterFlags[i], fBox.x + fBox.w - 166, ry + 13, 32, 22);

        ctx.direction = "rtl";
        ctx.textAlign = "right";
        ctx.fillStyle = "#faf6ee";
        ctx.font = "800 19px Cairo, sans-serif";
        ctx.fillText(`${f.username} (${f.countryNameAr}${f.muName ? ` · ${f.muName}` : ""})`, fBox.x + fBox.w - 180, ry + 25);
        ctx.direction = "ltr";

        ctx.textAlign = "left";
        ctx.fillStyle = i === 0 ? "#d8b86a" : "#6ec294";
        ctx.font = "800 20px IBM Plex Mono, monospace";
        ctx.fillText(fmtShort(f.value), fBox.x + 28, ry + 25);
      } else {
        roundRect(ctx, fBox.x + 26, ry + 7, 46, 34, 5);
        ctx.fillStyle = rankColor;
        ctx.fill();
        ctx.fillStyle = rankInk;
        ctx.font = "800 18px IBM Plex Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(`#${f.rank}`, fBox.x + 49, ry + 25);

        drawCircleImage(ctx, fighterImgs[i], fBox.x + 102, ry + 24, 18, f.username);
        drawFlag(ctx, fighterFlags[i], fBox.x + 132, ry + 13, 32, 22);

        ctx.textAlign = "left";
        ctx.fillStyle = "#faf6ee";
        ctx.font = "800 18px sans-serif";
        ctx.fillText(`${f.username} (${f.countryName}${f.muName ? ` · ${f.muName}` : ""})`, fBox.x + 178, ry + 25);

        ctx.textAlign = "right";
        ctx.fillStyle = i === 0 ? "#d8b86a" : "#6ec294";
        ctx.font = "800 20px IBM Plex Mono, monospace";
        ctx.fillText(fmtShort(f.value), fBox.x + fBox.w - 28, ry + 25);
      }
    });

    // MU Panel
    roundRect(ctx, mBox.x, colY, mBox.w, colH, 10);
    ctx.fillStyle = "#101a25";
    ctx.fill();
    ctx.strokeStyle = "rgba(108,194,214,0.32)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    roundRect(ctx, mBox.x, colY, mBox.w, 50, 10);
    ctx.fillStyle = "#163552";
    ctx.fill();
    ctx.fillRect(mBox.x, colY + 30, mBox.w, 20);
    ctx.fillStyle = "#d8b86a";
    ctx.textAlign = "center";
    ctx.font = isAr ? "800 22px Cairo, sans-serif" : "800 20px sans-serif";
    ctx.fillText(isAr ? "أفضل 5 وحدات عسكرية (MU)" : "Top 5 Military Units (MU)", mBox.x + mBox.w / 2, colY + 26);

    const mus = d.topMus || [];
    const maxM = Math.max(1, ...mus.map((x) => Number(x.value || 0)));
    mus.forEach((m, i) => {
      const ry = colY + 72 + i * 108;
      const pct = Math.max(0.14, Number(m.value || 0) / maxM);
      roundRect(ctx, mBox.x + 18, ry, mBox.w - 36, 94, 8);
      ctx.fillStyle = "rgba(255,255,255,0.03)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Bottom damage bar
      roundRect(ctx, mBox.x + 30, ry + 78, mBox.w - 60, 6, 3);
      ctx.fillStyle = "rgba(255,255,255,0.09)";
      ctx.fill();
      roundRect(ctx, mBox.x + 30, ry + 78, Math.round((mBox.w - 60) * pct), 6, 3);
      ctx.fillStyle = i === 0 ? "#d8b86a" : "#44b388";
      ctx.fill();

      if (isAr) {
        drawCircleImage(ctx, muImgs[i], mBox.x + mBox.w - 58, ry + 40, 26, m.name, "#142a40");
        drawFlag(ctx, muFlags[i], mBox.x + mBox.w - 118, ry + 44, 24, 16);
        ctx.direction = "rtl";
        ctx.textAlign = "right";
        ctx.fillStyle = "#faf6ee";
        ctx.font = "800 20px Cairo, sans-serif";
        ctx.fillText(`#${m.rank}  ${m.name}`, mBox.x + mBox.w - 94, ry + 26);
        ctx.fillStyle = "#9ab0c4";
        ctx.font = "600 15px Cairo, sans-serif";
        ctx.fillText(`${m.countryNameAr} · ${m.memberCount} عضو`, mBox.x + mBox.w - 126, ry + 53);
        ctx.direction = "ltr";

        ctx.textAlign = "left";
        ctx.fillStyle = i === 0 ? "#d8b86a" : "#6cc2d6";
        ctx.font = "800 23px IBM Plex Mono, monospace";
        ctx.fillText(fmtShort(m.value), mBox.x + 32, ry + 40);
      } else {
        drawCircleImage(ctx, muImgs[i], mBox.x + 58, ry + 40, 26, m.name, "#142a40");
        drawFlag(ctx, muFlags[i], mBox.x + 94, ry + 44, 24, 16);
        ctx.textAlign = "left";
        ctx.fillStyle = "#faf6ee";
        ctx.font = "800 19px sans-serif";
        ctx.fillText(`#${m.rank}  ${m.name}`, mBox.x + 94, ry + 25);
        ctx.fillStyle = "#9ab0c4";
        ctx.font = "600 14px sans-serif";
        ctx.fillText(`${m.countryName} · ${m.memberCount} members`, mBox.x + 126, ry + 52);

        ctx.textAlign = "right";
        ctx.fillStyle = i === 0 ? "#d8b86a" : "#6cc2d6";
        ctx.font = "800 23px IBM Plex Mono, monospace";
        ctx.fillText(fmtShort(m.value), mBox.x + mBox.w - 30, ry + 40);
      }
    });

    // Footer bar
    ctx.fillStyle = "#08111a";
    ctx.fillRect(0, 912, W, 48);
    ctx.fillStyle = "#d8b86a";
    ctx.fillRect(0, 912, W, 2);
    ctx.textAlign = isAr ? "right" : "left";
    ctx.font = isAr ? "700 16px Cairo, sans-serif" : "700 14px sans-serif";
    ctx.fillText(
      isAr ? "في هذا الملف  ·  أفضل 10 مقاتلين  ·  أفضل 5 وحدات MU  ·  حصاد التحالف فقط" : "IN THIS ISSUE  ·  Top 10 Players  ·  Top 5 MUs  ·  Alliance Exclusive",
      isAr ? W - 56 : 56,
      937,
    );
    ctx.fillStyle = "#9ab0c4";
    ctx.textAlign = isAr ? "left" : "right";
    ctx.font = "600 15px IBM Plex Mono, monospace";
    ctx.fillText(`${d.weekStart} → ${d.weekEnd}`, isAr ? 56 : W - 56, 937);

    const { dataUrl, sizeKb } = exportCompressedJpeg(canvas);
    wk.posters.honor[lang] = { dataUrl, url: wk.posters.honor[lang].url || "", sizeKb };
  }

  /* ===================== POSTER 2: WEEKLY HARVEST (ARCHIVAL CREAM BROADSHEET) ===================== */
  async function drawHarvestPoster(lang) {
    const d = wk.data;
    if (!d) return;
    const isAr = lang === "ar";
    const W = 1600, H = 960;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const cFlags = await Promise.all(
      (d.topCountries || []).map((c) => loadImg(proxyImg(flagUrl(c.code)))),
    );
    const sFlags = await Promise.all(
      (d.topSenders || []).map((s) => loadImg(proxyImg(flagUrl(s.code)))),
    );

    // Cream archival paper
    ctx.fillStyle = "#f3efe3";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(15,35,56,0.14)";
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, W - 48, H - 48);

    // Masthead
    ctx.textBaseline = "middle";
    if (isAr) {
      drawCompass(ctx, W - 96, 84, 34);
      ctx.fillStyle = "#14202b";
      ctx.textAlign = "right";
      ctx.font = "800 36px Amiri, Cairo, serif";
      ctx.fillText("موجز العراق", W - 148, 70);
      ctx.fillStyle = "#5c574b";
      ctx.font = "600 16px Cairo, sans-serif";
      ctx.fillText("الحقائق أولاً · نشرة WarEra الأسبوعية", W - 148, 102);

      ctx.textAlign = "center";
      ctx.fillStyle = "#14202b";
      ctx.font = "800 24px Cairo, sans-serif";
      ctx.fillText(`العدد ${wk.issueNumber}`, W / 2, 72);
      ctx.fillStyle = "#6c6556";
      ctx.font = "600 16px Cairo, sans-serif";
      ctx.fillText(formatArabicDateShort(d.weekEnd), W / 2, 102);

      roundRect(ctx, 56, 58, 348, 52, 4);
      ctx.fillStyle = "#0f2338";
      ctx.fill();
      ctx.fillStyle = "#faf6ee";
      ctx.font = "800 21px Cairo, sans-serif";
      ctx.fillText("الدول والدعم الأسبوعي", 230, 84);
    } else {
      drawCompass(ctx, 96, 84, 34);
      ctx.fillStyle = "#14202b";
      ctx.textAlign = "left";
      ctx.font = "800 34px Georgia, serif";
      ctx.fillText("Iraq Briefing", 148, 70);
      ctx.fillStyle = "#5c574b";
      ctx.font = "600 15px sans-serif";
      ctx.fillText("Facts First · WarEra Weekly Report", 148, 102);

      ctx.textAlign = "center";
      ctx.fillStyle = "#14202b";
      ctx.font = "800 21px sans-serif";
      ctx.fillText(`ISSUE #${wk.issueNumber}`, W / 2, 72);
      ctx.fillStyle = "#6c6556";
      ctx.font = "600 16px sans-serif";
      ctx.fillText(d.weekEnd, W / 2, 102);

      roundRect(ctx, W - 404, 58, 348, 52, 4);
      ctx.fillStyle = "#0f2338";
      ctx.fill();
      ctx.fillStyle = "#faf6ee";
      ctx.font = "800 18px sans-serif";
      ctx.fillText("COALITION & OUTBOUND AID", W - 230, 84);
    }

    ctx.strokeStyle = "rgba(15,35,56,0.22)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(56, 138); ctx.lineTo(W - 56, 138);
    ctx.moveTo(460, 48); ctx.lineTo(460, 120);
    ctx.moveTo(W - 460, 48); ctx.lineTo(W - 460, 120);
    ctx.stroke();

    // Big Headline
    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.textAlign = "center";
    ctx.fillStyle = "#14202b";
    ctx.font = isAr ? "900 54px Cairo, sans-serif" : "800 52px Georgia, serif";
    ctx.fillText(
      isAr ? "حصاد التحالف الأسبوعي: الدول بالدمج وأكبر الممولين للخارج" : "Coalition Weekly Harvest: Top Countries & Outbound Aid",
      W / 2,
      204,
    );
    ctx.fillStyle = "#5c574b";
    ctx.font = isAr ? "600 20px Cairo, sans-serif" : "italic 20px Georgia, serif";
    const s = d.summary || {};
    ctx.fillText(
      isAr
        ? `أيام التراكم: ${s.daysTracked || 1} يوم  |  ${s.wins || 0} انتصار مقابل ${s.losses || 0} خسارة  |  استنزاف العدو: ${fmtShort(s.enemyDrainTotal || 0)} عملة`
        : `Tracked: ${s.daysTracked || 1} days  |  ${s.wins || 0} Wins vs ${s.losses || 0} Losses  |  Enemy Drain: ${fmtShort(s.enemyDrainTotal || 0)}`,
      W / 2,
      254,
    );
    ctx.direction = "ltr";

    ctx.strokeStyle = "#8b1e24";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(120, 282); ctx.lineTo(W - 120, 282);
    ctx.stroke();

    // Columns (mirrored AR/EN)
    const cBox = isAr ? { x: 822, w: 722 } : { x: 56, w: 722 };
    const aBox = isAr ? { x: 56, w: 722 } : { x: 822, w: 722 };
    const colY = 308;

    // Top 5 Countries
    roundRect(ctx, cBox.x, colY, cBox.w, 46, 5);
    ctx.fillStyle = "#0e543a";
    ctx.fill();
    ctx.fillStyle = "#faf6ee";
    ctx.textAlign = "center";
    ctx.font = isAr ? "800 21px Cairo, sans-serif" : "800 19px sans-serif";
    ctx.fillText(isAr ? "أفضل 5 دول بالدمج الأسبوعي في التحالف" : "Top 5 Coalition Countries by Weekly Damage", cBox.x + cBox.w / 2, colY + 24);

    const countries = d.topCountries || [];
    const maxC = Math.max(1, ...countries.map((x) => Number(x.value || 0)));
    countries.forEach((c, i) => {
      const ry = colY + 62 + i * 96;
      const pct = Math.max(0.1, Number(c.value || 0) / maxC);
      roundRect(ctx, cBox.x, ry, cBox.w, 82, 6);
      ctx.fillStyle = "#fbf8f1";
      ctx.fill();
      ctx.strokeStyle = "rgba(15,35,56,0.12)";
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Bar
      roundRect(ctx, cBox.x + 14, ry + 66, cBox.w - 28, 8, 4);
      ctx.fillStyle = "#e6dfd0";
      ctx.fill();
      roundRect(ctx, cBox.x + 14, ry + 66, Math.round((cBox.w - 28) * pct), 8, 4);
      ctx.fillStyle = "#146c49";
      ctx.fill();

      if (isAr) {
        drawFlag(ctx, cFlags[i], cBox.x + cBox.w - 78, ry + 16, 54, 36);
        ctx.direction = "rtl";
        ctx.textAlign = "right";
        ctx.fillStyle = "#14202b";
        ctx.font = "800 23px Cairo, sans-serif";
        ctx.fillText(`#${c.rank}  ${c.nameAr}`, cBox.x + cBox.w - 94, ry + 26);
        ctx.fillStyle = "#6c6556";
        ctx.font = "600 15px Cairo, sans-serif";
        ctx.fillText(c.globalRank ? `الترتيب العالمي: #${c.globalRank}` : "ضمن التحالف", cBox.x + cBox.w - 94, ry + 51);
        ctx.direction = "ltr";

        ctx.textAlign = "left";
        ctx.fillStyle = "#0e543a";
        ctx.font = "800 26px IBM Plex Mono, monospace";
        ctx.fillText(fmtShort(c.value), cBox.x + 24, ry + 34);
      } else {
        drawFlag(ctx, cFlags[i], cBox.x + 20, ry + 16, 54, 36);
        ctx.textAlign = "left";
        ctx.fillStyle = "#14202b";
        ctx.font = "800 22px Georgia, serif";
        ctx.fillText(`#${c.rank}  ${c.name}`, cBox.x + 90, ry + 26);
        ctx.fillStyle = "#6c6556";
        ctx.font = "600 15px sans-serif";
        ctx.fillText(c.globalRank ? `World Rank: #${c.globalRank}` : "Coalition Member", cBox.x + 90, ry + 51);

        ctx.textAlign = "right";
        ctx.fillStyle = "#0e543a";
        ctx.font = "800 26px IBM Plex Mono, monospace";
        ctx.fillText(fmtShort(c.value), cBox.x + cBox.w - 24, ry + 34);
      }
    });

    // Top 3 Aid Senders + 7-Day Tally Dark Box
    roundRect(ctx, aBox.x, colY, aBox.w, 46, 5);
    ctx.fillStyle = "#8c6614";
    ctx.fill();
    ctx.fillStyle = "#faf6ee";
    ctx.textAlign = "center";
    ctx.font = isAr ? "800 21px Cairo, sans-serif" : "800 19px sans-serif";
    ctx.fillText(isAr ? "أكثر 3 دول حوّلت أموالاً خارج دولتها" : "Top 3 Outbound Financial Aid Senders", aBox.x + aBox.w / 2, colY + 24);

    const senders = d.topSenders || [];
    const maxS = Math.max(1, ...senders.map((x) => Number(x.total || 0)));
    if (!senders.length) {
      roundRect(ctx, aBox.x, colY + 62, aBox.w, 180, 6);
      ctx.fillStyle = "#fbf8f1";
      ctx.fill();
      ctx.fillStyle = "#6c6556";
      ctx.textAlign = "center";
      ctx.font = isAr ? "700 20px Cairo, sans-serif" : "700 18px sans-serif";
      ctx.fillText(isAr ? "لا توجد تحويلات خارجية مرصودة خلال الأيام السبعة" : "No outbound aid transfers recorded in window", aBox.x + aBox.w / 2, colY + 152);
    } else {
      senders.forEach((sn, i) => {
        const ry = colY + 62 + i * 96;
        const pct = Math.max(0.12, Number(sn.total || 0) / maxS);
        roundRect(ctx, aBox.x, ry, aBox.w, 82, 6);
        ctx.fillStyle = "#fbf8f1";
        ctx.fill();
        ctx.strokeStyle = "rgba(140,102,20,0.22)";
        ctx.lineWidth = 1.4;
        ctx.stroke();

        roundRect(ctx, aBox.x + 14, ry + 66, aBox.w - 28, 8, 4);
        ctx.fillStyle = "#e6dfd0";
        ctx.fill();
        roundRect(ctx, aBox.x + 14, ry + 66, Math.round((aBox.w - 28) * pct), 8, 4);
        ctx.fillStyle = "#b5851d";
        ctx.fill();

        const rec = (sn.topRecipients || [])
          .map((r) => `${isAr ? r.nameAr : r.name} (${fmtShort(r.amount)})`)
          .join(isAr ? "، " : ", ");

        if (isAr) {
          drawFlag(ctx, sFlags[i], aBox.x + aBox.w - 78, ry + 16, 54, 36);
          ctx.direction = "rtl";
          ctx.textAlign = "right";
          ctx.fillStyle = "#14202b";
          ctx.font = "800 23px Cairo, sans-serif";
          ctx.fillText(`#${sn.rank}  ${sn.nameAr}`, aBox.x + aBox.w - 94, ry + 26);
          ctx.fillStyle = "#6c6556";
          ctx.font = "600 14px Cairo, sans-serif";
          ctx.fillText(`${sn.count} تحويل${rec ? ` · أبرزها: ${rec}` : ""}`, aBox.x + aBox.w - 94, ry + 51);
          ctx.direction = "ltr";

          ctx.textAlign = "left";
          ctx.fillStyle = "#8c6614";
          ctx.font = "800 25px IBM Plex Mono, monospace";
          ctx.fillText(fmtShort(sn.total), aBox.x + 24, ry + 34);
        } else {
          drawFlag(ctx, sFlags[i], aBox.x + 20, ry + 16, 54, 36);
          ctx.textAlign = "left";
          ctx.fillStyle = "#14202b";
          ctx.font = "800 22px Georgia, serif";
          ctx.fillText(`#${sn.rank}  ${sn.name}`, aBox.x + 90, ry + 26);
          ctx.fillStyle = "#6c6556";
          ctx.font = "600 14px sans-serif";
          ctx.fillText(`${sn.count} transfers${rec ? ` · Top: ${rec}` : ""}`, aBox.x + 90, ry + 51);

          ctx.textAlign = "right";
          ctx.fillStyle = "#8c6614";
          ctx.font = "800 25px IBM Plex Mono, monospace";
          ctx.fillText(fmtShort(sn.total), aBox.x + aBox.w - 24, ry + 34);
        }
      });
    }

    // 7-Day Rolling Tally Navy Box
    const tY = colY + 368;
    roundRect(ctx, aBox.x, tY, aBox.w, 160, 8);
    ctx.fillStyle = "#0f2338";
    ctx.fill();
    ctx.strokeStyle = "#d8b86a";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#d8b86a";
    ctx.font = isAr ? "800 20px Cairo, sans-serif" : "800 18px sans-serif";
    ctx.fillText(
      isAr ? "محصلة الميدان الأسبوعية للتحالف (تراكمي 7 أيام)" : "Weekly Coalition Tally (7-Day Rolling)",
      aBox.x + aBox.w / 2,
      tY + 36,
    );

    ctx.strokeStyle = "rgba(216,184,106,0.3)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(aBox.x + 36, tY + 58); ctx.lineTo(aBox.x + aBox.w - 36, tY + 58);
    ctx.moveTo(aBox.x + aBox.w / 2, tY + 72); ctx.lineTo(aBox.x + aBox.w / 2, tY + 138);
    ctx.stroke();

    ctx.fillStyle = "#faf6ee";
    ctx.font = "800 34px IBM Plex Mono, monospace";
    ctx.fillText(`${s.wins || 0} W   /   ${s.losses || 0} L`, aBox.x + aBox.w * 0.25, tY + 98);
    ctx.fillStyle = "#9ab0c4";
    ctx.font = isAr ? "600 14px Cairo, sans-serif" : "600 13px sans-serif";
    ctx.fillText(isAr ? "انتصارات مقابل خسائر" : "Wins vs Losses", aBox.x + aBox.w * 0.25, tY + 130);

    ctx.fillStyle = "#d8b86a";
    ctx.font = "800 34px IBM Plex Mono, monospace";
    ctx.fillText(fmtShort(s.enemyDrainTotal || 0), aBox.x + aBox.w * 0.75, tY + 98);
    ctx.fillStyle = "#9ab0c4";
    ctx.font = isAr ? "600 14px Cairo, sans-serif" : "600 13px sans-serif";
    ctx.fillText(isAr ? "استنزاف العدو المالي" : "Enemy Bounty Drain", aBox.x + aBox.w * 0.75, tY + 130);

    // Footer bar
    ctx.fillStyle = "#0f2338";
    ctx.fillRect(0, 906, W, 54);
    ctx.fillStyle = "#d8b86a";
    ctx.fillRect(0, 906, W, 3);
    ctx.textAlign = isAr ? "right" : "left";
    ctx.font = isAr ? "700 16px Cairo, sans-serif" : "700 14px sans-serif";
    ctx.fillText(
      isAr ? "في هذا الملف  ·  أفضل 5 دول  ·  أكثر 3 ممولين  ·  حصاد 7 أيام" : "IN THIS ISSUE  ·  Top 5 Countries  ·  Top 3 Aid Senders  ·  7-Day Tally",
      isAr ? W - 56 : 56,
      934,
    );
    ctx.fillStyle = "#cbd5e1";
    ctx.textAlign = isAr ? "left" : "right";
    ctx.font = "600 15px IBM Plex Mono, monospace";
    ctx.fillText(`${d.weekStart} to ${d.weekEnd}`, isAr ? 56 : W - 56, 934);

    const { dataUrl, sizeKb } = exportCompressedJpeg(canvas);
    wk.posters.harvest[lang] = { dataUrl, url: wk.posters.harvest[lang].url || "", sizeKb };
  }

  /* ===================== POSTER 3 (NEW): EXECUTIVE COVER PODIUM ===================== */
  async function drawCoverPoster(lang) {
    const d = wk.data;
    if (!d) return;
    const isAr = lang === "ar";
    const P = getTheme();
    const W = 1600, H = 960;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const topC = d.topCountries?.[0];
    const topF = d.topFighters?.[0];
    const topMu = d.topMus?.[0];
    const sum = d.summary || {};
    const top5Dmg = (d.topCountries || []).reduce((acc, c) => acc + Number(c.value || 0), 0);

    const [cFlag, fImg, fFlag, muImg] = await Promise.all([
      loadImg(topC ? proxyImg(flagUrl(topC.code)) : ""),
      loadImg(topF?.avatarUrl ? proxyImg(topF.avatarUrl) : ""),
      loadImg(topF ? proxyImg(flagUrl(topF.countryCode)) : ""),
      loadImg(topMu?.avatarUrl ? proxyImg(topMu.avatarUrl) : ""),
    ]);

    // Deep atmospheric backdrop with theme spotlight
    ctx.fillStyle = "#081018";
    ctx.fillRect(0, 0, W, H);
    const rg = ctx.createRadialGradient(W / 2, 390, 90, W / 2, 420, 880);
    rg.addColorStop(0, `${P.head}33`);
    rg.addColorStop(0.55, "rgba(15,35,56,0.28)");
    rg.addColorStop(1, "rgba(8,16,24,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);

    // Subtle double border frame
    ctx.strokeStyle = `${P.head}55`;
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, W - 56, H - 56);
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    ctx.strokeRect(38, 38, W - 76, H - 76);

    // Top badge bar
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    roundRect(ctx, W / 2 - 220, 62, 440, 44, 22);
    ctx.fillStyle = "#122130";
    ctx.fill();
    ctx.strokeStyle = `${P.head}88`;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = P.head;
    ctx.font = isAr ? "800 18px Cairo, sans-serif" : "800 16px sans-serif";
    ctx.fillText(
      isAr ? `موجز العراق · العدد ${wk.issueNumber} · ${d.weekEnd}` : `IRAQ BRIEFING · ISSUE #${wk.issueNumber} · ${d.weekEnd}`,
      W / 2,
      85,
    );

    // Main Headline
    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "900 56px Cairo, sans-serif" : "800 52px Georgia, serif";
    ctx.fillText(
      isAr ? `قمة الأسبوع العسكرية · تحالف ${d.allianceName}` : `${d.allianceName} Weekly Command Cover`,
      W / 2,
      166,
    );
    ctx.fillStyle = "#9ab0c4";
    ctx.font = isAr ? "600 21px Cairo, sans-serif" : "italic 20px Georgia, serif";
    ctx.fillText(
      isAr ? `ملخص الأيام السبعة (${d.weekStart} ← ${d.weekEnd}) · أبطال الميدان والأرقام القياسية` : `7-day rolling summary (${d.weekStart} → ${d.weekEnd}) · Top performers & battle tally`,
      W / 2,
      216,
    );
    ctx.direction = "ltr";

    // Three Podium Cards (Top Country | MVP Fighter Center | Top MU)
    const drawPodiumCard = (x, y, w, h, title, mainName, metric, subTxt, isCenter = false) => {
      roundRect(ctx, x, y, w, h, 16);
      ctx.fillStyle = isCenter ? "#111f2e" : "#0d1824";
      ctx.fill();
      ctx.strokeStyle = isCenter ? P.head : "rgba(255,255,255,0.14)";
      ctx.lineWidth = isCenter ? 2.5 : 1.5;
      ctx.stroke();

      roundRect(ctx, x + 22, y + 20, w - 44, 34, 6);
      ctx.fillStyle = isCenter ? `${P.head}26` : "rgba(255,255,255,0.05)";
      ctx.fill();
      ctx.fillStyle = isCenter ? P.head : "#cbd5e1";
      ctx.textAlign = "center";
      ctx.font = isAr ? "800 17px Cairo, sans-serif" : "800 15px sans-serif";
      ctx.fillText(title, x + w / 2, y + 38);

      ctx.direction = isAr ? "rtl" : "ltr";
      ctx.fillStyle = "#faf6ee";
      ctx.font = isAr ? `900 ${isCenter ? 32 : 27}px Cairo, sans-serif` : `800 ${isCenter ? 30 : 25}px Georgia, serif`;
      ctx.fillText(mainName || "—", x + w / 2, y + h - 108);

      ctx.fillStyle = isCenter ? P.head : P.win;
      ctx.font = "800 32px IBM Plex Mono, monospace";
      ctx.fillText(metric, x + w / 2, y + h - 64);

      ctx.fillStyle = "#9ab0c4";
      ctx.font = isAr ? "600 16px Cairo, sans-serif" : "600 14px sans-serif";
      ctx.fillText(subTxt, x + w / 2, y + h - 28);
      ctx.direction = "ltr";
    };

    const cy = 282;
    // Left card: Top Country
    drawPodiumCard(
      76, cy + 32, 430, 358,
      isAr ? "الدولة المتصدرة" : "TOP COUNTRY",
      isAr ? topC?.nameAr || topC?.name : topC?.name,
      fmtShort(topC?.value || 0),
      isAr ? (topC?.globalRank ? `الترتيب العالمي #${topC.globalRank}` : "ضرر أسبوعي") : (topC?.globalRank ? `World Rank #${topC.globalRank}` : "Weekly Damage"),
    );
    drawFlag(ctx, cFlag, 76 + 215 - 64, cy + 124, 128, 84);

    // Center card: MVP Fighter (elevated)
    drawPodiumCard(
      556, cy, 488, 390,
      isAr ? "★ نجم الأسبوع الأول (MVP)" : "★ PLAYER OF THE WEEK (MVP)",
      topF?.username || "—",
      fmtShort(topF?.value || 0),
      `${isAr ? topF?.countryNameAr || "" : topF?.countryName || ""}${topF?.muName ? ` · ${topF.muName}` : ""}`,
      true,
    );
    drawCircleImage(ctx, fImg, W / 2, cy + 150, 72, topF?.username || "M", "#1a2f46");
    drawFlag(ctx, fFlag, W / 2 + 42, cy + 190, 40, 26);

    // Right card: Top MU
    drawPodiumCard(
      1094, cy + 32, 430, 358,
      isAr ? "أقوى وحدة عسكرية" : "TOP MILITARY UNIT",
      topMu?.name || "—",
      fmtShort(topMu?.value || 0),
      isAr ? `${topMu?.countryNameAr || ""} · ${topMu?.memberCount || 0} عضو` : `${topMu?.countryName || ""} · ${topMu?.memberCount || 0} members`,
    );
    drawCircleImage(ctx, muImg, 1094 + 215, cy + 166, 62, topMu?.name || "MU", "#172d44");

    // Bottom 4 KPI Ribbon
    const ky = 720;
    const kw = 342;
    const kpis = [
      [isAr ? "انتصارات / خسائر" : "WINS / LOSSES", `${sum.wins || 0} / ${sum.losses || 0}`, P.win],
      [isAr ? "استنزاف العدو" : "ENEMY DRAIN", fmtShort(sum.enemyDrainTotal || 0), P.head],
      [isAr ? "إجمالي ضرر أول 5 دول" : "TOP 5 COUNTRIES DMG", fmtShort(top5Dmg), P.meta],
      [isAr ? "أيام التراكم المرصودة" : "DAYS TRACKED", `${sum.daysTracked || 1} d`, "#faf6ee"],
    ];
    kpis.forEach(([lbl, val, col], idx) => {
      const kx = 76 + idx * (kw + 26);
      roundRect(ctx, kx, ky, kw, 134, 12);
      ctx.fillStyle = "#0f1c29";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.textAlign = "center";
      ctx.font = "800 40px IBM Plex Mono, monospace";
      ctx.fillText(val, kx + kw / 2, ky + 56);
      ctx.fillStyle = "#9ab0c4";
      ctx.font = isAr ? "700 17px Cairo, sans-serif" : "700 14px sans-serif";
      ctx.fillText(lbl, kx + kw / 2, ky + 100);
    });

    // Footer bar
    ctx.fillStyle = "#060c12";
    ctx.fillRect(0, 900, W, 60);
    ctx.fillStyle = P.head;
    ctx.fillRect(0, 900, W, 3);
    ctx.textAlign = isAr ? "right" : "left";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "700 16px Cairo, sans-serif" : "700 14px sans-serif";
    ctx.fillText(isAr ? "موجز العراق · التقرير الحربي الأسبوعي الخاص بالتحالف" : "Iraq Briefing · Exclusive Alliance Weekly Report", isAr ? W - 56 : 56, 930);
    ctx.textAlign = isAr ? "left" : "right";
    ctx.fillStyle = "#9ab0c4";
    ctx.font = "600 15px IBM Plex Mono, monospace";
    ctx.fillText(`${d.weekStart} → ${d.weekEnd}`, isAr ? 56 : W - 56, 930);

    const { dataUrl, sizeKb } = exportCompressedJpeg(canvas);
    wk.posters.cover[lang] = { dataUrl, url: wk.posters.cover[lang].url || "", sizeKb };
  }

  /* ===================== POSTER 4 (NEW): POWER SHARE & MOMENTUM CHART ===================== */
  async function drawSharePoster(lang) {
    const d = wk.data;
    if (!d) return;
    const isAr = lang === "ar";
    const P = getTheme();
    const W = 1600, H = 960;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const countries = (d.topCountries || []).slice(0, 5);
    const mus = (d.topMus || []).slice(0, 5);
    const cTotal = Math.max(1, countries.reduce((a, x) => a + Number(x.value || 0), 0));
    const mTotal = Math.max(1, mus.reduce((a, x) => a + Number(x.value || 0), 0));
    const barPalette = [P.head, "#6EC294", "#6CC2D6", "#E3A07A", "#9B8AE6"];

    const [cFlags, mFlags] = await Promise.all([
      Promise.all(countries.map((c) => loadImg(proxyImg(flagUrl(c.code))))),
      Promise.all(mus.map((m) => loadImg(proxyImg(flagUrl(m.countryCode))))),
    ]);

    // Cream editorial background
    ctx.fillStyle = "#f4f0e4";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(15,35,56,0.16)";
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, W - 48, H - 48);

    // Header strip
    ctx.fillStyle = "#0f2338";
    ctx.fillRect(0, 0, W, 134);
    ctx.fillStyle = P.head;
    ctx.fillRect(0, 134, W, 5);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "900 44px Cairo, sans-serif" : "800 42px Georgia, serif";
    ctx.fillText(
      isAr ? "توزيع القوة النارية وحصص المساهمة في التحالف" : "Coalition Firepower Share & Contribution Breakdown",
      W / 2,
      54,
    );
    ctx.fillStyle = P.head;
    ctx.font = isAr ? "700 19px Cairo, sans-serif" : "600 17px sans-serif";
    ctx.fillText(
      isAr ? `العدد ${wk.issueNumber} · ${d.weekStart} إلى ${d.weekEnd} · نسبة كل دولة ووحدة من إجمالي أول 5` : `Issue #${wk.issueNumber} · ${d.weekStart} to ${d.weekEnd} · Share of Top 5 Alliance Damage`,
      W / 2,
      102,
    );
    ctx.direction = "ltr";

    const drawSharePanel = (x, title, items, total, flags, isCountry) => {
      const pw = 716, ph = 588, py = 178;
      roundRect(ctx, x, py, pw, ph, 12);
      ctx.fillStyle = "#fbf8f1";
      ctx.fill();
      ctx.strokeStyle = "rgba(15,35,56,0.14)";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      roundRect(ctx, x, py, pw, 54, 12);
      ctx.fillStyle = isCountry ? "#14533c" : "#163552";
      ctx.fill();
      ctx.fillRect(x, py + 32, pw, 22);
      ctx.fillStyle = "#faf6ee";
      ctx.textAlign = "center";
      ctx.font = isAr ? "800 22px Cairo, sans-serif" : "800 20px sans-serif";
      ctx.fillText(title, x + pw / 2, py + 28);

      // Stacked horizontal summary ribbon
      const ry0 = py + 76, rw = pw - 56;
      let sx = x + 28;
      items.forEach((it, idx) => {
        const share = Number(it.value || 0) / total;
        const segW = Math.max(10, Math.round(rw * share));
        ctx.fillStyle = barPalette[idx % barPalette.length];
        ctx.fillRect(sx, ry0, idx === items.length - 1 ? Math.max(0, x + 28 + rw - sx) : segW, 24);
        sx += segW;
      });
      ctx.strokeStyle = "rgba(15,35,56,0.2)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 28, ry0, rw, 24);

      items.forEach((it, idx) => {
        const ry = py + 122 + idx * 88;
        const pct = ((Number(it.value || 0) / total) * 100);
        const col = barPalette[idx % barPalette.length];
        const label = isCountry ? (isAr ? it.nameAr : it.name) : it.name;

        drawFlag(ctx, flags[idx], isAr ? x + pw - 74 : x + 28, ry + 8, 44, 28);
        ctx.direction = isAr ? "rtl" : "ltr";
        ctx.textAlign = isAr ? "right" : "left";
        ctx.fillStyle = "#14202b";
        ctx.font = isAr ? "800 21px Cairo, sans-serif" : "800 20px sans-serif";
        ctx.fillText(`#${it.rank}  ${label}`, isAr ? x + pw - 88 : x + 84, ry + 22);
        ctx.direction = "ltr";

        ctx.textAlign = isAr ? "left" : "right";
        ctx.fillStyle = "#14202b";
        ctx.font = "800 21px IBM Plex Mono, monospace";
        ctx.fillText(`${pct.toFixed(1)}%  ·  ${fmtShort(it.value)}`, isAr ? x + 28 : x + pw - 28, ry + 22);

        roundRect(ctx, x + 28, ry + 48, rw, 20, 10);
        ctx.fillStyle = "#e6dfd0";
        ctx.fill();
        roundRect(ctx, x + 28, ry + 48, Math.max(20, Math.round((rw * pct) / 100)), 20, 10);
        ctx.fillStyle = col;
        ctx.fill();
      });
    };

    if (isAr) {
      drawSharePanel(828, "حصص أفضل 5 دول من الدمج الأسبوعي", countries, cTotal, cFlags, true);
      drawSharePanel(56, "حصص أفضل 5 وحدات عسكرية (MU)", mus, mTotal, mFlags, false);
    } else {
      drawSharePanel(56, "Top 5 Countries Share of Damage", countries, cTotal, cFlags, true);
      drawSharePanel(828, "Top 5 Military Units Share of Damage", mus, mTotal, mFlags, false);
    }

    // Bottom Executive Callout Strip
    const topF = d.topFighters?.[0];
    const topAid = d.topSenders?.[0];
    roundRect(ctx, 56, 792, W - 112, 86, 10);
    ctx.fillStyle = "#0f2338";
    ctx.fill();
    ctx.strokeStyle = P.head;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.textAlign = "center";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "800 22px Cairo, sans-serif" : "800 20px sans-serif";
    const callout = isAr
      ? `إجمالي ضرر الدول الخمس: ${fmtShort(cTotal)}   ·   إجمالي ضرر الوحدات الخمس: ${fmtShort(mTotal)}   ·   نجم الأسبوع: ${topF?.username || "—"}   ·   متصدر الدعم: ${topAid?.nameAr || "—"}`
      : `Top 5 Countries Sum: ${fmtShort(cTotal)}   ·   Top 5 MUs Sum: ${fmtShort(mTotal)}   ·   MVP: ${topF?.username || "—"}   ·   Top Aid: ${topAid?.name || "—"}`;
    ctx.fillText(callout, W / 2, 836);
    ctx.direction = "ltr";

    ctx.fillStyle = "#0f2338";
    ctx.fillRect(0, 906, W, 54);
    ctx.fillStyle = P.head;
    ctx.fillRect(0, 906, W, 3);
    ctx.textAlign = isAr ? "right" : "left";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "700 16px Cairo, sans-serif" : "700 14px sans-serif";
    ctx.fillText(isAr ? "مخطط حصص القوة الأسبوعي · خاص بتحالف العراق فقط" : "Weekly Power Share Chart · Exclusive to Iraq Coalition", isAr ? W - 56 : 56, 933);
    ctx.textAlign = isAr ? "left" : "right";
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "600 15px IBM Plex Mono, monospace";
    ctx.fillText(`${d.weekStart} → ${d.weekEnd}`, isAr ? 56 : W - 56, 933);

    const { dataUrl, sizeKb } = exportCompressedJpeg(canvas);
    wk.posters.share[lang] = { dataUrl, url: wk.posters.share[lang].url || "", sizeKb };
  }

  /* ===================== POSTER 5: DECISIVE COALITION BATTLES ===================== */
  async function drawBattlesPoster(lang) {
    const d = wk.data;
    if (!d) return;
    const isAr = lang === "ar";
    const P = getTheme();
    const W = 1600, H = 960;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const sum = d.summary || {};
    const battles = (d.topBattles || []).slice(0, 6);
    const totalB = Number(sum.wins || 0) + Number(sum.losses || 0);
    const winPct = totalB > 0 ? Math.round((Number(sum.wins || 0) / totalB) * 100) : 0;

    const flagPairs = await Promise.all(
      battles.map(async (b) => ({
        ally: await loadImg(b.allyCountry?.code ? proxyImg(flagUrl(b.allyCountry.code)) : ""),
        enemy: await loadImg(b.enemyCountry?.code ? proxyImg(flagUrl(b.enemyCountry.code)) : ""),
      })),
    );

    ctx.fillStyle = "#081018";
    ctx.fillRect(0, 0, W, H);
    const rg = ctx.createRadialGradient(W / 2, 340, 80, W / 2, 420, 880);
    rg.addColorStop(0, `${P.head}24`);
    rg.addColorStop(1, "rgba(8,16,24,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = `${P.head}44`;
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, W - 48, H - 48);

    // Header
    ctx.fillStyle = "#0f2338";
    ctx.fillRect(26, 26, W - 52, 118);
    ctx.fillStyle = P.head;
    ctx.fillRect(26, 144, W - 52, 4);

    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "900 42px Cairo, sans-serif" : "800 40px Georgia, serif";
    ctx.fillText(
      isAr ? "أبرز معارك الأسبوع وحصيلة الاستنزاف الميداني" : "Decisive Coalition Battles & Enemy Drain Board",
      W / 2,
      72,
    );
    ctx.fillStyle = P.head;
    ctx.font = isAr ? "700 18px Cairo, sans-serif" : "600 16px sans-serif";
    ctx.fillText(
      isAr ? `العدد ${wk.issueNumber} · ${d.weekStart} إلى ${d.weekEnd} · تحالف ${d.allianceName}` : `Issue #${wk.issueNumber} · ${d.weekStart} to ${d.weekEnd} · ${d.allianceName}`,
      W / 2,
      116,
    );
    ctx.direction = "ltr";

    // Top 4-KPI Summary Bar
    const kpiData = [
      [isAr ? "انتصارات التحالف" : "ALLIANCE WINS", String(sum.wins || 0), P.win],
      [isAr ? "خسائر الجبهات" : "FRONTLINE LOSSES", String(sum.losses || 0), P.loss],
      [isAr ? "نسبة الحسم" : "WIN RATE", `${winPct}%`, P.meta],
      [isAr ? "إجمالي استنزاف العدو" : "TOTAL ENEMY DRAIN", fmtShort(sum.enemyDrainTotal || 0), P.head],
    ];
    kpiData.forEach(([lbl, val, col], i) => {
      const kx = 56 + i * 378;
      roundRect(ctx, kx, 168, 354, 88, 10);
      ctx.fillStyle = "#0e1b28";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.textAlign = "center";
      ctx.font = "800 32px IBM Plex Mono, monospace";
      ctx.fillText(val, kx + 177, 198);
      ctx.fillStyle = "#9ab0c4";
      ctx.font = isAr ? "700 15px Cairo, sans-serif" : "700 13px sans-serif";
      ctx.fillText(lbl, kx + 177, 236);
    });

    if (!battles.length) {
      roundRect(ctx, 180, 340, W - 360, 420, 16);
      ctx.fillStyle = "#0d1824";
      ctx.fill();
      ctx.strokeStyle = `${P.head}66`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.direction = isAr ? "rtl" : "ltr";
      ctx.textAlign = "center";
      ctx.fillStyle = "#faf6ee";
      ctx.font = isAr ? "800 32px Cairo, sans-serif" : "800 28px Georgia, serif";
      ctx.fillText(
        isAr ? "جبهات هادئة نسبياً خلال نافذة الأيام السبعة" : "No Direct Cross-Alliance Battles Concluded",
        W / 2,
        520,
      );
      ctx.fillStyle = "#9ab0c4";
      ctx.font = isAr ? "600 20px Cairo, sans-serif" : "600 18px sans-serif";
      ctx.fillText(
        isAr ? "لم تُرصد معارك منتهية بين دول التحالف وأطراف خارجية في هذا الأسبوع." : "No finalized alliance-vs-external battle events recorded in this 7-day window.",
        W / 2,
        580,
      );
      ctx.direction = "ltr";
    } else {
      battles.forEach((b, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const bw = 724, bh = 186;
        const bx = col === 0 ? 56 : 820;
        const by = 282 + row * 204;

        roundRect(ctx, bx, by, bw, bh, 14);
        ctx.fillStyle = "#0d1824";
        ctx.fill();
        ctx.strokeStyle = b.allyWon ? `${P.win}66` : `${P.loss}66`;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Status strip
        roundRect(ctx, bx + 20, by + 16, 118, 30, 6);
        ctx.fillStyle = b.allyWon ? `${P.win}28` : `${P.loss}28`;
        ctx.fill();
        ctx.fillStyle = b.allyWon ? P.win : P.loss;
        ctx.textAlign = "center";
        ctx.font = isAr ? "800 15px Cairo, sans-serif" : "800 14px sans-serif";
        ctx.fillText(b.allyWon ? (isAr ? "انتصار ✓" : "VICTORY ✓") : (isAr ? "خسارة ✕" : "DEFEAT ✕"), bx + 79, by + 32);

        // Region & Date
        ctx.direction = isAr ? "rtl" : "ltr";
        ctx.textAlign = "right";
        ctx.fillStyle = "#9ab0c4";
        ctx.font = isAr ? "700 16px Cairo, sans-serif" : "700 15px sans-serif";
        const regLabel = b.regionName ? `${b.regionName} · ${b.baghdadDate}` : b.baghdadDate;
        ctx.fillText(regLabel, bx + bw - 22, by + 32);
        ctx.direction = "ltr";

        // Ally vs Enemy flags & names
        const fPair = flagPairs[idx] || {};
        drawFlag(ctx, fPair.ally, bx + 24, by + 64, 58, 38);
        ctx.textAlign = "left";
        ctx.fillStyle = "#faf6ee";
        ctx.font = isAr ? "800 22px Cairo, sans-serif" : "800 20px sans-serif";
        ctx.fillText(isAr ? (b.allyCountry?.nameAr || b.allyCountry?.name || "—") : (b.allyCountry?.name || "—"), bx + 94, by + 84);

        ctx.textAlign = "center";
        ctx.fillStyle = P.head;
        ctx.font = "800 18px IBM Plex Mono, monospace";
        ctx.fillText("VS", bx + bw / 2, by + 84);

        drawFlag(ctx, fPair.enemy, bx + bw - 82, by + 64, 58, 38);
        ctx.textAlign = "right";
        ctx.fillStyle = "#cbd5e1";
        ctx.font = isAr ? "700 21px Cairo, sans-serif" : "700 19px sans-serif";
        ctx.fillText(isAr ? (b.enemyCountry?.nameAr || b.enemyCountry?.name || "—") : (b.enemyCountry?.name || "—"), bx + bw - 94, by + 84);

        // Metrics footer inside card
        ctx.fillStyle = "rgba(255,255,255,0.04)";
        roundRect(ctx, bx + 18, by + 122, bw - 36, 46, 8);
        ctx.fill();
        ctx.textAlign = "left";
        ctx.fillStyle = P.head;
        ctx.font = isAr ? "800 17px Cairo, sans-serif" : "800 16px sans-serif";
        ctx.fillText(
          isAr ? `استنزاف العدو: ${fmtShort(b.enemyDrain)}` : `Enemy Drain: ${fmtShort(b.enemyDrain)}`,
          bx + 34,
          by + 146,
        );
        ctx.textAlign = "right";
        ctx.fillStyle = "#9ab0c4";
        ctx.font = "700 16px IBM Plex Mono, monospace";
        ctx.fillText(
          isAr ? `دمج الحلف ${fmtShort(b.allyDmg)} · الإجمالي ${fmtShort(b.totalDmg)}` : `Ally ${fmtShort(b.allyDmg)} · Total ${fmtShort(b.totalDmg)}`,
          bx + bw - 34,
          by + 146,
        );
      });
    }

    // Footer bar
    ctx.fillStyle = "#060c12";
    ctx.fillRect(0, 904, W, 56);
    ctx.fillStyle = P.head;
    ctx.fillRect(0, 904, W, 3);
    ctx.textAlign = isAr ? "right" : "left";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "700 16px Cairo, sans-serif" : "700 14px sans-serif";
    ctx.fillText(isAr ? "لوحة المعارك الحاسمة · خاص بتحالف العراق فقط" : "Decisive Battles Board · Exclusive to Iraq Coalition", isAr ? W - 56 : 56, 932);
    ctx.textAlign = isAr ? "left" : "right";
    ctx.fillStyle = "#9ab0c4";
    ctx.font = "600 15px IBM Plex Mono, monospace";
    ctx.fillText(`${d.weekStart} → ${d.weekEnd}`, isAr ? 56 : W - 56, 932);

    const { dataUrl, sizeKb } = exportCompressedJpeg(canvas);
    wk.posters.battles[lang] = { dataUrl, url: wk.posters.battles[lang].url || "", sizeKb };
  }

  /* ===================== POSTER 6: OUTBOUND FINANCIAL AID LEDGER ===================== */
  async function drawAidPoster(lang) {
    const d = wk.data;
    if (!d) return;
    const isAr = lang === "ar";
    const P = getTheme();
    const W = 1600, H = 960;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const senders = (d.topSenders || []).slice(0, 3);
    const totalOut = senders.reduce((a, x) => a + Number(x.total || 0), 0);
    const totalTx = senders.reduce((a, x) => a + Number(x.count || 0), 0);

    const sFlags = await Promise.all(senders.map((s) => loadImg(proxyImg(flagUrl(s.code)))));
    const rFlagMap = new Map();
    await Promise.all(
      senders.flatMap((s) =>
        (s.topRecipients || []).map(async (r) => {
          if (r.code && !rFlagMap.has(r.code)) {
            rFlagMap.set(r.code, await loadImg(proxyImg(flagUrl(r.code))));
          }
        }),
      ),
    );

    ctx.fillStyle = "#f4f0e4";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(15,35,56,0.16)";
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, W - 48, H - 48);

    // Header strip
    ctx.fillStyle = "#0f2338";
    ctx.fillRect(0, 0, W, 134);
    ctx.fillStyle = P.head;
    ctx.fillRect(0, 134, W, 5);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "900 44px Cairo, sans-serif" : "800 42px Georgia, serif";
    ctx.fillText(
      isAr ? "سجل التكافل ومسار الدعم المالي للخارج" : "Coalition Financial Aid & Outbound Transfer Ledger",
      W / 2,
      54,
    );
    ctx.fillStyle = P.head;
    ctx.font = isAr ? "700 19px Cairo, sans-serif" : "600 17px sans-serif";
    ctx.fillText(
      isAr
        ? `العدد ${wk.issueNumber} · ${d.weekStart} إلى ${d.weekEnd} · إجمالي الدعم المرصود: ${fmtShort(totalOut)} عملة (${totalTx} عملية)`
        : `Issue #${wk.issueNumber} · ${d.weekStart} to ${d.weekEnd} · Total Tracked: ${fmtShort(totalOut)} (${totalTx} transfers)`,
      W / 2,
      102,
    );
    ctx.direction = "ltr";

    if (!senders.length) {
      roundRect(ctx, 160, 260, W - 320, 480, 16);
      ctx.fillStyle = "#fbf8f1";
      ctx.fill();
      ctx.strokeStyle = "rgba(15,35,56,0.18)";
      ctx.lineWidth = 2;
      ctx.stroke();

      drawCompass(ctx, W / 2, 390, 56, "#0f2338");
      ctx.direction = isAr ? "rtl" : "ltr";
      ctx.textAlign = "center";
      ctx.fillStyle = "#14202b";
      ctx.font = isAr ? "900 34px Cairo, sans-serif" : "800 30px Georgia, serif";
      ctx.fillText(
        isAr ? "صفر تحويلات خارجية خلال نافذة الأيام السبعة" : "Zero External Financial Transfers Recorded",
        W / 2,
        515,
      );
      ctx.fillStyle = "#52606d";
      ctx.font = isAr ? "600 22px Cairo, sans-serif" : "600 19px sans-serif";
      ctx.fillText(
        isAr ? "ركّزت دول التحالف مواردها المالية بالكامل لتعزيز الخزائن المحلية والدفاع الذاتي." : "All alliance members directed treasury liquidity toward domestic stability and defense.",
        W / 2,
        575,
      );
      ctx.direction = "ltr";
    } else {
      const rowH = 196;
      senders.forEach((s, idx) => {
        const sy = 178 + idx * (rowH + 22);
        roundRect(ctx, 56, sy, W - 112, rowH, 14);
        ctx.fillStyle = "#fbf8f1";
        ctx.fill();
        ctx.strokeStyle = "rgba(15,35,56,0.15)";
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Sender Left/Right Box
        const sx = isAr ? W - 470 : 80;
        roundRect(ctx, sx, sy + 20, 390, rowH - 40, 10);
        ctx.fillStyle = "#0f2338";
        ctx.fill();
        ctx.strokeStyle = P.head;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        drawFlag(ctx, sFlags[idx], sx + 22, sy + 42, 68, 44);
        ctx.direction = isAr ? "rtl" : "ltr";
        ctx.textAlign = "right";
        ctx.fillStyle = "#faf6ee";
        ctx.font = isAr ? "900 24px Cairo, sans-serif" : "800 22px sans-serif";
        ctx.fillText(`#${s.rank} ${isAr ? s.nameAr : s.name}`, sx + 368, sy + 64);

        ctx.fillStyle = P.head;
        ctx.font = "800 28px IBM Plex Mono, monospace";
        ctx.fillText(fmtShort(s.total), sx + 368, sy + 114);
        ctx.fillStyle = "#cbd5e1";
        ctx.font = isAr ? "700 15px Cairo, sans-serif" : "700 14px sans-serif";
        ctx.fillText(isAr ? `${s.count} تحويل خارجي` : `${s.count} outbound transfers`, sx + 368, sy + 148);
        ctx.direction = "ltr";

        // Connector arrow
        const arrowX1 = isAr ? sx - 16 : sx + 406;
        const arrowX2 = isAr ? sx - 76 : sx + 466;
        ctx.strokeStyle = P.head;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(arrowX1, sy + rowH / 2);
        ctx.lineTo(arrowX2, sy + rowH / 2);
        ctx.stroke();

        // Recipient Cards (up to 3)
        const recs = (s.topRecipients || []).slice(0, 3);
        const recAreaX = isAr ? 80 : 556;
        const recAreaW = 964;
        const cardW = Math.floor((recAreaW - 32) / Math.max(1, Math.min(3, recs.length || 1)));

        if (!recs.length) {
          ctx.textAlign = "center";
          ctx.fillStyle = "#64748b";
          ctx.font = isAr ? "700 20px Cairo, sans-serif" : "700 18px sans-serif";
          ctx.fillText(isAr ? "تحويلات متنوعة" : "Various external recipients", recAreaX + recAreaW / 2, sy + rowH / 2);
        } else {
          recs.forEach((r, ri) => {
            const rx = isAr ? recAreaX + recAreaW - (ri + 1) * (cardW + 14) + 14 : recAreaX + ri * (cardW + 14);
            roundRect(ctx, rx, sy + 28, cardW, rowH - 56, 10);
            ctx.fillStyle = "#f2ecde";
            ctx.fill();
            ctx.strokeStyle = "rgba(15,35,56,0.14)";
            ctx.lineWidth = 1.2;
            ctx.stroke();

            drawFlag(ctx, rFlagMap.get(r.code), rx + cardW / 2 - 30, sy + 44, 60, 38);
            ctx.direction = isAr ? "rtl" : "ltr";
            ctx.textAlign = "center";
            ctx.fillStyle = "#14202b";
            ctx.font = isAr ? "800 19px Cairo, sans-serif" : "800 18px sans-serif";
            ctx.fillText(isAr ? r.nameAr : r.name, rx + cardW / 2, sy + 106);
            ctx.direction = "ltr";
            ctx.fillStyle = "#14533c";
            ctx.font = "800 23px IBM Plex Mono, monospace";
            ctx.fillText(fmtShort(r.amount), rx + cardW / 2, sy + 142);
          });
        }
      });
    }

    // Bottom Strip
    roundRect(ctx, 56, 822, W - 112, 62, 10);
    ctx.fillStyle = "#0f2338";
    ctx.fill();
    ctx.fillStyle = "#faf6ee";
    ctx.textAlign = "center";
    ctx.direction = isAr ? "rtl" : "ltr";
    ctx.font = isAr ? "800 20px Cairo, sans-serif" : "800 18px sans-serif";
    ctx.fillText(
      isAr
        ? `دول التحالف المساهمة في الدعم الخارجي: ${senders.length} · إجمالي القيمة المرصودة: ${fmtShort(totalOut)} عملة`
        : `Active Outbound Donor Nations: ${senders.length} · Total Tracked Value: ${fmtShort(totalOut)} coins`,
      W / 2,
      854,
    );
    ctx.direction = "ltr";

    ctx.fillStyle = "#0f2338";
    ctx.fillRect(0, 906, W, 54);
    ctx.fillStyle = P.head;
    ctx.fillRect(0, 906, W, 3);
    ctx.textAlign = isAr ? "right" : "left";
    ctx.fillStyle = "#faf6ee";
    ctx.font = isAr ? "700 16px Cairo, sans-serif" : "700 14px sans-serif";
    ctx.fillText(isAr ? "سجل التكافل المالي الأسبوعي · خاص بتحالف العراق فقط" : "Weekly Financial Aid Ledger · Exclusive to Iraq Coalition", isAr ? W - 56 : 56, 933);
    ctx.textAlign = isAr ? "left" : "right";
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "600 15px IBM Plex Mono, monospace";
    ctx.fillText(`${d.weekStart} → ${d.weekEnd}`, isAr ? 56 : W - 56, 933);

    const { dataUrl, sizeKb } = exportCompressedJpeg(canvas);
    wk.posters.aid[lang] = { dataUrl, url: wk.posters.aid[lang].url || "", sizeKb };
  }

  async function renderPostersForLang(lang) {
    if (!wk.data) return;
    await Promise.all([
      drawCoverPoster(lang),
      drawHonorPoster(lang),
      drawHarvestPoster(lang),
      drawSharePoster(lang),
      drawBattlesPoster(lang),
      drawAidPoster(lang),
    ]);
    rerender();
  }

  /* ===================== UPLOAD & CLEAN HTML ===================== */
  async function uploadPoster(kind, lang = wk.lang) {
    const slot = wk.posters[kind]?.[lang];
    if (!slot?.dataUrl) {
      if (kind === "cover") await drawCoverPoster(lang);
      else if (kind === "share") await drawSharePoster(lang);
      else if (kind === "battles") await drawBattlesPoster(lang);
      else if (kind === "aid") await drawAidPoster(lang);
      else if (kind === "honor") await drawHonorPoster(lang);
      else await drawHarvestPoster(lang);
    }
    const target = wk.posters[kind]?.[lang];
    if (!target?.dataUrl) return null;
    if (target.url) return target.url;
    const res = await fetch("/api/mojaz/upload", {
      method: "POST",
      headers: authHeaders(),
      credentials: "same-origin",
      body: JSON.stringify({
        imageBase64: target.dataUrl,
        name: `weekly-war-${kind}-${lang}-${wk.data?.weekEnd || "latest"}`,
        apiKey: wk.imgbbApiKey || undefined,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.url) {
      throw new Error(json.error || "تعذر رفع الصورة إلى imgbb.");
    }
    target.url = json.url;
    return json.url;
  }

  function cleanHtmlForWarEra(rawHtml, urls, lang, opts = {}) {
    const isAr = lang === "ar";
    const u = typeof urls === "string" ? { harvest: urls, honor: arguments[2] || "", cover: "", share: "", battles: "", aid: "" } : (urls || {});
    const effLang = typeof urls === "string" ? arguments[3] : lang;
    const arFlag = effLang ? effLang === "ar" : isAr;
    const langKey = arFlag ? "ar" : "en";
    const allowDataFallback = opts?.allowDataFallback !== false;
    let html = String(rawHtml || "").replace(/<img[^>]*src=["']data:image\/[^"']*["'][^>]*>/gi, "");

    const pickSrc = (k) => {
      if (u[k]) return u[k];
      if (!allowDataFallback) return "";
      const fb = wk.posters[k]?.[langKey]?.dataUrl || "";
      const maxLen = wk.sizeSaver ? 78 * 1024 : 145 * 1024;
      return fb && fb.length <= maxLen ? fb : "";
    };
    const mkImg = (src, alt) =>
      src ? `<p style="text-align:center;"><img src="${esc(src)}" alt="${alt}" style="max-width:100%;border-radius:8px;"></p>` : "";

    html = html
      .replace(/<p[^>]*data-wk-slot="cover"[^>]*>[\s\S]*?<\/p>/gi, wk.includeCover ? mkImg(pickSrc("cover"), arFlag ? "غلاف القمة الأسبوعية" : "Weekly Command Cover") : "")
      .replace(/\[\[WK_POSTER_COVER\]\]/g, wk.includeCover ? mkImg(pickSrc("cover"), arFlag ? "غلاف القمة الأسبوعية" : "Weekly Command Cover") : "")
      .replace(/<p[^>]*data-wk-slot="harvest"[^>]*>[\s\S]*?<\/p>/gi, wk.includeHarvest ? mkImg(pickSrc("harvest"), arFlag ? "حصاد التحالف الأسبوعي" : "Coalition Weekly Harvest") : "")
      .replace(/\[\[WK_POSTER_HARVEST\]\]/g, wk.includeHarvest ? mkImg(pickSrc("harvest"), arFlag ? "حصاد التحالف الأسبوعي" : "Coalition Weekly Harvest") : "")
      .replace(/<p[^>]*data-wk-slot="honor"[^>]*>[\s\S]*?<\/p>/gi, wk.includeHonor ? mkImg(pickSrc("honor"), arFlag ? "لوحة الشرف الأسبوعية" : "Weekly Honor Roll") : "")
      .replace(/\[\[WK_POSTER_HONOR\]\]/g, wk.includeHonor ? mkImg(pickSrc("honor"), arFlag ? "لوحة الشرف الأسبوعية" : "Weekly Honor Roll") : "")
      .replace(/<p[^>]*data-wk-slot="share"[^>]*>[\s\S]*?<\/p>/gi, wk.includeShare ? mkImg(pickSrc("share"), arFlag ? "مخطط حصص القوة الأسبوعية" : "Weekly Power Share Chart") : "")
      .replace(/\[\[WK_POSTER_SHARE\]\]/g, wk.includeShare ? mkImg(pickSrc("share"), arFlag ? "مخطط حصص القوة الأسبوعية" : "Weekly Power Share Chart") : "")
      .replace(/<p[^>]*data-wk-slot="battles"[^>]*>[\s\S]*?<\/p>/gi, wk.includeBattles ? mkImg(pickSrc("battles"), arFlag ? "لوحة معارك التحالف الحاسمة" : "Decisive Coalition Battles") : "")
      .replace(/\[\[WK_POSTER_BATTLES\]\]/g, wk.includeBattles ? mkImg(pickSrc("battles"), arFlag ? "لوحة معارك التحالف الحاسمة" : "Decisive Coalition Battles") : "")
      .replace(/<p[^>]*data-wk-slot="aid"[^>]*>[\s\S]*?<\/p>/gi, wk.includeAid ? mkImg(pickSrc("aid"), arFlag ? "سجل التكافل ومسار الدعم المالي" : "Financial Aid Transfer Ledger") : "")
      .replace(/\[\[WK_POSTER_AID\]\]/g, wk.includeAid ? mkImg(pickSrc("aid"), arFlag ? "سجل التكافل ومسار الدعم المالي" : "Financial Aid Transfer Ledger") : "");

    // Protect <u> ONLY inside <h3> section headings (per follower request SCHNYIDER)
    const keptH3 = [];
    html = html.replace(/<h3\b[^>]*>[\s\S]*?<\/h3>/gi, (m) => {
      keptH3.push(m);
      return `@@WK_H3_${keptH3.length - 1}@@`;
    });

    // Strip ALL <a> tags, body <u>/<ins> tags, underline/text-decoration clutter & invisible RLI chars
    html = html
      .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1")
      .replace(/<\/?(?:u|ins)\b[^>]*>/gi, "")
      .replace(/text-decoration\s*:\s*[^;"']*;?/gi, "")
      .replace(/border-bottom\s*:\s*[^;"']*;?/gi, "")
      .replace(/\u2067/g, "");

    // Flatten any nested <span>/<font> elements inside <p>/<h2> so TipTap never draws underlines on nested spans
    if (typeof document !== "undefined") {
      const box = document.createElement("div");
      box.innerHTML = html;
      box.querySelectorAll("font").forEach((f) => {
        const spEl = document.createElement("span");
        if (f.color) spEl.style.color = f.color;
        spEl.innerHTML = f.innerHTML;
        f.replaceWith(spEl);
      });
      box.querySelectorAll("p, h2").forEach((blk) => {
        if (blk.querySelector("img, hr")) return;
        const rawTxt = blk.textContent || "";
        if (!rawTxt.trim() && !blk.querySelector("br")) { blk.remove(); return; }
        if (blk.querySelector("span span")) {
          const outNodes = [];
          const pushStyled = (txt, c, s, b, it) => {
            if (!txt) return;
            const span = document.createElement("span");
            if (c) span.style.color = c;
            if (s) span.style.fontSize = s;
            let innerNode = document.createTextNode(txt);
            if (it) { const em = document.createElement("em"); em.appendChild(innerNode); innerNode = em; }
            if (b) { const st = document.createElement("strong"); st.appendChild(innerNode); innerNode = st; }
            span.appendChild(innerNode);
            outNodes.push(span);
          };
          const walk = (node, curC, curS, curB, curI) => {
            if (node.nodeType === 3) {
              const txt = node.nodeValue || "";
              if (!txt) return;
              const mRe = /(\s*@(?:country|mu|ally|region|battle|party|article):[a-zA-Z0-9_-]+\s*|\s*:\/(?:user|company)\/[a-zA-Z0-9_-]+\s*)/g;
              let last = 0, mm;
              while ((mm = mRe.exec(txt)) !== null) {
                if (mm.index > last) pushStyled(txt.slice(last, mm.index), curC, curS, curB, curI);
                outNodes.push(document.createTextNode(` ${mm[0].trim()} `));
                last = mm.index + mm[0].length;
              }
              if (last < txt.length) pushStyled(txt.slice(last), curC, curS, curB, curI);
              return;
            }
            if (node.nodeType !== 1) return;
            const tag = node.tagName;
            const nc = node.style?.color || curC;
            const ns = node.style?.fontSize || curS;
            const nb = curB || tag === "STRONG" || tag === "B" || node.style?.fontWeight === "700" || node.style?.fontWeight === "bold";
            const ni = curI || tag === "EM" || tag === "I";
            for (const ch of [...node.childNodes]) walk(ch, nc, ns, nb, ni);
          };
          for (const ch of [...blk.childNodes]) walk(ch, "#E6EDF3", "", false, false);
          if (outNodes[0]?.nodeType === 3) outNodes[0].nodeValue = outNodes[0].nodeValue.replace(/^ +/, "");
          if (outNodes[outNodes.length - 1]?.nodeType === 3) outNodes[outNodes.length - 1].nodeValue = outNodes[outNodes.length - 1].nodeValue.replace(/ +$/, "");
          blk.replaceChildren(...outNodes);
        }
      });
      html = box.innerHTML;
    }

    html = html
      .replace(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi, (_, px) => `font-size:${(Number(px) / 16).toFixed(3)}em`)
      .replace(/<p[^>]*>\s*(?:&nbsp;|<br\s*\/?>|\s)*<\/p>/gi, "")
      .replace(/\r?\n+/g, "");

    // Restore protected <h3> headings with their clean underline intact
    html = html.replace(/@@WK_H3_(\d+)@@/g, (_, idx) => keptH3[Number(idx)] || "");
    return html.trim();
  }

  function htmlToPlainText(html) {
    const div = document.createElement("div");
    div.innerHTML = String(html || "")
      .replace(/<\/p>/gi, "\n")
      .replace(/<\/h[1-6]>/gi, "\n\n")
      .replace(/<hr\s*\/?>/gi, "\n──────────\n")
      .replace(/<br\s*\/?>/gi, "\n");
    return (div.textContent || "")
      .replace(/\[\[WK_POSTER_(?:COVER|HARVEST|HONOR|SHARE|BATTLES|AID)\]\]/g, "")
      .replace(/[#*]/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t\r\n]+$/, "")
      .trim();
  }

  async function ensurePostersUploaded(lang) {
    const need = enabledPosterKinds();
    if (!need.length) return { urls: { cover: "", harvest: "", honor: "", share: "", battles: "", aid: "" }, uploadedAll: true, count: 0 };
    const missingDraw = need.some((k) => !wk.posters[k]?.[lang]?.dataUrl);
    if (missingDraw) await renderPostersForLang(lang);
    const urls = { cover: "", harvest: "", honor: "", share: "", battles: "", aid: "" };
    const missingUp = need.filter((k) => !wk.posters[k]?.[lang]?.url);
    if (missingUp.length) {
      toast(`جاري رفع ${missingUp.length} لوحات إلى imgbb تلقائياً...`);
      await Promise.all(missingUp.map((k) => uploadPoster(k, lang).catch(() => "")));
    }
    for (const k of need) urls[k] = wk.posters[k]?.[lang]?.url || "";
    return { urls, uploadedAll: need.every((k) => !!urls[k]), count: need.length };
  }

  function estimateMetrics(lang) {
    const kinds = enabledPosterKinds();
    const raw = lang === "ar" ? wk.htmlAr : wk.htmlEn;
    const textOnly = cleanHtmlForWarEra(raw, {}, lang, { allowDataFallback: false });
    const textBytes = new Blob([textOnly]).size;
    const textKb = Math.max(1, Math.round(textBytes / 1024));
    const boardsKb = kinds.reduce((acc, k) => acc + (wk.posters[k]?.[lang]?.sizeKb || 0), 0);
    const uploadedCount = kinds.filter((k) => !!wk.posters[k]?.[lang]?.url).length;
    const fallbackBytes = kinds.reduce((acc, k) => {
      if (wk.posters[k]?.[lang]?.url) return acc;
      return acc + (wk.posters[k]?.[lang]?.dataUrl?.length || 0);
    }, 0);
    const payloadKb = Math.max(1, Math.round((textBytes + fallbackBytes) / 1024));
    const ifAllUploadedKb = textKb;
    return { kinds, textKb, boardsKb, uploadedCount, payloadKb, ifAllUploadedKb };
  }

  async function copyRawHtmlWithPosters() {
    if (!wk.data) return;
    wk.uploading = true;
    rerender();
    try {
      const lang = wk.lang;
      const { urls, uploadedAll, count } = await ensurePostersUploaded(lang);
      const raw = lang === "ar" ? wk.htmlAr : wk.htmlEn;
      const finalHtml = cleanHtmlForWarEra(raw, urls, lang, { allowDataFallback: true });
      const kb = Math.round(new Blob([finalHtml]).size / 1024);
      const ok = await copyText(finalHtml);
      toast(
        ok
          ? uploadedAll
            ? `تم نسخ HTML جاهز (${kb} KB / ${WARERA_MAX_KB} KB) مع ${count} لوحات عبر imgbb ✓`
            : `تم نسخ HTML مضغوط (${kb} KB / ${WARERA_MAX_KB} KB) مع اللوحات ✓`
          : "تعذر النسخ إلى الحافظة",
      );
    } finally {
      wk.uploading = false;
      rerender();
    }
  }

  async function copyFullArticle() {
    if (!wk.data) return;
    wk.uploading = true;
    rerender();
    try {
      const lang = wk.lang;
      const { urls, uploadedAll, count } = await ensurePostersUploaded(lang);
      const raw = lang === "ar" ? wk.htmlAr : wk.htmlEn;
      const finalHtml = cleanHtmlForWarEra(raw, urls, lang, { allowDataFallback: true });
      const kb = Math.round(new Blob([finalHtml]).size / 1024);
      const ok = await copyRich(finalHtml, htmlToPlainText(finalHtml));
      toast(
        ok
          ? uploadedAll
            ? `تم النسخ الغني (${kb} KB / ${WARERA_MAX_KB} KB) مع ${count} لوحات ✓`
            : `تم النسخ الغني المضغوط (${kb} KB / ${WARERA_MAX_KB} KB) ✓`
          : "تعذر النسخ إلى الحافظة",
      );
    } finally {
      wk.uploading = false;
      rerender();
    }
  }

  async function saveToArchive() {
    if (!wk.data) return;
    const d = wk.data;
    const id = `wk-${d.weekStart}-${d.weekEnd}`;
    const arUrls = { cover: wk.posters.cover.ar.url, harvest: wk.posters.harvest.ar.url, honor: wk.posters.honor.ar.url, share: wk.posters.share.ar.url, battles: wk.posters.battles.ar.url, aid: wk.posters.aid.ar.url };
    const enUrls = { cover: wk.posters.cover.en.url, harvest: wk.posters.harvest.en.url, honor: wk.posters.honor.en.url, share: wk.posters.share.en.url, battles: wk.posters.battles.en.url, aid: wk.posters.aid.en.url };
    const entry = {
      id,
      weekStart: d.weekStart,
      weekEnd: d.weekEnd,
      issueNumber: wk.issueNumber,
      topCountry: d.topCountries?.[0]?.nameAr || d.topCountries?.[0]?.name || "—",
      topPlayer: d.topFighters?.[0]?.username || "—",
      eventsCount: d.summary?.eventsCount || 0,
      htmlAr: cleanHtmlForWarEra(wk.htmlAr, arUrls, "ar", { allowDataFallback: false }),
      htmlEn: cleanHtmlForWarEra(wk.htmlEn, enUrls, "en", { allowDataFallback: false }),
      posterHonorUrl: wk.posters.honor[wk.lang].url || wk.posters.honor.ar.url || "",
      posterHarvestUrl: wk.posters.harvest[wk.lang].url || wk.posters.harvest.ar.url || "",
      createdAt: Date.now(),
    };
    wk.archive = [entry, ...wk.archive.filter((x) => x.id !== id)].slice(0, 24);
    saveJson(ARCHIVE_KEY, wk.archive);
    try {
      await fetch("/api/weekly/archive", {
        method: "POST",
        headers: authHeaders(),
        credentials: "same-origin",
        body: JSON.stringify(entry),
      });
    } catch {
      /* kept safely in localStorage */
    }
    rerender();
    toast("تم حفظ التقرير الأسبوعي (العربية + English) في الأرشيف ✓");
  }

  async function deleteArchiveItem(id) {
    wk.archive = wk.archive.filter((x) => x.id !== id);
    saveJson(ARCHIVE_KEY, wk.archive);
    fetch(`/api/weekly/archive?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: authHeaders(),
      credentials: "same-origin",
    }).catch(() => {});
    rerender();
    toast("تم حذف العدد من الأرشيف.");
  }

  function hydrateEditorPreview(rawHtml, lang) {
    const slotTag = (kind, label) => {
      const src = wk.posters[kind]?.[lang]?.url || wk.posters[kind]?.[lang]?.dataUrl;
      return src
        ? `<div class="wk-ed-poster-slot" data-slot-kind="${kind}" contenteditable="false"><img src="${esc(src)}" alt="${esc(label)}"><small>${esc(label)}</small></div>`
        : "";
    };
    const isAr = lang === "ar";
    return String(rawHtml || "")
      .replace(/<p[^>]*data-wk-slot="cover"[^>]*>[\s\S]*?<\/p>/gi, wk.includeCover ? slotTag("cover", isAr ? "غلاف القمة والمواجهات الأسبوعية" : "Weekly Command Cover") : "")
      .replace(/\[\[WK_POSTER_COVER\]\]/g, wk.includeCover ? slotTag("cover", isAr ? "غلاف القمة والمواجهات الأسبوعية" : "Weekly Command Cover") : "")
      .replace(/<p[^>]*data-wk-slot="harvest"[^>]*>[\s\S]*?<\/p>/gi, wk.includeHarvest ? slotTag("harvest", isAr ? "لوحة حصاد التحالف والدول" : "Coalition Weekly Harvest Poster") : "")
      .replace(/\[\[WK_POSTER_HARVEST\]\]/g, wk.includeHarvest ? slotTag("harvest", isAr ? "لوحة حصاد التحالف والدول" : "Coalition Weekly Harvest Poster") : "")
      .replace(/<p[^>]*data-wk-slot="honor"[^>]*>[\s\S]*?<\/p>/gi, wk.includeHonor ? slotTag("honor", isAr ? "لوحة الشرف: 10 مقاتلين و5 وحدات" : "Weekly Honor Roll Poster") : "")
      .replace(/\[\[WK_POSTER_HONOR\]\]/g, wk.includeHonor ? slotTag("honor", isAr ? "لوحة الشرف: 10 مقاتلين و5 وحدات" : "Weekly Honor Roll Poster") : "")
      .replace(/<p[^>]*data-wk-slot="share"[^>]*>[\s\S]*?<\/p>/gi, wk.includeShare ? slotTag("share", isAr ? "مخطط حصص القوة والمساهمة" : "Power Share & Contribution Chart") : "")
      .replace(/\[\[WK_POSTER_SHARE\]\]/g, wk.includeShare ? slotTag("share", isAr ? "مخطط حصص القوة والمساهمة" : "Power Share & Contribution Chart") : "")
      .replace(/<p[^>]*data-wk-slot="battles"[^>]*>[\s\S]*?<\/p>/gi, wk.includeBattles ? slotTag("battles", isAr ? "لوحة أبرز معارك الأسبوع والاستنزاف" : "Decisive Coalition Battles Board") : "")
      .replace(/\[\[WK_POSTER_BATTLES\]\]/g, wk.includeBattles ? slotTag("battles", isAr ? "لوحة أبرز معارك الأسبوع والاستنزاف" : "Decisive Coalition Battles Board") : "")
      .replace(/<p[^>]*data-wk-slot="aid"[^>]*>[\s\S]*?<\/p>/gi, wk.includeAid ? slotTag("aid", isAr ? "سجل التكافل ومسار الدعم المالي" : "Financial Aid Transfer Ledger") : "")
      .replace(/\[\[WK_POSTER_AID\]\]/g, wk.includeAid ? slotTag("aid", isAr ? "سجل التكافل ومسار الدعم المالي" : "Financial Aid Transfer Ledger") : "");
  }

  function dehydrateEditorDom(editorEl) {
    const clone = editorEl.cloneNode(true);
    clone.querySelectorAll(".wk-ed-poster-slot").forEach((el) => {
      const k = el.getAttribute("data-slot-kind") || (/شرف|Honor/i.test(el.textContent || "") ? "honor" : "harvest");
      const p = document.createElement("p");
      p.setAttribute("data-wk-slot", k);
      p.style.textAlign = "center";
      p.textContent = `[[WK_POSTER_${k.toUpperCase()}]]`;
      el.replaceWith(p);
    });
    return clone.innerHTML;
  }

  function openLightbox(src, title) {
    if (!src) return;
    const box = document.createElement("div");
    box.className = "wk-lightbox";
    box.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px"><img src="${esc(src)}" alt="${esc(title)}"><button type="button" class="wk-mini-btn">إغلاق ×</button></div>`;
    box.addEventListener("click", () => box.remove());
    document.body.appendChild(box);
  }

  /* ===================== RENDER UI ===================== */
  function renderGate() {
    return `
      <div class="wk-gate">
        <h3>التقرير الحربي الأسبوعي — للمخوّلين فقط</h3>
        <p>مخصص حصرياً لـ <strong>7ayawi</strong>، رئيس العراق، نائبه، وزير الإعلام، رؤساء دول WarEra، أو رمز التحرير (<code>EDITOR_PASSCODE</code>).</p>
        <div class="wk-gate-tabs">
          <button type="button" class="p4-subtab ${wk.authMode === "code" ? "active" : ""}" data-wk-amode="code">رمز التحرير / الإعلام</button>
          <button type="button" class="p4-subtab ${wk.authMode === "key" ? "active" : ""}" data-wk-amode="key">مفتاح WarEra API</button>
        </div>
        <form id="wk-auth-form" class="wk-gate-form">
          ${wk.authMode === "code"
            ? `<input class="p2-input" id="wk-pub-name" placeholder="اسم الناشر (مثال: 7ayawi)" autocomplete="off" />
               <input class="p2-input mono" type="password" id="wk-code" placeholder="أدخل EDITOR_PASSCODE" autocomplete="off" required />`
            : `<input class="p2-input mono" type="password" id="wk-apikey" placeholder="أدخل مفتاح WarEra API الخاص بك" autocomplete="off" required />`}
          ${wk.authErr ? `<div style="color:#f87171;font-size:0.82rem">${esc(wk.authErr)}</div>` : ""}
          <button type="submit" class="btn-primary" ${wk.authBusy ? "disabled" : ""}>${wk.authBusy ? "جاري التحقق..." : "دخول إلى استوديو التقرير الأسبوعي"}</button>
        </form>
      </div>
    `;
  }

  function renderSection() {
    if (!wk.authChecked) {
      return `<div class="wk-panel" style="text-align:center">جاري التحقق من صلاحية الإعلام...</div>`;
    }
    if (!wk.session) return renderGate();

    const d = wk.data;
    const sum = d?.summary || {};
    const curLang = wk.lang;
    const coverPoster = wk.posters.cover[curLang];
    const honorPoster = wk.posters.honor[curLang];
    const harvestPoster = wk.posters.harvest[curLang];
    const sharePoster = wk.posters.share[curLang];
    const battlesPoster = wk.posters.battles[curLang];
    const aidPoster = wk.posters.aid[curLang];
    const curHtml = curLang === "ar" ? wk.htmlAr : wk.htmlEn;
    const wordCount = htmlToPlainText(curHtml).split(/\s+/).filter(Boolean).length;
    const activeTheme = getTheme();
    const metrics = d ? estimateMetrics(curLang) : { kinds: [], textKb: 0, boardsKb: 0, uploadedCount: 0, payloadKb: 0, ifAllUploadedKb: 0 };
    const sizeCls = metrics.payloadKb < 1000 ? "safe" : metrics.payloadKb < 1750 ? "ok" : "warn";

    const renderDeltaChip = (item) => {
      if (!d?.hasBaseline || !item) return "";
      if (item.isNew) return `<span class="wk-delta new">جديد</span>`;
      const parts = [];
      if (typeof item.rankDelta === "number" && item.rankDelta > 0) {
        parts.push(`<span class="wk-delta up">▲ +${item.rankDelta}</span>`);
      } else if (typeof item.rankDelta === "number" && item.rankDelta < 0) {
        parts.push(`<span class="wk-delta down">▼ ${item.rankDelta}</span>`);
      } else {
        parts.push(`<span class="wk-delta flat">═</span>`);
      }
      if (typeof item.dmgDelta === "number" && item.dmgDelta > 0) {
        parts.push(`<span class="wk-delta up">+${fmtShort(item.dmgDelta)}</span>`);
      }
      return parts.join("");
    };
    const aw = d?.awards || {};
    const battlesList = d?.topBattles || [];
    const baselineHint = d?.hasBaseline && d?.baselineDate ? `مقارنة مرجعية مع ${esc(d.baselineDate)}` : "تم حفظ لقطة أساس اليوم للمقارنة القادمة";

    return `
      <div class="wk-wrap">
        <div class="wk-topbar">
          <div class="wk-head-block">
            <h3>التقرير الحربي الأسبوعي · ${esc(d?.allianceName || "P.A.S.T.A.")} فقط</h3>
            <div class="wk-head-meta">
              <span>نشرة الأحد الليلية بنسختين (العربية + English)</span>
              <span aria-hidden="true">·</span>
              <span>مُجمّع 7 أيام: ${esc(d ? `${d.weekStart} إلى ${d.weekEnd}` : "جاهز للرصد")}</span>
              <span aria-hidden="true">·</span>
              <label style="display:inline-flex;align-items:center;gap:4px">العدد <input id="wk-issue-num" type="number" min="1" max="9999" value="${wk.issueNumber}" style="width:58px;padding:2px 6px;border-radius:6px;border:1px solid var(--border);background:var(--bg-soft);color:var(--text);font-family:inherit;font-size:0.78rem;text-align:center" /></label>
            </div>
          </div>
          <div class="wk-actions">
            <div class="wk-lang-seg" role="group" aria-label="لغة التقرير والصور">
              <button type="button" class="wk-lang-btn ${curLang === "ar" ? "active" : ""}" data-wk-lang="ar">العربية + صور عربية</button>
              <button type="button" class="wk-lang-btn ${curLang === "en" ? "active" : ""}" data-wk-lang="en">English + EN Posters</button>
            </div>
            <button type="button" class="wk-mini-btn" id="wk-save-archive" ${!d ? "disabled" : ""}>حفظ في الأرشيف</button>
            <button type="button" class="wk-btn-crimson" id="wk-refresh" ${wk.loading ? "disabled" : ""}>${wk.loading ? "جاري الحصاد..." : d ? "تحديث الحصاد الأسبوعي" : "توليد التقرير الحربي الأسبوعي الآن"}</button>
          </div>
        </div>

        ${wk.error ? `<div class="wk-notice" style="border-color:#e87a82;color:#fca5a5">${esc(wk.error)}</div>` : ""}

        ${!d ? `
          <div class="wk-panel" style="text-align:center;padding:36px 20px">
            <p style="margin:0 0 12px;color:var(--text-muted)">اضغط على «توليد التقرير الحربي الأسبوعي الآن» لجلب الترتيب الأسبوعي العالمي وفحص مواطني التحالف ورسم اللوحات بالعربية والإنجليزية.</p>
            <button type="button" class="wk-btn-crimson" id="wk-gen-empty" ${wk.loading ? "disabled" : ""}>${wk.loading ? "جاري السحب من WarEra..." : "توليد التقرير الحربي الأسبوعي الآن"}</button>
          </div>
        ` : `
          <!-- 4 KPI Strip -->
          <div class="wk-kpis">
            <div class="wk-kpi">
              <div class="wk-kpi-lbl">نطاق التراكم الأسبوعي</div>
              <div class="wk-kpi-val">${sum.daysTracked || 1} أيام · ${sum.eventsCount || 0} حدث</div>
              <div class="wk-kpi-sub">${esc(d.weekStart)} إلى ${esc(d.weekEnd)}</div>
            </div>
            <div class="wk-kpi">
              <div class="wk-kpi-lbl">انتصارات / خسائر الأسبوع</div>
              <div class="wk-kpi-val"><span style="color:#6ec294">${sum.wins || 0}</span> / <span style="color:#e87a82">${sum.losses || 0}</span></div>
              <div class="wk-kpi-sub">حصيلة معارك التحالف المتراكمة</div>
            </div>
            <div class="wk-kpi">
              <div class="wk-kpi-lbl">استنزاف العدو الأسبوعي</div>
              <div class="wk-kpi-val gold">${fmtShort(sum.enemyDrainTotal || 0)}</div>
              <div class="wk-kpi-sub">إجمالي جوائز الخصم المرصودة</div>
            </div>
            <div class="wk-kpi">
              <div class="wk-kpi-lbl">متصدر التحالف هذا الأسبوع</div>
              <div class="wk-kpi-val">${esc(d.topCountries?.[0]?.nameAr || "—")}</div>
              <div class="wk-kpi-sub">${baselineHint}</div>
            </div>
          </div>

          <!-- Weekly Awards Panel -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>جوائز الأسبوع وشهادات التقدير (أرقام حقيقية)</h4>
              <span>تُستخرج تلقائياً من الضرر والتماسك وقفزات الترتيب (${baselineHint})</span>
            </div>
            <div class="wk-awards-grid">
              <div class="wk-award-card">
                <div class="wk-award-lbl">★ بطل التحالف (MVP)</div>
                <div class="wk-award-val">${esc(aw.mvp?.name || "—")}</div>
                <div class="wk-award-sub">${aw.mvp ? `${fmtShort(aw.mvp.value)} دمج · ${esc(aw.mvp.sub)}` : "لا توجد بيانات"}</div>
              </div>
              <div class="wk-award-card">
                <div class="wk-award-lbl">🛡 أقوى وحدة متماسكة</div>
                <div class="wk-award-val">${esc(aw.cohesiveMu?.name || "—")}</div>
                <div class="wk-award-sub">${aw.cohesiveMu ? `متوسط ${fmtShort(aw.cohesiveMu.avgPerMember)} / فرد · ${esc(aw.cohesiveMu.sub)}` : "لا توجد بيانات"}</div>
              </div>
              <div class="wk-award-card">
                <div class="wk-award-lbl">🚀 النجم الصاعد</div>
                <div class="wk-award-val">${esc(aw.risingStar?.name || "—")}</div>
                <div class="wk-award-sub">${aw.risingStar ? `${aw.risingStar.rankDelta > 0 ? `تقدّم +${aw.risingStar.rankDelta} مراكز · ` : aw.risingStar.isNew ? "دخول جديد للنخبة · " : ""}${fmtShort(aw.risingStar.value)} (${esc(aw.risingStar.sub)})` : "لا توجد بيانات"}</div>
              </div>
              <div class="wk-award-card">
                <div class="wk-award-lbl">${aw.shieldOrSpear?.kind === "aid" ? "💰 درع التكافل المالي" : "⚔ رأس حربة الجبهات"}</div>
                <div class="wk-award-val">${esc(aw.shieldOrSpear?.name || "—")}</div>
                <div class="wk-award-sub">${aw.shieldOrSpear ? (aw.shieldOrSpear.kind === "aid" ? `دعم ${fmtShort(aw.shieldOrSpear.value)} عملة (${aw.shieldOrSpear.count} تحويل)` : `${aw.shieldOrSpear.value} انتصار حاسم في الميدان`) : "لا توجد بيانات"}</div>
              </div>
            </div>
          </div>

          <!-- Top 5 Countries -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>أفضل 5 دول بالدمج في التحالف</h4>
              <span>${baselineHint} · مصفّى على أعضاء ${esc(d.allianceName)} (${d.memberCount} دولة)</span>
            </div>
            <div class="wk-list">
              ${(d.topCountries || []).map((c) => `
                <div class="wk-row">
                  <div class="wk-row-main">
                    <span class="wk-rank r${c.rank}">#${c.rank}</span>
                    <img class="wk-flag" src="${flagUrl(c.code)}" alt="${esc(c.name)}" />
                    <div class="wk-row-info">
                      <div class="wk-row-title">${esc(c.nameAr)} <span style="color:var(--text-muted);font-weight:600">(${esc(c.name)})</span></div>
                    </div>
                  </div>
                  <div class="wk-row-right">
                    ${renderDeltaChip(c)}
                    ${c.globalRank ? `<span style="font-size:0.74rem;color:var(--text-muted);direction:ltr">#${c.globalRank}</span>` : ""}
                    <span class="wk-val">${fmtShort(c.value)}</span>
                    <button type="button" class="wk-mini-btn" data-wk-copy="@country:${esc(c.id)}" data-wk-msg="تم نسخ منشن الدولة (@country:ID) ✓">منشن</button>
                  </div>
                </div>
              `).join("")}
            </div>
          </div>

          <!-- Top 5 MUs -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>أفضل 5 وحدات عسكرية (MU) في التحالف</h4>
              <span>تشمل التغيّر الأسبوعي والشعار وعدد الأعضاء والضرر</span>
            </div>
            <div class="wk-list">
              ${(d.topMus || []).map((m) => `
                <div class="wk-row">
                  <div class="wk-row-main">
                    <span class="wk-rank r${m.rank}">#${m.rank}</span>
                    ${m.avatarUrl
                      ? `<img class="wk-avatar" src="${esc(m.avatarUrl)}" alt="${esc(m.name)}" />`
                      : `<span class="wk-avatar-fb">${esc(m.name.slice(0, 2))}</span>`}
                    <img class="wk-flag" src="${flagUrl(m.countryCode)}" alt="${esc(m.countryName)}" />
                    <div class="wk-row-info">
                      <div class="wk-row-title">${esc(m.name)}</div>
                      <div class="wk-row-sub">${esc(m.countryNameAr)} · ${m.memberCount} عضو</div>
                    </div>
                  </div>
                  <div class="wk-row-right">
                    ${renderDeltaChip(m)}
                    <span class="wk-val">${fmtShort(m.value)}</span>
                    <button type="button" class="wk-mini-btn" data-wk-copy="@mu:${esc(m.id)}" data-wk-msg="تم نسخ منشن الوحدة (@mu:ID) ✓">منشن</button>
                  </div>
                </div>
              `).join("")}
            </div>
          </div>

          <!-- Top 10 Fighters -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>قائمة الشرف: أفضل 10 مقاتلين بالدمج</h4>
              <span>فحص عميق للمواطنين المحليين + فوارق الترتيب</span>
            </div>
            <div class="wk-list">
              ${(d.topFighters || []).map((f) => `
                <div class="wk-row">
                  <div class="wk-row-main">
                    <span class="wk-rank r${f.rank}">#${f.rank}</span>
                    ${f.avatarUrl
                      ? `<img class="wk-avatar" src="${esc(f.avatarUrl)}" alt="${esc(f.username)}" />`
                      : `<span class="wk-avatar-fb">${esc(f.username.slice(0, 2))}</span>`}
                    <img class="wk-flag" src="${flagUrl(f.countryCode)}" alt="${esc(f.countryName)}" />
                    <div class="wk-row-info">
                      <div class="wk-row-title">${esc(f.username)}</div>
                      <div class="wk-row-sub">${esc(f.countryNameAr)}${f.muName ? ` · ${esc(f.muName)}` : ""}</div>
                    </div>
                  </div>
                  <div class="wk-row-right">
                    ${renderDeltaChip(f)}
                    <span class="wk-val">${fmtShort(f.value)}</span>
                    <button type="button" class="wk-mini-btn" data-wk-copy=":/user/${esc(f.id)}" data-wk-msg="تم نسخ :/user/ID — الصقه بدون مسافة بعده ثم احفظ كمسودة وحدّث الصفحة!">نسخ</button>
                  </div>
                </div>
              `).join("")}
            </div>
          </div>

          <!-- Top Decisive Coalition Battles -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>أبرز معارك الأسبوع وحصيلة الاستنزاف (${battlesList.length})</h4>
              <span>معارك التحالف المنتهية ضد أطراف خارجية مع الأقاليم وتكلفة العدو</span>
            </div>
            <div class="wk-list">
              ${!battlesList.length
                ? `<div style="font-size:0.84rem;color:var(--text-muted);padding:8px 2px">لم تُحسم معارك مباشرة للتحالف ضد أطراف خارجية خلال نافذة الأيام السبعة.</div>`
                : battlesList.map((b) => `
                  <div class="wk-row">
                    <div class="wk-row-main">
                      <span class="wk-battle-badge ${b.allyWon ? "win" : "loss"}">${b.allyWon ? "انتصار" : "خسارة"}</span>
                      <img class="wk-flag" src="${flagUrl(b.allyCountry?.code)}" alt="${esc(b.allyCountry?.name)}" />
                      <div class="wk-row-info">
                        <div class="wk-row-title">${esc(b.allyCountry?.nameAr || "—")} <span style="color:var(--text-muted)">أمام</span> ${esc(b.enemyCountry?.nameAr || "—")}</div>
                        <div class="wk-row-sub">${b.regionName ? `إقليم ${esc(b.regionName)} · ` : ""}${esc(b.baghdadDate)}${b.totalDmg > 0 ? ` · حجم القتال ${fmtShort(b.totalDmg)}` : ""}</div>
                      </div>
                    </div>
                    <div class="wk-row-right">
                      <span class="wk-val gold">${b.enemyDrain > 0 ? `استنزاف ${fmtShort(b.enemyDrain)}` : fmtShort(b.allyDmg)}</span>
                    </div>
                  </div>
                `).join("")}
            </div>
          </div>

          <!-- Top 3 Outbound Aid Senders -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>أكثر 3 دول بالتحالف حوّلت أموالاً خارج دولتها</h4>
              <span>مرصود من سجل التحويلات خلال الأيام السبعة المتراكمة</span>
            </div>
            <div class="wk-list">
              ${!(d.topSenders || []).length
                ? `<div style="font-size:0.84rem;color:var(--text-muted);padding:8px 2px">لا توجد تحويلات خارجية مرصودة حالياً.</div>`
                : (d.topSenders || []).map((s) => `
                  <div class="wk-row">
                    <div class="wk-row-main">
                      <span class="wk-rank r${s.rank}">#${s.rank}</span>
                      <img class="wk-flag" src="${flagUrl(s.code)}" alt="${esc(s.name)}" />
                      <div class="wk-row-info">
                        <div class="wk-row-title">${esc(s.nameAr)} <span style="color:var(--text-muted);font-weight:600">(${esc(s.name)})</span></div>
                        <div class="wk-row-sub">${s.count} تحويل · إلى: ${(s.topRecipients || []).map((r) => `${esc(r.nameAr)} (${fmtShort(r.amount)})`).join("، ")}</div>
                      </div>
                    </div>
                    <div class="wk-row-right">
                      <span class="wk-val gold">${fmtShort(s.total)}</span>
                    </div>
                  </div>
                `).join("")}
            </div>
          </div>

          <!-- Six 1600x960 Posters (2 Core + 4 Optional) -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>الصحف والإنفوجرافيك المصوّر (${curLang === "ar" ? "عربي" : "English"}) — 6 لوحات جاهزة</h4>
              <span>1600×960 JPEG مضغوطة — تتلون تلقائياً حسب السمة المختارة وتُرفع إلى imgbb عند النسخ</span>
            </div>
            <div class="wk-posters-grid">
              <div class="wk-poster-card">
                <div class="wk-poster-top">
                  <div>
                    <strong>1. غلاف القمة والمواجهات</strong>
                    <small>منصة نجم الأسبوع والدولة وأقوى MU + أرقام الحصاد</small>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <label class="wk-poster-toggle"><input type="checkbox" id="wk-inc-cover" ${wk.includeCover ? "checked" : ""} />إدراج</label>
                    <button type="button" class="wk-btn-crimson" style="padding:6px 12px;font-size:0.74rem" data-wk-upload="cover">${coverPoster.url ? "مرفوعة ✓" : "رفع"}</button>
                  </div>
                </div>
                ${coverPoster.dataUrl ? `<img class="wk-poster-img" src="${esc(coverPoster.dataUrl)}" alt="Command Cover Poster" data-wk-zoom="cover" />` : `<div style="aspect-ratio:1600/960;display:flex;align-items:center;justify-content:center;color:var(--text-muted)">جاري الرسم...</div>`}
                <div class="wk-poster-foot">
                  <span>${coverPoster.sizeKb ? `${coverPoster.sizeKb} KB · JPEG` : "1600×960"}</span>
                  <div style="display:flex;gap:6px">
                    ${coverPoster.url ? `<button type="button" class="wk-mini-btn" data-wk-copy="${esc(coverPoster.url)}" data-wk-msg="تم نسخ رابط الصورة المباشر ✓">نسخ الرابط</button>` : ""}
                    <button type="button" class="wk-mini-btn" data-wk-dl="cover">تحميل</button>
                  </div>
                </div>
              </div>

              <div class="wk-poster-card">
                <div class="wk-poster-top">
                  <div>
                    <strong>2. حصاد التحالف الأسبوعي · الدول والدعم</strong>
                    <small>تُدرج تلقائياً بعد قسم أفضل 5 دول</small>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <label class="wk-poster-toggle"><input type="checkbox" id="wk-inc-harvest" ${wk.includeHarvest ? "checked" : ""} />إدراج</label>
                    <button type="button" class="wk-btn-crimson" style="padding:6px 12px;font-size:0.74rem" data-wk-upload="harvest">${harvestPoster.url ? "مرفوعة ✓" : "رفع"}</button>
                  </div>
                </div>
                ${harvestPoster.dataUrl ? `<img class="wk-poster-img" src="${esc(harvestPoster.dataUrl)}" alt="Harvest Poster" data-wk-zoom="harvest" />` : `<div style="aspect-ratio:1600/960;display:flex;align-items:center;justify-content:center;color:var(--text-muted)">جاري الرسم...</div>`}
                <div class="wk-poster-foot">
                  <span>${harvestPoster.sizeKb ? `${harvestPoster.sizeKb} KB · JPEG` : "860×516"}</span>
                  <div style="display:flex;gap:6px">
                    ${harvestPoster.url ? `<button type="button" class="wk-mini-btn" data-wk-copy="${esc(harvestPoster.url)}" data-wk-msg="تم نسخ رابط الصورة المباشر ✓">نسخ الرابط</button>` : ""}
                    <button type="button" class="wk-mini-btn" data-wk-dl="harvest">تحميل</button>
                  </div>
                </div>
              </div>

              <div class="wk-poster-card">
                <div class="wk-poster-top">
                  <div>
                    <strong>3. لوحة الشرف الأسبوعية · 10 مقاتلين و5 وحدات</strong>
                    <small>تُدرج تلقائياً بعد قائمة أفضل 10 مقاتلين</small>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <label class="wk-poster-toggle"><input type="checkbox" id="wk-inc-honor" ${wk.includeHonor ? "checked" : ""} />إدراج</label>
                    <button type="button" class="wk-btn-crimson" style="padding:6px 12px;font-size:0.74rem" data-wk-upload="honor">${honorPoster.url ? "مرفوعة ✓" : "رفع"}</button>
                  </div>
                </div>
                ${honorPoster.dataUrl ? `<img class="wk-poster-img" src="${esc(honorPoster.dataUrl)}" alt="Honor Roll Poster" data-wk-zoom="honor" />` : `<div style="aspect-ratio:1600/960;display:flex;align-items:center;justify-content:center;color:var(--text-muted)">جاري الرسم...</div>`}
                <div class="wk-poster-foot">
                  <span>${honorPoster.sizeKb ? `${honorPoster.sizeKb} KB · JPEG` : "860×516"}</span>
                  <div style="display:flex;gap:6px">
                    ${honorPoster.url ? `<button type="button" class="wk-mini-btn" data-wk-copy="${esc(honorPoster.url)}" data-wk-msg="تم نسخ رابط الصورة المباشر ✓">نسخ الرابط</button>` : ""}
                    <button type="button" class="wk-mini-btn" data-wk-dl="honor">تحميل</button>
                  </div>
                </div>
              </div>

              <div class="wk-poster-card">
                <div class="wk-poster-top">
                  <div>
                    <strong>4. مخطط حصص القوة والمساهمة</strong>
                    <small>رسم بياني لنسب مساهمة الدول والوحدات في الضرر</small>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <label class="wk-poster-toggle"><input type="checkbox" id="wk-inc-share" ${wk.includeShare ? "checked" : ""} />إدراج</label>
                    <button type="button" class="wk-btn-crimson" style="padding:6px 12px;font-size:0.74rem" data-wk-upload="share">${sharePoster.url ? "مرفوعة ✓" : "رفع"}</button>
                  </div>
                </div>
                ${sharePoster.dataUrl ? `<img class="wk-poster-img" src="${esc(sharePoster.dataUrl)}" alt="Power Share Poster" data-wk-zoom="share" />` : `<div style="aspect-ratio:1600/960;display:flex;align-items:center;justify-content:center;color:var(--text-muted)">جاري الرسم...</div>`}
                <div class="wk-poster-foot">
                  <span>${sharePoster.sizeKb ? `${sharePoster.sizeKb} KB · JPEG` : "1600×960"}</span>
                  <div style="display:flex;gap:6px">
                    ${sharePoster.url ? `<button type="button" class="wk-mini-btn" data-wk-copy="${esc(sharePoster.url)}" data-wk-msg="تم نسخ رابط الصورة المباشر ✓">نسخ الرابط</button>` : ""}
                    <button type="button" class="wk-mini-btn" data-wk-dl="share">تحميل</button>
                  </div>
                </div>
              </div>

              <div class="wk-poster-card">
                <div class="wk-poster-top">
                  <div>
                    <strong>5. لوحة المعارك الحاسمة والاستنزاف (جديد)</strong>
                    <small>خريطة أبرز المعارك والأقاليم وتكلفة استنزاف العدو</small>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <label class="wk-poster-toggle"><input type="checkbox" id="wk-inc-battles" ${wk.includeBattles ? "checked" : ""} />إدراج</label>
                    <button type="button" class="wk-btn-crimson" style="padding:6px 12px;font-size:0.74rem" data-wk-upload="battles">${battlesPoster.url ? "مرفوعة ✓" : "رفع"}</button>
                  </div>
                </div>
                ${battlesPoster.dataUrl ? `<img class="wk-poster-img" src="${esc(battlesPoster.dataUrl)}" alt="Decisive Battles Poster" data-wk-zoom="battles" />` : `<div style="aspect-ratio:1600/960;display:flex;align-items:center;justify-content:center;color:var(--text-muted)">جاري الرسم...</div>`}
                <div class="wk-poster-foot">
                  <span>${battlesPoster.sizeKb ? `${battlesPoster.sizeKb} KB · JPEG` : "1600×960"}</span>
                  <div style="display:flex;gap:6px">
                    ${battlesPoster.url ? `<button type="button" class="wk-mini-btn" data-wk-copy="${esc(battlesPoster.url)}" data-wk-msg="تم نسخ رابط الصورة المباشر ✓">نسخ الرابط</button>` : ""}
                    <button type="button" class="wk-mini-btn" data-wk-dl="battles">تحميل</button>
                  </div>
                </div>
              </div>

              <div class="wk-poster-card">
                <div class="wk-poster-top">
                  <div>
                    <strong>6. سجل مسار الدعم المالي للخارج (جديد)</strong>
                    <small>تدفق العملات من دول التحالف الممولة نحو المستلمين</small>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <label class="wk-poster-toggle"><input type="checkbox" id="wk-inc-aid" ${wk.includeAid ? "checked" : ""} />إدراج</label>
                    <button type="button" class="wk-btn-crimson" style="padding:6px 12px;font-size:0.74rem" data-wk-upload="aid">${aidPoster.url ? "مرفوعة ✓" : "رفع"}</button>
                  </div>
                </div>
                ${aidPoster.dataUrl ? `<img class="wk-poster-img" src="${esc(aidPoster.dataUrl)}" alt="Financial Aid Ledger Poster" data-wk-zoom="aid" />` : `<div style="aspect-ratio:1600/960;display:flex;align-items:center;justify-content:center;color:var(--text-muted)">جاري الرسم...</div>`}
                <div class="wk-poster-foot">
                  <span>${aidPoster.sizeKb ? `${aidPoster.sizeKb} KB · JPEG` : "1600×960"}</span>
                  <div style="display:flex;gap:6px">
                    ${aidPoster.url ? `<button type="button" class="wk-mini-btn" data-wk-copy="${esc(aidPoster.url)}" data-wk-msg="تم نسخ رابط الصورة المباشر ✓">نسخ الرابط</button>` : ""}
                    <button type="button" class="wk-mini-btn" data-wk-dl="aid">تحميل</button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Dual-Language Studio & Accurate WarEra Mention Helper -->
          <div class="wk-panel">
            <div class="wk-panel-head">
              <h4>استوديو ومحرر التقرير الحربي الأسبوعي (عربي + إنجليزي)</h4>
              <span>بدون خط أزرق تحت الكلام · الخط فقط تحت العناوين الرئيسية</span>
            </div>

            <!-- Theme, Layout Shape, Size Saver & Text Size Bar -->
            <div class="wk-style-bar">
              <div class="wk-style-group">
                <span class="wk-style-lbl">الألوان (${esc(activeTheme.label)}):</span>
                ${THEME_KEYS.map((tk) => `<button type="button" class="wk-swatch ${wk.theme === tk ? "active" : ""}" data-wk-theme="${tk}" style="background:${THEMES[tk].swatch}" title="${esc(THEMES[tk].label)}"></button>`).join("")}
                <button type="button" class="wk-mini-btn" id="wk-cycle-theme" title="تبديل عشوائي بين الألوان والأشكال">تغيير الشكل والألوان</button>
              </div>
              <div class="wk-style-group">
                <span class="wk-style-lbl">الشكل:</span>
                <select id="wk-layout-style" class="p2-select" style="width:auto;font-size:0.75rem;padding:4px 8px">
                  ${LAYOUT_STYLES.map(([k, lbl]) => `<option value="${k}" ${wk.layoutStyle === k ? "selected" : ""}>${esc(lbl)}</option>`).join("")}
                </select>
              </div>
              <div class="wk-style-group">
                <span class="wk-style-lbl">حجم النص:</span>
                <select id="wk-text-scale" class="p2-select" style="width:auto;font-size:0.75rem;padding:4px 8px">
                  ${TEXT_SCALES.map(([k, lbl]) => `<option value="${k}" ${wk.textScale === k ? "selected" : ""}>${esc(lbl)}</option>`).join("")}
                </select>
              </div>
              <div class="wk-style-group">
                <label class="wk-poster-toggle" title="ضغط الصور إلى ≤42 KB للوحة لتفادي حد 2048 KB نهائياً"><input type="checkbox" id="wk-size-saver" ${wk.sizeSaver ? "checked" : ""} />ضغط فائق للصور (≤42KB)</label>
                <label class="wk-poster-toggle"><input type="checkbox" id="wk-inc-sources" ${wk.includeSources ? "checked" : ""} />سطر المصادر</label>
                <label class="wk-poster-toggle" title="اختصار قائمة الشرف إلى 5 مقاتلين والمعارك إلى 3"><input type="checkbox" id="wk-compact-text" ${wk.compactText ? "checked" : ""} />اختصار القوائم</label>
              </div>
              <div class="wk-style-group" style="margin-inline-start:auto">
                <input id="wk-imgbb-key" type="password" class="p2-input mono" style="width:170px;font-size:0.72rem;padding:4px 8px" placeholder="مفتاح imgbb (اختياري)" value="${esc(wk.imgbbApiKey)}" title="أضف مفتاح imgbb المجاني ليصبح حجم المقال ~10 KB فقط" />
              </div>
            </div>

            <!-- Live WarEra 2048KB Size Meter -->
            <div class="wk-size-meter ${sizeCls}">
              <div>
                حجم المقال المتوقع: <strong class="mono">${metrics.payloadKb} KB / ${WARERA_MAX_KB} KB</strong>
                · النص: <strong class="mono">${metrics.textKb} KB</strong>
                · اللوحات المفعّلة: <strong class="mono">${metrics.kinds.length}/6 (${metrics.boardsKb} KB)</strong>
                · المرفوعة: <strong class="mono">${metrics.uploadedCount}/${metrics.kinds.length}</strong>
              </div>
              <span class="wk-size-badge">${
                metrics.payloadKb < 1000
                  ? `آمن تماماً — وفّرنا ${Math.max(0, 2040 - metrics.payloadKb)} KB عن الحد ✓`
                  : metrics.payloadKb < 1750
                    ? "ضمن الحد المسموح ✓"
                    : "قريب من 2048 KB — عطّل لوحة أو فعّل الضغط"
              }</span>
            </div>

            <div class="wk-copy-bar">
              <div class="wk-lang-seg">
                <button type="button" class="wk-lang-btn ${curLang === "ar" ? "active" : ""}" data-wk-lang="ar">العربية</button>
                <button type="button" class="wk-lang-btn ${curLang === "en" ? "active" : ""}" data-wk-lang="en">English</button>
              </div>
              <button type="button" class="wk-btn-crimson" id="wk-copy-raw" ${wk.uploading ? "disabled" : ""}>${wk.uploading ? "جاري الرفع والنسخ..." : "نسخ HTML جاهز مع الصور (الأفضل — بدون خط تحت الكلام)"}</button>
              <button type="button" class="wk-mini-btn" id="wk-copy-full" ${wk.uploading ? "disabled" : ""}>نسخ غني (Rich Paste)</button>
              <button type="button" class="wk-mini-btn" id="wk-copy-plain">نسخ النص وحده (بدون رموز)</button>
              <select id="wk-mention-mode" class="p2-select" style="width:auto;font-size:0.75rem;padding:5px 8px" title="صيغة المنشن داخل المقال">
                ${MENTION_MODES.map(([k, lbl]) => `<option value="${k}" ${wk.mentionMode === k ? "selected" : ""}>${esc(lbl)}</option>`).join("")}
              </select>
            </div>

            <div class="wk-notice">
              تم حل تحذير الحد الأقصى (<strong>2048 KB</strong>): الصور تُضغط الآن إلى <strong>≤42 KB للوحة</strong> والمصادر اختُصرت لسطر واحد أنيق، ويمكنك إلغاء إدراج أي لوحة غير مطلوبة من مربعات «إدراج» أو إضافة مفتاح <code>imgbb</code> المجاني ليصبح المقال <strong>${metrics.ifAllUploadedKb} KB</strong> فقط.
            </div>

            <!-- Himegimi Verified WarEra Mention Box -->
            <div class="wk-mention-box" style="margin-bottom:12px">
              <div class="wk-mention-head">
                <strong>منشن اللاعبين والوحدات والدول (${(d.topFighters || []).length} مقاتلين)</strong>
                <div class="wk-mention-btns">
                  <button type="button" class="wk-mention-btn-primary" id="wk-copy-all-colon">نسخ منشن كل اللاعبين (:/user/ID)</button>
                  <button type="button" class="wk-mini-btn" id="wk-copy-all-lines">سطر لكل لاعب (للمقال)</button>
                  <button type="button" class="wk-mini-btn" id="wk-copy-all-mus">منشن الوحدات (@mu:ID)</button>
                  <button type="button" class="wk-mini-btn" id="wk-copy-all-countries">منشن الدول (@country:ID)</button>
                  <button type="button" class="wk-mini-btn" id="wk-copy-all-at">معرّفات (@ID)</button>
                  <button type="button" class="wk-mini-btn" id="wk-toggle-guide">${wk.showMentionGuide ? "إخفاء الدليل" : "دليل منشن المقال"}</button>
                </div>
              </div>
              <div class="wk-mention-guide">
                <strong>الخلاصة المؤكدة من تجربتك داخل WarEra:</strong>
                منشن <strong>الدول (<code>@country:ID</code>)</strong> و<strong>الوحدات العسكرية (<code>@mu:ID</code>)</strong> يعملان مباشرة داخل المقال عند اللصق عبر زر <strong>HTML جاهز</strong>.
                أما منشن <strong>اللاعبين (<code>:/user/ID</code>)</strong> فيتحول أحياناً إلى شريط رمادي فارغ داخل سطور المقال المنسّقة، لذلك يعرض المقال أسماء الأبطال <strong>بخط عريض واضح</strong> وتجد أزرار نسخ <code>:/user/ID</code> أدناه جاهزة للتعليق الأول (أو يمكنك تجربة خيار «سطر مستقل» من القائمة).
                ${wk.showMentionGuide ? `
                  <table class="wk-mention-table">
                    <thead><tr><th>النوع</th><th>الصيغة العاملة داخل المقال</th><th>ملاحظة</th></tr></thead>
                    <tbody>
                      <tr><td>لاعب (Player)</td><td><code>:/user/ID</code></td><td>بدون مسافة/Enter بعده، احفظ كمسودة ثم حدّث الصفحة</td></tr>
                      <tr><td>شركة (Company)</td><td><code>:/company/ID</code></td><td>نفس خدعة اللاعب (نقطتان قبل المسار)</td></tr>
                      <tr><td>وحدة عسكرية (MU)</td><td><code>@mu:ID</code></td><td>تعمل مباشرة</td></tr>
                      <tr><td>دولة (Country)</td><td><code>@country:ID</code></td><td>تعمل مباشرة</td></tr>
                      <tr><td>إقليم (Region)</td><td><code>@region:ID</code></td><td>تعمل مباشرة</td></tr>
                      <tr><td>معركة (Battle)</td><td><code>@battle:ID</code></td><td>تعمل مباشرة</td></tr>
                      <tr><td>حزب (Party)</td><td><code>@party:ID</code></td><td>تعمل مباشرة</td></tr>
                      <tr><td>تحالف (Alliance)</td><td><code>@ally:ID</code></td><td>تعمل مباشرة</td></tr>
                      <tr><td>مقال (Article)</td><td><code>@article:ID</code></td><td>تعمل مباشرة</td></tr>
                    </tbody>
                  </table>
                ` : ""}
              </div>
            </div>

            <!-- Editor Toolbar -->
            <div class="wk-toolbar">
              <button type="button" class="wk-tb-btn" data-wk-cmd="bold"><strong>B</strong></button>
              <button type="button" class="wk-tb-btn" data-wk-cmd="italic"><em>I</em></button>
              <button type="button" class="wk-tb-btn" data-wk-fmt="H3">عنوان</button>
              <button type="button" class="wk-tb-btn" data-wk-fmt="P">فقرة</button>
              <button type="button" class="wk-tb-btn" data-wk-fmt="BLOCKQUOTE">اقتباس</button>
              <button type="button" class="wk-tb-btn" data-wk-cmd="insertHorizontalRule">فاصل</button>
              <button type="button" class="wk-tb-btn" data-wk-cmd="justifyRight">يمين</button>
              <button type="button" class="wk-tb-btn" data-wk-cmd="justifyCenter">وسط</button>
              <button type="button" class="wk-tb-btn" data-wk-cmd="undo">↶</button>
              <button type="button" class="wk-tb-btn" data-wk-cmd="redo">↷</button>
              <select id="wk-fsize" class="wk-tb-sel">
                <option value="">Tt الحجم</option>
                ${FONT_SIZES.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}
              </select>
              ${WARERA_COLORS.map((c) => `<button type="button" class="wk-color-btn" data-wk-color="${c}" style="background:${c}" title="${c}"></button>`).join("")}
              <span style="margin-inline-start:auto;font-size:0.73rem;color:#9ab0c4">${wordCount} كلمة</span>
              <button type="button" class="wk-tb-btn" id="wk-reset-html">استعادة الأصل</button>
            </div>
            <div id="wk-editor" class="wk-editor" contenteditable="true" dir="${curLang === "ar" ? "rtl" : "ltr"}" style="text-align:${curLang === "ar" ? "right" : "left"}">${hydrateEditorPreview(curHtml, curLang)}</div>
          </div>
        `}

        <!-- Weekly Archive -->
        <div class="wk-panel">
          <div class="wk-panel-head">
            <h4>أرشيف التقارير الحربية الأسبوعية (${wk.archive.length})</h4>
            <span>محفوظ محلياً ومتزامن مع الخادم (نسخة عربية + English)</span>
          </div>
          ${!wk.archive.length
            ? `<div style="font-size:0.82rem;color:var(--text-muted)">لم يُحفظ أي تقرير أسبوعي بعد. اضغط «حفظ في الأرشيف» لحفظ نسختي هذا الأسبوع.</div>`
            : wk.archive.map((it) => `
              <div class="wk-arch-row">
                <div>
                  <div class="wk-arch-title">أسبوع ${esc(it.weekStart)} إلى ${esc(it.weekEnd)} · العدد ${it.issueNumber || 1}</div>
                  <div class="wk-arch-sub">أفضل دولة: ${esc(it.topCountry)} · المتصدر: ${esc(it.topPlayer)} · ${it.eventsCount || 0} حدث مرصود</div>
                </div>
                <div class="wk-arch-btns">
                  <button type="button" class="wk-mention-btn-primary" style="padding:5px 10px;font-size:0.73rem" data-wk-arcopy="${esc(it.id)}" data-wk-arlang="ar">نسخ عربي</button>
                  <button type="button" class="wk-mini-btn" data-wk-arcopy="${esc(it.id)}" data-wk-arlang="en">نسخ English</button>
                  <button type="button" class="wk-mini-btn" style="color:#f87171" data-wk-ardel="${esc(it.id)}">حذف</button>
                </div>
              </div>
            `).join("")}
        </div>
      </div>
    `;
  }

  /* ===================== BIND EVENTS ===================== */
  function bindDynamic(root) {
    if (!wk.authChecked) {
      checkAuth();
      return;
    }

    root.querySelectorAll("[data-wk-amode]").forEach((b) =>
      b.addEventListener("click", () => { wk.authMode = b.dataset.wkAmode; wk.authErr = ""; rerender(); }),
    );
    root.querySelector("#wk-auth-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (wk.authMode === "code") {
        submitAuth({
          accessCode: root.querySelector("#wk-code")?.value?.trim() || "",
          publisherName: root.querySelector("#wk-pub-name")?.value?.trim() || "7ayawi",
        });
      } else {
        submitAuth({ apiKey: root.querySelector("#wk-apikey")?.value?.trim() || "" });
      }
    });

    root.querySelector("#wk-refresh")?.addEventListener("click", () => fetchWeeklyReport(true));
    root.querySelector("#wk-gen-empty")?.addEventListener("click", () => fetchWeeklyReport(false));
    root.querySelector("#wk-save-archive")?.addEventListener("click", saveToArchive);

    const rebuildStyled = (redrawThemedPosters = false) => {
      if (!wk.data) return rerender();
      wk.htmlAr = buildArticleHtml("ar");
      wk.htmlEn = buildArticleHtml("en");
      wk.editedAr = false;
      wk.editedEn = false;
      if (redrawThemedPosters) {
        for (const k of ["cover", "share", "battles", "aid"]) {
          wk.posters[k].ar.url = "";
          wk.posters[k].en.url = "";
        }
        Promise.all([
          drawCoverPoster(wk.lang),
          drawSharePoster(wk.lang),
          drawBattlesPoster(wk.lang),
          drawAidPoster(wk.lang),
        ]).then(() => rerender());
      } else {
        rerender();
      }
    };

    root.querySelector("#wk-issue-num")?.addEventListener("change", (e) => {
      wk.issueNumber = Math.max(1, Math.min(9999, Number(e.target.value || 1)));
      persistPrefs();
      if (wk.data) {
        if (!wk.editedAr) wk.htmlAr = buildArticleHtml("ar");
        if (!wk.editedEn) wk.htmlEn = buildArticleHtml("en");
        for (const k of ["cover", "honor", "harvest", "share", "battles", "aid"]) {
          wk.posters[k].ar.url = "";
          wk.posters[k].en.url = "";
        }
        renderPostersForLang(wk.lang);
      }
    });

    root.querySelectorAll("[data-wk-theme]").forEach((b) =>
      b.addEventListener("click", () => {
        const next = b.dataset.wkTheme;
        if (!THEMES[next] || next === wk.theme) return;
        wk.theme = next;
        persistPrefs();
        rebuildStyled(true);
        toast(`تم تطبيق ألوان «${THEMES[next].label}» وتحديث الغلاف والمخططات ✓`);
      }),
    );

    root.querySelector("#wk-cycle-theme")?.addEventListener("click", () => {
      const idx = (THEME_KEYS.indexOf(wk.theme) + 1) % THEME_KEYS.length;
      const lIdx = (LAYOUT_STYLES.findIndex(([k]) => k === wk.layoutStyle) + 1) % LAYOUT_STYLES.length;
      wk.theme = THEME_KEYS[idx];
      wk.layoutStyle = LAYOUT_STYLES[lIdx][0];
      persistPrefs();
      rebuildStyled(true);
      toast(`تم تغيير الشكل إلى «${THEMES[wk.theme].label}» + «${LAYOUT_STYLES[lIdx][1]}» ✓`);
    });

    root.querySelector("#wk-layout-style")?.addEventListener("change", (e) => {
      wk.layoutStyle = e.target.value;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-text-scale")?.addEventListener("change", (e) => {
      wk.textScale = e.target.value;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-inc-cover")?.addEventListener("change", (e) => {
      wk.includeCover = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-inc-harvest")?.addEventListener("change", (e) => {
      wk.includeHarvest = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-inc-honor")?.addEventListener("change", (e) => {
      wk.includeHonor = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-inc-share")?.addEventListener("change", (e) => {
      wk.includeShare = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-inc-battles")?.addEventListener("change", (e) => {
      wk.includeBattles = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-inc-aid")?.addEventListener("change", (e) => {
      wk.includeAid = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-inc-sources")?.addEventListener("change", (e) => {
      wk.includeSources = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-compact-text")?.addEventListener("change", (e) => {
      wk.compactText = !!e.target.checked;
      persistPrefs();
      rebuildStyled(false);
    });

    root.querySelector("#wk-size-saver")?.addEventListener("change", async (e) => {
      wk.sizeSaver = !!e.target.checked;
      persistPrefs();
      for (const k of ["cover", "honor", "harvest", "share", "battles", "aid"]) {
        wk.posters[k].ar.url = "";
        wk.posters[k].en.url = "";
      }
      if (wk.data) await renderPostersForLang(wk.lang);
      toast(wk.sizeSaver ? "تم تفعيل الضغط الفائق للصور (≤42 KB للوحة) ✓" : "تم التبديل للدقة العالية (~95 KB للوحة).");
    });

    root.querySelector("#wk-imgbb-key")?.addEventListener("change", (e) => {
      wk.imgbbApiKey = (e.target.value || "").trim();
      persistPrefs();
      toast(wk.imgbbApiKey ? "تم حفظ مفتاح imgbb بنجاح ✓" : "تم مسح مفتاح imgbb المخصص.");
    });

    root.querySelectorAll("[data-wk-lang]").forEach((b) =>
      b.addEventListener("click", async () => {
        const nextLang = b.dataset.wkLang === "en" ? "en" : "ar";
        if (nextLang === wk.lang) return;
        wk.lang = nextLang;
        persistPrefs();
        rerender();
        if (wk.data && ["cover", "honor", "harvest", "share", "battles", "aid"].some((k) => !wk.posters[k]?.[nextLang]?.dataUrl)) {
          await renderPostersForLang(nextLang);
        }
      }),
    );

    root.querySelector("#wk-mention-mode")?.addEventListener("change", (e) => {
      wk.mentionMode = e.target.value;
      persistPrefs();
      if (wk.data) {
        wk.htmlAr = buildArticleHtml("ar");
        wk.htmlEn = buildArticleHtml("en");
        wk.editedAr = false;
        wk.editedEn = false;
      }
      rerender();
      if (wk.mentionMode === "article_user_colon") {
        toast("وضع تجريبي: سيوضع :/user/ID في سطر مستقل بدون تنسيق أسفل كل مقاتل.");
      } else if (wk.mentionMode === "hybrid_live") {
        toast("تم تفعيل الوضع الأفضل: @country و @mu منشن حي + أسماء الأبطال واضحة ✓");
      }
    });

    root.querySelectorAll("[data-wk-copy]").forEach((b) =>
      b.addEventListener("click", async () => {
        const ok = await copyText(b.dataset.wkCopy || "");
        toast(ok ? b.dataset.wkMsg || "تم النسخ ✓" : "تعذر النسخ");
      }),
    );

    root.querySelector("#wk-copy-all-colon")?.addEventListener("click", async () => {
      const str = (wk.data?.topFighters || []).map((f) => `:/user/${f.id}`).join(" ");
      const ok = await copyText(str);
      toast(ok ? "تم نسخ منشن كل اللاعبين (:/user/ID) بدون مسافة بالنهاية ✓" : "تعذر النسخ");
    });
    root.querySelector("#wk-copy-all-lines")?.addEventListener("click", async () => {
      const str = (wk.data?.topFighters || []).map((f, i) => `${i + 1}. :/user/${f.id}`).join("\n");
      const ok = await copyText(str);
      toast(ok ? "تم نسخ القائمة — الصقها في المسودة ثم حدّث الصفحة لتتحول لبطاقات حية!" : "تعذر النسخ");
    });
    root.querySelector("#wk-copy-all-mus")?.addEventListener("click", async () => {
      const str = (wk.data?.topMus || []).map((m) => `@mu:${m.id}`).join(" ");
      const ok = await copyText(str);
      toast(ok ? "تم نسخ منشن الوحدات (@mu:ID) ✓" : "تعذر النسخ");
    });
    root.querySelector("#wk-copy-all-countries")?.addEventListener("click", async () => {
      const str = (wk.data?.topCountries || []).map((c) => `@country:${c.id}`).join(" ");
      const ok = await copyText(str);
      toast(ok ? "تم نسخ منشن الدول (@country:ID) ✓" : "تعذر النسخ");
    });
    root.querySelector("#wk-copy-all-at")?.addEventListener("click", async () => {
      const str = (wk.data?.topFighters || []).map((f) => `@${f.id}`).join(" ");
      const ok = await copyText(str);
      toast(ok ? "تم نسخ @ID (للدردشة فقط — داخل المقال استخدم :/user/ID)" : "تعذر النسخ");
    });
    root.querySelector("#wk-toggle-guide")?.addEventListener("click", () => {
      wk.showMentionGuide = !wk.showMentionGuide;
      rerender();
    });

    root.querySelectorAll("[data-wk-upload]").forEach((b) =>
      b.addEventListener("click", async () => {
        const kind = b.dataset.wkUpload;
        try {
          toast("جاري رفع اللوحة إلى imgbb...");
          await uploadPoster(kind, wk.lang);
          rerender();
          toast("تم رفع اللوحة بنجاح ✓");
        } catch (err) {
          toast(err?.message || "تعذر رفع اللوحة.");
        }
      }),
    );

    root.querySelectorAll("[data-wk-dl]").forEach((b) =>
      b.addEventListener("click", () => {
        const kind = b.dataset.wkDl;
        const p = wk.posters[kind]?.[wk.lang];
        if (!p?.dataUrl) return;
        const a = document.createElement("a");
        a.href = p.dataUrl;
        a.download = `weekly-war-${kind}-${wk.lang}-${wk.data?.weekEnd || "latest"}.jpg`;
        a.click();
      }),
    );

    root.querySelectorAll("[data-wk-zoom]").forEach((img) =>
      img.addEventListener("click", () => {
        const kind = img.dataset.wkZoom;
        const titles = {
          cover: "غلاف القمة والمواجهات الأسبوعية",
          honor: "لوحة الشرف الأسبوعية",
          harvest: "حصاد التحالف الأسبوعي",
          share: "مخطط حصص القوة والمساهمة",
          battles: "لوحة المعارك الحاسمة والاستنزاف",
          aid: "سجل مسار الدعم المالي للخارج",
        };
        const p = wk.posters[kind]?.[wk.lang];
        if (p?.dataUrl) openLightbox(p.dataUrl, titles[kind] || "لوحة التقرير الأسبوعي");
      }),
    );

    // Editor wiring
    const editor = root.querySelector("#wk-editor");
    if (editor) {
      editor.addEventListener("input", () => {
        const raw = dehydrateEditorDom(editor);
        if (wk.lang === "ar") { wk.htmlAr = raw; wk.editedAr = true; }
        else { wk.htmlEn = raw; wk.editedEn = true; }
      });
    }

    root.querySelectorAll("[data-wk-cmd]").forEach((b) =>
      b.addEventListener("click", () => {
        editor?.focus();
        document.execCommand(b.dataset.wkCmd, false, null);
        if (editor) {
          const raw = dehydrateEditorDom(editor);
          if (wk.lang === "ar") { wk.htmlAr = raw; wk.editedAr = true; }
          else { wk.htmlEn = raw; wk.editedEn = true; }
        }
      }),
    );
    root.querySelectorAll("[data-wk-fmt]").forEach((b) =>
      b.addEventListener("click", () => {
        editor?.focus();
        document.execCommand("formatBlock", false, b.dataset.wkFmt);
        if (editor) {
          const raw = dehydrateEditorDom(editor);
          if (wk.lang === "ar") { wk.htmlAr = raw; wk.editedAr = true; }
          else { wk.htmlEn = raw; wk.editedEn = true; }
        }
      }),
    );
    root.querySelector("#wk-fsize")?.addEventListener("change", (e) => {
      const val = e.target.value;
      if (!val || !editor) return;
      editor.focus();
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const span = document.createElement("span");
        span.style.fontSize = val;
        try { range.surroundContents(span); } catch { span.appendChild(range.extractContents()); range.insertNode(span); }
        const raw = dehydrateEditorDom(editor);
        if (wk.lang === "ar") { wk.htmlAr = raw; wk.editedAr = true; }
        else { wk.htmlEn = raw; wk.editedEn = true; }
      }
      e.target.value = "";
    });
    root.querySelectorAll("[data-wk-color]").forEach((b) =>
      b.addEventListener("click", () => {
        editor?.focus();
        document.execCommand("foreColor", false, b.dataset.wkColor);
        if (editor) {
          const raw = dehydrateEditorDom(editor);
          if (wk.lang === "ar") { wk.htmlAr = raw; wk.editedAr = true; }
          else { wk.htmlEn = raw; wk.editedEn = true; }
        }
      }),
    );
    root.querySelector("#wk-reset-html")?.addEventListener("click", () => {
      if (!wk.data) return;
      if (wk.lang === "ar") { wk.htmlAr = buildArticleHtml("ar"); wk.editedAr = false; }
      else { wk.htmlEn = buildArticleHtml("en"); wk.editedEn = false; }
      rerender();
      toast("تمت استعادة النص الأصلي.");
    });

    root.querySelector("#wk-copy-raw")?.addEventListener("click", copyRawHtmlWithPosters);
    root.querySelector("#wk-copy-full")?.addEventListener("click", copyFullArticle);
    root.querySelector("#wk-copy-plain")?.addEventListener("click", async () => {
      const raw = wk.lang === "ar" ? wk.htmlAr : wk.htmlEn;
      const ok = await copyText(htmlToPlainText(raw));
      toast(ok ? "تم نسخ النص وحده بدون رموز ✓" : "تعذر النسخ");
    });

    root.querySelectorAll("[data-wk-arcopy]").forEach((b) =>
      b.addEventListener("click", async () => {
        const it = wk.archive.find((x) => x.id === b.dataset.wkArcopy);
        if (!it) return;
        const lang = b.dataset.wkArlang === "en" ? "en" : "ar";
        const html = lang === "ar" ? it.htmlAr : it.htmlEn;
        if (!html) return toast("النسخة غير متوفرة في هذا الأرشيف.");
        const ok = await copyText(html);
        toast(ok ? (lang === "ar" ? "تم نسخ HTML العربي الجاهز ✓" : "Copied ready English HTML ✓") : "تعذر النسخ");
      }),
    );
    root.querySelectorAll("[data-wk-ardel]").forEach((b) =>
      b.addEventListener("click", () => deleteArchiveItem(b.dataset.wkArdel)),
    );
  }

  window.WeeklyReport = {
    configure(h) { wk.helpers = { ...wk.helpers, ...h }; },
    renderSection,
    bindDynamic,
  };
})();
