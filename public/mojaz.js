/* Mojaz (الموجز اليومي — وزارة الإعلام)
 * Exclusive to: 7ayawi, Iraqi President, Iraqi VP, Iraqi Minister of Media,
 * ALL sitting Presidents in WarEra, or EDITOR_PASSCODE / MEDIA_ACCESS_CODE / ADMIN_PASSCODE.
 * Generates daily Iraq & Alliance briefing matching WarEra TipTap/ProseMirror RTL HTML
 * + 6 archival newspaper & ops-room JPEG Canvas boards (<=155KB each, real country flags)
 * + imgbb server-side upload + 3 copy modes (Rich Paste, Raw HTML, Plain Text).
 */
(function () {
  "use strict";

  const PREFS_KEY = "mojaz_iraq_prefs_v3";
  const DRAFT_KEY = "mojaz_iraq_draft_v3";
  const EXTRA_IMGS_KEY = "mojaz_iraq_extra_imgs_v2";
  const SNAPSHOT_KEY = "mojaz_iraq_last_snap_v2";
  const ISSUES_KEY = "mojaz_iraq_issue_overrides_v1";
  const ARCHIVE_KEY = "mojaz_iraq_archive_v1";
  const WARERA_MAX_KB = 2048;

  // 5 distinct WarEra dark-mode editorial palettes (auto-rotates per issue number, or manual choice)
  const PALETTES = [
    { id: "gold", label: "ذهبي أرشيفي", head: "#D8B86A", num: "#D8B86A", win: "#6EC294", loss: "#E87A82", region: "#E3A07A", country: "#FAF6EE", body: "#E6EDF3", pact: "#6CC2D6" },
    { id: "emerald", label: "زمردي عراقي", head: "#6EC294", num: "#D8B86A", win: "#9EC27D", loss: "#E87A82", region: "#6CC2D6", country: "#FAF6EE", body: "#E6EDF3", pact: "#D8B86A" },
    { id: "sapphire", label: "أزرق ملكي", head: "#6BA6E6", num: "#6CC2D6", win: "#6EC294", loss: "#E87A82", region: "#D8B86A", country: "#FAF6EE", body: "#E6EDF3", pact: "#9B8AE6" },
    { id: "amethyst", label: "بنفسجي ليلي", head: "#9B8AE6", num: "#D68AC2", win: "#6EC294", loss: "#E87A82", region: "#E3A07A", country: "#FAF6EE", body: "#E6EDF3", pact: "#6CC2D6" },
    { id: "coral", label: "مرجاني دافئ", head: "#E3A07A", num: "#D8B86A", win: "#9EC27D", loss: "#D95F6C", region: "#6CC2D6", country: "#FAF6EE", body: "#E6EDF3", pact: "#6BA6E6" },
  ];

  const WARERA_ALLOWED_IMG_HOSTS = [
    /(^|\.)imgur\.com$/i,
    /(^|\.)giphy\.com$/i,
    /(^|\.)cloudinary\.com$/i,
    /(^|\.)postimages\.org$/i,
    /(^|\.)postimg\.cc$/i,
    /(^|\.)imgbb\.com$/i,
    /(^|\.)ibb\.co$/i,
    /(^|\.)imagebam\.com$/i,
  ];

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(2) + "k";
    return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  };
  const flagUrl = (code) => `https://flagcdn.com/w80/${String(code || "iq").toLowerCase()}.png`;
  const proxyImg = (url) => `/api/img-proxy?url=${encodeURIComponent(url)}`;
  // Bidirectional isolates matching working WarEra RTL HTML
  const rli = (s) => `\u2067${String(s)}\u2069`;
  const lri = (s) => `\u2066${String(s)}\u2069`;

  function isWarEraAllowedImg(url) {
    try {
      const u = new URL(String(url || "").trim());
      if (u.protocol !== "https:") return false;
      return WARERA_ALLOWED_IMG_HOSTS.some((re) => re.test(u.hostname));
    } catch { return false; }
  }

  const arRegionNames = (() => {
    try { return new Intl.DisplayNames(["ar"], { type: "region" }); } catch { return null; }
  })();
  function localCountryAr(c) {
    if (!c) return "—";
    if (c.nameAr && c.nameAr !== "—") return c.nameAr;
    const cc = String(c.code || "").toLowerCase();
    if (cc && /^[a-z]{2}$/.test(cc) && arRegionNames) {
      try {
        const res = arRegionNames.of(cc.toUpperCase());
        if (res && res.toLowerCase() !== cc) return res === "مالي" ? "جمهورية مالي" : res;
      } catch {}
    }
    return c.name || "—";
  }

  const TONES = [
    ["natural", "نشرة لاعب طبيعية"],
    ["field", "تقرير ميداني مختصر"],
    ["flash", "أخبار سريعة"],
    ["calm", "قراءة هادئة"],
    ["economy", "متابعة اقتصادية"],
    ["newspaper", "مقال جريدة خفيف"],
  ];

  const WARERA_COLORS = [
    "#E6EDF3", "#FAF6EE", "#E87A82", "#E3A07A", "#D8B86A", "#9EC27D",
    "#6EC294", "#6CC2D6", "#6BA6E6", "#9B8AE6", "#D68AC2", "#D95F6C",
  ];

  const WARERA_HIGHLIGHTS = [
    ["transparent", "بدون"],
    ["rgba(217,95,108,0.28)", "أحمر"],
    ["rgba(216,184,106,0.28)", "ذهبي"],
    ["rgba(110,194,148,0.28)", "أخضر"],
    ["rgba(108,194,214,0.28)", "سماوي"],
    ["rgba(155,138,230,0.28)", "بنفسجي"],
  ];

  const FONT_SIZES = [
    ["12px", "Tiny (12px)"],
    ["14px", "Small (14px)"],
    ["16px", "Normal (16px)"],
    ["20px", "Large (20px)"],
    ["24px", "Larger (24px)"],
    ["30px", "Huge (30px)"],
  ];

  const RADIO_SONGS = [
    { id: "nasam", label: "فيروز — نسم علينا الهوا", quote: "نَسَم علينا الهوى من مفرق الوادي...", url: "https://www.youtube.com/watch?v=3-M9oK4_mD8" },
    { id: "sanarja", label: "فيروز — سنرجع يوماً إلى حيّنا", quote: "سنرجع يوماً إلى حيّنا ونغرق في دافئات المنى...", url: "https://www.youtube.com/results?search_query=فيروز+سنرجع+يوما+الى+حينا" },
    { id: "rodani", label: "فيروز — ردني إلى بلادي", quote: "ردّني إلى بلادي...", url: "https://www.youtube.com/results?search_query=فيروز+ردني+الى+بلادي" },
    { id: "baghdad", label: "فيروز — بغداد والشعراء والصور", quote: "بغدادُ والشعراءُ والصورُ... ذهبُ الزمان وضوؤه العطِرُ.", url: "https://www.youtube.com/results?search_query=فيروز+بغداد+والشعراء+والصور" },
    { id: "zahrat", label: "فيروز — زهرة المدائن", quote: "لأجلكِ يا مدينة الصلاة أصلّي...", url: "https://www.youtube.com/results?search_query=فيروز+زهرة+المدائن" },
    { id: "talaa", label: "ناظم الغزالي — طالعة من بيت أبوها", quote: "طالعة من بيت أبوها، رايحة لبيت الجيران...", url: "https://www.youtube.com/results?search_query=ناظم+الغزالي+طالعة+من+بيت+ابوها" },
    { id: "mawtini", label: "تراث أصيل — نشيد موطني", quote: "موطني... الجلالُ والجمالُ والسناءُ والبهاءُ في رُباك.", url: "https://www.youtube.com/results?search_query=نشيد+موطني" },
  ];

  const BOARD_DEFS = [
    { id: "header", title: "لافتة الرأس الذهبية للتحالف", pos: "في أعلى بداية المقال", tag: "صورة 1 · الغلاف" },
    { id: "frontpage", title: "الصفحة الأولى · خبر اليوم", pos: "بعد المقدمة", tag: "صورة 2 · الصحيفة الرئيسية" },
    { id: "battles", title: "رادار المعارك والجبهات", pos: "بعد فقرة «المعارك والجبهات»", tag: "صورة 3 · الحرب والمعارك" },
    { id: "diplomacy", title: "النبض الدبلوماسي والمالية", pos: "بعد فقرة «الدبلوماسية والمالية»", tag: "صورة 4 · البرقيات" },
    { id: "indicators", title: "مؤشرات الدولة وميزان القوى", pos: "بعد فقرة «المؤشرات والتماسك»", tag: "صورة 5 · التحليل الاستراتيجي" },
    { id: "editor", title: "كلمة المحرر وإذاعة الصباح", pos: "في ختام المقال", tag: "صورة 6 · المحرر" },
  ];

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  const MOJAZ_MENTION_MODES = [
    ["hybrid_live", "منشن حي (@country / @ally / @mu) — شروط التقرير الأسبوعي"],
    ["names", "أسماء عربية واضحة فقط (بدون منشن)"],
  ];

  const defaultPrefs = {
    tone: "natural",
    itemCap: 6,
    songId: "nasam",
    customYoutubeUrl: "",
    paletteId: "auto", // auto | gold | emerald | sapphire | amethyst | coral
    mentionMode: "hybrid_live", // hybrid_live | names
    sizeSaver: true,
    imgbbApiKey: "",
    includeBoards: {
      header: true,
      frontpage: true,
      battles: true,
      diplomacy: true,
      indicators: true,
      editor: true,
    },
    sections: {
      situation: true,
      enemyDrain: true,
      watchFronts: true,
      topAlly: false,
      editorNote: true,
    },
  };

  const savedMojazPrefs = loadJson(PREFS_KEY, {});
  const mj = {
    session: null,
    token: "",
    authChecked: false,
    authMode: "code",
    authBusy: false,
    authErr: "",
    codeConfigured: false,

    data: null,
    selectedDate: "",
    loading: false,
    err: "",
    filter: "all",
    prefs: {
      ...defaultPrefs,
      ...savedMojazPrefs,
      sections: { ...defaultPrefs.sections, ...(savedMojazPrefs?.sections || {}) },
      includeBoards: { ...defaultPrefs.includeBoards, ...(savedMojazPrefs?.includeBoards || {}) },
    },
    issueOverrides: loadJson(ISSUES_KEY, {}), // { "2027-01-01": 1 }
    archive: loadJson(ARCHIVE_KEY, []), // up to 7 saved issues

    articleHtml: "", // Canonical template HTML with <!--IMG:id--> markers
    generated: false,
    rewriting: false,
    uploadingAll: false,
    uploadingId: "",
    audit: null,
    cover: {
      headline: "خلاصة أرقام العراق والتحالف اليومية",
      accent: "انتصارات",
      subtitle: "رصد مباشر بتوقيت بغداد لأبرز المعارك والبرقيات الدبلوماسية ومؤشرات الخزينة",
      balance: "ثبات وتنسيق داخل التحالف",
    },
    boards: [], // [{ id, title, pos, tag, dataUrl, sizeKb, uploadedUrl }]
    extraImages: loadJson(EXTRA_IMGS_KEY, []), // [{ id, title, pos, url }]
    helpers: {},
  };

  function toast(msg) {
    if (mj.helpers.showToast) return mj.helpers.showToast(msg);
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 3500);
  }
  function rerender() {
    if (mj.helpers.rerender) mj.helpers.rerender();
  }
  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    if (mj.token) h["Authorization"] = `Bearer ${mj.token}`;
    return h;
  }
  function savePrefs() { saveJson(PREFS_KEY, mj.prefs); }

  function formatArabicDate(isoDate) {
    if (!isoDate) return "—";
    try {
      const d = new Date(isoDate + "T12:00:00Z");
      return d.toLocaleDateString("ar-IQ", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Baghdad" });
    } catch { return isoDate; }
  }
  function formatArabicDateLong(isoDate) {
    if (!isoDate) return "—";
    try {
      const d = new Date(isoDate + "T12:00:00Z");
      return d.toLocaleDateString("ar-IQ", { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Baghdad" });
    } catch { return isoDate; }
  }
  function getIssueNumber(isoDate) {
    const key = isoDate || mj.selectedDate || "";
    const ov = Number(mj.issueOverrides?.[key]);
    if (Number.isFinite(ov) && ov >= 1) return Math.floor(ov);
    if (mj.data?.issueNumber && isoDate === mj.data.selectedDate) return mj.data.issueNumber;
    const base = new Date("2027-01-01T00:00:00Z").getTime();
    const cur = new Date((isoDate || "2027-01-01") + "T00:00:00Z").getTime();
    return Number.isNaN(cur) ? 1 : Math.max(1, Math.floor((cur - base) / 86400000) + 1);
  }
  function getActivePalette(issueNo) {
    const pid = mj.prefs.paletteId || "auto";
    if (pid === "auto") return PALETTES[(Math.max(1, Number(issueNo || 1)) - 1) % PALETTES.length];
    return PALETTES.find((p) => p.id === pid) || PALETTES[0];
  }
  function getCurrentSong() {
    return RADIO_SONGS.find((x) => x.id === mj.prefs.songId) || RADIO_SONGS[0];
  }
  function getYoutubeUrlForCopy() {
    const custom = String(mj.prefs.customYoutubeUrl || "").trim();
    if (/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(custom)) return custom;
    return getCurrentSong().url;
  }
  function getArticleTitle() {
    const no = getIssueNumber(mj.selectedDate || mj.data?.selectedDate);
    const hl = String(mj.cover.headline || "ملخص أخبار العراق والتحالف").trim();
    return `موجز العراق | العدد ${no} · ${hl}`;
  }
  function saveToArchive() {
    const dt = mj.selectedDate || mj.data?.selectedDate;
    if (!dt || !mj.articleHtml) return;
    const entry = {
      id: `${dt}-${Date.now()}`,
      date: dt,
      issueNumber: getIssueNumber(dt),
      title: getArticleTitle(),
      headline: mj.cover.headline,
      accent: mj.cover.accent,
      subtitle: mj.cover.subtitle,
      balance: mj.cover.balance,
      paletteId: mj.prefs.paletteId,
      articleHtml: mj.articleHtml,
      uploadedUrls: Object.fromEntries(mj.boards.filter((b) => b.uploadedUrl).map((b) => [b.id, b.uploadedUrl])),
      uploadedCount: mj.boards.filter((b) => b.uploadedUrl).length,
      at: Date.now(),
    };
    mj.archive = [entry, ...mj.archive.filter((x) => !(x.date === dt && x.issueNumber === entry.issueNumber))].slice(0, 7);
    saveJson(ARCHIVE_KEY, mj.archive);
  }
  function fmtDelta(v, isShort = false) {
    const n = Number(v || 0);
    if (!n) return "";
    const txt = isShort ? fmtShort(Math.abs(n)) : fmt(Math.abs(n));
    return n > 0 ? `▲ +${txt}` : `▼ -${txt}`;
  }

  /* ===================== AUTH ===================== */
  async function checkAuth() {
    try {
      const res = await fetch("/api/media-auth", { headers: authHeaders(), credentials: "same-origin", cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      mj.authChecked = true;
      mj.codeConfigured = Boolean(data.codeConfigured);
      mj.session = data.authenticated ? data.session : null;
      if (!data.authenticated) mj.token = "";
      else if (mj.session && !mj.data && !mj.loading) fetchEvents(false);
      rerender();
    } catch {
      mj.authChecked = true;
      rerender();
    }
  }

  async function submitAuth(payload) {
    mj.authBusy = true;
    mj.authErr = "";
    rerender();
    try {
      const res = await fetch("/api/media-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.authenticated) throw new Error(data.error || "تعذر تسجيل الدخول.");
      mj.token = data.token || "";
      mj.session = data.session;
      toast(`أهلاً ${data.session.username} (${data.session.roleLabel})`);
      fetchEvents(true);
    } catch (e) {
      mj.authErr = e.message || "خطأ في التحقق.";
    } finally {
      mj.authBusy = false;
      rerender();
    }
  }

  async function logoutAuth() {
    await fetch("/api/media-auth", { method: "DELETE", credentials: "same-origin" }).catch(() => {});
    mj.token = "";
    mj.session = null;
    mj.data = null;
    rerender();
  }

  /* ===================== EVENTS FETCH + MANUAL JSON IMPORT ===================== */
  function deriveDefaultCover(data) {
    const k = data?.kpis || {};
    const wins = Number(k.wins || 0);
    const losses = Number(k.losses || 0);
    const txTotal = Number(k.transferTotal || 0);
    const headline = wins > 0 || losses > 0
      ? `${wins} ${wins === 1 ? "انتصار" : "انتصارات"} ${losses === 0 ? "دون خسائر" : `مقابل ${losses} ${losses === 1 ? "خسارة" : "خسائر"}`} وتحويلات ${txTotal === 0 ? "صفرية" : `${fmtShort(txTotal)}`}`
      : `خلاصة أرقام العراق وتحالف ${data?.allianceName || "P.A.S.T.A."}`;
    const accent = wins > 0 ? "انتصارات" : "العراق";
    const arDate = formatArabicDate(data?.selectedDate || data?.todayBaghdad);
    const subtitle = `خلاصة أرقام العراق وتحالف ${data?.allianceName || "P.A.S.T.A."} ليوم ${arDate}`;
    const balance = `${wins} انتصارات مقابل ${losses} خسائر للتحالف و${k.openedByUs || 0} معارك جديدة فتحها`;
    return { headline, accent, subtitle, balance };
  }

  async function fetchEvents(force = false, dateOverride = "") {
    if (!mj.session || mj.loading) return;
    mj.loading = true;
    mj.err = "";
    const targetDate = dateOverride || mj.selectedDate || "";
    rerender();
    try {
      const qs = new URLSearchParams();
      if (targetDate) qs.set("date", targetDate);
      if (force) qs.set("refresh", "1");
      const res = await fetch(`/api/mojaz/events?${qs.toString()}`, { headers: authHeaders(), credentials: "same-origin", cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        mj.session = null;
        mj.token = "";
        throw new Error(data.error || "انتهت الجلسة، سجّل الدخول مجدداً.");
      }
      if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
      mj.data = data;
      mj.selectedDate = data.selectedDate || targetDate;
      mj.cover = deriveDefaultCover(data);
      const prev = loadJson(SNAPSHOT_KEY, null);
      if (!prev || prev.date !== data.todayBaghdad) {
        mj.data._prevSnap = prev;
        saveJson(SNAPSHOT_KEY, {
          date: data.todayBaghdad,
          treasury: data.kpis?.treasury || 0,
          population: data.kpis?.activeCitizens || data.kpis?.population || 0,
          alliesCount: data.kpis?.alliesCount || 0,
          eventsToday: data.kpis?.eventsToday || 0,
        });
      } else {
        mj.data._prevSnap = prev;
      }
    } catch (e) {
      mj.err = e.message || "تعذر جلب سجل أحداث WarEra.";
    } finally {
      mj.loading = false;
      rerender();
    }
  }

  function openManualJsonModal() {
    document.getElementById("mj-json-modal")?.remove();
    const wrap = document.createElement("div");
    wrap.id = "mj-json-modal";
    wrap.className = "p1-modal-backdrop";
    wrap.innerHTML = `
      <div class="p1-modal p1-modal-wide">
        <div class="p1-modal-head">
          <h3 style="margin:0;font-size:1rem">📥 استيراد عيّنة أحداث WarEra JSON خام يدوياً</h3>
          <button type="button" class="p1-btn xs" id="mj-j-close">✕</button>
        </div>
        <p class="muted" style="font-size:0.8rem">الصق مصفوفة أحداث خام (JSON) ليتم تحويلها وتوليد المقال واللوحات منها مباشرة دون انتظار API.</p>
        <textarea id="mj-j-input" class="sko-report-textarea" placeholder='[{"_id":"...","data":{"type":"battleEnded"},"createdAt":"2027-01-02T10:00:00Z"}]'></textarea>
        <div class="p1-modal-actions" style="margin-top:10px">
          <button type="button" class="p1-btn gold" id="mj-j-apply">تحليل وتوليد العدد</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.querySelector("#mj-j-close").addEventListener("click", () => wrap.remove());
    wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
    wrap.querySelector("#mj-j-apply").addEventListener("click", () => {
      try {
        const parsed = JSON.parse(wrap.querySelector("#mj-j-input").value.trim());
        const arr = Array.isArray(parsed) ? parsed : (parsed.items || parsed.events || []);
        if (!Array.isArray(arr) || !arr.length) throw new Error("المصفوفة فارغة");
        const today = new Date().toISOString().slice(0, 10);
        const norm = arr.slice(0, 60).map((ev, i) => ({
          id: String(ev._id || ev.id || `manual-${i}`),
          baghdadDate: today,
          baghdadTime: String(ev.baghdadTime || (ev.createdAt ? new Date(ev.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Baghdad", hour12: false }) : "12:00")),
          type: String(ev.data?.type || ev.type || "general"),
          typeAr: String(ev.typeAr || ev.data?.type || ev.type || "حدث مستورد"),
          category: ["battleEnded", "battleOpened", "warDeclared"].includes(ev.data?.type || ev.type) ? "battles"
            : ["countryMoneyTransfer", "bankruptcy"].includes(ev.data?.type || ev.type) ? "economy"
            : "diplomacy",
          scope: ev.scope || "iraq",
          sideRelation: ev.sideRelation || "neutral",
          countries: Array.isArray(ev.countries) ? ev.countries.filter((c) => typeof c === "object" && (c?.name || c?.nameAr)).map((c) => ({ ...c, nameAr: localCountryAr(c) })) : [],
          regionName: String(ev.regionName || ""),
          money: Number(ev.money || ev.data?.money || 0),
          summaryAr: String(ev.summaryAr || `حدث مستورد: ${ev.data?.type || ev.type || "عام"}`),
        }));
        mj.data = {
          ...(mj.data || {}),
          selectedDate: today,
          todayBaghdad: today,
          issueNumber: getIssueNumber(today),
          availableDates: [today],
          allianceName: mj.data?.allianceName || "P.A.S.T.A.",
          allianceMembers: mj.data?.allianceMembers || [{ id: "iq", code: "iq", name: "Iraq", nameAr: "العراق" }],
          kpis: { ...(mj.data?.kpis || { treasury: 0, dailyIncome: 0, population: 0, activeCitizens: 0, alliesCount: 0, warsCount: 0, development: 0, wins: 0, losses: 0, openedByUs: 0, openedAgainstUs: 0, transferTotal: 0, transferCount: 0 }), eventsToday: norm.length },
          enemyDrain: mj.data?.enemyDrain || { total: 0, count: 0, avg: 0, maxBattle: null },
          events: norm,
          capabilities: mj.data?.capabilities || { imgbbConfigured: false, geminiConfigured: false },
        };
        mj.cover = deriveDefaultCover(mj.data);
        wrap.remove();
        generateIssue();
        toast(`تم استيراد ${norm.length} حدث وتوليد العدد!`);
      } catch (e) {
        toast("خطأ في صيغة JSON: " + e.message);
      }
    });
  }

  /* ===================== WARERA RTL HTML BUILDER (Flat Spans + Live Mentions) ===================== */
  const sp = (color, txt, opts = {}) => {
    const styleParts = [`color: ${color}`];
    if (opts.size) styleParts.push(`font-size: ${opts.size}`);
    const inner = opts.bold ? `<strong>${txt}</strong>` : txt;
    return `<span style="${styleParts.join("; ")};">${inner}</span>`;
  };

  const splitMojazMentions = (rawText, size, color) => {
    const src = String(rawText ?? "");
    if (!src) return "";
    const mRe = /(\s*@(?:country|mu|ally|region|battle|party|article):[a-zA-Z0-9_-]+\s*)/g;
    const parts = [];
    let last = 0;
    let mm;
    while ((mm = mRe.exec(src)) !== null) {
      if (mm.index > last) {
        const chunk = src.slice(last, mm.index);
        if (chunk) parts.push(`<span style="color: ${color}; font-size: ${size};">${chunk}</span>`);
      }
      parts.push(` ${mm[0].trim()} `);
      last = mm.index + mm[0].length;
    }
    if (last < src.length) {
      const tail = src.slice(last);
      if (tail) parts.push(`<span style="color: ${color}; font-size: ${size};">${tail}</span>`);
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
        out.push(splitMojazMentions(src.slice(last, m.index), size, fallbackColor));
      }
      const styleStr = m[1] || "";
      const cMatch = styleStr.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
      const sMatch = styleStr.match(/(?:^|;)\s*font-size\s*:\s*([^;]+)/i);
      const bMatch = styleStr.match(/(?:^|;)\s*font-weight\s*:\s*(700|bold)/i);
      const c = (cMatch ? cMatch[1] : fallbackColor).trim();
      const sz = (sMatch ? sMatch[1] : size).trim();
      let body = m[2] || "";
      if (bMatch && !/^\s*<strong\b/i.test(body)) body = `<strong>${body}</strong>`;
      out.push(`<span style="color: ${c}; font-size: ${sz};">${body}</span>`);
      last = m.index + m[0].length;
    }
    if (last < src.length) {
      out.push(splitMojazMentions(src.slice(last), size, fallbackColor));
    }
    return out.join("").replace(/ {2,}/g, " ").replace(/ +$/, "");
  };

  const pRtl = (inner, align = "right", size = "16px", color = "#E6EDF3") =>
    `<p dir="rtl" style="text-align: ${align};">${flatSpans(inner, size, color)}</p>`;
  const h2Center = (inner, color = "#D8B86A") =>
    `<h2 dir="rtl" style="text-align: center;"><span style="color: ${color}; font-size: 28px;"><strong>${inner}</strong></span></h2>`;
  const h3Rtl = (inner, color = "#D8B86A") =>
    `<h3 dir="rtl" style="text-align: right;"><span style="color: ${color}; font-size: 22px;"><strong><u>${inner}</u></strong></span></h3>`;

  // Single-pass Arabic-safe entity & keyword highlighter using active rotating palette!
  function colorizeSafe(text, countriesList, regionsList, pal) {
    const P = pal || getActivePalette(getIssueNumber(mj.selectedDate));
    const raw = String(text || "");
    const cArr = [...new Set((countriesList || []).map((x) => String(x || "").trim()).filter((x) => x.length >= 2 && x !== "مالي"))];
    const rArr = [...new Set((regionsList || []).map((x) => String(x || "").trim()).filter((x) => x.length >= 2))];

    const tokens = [];
    const register = (label, color, bold = true) => {
      if (label) tokens.push({ label, color, bold });
    };
    cArr.forEach((c) => register(c, P.country, true));
    rArr.forEach((r) => register(r, P.region, true));
    register("إعلان حرب", P.loss, true);
    register("فسخ ميثاق دفاع مشترك", P.loss, true);
    register("فسخ ميثاق دفاع", P.loss, true);
    register("فسخ تحالف", P.loss, true);
    register("توقيع ميثاق دفاع مشترك", P.pact, true);
    register("ميثاق دفاع مشترك", P.pact, true);
    register("ميثاق دفاع", P.pact, true);
    register("اتفاق سلام", P.head, true);
    register("تحويل مالي", P.win, true);
    register("انتصارات", P.win, true);
    register("انتصاراً", P.win, true);
    register("انتصار", P.win, true);
    register("تنتصر على", P.win, true);
    register("خسائر", P.loss, true);
    register("خسارة", P.loss, true);
    register("إفلاس", P.loss, true);

    tokens.sort((a, b) => b.label.length - a.label.length);
    const byLabel = new Map();
    for (const t of tokens) if (!byLabel.has(t.label)) byLabel.set(t.label, t);

    const escaped = esc(raw);
    const tokenPattern = tokens.length
      ? tokens.map((t) => esc(t.label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")
      : "";
    const combined = tokenPattern
      ? new RegExp(`(\\$?\\d[\\d.,]*(?:\\s*:\\s*\\d{2})?[kKMB%]?)|(?:(^|[\\s،.·:()\\[\\]«»"']))(${tokenPattern})(?=$|[\\s،.·:()\\[\\]«»"'])`, "g")
      : /(\$?\d[\d.,]*(?:\s*:\s*\d{2})?[kKMB%]?)/g;

    return escaped.replace(combined, (full, numHit, pre, tokHit) => {
      if (numHit) return `${lri(sp(P.num, numHit, { bold: true }))}`;
      const meta = byLabel.get(tokHit);
      if (!meta) return full;
      return `${pre || ""}${sp(meta.color, tokHit, { bold: meta.bold })}`;
    });
  }

  function buildDeterministicArticle() {
    const d = mj.data;
    if (!d) return "";
    const cap = Number(mj.prefs.itemCap) || 6;
    const sec = mj.prefs.sections;
    const events = d.events || [];
    const issueNo = getIssueNumber(d.selectedDate);
    const pal = getActivePalette(issueNo);
    const arDate = formatArabicDate(d.selectedDate);
    const k = d.kpis || {};
    const prev = d._prevSnap;
    const diffMoney = prev ? (k.treasury || 0) - (prev.treasury || 0) : 0;
    const diffPop = prev ? (k.activeCitizens || 0) - (prev.population || 0) : 0;
    const drain = d.enemyDrain || { total: 0, count: 0, avg: 0, treasuryPct: 0, maxBattle: null };
    const coh = d.allianceCohesion || {};
    const song = getCurrentSong();
    const allyName = d.allianceName || "P.A.S.T.A.";

    const cNames = ["العراق", allyName];
    const rNames = [];
    for (const ev of events) {
      (ev.countries || []).forEach((c) => cNames.push(localCountryAr(c)));
      if (ev.regionName) rNames.push(ev.regionName);
    }
    const cz = (t) => colorizeSafe(t, cNames, rNames, pal);

    const useLiveMentions = (mj.prefs.mentionMode || "hybrid_live") === "hybrid_live";
    const mTok = (kind, id, fallbackStyled) => {
      const cleanId = String(id || "").trim();
      if (useLiveMentions && cleanId) return ` @${kind}:${esc(cleanId)} `;
      return fallbackStyled;
    };
    const cMent = (c, bold = true) => {
      if (!c) return sp(pal.country, "—", { bold });
      const label = localCountryAr(c);
      return mTok("country", c.id, sp(pal.country, esc(label), { bold }));
    };
    const iraqId = String(d.iraqId || d.allianceMembers?.find((m) => m.code === "iq")?.id || "");
    const iraqMent = () => mTok("country", iraqId, sp(pal.country, "العراق", { bold: true }));
    const allyMent = () => mTok("ally", d.allianceId, sp(pal.country, esc(allyName), { bold: true }));

    const formatEventLine = (e) => {
      const timeTok = sp(pal.num, e.baghdadTime, { bold: true });
      const muTok = e.mu?.id ? ` · ${mTok("mu", e.mu.id, sp(pal.pact, esc(e.mu.name || e.mu.id), { bold: true }))}` : "";
      const regTok = e.regionName ? ` (${sp(pal.region, esc(e.regionName), { bold: true })})` : "";
      const drainTok = e.enemyCost ? ` — استنزاف: ${sp(pal.num, fmtShort(e.enemyCost), { bold: true })}` : "";
      const cs = Array.isArray(e.countries) ? e.countries : [];

      if (e.type === "battleEnded" && e.winnerCountry && e.loserCountry) {
        return `▫️ ${timeTok} : ${cMent(e.winnerCountry)}\u00A0\u00A0${sp(pal.win, "تنتصر على", { bold: true })}\u00A0\u00A0${cMent(e.loserCountry)}${regTok}${muTok}${drainTok}`;
      }
      if (e.type === "battleOpened" && e.attackerCountry && e.defenderCountry) {
        return `▫️ ${timeTok} : ${cMent(e.attackerCountry)} ${cz("تفتح معركة ضد")} ${cMent(e.defenderCountry)}${regTok}${muTok}`;
      }
      if (e.type === "warDeclared" && cs.length >= 2) {
        return `▫️ ${timeTok} : ${sp(pal.loss, "إعلان حرب", { bold: true })} بين ${cMent(cs[0])} و ${cMent(cs[1])}`;
      }
      if (e.type === "peaceMade" && cs.length >= 2) {
        return `▫️ ${timeTok} : ${sp(pal.head, "اتفاق سلام", { bold: true })} بين ${cMent(cs[0])} و ${cMent(cs[1])}`;
      }
      if (e.type === "defensivePactFormed" && cs.length >= 2) {
        return `▫️ ${timeTok} : ${sp(pal.pact, "توقيع ميثاق دفاع مشترك", { bold: true })} بين ${cMent(cs[0])} و ${cMent(cs[1])}`;
      }
      if (e.type === "defensivePactBroken" && cs.length >= 2) {
        return `▫️ ${timeTok} : ${sp(pal.loss, "فسخ ميثاق دفاع مشترك", { bold: true })} بين ${cMent(cs[0])} و ${cMent(cs[1])}`;
      }
      if (e.type === "allianceBroken" && cs.length >= 2) {
        return `▫️ ${timeTok} : ${sp(pal.loss, "فسخ تحالف", { bold: true })} بين ${cMent(cs[0])} و ${cMent(cs[1])}`;
      }
      if (e.type === "allianceJoined" && cs.length >= 1) {
        return `▫️ ${timeTok} : ${cMent(cs[0])} ${cz("تنضم إلى التحالف")} ${allyMent()}`;
      }
      if (e.type === "allianceLeft" && cs.length >= 1) {
        return `▫️ ${timeTok} : ${cMent(cs[0])} ${cz("تغادر التحالف")} ${allyMent()}`;
      }
      if (e.type === "countryMoneyTransfer" && cs.length >= 2) {
        return `▫️ ${timeTok} : ${sp(pal.win, "تحويل مالي", { bold: true })} ${cz(`بقيمة ${fmt(e.money || 0)} عملة بين`)} ${cMent(cs[0])} و ${cMent(cs[1])}`;
      }
      if ((e.type === "regionTransfer" || e.type === "regionSold") && cs.length >= 2) {
        return `▫️ ${timeTok} : ${cz(`${e.type === "regionSold" ? "بيع" : "نقل"} إقليم`)} ${e.regionName ? sp(pal.region, esc(e.regionName), { bold: true }) : "—"} بين ${cMent(cs[0])} و ${cMent(cs[1])}`;
      }
      if (e.type === "bankruptcy" && cs.length >= 1) {
        return `▫️ ${timeTok} : ${sp(pal.loss, "إفلاس", { bold: true })} دولة ${cMent(cs[0])}`;
      }
      if (cs.length >= 1) {
        const countriesInline = cs.slice(0, 2).map((c) => cMent(c)).join(" و ");
        return `▫️ ${timeTok} : ${sp(pal.head, esc(e.typeAr || "حدث"), { bold: true })}: ${countriesInline}${regTok}${muTok}`;
      }
      return `▫️ ${timeTok} : ${cz(e.summaryAr)}`;
    };

    const battlesEnded = events.filter((e) => e.type === "battleEnded").slice(0, cap);
    const battlesOpened = events.filter((e) => e.type === "battleOpened" || e.type === "warDeclared").slice(0, cap);
    const diplomacy = events.filter((e) => e.category === "diplomacy").slice(0, cap);
    const economy = events.filter((e) => e.category === "economy").slice(0, cap);

    const out = [];
    out.push(`<!--IMG:header-->`);
    out.push(`<p dir="rtl" style="text-align: center;">${sp(pal.head, `العدد ${lri(issueNo)} · ${lri(d.selectedDate)}`, { size: "17px", bold: true })}</p>`);
    out.push(h2Center(cz(mj.cover.headline || `${k.wins || 0} انتصارات دون خسائر`), pal.head));
    out.push(pRtl(`${cz("خلاصة أرقام")} ${iraqMent()} ${cz("وتحالف")} ${allyMent()} ${cz(`ليوم ${arDate}`)}`, "center", "17px", pal.country));

    const deltaParts = [];
    if (diffMoney) deltaParts.push(`خزينة الدولة (${fmtDelta(diffMoney, true)})`);
    if (diffPop) deltaParts.push(`المواطنون النشطون (${fmtDelta(diffPop, false)})`);
    const deltaNote = deltaParts.length ? ` مقارنة بآخر لقطة: ${deltaParts.join(" · ")}.` : "";

    // Larger 18px opening paragraph as requested!
    out.push(pRtl(
      `${cz("سجل")} ${iraqMent()} ${cz("وتحالف")} ${allyMent()} ${cz(`اليوم ${k.wins || 0} انتصارات مقابل ${k.losses || 0} خسائر، وفتح التحالف ${k.openedByUs || 0} معارك جديدة مقابل ${k.openedAgainstUs || 0} معارك فُتحت ضده. ووصلت ثروة خزينة`)} ${iraqMent()} ${cz(`إلى ${fmt(k.treasury || 0)} عملة بدخل يومي مقدر ${fmt(k.dailyIncome || 0)} عملة، مع ${fmt(k.activeCitizens || 0)} مواطن نشط.${deltaNote}`)}`,
      "right", "18px", pal.body,
    ));
    out.push(`<!--IMG:frontpage-->`);
    out.push(`<hr>`);

    out.push(h3Rtl("◆ أبرز المؤشرات", pal.head));
    out.push(pRtl(cz(
      `خزينة الدولة: ${fmtShort(k.treasury || 0)} عملة · الدخل اليومي: ${fmtShort(k.dailyIncome || 0)} · المواطنون النشطون: ${fmtShort(k.activeCitizens || 0)} (إجمالي ${fmt(k.population || 0)}) · الحروب النشطة: ${fmt(k.warsCount || 0)} · الحلفاء: ${fmt(k.alliesCount || 0)} · أحداث اليوم: ${fmt(k.eventsToday || 0)}.`
    ), "right", "16px", pal.body));
    out.push(`<hr>`);

    if (battlesEnded.length || battlesOpened.length) {
      out.push(h3Rtl("◆ المعارك والجبهات", pal.head));
      for (const e of battlesEnded) out.push(pRtl(formatEventLine(e), "right", "16px", pal.body));
      for (const e of battlesOpened) out.push(pRtl(formatEventLine(e), "right", "16px", pal.body));
      out.push(`<!--IMG:battles-->`);
      out.push(`<hr>`);
    }

    if (diplomacy.length || economy.length) {
      out.push(h3Rtl("◆ الدبلوماسية والمالية", pal.head));
      for (const e of diplomacy) out.push(pRtl(formatEventLine(e), "right", "16px", pal.body));
      for (const e of economy) out.push(pRtl(formatEventLine(e), "right", "16px", pal.body));
      out.push(`<!--IMG:diplomacy-->`);
      out.push(`<hr>`);
    }

    out.push(h3Rtl("◆ المؤشرات والتماسك واستنزاف العدو", pal.head));
    if (sec.situation) {
      const stratTxt = coh.strategicLevels != null ? `${coh.strategicLevels} من 18 مستوى` : "متابعة مستمرة";
      const situationHtml = coh.battlePct != null
        ? `${cz("قراءة الوضع الراهن: تماسك تحالف")} ${allyMent()} ${cz(`القتالي حالياً ${coh.battlePct}%، والموارد الاستراتيجية ${stratTxt}.`)}`
        : `${cz("قراءة الوضع الراهن: يمتلك تحالف")} ${allyMent()} ${cz(`حالياً ${stratTxt} من الموارد الاستراتيجية مع متابعة مستمرة للجبهات.`)}`;
      out.push(pRtl(situationHtml, "right", "17px", pal.body));
    }
    if (sec.enemyDrain) {
      let maxPart = "";
      if (drain.maxBattle) {
        const mbW = mTok("country", drain.maxBattle.winnerId, sp(pal.country, esc(drain.maxBattle.winnerAr), { bold: true }));
        const mbL = mTok("country", drain.maxBattle.loserId, sp(pal.country, esc(drain.maxBattle.loserAr), { bold: true }));
        const mbReg = drain.maxBattle.regionName ? ` (${sp(pal.region, esc(drain.maxBattle.regionName), { bold: true })})` : "";
        maxPart = ` ${cz("وأعلى معركة كلفةً على الخصم كانت بين")} ${mbW} و ${mbL}${mbReg} ${cz(`بقيمة ${fmtShort(drain.maxBattle.cost)} عملة عند الساعة ${drain.maxBattle.time}.`)}`;
      }
      const pctPart = drain.treasuryPct ? ` (${cz(`تعادل ${drain.treasuryPct}% من خزينة`)} ${iraqMent()})` : "";
      const drainHtml = drain.total > 0
        ? `${cz(`استنزاف العدو: بلغ إجمالي استنزاف الطرف المعادي اليوم ${fmtShort(drain.total)} عملة`)}${pctPart} ${cz(`عبر ${drain.count} معارك بمتوسط ${fmtShort(drain.avg)} عملة للمعركة.`)}${maxPart}`
        : `${cz(`استنزاف العدو: رصدنا ${battlesEnded.length + battlesOpened.length} تحركاً قتالياً ضمن نطاق`)} ${iraqMent()} ${cz("وتحالف")} ${allyMent()} ${cz("خلال هذا العدد.")}`;
      out.push(pRtl(drainHtml, "right", "16px", pal.body));
    }
    if (sec.watchFronts && battlesOpened.length) {
      out.push(pRtl(cz(`جبهات تحت المتابعة: ${battlesOpened.map((b) => b.regionName || b.summaryAr).slice(0, 3).join("، ")}.`), "right", "16px", pal.body));
    }
    if (sec.topAlly && coh?.topCarrier) {
      const topC = coh.topCarrierObj?.id
        ? mTok("country", coh.topCarrierObj.id, sp(pal.country, esc(coh.topCarrierObj.nameAr || coh.topCarrier), { bold: true }))
        : sp(pal.country, esc(coh.topCarrier), { bold: true });
      out.push(pRtl(`${cz("أبرز دولة داعمة في التحالف:")} ${topC}.`, "right", "16px", pal.body));
    }
    out.push(`<!--IMG:indicators-->`);
    out.push(`<hr>`);

    if (sec.editorNote) {
      out.push(h3Rtl("◆ كلمة المحرر وإذاعة الصباح", pal.head));
      out.push(`<blockquote dir="rtl" style="text-align: right;">${pRtl(`${cz("نستمر معاً في توثيق يوميات")} ${iraqMent()} ${cz("وتحالف")} ${allyMent()} ${cz(`بأرقام واضحة وموثقة. نهدي قراء هذا العدد: ${song.label} — «${song.quote}»`)}`, "right", "17px", pal.body)}</blockquote>`);
      // NO <a> YouTube link in pasted HTML — WarEra expects videos inserted via (+ -> Add a YouTube Video)!
      out.push(pRtl(`${sp(pal.head, `🎵 إذاعة الصباح: ${esc(song.label)}`, { bold: true, size: "16px" })}`, "center", "16px", pal.body));
    }
    out.push(`<!--IMG:editor-->`);

    return out.join("");
  }

  /* ===================== EDITOR SYNC & HTML CLEANER ===================== */
  function boardImgTag(url, alt) {
    // WarEra TipTap Image extension cleanly accepts bare <img> inside centered <p> — NO inline styles on <img>!
    return `<p dir="rtl" style="text-align: center;"><img src="${esc(url)}" alt="${esc(alt)}"></p>`;
  }

  // Render visible preview images inside #mj-editor (instead of invisible <!--IMG:id--> comments)
  function hydrateEditorHtml(canonicalHtml) {
    let out = String(canonicalHtml || "");
    for (const b of mj.boards) {
      const marker = `<!--IMG:${b.id}-->`;
      const src = b.uploadedUrl || b.dataUrl;
      if (src) {
        const badge = b.uploadedUrl ? "✓ مرفوعة imgbb" : "معاينة محلية (لم تُرفع بعد)";
        out = out.replace(
          marker,
          `<div class="mj-ed-img" contenteditable="false" data-mj-board="${esc(b.id)}"><img src="${esc(src)}" alt="${esc(b.title)}"><span>${esc(b.tag || b.title)} — ${badge}</span></div>`,
        );
      }
    }
    return out;
  }

  // Convert #mj-editor DOM back into canonical HTML (preserving <!--IMG:id--> markers & user edits)
  function dehydrateEditorDom(editorEl) {
    if (!editorEl) return mj.articleHtml;
    const clone = editorEl.cloneNode(true);
    clone.querySelectorAll("[data-mj-board]").forEach((node) => {
      const id = node.getAttribute("data-mj-board");
      node.replaceWith(document.createComment(`IMG:${id}`));
    });
    return clone.innerHTML;
  }

  function isBoardEnabled(id) {
    return mj.prefs.includeBoards?.[id] !== false;
  }

  function injectImageUrls(canonicalHtml, removeUnuploaded = true, allowDataFallback = false) {
    let out = String(canonicalHtml || "");
    const maxDataLen = mj.prefs.sizeSaver !== false ? 78 * 1024 : 145 * 1024;
    for (const b of mj.boards) {
      const marker = `<!--IMG:${b.id}-->`;
      if (!isBoardEnabled(b.id)) {
        out = out.replace(marker, "");
        continue;
      }
      if (b.uploadedUrl && isWarEraAllowedImg(b.uploadedUrl)) {
        out = out.replace(marker, boardImgTag(b.uploadedUrl, b.title));
      } else if (allowDataFallback && b.dataUrl && b.dataUrl.length <= maxDataLen) {
        out = out.replace(marker, boardImgTag(b.dataUrl, b.title));
      } else if (removeUnuploaded) {
        out = out.replace(marker, "");
      }
    }
    return out;
  }

  function cleanHtmlForWarEra(rawHtml, opts = {}) {
    const allowDataFallback = opts?.allowDataFallback !== false;
    const maxDataLen = mj.prefs.sizeSaver !== false ? 78 * 1024 : 145 * 1024;
    const doc = document.createElement("div");
    doc.innerHTML = String(rawHtml || "");
    // Unwrap editor-only preview wrappers if any leaked in
    doc.querySelectorAll("[data-mj-board]").forEach((wrap) => {
      const id = wrap.getAttribute("data-mj-board");
      const b = mj.boards.find((x) => x.id === id);
      if (b && isBoardEnabled(b.id)) {
        const src = b.uploadedUrl && isWarEraAllowedImg(b.uploadedUrl)
          ? b.uploadedUrl
          : (allowDataFallback && b.dataUrl && b.dataUrl.length <= maxDataLen ? b.dataUrl : "");
        if (src) {
          const tmp = document.createElement("div");
          tmp.innerHTML = boardImgTag(src, b.title);
          wrap.replaceWith(tmp.firstChild);
          return;
        }
      }
      wrap.remove();
    });
    doc.querySelectorAll("script,style,iframe,object,embed").forEach((n) => n.remove());
    doc.querySelectorAll("a").forEach((el) => {
      el.replaceWith(document.createTextNode(el.textContent || ""));
    });
    // Protect <u> ONLY inside <h3> section headings; strip body <u>/<ins> & convert <font>
    doc.querySelectorAll("u, ins, font").forEach((el) => {
      if ((el.tagName === "U" || el.tagName === "INS") && el.closest("h3")) return;
      const span = document.createElement("span");
      if (el.tagName === "FONT" && el.getAttribute("color")) span.style.color = el.getAttribute("color");
      span.innerHTML = el.innerHTML;
      el.replaceWith(span);
    });
    doc.querySelectorAll("*").forEach((el) => {
      for (const attr of [...el.attributes]) {
        const an = attr.name.toLowerCase();
        if (an.startsWith("on")) el.removeAttribute(attr.name);
        if ((an === "href" || an === "src") && /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
        if (an === "class" || an === "contenteditable" || an === "data-mj-board") el.removeAttribute(attr.name);
      }
      if (el.tagName === "IMG") {
        const src = el.getAttribute("src") || "";
        const isSafeData = allowDataFallback && /^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(src) && src.length <= maxDataLen;
        if (!src || (!isSafeData && (!isWarEraAllowedImg(src) || /^data:/i.test(src)))) {
          el.remove();
          return;
        }
        el.removeAttribute("style");
        return;
      }
      if (el.tagName === "P" || el.tagName === "H2" || el.tagName === "H3" || el.tagName === "BLOCKQUOTE") {
        if (!el.getAttribute("dir")) el.setAttribute("dir", "rtl");
        if (!el.style.textAlign) el.style.textAlign = el.tagName === "H2" ? "center" : "right";
      }
      if (el.style?.textDecoration) el.style.textDecoration = "";
      if (el.style?.borderBottom) el.style.borderBottom = "";
    });
    // Flatten nested <span>/<font> inside <p>/<h2> and keep @country/@ally/@mu tokens outside <span>!
    doc.querySelectorAll("p, h2").forEach((blk) => {
      if (blk.querySelector("img, hr")) return;
      if (blk.querySelector("span span") || /@(?:country|mu|ally|region|battle|party|article):[a-zA-Z0-9_-]+|:\/(?:user|company)\/[a-zA-Z0-9_-]+/.test(blk.textContent || "")) {
        const outNodes = [];
        const pushStyled = (txt, c, bg, s, b, it) => {
          if (!txt) return;
          const span = document.createElement("span");
          if (c) span.style.color = c;
          if (bg) span.style.backgroundColor = bg;
          if (s) span.style.fontSize = s;
          let innerNode = document.createTextNode(txt);
          if (it) { const em = document.createElement("em"); em.appendChild(innerNode); innerNode = em; }
          if (b) { const st = document.createElement("strong"); st.appendChild(innerNode); innerNode = st; }
          span.appendChild(innerNode);
          outNodes.push(span);
        };
        const walk = (node, curC, curBg, curS, curB, curI) => {
          if (node.nodeType === 3) {
            const txt = node.nodeValue || "";
            if (!txt) return;
            const mRe = /(\s*@(?:country|mu|ally|region|battle|party|article):[a-zA-Z0-9_-]+\s*|\s*:\/(?:user|company)\/[a-zA-Z0-9_-]+\s*)/g;
            let last = 0, mm;
            while ((mm = mRe.exec(txt)) !== null) {
              if (mm.index > last) pushStyled(txt.slice(last, mm.index), curC, curBg, curS, curB, curI);
              outNodes.push(document.createTextNode(` ${mm[0].trim()} `));
              last = mm.index + mm[0].length;
            }
            if (last < txt.length) pushStyled(txt.slice(last), curC, curBg, curS, curB, curI);
            return;
          }
          if (node.nodeType !== 1) return;
          const tag = node.tagName;
          const nc = node.style?.color || curC;
          const rawBg = node.style?.backgroundColor || "";
          const nbg = rawBg && rawBg !== "transparent" && rawBg !== "rgba(0, 0, 0, 0)" ? rawBg : curBg;
          const ns = node.style?.fontSize || curS;
          const nb = curB || tag === "STRONG" || tag === "B" || node.style?.fontWeight === "700" || node.style?.fontWeight === "bold";
          const ni = curI || tag === "EM" || tag === "I";
          for (const ch of [...node.childNodes]) walk(ch, nc, nbg, ns, nb, ni);
        };
        for (const ch of [...blk.childNodes]) walk(ch, "#E6EDF3", "", "", false, false);
        if (outNodes[0]?.nodeType === 3) outNodes[0].nodeValue = outNodes[0].nodeValue.replace(/^ +/, "");
        if (outNodes[outNodes.length - 1]?.nodeType === 3) outNodes[outNodes.length - 1].nodeValue = outNodes[outNodes.length - 1].nodeValue.replace(/ +$/, "");
        blk.replaceChildren(...outNodes);
      }
    });
    // Strip empty paragraphs (prevent stray "-" blank lines in WarEra)
    doc.querySelectorAll("p").forEach((p) => {
      if (!p.textContent.replace(/[\u200B-\u200F\u2066-\u2069\s]/g, "") && !p.querySelector("img,hr")) p.remove();
    });
    // Compact single-line output with WarEra-native em font sizes (NO newlines & NO invisible \u2067!)
    return doc.innerHTML
      .replace(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi, (_, px) => `font-size:${(Number(px) / 16).toFixed(3)}em`)
      .replace(/\u2067/g, "")
      .replace(/>\s+</g, "><")
      .trim();
  }

  function htmlToPlainClean(html, stripUrls = true) {
    const d = document.createElement("div");
    d.innerHTML = String(html || "");
    d.querySelectorAll("img,script,style,.mj-ed-img").forEach((n) => n.remove());
    if (stripUrls) d.querySelectorAll("a").forEach((a) => a.remove());
    d.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    d.querySelectorAll("h1,h2,h3,h4,p,blockquote,li").forEach((el) => {
      el.insertAdjacentText("afterend", "\n");
    });
    let txt = (d.textContent || "")
      .replace(/[\u2066-\u2069]/g, "")
      .replace(/\n{2,}/g, "\n")
      .trim();
    if (stripUrls) txt = txt.replace(/https?:\/\/\S+/g, "").trim();
    return txt;
  }

  function runNumberAudit(html) {
    const d = mj.data;
    if (!d) return null;
    const plain = htmlToPlainClean(html, true)
      .replace(/@(?:country|mu|ally|region|battle|party|article):[a-zA-Z0-9_-]+/g, " ");
    const matches = plain.match(/\d[\d.,]*[kKMB]?/g) || [];
    const allowed = new Set();
    const add = (v) => {
      const n = Number(v);
      if (!Number.isFinite(n)) {
        const s = String(v ?? "").replace(/,/g, "").trim();
        if (s) allowed.add(s);
        return;
      }
      allowed.add(String(Math.round(n)));
      allowed.add(String(Math.floor(n)));
      allowed.add(n.toFixed(1));
      allowed.add(n.toFixed(2));
      if (Math.abs(n) >= 1000) {
        allowed.add((n / 1000).toFixed(1) + "k");
        allowed.add((n / 1000).toFixed(2) + "k");
        allowed.add((n / 1000).toFixed(1));
        allowed.add((n / 1000).toFixed(2));
      }
      if (Math.abs(n) >= 1e6) {
        allowed.add((n / 1e6).toFixed(2) + "m");
        allowed.add((n / 1e6).toFixed(2));
      }
    };
    add(getIssueNumber(d.selectedDate));
    (d.selectedDate || "").split("-").forEach(add);
    [18, 24, 2026, 2027].forEach(add);
    Object.values(d.kpis || {}).forEach(add);
    if (d.enemyDrain) {
      add(d.enemyDrain.total); add(d.enemyDrain.count); add(d.enemyDrain.avg);
      if (d.enemyDrain.maxBattle) add(d.enemyDrain.maxBattle.cost);
    }
    if (d.allianceCohesion) Object.values(d.allianceCohesion).forEach(add);
    for (const ev of d.events || []) {
      add(ev.money); add(ev.enemyCost);
      (ev.baghdadTime || "").split(":").forEach(add);
    }
    const unmatched = [];
    const seen = new Set();
    for (const rawNum of matches) {
      const norm = rawNum.replace(/,/g, "").toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      if (allowed.has(norm)) continue;
      const bare = norm.replace(/[kmb]$/, "");
      if (allowed.has(bare) || allowed.has(bare.replace(/\.0+$/, ""))) continue;
      const nv = parseFloat(bare);
      if (Number.isFinite(nv) && nv <= 31 && !norm.includes(".")) continue;
      unmatched.push(rawNum);
    }
    return { total: seen.size, unmatched: unmatched.slice(0, 8) };
  }

  /* ===================== VECTOR ART & ARCHIVAL NEWSPAPER CANVAS ENGINE ===================== */
  function loadImgSafe(url, timeoutMs = 4200) {
    return new Promise((resolve) => {
      if (!url) return resolve(null);
      const img = new Image();
      img.crossOrigin = "anonymous";
      const timer = setTimeout(() => resolve(null), timeoutMs);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = url;
    });
  }

  function compressCanvasToJpeg(canvas) {
    const sizeSaver = mj.prefs.sizeSaver !== false;
    const maxBinaryBytes = sizeSaver ? 42 * 1024 : 95 * 1024;
    const encodeScaled = (targetW, startQ, minQ, stepQ) => {
      const scale = Math.min(1, targetW / canvas.width);
      const out = document.createElement("canvas");
      out.width = Math.round(canvas.width * scale);
      out.height = Math.round(canvas.height * scale);
      const ctx = out.getContext("2d");
      ctx.drawImage(canvas, 0, 0, out.width, out.height);
      let q = startQ;
      let dataUrl = out.toDataURL("image/jpeg", q);
      while (dataUrl.length * 0.75 > maxBinaryBytes && q > minQ) {
        q -= stepQ;
        dataUrl = out.toDataURL("image/jpeg", q);
      }
      return dataUrl;
    };
    let dataUrl = sizeSaver
      ? encodeScaled(860, 0.72, 0.38, 0.06)
      : encodeScaled(1060, 0.80, 0.48, 0.07);
    if (sizeSaver && dataUrl.length * 0.75 > 45 * 1024) {
      dataUrl = encodeScaled(720, 0.56, 0.32, 0.06);
    }
    return { dataUrl, sizeKb: Math.round((dataUrl.length * 0.75) / 1024) };
  }

  function drawWrapped(ctx, text, x, y, maxW, lineH, maxLines = 3) {
    const words = String(text || "").split(/\s+/);
    let line = "";
    let lines = 0;
    for (let i = 0; i < words.length; i++) {
      const test = line ? line + " " + words[i] : words[i];
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y + lines * lineH);
        lines++;
        if (lines >= maxLines) return y + lines * lineH;
        line = words[i];
      } else line = test;
    }
    if (line) { ctx.fillText(line, x, y + lines * lineH); lines++; }
    return y + lines * lineH;
  }

  function drawFlagRect(ctx, img, x, y, w, h, radius = 4, borderCol = "rgba(255,255,255,0.22)") {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.clip();
    if (img) ctx.drawImage(img, x, y, w, h);
    else { ctx.fillStyle = "#263445"; ctx.fillRect(x, y, w, h); }
    ctx.restore();
    if (borderCol) {
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
      ctx.stroke();
    }
  }

  function drawCompassIcon(ctx, cx, cy, r, color = "#1f3246") {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 0.3;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
    // 8-point compass star
    for (let i = 0; i < 8; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 4);
      const len = i % 2 === 0 ? r * 0.82 : r * 0.52;
      const hw = i % 2 === 0 ? r * 0.14 : r * 0.09;
      ctx.beginPath();
      ctx.moveTo(0, -len);
      ctx.lineTo(hw, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = i === 0 ? "#8f252e" : color;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -len);
      ctx.lineTo(-hw, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.45)" : color;
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.11, 0, Math.PI * 2); ctx.fillStyle = "#f3efe3"; ctx.fill();
    ctx.restore();
  }

  function drawArchivalMasthead(ctx, W, issueNo, arDate, pillText, pillColor = "#8f252e") {
    // Warm archival creamy header matching attached reference Screenshots 1 & 2
    ctx.fillStyle = "#f3efe3";
    ctx.fillRect(0, 0, W, 114);
    ctx.fillStyle = "#d4af55";
    ctx.fillRect(0, 0, W, 5);

    // Subtle hairline bottom border
    ctx.strokeStyle = "#cbc2ae";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 113); ctx.lineTo(W, 113); ctx.stroke();

    // Right: Compass emblem + موجز العراق
    ctx.fillStyle = "#e6dfcc";
    ctx.beginPath(); ctx.roundRect(W - 118, 22, 72, 72, 8); ctx.fill();
    ctx.strokeStyle = "#cfc5ae"; ctx.lineWidth = 1.5; ctx.stroke();
    drawCompassIcon(ctx, W - 82, 58, 26, "#1f3246");

    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillStyle = "#182838";
    ctx.font = "900 42px Amiri, Cairo, serif";
    ctx.fillText("موجز العراق", W - 134, 58);
    ctx.fillStyle = "#5c6670";
    ctx.font = "600 18px Cairo, sans-serif";
    ctx.fillText("الحقائق أولاً · نشرة WarEra اليومية", W - 134, 86);

    // Vertical separators around center issue stamp
    ctx.strokeStyle = "#cdc4b0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(W * 0.62, 24); ctx.lineTo(W * 0.62, 92);
    ctx.moveTo(W * 0.36, 24); ctx.lineTo(W * 0.36, 92);
    ctx.stroke();

    // Center: issue number + Arabic date
    ctx.textAlign = "center";
    ctx.fillStyle = "#1b2b3c";
    ctx.font = "900 26px Cairo, sans-serif";
    ctx.fillText(`العدد ${issueNo}`, W * 0.49, 54);
    ctx.fillStyle = "#626d78";
    ctx.font = "700 18px Cairo, sans-serif";
    ctx.fillText(arDate, W * 0.49, 82);

    // Left: solid editorial section pill
    ctx.fillStyle = pillColor;
    ctx.beginPath(); ctx.roundRect(46, 30, 390, 56, 6); ctx.fill();
    ctx.fillStyle = "#faf7f0";
    ctx.font = "800 27px Cairo, sans-serif";
    ctx.fillText(pillText, 241, 67);
  }

  function drawArchivalFooter(ctx, W, H, topics, leftCaption, accent = "#17324b", darkBg = false) {
    const fy = H - 62;
    ctx.fillStyle = darkBg ? "#081018" : "#ebe5d7";
    ctx.fillRect(0, fy, W, 62);
    ctx.strokeStyle = darkBg ? "#243447" : "#cfc5ae";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, fy); ctx.lineTo(W, fy); ctx.stroke();

    // Right badge: في هذا الملف
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.roundRect(W - 182, fy + 12, 138, 38, 5); ctx.fill();
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.fillStyle = "#faf7f0";
    ctx.font = "800 19px Cairo, sans-serif";
    ctx.fillText("في هذا الملف", W - 113, fy + 38);

    // Topic items
    ctx.textAlign = "right";
    ctx.fillStyle = darkBg ? "#cbd5e1" : "#1f3042";
    ctx.font = "700 18px Cairo, sans-serif";
    ctx.fillText(topics.map((t) => `• ${t}`).join("       "), W - 210, fy + 38);

    // Left caption
    ctx.textAlign = "left";
    ctx.fillStyle = darkBg ? "#94a3b8" : "#5e6a75";
    ctx.font = "600 16px Cairo, sans-serif";
    ctx.fillText(leftCaption, 46, fy + 38);
  }

  function drawSunburst(ctx, cx, cy, maxR, color = "rgba(216,184,106,0.16)") {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 36; i++) {
      const a = (i * Math.PI * 2) / 36;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 18, Math.sin(a) * 18);
      ctx.lineTo(Math.cos(a) * maxR, Math.sin(a) * maxR);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBattleArtBanner(ctx, x, y, w, h) {
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.clip();
    // Dusk desert horizon artwork matching Screenshot 2
    const sky = ctx.createLinearGradient(x, y, x, y + h);
    sky.addColorStop(0, "#1c2836");
    sky.addColorStop(0.42, "#59483b");
    sky.addColorStop(0.68, "#c79a56");
    sky.addColorStop(0.82, "#7d603b");
    sky.addColorStop(1, "#1e1a16");
    ctx.fillStyle = sky; ctx.fillRect(x, y, w, h);

    // Distant sun glow
    const sun = ctx.createRadialGradient(x + w * 0.36, y + h * 0.62, 6, x + w * 0.36, y + h * 0.62, w * 0.42);
    sun.addColorStop(0, "rgba(255,232,168,0.85)");
    sun.addColorStop(0.4, "rgba(218,162,78,0.28)");
    sun.addColorStop(1, "rgba(218,162,78,0)");
    ctx.fillStyle = sun; ctx.fillRect(x, y, w, h);

    // Mountain ridge silhouettes
    ctx.fillStyle = "#2b2a29";
    ctx.beginPath(); ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + h * 0.66);
    ctx.lineTo(x + w * 0.16, y + h * 0.56);
    ctx.lineTo(x + w * 0.32, y + h * 0.64);
    ctx.lineTo(x + w * 0.48, y + h * 0.45);
    ctx.lineTo(x + w * 0.64, y + h * 0.52);
    ctx.lineTo(x + w * 0.78, y + h * 0.34);
    ctx.lineTo(x + w, y + h * 0.24);
    ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();

    // Foreground ridge & armored column silhouettes
    ctx.fillStyle = "#16181a";
    ctx.beginPath(); ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + h * 0.78);
    ctx.lineTo(x + w * 0.55, y + h * 0.73);
    ctx.lineTo(x + w * 0.85, y + h * 0.68);
    ctx.lineTo(x + w, y + h * 0.76);
    ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();

    // Tiny convoy dots/silhouettes along ridge
    ctx.fillStyle = "rgba(255,212,130,0.45)";
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(x + w * (0.28 + i * 0.1), y + h * (0.76 - i * 0.008), 26, 6);
    }

    // Subtle dark vignette frame
    ctx.strokeStyle = "rgba(216,184,106,0.4)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.stroke();
    ctx.restore();
  }

  async function renderAllBoards(preserveUploads = true) {
    const d = mj.data;
    if (!d) return;
    const oldMap = new Map(preserveUploads ? mj.boards.map((b) => [b.id, b.uploadedUrl || ""]) : []);
    const W = 1600, H = 960;
    const issueNo = getIssueNumber(d.selectedDate);
    const arDate = formatArabicDate(d.selectedDate);
    const k = d.kpis || {};
    const drain = d.enemyDrain || { total: 0, count: 0, avg: 0, maxBattle: null };
    const coh = d.allianceCohesion || {};
    const events = d.events || [];
    const allyName = d.allianceName || "P.A.S.T.A.";
    const members = Array.isArray(d.allianceMembers) && d.allianceMembers.length
      ? d.allianceMembers
      : [{ id: "iq", code: "iq", name: "Iraq", nameAr: "العراق" }];

    // Preload real flags via /api/img-proxy (deduplicated) + local same-origin Iraq emblem
    const neededCodes = new Set(["iq"]);
    members.slice(0, 18).forEach((m) => { if (m.code) neededCodes.add(m.code.toLowerCase()); });
    events.slice(0, 20).forEach((ev) => {
      (ev.countries || []).forEach((c) => { if (c.code) neededCodes.add(c.code.toLowerCase()); });
      if (ev.attackerCountry?.code) neededCodes.add(ev.attackerCountry.code.toLowerCase());
      if (ev.defenderCountry?.code) neededCodes.add(ev.defenderCountry.code.toLowerCase());
    });
    const flagMap = new Map();
    const [emblemImg] = await Promise.all([
      loadImgSafe("/iraq-emblem.jpg", 3000),
      ...[...neededCodes].slice(0, 32).map(async (code) => {
        const img = await loadImgSafe(proxyImg(flagUrl(code)), 3500);
        if (img) flagMap.set(code, img);
      }),
    ]);

    const boards = [];
    for (const def of BOARD_DEFS) {
      const c = document.createElement("canvas");
      c.width = W; c.height = H;
      const ctx = c.getContext("2d");

      /* ─── BOARD 1: DARK EMERALD HEADER BANNER + DUAL SUNBURSTS + 18 ALLIANCE FLAGS ─── */
      if (def.id === "header") {
        const g = ctx.createLinearGradient(0, 0, W, H);
        g.addColorStop(0, "#061812"); g.addColorStop(0.5, "#0e3126"); g.addColorStop(1, "#05140f");
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        drawSunburst(ctx, 110, 110, 480, "rgba(216,184,106,0.16)");
        drawSunburst(ctx, W - 110, 110, 480, "rgba(216,184,106,0.16)");

        // Double gold archival border
        ctx.strokeStyle = "#d4af55"; ctx.lineWidth = 4; ctx.strokeRect(32, 32, W - 64, H - 64);
        ctx.strokeStyle = "rgba(212,175,85,0.38)"; ctx.lineWidth = 1.5; ctx.strokeRect(46, 46, W - 92, H - 92);

        // Centered emblem + flag
        if (flagMap.get("iq")) {
          drawFlagRect(ctx, flagMap.get("iq"), W / 2 - 64, 96, 128, 84, 10, "#d4af55");
        }
        ctx.direction = "rtl"; ctx.textAlign = "center";
        ctx.fillStyle = "#f0cb6f"; ctx.font = "900 108px Amiri, Cairo, serif";
        ctx.fillText("موجز العراق", W / 2, 305);

        // Decorative divider
        ctx.strokeStyle = "#d4af55"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(W / 2 - 220, 342); ctx.lineTo(W / 2 + 220, 342); ctx.stroke();

        ctx.fillStyle = "#faf6ee"; ctx.font = "800 36px Cairo, sans-serif";
        ctx.fillText(`العدد ${issueNo}  ·  ${arDate}  ·  تحالف ${allyName}`, W / 2, 412);

        ctx.fillStyle = "#9ec27d"; ctx.font = "700 28px Cairo, sans-serif";
        drawWrapped(ctx, mj.cover.subtitle, W / 2, 476, W - 260, 42, 2);

        // Gold status ribbon
        ctx.fillStyle = "rgba(212,175,85,0.16)";
        ctx.beginPath(); ctx.roundRect(240, 560, W - 480, 74, 14); ctx.fill();
        ctx.strokeStyle = "rgba(212,175,85,0.65)"; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = "#f0cb6f"; ctx.font = "800 30px Cairo, sans-serif";
        ctx.fillText(`ميزان اليوم: ${mj.cover.balance}`, W / 2, 608);

        // Horizontal strip of ALL alliance member flags (up to 18)
        const strip = members.slice(0, 18);
        const slotW = Math.min(76, Math.floor((W - 160) / Math.max(1, strip.length)));
        const fw = slotW - 12;
        const fh = Math.round(fw * 0.66);
        const totalW = strip.length * slotW;
        const startX = (W - totalW) / 2;
        const fy = 716;

        ctx.fillStyle = "rgba(0,0,0,0.3)";
        ctx.beginPath(); ctx.roundRect(70, 676, W - 140, 178, 16); ctx.fill();
        ctx.strokeStyle = "rgba(212,175,85,0.28)"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = "#d8b86a"; ctx.font = "700 20px Cairo, sans-serif";
        ctx.fillText(`دول تحالف ${allyName} (${members.length} دولة)`, W / 2, 706);

        strip.forEach((m, idx) => {
          const fx = startX + idx * slotW + 6;
          drawFlagRect(ctx, flagMap.get(String(m.code || "").toLowerCase()), fx, fy + 16, fw, fh, 5, m.code === "iq" ? "#f0cb6f" : "rgba(255,255,255,0.25)");
          ctx.fillStyle = m.code === "iq" ? "#f0cb6f" : "#cbd5e1";
          ctx.font = "700 13px Cairo, sans-serif";
          ctx.fillText(String(m.code || "").toUpperCase(), fx + fw / 2, fy + fh + 38);
        });

      /* ─── BOARD 2: CREAMY ARCHIVAL FRONTPAGE (3-Column Newspaper Grid + Timeline + Flags) ─── */
      } else if (def.id === "frontpage") {
        ctx.fillStyle = "#f3efe3"; ctx.fillRect(0, 0, W, H);
        drawArchivalMasthead(ctx, W, issueNo, arDate, "خبر اليوم", "#8f252e");

        // Headline area
        ctx.direction = "rtl"; ctx.textAlign = "center";
        ctx.fillStyle = "#17293c"; ctx.font = "900 46px Amiri, Cairo, serif";
        drawWrapped(ctx, mj.cover.headline, W / 2, 172, W - 160, 56, 1);
        ctx.fillStyle = "#5c6670"; ctx.font = "600 22px Cairo, sans-serif";
        ctx.fillText(mj.cover.subtitle, W / 2, 214);
        ctx.strokeStyle = "#cbc2ae"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(46, 236); ctx.lineTo(W - 46, 236); ctx.stroke();

        // 3 columns: Right (Emblem card 360px), Center (Timeline 710px), Left (Treasury + Moves 380px)
        const topY = 260;
        const colH = 590;

        // RIGHT COLUMN — Iraq Editorial Emblem Card
        const rx = W - 46 - 370;
        ctx.fillStyle = "#faf7f0";
        ctx.beginPath(); ctx.roundRect(rx, topY, 370, colH, 10); ctx.fill();
        ctx.strokeStyle = "#d0c7b3"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = "#183a56";
        ctx.beginPath(); ctx.roundRect(rx, topY, 370, 48, [10, 10, 0, 0]); ctx.fill();
        ctx.fillStyle = "#faf7f0"; ctx.font = "800 21px Cairo, sans-serif"; ctx.textAlign = "center";
        ctx.fillText("جمهورية العراق · النطاق الميداني", rx + 185, topY + 32);

        if (emblemImg) {
          ctx.save(); ctx.beginPath(); ctx.roundRect(rx + 26, topY + 68, 318, 250, 8); ctx.clip();
          ctx.drawImage(emblemImg, rx + 26, topY + 68, 318, 250); ctx.restore();
          ctx.strokeStyle = "#d4af55"; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.roundRect(rx + 26, topY + 68, 318, 250, 8); ctx.stroke();
        } else {
          drawFlagRect(ctx, flagMap.get("iq"), rx + 46, topY + 90, 278, 185, 8, "#d4af55");
        }
        drawFlagRect(ctx, flagMap.get("iq"), rx + 145, topY + 338, 80, 52, 5, "#183a56");
        ctx.fillStyle = "#17293c"; ctx.font = "900 26px Cairo, sans-serif";
        ctx.fillText(`تحالف ${allyName}`, rx + 185, topY + 428);
        ctx.fillStyle = "#5c6670"; ctx.font = "700 20px Cairo, sans-serif";
        ctx.fillText(`${members.length} دولة منسّقة · ${fmt(k.alliesCount || 0)} حليف`, rx + 185, topY + 462);
        ctx.fillStyle = "#e8e1d1";
        ctx.beginPath(); ctx.roundRect(rx + 24, topY + 492, 322, 74, 8); ctx.fill();
        ctx.fillStyle = "#17293c"; ctx.font = "800 18px Cairo, sans-serif";
        ctx.fillText(`المواطنون النشطون: ${fmtShort(k.activeCitizens || 0)}`, rx + 185, topY + 522);
        ctx.fillStyle = "#8f252e"; ctx.font = "700 18px Cairo, sans-serif";
        ctx.fillText(`الحروب المفتوحة: ${fmt(k.warsCount || 0)} جبهة`, rx + 185, topY + 550);

        // CENTER COLUMN — Vertical Chronological Timeline with Real Flags
        const cx = 46 + 380 + 24;
        const cw = W - 46 - 370 - 24 - cx;
        ctx.fillStyle = "#faf7f0";
        ctx.beginPath(); ctx.roundRect(cx, topY, cw, colH, 10); ctx.fill();
        ctx.strokeStyle = "#d0c7b3"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = "#17293c"; ctx.font = "900 22px Cairo, sans-serif"; ctx.textAlign = "right";
        ctx.fillText("أبرز التطورات بتوقيت بغداد (UTC+3)", cx + cw - 24, topY + 42);
        ctx.strokeStyle = "#d8d0bd"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(cx + 22, topY + 58); ctx.lineTo(cx + cw - 22, topY + 58); ctx.stroke();

        // Timeline vertical axis
        const axisX = cx + cw - 118;
        ctx.strokeStyle = "#cfc5ae"; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(axisX, topY + 86); ctx.lineTo(axisX, topY + 485); ctx.stroke();

        const feed = events.slice(0, 5);
        if (!feed.length) {
          ctx.textAlign = "center"; ctx.fillStyle = "#6b7280"; ctx.font = "700 24px Cairo, sans-serif";
          ctx.fillText("لا توجد أحداث مسجّلة في هذا اليوم", cx + cw / 2, topY + 280);
        } else {
          feed.forEach((ev, idx) => {
            const iy = topY + 76 + idx * 84;
            const dotCol = ev.sideRelation === "win" ? "#1d7a55" : (ev.category === "battles" ? "#9e2a33" : (ev.category === "economy" ? "#2f6b47" : "#1d4567"));
            // Time pill
            ctx.fillStyle = dotCol;
            ctx.beginPath(); ctx.roundRect(cx + cw - 96, iy + 14, 72, 32, 6); ctx.fill();
            ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "800 17px Cairo, sans-serif";
            ctx.fillText(ev.baghdadTime, cx + cw - 60, iy + 36);
            // Axis dot
            ctx.fillStyle = dotCol;
            ctx.beginPath(); ctx.arc(axisX, iy + 30, 8, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#faf7f0";
            ctx.beginPath(); ctx.arc(axisX, iy + 30, 3.5, 0, Math.PI * 2); ctx.fill();
            // Flags + summary
            const f1 = ev.countries?.[0]?.code ? flagMap.get(ev.countries[0].code.toLowerCase()) : null;
            const f2 = ev.countries?.[1]?.code ? flagMap.get(ev.countries[1].code.toLowerCase()) : null;
            if (f1) drawFlagRect(ctx, f1, axisX - 58, iy + 16, 38, 25, 3, "#cbd5e1");
            if (f2) drawFlagRect(ctx, f2, axisX - 102, iy + 16, 38, 25, 3, "#cbd5e1");
            ctx.textAlign = "right"; ctx.fillStyle = "#17293c"; ctx.font = "800 18px Cairo, sans-serif";
            drawWrapped(ctx, ev.summaryAr, axisX - (f2 ? 114 : (f1 ? 70 : 18)), iy + 36, cw - (f2 ? 255 : 210), 22, 1);
            // subtle row separator
            if (idx < feed.length - 1) {
              ctx.strokeStyle = "#e6dfd0"; ctx.lineWidth = 1;
              ctx.beginPath(); ctx.moveTo(cx + 22, iy + 72); ctx.lineTo(axisX - 16, iy + 72); ctx.stroke();
            }
          });
        }
        // Bottom balance bar
        ctx.fillStyle = "#ebe4d4";
        ctx.beginPath(); ctx.roundRect(cx + 22, topY + 506, cw - 44, 62, 8); ctx.fill();
        ctx.strokeStyle = "#c9bfa8"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = "#8f252e";
        ctx.beginPath(); ctx.roundRect(cx + cw - 156, topY + 518, 120, 38, 5); ctx.fill();
        ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "800 18px Cairo, sans-serif";
        ctx.fillText("ميزان اليوم", cx + cw - 96, topY + 543);
        ctx.textAlign = "right"; ctx.fillStyle = "#17293c"; ctx.font = "800 19px Cairo, sans-serif";
        ctx.fillText(mj.cover.balance, cx + cw - 174, topY + 543);

        // LEFT COLUMN — Dark Navy Treasury Hero + Crimson Alliance Moves
        const lx = 46;
        ctx.fillStyle = "#122436";
        ctx.beginPath(); ctx.roundRect(lx, topY, 380, 310, 10); ctx.fill();
        ctx.fillStyle = "#d4af55"; ctx.fillRect(lx, topY, 380, 6);
        ctx.textAlign = "center"; ctx.fillStyle = "#d8b86a"; ctx.font = "800 21px Cairo, sans-serif";
        ctx.fillText("ثروة خزينة العراق", lx + 190, topY + 58);
        ctx.fillStyle = "#faf6ee"; ctx.font = "900 72px IBM Plex Mono, Cairo, sans-serif";
        ctx.fillText(fmtShort(k.treasury || 0), lx + 190, topY + 148);
        ctx.fillStyle = "#9ec27d"; ctx.font = "700 20px Cairo, sans-serif";
        const fpDiff = d._prevSnap ? (k.treasury || 0) - (d._prevSnap.treasury || 0) : 0;
        ctx.fillText(fpDiff ? `${fmtDelta(fpDiff, true)} عن أمس · دخل ${fmtShort(k.dailyIncome || 0)}` : `الدخل اليومي: ${fmtShort(k.dailyIncome || 0)} عملة`, lx + 190, topY + 194);
        // Win/Loss strip inside navy card
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.beginPath(); ctx.roundRect(lx + 24, topY + 224, 332, 60, 8); ctx.fill();
        ctx.fillStyle = "#6ec294"; ctx.font = "900 23px Cairo, sans-serif";
        ctx.fillText(`${k.wins || 0} انتصار`, lx + 265, topY + 262);
        ctx.fillStyle = "#e87a82";
        ctx.fillText(`${k.losses || 0} خسارة`, lx + 115, topY + 262);

        // Crimson Alliance Moves Card
        const my = topY + 332;
        ctx.fillStyle = "#7c1f29";
        ctx.beginPath(); ctx.roundRect(lx, my, 380, colH - 332, 10); ctx.fill();
        ctx.textAlign = "center"; ctx.fillStyle = "#f4d68c"; ctx.font = "800 22px Cairo, sans-serif";
        ctx.fillText("تحركات التحالف اليوم", lx + 190, my + 48);
        const moves = [
          ["جبهات فتحناها", k.openedByUs || 0],
          ["جبهات ضدنا", k.openedAgainstUs || 0],
          ["أحداث مسجّلة", events.length],
          ["استنزاف العدو", drain.total > 0 ? fmtShort(drain.total) : "—"],
        ];
        moves.forEach(([lbl, val], idx) => {
          const ry = my + 82 + idx * 42;
          ctx.textAlign = "right"; ctx.fillStyle = "rgba(255,255,255,0.88)"; ctx.font = "700 19px Cairo, sans-serif";
          ctx.fillText(lbl, lx + 344, ry + 14);
          ctx.textAlign = "left"; ctx.fillStyle = "#f4d68c"; ctx.font = "900 22px IBM Plex Mono, Cairo, sans-serif";
          ctx.fillText(String(val), lx + 36, ry + 14);
        });

        drawArchivalFooter(ctx, W, H, ["خبر اليوم", "رادار المعارك", "التحويلات", "المؤشرات"], `موجز العراق · العدد ${issueNo}`, "#17324b");

      /* ─── BOARD 3: DARK COMBAT OPS ROOM (Matching Screenshot 2 EXACTLY!) ─── */
      } else if (def.id === "battles") {
        ctx.fillStyle = "#0c131b"; ctx.fillRect(0, 0, W, H);
        drawArchivalMasthead(ctx, W, issueNo, arDate, "حرب ومعارك", "#8f252e");

        // Ops title
        ctx.direction = "rtl"; ctx.textAlign = "center";
        ctx.fillStyle = "#e6cfa0"; ctx.font = "900 46px Amiri, Cairo, serif";
        ctx.fillText("خريطة المواجهات وحصيلة الجبهات", W / 2, 168);
        ctx.fillStyle = "#94a3b8"; ctx.font = "700 20px Cairo, sans-serif";
        const endedCnt = events.filter((e) => e.type === "battleEnded").length;
        const openCnt = events.filter((e) => e.type === "battleOpened" || e.type === "warDeclared").length;
        ctx.fillText(`${endedCnt} معركة محسومة · ${openCnt} جبهة مفتوحة بتوقيت بغداد`, W / 2, 204);

        // Top row: Right dusk desert battlefield illustration + Left 4 KPI boxes
        drawBattleArtBanner(ctx, W - 538, 224, 492, 176);

        const kpiBoxes = [
          ["انتصاراتنا", String(k.wins || 0), "#34d399", "rgba(52,211,153,0.18)"],
          ["خسائرنا", String(k.losses || 0), "#f87171", "rgba(248,113,113,0.18)"],
          ["فتحناها", String(k.openedByUs || 0), "#f0c65f", "rgba(240,198,95,0.18)"],
          ["استنزاف العدو", drain.total > 0 ? fmtShort(drain.total) : "0", "#e3b366", "rgba(227,179,102,0.18)"],
        ];
        kpiBoxes.forEach(([lbl, val, col, brd], idx) => {
          const bw = 236, gap = 16;
          const bx = 1040 - (idx + 1) * bw - idx * gap;
          const by = 224;
          ctx.fillStyle = "#141f2c";
          ctx.beginPath(); ctx.roundRect(bx, by, bw, 176, 10); ctx.fill();
          ctx.strokeStyle = brd; ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = col; ctx.fillRect(bx, by + 170, bw, 6);
          ctx.save(); ctx.direction = "ltr"; ctx.textAlign = "center";
          ctx.fillStyle = col; ctx.font = "900 54px IBM Plex Mono, Cairo, sans-serif";
          ctx.fillText(val, bx + bw / 2, by + 98);
          ctx.restore();
          ctx.direction = "rtl"; ctx.textAlign = "center";
          ctx.fillStyle = "#cbd5e1"; ctx.font = "700 21px Cairo, sans-serif";
          ctx.fillText(lbl, bx + bw / 2, by + 142);
        });

        // Bottom 3×2 VS Battle Card grid
        const bList = events.filter((e) => e.category === "battles").slice(0, 6);
        if (!bList.length) {
          ctx.textAlign = "center"; ctx.fillStyle = "#94a3b8"; ctx.font = "700 32px Cairo, sans-serif";
          ctx.fillText("هدوء ميداني — لا توجد معارك مسجّلة في هذا اليوم", W / 2, 620);
        } else {
          const cols = 3, gap = 22;
          const cardW = Math.floor((W - 92 - gap * 2) / cols);
          const cardH = 210;
          bList.forEach((ev, idx) => {
            const col = idx % 3;
            const row = Math.floor(idx / 3);
            const x = W - 46 - (col + 1) * cardW - col * gap;
            const y = 426 + row * (cardH + 22);
            const isWin = ev.type === "battleEnded";
            const badgeBg = isWin ? "#1e6e4e" : "#9e2531";
            const badgeTxt = isWin ? "معركة محسومة" : (ev.type === "warDeclared" ? "إعلان حرب" : "جبهة مفتوحة");

            ctx.fillStyle = "#131e2a";
            ctx.beginPath(); ctx.roundRect(x, y, cardW, cardH, 10); ctx.fill();
            ctx.strokeStyle = isWin ? "rgba(52,211,153,0.32)" : "rgba(239,68,68,0.42)";
            ctx.lineWidth = 2; ctx.stroke();

            // Top bar: status badge + timestamp
            ctx.fillStyle = badgeBg;
            ctx.beginPath(); ctx.roundRect(x + cardW - 148, y + 12, 134, 30, 5); ctx.fill();
            ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "800 16px Cairo, sans-serif";
            ctx.fillText(badgeTxt, x + cardW - 81, y + 33);
            ctx.textAlign = "left"; ctx.fillStyle = "#e6cfa0"; ctx.font = "800 17px IBM Plex Mono, Cairo, sans-serif";
            ctx.fillText(ev.baghdadTime, x + 16, y + 33);

            // Both countries with REAL flags
            const rightC = ev.winnerCountry || ev.attackerCountry || ev.countries?.[0] || { code: "iq", nameAr: "—" };
            const leftC = ev.loserCountry || ev.defenderCountry || ev.countries?.[1] || { code: "", nameAr: "—" };

            drawFlagRect(ctx, flagMap.get(String(rightC.code || "").toLowerCase()), x + cardW - 102, y + 66, 76, 52, 5);
            drawFlagRect(ctx, flagMap.get(String(leftC.code || "").toLowerCase()), x + 26, y + 66, 76, 52, 5);

            ctx.textAlign = "center";
            ctx.fillStyle = "#faf6ee"; ctx.font = "800 22px Cairo, sans-serif";
            ctx.fillText(localCountryAr(rightC).slice(0, 14), x + cardW - 64, y + 150);
            ctx.fillText(localCountryAr(leftC).slice(0, 14), x + 64, y + 150);

            // Centered VS + golden region name
            ctx.fillStyle = "#f0c65f"; ctx.font = "900 22px IBM Plex Mono, sans-serif";
            ctx.fillText("VS", x + cardW / 2, y + 98);
            ctx.fillStyle = "#d8b86a"; ctx.font = "700 17px Cairo, sans-serif";
            ctx.fillText(ev.regionName || ev.typeAr, x + cardW / 2, y + 128);
            if (ev.enemyCost) {
              ctx.fillStyle = "#9ec27d"; ctx.font = "700 15px Cairo, sans-serif";
              ctx.fillText(`استنزاف: ${fmtShort(ev.enemyCost)}`, x + cardW / 2, y + 184);
            }
          });
        }

        drawArchivalFooter(ctx, W, H, ["غرفة العمليات", "تحديثات الجبهات", "بتوقيت بغداد"], `موجز العراق · العدد ${issueNo}`, "#8f252e", true);

      /* ─── BOARD 4: CREAMY DIPLOMATIC & FINANCIAL TELEGRAMS (2-Column Flags) ─── */
      } else if (def.id === "diplomacy") {
        ctx.fillStyle = "#f3efe3"; ctx.fillRect(0, 0, W, H);
        drawArchivalMasthead(ctx, W, issueNo, arDate, "النبض الدبلوماسي", "#183a56");

        ctx.direction = "rtl"; ctx.textAlign = "center";
        ctx.fillStyle = "#17293c"; ctx.font = "900 44px Amiri, Cairo, serif";
        ctx.fillText("سجل البرقيات الدبلوماسية والتحويلات المالية", W / 2, 168);
        ctx.fillStyle = "#5c6670"; ctx.font = "600 21px Cairo, sans-serif";
        ctx.fillText("توثيق مباشر لمواثيق الدفاع، اتفاقات السلام، نقل الأقاليم والتحويلات الرسمية", W / 2, 204);

        const dList = events.filter((e) => e.category === "diplomacy" || e.category === "economy").slice(0, 6);
        if (!dList.length) {
          ctx.fillStyle = "#faf7f0";
          ctx.beginPath(); ctx.roundRect(140, 290, W - 280, 320, 14); ctx.fill();
          ctx.strokeStyle = "#d0c7b3"; ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = "#17293c"; ctx.font = "800 32px Cairo, sans-serif";
          ctx.fillText("هدوء دبلوماسي — لا توجد برقيات جديدة في هذا اليوم", W / 2, 460);
        } else {
          const bw = Math.floor((W - 120) / 2);
          dList.forEach((ev, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const x = col === 0 ? W - 46 - bw : 46;
            const y = 236 + row * 176;
            const isDanger = ev.type === "defensivePactBroken" || ev.type === "allianceBroken" || ev.type === "bankruptcy";
            const isMoney = ev.category === "economy";
            const accentCol = isDanger ? "#9e2531" : (isMoney ? "#1d7a55" : "#183a56");

            ctx.fillStyle = "#faf7f0";
            ctx.beginPath(); ctx.roundRect(x, y, bw, 152, 10); ctx.fill();
            ctx.strokeStyle = "#cfc5ae"; ctx.lineWidth = 1.5; ctx.stroke();
            ctx.fillStyle = accentCol; ctx.fillRect(x + bw - 8, y, 8, 152);

            // Header bar inside card
            ctx.fillStyle = accentCol;
            ctx.beginPath(); ctx.roundRect(x + bw - 190, y + 14, 162, 32, 5); ctx.fill();
            ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "800 17px Cairo, sans-serif";
            ctx.fillText(ev.typeAr, x + bw - 109, y + 36);
            ctx.textAlign = "left"; ctx.fillStyle = "#5c6670"; ctx.font = "800 18px IBM Plex Mono, sans-serif";
            ctx.fillText(ev.baghdadTime, x + 22, y + 36);

            // Country flags pair + arrow
            const c1 = ev.countries?.[0];
            const c2 = ev.countries?.[1];
            if (c1) drawFlagRect(ctx, flagMap.get(String(c1.code || "").toLowerCase()), x + bw - 94, y + 66, 66, 44, 4, "#cbd5e1");
            if (c2) {
              ctx.fillStyle = accentCol; ctx.font = "900 22px Cairo, sans-serif"; ctx.textAlign = "center";
              ctx.fillText("⇄", x + bw - 122, y + 96);
              drawFlagRect(ctx, flagMap.get(String(c2.code || "").toLowerCase()), x + bw - 216, y + 66, 66, 44, 4, "#cbd5e1");
            }
            ctx.textAlign = "right"; ctx.fillStyle = "#17293c"; ctx.font = "800 21px Cairo, sans-serif";
            drawWrapped(ctx, ev.summaryAr, c2 ? x + bw - 236 : (c1 ? x + bw - 114 : x + bw - 28), y + 96, bw - (c2 ? 260 : 140), 28, 2);
          });
        }

        // Bottom summary strip for Transfers & Drain
        const sy = 774;
        ctx.fillStyle = "#183a56";
        ctx.beginPath(); ctx.roundRect(46, sy, W - 92, 92, 10); ctx.fill();
        ctx.textAlign = "right"; ctx.fillStyle = "#f0cb6f"; ctx.font = "800 22px Cairo, sans-serif";
        ctx.fillText(`التحويلات المالية اليوم: ${fmtShort(k.transferTotal || 0)} عملة (${k.transferCount || 0} عملية)`, W - 82, sy + 40);
        ctx.fillStyle = "#e6edf3"; ctx.font = "700 19px Cairo, sans-serif";
        ctx.fillText(`الدول الحليفة: ${fmt(k.alliesCount || 0)}  ·  مواثيق الدفاع المشترك: ${fmt(k.pactsCount || 0)}  ·  تماسك التحالف: ${coh.battlePct != null ? coh.battlePct + "%" : "مباشر"}`, W - 82, sy + 72);

        drawArchivalFooter(ctx, W, H, ["البرقيات الرسمية", "المواثيق والتحالفات", "التحويلات"], `موجز العراق · العدد ${issueNo}`, "#183a56");

      /* ─── BOARD 5: CREAMY STRATEGIC INDICATORS (Exact Screenshot 1 Layout!) ─── */
      } else if (def.id === "indicators") {
        ctx.fillStyle = "#f3efe3"; ctx.fillRect(0, 0, W, H);
        drawArchivalMasthead(ctx, W, issueNo, arDate, "التحليل الاستراتيجي", "#183a56");

        ctx.direction = "rtl"; ctx.textAlign = "center";
        ctx.fillStyle = "#17293c"; ctx.font = "900 46px Amiri, Cairo, serif";
        ctx.fillText("ميزان القوى والتحليل العسكري والمالي", W / 2, 174);
        ctx.fillStyle = "#5c6670"; ctx.font = "600 22px Cairo, sans-serif";
        ctx.fillText("قراءة موضوعية في زخم الجبهات وضغط المعارك واستدامة الخزينة", W / 2, 210);

        // 3 Top-Bar KPI Columns matching Screenshot 1 EXACTLY!
        const cols = 3, gap = 28;
        const cw = Math.floor((W - 92 - gap * 2) / cols);
        const cy = 242, ch = 368;

        const panels = [
          {
            head: "الاستدامة والاحتياطي المالي", headBg: "#183a56",
            subBg: "#1e6e4e", subTxt: `خزينة العراق: ${fmtShort(k.treasury || 0)} عملة`,
            bigVal: fmtShort(k.dailyIncome || 0), bigLbl: "الدخل اليومي المقدر للخزينة",
            foot1: `تحويلات اليوم: ${fmtShort(k.transferTotal || 0)} عملة (${k.transferCount || 0} عملية)`,
            foot2: `المواطنون النشطون: ${fmtShort(k.activeCitizens || 0)} مواطن`,
          },
          {
            head: "الجبهات النشطة وتوزيع الضربات", headBg: "#183a56",
            subBg: "#8f252e", subTxt: `${k.warsCount || 0} حرب نشطة على خارطة العراق`,
            bigVal: String((k.openedByUs || 0) + (k.openedAgainstUs || 0)), bigLbl: "معارك جديدة فتحت اليوم",
            foot1: `أعضاء التحالف المنسّقين: ${members.length} دولة`,
            foot2: `الموارد الاستراتيجية: ${coh.strategicLevels != null ? `${coh.strategicLevels} / 18` : "قيد الرصد"}`,
          },
          {
            head: "الزخم والسيطرة الميدانية", headBg: "#183a56",
            subBg: "#1e6e4e", subTxt: (k.wins || 0) >= (k.losses || 0) ? "الزخم لصالح التحالف" : "ضغط دفاعي على الجبهات",
            bigVal: `${k.losses || 0} / ${k.wins || 0}`, bigLbl: "انتصارات التحالف مقابل الخسائر",
            foot1: `فارق الحسم الميداني: ${(k.wins || 0) - (k.losses || 0) >= 0 ? "+" : ""}${(k.wins || 0) - (k.losses || 0)} انتصار`,
            foot2: `استنزاف العدو: ${drain.total > 0 ? fmtShort(drain.total) : "0"} عملة`,
          },
        ];

        panels.forEach((p, idx) => {
          const x = W - 46 - (idx + 1) * cw - idx * gap;
          ctx.fillStyle = "#faf7f0";
          ctx.beginPath(); ctx.roundRect(x, cy, cw, ch, 8); ctx.fill();
          ctx.strokeStyle = "#cbc2ae"; ctx.lineWidth = 2; ctx.stroke();

          ctx.fillStyle = p.headBg;
          ctx.beginPath(); ctx.roundRect(x, cy, cw, 54, [8, 8, 0, 0]); ctx.fill();
          ctx.textAlign = "center"; ctx.fillStyle = "#faf6ee"; ctx.font = "800 22px Cairo, sans-serif";
          ctx.fillText(p.head, x + cw / 2, cy + 35);

          ctx.fillStyle = p.subBg;
          ctx.beginPath(); ctx.roundRect(x + 22, cy + 72, cw - 44, 42, 5); ctx.fill();
          ctx.fillStyle = "#fff"; ctx.font = "800 19px Cairo, sans-serif";
          ctx.fillText(p.subTxt, x + cw / 2, cy + 100);

          ctx.save(); ctx.direction = "ltr"; ctx.textAlign = "center";
          ctx.fillStyle = "#17293c"; ctx.font = "900 72px IBM Plex Mono, Cairo, sans-serif";
          ctx.fillText(p.bigVal, x + cw / 2, cy + 206);
          ctx.restore();
          ctx.direction = "rtl"; ctx.textAlign = "center";
          ctx.fillStyle = "#5c6670"; ctx.font = "700 20px Cairo, sans-serif";
          ctx.fillText(p.bigLbl, x + cw / 2, cy + 246);

          ctx.strokeStyle = "#dfd7c4"; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x + 24, cy + 278); ctx.lineTo(x + cw - 24, cy + 278); ctx.stroke();

          ctx.fillStyle = "#17293c"; ctx.font = "800 18px Cairo, sans-serif";
          ctx.fillText(p.foot1, x + cw / 2, cy + 312);
          ctx.fillStyle = "#5c6670"; ctx.font = "700 17px Cairo, sans-serif";
          ctx.fillText(p.foot2, x + cw / 2, cy + 344);
        });

        // Bottom Wide Strategic + Enemy Drain Detail Box!
        const by = 638;
        ctx.fillStyle = "#faf7f0";
        ctx.beginPath(); ctx.roundRect(46, by, W - 92, 224, 8); ctx.fill();
        ctx.strokeStyle = "#183a56"; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = "#183a56";
        ctx.beginPath(); ctx.roundRect(46, by, W - 92, 46, [8, 8, 0, 0]); ctx.fill();
        ctx.textAlign = "right"; ctx.fillStyle = "#faf6ee"; ctx.font = "800 21px Cairo, sans-serif";
        ctx.fillText("خلاصة التقدير الاستراتيجي وتفصيل استنزاف العدو:", W - 74, by + 31);

        // Right sub-card: Enemy Drain spotlight
        ctx.fillStyle = "#7c1f29";
        ctx.beginPath(); ctx.roundRect(W - 46 - 470, by + 62, 444, 146, 8); ctx.fill();
        ctx.textAlign = "center"; ctx.fillStyle = "#f4d68c"; ctx.font = "800 18px Cairo, sans-serif";
        ctx.fillText("إجمالي استنزاف العدو المرصود اليوم", W - 46 - 248, by + 94);
        ctx.save(); ctx.direction = "ltr";
        ctx.fillStyle = "#faf6ee"; ctx.font = "900 46px IBM Plex Mono, Cairo, sans-serif";
        ctx.fillText(fmtShort(drain.total || 0), W - 46 - 248, by + 146);
        ctx.restore();
        ctx.direction = "rtl"; ctx.fillStyle = "rgba(255,255,255,0.88)"; ctx.font = "700 16px Cairo, sans-serif";
        const drainSub = drain.maxBattle
          ? `أعلى معركة: ${fmtShort(drain.maxBattle.cost)} (${drain.maxBattle.regionName || drain.maxBattle.winnerAr})`
          : (drain.treasuryPct ? `يعادل ${drain.treasuryPct}% من خزينة العراق` : `متوسط المعركة: ${fmtShort(drain.avg || 0)}`);
        ctx.fillText(drainSub, W - 46 - 248, by + 184);

        // Left text: concise strategic summary with live cohesion & treasuryPct
        const summaryText = `سُجل اليوم ${k.wins || 0} انتصارات مقابل ${k.losses || 0} خسائر ضمن ${k.warsCount || 0} حرب نشطة${coh.battlePct != null ? `، بتماسك قتالي للتحالف ${coh.battlePct}%` : ""}${coh.strategicLevels != null ? ` وموارد ${coh.strategicLevels}/18` : ""}.${drain.treasuryPct ? ` استنزاف الخصم (${fmtShort(drain.total)}) يعادل ${drain.treasuryPct}% من خزينة العراق بمتوسط ${fmtShort(drain.avg || 0)} للمعركة.` : ""}`;
        ctx.textAlign = "right"; ctx.fillStyle = "#1f3042"; ctx.font = "700 24px Cairo, sans-serif";
        drawWrapped(ctx, summaryText, W - 46 - 498, by + 104, W - 620, 42, 3);

        drawArchivalFooter(ctx, W, H, ["التحليل الاستراتيجي", "تفصيل استنزاف العدو", "تماسك التحالف"], `موجز العراق · العدد ${issueNo}`, "#183a56");

      /* ─── BOARD 6: CREAMY EDITORIAL NOTE + DARK EMERALD RADIO (Clean 2-Card Layout) ─── */
      } else if (def.id === "editor") {
        ctx.fillStyle = "#f3efe3"; ctx.fillRect(0, 0, W, H);
        drawArchivalMasthead(ctx, W, issueNo, arDate, "كلمة المحرر", "#174d3b");
        const song = RADIO_SONGS.find((x) => x.id === mj.prefs.songId) || RADIO_SONGS[0];

        // Spacious Editorial Quote Card
        ctx.fillStyle = "#faf7f0";
        ctx.beginPath(); ctx.roundRect(76, 178, W - 152, 310, 14); ctx.fill();
        ctx.strokeStyle = "#d4af55"; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = "#174d3b"; ctx.fillRect(W - 88, 178, 12, 310);
        ctx.direction = "rtl"; ctx.textAlign = "center";
        ctx.fillStyle = "#8f252e"; ctx.font = "800 26px Cairo, sans-serif";
        ctx.fillText("كلمة المحرر · خلاصة اليوم", W / 2, 242);
        ctx.strokeStyle = "#d4af55"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(W / 2 - 140, 266); ctx.lineTo(W / 2 + 140, 266); ctx.stroke();
        ctx.fillStyle = "#17293c"; ctx.font = "700 40px Amiri, Cairo, serif";
        drawWrapped(ctx, `« نستمر معاً في توثيق يوميات العراق وتحالف ${allyName} بأرقام موثقة وحقائق واضحة بعيداً عن المبالغة. »`, W / 2, 338, W - 280, 62, 2);

        // Spacious Dark Emerald Morning Radio Card
        ctx.fillStyle = "#0e2b21";
        ctx.beginPath(); ctx.roundRect(76, 526, W - 152, 304, 14); ctx.fill();
        drawSunburst(ctx, 160, 678, 280, "rgba(216,184,106,0.14)");
        drawSunburst(ctx, W - 160, 678, 280, "rgba(216,184,106,0.1)");
        ctx.strokeStyle = "#d4af55"; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = "#f0cb6f"; ctx.font = "800 30px Cairo, sans-serif";
        ctx.fillText(`🎵 إذاعة الصباح: ${song.label}`, W / 2, 608);
        ctx.strokeStyle = "rgba(240,203,111,0.35)"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(W / 2 - 200, 634); ctx.lineTo(W / 2 + 200, 634); ctx.stroke();
        ctx.fillStyle = "#faf6ee"; ctx.font = "700 44px Amiri, Cairo, serif";
        drawWrapped(ctx, `« ${song.quote} »`, W / 2, 712, W - 300, 64, 2);

        drawArchivalFooter(ctx, W, H, ["كلمة المحرر", "إذاعة الصباح"], `موجز العراق · العدد ${issueNo}`, "#174d3b");
      }

      const { dataUrl, sizeKb } = compressCanvasToJpeg(c);
      boards.push({
        id: def.id,
        title: def.title,
        pos: def.pos,
        tag: def.tag,
        dataUrl,
        sizeKb,
        uploadedUrl: oldMap.get(def.id) || "",
      });
    }
    mj.boards = boards;
    rerender();
  }

  /* ===================== UPLOAD & INSERTION ===================== */
  async function uploadSingleBoard(boardId) {
    const b = mj.boards.find((x) => x.id === boardId);
    if (!b || !b.dataUrl) return "";
    mj.uploadingId = boardId;
    rerender();
    try {
      const res = await fetch("/api/mojaz/upload", {
        method: "POST",
        headers: authHeaders(),
        credentials: "same-origin",
        body: JSON.stringify({
          imageBase64: b.dataUrl,
          name: `mojaz-iraq-${b.id}`,
          apiKey: mj.prefs.imgbbApiKey || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) throw new Error(json.error || "فشل الرفع");
      b.uploadedUrl = json.url;
      toast(`تم رفع «${b.title}» إلى imgbb ✓`);
      return json.url;
    } catch (e) {
      toast(e.message || "تعذر رفع الصورة إلى imgbb");
      return "";
    } finally {
      mj.uploadingId = "";
      rerender();
    }
  }

  async function uploadAllBoards(silent = false) {
    if (mj.uploadingAll) return;
    mj.uploadingAll = true;
    rerender();
    try {
      const targets = mj.boards.filter((b) => isBoardEnabled(b.id) && !b.uploadedUrl);
      await Promise.all(
        targets.map(async (b) => {
          try {
            const res = await fetch("/api/mojaz/upload", {
              method: "POST",
              headers: authHeaders(),
              credentials: "same-origin",
              body: JSON.stringify({
                imageBase64: b.dataUrl,
                name: `mojaz-iraq-${b.id}`,
                apiKey: mj.prefs.imgbbApiKey || undefined,
              }),
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok && json.url) b.uploadedUrl = json.url;
          } catch {}
        }),
      );
      if (!silent) {
        const upCount = mj.boards.filter((b) => isBoardEnabled(b.id) && b.uploadedUrl).length;
        toast(upCount ? `تم رفع ${upCount} لوحات إلى imgbb ✓` : "تعذر الرفع — أضف مفتاح imgbb أو استخدم النسخ المضغوط المباشر.");
      }
    } finally {
      mj.uploadingAll = false;
      rerender();
    }
  }

  async function uploadCustomFile(file, title, pos) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await fetch("/api/mojaz/upload", {
          method: "POST",
          headers: authHeaders(),
          credentials: "same-origin",
          body: JSON.stringify({
            imageBase64: String(reader.result || ""),
            name: `mojaz-extra-${Date.now()}`,
            apiKey: mj.prefs.imgbbApiKey || undefined,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.url) throw new Error(json.error || "فشل الرفع");
        mj.extraImages.push({ id: `ex-${Date.now()}`, title: title || file.name, pos: pos || "داخل المقال", url: json.url });
        saveJson(EXTRA_IMGS_KEY, mj.extraImages);
        toast("تم رفع الصورة الإضافية! اضغط «+ إدراج في المقال» لوضعها بالمكان المطلوب.");
        rerender();
      } catch (e) {
        toast(e.message || "تعذر رفع الملف");
      }
    };
    reader.readAsDataURL(file);
  }

  function insertImageIntoEditor(url, title) {
    if (!url || !isWarEraAllowedImg(url)) {
      return toast("الرابط غير مدعوم من WarEra. استخدم imgbb أو imgur أو postimg.");
    }
    const ed = document.getElementById("mj-editor");
    const snippet = boardImgTag(url, title);
    if (ed) {
      ed.focus();
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && ed.contains(sel.anchorNode)) {
        const range = sel.getRangeAt(0);
        const tmp = document.createElement("div");
        tmp.innerHTML = snippet;
        const node = tmp.firstChild;
        range.collapse(false);
        range.insertNode(node);
      } else {
        ed.insertAdjacentHTML("beforeend", snippet);
      }
      mj.articleHtml = dehydrateEditorDom(ed);
    } else {
      mj.articleHtml = (mj.articleHtml || "") + snippet;
    }
    saveJson(DRAFT_KEY, { html: mj.articleHtml, date: mj.selectedDate, at: Date.now() });
    toast(`تم إدراج «${title}» داخل المقال ✓`);
  }

  /* ===================== BULLETPROOF COPY PIPELINE ===================== */
  function syncFromDom() {
    const ed = document.getElementById("mj-editor");
    if (ed) mj.articleHtml = dehydrateEditorDom(ed);
  }

  async function copyTextFallback(str) {
    try { await navigator.clipboard.writeText(str); return true; }
    catch {
      const ta = document.createElement("textarea");
      ta.value = str;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }

  async function prepareFinalHtmlForCopy() {
    syncFromDom();
    if (!mj.articleHtml) {
      toast("ولّد العدد أولاً.");
      return null;
    }
    const enabled = mj.boards.filter((b) => isBoardEnabled(b.id));
    const pending = enabled.filter((b) => !b.uploadedUrl);
    if (pending.length && (mj.data?.capabilities?.imgbbConfigured || mj.prefs.imgbbApiKey)) {
      toast(`جاري رفع ${pending.length} لوحات إلى imgbb قبل النسخ...`);
      await uploadAllBoards(true);
    }
    const withImgs = injectImageUrls(mj.articleHtml, true, true);
    const finalHtml = cleanHtmlForWarEra(withImgs, { allowDataFallback: true });
    const kb = Math.max(1, Math.round(new Blob([finalHtml]).size / 1024));
    const uploadedAll = enabled.every((b) => !!b.uploadedUrl);
    return { finalHtml, kb, uploadedAll, count: enabled.length };
  }

  async function copyFullRich() {
    const prep = await prepareFinalHtmlForCopy();
    if (!prep) return;
    const { finalHtml, kb, uploadedAll, count } = prep;
    // URL-free plain text prevents Chrome/Android from auto-linking lines into blue underlines
    const plain = htmlToPlainClean(finalHtml, true);
    const wrappedHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><!--StartFragment-->${finalHtml}<!--EndFragment--></body></html>`;

    try {
      if (window.ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([wrappedHtml], { type: "text/html" }),
            "text/plain": new Blob([plain], { type: "text/plain" }),
          }),
        ]);
        toast(
          uploadedAll
            ? `تم النسخ الغني (${kb} KB / ${WARERA_MAX_KB} KB) مع ${count} صور وألوان ومنشن ✓`
            : `تم النسخ الغني المضغوط (${kb} KB / ${WARERA_MAX_KB} KB) مع الصور والألوان ✓`,
        );
        return;
      }
    } catch {}
    await copyTextFallback(finalHtml);
    toast(`تم نسخ HTML جاهز (${kb} KB / ${WARERA_MAX_KB} KB) ✓`);
  }

  async function copyRawHtml() {
    const prep = await prepareFinalHtmlForCopy();
    if (!prep) return;
    const { finalHtml, kb, uploadedAll, count } = prep;
    const ok = await copyTextFallback(finalHtml);
    toast(
      ok
        ? uploadedAll
          ? `تم نسخ HTML جاهز (${kb} KB / ${WARERA_MAX_KB} KB) مع النص وتعديلك + ${count} صور + المنشن والألوان ✓`
          : `تم نسخ HTML جاهز مضغوط (${kb} KB / ${WARERA_MAX_KB} KB) مع النص وتعديلك والصور والألوان ✓`
        : "تعذر النسخ إلى الحافظة",
    );
  }

  async function copyPlainOnly() {
    syncFromDom();
    if (!mj.articleHtml) return toast("ولّد العدد أولاً.");
    const plain = htmlToPlainClean(mj.articleHtml, true);
    await copyTextFallback(plain);
    toast("تم نسخ النص العادي بدون صور أو روابط!");
  }

  async function generateIssue() {
    if (!mj.data) return;
    mj.articleHtml = buildDeterministicArticle();
    mj.generated = true;
    mj.audit = runNumberAudit(mj.articleHtml);
    saveJson(DRAFT_KEY, { html: mj.articleHtml, date: mj.selectedDate, at: Date.now() });
    await renderAllBoards(true);
    saveToArchive();
    const pal = getActivePalette(getIssueNumber(mj.selectedDate));
    toast(`تم توليد العدد ${getIssueNumber(mj.selectedDate)} بلوحة ألوان «${pal.label}» وحُفظ في الأرشيف ✓`);
  }

  async function runAiAction(action) {
    syncFromDom();
    if (!mj.articleHtml || mj.rewriting) return;
    mj.rewriting = true;
    rerender();
    try {
      const currentPlain = htmlToPlainClean(mj.articleHtml, true);
      const res = await fetch("/api/mojaz/rewrite", {
        method: "POST",
        headers: authHeaders(),
        credentials: "same-origin",
        body: JSON.stringify({
          action,
          tone: mj.prefs.tone,
          text: currentPlain,
          contextSummary: `تاريخ: ${mj.selectedDate} · خزينة: ${fmtShort(mj.data?.kpis?.treasury || 0)} · دخل يومي: ${fmtShort(mj.data?.kpis?.dailyIncome || 0)} · مواطنون نشطون: ${fmtShort(mj.data?.kpis?.activeCitizens || 0)}`,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.text) throw new Error(json.error || "تعذرت الصياغة");
      const cNames = ["العراق", mj.data?.allianceName || "P.A.S.T.A.", ...(mj.data?.events || []).flatMap((e) => (e.countries || []).map(localCountryAr))];
      const rNames = (mj.data?.events || []).map((e) => e.regionName).filter(Boolean);
      const paras = String(json.text)
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => pRtl(colorizeSafe(p, cNames, rNames)))
        .join("");
      if (action === "outro") {
        mj.articleHtml = mj.articleHtml + "<hr>" + paras;
      } else {
        mj.articleHtml = `<!--IMG:header-->${paras}<!--IMG:frontpage--><!--IMG:battles--><!--IMG:diplomacy--><!--IMG:indicators--><!--IMG:editor-->`;
      }
      mj.audit = runNumberAudit(mj.articleHtml);
      saveJson(DRAFT_KEY, { html: mj.articleHtml, date: mj.selectedDate, at: Date.now() });
      toast(action === "outro" ? "تمت إضافة الخاتمة!" : "تمت إعادة الصياغة مع الحفاظ على تنسيق WarEra RTL!");
    } catch (e) {
      toast(e.message || "استمر بالمسودة الجاهزة والتعديل اليدوي.");
    } finally {
      mj.rewriting = false;
      rerender();
    }
  }

  function downloadBoard(b) {
    const a = document.createElement("a");
    a.href = b.dataUrl;
    a.download = `mojaz-iraq-${b.id}.jpg`;
    a.click();
  }

  function openLightbox(src, title) {
    document.getElementById("mj-lightbox")?.remove();
    const el = document.createElement("div");
    el.id = "mj-lightbox";
    el.className = "mj-lightbox";
    el.innerHTML = `<div class="mj-lightbox-inner"><img src="${esc(src)}" alt="${esc(title)}" /><div style="display:flex;gap:8px;align-items:center"><strong style="color:#fff">${esc(title)}</strong><button type="button" class="p1-btn xs" id="mj-lb-close">✕ إغلاق</button></div></div>`;
    document.body.appendChild(el);
    el.addEventListener("click", (e) => { if (e.target === el || e.target.id === "mj-lb-close") el.remove(); });
  }

  /* ===================== RENDER ===================== */
  function renderAuthGate() {
    if (!mj.authChecked) {
      checkAuth();
      return `<div class="panel" style="text-align:center;padding:28px"><div class="spinner" style="margin:0 auto 10px"></div><p>جاري التحقق من صلاحيات وزارة الإعلام...</p></div>`;
    }
    return `
      <div class="mj-gate">
        <div style="font-size:2rem;margin-bottom:6px">🔒</div>
        <h3>استوديو «الموجز اليومي» — للمخوّلين فقط</h3>
        <p>هذا القسم مخصص حصرياً لـ <strong>7ayawi</strong>، <strong>رئيس العراق</strong>، <strong>نائب الرئيس</strong>، <strong>وزير الإعلام</strong>، و<strong>جميع رؤساء الدول في WarEra</strong> — أو عبر رمز الإعلام / المحرر (<code>EDITOR_PASSCODE</code>).</p>
        <div class="mj-gate-tabs">
          <button type="button" class="p1-chip ${mj.authMode === "code" ? "active" : ""}" data-mj-amode="code">🔑 رمز الإعلام / المطور</button>
          <button type="button" class="p1-chip ${mj.authMode === "apikey" ? "active" : ""}" data-mj-amode="apikey">🛡️ مفتاح WarEra API</button>
        </div>
        <form id="mj-auth-form" class="mj-gate-form">
          ${mj.authMode === "code" ? `
            <input id="mj-auth-name" class="search-input" type="text" placeholder="اسم الناشر (مثال: 7ayawi أو اسمك في اللعبة)" />
            <input id="mj-auth-code" class="search-input" type="password" placeholder="أدخل EDITOR_PASSCODE أو رمز المطور" autocomplete="off" />
          ` : `
            <input id="mj-auth-key" class="search-input" type="password" placeholder="أدخل مفتاح WARERA_API_KEY للتحقق الحي من منصبك" autocomplete="off" />
          `}
          ${mj.authErr ? `<div style="color:#f87171;font-size:0.8rem">${esc(mj.authErr)}</div>` : ""}
          <button type="submit" class="btn-primary" ${mj.authBusy ? "disabled" : ""}>${mj.authBusy ? "⏳ جاري التحقق..." : "دخول إلى استوديو الموجز"}</button>
        </form>
      </div>`;
  }

  function renderSection() {
    if (!mj.session) return renderAuthGate();
    if (!mj.data && !mj.loading && !mj.err) fetchEvents(false);

    const d = mj.data;
    const k = d?.kpis || {};
    const prev = d?._prevSnap;
    const diffMoney = prev ? (k.treasury || 0) - (prev.treasury || 0) : 0;
    const diffPop = prev ? (k.activeCitizens || k.population || 0) - (prev.population || 0) : 0;
    const events = (d?.events || []).filter((e) => {
      if (mj.filter === "all") return true;
      if (mj.filter === "iraq") return e.scope === "iraq";
      if (mj.filter === "alliance") return e.scope === "iraq" || e.scope === "alliance";
      return e.category === mj.filter;
    });

    const plainWords = htmlToPlainClean(mj.articleHtml, true).split(/\s+/).filter(Boolean).length;
    const enabledBoards = mj.boards.filter((b) => isBoardEnabled(b.id));
    const finalPreviewHtml = cleanHtmlForWarEra(injectImageUrls(mj.articleHtml, true, true), { allowDataFallback: true });
    const payloadKb = Math.max(1, Math.round((new Blob([finalPreviewHtml]).size / 1024) * 10) / 10);
    const boardsTotalKb = enabledBoards.reduce((s, b) => s + (b.sizeKb || 0), 0);
    const uploadedCount = enabledBoards.filter((b) => Boolean(b.uploadedUrl)).length;

    return `
      <div class="mj-wrap">
        <div class="mj-topbar">
          <div class="mj-title-block">
            <h3>📰 الموجز اليومي — ${esc(formatArabicDateLong(mj.selectedDate || d?.todayBaghdad))} <span class="chip gold" style="font-size:0.65rem">توقيت بغداد UTC+3</span></h3>
            <div class="mj-title-sub">العدد <strong class="mono">${getIssueNumber(mj.selectedDate || d?.todayBaghdad)}</strong> · المحرّر: <strong>${esc(mj.session.username)}</strong> (${esc(mj.session.roleLabel)}) · أحداث العدد: <strong class="mono">${fmt(d?.events?.length || 0)}</strong></div>
          </div>
          <div class="mj-actions-row">
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:0.74rem;color:#f0cb6f;font-weight:700">العدد
              <input type="number" id="mj-issue-num" class="search-input mono" min="1" max="9999" style="width:68px;padding:5px 6px;font-size:0.78rem;text-align:center" value="${getIssueNumber(mj.selectedDate || d?.todayBaghdad)}" />
            </label>
            <input type="date" id="mj-date-input" class="search-input" style="width:auto;padding:5px 8px;font-size:0.78rem" value="${esc(mj.selectedDate)}" />
            <button type="button" class="btn-primary" id="mj-generate-btn">✨ توليد العدد والصحف (6)</button>
            <button type="button" class="btn-secondary" id="mj-refresh-btn">🔄 تحديث السجل</button>
            <button type="button" class="btn-secondary" id="mj-json-btn">📥 JSON يدوي</button>
            <button type="button" class="p1-btn xs" id="mj-logout-btn">خروج</button>
          </div>
          ${(d?.availableDates || []).length ? `
            <div class="mj-date-pills" style="width:100%">
              ${d.availableDates.map((dt) => `<button type="button" class="p1-chip ${dt === mj.selectedDate ? "active" : ""}" data-mj-date="${esc(dt)}">${esc(dt)}</button>`).join("")}
            </div>
          ` : ""}
        </div>

        ${mj.loading && !d ? `<div class="panel" style="text-align:center;padding:24px"><div class="spinner" style="margin:0 auto 10px"></div><p>جاري سحب سجل أحداث العراق والتحالف وحساب استنزاف العدو...</p></div>` : ""}
        ${mj.err ? `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(mj.err)}</p><button type="button" class="btn-primary" id="mj-retry-btn">إعادة المحاولة</button> <button type="button" class="btn-secondary" id="mj-json-btn-2">لصق JSON خام يدوياً</button></div>` : ""}

        ${d ? `
          <div class="mj-kpis">
            <div class="mj-kpi"><span>ثروة خزينة الدولة</span><strong class="mono gold-text">${fmtShort(k.treasury)}</strong><small>${diffMoney ? `<b style="color:${diffMoney > 0 ? "#6ec294" : "#e87a82"}">${fmtDelta(diffMoney, true)}</b> · ` : ""}الدخل اليومي: ${fmtShort(k.dailyIncome || 0)}</small></div>
            <div class="mj-kpi"><span>المواطنون النشطون</span><strong class="mono emerald-text">${fmtShort(k.activeCitizens || 0)}</strong><small>${diffPop ? `<b style="color:${diffPop > 0 ? "#6ec294" : "#e87a82"}">${fmtDelta(diffPop, false)}</b> · ` : ""}إجمالي السكان: ${fmt(k.population)}</small></div>
            <div class="mj-kpi"><span>تحالف ${esc(d.allianceName || "P.A.S.T.A.")}</span><strong class="mono" style="color:#38bdf8">${d.allianceCohesion?.battlePct != null ? `${d.allianceCohesion.battlePct}%` : `${fmt(d.allianceMemberCount || 0)} دولة`}</strong><small>موارد: ${d.allianceCohesion?.strategicLevels ?? "—"}/18 · حلفاء: ${fmt(k.alliesCount)}</small></div>
            <div class="mj-kpi"><span>استنزاف العدو</span><strong class="mono crimson-text">${d.enemyDrain?.total ? fmtShort(d.enemyDrain.total) : "0"}</strong><small>${d.enemyDrain?.treasuryPct ? `${d.enemyDrain.treasuryPct}% من الخزينة · ` : ""}${fmt(k.warsCount)} حرب نشطة</small></div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h3>⏱️ سجل أحداث اليوم (${events.length})</h3>
              <div class="p1-chip-row">
                ${[["all","الكل"],["iraq","العراق"],["alliance","التحالف"],["battles","الجبهات"],["diplomacy","الدبلوماسية"],["economy","الاقتصاد"]].map(([k2,lbl]) => `<button type="button" class="p1-chip ${mj.filter === k2 ? "active" : ""}" data-mj-filter="${k2}">${lbl}</button>`).join("")}
              </div>
            </div>
            <div class="mj-feed">
              ${events.length ? events.map((ev) => `
                <div class="mj-ev-row">
                  <div class="mj-ev-time mono">${esc(ev.baghdadTime)}</div>
                  <div class="mj-ev-type ${esc(ev.category)}">${esc(ev.typeAr)}</div>
                  <div>
                    <span class="mj-ev-flags">${(ev.countries || []).slice(0, 2).map((c) => `<img src="${flagUrl(c.code)}" alt="${esc(localCountryAr(c))}" />`).join("")}</span>
                    ${esc(ev.summaryAr)}${ev.enemyCost ? ` <span class="emerald-text" style="font-size:0.74rem">[استنزاف: ${fmtShort(ev.enemyCost)}]</span>` : ""}
                  </div>
                  <span class="chip ${ev.scope === "iraq" ? "gold" : "emerald"} mj-ev-scope" style="font-size:0.62rem">${ev.scope === "iraq" ? "شأن عراقي" : "التحالف"}</span>
                </div>
              `).join("") : `<div class="muted" style="text-align:center;padding:18px;font-size:0.84rem">لا توجد أحداث مطابقة لهذا الفلتر في تاريخ ${esc(mj.selectedDate)}.</div>`}
            </div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h3>✍️ محرر العدد والصياغة (مطابق لـ WarEra RTL)</h3>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="btn-secondary" id="mj-restore-draft">↺ استرجاع مسودة</button>
                <button type="button" class="btn-secondary" id="mj-reset-html">استعادة الأصل</button>
                <span class="chip emerald mono">${plainWords} كلمة</span>
              </div>
            </div>

            <div class="mj-controls-grid">
              <div class="mj-box">
                <span class="mj-box-lbl">النبرة التحريرية وسقف البنود والمنشن</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
                  <select id="mj-tone-sel" class="mj-tb-sel" style="flex:1">
                    ${TONES.map(([v, l]) => `<option value="${v}" ${mj.prefs.tone === v ? "selected" : ""}>${l}</option>`).join("")}
                  </select>
                  <select id="mj-cap-sel" class="mj-tb-sel">
                    ${[3, 6, 10, 15].map((n) => `<option value="${n}" ${Number(mj.prefs.itemCap) === n ? "selected" : ""}>${n} أحداث</option>`).join("")}
                  </select>
                </div>
                <select id="mj-mention-sel" class="mj-tb-sel" style="width:100%;margin-bottom:6px" title="طريقة منشن الدول والتحالف والوحدات (مطابق لشروط التقرير الأسبوعي)">
                  ${MOJAZ_MENTION_MODES.map(([v, l]) => `<option value="${v}" ${(mj.prefs.mentionMode || "hybrid_live") === v ? "selected" : ""}>${l}</option>`).join("")}
                </select>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button type="button" class="p1-btn xs gold" id="mj-ai-tone" ${mj.rewriting ? "disabled" : ""}>صياغة بالنبرة</button>
                  <button type="button" class="p1-btn xs" id="mj-ai-human" ${mj.rewriting ? "disabled" : ""}>تبسيط النص</button>
                  <button type="button" class="p1-btn xs" id="mj-ai-outro" ${mj.rewriting ? "disabled" : ""}>+ خاتمة قصيرة</button>
                </div>
              </div>

              <div class="mj-box">
                <span class="mj-box-lbl">الفقرات الإضافية وضغط الصور (تُحفظ تلقائياً)</span>
                <div class="mj-checks">
                  ${[
                    ["situation", "الوضع الراهن"],
                    ["enemyDrain", "استنزاف العدو"],
                    ["watchFronts", "جبهات تحت المتابعة"],
                    ["topAlly", "أبرز دولة داعمة"],
                    ["editorNote", "كلمة المحرر"],
                  ].map(([sk, sl]) => `<label><input type="checkbox" data-mj-sec="${sk}" ${mj.prefs.sections[sk] ? "checked" : ""} /> ${sl}</label>`).join("")}
                  <label title="ضغط الصور إلى ≤42 KB للوحة لتفادي حد 2048 KB نهائياً"><input type="checkbox" id="mj-size-saver" ${mj.prefs.sizeSaver !== false ? "checked" : ""} /> ضغط فائق (≤42KB)</label>
                </div>
                <input id="mj-imgbb-key" type="password" class="search-input mono" style="font-size:0.72rem;padding:4px 8px;margin-top:6px" placeholder="مفتاح imgbb المجاني (اختياري)" value="${esc(mj.prefs.imgbbApiKey || "")}" />
              </div>

              <div class="mj-box">
                <span class="mj-box-lbl">🎨 ألوان المقال (تتغير كل عدد تلقائياً)</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
                  <select id="mj-pal-sel" class="mj-tb-sel" style="flex:1">
                    <option value="auto" ${mj.prefs.paletteId === "auto" ? "selected" : ""}>تلقائي حسب رقم العدد</option>
                    ${PALETTES.map((p) => `<option value="${p.id}" ${mj.prefs.paletteId === p.id ? "selected" : ""}>${p.label}</option>`).join("")}
                  </select>
                  <button type="button" class="p1-btn xs gold" id="mj-pal-rand">🎲 لون جديد</button>
                </div>
                ${(() => { const p = getActivePalette(getIssueNumber(mj.selectedDate)); return `<div style="display:flex;gap:5px;align-items:center;font-size:0.72rem;color:var(--text-muted)">الحالي: <span class="mj-color-dot" style="background:${p.head};width:13px;height:13px"></span><span class="mj-color-dot" style="background:${p.win};width:13px;height:13px"></span><span class="mj-color-dot" style="background:${p.loss};width:13px;height:13px"></span><span class="mj-color-dot" style="background:${p.region};width:13px;height:13px"></span> <strong>${p.label}</strong></div>`; })()}
              </div>

              <div class="mj-box">
                <span class="mj-box-lbl">🎵 إذاعة الصباح (فيديو YouTube مباشر)</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:6px">
                  <select id="mj-song-sel" class="mj-tb-sel" style="flex:1">
                    ${RADIO_SONGS.map((sg) => `<option value="${sg.id}" ${mj.prefs.songId === sg.id ? "selected" : ""}>${esc(sg.label)}</option>`).join("")}
                  </select>
                  <button type="button" class="p1-btn xs" id="mj-song-rand">🎲</button>
                </div>
                <input id="mj-yt-custom" class="search-input" type="url" style="font-size:0.74rem;padding:4px 8px;margin-bottom:5px" placeholder="رابط فيديو YouTube مخصص (اختياري)" value="${esc(mj.prefs.customYoutubeUrl || "")}" />
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                  <button type="button" class="p1-btn xs gold" id="mj-yt-copy">📋 نسخ رابط YouTube</button>
                  <span class="muted" style="font-size:0.68rem">في WarEra: (+) ← Add a YouTube Video</span>
                </div>
              </div>
            </div>

            ${mj.audit ? (
              mj.audit.unmatched.length
                ? `<div class="mj-audit warn">⚠️ تدقيق الأرقام: راجع الأرقام التالية يدوياً: <span class="mono">${mj.audit.unmatched.map(esc).join(" · ")}</span></div>`
                : `<div class="mj-audit ok">✅ تدقيق الأرقام: جميع الأرقام في المقال متطابقة مع سجل WarEra (${mj.audit.total} رقم).</div>`
            ) : ""}

            <div class="mj-size-gauge">
              <span>حجم HTML النهائي: <strong class="mono ${payloadKb < WARERA_MAX_KB ? "emerald-text" : "crimson-text"}">${payloadKb} KB / ${WARERA_MAX_KB} KB</strong> · اللوحات المفعّلة: <strong class="mono">${enabledBoards.length}/6 (${boardsTotalKb} KB)</strong> · المرفوعة: <strong class="mono ${uploadedCount === enabledBoards.length ? "emerald-text" : "gold-text"}">${uploadedCount}/${enabledBoards.length}</strong></span>
              <span class="muted" style="font-size:0.72rem">${d.capabilities?.imgbbConfigured || mj.prefs.imgbbApiKey ? "✅ imgbb جاهز للرفع التلقائي" : "✅ الصور تُدمج مضغوطة تلقائياً (≤42KB للوحة)"}</span>
            </div>

            <div class="mj-copy-bar">
              <button type="button" class="btn-primary" id="mj-copy-html" ${mj.uploadingAll ? "disabled" : ""}>${mj.uploadingAll ? "⏳ جاري الرفع والنسخ..." : "📋 نسخ HTML جاهز (النص وتعديلك + الصور + المنشن + الألوان)"}</button>
              <button type="button" class="btn-secondary" id="mj-copy-rich" ${mj.uploadingAll ? "disabled" : ""}>✨ نسخ غني (Rich Paste)</button>
              <button type="button" class="btn-secondary" id="mj-copy-title">🏷️ نسخ عنوان العدد</button>
              <button type="button" class="btn-secondary" id="mj-copy-plain">📝 نص عادي بدون صور</button>
            </div>

            <div class="mj-toolbar" role="toolbar" aria-label="أدوات التنسيق">
              <button type="button" class="mj-tb-btn" data-mj-cmd="bold"><b>B</b></button>
              <button type="button" class="mj-tb-btn" data-mj-cmd="italic"><i>I</i></button>
              <button type="button" class="mj-tb-btn" data-mj-cmd="removeFormat">إلغاء تنسيق</button>
              <button type="button" class="mj-tb-btn" data-mj-block="H2">H2</button>
              <button type="button" class="mj-tb-btn" data-mj-block="H3">H3</button>
              <button type="button" class="mj-tb-btn" data-mj-block="P">P</button>
              <button type="button" class="mj-tb-btn" data-mj-block="BLOCKQUOTE">❝</button>
              <button type="button" class="mj-tb-btn" data-mj-cmd="insertHorizontalRule">―</button>
              <button type="button" class="mj-tb-btn" data-mj-cmd="justifyRight">يمين</button>
              <button type="button" class="mj-tb-btn" data-mj-cmd="justifyCenter">وسط</button>
              <button type="button" class="mj-tb-btn" data-mj-cmd="undo">↶</button>
              <button type="button" class="mj-tb-btn" data-mj-cmd="redo">↷</button>
              <select id="mj-fsize-sel" class="mj-tb-sel" title="حجم الخط">
                <option value="">Tt الحجم</option>
                ${FONT_SIZES.map(([px, lbl]) => `<option value="${px}">${lbl}</option>`).join("")}
              </select>
              ${WARERA_COLORS.map((col) => `<button type="button" class="mj-color-dot" style="background:${col}" data-mj-color="${col}" title="لون ${col}"></button>`).join("")}
              <select id="mj-hilite-sel" class="mj-tb-sel" title="تمييز الخلفية">
                <option value="">تمييز</option>
                ${WARERA_HIGHLIGHTS.map(([bg, lbl]) => `<option value="${bg}">${lbl}</option>`).join("")}
              </select>
            </div>
            <div id="mj-editor" class="mj-editor" contenteditable="true" dir="rtl" spellcheck="false">${mj.articleHtml ? hydrateEditorHtml(mj.articleHtml) : `<p dir="rtl" style="color:#94a3b8;text-align:center">اضغط «توليد العدد والصحف (6)» بالأعلى لبناء مقال اليوم واللوحات الصحفية فوراً.</p>`}</div>
            <div style="font-size:0.72rem;color:var(--text-muted);margin-top:6px">💡 للّصق النظيف داخل WarEra: افتح مسودة جديدة تماماً واضغط «نسخ HTML جاهز» — يُحفظ تعديلك من المحرر وتُدمج الصور والمنشن والألوان بدون خطوط زرقاء.</div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h3>🖼️ لوحات الصحيفة الـ 6 الأساسية (ثيم أرشيفي + غرفة عمليات + أعلام حقيقية)</h3>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="btn-primary" id="mj-upload-all" ${mj.uploadingAll ? "disabled" : ""}>${mj.uploadingAll ? "⏳ جاري الرفع..." : "☁️ رفع كل الصور إلى imgbb"}</button>
                <button type="button" class="btn-secondary" id="mj-dl-all">⬇ تحميل جميع اللوحات</button>
              </div>
            </div>

            <div class="mj-cover-fields">
              <input id="mj-cv-head" class="search-input" type="text" placeholder="العنوان الرئيسي للغلاف" value="${esc(mj.cover.headline)}" />
              <input id="mj-cv-acc" class="search-input" type="text" placeholder="الكلمة المميّزة" value="${esc(mj.cover.accent)}" />
              <input id="mj-cv-sub" class="search-input" type="text" placeholder="السطر التمهيدي" value="${esc(mj.cover.subtitle)}" />
              <input id="mj-cv-bal" class="search-input" type="text" placeholder="شريط ميزان اليوم" value="${esc(mj.cover.balance)}" />
              <button type="button" class="btn-secondary" id="mj-update-boards">🎨 تحديث اللوحات (مع حفظ الروابط)</button>
            </div>

            ${mj.boards.length ? `
              <div class="mj-boards-grid">
                ${mj.boards.map((b) => `
                  <div class="mj-board-card">
                    <img src="${b.dataUrl}" alt="${esc(b.title)}" data-mj-zoom="${esc(b.id)}" />
                    <div class="mj-board-meta">
                      <div class="mj-board-head">
                        <span>${esc(b.tag || b.title)}</span>
                        <label style="display:inline-flex;align-items:center;gap:4px;font-size:0.7rem;cursor:pointer"><input type="checkbox" data-mj-binc="${esc(b.id)}" ${isBoardEnabled(b.id) ? "checked" : ""} /> إدراج <span class="mono" style="color:var(--gold-bright)">(${b.sizeKb}KB)</span></label>
                      </div>
                      <div style="font-size:0.8rem;font-weight:700">${esc(b.title)}</div>
                      <div class="mj-board-pos">الموضع: ${esc(b.pos)}</div>
                      <div class="mj-board-btns">
                        <button type="button" class="p1-btn xs primary" data-mj-up="${esc(b.id)}" ${mj.uploadingId === b.id ? "disabled" : ""}>${b.uploadedUrl ? "✓ مرفوعة" : (mj.uploadingId === b.id ? "⏳..." : "رفع imgbb")}</button>
                        <button type="button" class="p1-btn xs" data-mj-dl="${esc(b.id)}">تحميل</button>
                        ${b.uploadedUrl ? `<button type="button" class="p1-btn xs gold" data-mj-cpurl="${esc(b.uploadedUrl)}">نسخ الرابط</button><button type="button" class="p1-btn xs" data-mj-ins="${esc(b.uploadedUrl)}" data-mj-institle="${esc(b.title)}">+ إدراج</button>` : ""}
                      </div>
                    </div>
                  </div>
                `).join("")}
              </div>

              <h4 style="margin:14px 0 6px;font-size:0.86rem">📌 قائمة الروابط المرتّبة لإدراجها في المقال</h4>
              <div class="mj-link-list">
                ${mj.boards.map((b, i) => `
                  <div class="mj-link-row">
                    <span class="mj-link-idx">${i + 1}</span>
                    <img src="${b.dataUrl}" alt="" />
                    <div style="min-width:140px;flex:1"><strong>${esc(b.title)}</strong><div class="mj-board-pos">${esc(b.pos)}</div></div>
                    ${b.uploadedUrl ? `<button type="button" class="p1-btn xs gold" data-mj-cpurl="${esc(b.uploadedUrl)}">نسخ الرابط</button><button type="button" class="p1-btn xs" data-mj-ins="${esc(b.uploadedUrl)}" data-mj-institle="${esc(b.title)}">+ إدراج بالمقال</button>` : `<span class="muted" style="font-size:0.72rem">لم تُرفع بعد</span>`}
                  </div>
                `).join("")}
              </div>
            ` : `<p class="muted" style="text-align:center;font-size:0.84rem;margin:10px 0">اضغط «توليد العدد والصحف (6)» لرسم اللوحات الصحفية الست تلقائياً.</p>`}

            <h4 style="margin:16px 0 8px;font-size:0.86rem">➕ إضافة صور خاصة إضافية (تقبل imgbb / imgur / postimg / cloudinary / giphy فقط)</h4>
            <div class="mj-cover-fields">
              <input id="mj-ex-title" class="search-input" type="text" placeholder="عنوان الصورة الإضافية" />
              <input id="mj-ex-pos" class="search-input" type="text" placeholder="موضعها (مثلاً: بعد المقدمة)" />
              <input id="mj-ex-url" class="search-input" type="url" placeholder="رابط مباشر (https://i.ibb.co/...)" />
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="p1-btn xs gold" id="mj-ex-add-url">+ إضافة رابط</button>
                <label class="p1-btn xs primary" style="cursor:pointer;display:inline-flex;align-items:center">📤 رفع ملف imgbb<input type="file" id="mj-ex-file" accept="image/*" hidden /></label>
              </div>
            </div>
            ${mj.extraImages.length ? `
              <div class="mj-link-list">
                ${mj.extraImages.map((ex, i) => `
                  <div class="mj-link-row">
                    <span class="mj-link-idx">${i + 1}</span>
                    <img src="${esc(ex.url)}" alt="" onerror="this.style.display='none'" />
                    <div style="flex:1;min-width:120px"><strong>${esc(ex.title)}</strong><div class="mj-board-pos">${esc(ex.pos)}</div></div>
                    <button type="button" class="p1-btn xs primary" data-mj-ins="${esc(ex.url)}" data-mj-institle="${esc(ex.title)}">+ إدراج بالمقال</button>
                    <button type="button" class="p1-btn xs gold" data-mj-cpurl="${esc(ex.url)}">نسخ الرابط</button>
                    <button type="button" class="p1-btn xs" data-mj-exdel="${esc(ex.id)}">حذف</button>
                  </div>
                `).join("")}
              </div>
            ` : ""}
          </div>

          ${mj.archive.length ? `
            <div class="panel">
              <div class="panel-head"><h3>🗄️ أرشيف آخر الأعداد المحفوظة (${mj.archive.length}/7)</h3></div>
              <div class="mj-link-list">
                ${mj.archive.map((ar) => `
                  <div class="mj-link-row">
                    <span class="mj-link-idx">${ar.issueNumber}</span>
                    <div style="flex:1;min-width:160px"><strong>${esc(ar.title || ar.date)}</strong><div class="mj-board-pos">${esc(ar.date)} · ${ar.uploadedCount || 0}/6 صور مرفوعة</div></div>
                    <button type="button" class="p1-btn xs primary" data-mj-arload="${esc(ar.id)}">↺ تحميل العدد</button>
                    <button type="button" class="p1-btn xs" data-mj-ardel="${esc(ar.id)}">حذف</button>
                  </div>
                `).join("")}
              </div>
            </div>
          ` : ""}
        ` : ""}
      </div>`;
  }

  function bindDynamic(root) {
    if (!root) return;
    root.querySelectorAll("[data-mj-amode]").forEach((b) =>
      b.addEventListener("click", () => { mj.authMode = b.dataset.mjAmode; mj.authErr = ""; rerender(); }),
    );
    const authForm = root.querySelector("#mj-auth-form");
    if (authForm) {
      authForm.addEventListener("submit", (e) => {
        e.preventDefault();
        if (mj.authMode === "code") {
          submitAuth({
            publisherName: root.querySelector("#mj-auth-name")?.value || "",
            accessCode: root.querySelector("#mj-auth-code")?.value || "",
          });
        } else {
          submitAuth({ apiKey: root.querySelector("#mj-auth-key")?.value || "" });
        }
      });
    }

    root.querySelector("#mj-logout-btn")?.addEventListener("click", logoutAuth);
    root.querySelector("#mj-refresh-btn")?.addEventListener("click", () => fetchEvents(true));
    root.querySelector("#mj-retry-btn")?.addEventListener("click", () => fetchEvents(true));
    root.querySelector("#mj-json-btn")?.addEventListener("click", openManualJsonModal);
    root.querySelector("#mj-json-btn-2")?.addEventListener("click", openManualJsonModal);
    root.querySelector("#mj-generate-btn")?.addEventListener("click", generateIssue);
    root.querySelector("#mj-date-input")?.addEventListener("change", (e) => {
      mj.selectedDate = e.target.value;
      fetchEvents(false, mj.selectedDate);
    });
    root.querySelectorAll("[data-mj-date]").forEach((b) =>
      b.addEventListener("click", () => { mj.selectedDate = b.dataset.mjDate; fetchEvents(false, mj.selectedDate); }),
    );
    root.querySelectorAll("[data-mj-filter]").forEach((b) =>
      b.addEventListener("click", () => { mj.filter = b.dataset.mjFilter; rerender(); }),
    );

    root.querySelector("#mj-tone-sel")?.addEventListener("change", (e) => { mj.prefs.tone = e.target.value; savePrefs(); });
    root.querySelector("#mj-cap-sel")?.addEventListener("change", (e) => { mj.prefs.itemCap = Number(e.target.value); savePrefs(); });
    root.querySelector("#mj-mention-sel")?.addEventListener("change", (e) => {
      mj.prefs.mentionMode = e.target.value; savePrefs();
      if (mj.generated) {
        mj.articleHtml = buildDeterministicArticle();
        mj.audit = runNumberAudit(mj.articleHtml);
        rerender();
      }
      toast(mj.prefs.mentionMode === "hybrid_live" ? "تم تفعيل المنشن الحي (@country / @ally / @mu) وفق شروط WarEra ✓" : "تم التبديل إلى أسماء عربية واضحة فقط.");
    });
    root.querySelectorAll("[data-mj-sec]").forEach((chk) =>
      chk.addEventListener("change", (e) => { mj.prefs.sections[chk.dataset.mjSec] = Boolean(e.target.checked); savePrefs(); }),
    );
    root.querySelector("#mj-size-saver")?.addEventListener("change", async (e) => {
      mj.prefs.sizeSaver = Boolean(e.target.checked);
      savePrefs();
      if (mj.data && mj.boards.length) await renderAllBoards(true);
      toast(mj.prefs.sizeSaver ? "تم تفعيل الضغط الفائق للصور (≤42 KB للوحة) ✓" : "تم التبديل للدقة العالية (~95 KB للوحة).");
    });
    root.querySelector("#mj-imgbb-key")?.addEventListener("change", (e) => {
      mj.prefs.imgbbApiKey = (e.target.value || "").trim();
      savePrefs();
      rerender();
      toast(mj.prefs.imgbbApiKey ? "تم حفظ مفتاح imgbb بنجاح ✓" : "تم مسح مفتاح imgbb المخصص.");
    });
    root.querySelectorAll("[data-mj-binc]").forEach((chk) =>
      chk.addEventListener("change", (e) => {
        if (!mj.prefs.includeBoards) mj.prefs.includeBoards = {};
        mj.prefs.includeBoards[chk.dataset.mjBinc] = Boolean(e.target.checked);
        savePrefs();
        rerender();
      }),
    );
    root.querySelector("#mj-song-sel")?.addEventListener("change", (e) => { mj.prefs.songId = e.target.value; savePrefs(); rerender(); });
    root.querySelector("#mj-song-rand")?.addEventListener("click", () => {
      const pick = RADIO_SONGS[Math.floor(Math.random() * RADIO_SONGS.length)];
      mj.prefs.songId = pick.id; savePrefs(); rerender();
      toast(`تم اختيار: ${pick.label}`);
    });

    root.querySelector("#mj-ai-tone")?.addEventListener("click", () => runAiAction("tone"));
    root.querySelector("#mj-ai-human")?.addEventListener("click", () => runAiAction("humanize"));
    root.querySelector("#mj-ai-outro")?.addEventListener("click", () => runAiAction("outro"));

    root.querySelector("#mj-restore-draft")?.addEventListener("click", () => {
      const dr = loadJson(DRAFT_KEY, null);
      if (!dr?.html) return toast("لا توجد مسودة محفوظة.");
      mj.articleHtml = dr.html;
      mj.audit = runNumberAudit(mj.articleHtml);
      rerender();
      toast("تم استرجاع آخر مسودة محفوظة!");
    });
    root.querySelector("#mj-reset-html")?.addEventListener("click", () => {
      if (!mj.data) return;
      mj.articleHtml = buildDeterministicArticle();
      mj.audit = runNumberAudit(mj.articleHtml);
      saveJson(DRAFT_KEY, { html: mj.articleHtml, date: mj.selectedDate, at: Date.now() });
      rerender();
      toast("تمت استعادة النص الأصلي للعدد ✓");
    });

    root.querySelector("#mj-issue-num")?.addEventListener("change", (e) => {
      const val = Math.max(1, Math.min(9999, Math.floor(Number(e.target.value) || 1)));
      const key = mj.selectedDate || mj.data?.selectedDate || "";
      if (key) {
        mj.issueOverrides[key] = val;
        saveJson(ISSUES_KEY, mj.issueOverrides);
      }
      e.target.value = val;
      if (mj.generated) {
        mj.articleHtml = buildDeterministicArticle();
        renderAllBoards(true);
      }
      rerender();
      toast(`تم تعيين رقم العدد إلى ${val} ✓`);
    });
    root.querySelector("#mj-pal-sel")?.addEventListener("change", (e) => {
      mj.prefs.paletteId = e.target.value; savePrefs();
      if (mj.generated) mj.articleHtml = buildDeterministicArticle();
      rerender();
      toast(`تم تفعيل لوحة الألوان: ${getActivePalette(getIssueNumber(mj.selectedDate)).label}`);
    });
    root.querySelector("#mj-pal-rand")?.addEventListener("click", () => {
      const others = PALETTES.filter((p) => p.id !== mj.prefs.paletteId);
      const pick = others[Math.floor(Math.random() * others.length)] || PALETTES[0];
      mj.prefs.paletteId = pick.id; savePrefs();
      if (mj.generated) mj.articleHtml = buildDeterministicArticle();
      rerender();
      toast(`تم تغيير ألوان المقال إلى «${pick.label}» ✓`);
    });
    root.querySelector("#mj-yt-custom")?.addEventListener("input", (e) => {
      mj.prefs.customYoutubeUrl = e.target.value.trim(); savePrefs();
    });
    root.querySelector("#mj-yt-copy")?.addEventListener("click", async () => {
      const url = getYoutubeUrlForCopy();
      const ok = await copyTextFallback(url);
      toast(ok ? "تم نسخ رابط YouTube! افتح (+) ← Add a YouTube Video في WarEra والصقه ✓" : "تعذر النسخ");
    });
    root.querySelector("#mj-copy-title")?.addEventListener("click", async () => {
      const ok = await copyTextFallback(getArticleTitle());
      toast(ok ? `تم نسخ العنوان: ${getArticleTitle()}` : "تعذر النسخ");
    });
    root.querySelectorAll("[data-mj-arload]").forEach((b) =>
      b.addEventListener("click", async () => {
        const hit = mj.archive.find((x) => x.id === b.dataset.mjArload);
        if (!hit) return;
        mj.selectedDate = hit.date;
        mj.issueOverrides[hit.date] = hit.issueNumber;
        saveJson(ISSUES_KEY, mj.issueOverrides);
        mj.cover = { headline: hit.headline, accent: hit.accent, subtitle: hit.subtitle, balance: hit.balance };
        if (hit.paletteId) mj.prefs.paletteId = hit.paletteId;
        mj.articleHtml = hit.articleHtml;
        mj.generated = true;
        mj.audit = runNumberAudit(mj.articleHtml);
        // Restore saved imgbb URLs onto boards
        if (hit.uploadedUrls && mj.boards.length) {
          mj.boards.forEach((bd) => { if (hit.uploadedUrls[bd.id]) bd.uploadedUrl = hit.uploadedUrls[bd.id]; });
        }
        rerender();
        toast(`تم استرجاع العدد ${hit.issueNumber} (${hit.date}) ✓`);
      }),
    );
    root.querySelectorAll("[data-mj-ardel]").forEach((b) =>
      b.addEventListener("click", () => {
        mj.archive = mj.archive.filter((x) => x.id !== b.dataset.mjArdel);
        saveJson(ARCHIVE_KEY, mj.archive);
        rerender();
      }),
    );

    root.querySelector("#mj-copy-rich")?.addEventListener("click", copyFullRich);
    root.querySelector("#mj-copy-html")?.addEventListener("click", copyRawHtml);
    root.querySelector("#mj-copy-plain")?.addEventListener("click", copyPlainOnly);

    const editor = root.querySelector("#mj-editor");
    if (editor) {
      editor.addEventListener("input", () => {
        mj.articleHtml = dehydrateEditorDom(editor);
        saveJson(DRAFT_KEY, { html: mj.articleHtml, date: mj.selectedDate, at: Date.now() });
      });
    }
    root.querySelectorAll("[data-mj-cmd]").forEach((b) =>
      b.addEventListener("click", () => {
        editor?.focus();
        document.execCommand(b.dataset.mjCmd, false, null);
        if (editor) mj.articleHtml = dehydrateEditorDom(editor);
      }),
    );
    root.querySelectorAll("[data-mj-block]").forEach((b) =>
      b.addEventListener("click", () => {
        editor?.focus();
        document.execCommand("formatBlock", false, b.dataset.mjBlock);
        if (editor) mj.articleHtml = dehydrateEditorDom(editor);
      }),
    );
    root.querySelector("#mj-fsize-sel")?.addEventListener("change", (e) => {
      const px = e.target.value;
      if (!px || !editor) return;
      editor.focus();
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const span = document.createElement("span");
        span.style.fontSize = px;
        try { range.surroundContents(span); } catch { span.appendChild(range.extractContents()); range.insertNode(span); }
        mj.articleHtml = dehydrateEditorDom(editor);
      }
      e.target.value = "";
    });
    root.querySelectorAll("[data-mj-color]").forEach((b) =>
      b.addEventListener("click", () => {
        editor?.focus();
        document.execCommand("foreColor", false, b.dataset.mjColor);
        if (editor) mj.articleHtml = dehydrateEditorDom(editor);
      }),
    );
    root.querySelector("#mj-hilite-sel")?.addEventListener("change", (e) => {
      const bg = e.target.value;
      if (!bg || !editor) return;
      editor.focus();
      document.execCommand("hiliteColor", false, bg);
      mj.articleHtml = dehydrateEditorDom(editor);
      e.target.value = "";
    });

    root.querySelector("#mj-update-boards")?.addEventListener("click", async () => {
      mj.cover.headline = root.querySelector("#mj-cv-head")?.value || mj.cover.headline;
      mj.cover.accent = root.querySelector("#mj-cv-acc")?.value || mj.cover.accent;
      mj.cover.subtitle = root.querySelector("#mj-cv-sub")?.value || mj.cover.subtitle;
      mj.cover.balance = root.querySelector("#mj-cv-bal")?.value || mj.cover.balance;
      await renderAllBoards(true);
      toast("تم تحديث اللوحات مع الحفاظ على الروابط المرفوعة!");
    });
    root.querySelector("#mj-upload-all")?.addEventListener("click", uploadAllBoards);
    root.querySelector("#mj-dl-all")?.addEventListener("click", () => {
      mj.boards.forEach((b, i) => setTimeout(() => downloadBoard(b), i * 260));
    });
    root.querySelectorAll("[data-mj-up]").forEach((b) =>
      b.addEventListener("click", () => uploadSingleBoard(b.dataset.mjUp)),
    );
    root.querySelectorAll("[data-mj-dl]").forEach((b) =>
      b.addEventListener("click", () => {
        const hit = mj.boards.find((x) => x.id === b.dataset.mjDl);
        if (hit) downloadBoard(hit);
      }),
    );
    root.querySelectorAll("[data-mj-zoom]").forEach((img) =>
      img.addEventListener("click", () => {
        const hit = mj.boards.find((x) => x.id === img.dataset.mjZoom);
        if (hit) openLightbox(hit.dataUrl, hit.title);
      }),
    );
    root.querySelectorAll("[data-mj-cpurl]").forEach((b) =>
      b.addEventListener("click", async () => {
        const ok = await copyTextFallback(b.dataset.mjCpurl);
        toast(ok ? "تم نسخ رابط الصورة المباشر ✓" : "تعذر النسخ");
      }),
    );
    root.querySelectorAll("[data-mj-ins]").forEach((b) =>
      b.addEventListener("click", () => insertImageIntoEditor(b.dataset.mjIns, b.dataset.mjInstitle || "صورة")),
    );

    root.querySelector("#mj-ex-add-url")?.addEventListener("click", () => {
      const url = (root.querySelector("#mj-ex-url")?.value || "").trim();
      if (!isWarEraAllowedImg(url)) {
        return toast("WarEra يقبل فقط روابط https من: imgbb / ibb.co / imgur / postimg / cloudinary / giphy / imagebam.");
      }
      const title = (root.querySelector("#mj-ex-title")?.value || "صورة إضافية").trim();
      const pos = (root.querySelector("#mj-ex-pos")?.value || "داخل المقال").trim();
      mj.extraImages.push({ id: `ex-${Date.now()}`, title, pos, url });
      saveJson(EXTRA_IMGS_KEY, mj.extraImages);
      rerender();
      toast("تمت إضافة الصورة! اضغط «+ إدراج بالمقال» لإضافتها مباشرة.");
    });
    root.querySelector("#mj-ex-file")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const title = (root.querySelector("#mj-ex-title")?.value || file.name).trim();
      const pos = (root.querySelector("#mj-ex-pos")?.value || "داخل المقال").trim();
      uploadCustomFile(file, title, pos);
    });
    root.querySelectorAll("[data-mj-exdel]").forEach((b) =>
      b.addEventListener("click", () => {
        mj.extraImages = mj.extraImages.filter((x) => x.id !== b.dataset.mjExdel);
        saveJson(EXTRA_IMGS_KEY, mj.extraImages);
        rerender();
      }),
    );
  }

  window.Mojaz = {
    configure(h) { mj.helpers = { ...mj.helpers, ...h }; },
    renderSection,
    bindDynamic,
  };
})();
