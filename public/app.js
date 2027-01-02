(function () {
  const ACTIVE_COUNTRY_KEY = "iraq_active_country_v1";
  const MANAGED_COUNTRIES = [
    { id: "683ddd2c24b5a2e114af15c3", code: "iq", nameAr: "العراق", roleLabel: "الدولة الأم", isProxy: false },
    { id: "6813b6d546e731854c7ac8cb", code: "sa", nameAr: "السعودية", roleLabel: "بروكسي العراق", isProxy: true },
    { id: "683ddd2c24b5a2e114af15fd", code: "om", nameAr: "عُمان", roleLabel: "بروكسي العراق", isProxy: true },
    { id: "683ddd2c24b5a2e114af15b5", code: "ae", nameAr: "الإمارات", roleLabel: "بروكسي العراق", isProxy: true },
    { id: "683ddd2c24b5a2e114af15cf", code: "lb", nameAr: "لبنان", roleLabel: "بروكسي العراق", isProxy: true },
  ];

  function resolveInitialCountry() {
    try {
      const sp = new URLSearchParams(window.location.search).get("country");
      if (sp) {
        const hit = MANAGED_COUNTRIES.find((c) => c.code === sp.trim().toLowerCase() || c.id === sp.trim());
        if (hit) return hit.code;
      }
      const saved = localStorage.getItem(ACTIVE_COUNTRY_KEY);
      if (saved && MANAGED_COUNTRIES.some((c) => c.code === saved)) return saved;
    } catch {}
    return "iq";
  }

  const state = {
    activeCountry: resolveInitialCountry(),
    data: null,
    tab: "overview",
    govSub: "cards", // cards | senate
    allianceSub: "pasta",
    donorSearch: "",
    donorSort: "amount",
    playerSearch: "",
    playerSort: "weeklyDmg",
    countrySearch: "",
    userProfile: null,
    featuredFigures: null,
    featuredLoading: false,
    featuredErr: "",
    visits: null,
  };

  function getActiveCountry() {
    return MANAGED_COUNTRIES.find((c) => c.code === state.activeCountry) || MANAGED_COUNTRIES[0];
  }

  const COUNTRY_AR = {
    iq: "العراق", it: "إيطاليا", in: "الهند", tn: "تونس", lb: "لبنان",
    lv: "لاتفيا", sa: "السعودية", pg: "بابوا غينيا الجديدة", er: "إريتريا",
    si: "سلوفينيا", li: "ليختنشتاين", ae: "الإمارات", om: "عُمان", bh: "البحرين",
    af: "أفغانستان", pr: "بورتوريكو", ee: "إستونيا", mn: "منغوليا",
    ps: "فلسطين", co: "كولومبيا", jp: "اليابان", td: "تشاد", cm: "الكاميرون",
    cg: "الكونغو", be: "بلجيكا", sl: "سيراليون", za: "جنوب أفريقيا",
    ma: "المغرب", dk: "الدنمارك", lt: "ليتوانيا", hr: "كرواتيا", mt: "مالطا",
    hu: "المجر", fj: "فيجي", lr: "ليبيريا", az: "أذربيجان", tr: "تركيا",
    bg: "بلغاريا", nl: "هولندا", ls: "ليسوتو", sd: "السودان", ph: "الفلبين",
    fr: "فرنسا", gr: "اليونان", us: "الولايات المتحدة", il: "إسرائيل",
    md: "مولدوفا", ve: "فنزويلا", ir: "إيران", am: "أرمينيا", so: "الصومال",
    mv: "المالديف", sy: "سوريا", kw: "الكويت", eg: "مصر", pk: "باكستان",
  };

  const MINISTER_AR = {
    minOfDefense: "وزير الدفاع",
    minOfEconomy: "وزير الاقتصاد",
    minOfForeignAffairs: "وزير الخارجية",
    minOfInterior: "وزير الداخلية",
    minOfEducation: "وزير التعليم",
    advisor: "مستشار حكومي",
  };

  const TIER_AR = {
    diamond: "ماسي", platinum: "بلاتيني", gold: "ذهبي", silver: "فضي",
    bronze: "برونزي", master: "أسطوري", iron: "حديدي",
  };

  const REGION_AR = {
    "Baghdad": "بغداد (العاصمة)",
    "Northern Iraq": "شمال العراق",
    "Southern Iraq": "جنوب العراق",
    "Al Anbar": "الأنبار",
    "Gulf Region": "إقليم الخليج",
    "Western Iran": "غرب إيران (أراضٍ محررة)",
  };

  const RESOURCES_REFS = [
    { title: "WarEraProjects / TRPC", url: "https://github.com/WarEraProjects/TRPC", desc: "عميل TypeScript الرسمي غير التابع للعبة مع التجميع التلقائي وإعادة المحاولة." },
    { title: "majimawrks / warera-fetch", url: "https://github.com/majimawrks/warera-fetch", desc: "أداة CLI لجلب بيانات WarEra بصيغة JSON مباشرة من الـ API." },
    { title: "Hattorius / War-Era-Gateway", url: "https://github.com/Hattorius/War-Era-Gateway", desc: "بوابة التخزين المؤقت وتجميع الطلبات (تم تطبيق فكرة الـ TTL Cache محلياً)." },
    { title: "WarEraAPI (Python Docs)", url: "https://wareraapi.readthedocs.io/en/latest/", desc: "توثيق عميل بايثون ونماذج البيانات والأحداث والمعاملات." },
    { title: "WarEra API Community Docs", url: "https://majimawrks.github.io/warera-api-docs/#/", desc: "التوثيق المجتمعي الكامل لجميع نقاط نهاية tRPC وهياكل الاستجابة." },
    { title: "WarEra Live Game", url: "https://app.warera.io/", desc: "اللعبة الرسمية WarEra." },
    { title: "warera.tools Hub", url: "https://warera.tools/", desc: "دليل جميع أدوات ومشاريع مجتمع WarEra." },
  ];

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  };
  const cname = (c) => COUNTRY_AR[String(c?.code || "").toLowerCase()] || c?.name || "—";
  const flagUrl = (code) => `https://flagcdn.com/w80/${String(code || "iq").toLowerCase()}.png`;
  const proxyImg = (url) => (url && /^https:\/\//i.test(url) ? `/api/img-proxy?url=${encodeURIComponent(url)}` : "");

  function initialsSvg(name) {
    const ch = esc((String(name || "IQ").trim()[0] || "I").toUpperCase());
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#14533b"/><stop offset="1" stop-color="#0b1f18"/></linearGradient></defs><rect width="80" height="80" fill="url(#g)"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#f0c65f" font-family="sans-serif" font-size="34" font-weight="800">${ch}</text></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  function avatarHtml(person, size = "avatar-md", showDot = true) {
    const name = person?.username || "IQ";
    const fb = initialsSvg(name);
    const src = person?.avatarUrl ? proxyImg(person.avatarUrl) : fb;
    const dot = showDot
      ? `<span class="online-dot ${person?.isActive ? "" : "offline-dot"}" title="${person?.isActive ? "نشط" : "غير متصل"}"></span>`
      : "";
    return `<span class="avatar-wrap"><img class="avatar ${size}" src="${src}" alt="${esc(name)}" loading="lazy" onerror="this.onerror=null;this.src='${fb}'" />${dot}</span>`;
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  function updateFooterVisits() {
    const v = state.visits;
    const btn = document.getElementById("open-visits-modal");
    if (!btn || !v) return;
    const tot = document.getElementById("fv-total");
    const uniq = document.getElementById("fv-unique");
    const tod = document.getElementById("fv-today");
    if (tot) tot.textContent = fmt(v.totalVisits);
    if (uniq) uniq.textContent = fmt(v.uniqueVisitors);
    if (tod) tod.textContent = fmt(v.todayVisits);
    btn.classList.remove("hidden");
  }

  function renderVisitsStrip() {
    const v = state.visits;
    const total = v ? fmt(v.totalVisits) : "—";
    const unique = v ? fmt(v.uniqueVisitors) : "—";
    const today = v ? fmt(v.todayVisits) : "—";
    const active = v ? fmt(v.activeNow) : "—";
    return `
      <section class="visits-strip" aria-label="زوار الموقع">
        <div class="visits-strip-title">
          <strong>زوار الموقع</strong>
          <span>إحصائيات حقيقية محفوظة يومياً</span>
        </div>
        <div class="visits-strip-metrics">
          <div class="visits-metric"><span>إجمالي الزيارات</span><strong class="gold-text">${total}</strong></div>
          <div class="visits-metric"><span>زوار فريدون</span><strong class="emerald-text">${unique}</strong></div>
          <div class="visits-metric"><span>زيارات اليوم</span><strong>${today}</strong></div>
          <div class="visits-metric"><span>متواجدون الآن</span><strong class="emerald-text">${active}</strong></div>
        </div>
        <button type="button" class="visits-details-btn" id="open-visits-strip-modal">سجل آخر 7 أيام</button>
      </section>
    `;
  }

  async function openVisitsModal() {
    const modal = document.getElementById("visits-modal");
    const sumEl = document.getElementById("visits-modal-summary");
    const tbody = document.getElementById("visits-daily-body");
    if (!modal || !sumEl || !tbody) return;

    modal.classList.remove("hidden");
    if (!state.visits) {
      sumEl.innerHTML = `<div class="muted" style="grid-column:1/-1;font-size:0.84rem">جاري تحميل إحصائيات الزوار...</div>`;
      tbody.innerHTML = "";
    }
    try {
      const res = await fetch("/api/visits", { cache: "no-store" });
      if (res.ok) {
        state.visits = await res.json();
        updateFooterVisits();
      }
    } catch {}

    const v = state.visits;
    if (!v) {
      sumEl.innerHTML = `<div class="crimson-text" style="grid-column:1/-1;font-size:0.84rem">تعذّر تحميل بيانات الزوار حالياً.</div>`;
      return;
    }

    sumEl.innerHTML = `
      <div class="visits-sum-box"><span>إجمالي الزيارات</span><strong class="gold-text">${fmt(v.totalVisits)}</strong></div>
      <div class="visits-sum-box"><span>إجمالي الزوار الفريدين</span><strong class="emerald-text">${fmt(v.uniqueVisitors)}</strong></div>
      <div class="visits-sum-box"><span>زيارات اليوم (${fmt(v.todayUnique)} فريد)</span><strong>${fmt(v.todayVisits)}</strong></div>
      <div class="visits-sum-box"><span>متواجدون آخر 5 دقائق</span><strong class="emerald-text">${fmt(v.activeNow)}</strong></div>
    `;

    const rows = Array.isArray(v.daily) ? v.daily : [];
    tbody.innerHTML = rows.length
      ? rows.map((r) => `
          <tr>
            <td class="mono">${esc(r.day)}</td>
            <td class="mono gold-text">${fmt(r.visits)}</td>
            <td class="mono emerald-text">${fmt(r.uniqueVisitors)}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="3" class="muted" style="text-align:center">لا توجد سجلات يومية بعد</td></tr>`;
  }

  async function initVisitsTracker() {
    try {
      let vid = localStorage.getItem("iraq_visitor_uid_v1") || "";
      if (!/^[a-zA-Z0-9_-]{8,64}$/.test(vid)) {
        vid = (window.crypto?.randomUUID ? window.crypto.randomUUID().replace(/-/g, "") : `v_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
        localStorage.setItem("iraq_visitor_uid_v1", vid);
      }
      const alreadyCounted = sessionStorage.getItem("iraq_visit_recorded_v1") === "1";
      const res = await fetch("/api/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitorId: vid, mode: alreadyCounted ? "ping" : "visit" }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!alreadyCounted) sessionStorage.setItem("iraq_visit_recorded_v1", "1");
      state.visits = data;
      updateFooterVisits();
      if (state.data && state.tab === "overview") {
        const existingStrip = document.querySelector(".visits-strip");
        if (existingStrip) existingStrip.outerHTML = renderVisitsStrip();
        document.getElementById("open-visits-strip-modal")?.addEventListener("click", openVisitsModal);
      }
    } catch {}
  }

  function updateHeaderProfile() {
    const p = state.userProfile;
    const mc = getActiveCountry();
    const img = document.getElementById("header-avatar");
    const label = document.getElementById("header-profile-name");
    if (p && p.username) {
      const fb = initialsSvg(p.username);
      img.onerror = () => { img.onerror = null; img.src = fb; };
      img.src = p.avatarUrl ? proxyImg(p.avatarUrl) : fb;
      img.alt = p.username;
      label.textContent = p.username;
    } else {
      img.src = flagUrl(mc.code);
      img.alt = mc.nameAr;
      label.textContent = "سجّل اسمك";
    }
  }

  function renderCountrySwitcher() {
    const bar = document.getElementById("country-switcher-bar");
    if (!bar) return;
    const active = state.activeCountry;
    bar.innerHTML = MANAGED_COUNTRIES.map((c) => `
      <button
        type="button"
        role="tab"
        aria-selected="${c.code === active ? "true" : "false"}"
        class="country-pill ${c.code === active ? "active" : ""}"
        data-switch-country="${c.code}"
        title="${esc(c.nameAr)} (${esc(c.roleLabel)})"
      >
        <img src="${flagUrl(c.code)}" class="flag-xs" alt="${esc(c.nameAr)}" />
        <span>${esc(c.nameAr)}</span>
        ${c.isProxy ? `<span class="proxy-tag">بروكسي</span>` : `<span class="proxy-tag">الأم</span>`}
      </button>
    `).join("");

    bar.querySelectorAll("[data-switch-country]").forEach((btn) => {
      btn.addEventListener("click", () => switchCountry(btn.dataset.switchCountry));
    });
  }

  function switchCountry(code) {
    const hit = MANAGED_COUNTRIES.find((c) => c.code === String(code || "").toLowerCase() || c.id === code);
    if (!hit || hit.code === state.activeCountry) return;
    state.activeCountry = hit.code;
    try { localStorage.setItem(ACTIVE_COUNTRY_KEY, hit.code); } catch {}
    try {
      const u = new URL(window.location.href);
      if (hit.code === "iq") u.searchParams.delete("country");
      else u.searchParams.set("country", hit.code);
      window.history.replaceState(null, "", u.toString());
    } catch {}

    state.donorLimit = 100;
    state.donorSearch = "";
    state.playerSearch = "";
    state.countrySearch = "";
    renderCountrySwitcher();
    updateHeaderProfile();

    const syncEl = document.getElementById("sync-status");
    if (syncEl) syncEl.textContent = `جاري تحميل واجهة ${hit.nameAr}...`;

    window.Phase1?.setCountry?.(hit);
    window.Phase2?.setCountry?.(hit);
    window.Phase4?.setCountry?.(hit);
    loadData(false);
    showToast(`تم التبديل إلى واجهة ${hit.nameAr}${hit.isProxy ? " (دولة بروكسي للعراق)" : ""}`);
  }

  async function findAndSetUser(rawName) {
    const q = String(rawName || "").trim();
    if (!q) return { ok: false, msg: "اكتب اسم اللاعب أولاً." };
    const low = q.toLowerCase();

    // 1. Check loaded Iraq donors & players first (instant, zero API cost)
    const localPool = [...(state.data?.donors || []), ...(state.data?.players || [])];
    const localHit = localPool.find((u) => String(u.username || "").toLowerCase() === low)
      || localPool.find((u) => String(u.username || "").toLowerCase().includes(low));
    if (localHit) {
      state.userProfile = { _id: localHit.userId || localHit._id, username: localHit.username, avatarUrl: localHit.avatarUrl };
      localStorage.setItem("iraq_warera_profile", JSON.stringify(state.userProfile));
      updateHeaderProfile();
      return { ok: true, msg: `أهلاً بك يا ${localHit.username}! تم تحميل صورتك وملفك.` };
    }

    // 2. Fallback to live WarEra tRPC search
    try {
      const res = await fetch(`/api/trpc/search.searchAnything?input=${encodeURIComponent(JSON.stringify({ searchText: q }))}`);
      const json = await res.json();
      const ids = json?.result?.data?.userIds || [];
      if (ids.length) {
        const uRes = await fetch(`/api/trpc/user.getUserLite?input=${encodeURIComponent(JSON.stringify({ userId: ids[0] }))}`);
        const uJson = await uRes.json();
        const u = uJson?.result?.data;
        if (u?.username) {
          state.userProfile = { _id: u._id, username: u.username, avatarUrl: u.avatarUrl };
          localStorage.setItem("iraq_warera_profile", JSON.stringify(state.userProfile));
          updateHeaderProfile();
          return { ok: true, msg: `أهلاً بك يا ${u.username}! تم جلب صورتك مباشرة من WarEra.` };
        }
      }
    } catch {}

    return { ok: false, msg: "لم يتم العثور على هذا الاسم. جرب ahmed_adnan أو Jack88." };
  }

  const STRAT_RES_AR = {
    uranium: "اليورانيوم (Uranium)",
    rareEarths: "المعادن النادرة",
    lithium: "الليثيوم",
    gold: "الذهب",
    diamonds: "الألماس",
    coal: "الفحم",
  };

  function formatStratBadge(iq) {
    const resObj = iq?.strategicResources?.resources || {};
    const parts = Object.entries(resObj)
      .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
      .map(([k, arr]) => `${STRAT_RES_AR[k] || k} (${arr.length})`);
    return parts.length ? `المورد الاستراتيجي: ${parts.join(" · ")}` : "لا توجد موارد استراتيجية نشطة حالياً";
  }

  function renderProxyStatesHub(d, mc) {
    const summary = Array.isArray(d.proxyStatesSummary) && d.proxyStatesSummary.length
      ? d.proxyStatesSummary
      : MANAGED_COUNTRIES.map((c) => ({ ...c }));
    const cardsList = summary.filter((c) => c.isProxy);

    return `
      <section class="proxy-hub-section">
        <div class="proxy-hub-head">
          <div>
            <h2>🏛️ واجهة الدول التابعة / البروكسي للعراق</h2>
            <p>يمكنك الدخول مباشرة إلى واجهة أي دولة تابعة للعراق لمتابعة الجاهزية، المتبرعين، اللاعبين، الحروب، والتنبيهات.</p>
          </div>
          ${mc.isProxy ? `<button type="button" class="btn-secondary" data-switch-country="iq"><img src="${flagUrl("iq")}" class="flag-xs" alt="" /> العودة إلى العراق</button>` : ""}
        </div>
        <div class="proxy-hub-grid">
          ${cardsList.map((pc) => {
            const isCur = pc.code === mc.code;
            return `
              <article class="proxy-card ${isCur ? "active" : ""}">
                <div class="proxy-card-top">
                  <img src="${flagUrl(pc.code)}" class="flag-md" alt="${esc(pc.nameAr)}" loading="lazy" />
                  <div style="min-width:0;flex:1">
                    <div class="proxy-card-title">${esc(pc.nameAr)}</div>
                    <div class="proxy-card-role">${esc(pc.shortRole || "دولة تابعة للعراق")}</div>
                  </div>
                </div>
                <div class="proxy-card-metrics">
                  <div class="proxy-metric"><span>السكان النشطون</span><strong class="emerald-text mono">${pc.activePop != null ? fmt(pc.activePop) : "—"}</strong></div>
                  <div class="proxy-metric"><span>التطوير</span><strong class="gold-text mono">${pc.development != null ? fmt(pc.development) : "—"}</strong></div>
                  <div class="proxy-metric"><span>الخزينة</span><strong class="mono">${pc.money != null ? "$" + fmtShort(pc.money) : "—"}</strong></div>
                  <div class="proxy-metric"><span>المناطق / المعارك</span><strong class="mono">${pc.regionsCount ?? "—"} / ${pc.activeBattlesCount ?? 0}</strong></div>
                </div>
                <button type="button" class="proxy-enter-btn" data-switch-country="${esc(pc.code)}" ${isCur ? "disabled" : ""}>
                  ${isCur ? `✓ أنت داخل واجهة ${esc(pc.nameAr)}` : `دخول لواجهة ${esc(pc.nameAr)} ←`}
                </button>
              </article>
            `;
          }).join("")}
        </div>
      </section>
    `;
  }

  function renderOverview() {
    const d = state.data;
    const mc = getActiveCountry();
    const iq = d.iraq;
    const rk = iq.rankings || {};
    const topDonors = d.donors.slice(0, 5);
    const topPlayers = d.players.slice(0, 5);
    const pres = d.government?.president;
    const vp = d.government?.vicePresident;

    return `
      <section class="hero">
        <div>
          <div class="hero-badge-row">
            <span class="chip ${mc.isProxy ? "emerald" : "gold"}"><img src="${flagUrl(mc.code)}" class="flag-xs" alt="${esc(mc.nameAr)}" /> ${mc.isProxy ? `دولة بروكسي · ${esc(mc.nameAr)}` : "العراق (الدولة الأم)"}</span>
            ${d.alliance?.name ? `<span class="chip emerald">تحالف ${esc(d.alliance.name)} (${d.alliance.memberCount} دولة)</span>` : `<span class="chip">بدون تحالف حالياً</span>`}
            <span class="chip">المطور 7ayawi</span>
          </div>
          <h1>${mc.isProxy ? `واجهة <span class="gold-text">${esc(mc.nameAr)}</span> — دولة تابعة للعراق` : `موقع العراق — قيادة <span class="gold-text">WarEra</span> والتحالف`}</h1>
          <p>
            ${mc.isProxy
              ? `متابعة حية ومباشرة من <span class="mono">api2.warera.io</span> لشؤون <strong class="gold-text">${esc(mc.nameAr)}</strong> (دولة تابعة للعراق): الخزينة والمتبرعون، الجاهزية، اللاعبون والوحدات، المعارك، والتحركات.`
              : `منصة عربية متخصصة ومحدثة مباشرة من <span class="mono">api2.warera.io</span> لمتابعة قوة العراق والدول التابعة له، المتبرعين للخزينة بصورهم الحقيقية، أداء اللاعبين والنخبة، الحكومة والأحزاب، وتحالف <strong class="gold-text">${esc(d.alliance.name)}</strong>.`
            }
          </p>
          <div class="hero-actions">
            <button type="button" class="btn-primary" data-go="donors">متبرعو ${esc(mc.nameAr)}</button>
            <button type="button" class="btn-secondary" data-go="readiness">الجاهزية والوحدات</button>
            <button type="button" class="btn-secondary" data-go="alliance">التحالف والحلفاء</button>
            ${mc.isProxy ? `<button type="button" class="btn-secondary" data-switch-country="iq"><img src="${flagUrl("iq")}" class="flag-xs" alt="" /> العودة للعراق</button>` : ""}
            ${iq.discordUrl ? `<a class="btn-secondary" href="${esc(iq.discordUrl)}" target="_blank" rel="noopener">ديسكورد ${esc(mc.nameAr)}</a>` : ""}
          </div>
        </div>
        <div class="hero-emblem-panel">
          <img src="${mc.isProxy ? flagUrl(mc.code) : "/iraq-emblem.jpg"}" alt="شعار ${esc(mc.nameAr)}" class="hero-emblem-img" />
          <div class="hero-emblem-stats">
            <div class="mini-stat"><strong>#${rk.countryActivePopulation?.rank || "—"}</strong><span>السكان النشطون</span></div>
            <div class="mini-stat"><strong>#${rk.countryDevelopment?.rank || "—"}</strong><span>التطوير العالمي</span></div>
            <div class="mini-stat"><strong>#${rk.countryWealth?.rank || "—"}</strong><span>الثروة العالمية</span></div>
          </div>
          <span class="chip gold">${esc(formatStratBadge(iq))}</span>
        </div>
      </section>

      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">إجمالي السكان النشطين</div>
          <div class="kpi-value emerald-text">${fmt(rk.countryActivePopulation?.value || iq.currentPopulation)}</div>
          <div class="kpi-sub">المرتبة #${rk.countryActivePopulation?.rank || "—"} عالمياً (${TIER_AR[rk.countryActivePopulation?.tier] || "—"})</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">مستوى التطوير</div>
          <div class="kpi-value gold-text">${fmt(iq.currentDevelopment)}</div>
          <div class="kpi-sub">المرتبة #${rk.countryDevelopment?.rank || "—"} · الأساسي ${fmt(iq.coreDevelopment)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">داميج الأسبوع</div>
          <div class="kpi-value">${fmtShort(rk.weeklyCountryDamages?.value)}</div>
          <div class="kpi-sub">الإجمالي: ${fmtShort(rk.countryDamages?.value)} (#${rk.countryDamages?.rank || "—"})</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">إجمالي تبرعات الخزينة</div>
          <div class="kpi-value gold-text">${fmtShort(d.stats.totalDonated ?? d.stats.totalDonatedTop40)}</div>
          <div class="kpi-sub">${fmt(d.stats.donorCount ?? d.donors.length)} متبرع · ${fmt(d.stats.donorsWithAvatars)} بصورة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">الدخل اليومي والخزينة</div>
          <div class="kpi-value emerald-text">${fmt(iq.income?.total)} <span class="muted" style="font-size:0.75rem">/ خزينة $${fmtShort(iq.money)}</span></div>
          <div class="kpi-sub">الضرائب: دخل ${iq.taxes?.income ?? 0}% · سوق ${iq.taxes?.market ?? 0}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${d.alliance?.name ? `قوة تحالف ${esc(d.alliance.name)}` : "الدبلوماسية والمناطق"}</div>
          <div class="kpi-value">${d.alliance?.name ? fmtShort(d.stats.allianceTotalDev) : fmt(d.regions?.length || 0) + " منطقة"}</div>
          <div class="kpi-sub">${d.alliance?.memberCount ? `${d.alliance.memberCount} دولة · ` : ""}${d.allies.length} حليف · ${d.warsWith?.length || 0} حرب</div>
        </div>
      </section>

      ${renderVisitsStrip()}

      ${renderProxyStatesHub(d, mc)}

      <section class="grid-2">
        <div class="panel">
          <div class="panel-head">
            <h3>أبرز المتبرعين لخزينة ${esc(mc.nameAr)}</h3>
            <button type="button" class="quick-chip" data-go="donors">عرض الكل (${d.donors.length})</button>
          </div>
          <div class="person-list">
            ${topDonors.length ? topDonors.map((dn, i) => `
              <div class="person-row">
                <div class="person-main">
                  <span class="mono gold-text" style="width:22px;font-weight:800">#${i + 1}</span>
                  ${avatarHtml(dn, "avatar-md")}
                  <div class="person-info">
                    <div class="person-name">${esc(dn.username)}</div>
                    <div class="person-sub">المستوى ${dn.level} · داميج كلي ${fmtShort(dn.totalDmg)}</div>
                  </div>
                </div>
                <div class="person-val">
                  <strong>${fmt(dn.amount)}</strong>
                  <span>عملة</span>
                </div>
              </div>
            `).join("") : `<div class="muted" style="padding:14px">لا توجد تبرعات مسجلة حالياً لـ ${esc(mc.nameAr)}.</div>`}
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h3>نخبة المقاتلين والقيادة — ${esc(mc.nameAr)}</h3>
            <button type="button" class="quick-chip" data-go="players">كل اللاعبين (${d.players.length})</button>
          </div>
          <div class="person-list">
            ${pres ? `
              <div class="person-row" style="border-color: var(--border)">
                <div class="person-main">
                  ${avatarHtml(pres, "avatar-md")}
                  <div class="person-info">
                    <div class="person-name">${esc(pres.username)} <span class="chip gold" style="padding:1px 7px;font-size:0.66rem">الرئيس</span></div>
                    <div class="person-sub">المستوى ${pres.level} · رتبة ${pres.militaryRank ?? 0}</div>
                  </div>
                </div>
                <div class="person-val">
                  <strong>${fmtShort(pres.rankings?.weeklyUserDamages?.value || 0)}</strong>
                  <span>داميج أسبوعي</span>
                </div>
              </div>` : ""}
            ${vp ? `
              <div class="person-row">
                <div class="person-main">
                  ${avatarHtml(vp, "avatar-md")}
                  <div class="person-info">
                    <div class="person-name">${esc(vp.username)} <span class="chip emerald" style="padding:1px 7px;font-size:0.66rem">نائب الرئيس</span></div>
                    <div class="person-sub">المستوى ${vp.level} · رتبة ${vp.militaryRank ?? 0}</div>
                  </div>
                </div>
                <div class="person-val">
                  <strong>${fmtShort(vp.rankings?.weeklyUserDamages?.value || 0)}</strong>
                  <span>داميج أسبوعي</span>
                </div>
              </div>` : ""}
            ${topPlayers.filter((p) => p._id !== pres?._id && p._id !== vp?._id).slice(0, 3).map((p) => `
              <div class="person-row">
                <div class="person-main">
                  ${avatarHtml(p, "avatar-md")}
                  <div class="person-info">
                    <div class="person-name">${esc(p.username)}</div>
                    <div class="person-sub">المستوى ${p.level} · داميج كلي ${fmtShort(p.rankings?.userDamages?.value || 0)}</div>
                  </div>
                </div>
                <div class="person-val">
                  <strong>${fmtShort(p.rankings?.weeklyUserDamages?.value || 0)}</strong>
                  <span>داميج أسبوعي</span>
                </div>
              </div>
            `).join("")}
          </div>
        </div>
      </section>
    `;
  }

  function renderDonors() {
    const all = [...state.data.donors];
    const maxAmt = Math.max(...all.map((d) => d.amount || 0), 1);
    const total = all.reduce((s, d) => s + (d.amount || 0), 0) || 1;
    const q = state.donorSearch.trim().toLowerCase();

    let rows = all.filter((d) => !q || String(d.username).toLowerCase().includes(q));
    if (state.donorSort === "amount") rows.sort((a, b) => b.amount - a.amount);
    else if (state.donorSort === "dmg") rows.sort((a, b) => (b.totalDmg || 0) - (a.totalDmg || 0));
    else if (state.donorSort === "level") rows.sort((a, b) => (b.level || 0) - (a.level || 0));

    const podium = all.slice(0, 3);

    const mc = getActiveCountry();
    return `
      <div class="section-head">
        <div>
          <h2>لوحة شرف المتبرعين لخزينة ${esc(mc.nameAr)}</h2>
          <p>${fmt(state.data.stats.donorsWithAvatars)} متبرع من أصل ${fmt(all.length)} بصورهم الحقيقية من WarEra · الإجمالي ${fmt(total)} عملة</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-secondary" id="go-donor-dmg">📈 التبرعات vs الدامج</button>
          <button type="button" class="btn-secondary" id="go-nondonors">غير المتبرعين (أسبوع/شهر)</button>
          <button type="button" class="btn-secondary" id="copy-donors-discord">نسخ قائمة ديسكورد</button>
        </div>
      </div>

      <div class="podium">
        ${podium.map((dn, idx) => `
          <div class="podium-card rank-${idx + 1}">
            <span class="rank-medal">#${idx + 1}</span>
            ${avatarHtml(dn, "avatar-xl")}
            <div class="podium-name">${esc(dn.username)}</div>
            <div class="podium-amount">${fmt(dn.amount)}</div>
            <div class="podium-meta">المستوى ${dn.level} · نسبة ${((dn.amount / total) * 100).toFixed(1)}%</div>
          </div>
        `).join("")}
      </div>

      <div class="controls">
        <input id="donor-search" class="search-input" type="search" placeholder="ابحث باسم المتبرع..." value="${esc(state.donorSearch)}" />
        <select id="donor-sort" class="select-input">
          <option value="amount" ${state.donorSort === "amount" ? "selected" : ""}>الترتيب حسب المبلغ</option>
          <option value="dmg" ${state.donorSort === "dmg" ? "selected" : ""}>الترتيب حسب الداميج</option>
          <option value="level" ${state.donorSort === "level" ? "selected" : ""}>الترتيب حسب المستوى</option>
        </select>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>المتبرع</th>
              <th>المستوى</th>
              <th>المبلغ المتبرع به</th>
              <th>الحصة</th>
              <th>الداميج الكلي</th>
            </tr>
          </thead>
          <tbody>
            ${rows.slice(0, state.donorLimit || 100).map((dn, i) => `
              <tr>
                <td class="mono gold-text" style="font-weight:800">${i + 1}</td>
                <td>
                  <div class="person-main">
                    ${avatarHtml(dn, "avatar-sm")}
                    <div>
                      <div class="person-name">${esc(dn.username)}</div>
                      <div class="person-sub">${dn.isActive ? "نشط حالياً" : "غير متصل"} · <img src="${flagUrl(dn.countryCode)}" class="flag-xs" style="vertical-align:middle" alt="" /></div>
                    </div>
                  </div>
                </td>
                <td class="mono">${dn.level}</td>
                <td>
                  <strong class="mono gold-text">${fmt(dn.amount)}</strong>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, (dn.amount / maxAmt) * 100)}%"></div></div>
                </td>
                <td class="mono">${((dn.amount / total) * 100).toFixed(1)}%</td>
                <td class="mono">${fmtShort(dn.totalDmg)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        ${rows.length > (state.donorLimit || 100) ? `
          <div style="display:flex;justify-content:center;align-items:center;gap:10px;padding:12px;flex-wrap:wrap;border-top:1px solid var(--border-subtle)">
            <span class="muted" style="font-size:0.8rem">عرض ${fmt(Math.min(state.donorLimit || 100, rows.length))} من أصل ${fmt(rows.length)} متبرع</span>
            <button type="button" class="btn-secondary" id="donors-show-more">عرض المزيد (+200)</button>
            <button type="button" class="btn-secondary" id="donors-show-all">عرض الكل (${fmt(rows.length)})</button>
          </div>
        ` : ""}
      </div>
    `;
  }

  function renderPlayers() {
    const q = state.playerSearch.trim().toLowerCase();
    let list = state.data.players.filter((p) => !q || String(p.username).toLowerCase().includes(q));
    if (state.playerSort === "weeklyDmg") list.sort((a, b) => (b.rankings?.weeklyUserDamages?.value || 0) - (a.rankings?.weeklyUserDamages?.value || 0));
    else if (state.playerSort === "totalDmg") list.sort((a, b) => (b.rankings?.userDamages?.value || 0) - (a.rankings?.userDamages?.value || 0));
    else if (state.playerSort === "wealth") list.sort((a, b) => (b.rankings?.userWealth?.value || 0) - (a.rankings?.userWealth?.value || 0));
    else if (state.playerSort === "level") list.sort((a, b) => (b.level || 0) - (a.level || 0));

    const mc = getActiveCountry();
    return `
      <div class="section-head">
        <div>
          <h2>لاعبو ${esc(mc.nameAr)} والنخبة</h2>
          <p>${state.data.stats.playersWithAvatars} لاعباً بصورهم الحقيقية · تم دمج قادة الحكومة والأحزاب والمتبرعين والوافدين الجدد</p>
        </div>
      </div>

      <div class="controls">
        <input id="player-search" class="search-input" type="search" placeholder="ابحث باسم اللاعب..." value="${esc(state.playerSearch)}" />
        <select id="player-sort" class="select-input">
          <option value="weeklyDmg" ${state.playerSort === "weeklyDmg" ? "selected" : ""}>داميج الأسبوع</option>
          <option value="totalDmg" ${state.playerSort === "totalDmg" ? "selected" : ""}>الداميج الكلي</option>
          <option value="wealth" ${state.playerSort === "wealth" ? "selected" : ""}>الثروة</option>
          <option value="level" ${state.playerSort === "level" ? "selected" : ""}>المستوى</option>
        </select>
      </div>

      <div class="grid-auto">
        ${list.map((p, idx) => `
          <article class="card-item">
            <div class="card-top">
              ${avatarHtml(p, "avatar-md")}
              <div style="min-width:0;flex:1">
                <div class="card-title">${esc(p.username)}</div>
                <div class="card-subtitle">#${idx + 1} · مستوى ${p.level} · رتبة ${p.militaryRank ?? 0}</div>
              </div>
              <span class="chip ${p.isActive ? "emerald" : ""}" style="font-size:0.68rem">${p.isActive ? "نشط" : "خامل"}</span>
            </div>
            <div class="stat-pair">
              <div class="stat-box"><span>داميج الأسبوع</span><strong>${fmtShort(p.rankings?.weeklyUserDamages?.value || 0)}</strong></div>
              <div class="stat-box"><span>الداميج الكلي</span><strong>${fmtShort(p.rankings?.userDamages?.value || 0)}</strong></div>
              <div class="stat-box"><span>الثروة</span><strong class="gold-text">${fmtShort(p.rankings?.userWealth?.value || 0)}</strong></div>
              <div class="stat-box"><span>البونتي</span><strong>${fmtShort(p.rankings?.userBounty?.value || 0)}</strong></div>
            </div>
            <div style="margin-top:8px;display:flex;justify-content:flex-end">
              <button type="button" class="p1-btn xs gold" data-open-card="${esc(p._id)}">🖼 بطاقة PNG لديسكورد</button>
            </div>
          </article>
        `).join("")}
      </div>
    `;
  }

  async function loadFeaturedFigures(force = false) {
    if (state.featuredLoading) return;
    state.featuredLoading = true;
    state.featuredErr = "";
    if (force && state.tab === "gov") render();
    try {
      const res = await fetch(force ? "/api/featured-figures?refresh=1" : "/api/featured-figures", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      state.featuredFigures = await res.json();
    } catch (e) {
      state.featuredErr = e?.message || "تعذر تحميل بيانات الشخصيات البارزة.";
    } finally {
      state.featuredLoading = false;
      if (state.tab === "gov") render();
    }
  }

  function renderFeaturedFigures() {
    if (!state.featuredFigures && !state.featuredLoading && !state.featuredErr) {
      loadFeaturedFigures(false);
    }
    const figs = state.featuredFigures?.figures || [];

    const TIER_AR = {
      legend: "أسطوري", mythic: "خرافي", grandmaster: "غراند ماستر",
      master: "ماستر", diamond: "ماسي", platinum: "بلاتيني",
      gold: "ذهبي", silver: "فضي", bronze: "برونزي", iron: "حديدي",
    };

    const body = state.featuredLoading && !figs.length
      ? `<div class="panel" style="text-align:center;color:var(--text-muted);padding:24px">جاري استيراد بيانات وصورة الشخصية البارزة مباشرة من WarEra...</div>`
      : state.featuredErr && !figs.length
        ? `<div class="panel" style="text-align:center;color:var(--crimson);padding:20px">${esc(state.featuredErr)}</div>`
        : figs.map((f) => {
            const fb = initialsSvg(f.username || "K");
            const avSrc = f.avatarUrl ? proxyImg(f.avatarUrl) : fb;
            const statusText = f.isActive === null ? "حالة غير متوفرة" : f.isActive ? "متصلة الآن" : "غير متصلة";
            const flagCode = f.countryCode || "sa";
            const roleChips = [
              `<span class="chip figure-role-chip">🌟 ${esc(f.roleTag)}</span>`,
              f.isVpLive
                ? `<span class="chip emerald"><img src="${flagUrl(flagCode)}" class="flag-xs" alt="${esc(f.countryName)}" /> ${esc(f.vpRoleLabel || "نائبة الرئيس")} (موثّق حيّاً)</span>`
                : f.isPresidentLive
                  ? `<span class="chip gold"><img src="${flagUrl(flagCode)}" class="flag-xs" alt="${esc(f.countryName)}" /> رئيسة ${esc(f.countryName)}</span>`
                  : `<span class="chip"><img src="${flagUrl(flagCode)}" class="flag-xs" alt="${esc(f.countryName)}" /> ${esc(f.countryName)}</span>`,
              f.daysPlayed ? `<span class="chip">📅 ${fmt(f.daysPlayed)} يوم</span>` : "",
              f.isPremium ? `<span class="chip gold">👑 بريميوم${f.premiumMonths ? ` (${fmt(f.premiumMonths)}ش)` : ""}</span>` : "",
            ].filter(Boolean).join("");

            const stats = [
              { label: "دامج الأسبوع", val: f.weeklyDmg != null ? fmtShort(f.weeklyDmg) : "—", rank: f.weeklyDmgRank, tier: f.weeklyDmgTier },
              { label: "الدامج الكلي", val: f.totalDmg != null ? fmtShort(f.totalDmg) : "—", rank: f.totalDmgRank, tier: f.totalDmgTier },
              { label: "الصناديق المفتوحة", val: f.casesOpened != null ? fmt(f.casesOpened) : "—", rank: f.casesOpenedRank, tier: f.casesOpenedTier },
              { label: "الثروة الكلية", val: f.wealth != null ? fmtShort(f.wealth) : "—", rank: f.wealthRank, tier: f.wealthTier, cls: "emerald-text" },
              { label: "المستوى والخبرة", val: f.level != null ? `L${fmt(f.level)}${f.prestigeLevel ? ` · P${f.prestigeLevel}` : ""}` : "—", rank: f.levelRank, tier: f.levelTier, cls: "gold-text" },
              { label: "السكنات المملوكة", val: f.skinsOwned != null ? fmt(f.skinsOwned) : "—", rank: f.skinsOwnedRank, tier: f.skinsOwnedTier },
              { label: "مستويات الإنجازات", val: f.milestoneTiers != null ? fmt(f.milestoneTiers) : "—", rank: f.milestoneTiersRank, tier: f.milestoneTiersTier },
              { label: "الباونتي / المرتزقة", val: f.bountyValue != null ? `${fmtShort(f.bountyValue)}` : "—", rank: f.bountyRank, tier: f.bountyTier },
            ];

            const topBadges = Array.isArray(f.topRankBadges) ? f.topRankBadges : [];

            return `
              <article class="figure-card" id="featured-${esc(f.id)}">
                <div class="figure-glow" aria-hidden="true"></div>
                <div class="figure-header">
                  <div class="figure-avatar-shell">
                    <img class="figure-avatar" src="${avSrc}" alt="${esc(f.username)}" loading="lazy" onerror="this.onerror=null;this.src='${fb}'" />
                    <span class="figure-status-dot ${f.isActive ? "on" : "off"}" title="${statusText}"></span>
                  </div>

                  <div class="figure-identity">
                    <div class="figure-chip-row">${roleChips}</div>
                    <div class="figure-name-row">
                      <h3 class="figure-name">${esc(f.username)}</h3>
                      <span class="figure-active-pill ${f.isActive ? "on" : ""}">${statusText}</span>
                    </div>
                    <div class="figure-honor">
                      <span class="figure-honor-lbl">👑 اللقب الفخري:</span>
                      <strong>${esc(f.honoraryTitle)}</strong>
                    </div>
                    ${f.bio ? `<p class="figure-bio" dir="auto">«${esc(f.bio)}»</p>` : ""}
                    ${f.note ? `<p class="figure-note">${esc(f.note)}</p>` : ""}
                  </div>
                </div>

                <div class="figure-badges">
                  ${(f.badges || []).map((b) => `<span class="figure-badge ${esc(b.tone || "gold")}"><span>${esc(b.icon)}</span> ${esc(b.label)}</span>`).join("")}
                </div>

                ${topBadges.length ? `
                  <div class="figure-rank-badges" aria-label="أعلى إنجازات التصنيف">
                    ${topBadges.map((rb) => `
                      <span class="figure-rank-chip tier-${esc(rb.tier || "gold")}" title="${esc(rb.tierAr)}">
                        <span>${esc(rb.icon)}</span>
                        <span>${esc(rb.label)}</span>
                        ${rb.tierAr ? `<small style="opacity:0.8">· ${esc(rb.tierAr)}</small>` : ""}
                      </span>
                    `).join("")}
                  </div>
                ` : ""}

                <div class="figure-stats figure-stats-8">
                  ${stats.map((s) => {
                    const tierCls = s.tier ? `has-tier tier-${esc(s.tier)}` : "";
                    const tierAr = TIER_AR[s.tier] || "";
                    return `
                      <div class="figure-stat ${tierCls}">
                        <span>${s.label}</span>
                        <strong class="mono ${s.cls || ""}">${s.val}</strong>
                        ${s.rank ? `<span class="figure-tier-pill mono">#${fmt(s.rank)}${tierAr ? ` · ${tierAr}` : ""}</span>` : ""}
                      </div>
                    `;
                  }).join("")}
                </div>

                <div class="figure-actions">
                  <button type="button" class="btn-primary" data-open-figure-profile="${esc(f.id)}">📂 الملف الكامل والرانكات (${(f.allRankings || []).length || 15}) + بطاقة PNG</button>
                  <button type="button" class="btn-secondary" data-copy-figure="${esc(f.id)}">📋 نسخ لـ ديسكورد</button>
                  <button type="button" class="btn-secondary" id="refresh-featured-btn">🔄 تحديث</button>
                  ${f.profileUrl ? `<a class="btn-secondary" href="${esc(f.profileUrl)}" target="_blank" rel="noopener">WarEra ↗</a>` : ""}
                </div>
              </article>
            `;
          }).join("");

    return `
      <section class="featured-section" id="featured-figures">
        <div class="section-head" style="margin-top:8px">
          <div>
            <h2>🌟 الشخصيات البارزة والمؤثرة</h2>
            <p>أهم 8 تصنيفات حية مباشرة من لعبة WarEra مع شارات الإنجازات حسب الرتبة (افتح الملف الكامل لعرض جميع الـ 15 رانك والعتاد)</p>
          </div>
        </div>
        ${body}
      </section>
    `;
  }

  function renderGov() {
    const g = state.data.government;
    const mc = getActiveCountry();
    const leaders = [
      g.president ? { label: "رئيس الجمهورية", profile: g.president, accent: "gold" } : null,
      g.vicePresident ? { label: "نائب الرئيس", profile: g.vicePresident, accent: "emerald" } : null,
    ].filter(Boolean);

    const govSubtabs = `
      <div class="subtabs" style="margin-bottom:16px">
        <button type="button" class="subtab ${state.govSub === "cards" ? "active" : ""}" data-gov-sub="cards">🏛️ الحكومة والبارزون والأحزاب</button>
        <button type="button" class="subtab ${state.govSub === "parties" ? "active" : ""}" data-gov-sub="parties">📊 جدول مقارنة الأحزاب</button>
        <button type="button" class="subtab ${state.govSub === "senate" ? "active" : ""}" data-gov-sub="senate">🪑 البرلمان والوزارات بالألوان (Senate)</button>
      </div>`;

    const govHead = `
      <div class="section-head">
        <div>
          <h2>القيادة والحكومة — ${esc(mc.nameAr)}</h2>
          <p>الرئيس، الوزراء، أعضاء الكونغرس (${g.congressMembers.length})، والأحزاب السياسية (${state.data.parties.length})</p>
        </div>
      </div>
      ${govSubtabs}`;

    if (state.govSub === "senate") {
      return govHead + (window.Phase6?.renderSenateSection?.() || `<div class="panel">جاري تحميل مخطط البرلمان والحكومة...</div>`);
    }
    if (state.govSub === "parties") {
      return govHead + (window.SkoPack?.renderPartiesSection?.() || `<div class="panel">جاري تحميل تحليل ومقارنة الأحزاب...</div>`);
    }

    return `
      ${govHead}

      <div class="grid-2" style="margin-bottom:20px">
        ${leaders.map((l) => `
          <div class="panel" style="display:flex;align-items:center;gap:16px;border-color:var(--border)">
            ${avatarHtml(l.profile, "avatar-lg")}
            <div>
              <span class="chip ${l.accent}">${l.label}</span>
              <h3 style="margin-top:6px;font-size:1.2rem">${esc(l.profile.username)}</h3>
              <p style="font-size:0.8rem;color:var(--text-muted)">المستوى ${l.profile.level} · داميج الأسبوع ${fmtShort(l.profile.rankings?.weeklyUserDamages?.value || 0)}</p>
            </div>
          </div>
        `).join("")}
      </div>

      ${renderFeaturedFigures()}

      <h3 style="margin-bottom:12px">الوزراء والمسؤولون (${g.ministers.length})</h3>
      <div class="grid-3" style="margin-bottom:24px">
        ${g.ministers.map((m) => `
          <div class="card-item">
            <div class="card-top">
              ${avatarHtml(m.profile || { username: "Minister" }, "avatar-md")}
              <div>
                <div class="card-title">${esc(m.profile?.username || "وزير")}</div>
                <div class="card-subtitle">${esc(m.customTitle || MINISTER_AR[m.title] || m.title)}</div>
              </div>
            </div>
            <div class="stat-pair">
              <div class="stat-box"><span>المستوى</span><strong>${m.profile?.level ?? "—"}</strong></div>
              <div class="stat-box"><span>الصلاحيات</span><strong>${Array.isArray(m.rights) ? m.rights.length : 0}</strong></div>
            </div>
          </div>
        `).join("")}
      </div>

      <h3 style="margin-bottom:12px">أعضاء الكونغرس (${g.congressMembers.length})</h3>
      <div class="grid-auto" style="margin-bottom:24px">
        ${g.congressMembers.map((cm) => `
          <div class="person-row">
            <div class="person-main">
              ${avatarHtml(cm, "avatar-sm")}
              <div class="person-info">
                <div class="person-name">${esc(cm.username)}</div>
                <div class="person-sub">مستوى ${cm.level} · رتبة ${cm.militaryRank ?? 0}</div>
              </div>
            </div>
            <div class="person-val">
              <strong>${fmtShort(cm.rankings?.weeklyUserDamages?.value || 0)}</strong>
              <span>داميج</span>
            </div>
          </div>
        `).join("")}
      </div>

      <h3 style="margin-bottom:12px">الأحزاب السياسية — ${esc(mc.nameAr)} (${state.data.parties.length})</h3>
      <div class="grid-auto">
        ${state.data.parties.map((p) => `
          <article class="card-item" style="${p.isRuling ? "border-color:var(--gold)" : ""}">
            <div class="card-top">
              ${avatarHtml(p.leader || { username: p.name }, "avatar-md", false)}
              <div style="min-width:0;flex:1">
                <div class="card-title">${esc(p.name)}</div>
                <div class="card-subtitle">القائد: ${esc(p.leader?.username || "—")}</div>
              </div>
              ${p.isRuling ? `<span class="chip gold" style="font-size:0.68rem">الحاكم</span>` : ""}
            </div>
          </article>
        `).join("")}
      </div>
    `;
  }

  function renderAlliance() {
    const d = state.data;
    const mc = getActiveCountry();
    const sub = state.allianceSub;
    const q = state.countrySearch.trim().toLowerCase();
    const sets = {
      pasta: { label: `تحالف ${d.alliance.name}`, items: d.alliance.members, badge: "عضو تحالف" },
      allies: { label: "الدول الحليفة", items: d.allies, badge: "حليف رسمي" },
      pacts: { label: "الدفاع المشترك", items: d.defensivePacts, badge: "اتفاق دفاع" },
      wars: { label: "دول في حالة حرب", items: d.warsWith, badge: "خصم حالي" },
    };
    const active = sets[sub] || sets.pasta;
    const list = active.items.filter((c) => !q || cname(c).toLowerCase().includes(q) || String(c.name).toLowerCase().includes(q));

    return `
      <div class="section-head">
        <div>
          <h2>التحالف (<span class="gold-text">${esc(d.alliance.name)}</span>) والدول الحليفة — ${esc(mc.nameAr)}</h2>
          <p>عرض ${esc(mc.nameAr)} وأعضاء التحالف (${d.alliance.memberCount}) والحلفاء (${d.allies.length}) واتفاقيات الدفاع المشترك (${d.defensivePacts.length})</p>
        </div>
      </div>

      <div class="subtabs">
        <button type="button" class="subtab ${sub === "pasta" ? "active" : ""}" data-sub="pasta">تحالف ${esc(d.alliance.name)} (${d.alliance.memberCount})</button>
        <button type="button" class="subtab ${sub === "intel" ? "active" : ""}" data-sub="intel">🧠 استخبارات التحالف</button>
        <button type="button" class="subtab ${sub === "mpp" ? "active" : ""}" data-sub="mpp">🕸️ شبكة الدفاع المشترك (MPP)</button>
        <button type="button" class="subtab ${sub === "allies" ? "active" : ""}" data-sub="allies">الدول الحليفة (${d.allies.length})</button>
        <button type="button" class="subtab ${sub === "pacts" ? "active" : ""}" data-sub="pacts">دفاع مشترك (${d.defensivePacts.length})</button>
        <button type="button" class="subtab ${sub === "wars" ? "active" : ""}" data-sub="wars">حروب نشطة (${d.warsWith.length})</button>
      </div>

      ${sub === "intel" ? (window.SkoPack?.renderAllianceIntelSection?.() || `<div class="panel">جاري تحميل استخبارات التحالف...</div>`) : sub === "mpp" ? (window.SkoPack?.renderMppSection?.() || `<div class="panel">جاري تحميل شبكة MPP...</div>`) : `
      <div class="controls">
        <input id="country-search" class="search-input" type="search" placeholder="ابحث باسم الدولة..." value="${esc(state.countrySearch)}" />
      </div>

      <div class="grid-auto">
        ${list.map((c) => {
          const isCur = c.code === mc.code;
          return `
            <article class="card-item" style="${isCur ? "border-color:var(--gold)" : sub === "wars" ? "border-color:rgba(217,72,72,0.35)" : ""}">
              <div class="card-top">
                <img src="${flagUrl(c.code)}" alt="${esc(c.name)}" class="flag-md" loading="lazy" />
                <div style="min-width:0;flex:1">
                  <div class="card-title">${esc(cname(c))}</div>
                  <div class="card-subtitle">${esc(c.name)} · <span class="mono">${esc(String(c.code || "").toUpperCase())}</span></div>
                </div>
                <span class="chip ${sub === "wars" ? "crimson" : isCur ? "gold" : "emerald"}" style="font-size:0.66rem">${isCur ? esc(mc.nameAr) : active.badge}</span>
              </div>
              <div class="stat-pair">
                <div class="stat-box"><span>التطوير</span><strong class="gold-text">${fmt(c.currentDevelopment)}</strong></div>
                <div class="stat-box"><span>السكان</span><strong>${fmt(c.currentPopulation)}</strong></div>
                <div class="stat-box"><span>داميج الأسبوع</span><strong>${fmtShort(c.rankings?.weeklyCountryDamages?.value || 0)}</strong></div>
                <div class="stat-box"><span>الثروة</span><strong>${fmtShort(c.rankings?.countryWealth?.value || 0)}</strong></div>
              </div>
            </article>
          `;
        }).join("")}
      </div>`}
    `;
  }

  function renderRegions() {
    const d = state.data;
    const mc = getActiveCountry();
    return `
      <div class="section-head">
        <div>
          <h2>مناطق ${esc(mc.nameAr)} (${d.regions.length}) والمعارك النشطة (${d.battles.length})</h2>
          <p>الأراضي الخاضعة لسيطرة ${esc(mc.nameAr)} حالياً + جبهات القتال الخاصة بها وتحالف ${esc(d.alliance.name)}</p>
        </div>
      </div>

      <h3 style="margin-bottom:12px">مناطق سيطرة ${esc(mc.nameAr)}</h3>
      <div class="grid-3" style="margin-bottom:26px">
        ${d.regions.length ? d.regions.map((r) => `
          <article class="card-item" style="${r.isCapital ? "border-color:var(--gold)" : ""}">
            <div class="card-top" style="justify-content:space-between">
              <div>
                <div class="card-title">${esc(REGION_AR[r.name] || r.name)}</div>
                <div class="card-subtitle mono">${esc(r.code)}</div>
              </div>
              ${r.isCapital ? `<span class="chip gold">العاصمة</span>` : `<span class="chip emerald">خاضعة لـ ${esc(mc.nameAr)}</span>`}
            </div>
            <div class="stat-pair">
              <div class="stat-box"><span>التطوير</span><strong class="gold-text">${fmt(r.development)}</strong></div>
              <div class="stat-box"><span>المناطق المجاورة</span><strong>${r.neighborsCount}</strong></div>
            </div>
          </article>
        `).join("") : `<div class="panel">لا توجد مناطق مسجلة تحت سيطرة ${esc(mc.nameAr)} حالياً.</div>`}
      </div>

      <h3 style="margin-bottom:12px">المعارك النشطة (${esc(mc.nameAr)} والتحالف)</h3>
      <div class="grid-2">
        ${d.battles.length ? d.battles.map((b) => {
          const ad = b.attacker.damages || 0;
          const dd = b.defender.damages || 0;
          const tot = ad + dd || 1;
          const pct = Math.round((ad / tot) * 100);
          return `
            <div class="battle-card ${b.isIraq ? "iraq-battle" : ""}">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span class="chip ${b.isIraq ? "crimson" : "gold"}">${b.isIraq ? `معركة ${esc(mc.nameAr)}` : "معركة للتحالف"}</span>
                <span class="mono" style="font-size:0.74rem;color:var(--text-muted)">${esc(b.type)}</span>
              </div>
              <div class="battle-vs">
                <div class="battle-side">
                  <img src="${flagUrl(b.attacker.code)}" class="flag-sm" alt="" />
                  <div>
                    <strong>${esc(COUNTRY_AR[b.attacker.code] || b.attacker.name || "—")}</strong>
                    <div class="mono" style="font-size:0.75rem;color:var(--crimson)">${fmtShort(ad)} (${b.attacker.wonRoundsCount} جولات)</div>
                  </div>
                </div>
                <span class="mono" style="color:var(--text-muted);font-weight:800">VS</span>
                <div class="battle-side def">
                  <div>
                    <strong>${esc(COUNTRY_AR[b.defender.code] || b.defender.name || "—")}</strong>
                    <div class="mono" style="font-size:0.75rem;color:var(--emerald)">${fmtShort(dd)} (${b.defender.wonRoundsCount} جولات)</div>
                  </div>
                  <img src="${flagUrl(b.defender.code)}" class="flag-sm" alt="" />
                </div>
              </div>
              <div class="battle-bar">
                <div class="battle-bar-att" style="width:${pct}%"></div>
                <div class="battle-bar-def" style="width:${100 - pct}%"></div>
              </div>
            </div>
          `;
        }).join("") : `<div class="panel">لا توجد معارك نشطة للعراق أو التحالف حالياً.</div>`}
      </div>
    `;
  }

  function renderApi() {
    const mc = getActiveCountry();
    const presets = [
      { proc: "ranking.getRanking", input: { rankingType: "weeklyUserDamages", limit: 5 } },
      { proc: "government.getByCountryId", input: { countryId: mc.id } },
      { proc: "donation.getManyPaginated", input: { countryId: mc.id, limit: 5 } },
      { proc: "party.getManyPaginated", input: { countryId: mc.id, limit: 5 } },
      { proc: "alliance.getManyPaginated", input: { limit: 10 } },
      { proc: "battle.getBattles", input: { isActive: true, limit: 5 } },
      { proc: "user.getUserLite", input: { userId: "69ace0b8618b3d609e44d590" } },
      { proc: "inventory.fetchCurrentEquipment", input: { userId: "69ace0b8618b3d609e44d590" } },
    ];
    state.apiHistory = state.apiHistory || [];
    const lastProc = state.apiLastProc || "ranking.getRanking";
    const lastInput = state.apiLastInput || JSON.stringify({ rankingType: "weeklyUserDamages", limit: 5 });
    const sessionItems = state.apiHistory.slice().reverse();

    return `
      <div class="section-head">
        <div>
          <h2>🔬 مستكشف البيانات الخام وبوابة API — المطور <span class="gold-text">7ayawi</span></h2>
          <p>فحص استجابات WarEra tRPC مباشرة عبر الخادم الوسيط الآمن مع قوالب جاهزة، سجل الجلسة، وتصدير JSON أو PNG</p>
        </div>
      </div>

      ${window.Phase6?.renderServerStatusSection?.() || ""}

      <div class="panel" style="margin-bottom:20px">
        <div class="panel-head">
          <h3>RAW API INSPECTOR — استعلام ${esc(mc.nameAr)} المباشر</h3>
          <span class="chip emerald mono">ID: ${esc(mc.id)}</span>
        </div>

        <div class="api-presets" aria-label="قوالب استعلام جاهزة">
          ${presets.map((p, i) => `
            <button type="button" class="api-preset-chip ${lastProc === p.proc ? "active" : ""}" data-api-preset="${i}" data-proc="${esc(p.proc)}" data-input="${esc(JSON.stringify(p.input))}">${esc(p.proc)}</button>
          `).join("")}
        </div>

        <div class="api-inspector-form">
          <div class="api-inspector-field">
            <label for="api-proc-input">إجراء tRPC (مثال: ranking.getRanking)</label>
            <input id="api-proc-input" class="api-inspector-input" type="text" value="${esc(lastProc)}" placeholder="ranking.getRanking" autocomplete="off" />
          </div>
          <div class="api-inspector-field">
            <label for="api-json-input">المدخلات بصيغة JSON</label>
            <input id="api-json-input" class="api-inspector-input" type="text" value="${esc(lastInput)}" placeholder='{"rankingType":"weeklyUserDamages","limit":5}' autocomplete="off" />
          </div>
        </div>

        <div class="api-inspector-actions" style="margin-bottom:12px">
          <button type="button" class="btn-primary" id="api-run">▶ إرسال الاستعلام</button>
          <button type="button" class="btn-secondary" id="api-copy-json">📋 نسخ JSON</button>
          <button type="button" class="btn-secondary" id="api-dl-json">⬇ تحميل .json</button>
          <button type="button" class="btn-secondary" id="api-export-png">🖼 حفظ كصورة PNG</button>
        </div>

        <div class="api-status-line" id="api-status-line">
          <span>الحالة: <strong id="api-status-text">${state.apiLastMeta ? esc(state.apiLastMeta) : "جاهز للإرسال"}</strong></span>
          <span class="mono">${state.apiLastJson ? `${fmt(state.apiLastJson.length)} حرف` : "—"}</span>
        </div>

        <pre id="api-output" class="api-output">${esc(state.apiLastJson ? state.apiLastJson.slice(0, 12000) : 'اختر قالباً أو اكتب اسم إجراء tRPC مع JSON ثم اضغط "إرسال الاستعلام"...')}</pre>

        <div class="api-session-log">
          <strong style="font-size:0.86rem">الاستعلامات المحمّلة في الجلسة الحالية (${sessionItems.length})</strong>
          <div class="api-session-list">
            ${sessionItems.length ? sessionItems.map((it) => `
              <details class="api-session-item">
                <summary>
                  <span class="mono" dir="ltr">${esc(it.proc)}</span>
                  <span class="mono" style="color:${it.ok ? "#4ade80" : "#f87171"}">${it.ok ? "200" : it.status} · ${it.ms}ms · ${fmt(it.size)}B</span>
                </summary>
                <pre>${esc(it.preview)}</pre>
              </details>
            `).join("") : `<div style="font-size:0.78rem;color:var(--text-muted);padding:8px 0">لم يتم تنفيذ استعلامات بعد — جرّب أحد القوالب بالأعلى أو شغّل استعلاماً مخصصاً.</div>`}
          </div>
        </div>
      </div>

      <div class="grid-auto" style="margin-bottom:24px">
        ${RESOURCES_REFS.map((r) => `
          <a class="ref-link" href="${r.url}" target="_blank" rel="noopener">
            <strong>${esc(r.title)} ↗</strong>
            <span>${esc(r.desc)}</span>
          </a>
        `).join("")}
      </div>
    `;
  }

  function render() {
    if (!state.data) return;
    const mc = getActiveCountry();
    const cd = document.getElementById("count-donors");
    if (cd) cd.textContent = state.data.donors.length;
    const cp = document.getElementById("count-players");
    if (cp) cp.textContent = state.data.players.length;
    const when = new Date(state.data.fetchedAt).toLocaleString("ar-IQ", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
    const syncStatus = document.getElementById("sync-status");
    if (syncStatus) {
      syncStatus.innerHTML = `<img src="${flagUrl(mc.code)}" class="flag-xs" alt="" /> <strong>${esc(mc.nameAr)}</strong> · آخر تحديث: <strong>${when}</strong> · <span class="mono gold-text">${esc(state.data.cacheStatus || "LIVE")}</span>`;
    }

    if (state.tab === "tools") state.tab = "overview";
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));

    const main = document.getElementById("app-main");
    if (state.tab === "overview") main.innerHTML = renderOverview();
    else if (state.tab === "donors") main.innerHTML = renderDonors();
    else if (state.tab === "players") main.innerHTML = renderPlayers();
    else if (state.tab === "readiness" && window.Phase1) main.innerHTML = window.Phase1.renderReadiness();
    else if (state.tab === "leagues" && window.Phase5) main.innerHTML = window.Phase5.renderLeaguesTab();
    else if (state.tab === "radar" && window.Phase1) main.innerHTML = window.Phase1.renderRadar();
    else if (state.tab === "newcomers" && window.Phase1) main.innerHTML = window.Phase1.renderNewcomers();
    else if (state.tab === "versus" && window.Phase2) main.innerHTML = window.Phase2.renderVersus();
    else if (state.tab === "strategy" && window.Phase2) main.innerHTML = window.Phase2.renderStrategy();
    else if (state.tab === "analytics" && window.Phase2) main.innerHTML = window.Phase2.renderAnalytics();
    else if (state.tab === "sim" && window.Phase3) main.innerHTML = window.Phase3.renderSimTab();
    else if (state.tab === "phase4" && window.Phase4) main.innerHTML = window.Phase4.renderPhase4Tab();
    else if (state.tab === "gov") main.innerHTML = renderGov();
    else if (state.tab === "alliance") main.innerHTML = renderAlliance();
    else if (state.tab === "regions") main.innerHTML = renderRegions();
    else if (state.tab === "api") main.innerHTML = renderApi();

    bindDynamicEvents();
    if (window.Phase1 && ["readiness", "radar", "newcomers"].includes(state.tab)) {
      window.Phase1.bindEvents(main);
    }
    if (window.Phase2 && ["versus", "strategy", "analytics"].includes(state.tab)) {
      window.Phase2.bindEvents(main);
    }
    if (window.Phase3 && state.tab === "sim") {
      window.Phase3.bindEvents(main);
    }
    if (window.Phase4 && state.tab === "phase4") {
      window.Phase4.bindEvents(main);
    }
    if (window.Phase5 && state.tab === "leagues") {
      window.Phase5.bindEvents(main);
    }
    if (window.Phase6 && ((state.tab === "gov" && state.govSub === "senate") || state.tab === "api")) {
      window.Phase6.bindEvents(main);
    }
    if (window.SkoPack) {
      window.SkoPack.bindDynamic(main);
    }
  }

  function bindDynamicEvents() {
    document.querySelectorAll("[data-switch-country]").forEach((el) => {
      if (el.closest("#country-switcher-bar")) return;
      el.addEventListener("click", () => {
        switchCountry(el.dataset.switchCountry);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    document.querySelectorAll("[data-go]").forEach((el) => {
      el.addEventListener("click", () => {
        state.tab = el.dataset.go;
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    document.getElementById("open-visits-strip-modal")?.addEventListener("click", openVisitsModal);

    const goNd = document.getElementById("go-nondonors");
    if (goNd && window.Phase1) {
      goNd.addEventListener("click", () => {
        window.Phase1.openNonDonors();
        state.tab = "newcomers";
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    const goDd = document.getElementById("go-donor-dmg");
    if (goDd && window.Phase2?.openDonorVsDmg) {
      goDd.addEventListener("click", () => {
        window.Phase2.openDonorVsDmg();
        state.tab = "analytics";
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    document.querySelectorAll("[data-open-card]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = state.data?.players?.find((x) => x._id === btn.dataset.openCard);
        if (p && window.Phase1) {
          window.Phase1.openCardModal({
            ...p,
            weeklyDmg: p.rankings?.weeklyUserDamages?.value ?? 0,
            totalDmg: p.stats?.damagesCount ?? p.rankings?.userDamages?.value ?? 0,
            wealth: p.rankings?.userWealth?.value ?? 0,
            bountyValue: p.rankings?.userBounty?.value ?? 0,
            casesOpened: p.rankings?.userCasesOpened?.value ?? 0,
            muId: p.mu || null,
          });
        }
      });
    });

    const ds = document.getElementById("donor-search");
    if (ds) ds.addEventListener("input", (e) => { state.donorSearch = e.target.value; state.donorLimit = 100; render(); document.getElementById("donor-search")?.focus(); const len = state.donorSearch.length; document.getElementById("donor-search")?.setSelectionRange(len, len); });

    const dsort = document.getElementById("donor-sort");
    if (dsort) dsort.addEventListener("change", (e) => { state.donorSort = e.target.value; render(); });

    const copyBtn = document.getElementById("copy-donors-discord");
    if (copyBtn) copyBtn.addEventListener("click", async () => {
      const lines = ["**🏆 أبطال التبرع للخزينة العراقية — موقع العراق (المطور 7ayawi)**", ...state.data.donors.slice(0, 15).map((d, i) => `${i + 1}. **${d.username}** — ${fmt(d.amount)} عملة`)];
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        showToast("تم نسخ قائمة المتبرعين لتنسيق ديسكورد!");
      } catch {
        showToast("تعذر النسخ التلقائي.");
      }
    });

    const dMore = document.getElementById("donors-show-more");
    if (dMore) dMore.addEventListener("click", () => { state.donorLimit = (state.donorLimit || 100) + 200; render(); });
    const dAll = document.getElementById("donors-show-all");
    if (dAll) dAll.addEventListener("click", () => { state.donorLimit = 100000; render(); });

    const ps = document.getElementById("player-search");
    if (ps) ps.addEventListener("input", (e) => { state.playerSearch = e.target.value; render(); document.getElementById("player-search")?.focus(); const len = state.playerSearch.length; document.getElementById("player-search")?.setSelectionRange(len, len); });

    const psort = document.getElementById("player-sort");
    if (psort) psort.addEventListener("change", (e) => { state.playerSort = e.target.value; render(); });

    document.querySelectorAll("[data-gov-sub]").forEach((el) => {
      el.addEventListener("click", () => { state.govSub = el.dataset.govSub; render(); });
    });

    document.querySelectorAll("[data-sub]").forEach((el) => {
      el.addEventListener("click", () => { state.allianceSub = el.dataset.sub; render(); });
    });

    const cs = document.getElementById("country-search");
    if (cs) cs.addEventListener("input", (e) => { state.countrySearch = e.target.value; render(); document.getElementById("country-search")?.focus(); const len = state.countrySearch.length; document.getElementById("country-search")?.setSelectionRange(len, len); });

    const rfBtn = document.getElementById("refresh-featured-btn");
    if (rfBtn) rfBtn.addEventListener("click", () => {
      showToast("جاري تحديث بيانات وصورة الشخصية البارزة من WarEra...");
      loadFeaturedFigures(true);
    });

    document.querySelectorAll("[data-copy-figure]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const f = state.featuredFigures?.figures?.find((x) => x.id === btn.dataset.copyFigure);
        if (!f) return;
        const lines = [
          `🌟 **شخصية بارزة ومؤثرة — ${f.username}**`,
          `👑 اللقب الفخري: **${f.honoraryTitle}**`,
          f.isVpLive ? `🇸🇦 المنصب الحي: **${f.vpRoleLabel || "نائبة الرئيس في السعودية"}** (موثّق من WarEra)` : "",
          `🏅 الألقاب: ${(f.badges || []).map((b) => `${b.icon} ${b.label}`).join(" · ")}`,
          f.level != null ? `📊 المستوى: **${f.level}**${f.prestigeLevel ? ` (P${f.prestigeLevel})` : ""} | الرتبة: **${f.militaryRank ?? "—"}**` : "",
          f.weeklyDmg != null ? `⚔️ داميج الأسبوع: **${fmtShort(f.weeklyDmg)}** | الكلي: **${fmtShort(f.totalDmg)}**` : "",
          f.wealth != null ? `💰 الثروة: **${fmtShort(f.wealth)}** | الصناديق: **${fmt(f.casesOpened)}**` : "",
          f.profileUrl ? `🔗 ${f.profileUrl}` : "",
        ].filter(Boolean);
        try {
          await navigator.clipboard.writeText(lines.join("\n"));
          showToast(`تم نسخ بطاقة ${f.username} لتنسيق ديسكورد!`);
        } catch {
          showToast("تعذر النسخ التلقائي.");
        }
      });
    });

    document.querySelectorAll("[data-open-figure-profile]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = state.featuredFigures?.figures?.find((x) => x.id === btn.dataset.openFigureProfile);
        if (f && window.Phase1?.openCardModal) {
          window.Phase1.openCardModal({
            _id: f.userId,
            username: f.username,
            avatarUrl: f.staticAvatarUrl || f.avatarUrl,
            countryCode: f.countryCode || "sa",
            countryName: f.countryName || "السعودية",
            level: f.level ?? 0,
            prestigeLevel: f.prestigeLevel ?? 0,
            militaryRank: f.militaryRank ?? 0,
            isActive: Boolean(f.isActive),
            daysPlayed: f.daysPlayed,
            isPremium: f.isPremium,
            premiumMonths: f.premiumMonths,
            muId: f.muId || null,
            weeklyDmg: f.weeklyDmg ?? 0,
            totalDmg: f.totalDmg ?? 0,
            wealth: f.wealth ?? 0,
            casesOpened: f.casesOpened ?? 0,
            bountyValue: f.bountyValue ?? 0,
            rankings: f.rankingsRaw || {},
            allRankings: f.allRankings || [],
            equipment: f.equipment || null,
          }, "rankings");
        }
      });
    });

    document.querySelectorAll("[data-api-preset]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const pi = document.getElementById("api-proc-input");
        const ji = document.getElementById("api-json-input");
        if (pi) pi.value = chip.dataset.proc || "";
        if (ji) ji.value = chip.dataset.input || "{}";
        state.apiLastProc = chip.dataset.proc || "";
        state.apiLastInput = chip.dataset.input || "{}";
        document.querySelectorAll("[data-api-preset]").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
      });
    });

    const apiBtn = document.getElementById("api-run");
    if (apiBtn) apiBtn.addEventListener("click", async () => {
      const proc = (document.getElementById("api-proc-input")?.value || "").trim();
      const rawInput = (document.getElementById("api-json-input")?.value || "").trim() || "{}";
      const out = document.getElementById("api-output");
      const statusTxt = document.getElementById("api-status-text");
      if (!/^[A-Za-z0-9_.]+$/.test(proc)) {
        if (statusTxt) statusTxt.textContent = "اسم الإجراء غير صالح";
        showToast("اكتب اسم إجراء صحيح مثل ranking.getRanking");
        return;
      }
      let parsedInput;
      try {
        parsedInput = JSON.parse(rawInput);
      } catch (e) {
        if (statusTxt) statusTxt.textContent = "خطأ في صيغة JSON";
        showToast("صيغة JSON غير صالحة: " + e.message);
        return;
      }
      state.apiLastProc = proc;
      state.apiLastInput = rawInput;
      out.textContent = `جاري الاتصال بـ /api/trpc/${proc} ...`;
      if (statusTxt) statusTxt.textContent = "جاري التحميل...";
      const t0 = performance.now();
      try {
        const url = `/api/trpc/${proc}?input=${encodeURIComponent(JSON.stringify(parsedInput))}`;
        const res = await fetch(url);
        const ms = Math.round(performance.now() - t0);
        const data = await res.json();
        const pretty = JSON.stringify(data, null, 2);
        state.apiLastJson = pretty;
        state.apiLastMeta = `${res.status} · ${ms}ms · ${res.headers.get("X-Proxy-Cache") || "LIVE"}`;
        state.apiHistory = state.apiHistory || [];
        state.apiHistory.push({
          proc,
          status: res.status,
          ok: res.ok,
          ms,
          size: pretty.length,
          preview: pretty.slice(0, 2500),
        });
        if (state.apiHistory.length > 12) state.apiHistory.shift();
        render();
      } catch (err) {
        const msg = "خطأ: " + err.message;
        state.apiLastJson = msg;
        state.apiLastMeta = "فشل الاتصال";
        render();
      }
    });

    document.getElementById("api-copy-json")?.addEventListener("click", async () => {
      if (!state.apiLastJson) return showToast("شغّل استعلاماً أولاً لنسخ النتيجة.");
      try {
        await navigator.clipboard.writeText(state.apiLastJson);
        showToast("تم نسخ JSON!");
      } catch {
        showToast("تعذر النسخ التلقائي.");
      }
    });

    document.getElementById("api-dl-json")?.addEventListener("click", () => {
      if (!state.apiLastJson) return showToast("شغّل استعلاماً أولاً للتحميل.");
      const blob = new Blob([state.apiLastJson], { type: "application/json;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `warera-${(state.apiLastProc || "raw").replace(/[^a-zA-Z0-9_.-]/g, "_")}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });

    document.getElementById("api-export-png")?.addEventListener("click", () => {
      if (!state.apiLastJson) return showToast("شغّل استعلاماً أولاً لتصديره كصورة.");
      const proc = state.apiLastProc || "raw";
      const snippet = state.apiLastJson.slice(0, 1400).split("\n").slice(0, 24);
      let theme = "dark";
      document.getElementById("api-png-modal")?.remove();
      const wrap = document.createElement("div");
      wrap.id = "api-png-modal";
      wrap.className = "p1-modal-backdrop";
      wrap.innerHTML = `
        <div class="p1-modal">
          <div class="p1-modal-head">
            <h3 style="margin:0;font-size:1rem">🖼 بطاقة RAW API INSPECTOR</h3>
            <button type="button" class="p1-btn xs" id="api-png-close">✕ إغلاق</button>
          </div>
          <div class="p1-card-canvas-wrap"><canvas id="api-png-canvas"></canvas></div>
          <div class="p1-modal-actions" style="justify-content:space-between">
            <div style="display:flex;gap:6px">
              <button type="button" class="p1-btn" id="api-png-dark">🌙 داكن</button>
              <button type="button" class="p1-btn" id="api-png-light">☀ فاتح</button>
            </div>
            <div style="display:flex;gap:6px">
              <button type="button" class="p1-btn gold" id="api-png-copy">📋 نسخ</button>
              <button type="button" class="p1-btn primary" id="api-png-dl">⬇ تحميل PNG</button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(wrap);
      const canvas = wrap.querySelector("#api-png-canvas");
      const draw = () => {
        const isLight = theme === "light";
        const W = 860, H = Math.max(460, 220 + snippet.length * 22);
        canvas.width = W * 2;
        canvas.height = H * 2;
        const ctx = canvas.getContext("2d");
        ctx.scale(2, 2);
        ctx.fillStyle = isLight ? "#f4f7f5" : "#07140f";
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = isLight ? "#15803d" : "#d4a53a";
        ctx.lineWidth = 2;
        ctx.strokeRect(18, 18, W - 36, H - 36);
        ctx.direction = "rtl";
        ctx.textAlign = "right";
        ctx.fillStyle = isLight ? "#065f46" : "#f0c65f";
        ctx.font = "800 26px Cairo, sans-serif";
        ctx.fillText("مستكشف البيانات الخام — موقع العراق (7ayawi)", W - 40, 66);
        ctx.direction = "ltr";
        ctx.textAlign = "left";
        ctx.fillStyle = isLight ? "#0f172a" : "#4ade80";
        ctx.font = "700 16px IBM Plex Mono, monospace";
        ctx.fillText(`${proc}  ·  ${state.apiLastMeta || ""}`, 40, 102);
        ctx.fillStyle = isLight ? "#ffffff" : "#0b1f17";
        ctx.fillRect(36, 120, W - 72, H - 170);
        ctx.strokeStyle = isLight ? "#cbd5e1" : "rgba(255,255,255,0.12)";
        ctx.strokeRect(36, 120, W - 72, H - 170);
        ctx.fillStyle = isLight ? "#1e293b" : "#d1fae5";
        ctx.font = "500 13px IBM Plex Mono, monospace";
        snippet.forEach((line, i) => ctx.fillText(line.slice(0, 92), 50, 148 + i * 22));
      };
      draw();
      wrap.querySelector("#api-png-dark").addEventListener("click", () => { theme = "dark"; draw(); });
      wrap.querySelector("#api-png-light").addEventListener("click", () => { theme = "light"; draw(); });
      wrap.querySelector("#api-png-close").addEventListener("click", () => wrap.remove());
      wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
      wrap.querySelector("#api-png-dl").addEventListener("click", () => {
        const a = document.createElement("a");
        a.download = `7ayawi-api-${proc.replace(/[^a-zA-Z0-9_-]/g, "_")}.png`;
        a.href = canvas.toDataURL("image/png");
        a.click();
      });
      wrap.querySelector("#api-png-copy").addEventListener("click", async () => {
        try {
          const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
          if (blob && window.ClipboardItem) {
            await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
            showToast("تم نسخ صورة الاستعلام!");
          }
        } catch {
          showToast("تعذر النسخ التلقائي — استخدم زر التحميل.");
        }
      });
    });
  }

  async function loadData(refresh = false) {
    const mc = getActiveCountry();
    const rbtn = document.getElementById("refresh-btn");
    rbtn.classList.add("spinning");
    try {
      const qs = new URLSearchParams({ country: mc.code });
      if (refresh) qs.set("refresh", "1");
      const res = await fetch(`/api/iraq-live?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      state.data = await res.json();
      render();
      if (refresh) showToast(`تم تحديث بيانات ${mc.nameAr} والتحالف مباشرة من WarEra!`);
    } catch {
      if (mc.code === "iq") {
        try {
          const fb = await fetch("/data/iraq-live.json");
          state.data = await fb.json();
          state.data.cacheStatus = "LOCAL_SNAPSHOT";
          render();
        } catch {
          document.getElementById("app-main").innerHTML = `<div class="panel" style="text-align:center">تعذر تحميل البيانات حالياً.</div>`;
        }
      } else {
        document.getElementById("app-main").innerHTML = `<div class="panel" style="text-align:center">تعذر تحميل بيانات ${esc(mc.nameAr)} حالياً. <button type="button" class="btn-secondary" data-switch-country="iq" style="margin-top:10px">العودة إلى العراق</button></div>`;
        bindDynamicEvents();
      }
    } finally {
      rbtn.classList.remove("spinning");
    }
  }

  // Init
  document.addEventListener("DOMContentLoaded", () => {
    const savedTheme = localStorage.getItem("iraq_warera_theme");
    if (savedTheme === "light") document.documentElement.classList.remove("dark"), document.documentElement.classList.add("light");

    try {
      const sp = JSON.parse(localStorage.getItem("iraq_warera_profile") || "null");
      if (sp?.username) state.userProfile = sp;
    } catch {}
    renderCountrySwitcher();
    updateHeaderProfile();

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tab = btn.dataset.tab;
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    document.getElementById("brand-home").addEventListener("click", (e) => {
      e.preventDefault();
      state.tab = "overview";
      render();
    });

    document.getElementById("refresh-btn").addEventListener("click", () => loadData(true));
    document.getElementById("theme-btn").addEventListener("click", () => {
      const isLight = document.documentElement.classList.toggle("light");
      document.documentElement.classList.toggle("dark", !isLight);
      localStorage.setItem("iraq_warera_theme", isLight ? "light" : "dark");
    });

    // Welcome modal
    const modal = document.getElementById("welcome-modal");
    const openModal = () => modal.classList.remove("hidden");
    const closeModal = () => modal.classList.add("hidden");
    document.getElementById("profile-chip").addEventListener("click", openModal);
    document.getElementById("welcome-close").addEventListener("click", closeModal);
    document.getElementById("welcome-skip").addEventListener("click", () => { localStorage.setItem("iraq_welcome_seen", "1"); closeModal(); });

    document.querySelectorAll("[data-pick]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        document.getElementById("welcome-input").value = btn.dataset.pick;
        const r = await findAndSetUser(btn.dataset.pick);
        document.getElementById("welcome-feedback").textContent = r.msg;
        if (r.ok) { localStorage.setItem("iraq_welcome_seen", "1"); setTimeout(closeModal, 600); }
      });
    });

    document.getElementById("welcome-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = document.getElementById("welcome-input").value;
      document.getElementById("welcome-feedback").textContent = "جاري البحث عن حسابك وصورتك...";
      const r = await findAndSetUser(val);
      document.getElementById("welcome-feedback").textContent = r.msg;
      if (r.ok) { localStorage.setItem("iraq_welcome_seen", "1"); setTimeout(closeModal, 650); }
    });

    if (!state.userProfile && !localStorage.getItem("iraq_welcome_seen")) {
      setTimeout(openModal, 450);
    }

    if (window.Phase1) {
      window.Phase1.configure({
        showToast,
        avatarHtml,
        cname,
        getProfile: () => state.userProfile,
        getCountry: getActiveCountry,
        getTab: () => state.tab,
        rerender: render,
      });
    }

    if (window.Phase2) {
      window.Phase2.configure({
        showToast,
        avatarHtml,
        cname,
        getAppData: () => state.data,
        getProfile: () => state.userProfile,
        getCountry: getActiveCountry,
        getTab: () => state.tab,
        switchTab: (tab) => {
          state.tab = tab;
          render();
          window.scrollTo({ top: 0, behavior: "smooth" });
        },
        rerender: render,
      });
      document.getElementById("p2-open-search")?.addEventListener("click", () => window.Phase2.openSearch());
      document.getElementById("p2-open-watch")?.addEventListener("click", () => window.Phase2.openWatchlist());
    }

    if (window.Phase3) {
      window.Phase3.configure({
        showToast,
        getAppData: () => state.data,
        getCurrentTab: () => state.tab,
        switchTab: (tab) => {
          state.tab = tab;
          render();
          window.scrollTo({ top: 0, behavior: "smooth" });
        },
        rerender: render,
      });
    }

    if (window.Phase4) {
      window.Phase4.configure({
        showToast,
        getAppData: () => state.data,
        getCountry: getActiveCountry,
        getTab: () => state.tab,
        switchTab: (tab) => {
          state.tab = tab;
          render();
          window.scrollTo({ top: 0, behavior: "smooth" });
        },
        rerender: render,
      });
    }

    if (window.Phase5) {
      window.Phase5.configure({
        showToast,
        getTab: () => state.tab,
        rerender: render,
      });
    }

    if (window.Phase6) {
      window.Phase6.configure({
        showToast,
        getTab: () => state.tab,
        getAppData: () => state.data,
        getCountry: getActiveCountry,
        getProfile: () => state.userProfile,
        rerender: render,
      });
    }

    if (window.SkoPack) {
      window.SkoPack.configure({
        showToast,
        getAppData: () => state.data,
        getCountry: getActiveCountry,
        rerender: render,
      });
    }

    document.getElementById("open-visits-modal")?.addEventListener("click", openVisitsModal);
    const visitsModal = document.getElementById("visits-modal");
    const closeVisitsModal = () => visitsModal?.classList.add("hidden");
    document.getElementById("visits-modal-close")?.addEventListener("click", closeVisitsModal);
    visitsModal?.addEventListener("click", (e) => { if (e.target === visitsModal) closeVisitsModal(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeVisitsModal(); });

    loadData(false);
    initVisitsTracker();
  });
})();
