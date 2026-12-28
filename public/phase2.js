/* Phase 2 — موقع العراق (7ayawi)
 * 1) مقارنة المواجهات (Versus: العراق/وحدة/لاعب ضد خصم) + توليد ونسخ صورة PNG
 * 2) شريط استنزاف الورق والنفط + مخطّط التوسع للموارد الاستراتيجية (Conquest Pathfinder)
 * 3) بحث سريع Ctrl+K + قائمة متابعة (Watchlist) + جداول آخر 14 يوم
 * 4) خريطة مربعات المعارك الحية (Battle Heatmap) + حركة السكان والهجرة + توزيع الثروة + قاعة المشاهير
 */
(function () {
  const IRAQ_ID = "683ddd2c24b5a2e114af15c3";
  const WATCH_KEY = "iraq_warera_watchlist_v1";
  const STOCK_KEY = "iraq_warera_treasury_stock_v1";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  };
  const flagUrl = (code) => `https://flagcdn.com/w80/${String(code || "iq").toLowerCase()}.png`;
  const proxyImg = (url) => (url && /^https:\/\//i.test(url) ? `/api/img-proxy?url=${encodeURIComponent(url)}` : "");

  const loadJson = (k, fallback) => {
    try {
      const v = JSON.parse(localStorage.getItem(k) || "null");
      return v ?? fallback;
    } catch { return fallback; }
  };
  const saveJson = (k, v) => {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
  };

  const p2 = {
    intel: null,
    intelLoading: false,
    intelErr: "",

    // Versus state
    vsMode: "country", // country | mu | player
    vsInputA: "iq",
    vsInputB: "ir",
    vsData: null,
    vsLoading: false,
    vsErr: "",

    // Strategy state (Burn + Pathfinder)
    strategySub: "burn", // burn | pathfinder
    stock: loadJson(STOCK_KEY, { paper: 5000, oil: 1000, paperAlert: 1000, oilAlert: 250, orgCoins: 0, updatedAt: 0 }),
    stockLoadedRemote: false,
    pfResource: "all", // all | uranium | rareEarths | lithium | gold | diamonds | coal
    pfFilter: "all", // all | hostile | clean
    napCountries: (() => { try { return localStorage.getItem("iraq_nap_countries_v1") ?? "ir,tr,sa"; } catch { return "ir,tr,sa"; } })(),
    napHideEnabled: false,
    napDetourTargets: null,
    napDetourLoading: false,

    // Analytics state
    analyticsSub: "heat", // heat | migration | wealth | hof | history14 | donorDmg
    heatFilter: "all", // all | iraq | pasta | bounty
    selectedBattleId: null,
    wealthBracketId: null,
    hofCat: "totalDmg", // totalDmg | weeklyDmg | wealth | level | donors | bounty | casesOpened
    h14Metric: "battles", // battles | transfers | donations | citizens
    h14EventFilter: "all",
    ddScale: "log", // log | linear
    ddFilter: "all", // all | champions | patrons | fighters | rising
    ddSelectedId: null,

    // Oil Maintenance vs Production simulator
    oilCalc: {
      toggled: {}, // key => boolean override for buildings
      oilProdPerDay: 240,
      oilCompaniesCount: 0,
      insideIraqOilCount: 0,
      imported: false,
      loadingCompanies: false,
    },

    // Discord Webhook Alerts Control Center
    discord: {
      data: null,
      loading: false,
      saving: false,
      testing: false,
      running: false,
      err: "",
      webhookInput: "",
    },

    // Immigration snapshot synced for Analytics -> Migration
    migrationImm: null,
    migrationImmLoading: false,

    // Watchlist & Command Palette
    watchlist: loadJson(WATCH_KEY, []),
    cmdOpen: false,
    cmdQuery: "",
    cmdSelected: 0,
    cmdTab: "search", // search | watchlist

    helpers: {
      showToast: (m) => alert(m),
      avatarHtml: () => "",
      cname: (c) => c?.name || "—",
      getAppData: () => null,
      getProfile: () => null,
      switchTab: () => {},
      rerender: () => {},
    },
  };

  function getCountry() {
    return p2.helpers.getCountry?.() || { id: IRAQ_ID, code: "iq", nameAr: "العراق", isProxy: false };
  }

  function stockStorageKey() {
    const code = getCountry().code || "iq";
    return code === "iq" ? STOCK_KEY : `${STOCK_KEY}_${code}`;
  }

  function toast(msg) {
    p2.helpers.showToast?.(msg);
  }

  async function copyText(text, okMsg = "تم النسخ! جاهز للصق في ديسكورد") {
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

  function timeAgo(iso) {
    if (!iso) return "—";
    const diffMs = Date.now() - new Date(iso).getTime();
    if (diffMs < 0) return "الآن";
    const m = Math.floor(diffMs / 60000);
    if (m < 60) return `منذ ${m} د`;
    const h = Math.floor(m / 60);
    if (h < 24) return `منذ ${h} س`;
    return `منذ ${Math.floor(h / 24)} ي`;
  }

  function relLabel(rel) {
    if (rel === "iraq") return `<span class="p2-badge iraq">العراق</span>`;
    if (rel === "enemy") return `<span class="p2-badge enemy">عدو حرب</span>`;
    if (rel === "pasta") return `<span class="p2-badge pasta">P.A.S.T.A.</span>`;
    if (rel === "ally") return `<span class="p2-badge pasta">حليف</span>`;
    if (rel === "pact") return `<span class="p2-badge pasta">ميثاق دفاع</span>`;
    return `<span class="p2-badge">محايد</span>`;
  }

  function countryArName(code, fallback) {
    return p2.helpers.cname ? p2.helpers.cname({ code, name: fallback }) : (fallback || "—");
  }

  /* ===================== WATCHLIST ===================== */
  function isPinned(kind, id) {
    return p2.watchlist.some((x) => x.kind === kind && x.id === id);
  }
  function updateWatchBadge() {
    const el = document.getElementById("p2-watch-count");
    if (!el) return;
    const n = p2.watchlist.length;
    el.textContent = String(n);
    el.classList.toggle("hidden", n === 0);
  }
  function toggleWatch(item) {
    if (!item?.id || !item?.kind) return;
    const idx = p2.watchlist.findIndex((x) => x.kind === item.kind && x.id === item.id);
    if (idx >= 0) {
      p2.watchlist.splice(idx, 1);
      toast(`تمت إزالة "${item.name}" من قائمة المتابعة`);
    } else {
      p2.watchlist.unshift({ ...item, addedAt: Date.now() });
      p2.watchlist = p2.watchlist.slice(0, 40);
      toast(`تمت إضافة "${item.name}" إلى قائمة المتابعة ★`);
    }
    saveJson(WATCH_KEY, p2.watchlist);
    updateWatchBadge();
    p2.helpers.rerender();
    if (p2.cmdOpen) renderCmdModal();
  }
  function starBtn(kind, id, name, sub = "", code = "") {
    const pinned = isPinned(kind, id);
    return `<button type="button" class="p2-star-btn ${pinned ? "pinned" : ""}" data-p2-star='${esc(JSON.stringify({ kind, id, name, sub, code }))}' title="${pinned ? "إزالة من المتابعة" : "إضافة لقائمة المتابعة"}">${pinned ? "★" : "☆"}</button>`;
  }

  /* ===================== LOADERS ===================== */
  async function fetchIntel(force = false) {
    if (p2.intelLoading) return;
    const mc = getCountry();
    p2.intelLoading = true;
    p2.intelErr = "";
    p2.helpers.rerender();
    try {
      const qs = new URLSearchParams({ country: mc.code });
      if (force) qs.set("refresh", "1");
      const res = await fetch(`/api/phase2/intel?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
      p2.intel = data;
      if (!p2.stockLoadedRemote) {
        p2.stockLoadedRemote = true;
        loadRemoteStock();
      }
    } catch (e) {
      p2.intelErr = e.message || "تعذّر جلب بيانات المرحلة الثانية";
    } finally {
      p2.intelLoading = false;
      p2.helpers.rerender();
      window.Phase3?.refreshAdvisor?.();
    }
  }

  async function loadRemoteStock() {
    const mc = getCountry();
    const sk = stockStorageKey();
    try {
      const res = await fetch(`/api/country-state/${mc.id}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      const t = json?.treasuryStock;
      if (t && typeof t === "object" && (t.paper !== undefined || t.oil !== undefined)) {
        if ((t.updatedAt || 0) >= (p2.stock.updatedAt || 0)) {
          p2.stock = { ...p2.stock, ...t };
          saveJson(sk, p2.stock);
          p2.helpers.rerender();
          window.Phase3?.refreshAdvisor?.();
        }
      }
    } catch {}
  }

  async function saveStock(next) {
    const mc = getCountry();
    const sk = stockStorageKey();
    const token = window.MediaHub?.getToken?.() || "";
    const updated = { ...p2.stock, ...next, updatedAt: Date.now() };
    const headers = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    try {
      const res = await fetch(`/api/country-state/${mc.id}/treasury`, {
        method: "PUT",
        headers,
        credentials: "same-origin",
        body: JSON.stringify(updated),
      });
      if (res.status === 401 || res.status === 403) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || "حفظ مخزون الخزينة يتطلب توثيق القيادة أو رمز وزارة الإعلام");
        window.MediaHub?.openAuthModal?.();
        return;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      p2.stock = updated;
      saveJson(sk, updated);
      toast("تم حفظ المخزون الموثّق في قاعدة البيانات بنجاح ✓");
    } catch {
      p2.stock = updated;
      saveJson(sk, updated);
      toast("تعذّر الحفظ في الخادم — تم الحفظ محلياً فقط");
    }
    p2.helpers.rerender();
    window.Phase3?.refreshAdvisor?.();
  }

  async function fetchDiscordConfig(force = false) {
    if (p2.discord.loading && !force) return;
    const mc = getCountry();
    p2.discord.loading = true;
    p2.discord.err = "";
    try {
      const res = await fetch(`/api/discord/alerts?country=${encodeURIComponent(mc.code)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "تعذّر جلب إعدادات ديسكورد");
      p2.discord.data = data;
    } catch (e) {
      p2.discord.err = e.message || "تعذّر الاتصال بخادم التنبيهات";
    } finally {
      p2.discord.loading = false;
      p2.helpers.rerender();
    }
  }

  async function saveDiscordSettings(payload) {
    if (p2.discord.saving) return;
    const mc = getCountry();
    const token = window.MediaHub?.getToken?.() || "";
    const headers = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    p2.discord.saving = true;
    p2.helpers.rerender();
    try {
      const res = await fetch("/api/discord/alerts", {
        method: "PUT",
        headers,
        credentials: "same-origin",
        body: JSON.stringify({ ...payload, country: mc.code }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        toast(data.error || "حفظ إعدادات ديسكورد يتطلب تسجيل دخول القيادة");
        window.MediaHub?.openAuthModal?.();
        return;
      }
      if (!res.ok) throw new Error(data.error || "تعذّر حفظ إعدادات ديسكورد");
      p2.discord.webhookInput = "";
      p2.discord.data = { ...(p2.discord.data || {}), ...data };
      toast(data.message || "تم حفظ إعدادات ديسكورد بنجاح ✓");
    } catch (e) {
      toast(e.message || "خطأ في حفظ إعدادات ديسكورد");
    } finally {
      p2.discord.saving = false;
      p2.helpers.rerender();
    }
  }

  async function triggerDiscordAction(action, extra = {}) {
    const flag = action === "test" ? "testing" : "running";
    if (p2.discord[flag]) return;
    const mc = getCountry();
    const token = window.MediaHub?.getToken?.() || "";
    const headers = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    p2.discord[flag] = true;
    p2.helpers.rerender();
    try {
      const res = await fetch("/api/discord/alerts", {
        method: "POST",
        headers,
        credentials: "same-origin",
        body: JSON.stringify({ action, country: mc.code, ...extra }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        toast(data.error || "يتطلب تسجيل دخول القيادة لإرسال الإشعارات");
        window.MediaHub?.openAuthModal?.();
        return;
      }
      if (!res.ok) throw new Error(data.error || "تعذّر تنفيذ الإشعار");
      if (action === "test") {
        toast(data.message || "تم إرسال رسالة الاختبار إلى ديسكورد ✓");
      } else {
        if (data.sendError) toast(data.sendError);
        else if (data.sentCount > 0) toast(`تم إرسال ${data.sentCount} إشعار تلقائي إلى ديسكورد ✓`);
        else toast("تم الفحص: جميع المؤشرات ضمن الحدود الطبيعية.");
        fetchDiscordConfig(true);
      }
    } catch (e) {
      toast(e.message || "فشل الاتصال بديسكورد");
    } finally {
      p2.discord[flag] = false;
      p2.helpers.rerender();
    }
  }

  async function importOilCompanies() {
    if (p2.oilCalc.loadingCompanies) return;
    const mc = getCountry();
    p2.oilCalc.loadingCompanies = true;
    p2.helpers.rerender();
    try {
      const res = await fetch(`/api/companies?country=${encodeURIComponent(mc.code)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "تعذّر مسح شركات النفط");
      const os = data.oilSummary || {};
      p2.oilCalc.oilCompaniesCount = Number(os.count || 0);
      p2.oilCalc.insideIraqOilCount = Number(os.insideIraq || 0);
      if (Number(os.totalProduction || 0) > 0) {
        p2.oilCalc.oilPerDayOverride = null;
        p2.oilCalc.oilProdPerDay = Math.round(Number(os.insideProduction || os.totalProduction || 0) * 10) / 10;
      }
      p2.oilCalc.imported = true;
      toast(`تم استيراد ${os.count || 0} شركة نفط (إنتاج يومي داخل ${mc.nameAr}: ${fmt(p2.oilCalc.oilProdPerDay)} برميل)`);
    } catch (e) {
      toast(e.message || "تعذّر استيراد شركات النفط");
    } finally {
      p2.oilCalc.loadingCompanies = false;
      p2.helpers.rerender();
    }
  }

  async function fetchP2Immigration() {
    if (p2.migrationImmLoading) return;
    const mc = getCountry();
    p2.migrationImmLoading = true;
    try {
      const res = await fetch(`/api/immigration?country=${encodeURIComponent(mc.code)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) p2.migrationImm = data;
    } catch {}
    finally {
      p2.migrationImmLoading = false;
      p2.helpers.rerender();
    }
  }

  async function runVersus(mode, a, b) {
    if (!a || !b) return;
    const mc = getCountry();
    p2.vsMode = mode;
    p2.vsInputA = a;
    p2.vsInputB = b;
    p2.vsLoading = true;
    p2.vsErr = "";
    p2.helpers.rerender();
    try {
      const qs = new URLSearchParams({ mode, a, b, country: mc.code });
      const res = await fetch(`/api/phase2/versus?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
      p2.vsData = data;
    } catch (e) {
      p2.vsErr = e.message || "تعذّر إجراء المقارنة";
      p2.vsData = null;
    } finally {
      p2.vsLoading = false;
      p2.helpers.rerender();
    }
  }

  function vsMetricDefs(mode) {
    if (mode === "country") {
      return [
        { k: "development", label: "التطوير الكلي", fmt: fmtShort },
        { k: "coreDev", label: "التطوير الأساسي", fmt: fmtShort },
        { k: "population", label: "إجمالي السكان", fmt },
        { k: "activePop", label: "السكان النشطون", fmt },
        { k: "weeklyDmg", label: "ضرر الأسبوع", fmt: fmtShort },
        { k: "totalDmg", label: "الضرر الإجمالي", fmt: fmtShort },
        { k: "wealth", label: "الثروة الوطنية", fmt: (v) => "$" + fmtShort(v) },
        { k: "incomeTotal", label: "الدخل اليومي", fmt: (v) => "$" + fmtShort(v) },
        { k: "money", label: "الخزينة الحالية", fmt: (v) => "$" + fmtShort(v) },
        { k: "stratCount", label: "الموارد الاستراتيجية", fmt },
        { k: "alliesCount", label: "الحلفاء", fmt },
      ];
    }
    if (mode === "mu") {
      return [
        { k: "level", label: "مستوى الوحدة", fmt },
        { k: "memberCount", label: "عدد الأعضاء", fmt },
        { k: "monthlyDamages", label: "الضرر الشهري", fmt: fmtShort },
        { k: "avgDmgPerMember", label: "متوسط الضرر / عضو", fmt: fmtShort },
        { k: "mercenaryReputation", label: "سمعة المرتزقة", fmt },
        { k: "hqLevel", label: "مستوى المقر HQ", fmt },
        { k: "dormLevel", label: "مستوى السكن", fmt },
      ];
    }
    if (mode === "party") {
      return [
        { k: "memberCount", label: "عدد الأعضاء", fmt },
        { k: "congressSeats", label: "مقاعد الكونغرس الفعلية", fmt },
        { k: "congressListCount", label: "مرشحو الكونغرس", fmt },
        { k: "councilCount", label: "أعضاء المجلس", fmt },
        { k: "activeMembers", label: "النشطون (عيّنة)", fmt },
        { k: "avgLevel", label: "متوسط المستوى", fmt: (v) => "Lv." + Number(v || 0).toFixed(1) },
        { k: "weeklyDmg", label: "ضرر الأسبوع (عيّنة)", fmt: fmtShort },
        { k: "totalDmg", label: "الضرر الكلي (عيّنة)", fmt: fmtShort },
        { k: "totalWealth", label: "الثروة المجمّعة (عيّنة)", fmt: (v) => "$" + fmtShort(v) },
        { k: "ageDays", label: "عمر الحزب (يوم)", fmt },
      ];
    }
    return [
      { k: "level", label: "المستوى", fmt },
      { k: "totalDmg", label: "الضرر الإجمالي", fmt: fmtShort },
      { k: "weeklyDmg", label: "ضرر الأسبوع", fmt: fmtShort },
      { k: "wealth", label: "الثروة", fmt: (v) => "$" + fmtShort(v) },
      { k: "bounty", label: "البونتي", fmt: (v) => "$" + fmtShort(v) },
      { k: "attack", label: "قوة الهجوم", fmt },
      { k: "critChance", label: "فرصة الضربة الحرجة %", fmt: (v) => v + "%" },
      { k: "critDamage", label: "ضرر الحرجة %", fmt: (v) => v + "%" },
      { k: "armor", label: "الدرع", fmt },
      { k: "dodge", label: "المراوغة", fmt },
      { k: "casesOpened", label: "الصناديق المفتوحة", fmt },
    ];
  }

  /* ===================== VERSUS PNG GENERATOR (2x DPI RTL) ===================== */
  function loadCanvasImg(src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      img.crossOrigin = "anonymous";
      const t = setTimeout(() => resolve(null), 5000);
      img.onload = () => { clearTimeout(t); resolve(img); };
      img.onerror = () => { clearTimeout(t); resolve(null); };
      img.src = src;
    });
  }

  async function openVersusPngModal() {
    if (!p2.vsData) return toast("قم بتشغيل مقارنة أولاً ثم انسخ الصورة.");
    const { mode, a, b } = p2.vsData;
    const metrics = vsMetricDefs(mode);
    const W = 900;
    const H = 260 + metrics.length * 46 + 70;
    const dpr = 2;
    const canvas = document.createElement("canvas");
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#07140f");
    bg.addColorStop(0.5, "#0d2219");
    bg.addColorStop(1, "#07120e");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Gold border frame
    ctx.strokeStyle = "rgba(212, 165, 58, 0.55)";
    ctx.lineWidth = 3;
    ctx.roundRect ? ctx.roundRect(14, 14, W - 28, H - 28, 20) : ctx.strokeRect(14, 14, W - 28, H - 28);
    ctx.stroke();

    // Title
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.fillStyle = "#f0c65f";
    ctx.font = "900 22px Cairo, sans-serif";
    const modeLabel = mode === "country" ? "مواجهة دول" : mode === "mu" ? "مواجهة وحدات عسكرية" : "مواجهة لاعبين";
    ctx.fillText(`⚔️ ${modeLabel} — موقع العراق (7ayawi)`, W / 2, 54);

    // Load images via proxy
    const srcA = mode === "country" ? proxyImg(a.flagUrl) : (a.avatarUrl ? proxyImg(a.avatarUrl) : "");
    const srcB = mode === "country" ? proxyImg(b.flagUrl) : (b.avatarUrl ? proxyImg(b.avatarUrl) : "");
    const [imgA, imgB] = await Promise.all([loadCanvasImg(srcA), loadCanvasImg(srcB)]);

    const drawSide = (side, img, cx, color) => {
      ctx.save();
      ctx.fillStyle = "#143025";
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(cx - 48, 76, 96, 70, 12) : ctx.rect(cx - 48, 76, 96, 70);
      ctx.fill();
      ctx.stroke();
      if (img) {
        ctx.clip();
        ctx.drawImage(img, cx - 48, 76, 96, 70);
      } else {
        ctx.fillStyle = color;
        ctx.font = "900 28px Cairo, sans-serif";
        ctx.fillText((side.name || "?")[0], cx, 122);
      }
      ctx.restore();
      ctx.fillStyle = "#eef5f1";
      ctx.font = "800 20px Cairo, sans-serif";
      ctx.fillText(side.name, cx, 174);
      ctx.fillStyle = "#9eb5aa";
      ctx.font = "600 13px Cairo, sans-serif";
      ctx.fillText(side.subtitle || "", cx, 196);
    };

    let winsA = 0, winsB = 0;
    for (const m of metrics) {
      const va = Number(a.stats?.[m.k] || 0);
      const vb = Number(b.stats?.[m.k] || 0);
      if (va > vb) winsA++;
      else if (vb > va) winsB++;
    }

    drawSide(a, imgA, W - 210, "#10b981");
    drawSide(b, imgB, 210, "#f59e0b");

    // VS badge center
    ctx.beginPath();
    ctx.arc(W / 2, 118, 34, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(212, 165, 58, 0.16)";
    ctx.fill();
    ctx.strokeStyle = "#f0c65f";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#f0c65f";
    ctx.font = "900 24px monospace";
    ctx.fillText("VS", W / 2, 126);

    ctx.fillStyle = winsA >= winsB ? "#34d399" : "#9eb5aa";
    ctx.font = "800 15px Cairo, sans-serif";
    ctx.fillText(`انتصارات: ${winsA}`, W - 210, 222);
    ctx.fillStyle = winsB >= winsA ? "#fbbf24" : "#9eb5aa";
    ctx.fillText(`انتصارات: ${winsB}`, 210, 222);

    // Rows
    let y = 258;
    const barW = 420;
    const barX = (W - barW) / 2;
    for (const m of metrics) {
      const va = Number(a.stats?.[m.k] || 0);
      const vb = Number(b.stats?.[m.k] || 0);
      const total = Math.max(1, va + vb);
      const pctA = va === 0 && vb === 0 ? 0.5 : va / total;
      const wA = Math.round(pctA * barW);
      const wB = barW - wA;

      ctx.textAlign = "right";
      ctx.fillStyle = va > vb ? "#34d399" : "#eef5f1";
      ctx.font = "800 15px IBM Plex Mono, monospace";
      ctx.fillText(m.fmt(va), W - 46, y + 6);

      ctx.textAlign = "left";
      ctx.fillStyle = vb > va ? "#fbbf24" : "#eef5f1";
      ctx.fillText(m.fmt(vb), 46, y + 6);

      ctx.textAlign = "center";
      ctx.fillStyle = "#9eb5aa";
      ctx.font = "700 14px Cairo, sans-serif";
      ctx.fillText(m.label, W / 2, y - 4);

      // Bar track (A on right, B on left for RTL)
      ctx.fillStyle = "#162e25";
      ctx.fillRect(barX, y + 8, barW, 10);
      ctx.fillStyle = "#10b981";
      ctx.fillRect(barX + wB, y + 8, wA, 10);
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(barX, y + 8, Math.max(0, wB - 2), 10);

      y += 46;
    }

    // Footer
    ctx.textAlign = "center";
    ctx.fillStyle = "#6c877b";
    ctx.font = "600 13px Cairo, sans-serif";
    ctx.fillText(`البيانات الحية من api2.warera.io · موقع العراق · تطوير 7ayawi · ${new Date().toLocaleDateString("ar-IQ")}`, W / 2, H - 30);

    const dataUrl = canvas.toDataURL("image/png");
    const existing = document.getElementById("p2-png-overlay");
    if (existing) existing.remove();
    const overlay = document.createElement("div");
    overlay.id = "p2-png-overlay";
    overlay.className = "p2-png-modal";
    overlay.innerHTML = `
      <div class="p2-png-card">
        <div class="p2-section-head">
          <div class="p2-section-title">🖼️ بطاقة المقارنة الجاهزة لديسكورد (2× DPI)</div>
          <button type="button" class="p2-btn-ghost" id="p2-png-close">إغلاق ×</button>
        </div>
        <img class="p2-png-preview" src="${dataUrl}" alt="Versus PNG" />
        <div class="p2-btn-row">
          <button type="button" class="btn-primary" id="p2-png-copy">نسخ الصورة</button>
          <a class="p2-btn-ghost" href="${dataUrl}" download="iraq-vs-${esc(a.name)}-${esc(b.name)}.png" style="text-decoration:none">تحميل PNG</a>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector("#p2-png-close").addEventListener("click", () => overlay.remove());
    overlay.querySelector("#p2-png-copy").addEventListener("click", async () => {
      try {
        const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast("تم نسخ صورة المواجهة! الصقها مباشرة في ديسكورد");
      } catch {
        toast("متصفحك لا يدعم نسخ الصور مباشرة — استخدم زر تحميل PNG");
      }
    });
  }

  /* ===================== RENDERERS ===================== */
  function renderLoadingOrErr(title) {
    if (p2.intelLoading && !p2.intel) {
      return `<div class="loading-box"><div class="spinner"></div><p>جاري تحميل ${esc(title)} من خوادم WarEra الحية...</p></div>`;
    }
    if (p2.intelErr && !p2.intel) {
      return `<div class="panel" style="text-align:center"><p class="crimson-text" style="margin-bottom:10px">${esc(p2.intelErr)}</p><button type="button" class="btn-primary" data-p2-refresh="1">إعادة المحاولة</button></div>`;
    }
    return "";
  }

  /* ---------- 1) VERSUS ---------- */
  function renderVersus() {
    if (p2.vsMode !== "gear") {
      if (!p2.intel && !p2.intelLoading && !p2.intelErr) fetchIntel(false);
      if (!p2.vsData && !p2.vsLoading && !p2.vsErr) {
        setTimeout(() => runVersus(p2.vsMode, p2.vsInputA, p2.vsInputB), 0);
      }
    }

    const countries = p2.intel?.countries || [];
    const iraqMus = p2.intel?.mus?.iraq || [];
    const otherMus = p2.intel?.mus?.others || [];
    const allPlayers = p2.helpers.getAppData?.()?.players || [];

    const iraqParties = p2.intel?.parties || p2.helpers.getAppData?.()?.parties || [];

    const optionsList = (mode) => {
      if (mode === "country") {
        return `<datalist id="p2-vs-list">${countries.map((c) => `<option value="${esc(c.code)}">${esc(countryArName(c.code, c.name))} (${esc(c.name)})</option>`).join("")}</datalist>`;
      }
      if (mode === "mu") {
        return `<datalist id="p2-vs-list">${[...iraqMus, ...otherMus].map((m) => `<option value="${esc(m.name)}">${esc(m.name)}${m.isIraqMu ? " 🇮🇶" : ""}</option>`).join("")}</datalist>`;
      }
      if (mode === "party") {
        return `<datalist id="p2-vs-list">${iraqParties.map((pt) => `<option value="${esc(pt.name)}">${esc(pt.name)}${pt.isRuling ? " 👑" : ""} (${pt.memberCount || 0} عضو)</option>`).join("")}</datalist>`;
      }
      return `<datalist id="p2-vs-list">${allPlayers.slice(0, 60).map((p) => `<option value="${esc(p.username)}">${esc(p.username)}</option>`).join("")}</datalist>`;
    };

    const presetChips = p2.vsMode === "country"
      ? [
          { a: "iq", b: "ir", lbl: "العراق vs إيران" },
          { a: "iq", b: "tr", lbl: "العراق vs تركيا" },
          { a: "iq", b: "sa", lbl: "العراق vs السعودية" },
          { a: "iq", b: "eg", lbl: "العراق vs مصر" },
          { a: "iq", b: "it", lbl: "العراق vs إيطاليا" },
        ]
      : p2.vsMode === "party"
      ? [
          ...(iraqParties.length >= 2 ? [{ a: iraqParties[0].name, b: iraqParties[1].name, lbl: `${iraqParties[0].name} vs ${iraqParties[1].name}` }] : []),
          ...(iraqParties.length >= 3 ? [{ a: iraqParties[0].name, b: iraqParties[2].name, lbl: `${iraqParties[0].name} vs ${iraqParties[2].name}` }] : []),
          ...(iraqParties.length >= 4 ? [{ a: iraqParties[1].name, b: iraqParties[3].name, lbl: `${iraqParties[1].name} vs ${iraqParties[3].name}` }] : []),
        ]
      : p2.vsMode === "player"
      ? [
          { a: "ahmed_adnan", b: "Jack88", lbl: "ahmed_adnan vs Jack88" },
          ...(allPlayers.length >= 2 ? [{ a: allPlayers[0].username, b: allPlayers[1].username, lbl: `${allPlayers[0].username} vs ${allPlayers[1].username}` }] : []),
        ]
      : (iraqMus.length >= 2 ? [{ a: iraqMus[0].name, b: iraqMus[1].name, lbl: `${iraqMus[0].name} vs ${iraqMus[1].name}` }] : []);

    let arenaHtml = "";
    if (p2.vsLoading) {
      arenaHtml = `<div class="loading-box"><div class="spinner"></div><p>جاري جلب إحصائيات المواجهة الحية...</p></div>`;
    } else if (p2.vsErr) {
      arenaHtml = `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(p2.vsErr)}</p></div>`;
    } else if (p2.vsData) {
      const { mode, a, b } = p2.vsData;
      const metrics = vsMetricDefs(mode);
      let winsA = 0, winsB = 0;
      const rowsHtml = metrics.map((m) => {
        const va = Number(a.stats?.[m.k] || 0);
        const vb = Number(b.stats?.[m.k] || 0);
        if (va > vb) winsA++;
        else if (vb > va) winsB++;
        const tot = Math.max(1, va + vb);
        const pctA = va === 0 && vb === 0 ? 50 : Math.round((va / tot) * 100);
        const pctB = 100 - pctA;
        return `
          <div class="p2-vs-row">
            <div class="p2-vs-row-top">
              <span class="p2-vs-val-a mono ${va > vb ? "p2-vs-val-win" : ""}">${esc(m.fmt(va))}${va > vb ? " ▲" : ""}</span>
              <span class="p2-vs-label">${esc(m.label)}</span>
              <span class="p2-vs-val-b mono ${vb > va ? "p2-vs-val-win" : ""}">${vb > va ? "▲ " : ""}${esc(m.fmt(vb))}</span>
            </div>
            <div class="p2-vs-bar-track">
              <div class="p2-vs-bar-a" style="width:${pctA}%"></div>
              <div class="p2-vs-bar-b" style="width:${pctB}%"></div>
            </div>
          </div>`;
      }).join("");

      const vsFallback = (name) => {
        const ch = esc((String(name || "?").trim()[0] || "?").toUpperCase());
        return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#14533b"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#f0c65f" font-family="sans-serif" font-size="34" font-weight="800">${ch}</text></svg>`);
      };
      const imgTag = (side) =>
        mode === "country"
          ? `<img class="p2-vs-flag" src="${esc(side.flagUrl)}" alt="${esc(side.name)}" />`
          : (side.avatarUrl
              ? `<img class="p2-vs-avatar" src="${esc(proxyImg(side.avatarUrl))}" alt="${esc(side.name)}" onerror="this.onerror=null;this.src='${vsFallback(side.name)}'" />`
              : `<div class="p2-vs-avatar" style="display:flex;align-items:center;justify-content:center;font-weight:900;font-size:1.4rem;color:var(--gold-bright)">${esc((side.name || "?")[0])}</div>`);

      const subHtml = (side) => side.subtitle ? `<div style="font-size:0.74rem;color:var(--text-muted)">${esc(side.subtitle)}</div>` : "";

      arenaHtml = `
        <div class="p2-vs-arena">
          <div class="p2-vs-header">
            <div class="p2-vs-side">
              ${imgTag(a)}
              <div class="p2-vs-name">${esc(mode === "country" ? countryArName(a.code, a.name) : a.name)} ${mode === "party" && a.isRuling ? `<span class="p2-badge gold">حاكم</span>` : ""}</div>
              ${mode === "party" ? subHtml(a) : ""}
              <div class="p2-vs-score-pill ${winsA >= winsB ? "win" : ""}">يتفوق في ${winsA} من ${metrics.length}</div>
            </div>
            <div class="p2-vs-emblem">VS</div>
            <div class="p2-vs-side">
              ${imgTag(b)}
              <div class="p2-vs-name">${esc(mode === "country" ? countryArName(b.code, b.name) : b.name)} ${mode === "party" && b.isRuling ? `<span class="p2-badge gold">حاكم</span>` : ""}</div>
              ${mode === "party" ? subHtml(b) : ""}
              <div class="p2-vs-score-pill ${winsB >= winsA ? "win" : ""}">يتفوق في ${winsB} من ${metrics.length}</div>
            </div>
          </div>
          ${mode === "party" ? `<p class="p2-note" style="margin-bottom:12px">ℹ️ عدد الأعضاء ومقاعد الكونغرس والمجلس حقيقية بالكامل، بينما تُحسب قوة الضرر والثروة ومتوسط المستوى من عيّنة تصل إلى 20 عضواً (بأولوية القائد وأمين الصندوق والمجلس ومرشحي الكونغرس).</p>` : ""}
          ${rowsHtml}
          <div class="p2-btn-row" style="justify-content:center;margin-top:16px">
            <button type="button" class="btn-primary" id="p2-vs-png-btn">🖼️ نسخ / تحميل صورة PNG</button>
            <button type="button" class="p2-btn-ghost" id="p2-vs-copy-txt">📋 نسخ ملخص لديسكورد</button>
          </div>
        </div>
      `;
    }

    return `
      <section class="p2-card p2-card-gold">
        <div class="p2-section-head">
          <div class="p2-section-title">⚔️ مقارنة المواجهات (Versus Arena)</div>
          <div class="p1-subtabs">
            <button type="button" class="p1-subtab ${p2.vsMode === "country" ? "active" : ""}" data-p2-vsmode="country">دولة vs دولة</button>
            <button type="button" class="p1-subtab ${p2.vsMode === "party" ? "active" : ""}" data-p2-vsmode="party">حزب vs حزب</button>
            <button type="button" class="p1-subtab ${p2.vsMode === "mu" ? "active" : ""}" data-p2-vsmode="mu">وحدة vs وحدة</button>
            <button type="button" class="p1-subtab ${p2.vsMode === "player" ? "active" : ""}" data-p2-vsmode="player">لاعب vs لاعب</button>
            <button type="button" class="p1-subtab ${p2.vsMode === "gear" ? "active" : ""}" data-p2-vsmode="gear">🛡️ مقارنة العتاد والقدرات</button>
          </div>
        </div>
        ${p2.vsMode === "gear" ? (window.Phase6?.renderCompareSection?.() || `<div class="p2-note">جاري تحميل أداة مقارنة العتاد...</div>`) : `
          ${optionsList(p2.vsMode)}
          <form id="p2-vs-form" class="p2-vs-form">
            <div class="p2-field">
              <label>الطرف الأول (الأخضر)</label>
              <input id="p2-vs-a" list="p2-vs-list" class="p2-input" value="${esc(p2.vsInputA)}" placeholder="${p2.vsMode === "country" ? "iq أو Iraq" : p2.vsMode === "party" ? "اسم الحزب الأول" : p2.vsMode === "mu" ? "اسم الوحدة" : "اسم اللاعب"}" />
            </div>
            <button type="button" class="p2-vs-swap" id="p2-vs-swap" title="تبديل الطرفين">⇄</button>
            <div class="p2-field">
              <label>الطرف الثاني (الذهبي)</label>
              <input id="p2-vs-b" list="p2-vs-list" class="p2-input" value="${esc(p2.vsInputB)}" placeholder="${p2.vsMode === "country" ? "ir أو tr أو sa" : p2.vsMode === "party" ? "اسم الحزب الثاني" : p2.vsMode === "mu" ? "اسم الوحدة" : "اسم اللاعب"}" />
            </div>
            <button type="submit" class="btn-primary">قارن الآن</button>
          </form>
          ${presetChips.length ? `<div class="p1-chip-row">${presetChips.map((pr) => `<button type="button" class="p1-chip" data-p2-vspreset-a="${esc(pr.a)}" data-p2-vspreset-b="${esc(pr.b)}">${esc(pr.lbl)}</button>`).join("")}</div>` : ""}
          ${arenaHtml}
        `}
      </section>
    `;
  }

  /* ---------- 2) STRATEGY: PAPER/OIL BURN + CONQUEST PATHFINDER ---------- */
  function renderStrategy() {
    if (!p2.intel && !p2.intelLoading && !p2.intelErr) fetchIntel(false);
    const guard = renderLoadingOrErr("الموارد الاستراتيجية ومخطّط التوسع");
    if (guard) return guard;
    if (!p2.intel) return "";

    const { burn, pathfinder } = p2.intel;
    const oilHrs = burn.oilPerHour > 0 ? (Number(p2.stock.oil || 0) / burn.oilPerHour) : null;
    const oilDays = oilHrs !== null ? oilHrs / 24 : null;
    const paperDays = burn.estimatedPaperPerDay > 0 ? (Number(p2.stock.paper || 0) / burn.estimatedPaperPerDay) : null;
    const oilStatus = Number(p2.stock.oil || 0) <= Number(p2.stock.oilAlert || 0) ? "crit" : (oilDays !== null && oilDays < 3 ? "warn" : "ok");
    const paperStatus = Number(p2.stock.paper || 0) <= Number(p2.stock.paperAlert || 0) ? "crit" : (paperDays !== null && paperDays < 3 ? "warn" : "ok");
    const oilPct = Math.min(100, Math.max(4, Math.round((Number(p2.stock.oil || 0) / Math.max(1, (burn.oilPerDay || 100) * 7)) * 100)));
    const paperPct = Math.min(100, Math.max(4, Math.round((Number(p2.stock.paper || 0) / Math.max(1, (burn.estimatedPaperPerDay || 200) * 7)) * 100)));

    const burnView = `
      <div class="p1-kpi-grid">
        <div class="p1-kpi gold">
          <span class="p1-kpi-label">خزينة العراق الحالية</span>
          <span class="p1-kpi-val mono">$${fmtShort(burn.countryMoney)}</span>
          <span class="p1-kpi-sub">الدخل اليومي: $${fmtShort(burn.dailyIncomeTotal)}</span>
        </div>
        <div class="p1-kpi emerald">
          <span class="p1-kpi-label">سعر النفط بالسوق</span>
          <span class="p1-kpi-val mono">$${esc(burn.oilPrice)}</span>
          <span class="p1-kpi-sub">استهلاك اليوم: ${fmt(burn.oilPerDay)} نفط</span>
        </div>
        <div class="p1-kpi cyan">
          <span class="p1-kpi-label">سعر الورق بالسوق</span>
          <span class="p1-kpi-val mono">$${esc(burn.paperPrice)}</span>
          <span class="p1-kpi-sub">أمر دولة (${burn.countryOrderMoneyCost}$): ~${fmt(burn.paperPerOrder)} ورق</span>
        </div>
        <div class="p1-kpi ${burn.activeOrderBattles ? "gold" : ""}">
          <span class="p1-kpi-label">أوامر العراق النشطة</span>
          <span class="p1-kpi-val mono">${fmt(burn.activeOrderBattles)}</span>
          <span class="p1-kpi-sub">النشطون بالحسبة: ${fmt(burn.activePop)}</span>
        </div>
      </div>

      <div class="p2-grid-2">
        <div class="p2-card ${oilStatus === "crit" ? "p2-card-crimson" : "p2-card-emerald"}" style="margin:0">
          <div class="p2-section-head" style="margin-bottom:6px">
            <div class="p2-section-title">🛢️ شريط استنزاف النفط (Oil Burn)</div>
            <span class="p2-badge ${oilStatus === "crit" ? "enemy" : oilStatus === "warn" ? "gold" : "iraq"}">${oilStatus === "crit" ? "تنبيه حرج" : oilStatus === "warn" ? "مراقبة" : "مستقر"}</span>
          </div>
          <div class="p2-burn-bar-wrap">
            <div class="p2-burn-track"><div class="p2-burn-fill ${oilStatus}" style="width:${oilPct}%"></div></div>
            <div class="p2-burn-meta">
              <span>المتاح: <strong class="mono">${fmt(p2.stock.oil)}</strong> نفط</span>
              <span>الصرف/ساعة: <strong class="mono">${fmt(burn.oilPerHour)}</strong> · اليوم: <strong class="mono">${fmt(burn.oilPerDay)}</strong> ($${fmt(burn.dailyOilCostUsd)})</span>
            </div>
            <div class="p2-burn-meta">
              <span>المدة المتوقعة: <strong>${oilDays !== null ? `${oilDays.toFixed(1)} يوم (${Math.round(oilHrs)} ساعة)` : "لا يوجد استهلاك نفطي مفعّل حالياً"}</strong></span>
              <span>حد التنبيه: <span class="mono">${fmt(p2.stock.oilAlert)}</span></span>
            </div>
          </div>
        </div>

        <div class="p2-card ${paperStatus === "crit" ? "p2-card-crimson" : "p2-card-gold"}" style="margin:0">
          <div class="p2-section-head" style="margin-bottom:6px">
            <div class="p2-section-title">📜 شريط استنزاف الورق (Paper Burn)</div>
            <span class="p2-badge ${paperStatus === "crit" ? "enemy" : paperStatus === "warn" ? "gold" : "iraq"}">${paperStatus === "crit" ? "تنبيه حرج" : paperStatus === "warn" ? "مراقبة" : "مستقر"}</span>
          </div>
          <div class="p2-burn-bar-wrap">
            <div class="p2-burn-track"><div class="p2-burn-fill ${paperStatus}" style="width:${paperPct}%"></div></div>
            <div class="p2-burn-meta">
              <span>المتاح: <strong class="mono">${fmt(p2.stock.paper)}</strong> ورق</span>
              <span>تقدير/أمر دولة: <strong class="mono">${fmt(burn.paperPerOrder)}</strong> ورق</span>
            </div>
            <div class="p2-burn-meta">
              <span>تقدير كفاية الأوامر: <strong>${paperDays !== null ? `~${Math.floor(Number(p2.stock.paper || 0) / Math.max(1, burn.paperPerOrder))} أمر دولة (${paperDays.toFixed(1)} يوم)` : "—"}</strong></span>
              <span>حد التنبيه: <span class="mono">${fmt(p2.stock.paperAlert)}</span></span>
            </div>
          </div>
        </div>
      </div>

      <section class="p2-card" style="margin-top:14px">
        <div class="p2-section-head" style="margin-bottom:6px">
          <div class="p2-section-title">✏️ تحديث مخزون الخزينة (يُحفظ بالخادم + المتصفح)</div>
          <div class="p2-btn-row">
            <button type="button" class="p2-btn-ghost" data-p2-quick-add="paper:500">+500 ورق</button>
            <button type="button" class="p2-btn-ghost" data-p2-quick-add="oil:200">+200 نفط</button>
            <button type="button" class="p2-btn-ghost" data-p2-quick-add="oil:1000">+1000 نفط</button>
          </div>
        </div>
        <div class="p2-stock-form" id="p2-stock-form">
          <div class="p2-field"><label>مخزون الورق</label><input class="p2-input mono" type="number" min="0" id="p2-st-paper" value="${esc(p2.stock.paper)}" /></div>
          <div class="p2-field"><label>مخزون النفط</label><input class="p2-input mono" type="number" min="0" id="p2-st-oil" value="${esc(p2.stock.oil)}" /></div>
          <div class="p2-field"><label>حد تنبيه الورق</label><input class="p2-input mono" type="number" min="0" id="p2-st-palert" value="${esc(p2.stock.paperAlert)}" /></div>
          <div class="p2-field"><label>حد تنبيه النفط</label><input class="p2-input mono" type="number" min="0" id="p2-st-oalert" value="${esc(p2.stock.oilAlert)}" /></div>
          <div class="p2-field"><label>عملات المؤسسة</label><input class="p2-input mono" type="number" min="0" id="p2-st-org" value="${esc(p2.stock.orgCoins || 0)}" /></div>
          <button type="button" class="btn-primary" id="p2-st-save">حفظ المخزون</button>
        </div>
      </section>

      ${(() => {
        const bList = Array.isArray(burn.buildings) ? burn.buildings : [];
        let simOilHour = 0;
        let simActiveCount = 0;
        bList.forEach((b, i) => {
          const bKey = `${b.regionName}:${b.upgradeType}:${i}`;
          const defaultOn = b.status === "active";
          const simOn = p2.oilCalc.toggled[bKey] !== undefined ? p2.oilCalc.toggled[bKey] : defaultOn;
          if (simOn) {
            simActiveCount++;
            simOilHour += Number(b.status === "active" ? b.oilPerHour : (b.potentialOilPerHour || b.oilPerHour || 0));
          }
        });
        const simOilDay = Math.round(simOilHour * 24 * 10) / 10;
        const oilProdDay = Number(p2.oilCalc.oilProdPerDay || 0);
        const oilPrice = Number(burn.oilPrice || 0.2);
        const netOilDay = Math.round((oilProdDay - simOilDay) * 10) / 10;
        const netUsdDay = Math.round(netOilDay * oilPrice * 100) / 100;
        const maintUsdDay = Math.round(simOilDay * oilPrice * 100) / 100;
        const prodUsdDay = Math.round(oilProdDay * oilPrice * 100) / 100;
        const simDaysLeft = simOilDay > 0 ? (Number(p2.stock.oil || 0) / simOilDay) : null;

        if (!p2.discord.data && !p2.discord.loading && !p2.discord.err) {
          setTimeout(() => fetchDiscordConfig(false), 0);
        }
        const dc = p2.discord.data || {};
        const dSet = dc.settings || { minPillCoveragePct: 40, minOilDays: 3, notifyLowPills: true, notifyNewBattles: true, notifyLowOil: true, notifyImmigration: true };
        const ls = dc.liveStatus || {};

        return `
      <section class="p2-card p2-card-emerald" style="margin-top:14px">
        <div class="p2-section-head">
          <div class="p2-section-title">🧮 حاسبة صيانة الشركات والمباني مقابل إنتاج النفط (Oil Maintenance)</div>
          <button type="button" class="p2-btn-ghost" id="p2-import-oil-btn" ${p2.oilCalc.loadingCompanies ? "disabled" : ""}>${p2.oilCalc.loadingCompanies ? "جاري المسح..." : "📥 استيراد شركات النفط العراقية"}</button>
        </div>
        <div class="p1-kpi-grid" style="margin-bottom:10px">
          <div class="p1-kpi gold">
            <span class="p1-kpi-label">صيانة المباني المختارة/يوم</span>
            <span class="p1-kpi-val mono">${fmt(simOilDay)} نفط</span>
            <span class="p1-kpi-sub">${fmt(simActiveCount)} منشأة مفعّلة · $${fmt(maintUsdDay)}/يوم</span>
          </div>
          <div class="p1-kpi emerald">
            <span class="p1-kpi-label">إنتاج النفط اليومي للشركات</span>
            <span class="p1-kpi-val mono">${fmt(oilProdDay)} نفط</span>
            <span class="p1-kpi-sub">${p2.oilCalc.imported ? `${p2.oilCalc.insideIraqOilCount} داخل العراق / ${p2.oilCalc.oilCompaniesCount} إجمالي` : "أدخل رقم الإنتاج أو استورده حياً"} · $${fmt(prodUsdDay)}/يوم</span>
          </div>
          <div class="p1-kpi ${netOilDay >= 0 ? "emerald" : "crimson"}">
            <span class="p1-kpi-label">الصافي اليومي (فائض / عجز)</span>
            <span class="p1-kpi-val mono ${netOilDay >= 0 ? "emerald-text" : "crimson-text"}">${netOilDay >= 0 ? "+" : ""}${fmt(netOilDay)} نفط</span>
            <span class="p1-kpi-sub">${netUsdDay >= 0 ? "+" : ""}$${fmt(netUsdDay)}/يوم بسعر السوق</span>
          </div>
          <div class="p1-kpi ${simDaysLeft !== null && simDaysLeft < 3 ? "crimson" : "cyan"}">
            <span class="p1-kpi-label">كفاية مخزون الخزينة</span>
            <span class="p1-kpi-val mono">${simDaysLeft !== null ? `${simDaysLeft.toFixed(1)} يوم` : "∞"}</span>
            <span class="p1-kpi-sub">${simDaysLeft !== null && simDaysLeft < 3 ? "⚠️ أقل من 3 أيام!" : "بناءً على مخزون النفط الحالي"}</span>
          </div>
        </div>
        <div class="p2-oil-controls">
          <div class="p2-field">
            <label>إنتاج شركات النفط اليومي (نفط/يوم)</label>
            <input type="number" min="0" step="10" id="p2-oil-prod-input" class="p2-input mono" value="${esc(oilProdDay)}" />
          </div>
          <div class="p2-btn-row">
            <button type="button" class="p2-btn-ghost" id="p2-oil-all-on">تشغيل كل القواعد والمخابئ</button>
            <button type="button" class="p2-btn-ghost" id="p2-oil-all-off">إطفاء الكل (توفير 0)</button>
            <button type="button" class="p2-btn-ghost" id="p2-oil-reset">استعادة الحالة الحقيقية</button>
          </div>
        </div>

        <div class="p2-section-title" style="margin:14px 0 8px;font-size:0.95rem">🏗️ المباني والمنشآت العراقية وتكلفتها النفطية (اضغط لتجربة التشغيل/الإيقاف)</div>
        ${bList.length ? `
          <div class="p2-table-scroll">
            <table class="p2-table">
              <thead><tr><th>محاكاة</th><th>المنطقة</th><th>المنشأة</th><th>المستوى</th><th>الحالة الحية</th><th>الفائدة</th><th>الاستهلاك/ساعة</th><th>الاستهلاك/يوم</th></tr></thead>
              <tbody>
                ${bList.map((b, i) => {
                  const bKey = `${b.regionName}:${b.upgradeType}:${i}`;
                  const defaultOn = b.status === "active";
                  const simOn = p2.oilCalc.toggled[bKey] !== undefined ? p2.oilCalc.toggled[bKey] : defaultOn;
                  const hourCost = Number(b.status === "active" ? b.oilPerHour : (b.potentialOilPerHour || b.oilPerHour || 0));
                  return `
                  <tr>
                    <td><input type="checkbox" data-p2-bld-toggle="${esc(bKey)}" ${simOn ? "checked" : ""} /></td>
                    <td><strong>${esc(b.regionName)}</strong></td>
                    <td>${esc(b.upgradeLabelAr)}</td>
                    <td class="mono">Lv.${b.level}</td>
                    <td><span class="p2-badge ${b.status === "active" ? "iraq" : b.status === "pending" ? "gold" : ""}">${b.status === "active" ? "مفعّل" : b.status === "pending" ? "قيد البناء" : "متوقف"}</span></td>
                    <td>${esc(b.bonusLabel)}</td>
                    <td class="mono">${fmt(b.oilPerHour)} ${b.status !== "active" && hourCost ? `<span style="color:var(--text-muted)">(${fmt(hourCost)} عند التفعيل)</span>` : ""}</td>
                    <td class="mono">${simOn ? fmt(Math.round(hourCost * 24 * 10) / 10) : "0"}</td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        ` : `<p class="p2-note">لا توجد منشآت مسجّلة في مناطق العراق حالياً.</p>`}
      </section>

      <section class="p2-card p2-card-gold" id="p2-discord-center" style="margin-top:14px">
        <div class="p2-section-head">
          <div class="p2-section-title">🔔 إشعارات Discord Webhook التلقائية (تنبيهات القيادة اليومية)</div>
          <span class="p2-badge ${dc.webhookConfigured ? "iraq" : "enemy"}">${dc.webhookConfigured ? `مربوط ✓ (${esc(dc.webhookMasked || "آمن")})` : "غير مربوط بعد"}</span>
        </div>

        <div class="p2-note" style="border-color:rgba(56,189,248,0.4)">
          <strong>🛡️ تنبيه أمني مهم (بدون إيميل أو كلمة مرور أو توكن حسابك!):</strong> لا تشارك أبداً إيميل ديسكورد أو كلمة السر أو التوكن الشخصي مع أي موقع.
          لربط التنبيهات بأمان خلال 30 ثانية داخل سيرفرك: افتح <strong>إعدادات القناة ⚙️ ← التكاملات (Integrations) ← Webhooks ← Webhook جديد ← انسخ Webhook URL</strong> وألصقه بالأسفل.
        </div>

        <div class="p1-kpi-grid" style="margin-bottom:12px">
          <div class="p1-kpi ${ls.lowPillsTriggered ? "crimson" : "emerald"}">
            <span class="p1-kpi-label">💊 تغطية الحبوب الآن</span>
            <span class="p1-kpi-val mono">${Number(ls.pillsCoveragePct ?? 0).toFixed(1)}%</span>
            <span class="p1-kpi-sub">${ls.lowPillsTriggered ? `⚠️ أقل من ${dSet.minPillCoveragePct}%` : `الحد: ≥ ${dSet.minPillCoveragePct}%`}</span>
          </div>
          <div class="p1-kpi ${ls.activeBattlesCount > 0 ? "crimson" : "emerald"}">
            <span class="p1-kpi-label">⚔️ معارك العراق المفتوحة</span>
            <span class="p1-kpi-val mono">${fmt(ls.activeBattlesCount || 0)}</span>
            <span class="p1-kpi-sub">${ls.activeBattlesCount > 0 ? "توجد جبهة عراقية نشطة!" : "لا توجد معارك حالياً"}</span>
          </div>
          <div class="p1-kpi ${ls.lowOilTriggered ? "crimson" : "cyan"}">
            <span class="p1-kpi-label">🛢️ مراقبة مخزون النفط</span>
            <span class="p1-kpi-val mono">${ls.oilDaysRemaining !== null && ls.oilDaysRemaining !== undefined ? `${ls.oilDaysRemaining} يوم` : "—"}</span>
            <span class="p1-kpi-sub">${ls.lowOilTriggered ? `🚨 أقل من ${dSet.minOilDays} أيام!` : `تنبيه إذا قل عن ${dSet.minOilDays} أيام`}</span>
          </div>
          <div class="p1-kpi gold">
            <span class="p1-kpi-label">✈️ رصد التحركات</span>
            <span class="p1-kpi-val mono">${dSet.notifyImmigration ? "مفعّل" : "متوقف"}</span>
            <span class="p1-kpi-sub">مع الكرون اليومي + زر فوري</span>
          </div>
        </div>

        <div class="p2-discord-form">
          <div class="p2-field" style="grid-column:1 / -1">
            <label>رابط Discord Webhook URL (اتركه فارغاً للإبقاء على الرابط المحفوظ إن وُجد)</label>
            <input type="url" id="p2-dc-url" class="p2-input mono" dir="ltr" placeholder="https://discord.com/api/webhooks/123456789/..." value="${esc(p2.discord.webhookInput)}" />
          </div>
          <div class="p2-field">
            <label>حد تنبيه تغطية الحبوب (%)</label>
            <input type="number" min="5" max="95" id="p2-dc-pills" class="p2-input mono" value="${esc(dSet.minPillCoveragePct)}" />
          </div>
          <div class="p2-field">
            <label>حد تنبيه مخزون النفط (أيام)</label>
            <input type="number" min="0.5" max="30" step="0.5" id="p2-dc-oil" class="p2-input mono" value="${esc(dSet.minOilDays)}" />
          </div>
          <div class="p2-dc-checks">
            <label><input type="checkbox" id="p2-dc-chk-pills" ${dSet.notifyLowPills ? "checked" : ""} /> تنبيه نزول الحبوب</label>
            <label><input type="checkbox" id="p2-dc-chk-battles" ${dSet.notifyNewBattles ? "checked" : ""} /> تنبيه فتح معركة عراقية</label>
            <label><input type="checkbox" id="p2-dc-chk-oil" ${dSet.notifyLowOil ? "checked" : ""} /> تنبيه النفط &lt; 3 أيام</label>
            <label><input type="checkbox" id="p2-dc-chk-imm" ${dSet.notifyImmigration ? "checked" : ""} /> نشرة التحركات اليومية</label>
          </div>
        </div>

        <div class="p2-btn-row" style="margin-top:12px">
          <button type="button" class="btn-primary" id="p2-dc-save" ${p2.discord.saving ? "disabled" : ""}>${p2.discord.saving ? "جاري الحفظ..." : "💾 حفظ إعدادات ديسكورد"}</button>
          <button type="button" class="p2-btn-ghost" id="p2-dc-test" ${p2.discord.testing ? "disabled" : ""}>${p2.discord.testing ? "جاري الاختبار..." : "🧪 إرسال رسالة تجربة"}</button>
          <button type="button" class="p2-btn-ghost" id="p2-dc-run" ${p2.discord.running ? "disabled" : ""}>${p2.discord.running ? "جاري الفحص..." : "📣 فحص وإرسال التقرير الآن"}</button>
          ${dc.webhookConfigured && dc.webhookSource === "db" ? `<button type="button" class="p2-btn-ghost" id="p2-dc-clear" style="color:#f87171">🗑️ مسح الرابط</button>` : ""}
        </div>

        ${Array.isArray(dc.sentLog) && dc.sentLog.length ? `
          <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle)">
            <div style="font-size:0.78rem;font-weight:800;color:var(--text-muted);margin-bottom:6px">🕘 آخر الإشعارات المرسلة لديسكورد:</div>
            <div class="p1-soon-list" style="margin:0">
              ${dc.sentLog.slice(0, 8).map((l) => `<span class="p1-soon-pill"><strong>${esc(l.title)}</strong> <span class="muted">${timeAgo(l.sentAt)}</span></span>`).join("")}
            </div>
          </div>` : ""}
      </section>
    `;
      })()}`;

    // Conquest Pathfinder view
    const resKeys = Object.keys(pathfinder.resourceMeta || {});
    const napSet = new Set(
      String(p2.napCountries || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );
    let targets = p2.pfResource === "all" ? pathfinder.closestOverall : (pathfinder.byResource[p2.pfResource] || []);
    if (p2.napHideEnabled && p2.napDetourTargets && Array.isArray(p2.napDetourTargets)) {
      targets = p2.pfResource === "all"
        ? p2.napDetourTargets
        : p2.napDetourTargets.filter((t) => t.resource === p2.pfResource);
    } else if (p2.napHideEnabled && napSet.size) {
      targets = targets.filter((t) => {
        if (napSet.has(String(t.ownerCode || "").toLowerCase())) return false;
        return !(t.path || []).slice(1).some((h) => napSet.has(String(h.countryCode || "").toLowerCase()));
      });
    }
    if (p2.pfFilter === "clean") targets = targets.filter((t) => (t.friendlyBlockers || 0) === 0);
    if (p2.pfFilter === "hostile") targets = targets.filter((t) => t.ownerRelation === "enemy" || (t.hostileSteps || 0) > 0);

    const pfView = `
      <div class="p2-card p2-card-emerald">
        <div class="p2-section-head">
          <div class="p2-section-title">🧭 موارد العراق الاستراتيجية الحالية (${pathfinder.ownedResources.length})</div>
          <span class="p2-badge iraq">إجمالي المناطق العراقية: ${pathfinder.ownedCount}</span>
        </div>
        <div class="p1-chip-row">
          ${pathfinder.ownedResources.length
            ? pathfinder.ownedResources.map((r) => `<span class="p2-badge gold">${r.icon} ${esc(r.labelAr)} — ${esc(r.name)} (تطوير ${r.development})</span>`).join("")
            : `<span class="p2-note">لا يملك العراق موارد استراتيجية حالياً.</span>`}
        </div>
      </div>

      <section class="p2-card">
        <div class="p2-section-head">
          <div class="p2-section-title">🗺️ مخطّط التوسع لأقرب الموارد (Conquest Pathfinder — BFS على 742 منطقة)</div>
          <div class="p1-subtabs">
            <button type="button" class="p1-subtab ${p2.pfFilter === "all" ? "active" : ""}" data-p2-pffilter="all">الكل</button>
            <button type="button" class="p1-subtab ${p2.pfFilter === "clean" ? "active" : ""}" data-p2-pffilter="clean">بدون حلفاء بالطريق</button>
            <button type="button" class="p1-subtab ${p2.pfFilter === "hostile" ? "active" : ""}" data-p2-pffilter="hostile">أهداف حرب</button>
          </div>
        </div>
        <div class="p4-nap-bar">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:700">
            <input type="checkbox" id="p2-nap-toggle" ${p2.napHideEnabled ? "checked" : ""} />
            إخفاء دول الهدنة (NAP):
          </label>
          <input id="p2-nap-input" type="text" value="${esc(p2.napCountries)}" placeholder="ir,tr,sa" />
          <button type="button" class="p2-btn-ghost" id="p2-nap-detour">${p2.napDetourLoading ? "جاري الحساب..." : "🧭 حساب التفاف حول NAP"}</button>
          ${p2.napDetourTargets ? `<button type="button" class="p2-btn-ghost" id="p2-nap-reset">إلغاء الالتفاف</button>` : ""}
        </div>
        <div class="p1-chip-row">
          <button type="button" class="p1-chip ${p2.pfResource === "all" ? "active" : ""}" data-p2-pfres="all">الأقرب عموماً</button>
          ${resKeys.map((k) => `<button type="button" class="p1-chip ${p2.pfResource === k ? "active" : ""}" data-p2-pfres="${k}">${pathfinder.resourceMeta[k].icon} ${esc(pathfinder.resourceMeta[k].labelAr)}</button>`).join("")}
        </div>

        ${targets.length ? targets.map((t) => `
          <div class="p2-path-card">
            <div class="p2-path-top">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:1rem">${t.icon} ${esc(t.labelAr)} — ${esc(t.name)}</strong>
                <span class="p2-badge gold">${t.hops} ${t.hops === 1 ? "قفزة (مباشر!)" : "قفزات"}</span>
                ${relLabel(t.ownerRelation)}
                ${t.totalBunkers ? `<span class="p2-badge enemy">مخابئ بالطريق: Lv.${t.totalBunkers}</span>` : `<span class="p2-badge iraq">بدون مخابئ</span>`}
                ${t.friendlyBlockers ? `<span class="p2-badge pasta">يمر عبر ${t.friendlyBlockers} حليف</span>` : ""}
              </div>
              <div class="p2-btn-row">
                <button type="button" class="p2-btn-ghost" data-p2-copy-path="${esc(t._id)}">📋 نسخ خطة</button>
                <button type="button" class="p2-btn-ghost" data-p2-vs-country="${esc(t.ownerCode)}">⚔️ قارن مع ${esc(countryArName(t.ownerCode, t.ownerName))}</button>
              </div>
            </div>
            <div class="p2-hop-chain">
              ${t.path.map((h, idx) => `
                ${idx > 0 ? `<span class="p2-hop-arrow">←</span>` : ""}
                <span class="p2-hop rel-${h.relation}">
                  <img src="${flagUrl(h.countryCode)}" alt="" class="flag-xs" />
                  <span>${esc(h.name)}</span>
                  ${h.bunkerLevel ? `<span class="mono" style="color:#fca5a5;font-size:0.7rem">B${h.bunkerLevel}</span>` : ""}
                </span>
              `).join("")}
            </div>
          </div>
        `).join("") : `<p class="p2-note">لا توجد مسارات مطابقة لهذا الفلتر حالياً.</p>`}
      </section>

      <section class="p2-card">
        <div class="p2-section-title" style="margin-bottom:10px">🚧 الحدود المباشرة للعراق (1 قفزة)</div>
        <div class="p2-table-scroll">
          <table class="p2-table">
            <thead><tr><th>المنطقة</th><th>الدولة المالكة</th><th>العلاقة</th><th>التطوير</th><th>المخبأ</th><th>مورد استراتيجي</th><th>إجراء</th></tr></thead>
            <tbody>
              ${(pathfinder.borderTargets || []).map((bt) => `
                <tr>
                  <td><strong>${esc(bt.name)}</strong></td>
                  <td><img src="${flagUrl(bt.ownerCode)}" class="flag-xs" alt="" /> ${esc(countryArName(bt.ownerCode, bt.ownerName))}</td>
                  <td>${relLabel(bt.relation)}</td>
                  <td class="mono">${fmt(bt.development)}</td>
                  <td class="mono">${bt.bunkerLevel ? `Lv.${bt.bunkerLevel}` : "—"}</td>
                  <td>${bt.resourceLabelAr ? `<span class="p2-badge gold">${esc(bt.resourceLabelAr)}</span>` : "—"}</td>
                  <td>${starBtn("region", bt._id, bt.name, countryArName(bt.ownerCode, bt.ownerName), bt.ownerCode)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;

    return `
      <div class="p1-toolbar">
        <div class="p1-subtabs">
          <button type="button" class="p1-subtab ${p2.strategySub === "burn" ? "active" : ""}" data-p2-ssub="burn">🛢️ استنزاف الورق والنفط</button>
          <button type="button" class="p1-subtab ${p2.strategySub === "pathfinder" ? "active" : ""}" data-p2-ssub="pathfinder">🧭 مخطّط التوسع الاستراتيجي</button>
        </div>
        <button type="button" class="p2-btn-ghost" data-p2-refresh="1">↻ تحديث البيانات</button>
      </div>
      ${p2.strategySub === "burn" ? burnView : pfView}
    `;
  }

  /* ---------- 3) ANALYTICS: HEATMAP, MIGRATION, WEALTH, HALL OF FAME, 14-DAY ---------- */
  function renderAnalytics() {
    if (!p2.intel && !p2.intelLoading && !p2.intelErr) fetchIntel(false);
    const guard = renderLoadingOrErr("التحليلات والخرائط وقاعة المشاهير");
    if (guard) return guard;
    if (!p2.intel) return "";

    let body = "";
    if (p2.analyticsSub === "heat") body = renderHeatmap();
    else if (p2.analyticsSub === "donorDmg") body = renderDonorVsDmg();
    else if (p2.analyticsSub === "migration") body = renderMigration();
    else if (p2.analyticsSub === "wealth") body = renderWealth();
    else if (p2.analyticsSub === "hof") body = renderHallOfFame();
    else body = renderHistory14();

    return `
      <div class="p1-toolbar">
        <div class="p1-subtabs">
          <button type="button" class="p1-subtab ${p2.analyticsSub === "heat" ? "active" : ""}" data-p2-asub="heat">🔥 خريطة المعارك</button>
          <button type="button" class="p1-subtab ${p2.analyticsSub === "donorDmg" ? "active" : ""}" data-p2-asub="donorDmg">📈 التبرعات vs الدامج</button>
          <button type="button" class="p1-subtab ${p2.analyticsSub === "migration" ? "active" : ""}" data-p2-asub="migration">✈️ السكان والهجرة</button>
          <button type="button" class="p1-subtab ${p2.analyticsSub === "wealth" ? "active" : ""}" data-p2-asub="wealth">💰 توزيع الثروة</button>
          <button type="button" class="p1-subtab ${p2.analyticsSub === "hof" ? "active" : ""}" data-p2-asub="hof">🏆 قاعة المشاهير</button>
          <button type="button" class="p1-subtab ${p2.analyticsSub === "history14" ? "active" : ""}" data-p2-asub="history14">📅 آخر 14 يوم</button>
        </div>
        <button type="button" class="p2-btn-ghost" data-p2-refresh="1">↻ تحديث</button>
      </div>
      ${body}
    `;
  }

  function renderHeatmap() {
    const hm = p2.intel.heatmap;
    let list = hm.liveBattles || [];
    if (p2.heatFilter === "iraq") list = list.filter((b) => b.isIraq);
    else if (p2.heatFilter === "pasta") list = list.filter((b) => b.isPasta);
    else if (p2.heatFilter === "bounty") list = list.filter((b) => b.totalBounty > 0);
    const maxDmg = Math.max(1, ...list.map((b) => b.totalDmg));
    const sel = (hm.liveBattles || []).find((b) => b._id === p2.selectedBattleId) || list[0] || null;

    return `
      <div class="p1-kpi-grid">
        <div class="p1-kpi crimson"><span class="p1-kpi-label">المعارك الحية</span><span class="p1-kpi-val mono">${fmt(hm.liveCount)}</span><span class="p1-kpi-sub">العراق: ${hm.iraqLiveCount} · P.A.S.T.A.: ${hm.pastaLiveCount}</span></div>
        <div class="p1-kpi gold"><span class="p1-kpi-label">إجمالي الضرر الحي</span><span class="p1-kpi-val mono">${fmtShort(hm.totalLiveDmg)}</span><span class="p1-kpi-sub">الضربات: ${fmt(hm.totalLiveHits)}</span></div>
        <div class="p1-kpi emerald"><span class="p1-kpi-label">مجموع البونتي المتاح</span><span class="p1-kpi-val mono">$${fmtShort(hm.totalLiveBounty)}</span><span class="p1-kpi-sub">موزّعة على المعارك النشطة</span></div>
      </div>

      <section class="p2-card">
        <div class="p2-section-head">
          <div class="p2-section-title">🔥 خريطة مربعات المعارك الحية (Battle Heatmap)</div>
          <div class="p1-chip-row" style="margin:0">
            <button type="button" class="p1-chip ${p2.heatFilter === "all" ? "active" : ""}" data-p2-hfilter="all">الكل (${hm.liveCount})</button>
            <button type="button" class="p1-chip ${p2.heatFilter === "iraq" ? "active" : ""}" data-p2-hfilter="iraq">🇮🇶 العراق (${hm.iraqLiveCount})</button>
            <button type="button" class="p1-chip ${p2.heatFilter === "pasta" ? "active" : ""}" data-p2-hfilter="pasta">P.A.S.T.A. (${hm.pastaLiveCount})</button>
            <button type="button" class="p1-chip ${p2.heatFilter === "bounty" ? "active" : ""}" data-p2-hfilter="bounty">💎 بونتي</button>
          </div>
        </div>
        ${list.length ? `
          <div class="p2-heatmap-grid">
            ${list.map((b) => {
              const ratio = b.totalDmg / maxDmg;
              const lvl = ratio >= 0.45 ? "level-hot" : ratio >= 0.12 ? "level-warm" : "level-cool";
              const span = ratio >= 0.35 || b.isIraq ? "span-2" : "";
              return `
                <div class="p2-heat-tile ${lvl} ${span} ${b.isIraq ? "is-iraq" : ""}" data-p2-battle="${esc(b._id)}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                    <span style="font-size:0.78rem;font-weight:800">${b.isIraq ? "🇮🇶 " : b.isPasta ? "🤝 " : ""}${esc(b.defender.regionName)}</span>
                    <span class="p2-badge ${b.totalBounty > 0 ? "gold" : ""}">R${b.currentRound}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;font-size:0.82rem;font-weight:700">
                    <img src="${flagUrl(b.attacker.code)}" class="flag-xs" alt="" />
                    <span>${esc(countryArName(b.attacker.code, b.attacker.name))}</span>
                    <span style="color:var(--gold-bright)">←</span>
                    <img src="${flagUrl(b.defender.code)}" class="flag-xs" alt="" />
                    <span>${esc(countryArName(b.defender.code, b.defender.name))}</span>
                  </div>
                  <div style="display:flex;justify-content:space-between;font-size:0.74rem;color:var(--text-muted)">
                    <span class="mono">${fmtShort(b.totalDmg)} dmg</span>
                    ${b.totalBounty > 0 ? `<span class="mono" style="color:var(--gold-bright)">$${fmtShort(b.totalBounty)}</span>` : `<span class="mono">${fmt(b.totalHits)} hits</span>`}
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        ` : `<p class="p2-note">لا توجد معارك مطابقة حالياً.</p>`}

        ${sel ? `
          <div class="p2-card p2-card-gold" style="margin:0">
            <div class="p2-section-head" style="margin-bottom:8px">
              <div class="p2-section-title">📍 تفاصيل الجبهة المختارة: ${esc(sel.defender.regionName)}</div>
              <div class="p2-btn-row">
                ${sel.strategicResource ? `<span class="p2-badge gold">مورد: ${esc(sel.strategicResource)}</span>` : ""}
                <button type="button" class="p2-btn-ghost" data-p2-vs-country="${esc(sel.attacker.code)}" data-p2-vs-b="${esc(sel.defender.code)}">⚔️ قارن الدولتين</button>
              </div>
            </div>
            <div class="p2-grid-2" style="margin:0">
              <div style="background:var(--bg-soft);padding:10px;border-radius:10px">
                <div><strong>المهاجم:</strong> <img src="${flagUrl(sel.attacker.code)}" class="flag-xs" /> ${esc(countryArName(sel.attacker.code, sel.attacker.name))} (${esc(sel.attacker.regionName)})</div>
                <div class="mono" style="margin-top:4px">الضرر: ${fmtShort(sel.attacker.damages)} · الضربات: ${fmt(sel.attacker.hits)} · الجولات: ${sel.attacker.wonRounds}</div>
                ${sel.attacker.moneyPool > 0 ? `<div class="mono" style="color:var(--gold-bright)">بونتي: $${fmt(sel.attacker.moneyPool)} (${sel.attacker.moneyPer1k}/1K)</div>` : ""}
              </div>
              <div style="background:var(--bg-soft);padding:10px;border-radius:10px">
                <div><strong>المدافع:</strong> <img src="${flagUrl(sel.defender.code)}" class="flag-xs" /> ${esc(countryArName(sel.defender.code, sel.defender.name))} (${esc(sel.defender.regionName)})</div>
                <div class="mono" style="margin-top:4px">الضرر: ${fmtShort(sel.defender.damages)} · الضربات: ${fmt(sel.defender.hits)} · الجولات: ${sel.defender.wonRounds}</div>
                ${sel.defender.moneyPool > 0 ? `<div class="mono" style="color:var(--gold-bright)">بونتي: $${fmt(sel.defender.moneyPool)} (${sel.defender.moneyPer1k}/1K)</div>` : ""}
              </div>
            </div>
          </div>
        ` : ""}
      </section>

      ${hm.recentIraqBattles?.length ? `
        <section class="p2-card">
          <div class="p2-section-title" style="margin-bottom:10px">🕓 آخر معارك العراق و P.A.S.T.A. المنتهية</div>
          <div class="p2-table-scroll">
            <table class="p2-table">
              <thead><tr><th>المنطقة</th><th>المهاجم</th><th>المدافع</th><th>إجمالي الضرر</th><th>الوقت</th></tr></thead>
              <tbody>
                ${hm.recentIraqBattles.map((b) => `
                  <tr>
                    <td>${b.isIraq ? "🇮🇶 " : ""}${esc(b.defender.regionName)}</td>
                    <td><img src="${flagUrl(b.attacker.code)}" class="flag-xs" /> ${esc(countryArName(b.attacker.code, b.attacker.name))}</td>
                    <td><img src="${flagUrl(b.defender.code)}" class="flag-xs" /> ${esc(countryArName(b.defender.code, b.defender.name))}</td>
                    <td class="mono">${fmtShort(b.totalDmg)}</td>
                    <td>${timeAgo(b.endedAt || b.createdAt)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </section>
      ` : ""}
    `;
  }

  function renderBarChart14(days, getter, colorCls = "", formatter = fmtShort) {
    const maxVal = Math.max(1, ...days.map(getter));
    return `
      <div class="p2-chart-bars">
        ${days.map((d) => {
          const v = getter(d);
          const h = Math.max(3, Math.round((v / maxVal) * 100));
          return `
            <div class="p2-bar-col" title="${esc(d.date)}: ${esc(formatter(v))}">
              <span class="p2-bar-val">${v > 0 ? esc(formatter(v)) : ""}</span>
              <div class="p2-bar-rect ${colorCls}" style="height:${h}%"></div>
              <span class="p2-bar-lbl">${esc(d.label)}</span>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderDonorVsDmg() {
    const dd = p2.intel?.donorDamage;
    if (!dd || !Array.isArray(dd.points) || !dd.points.length) {
      return `<section class="p2-card"><p class="p2-note">لا تتوفر بيانات كافية لرسم العلاقة بين التبرعات والدامج الأسبوعي حالياً — اضغط تحديث لإعادة الفحص.</p></section>`;
    }

    const qMeta = {
      champions: { label: "أبطال العطاء والقتال", color: "#34d399", badge: "iraq" },
      patrons: { label: "داعمون ماليون", color: "#f0c65f", badge: "gold" },
      fighters: { label: "مقاتلون بتبرع قليل/صفر", color: "#f87171", badge: "enemy" },
      rising: { label: "صاعدون / دعم مطلوب", color: "#7dd3fc", badge: "pasta" },
    };

    const corrLabel = (r) => {
      const a = Math.abs(r);
      const dir = r > 0.05 ? "طردي" : r < -0.05 ? "عكسي" : "شبه معدوم";
      if (a >= 0.65) return `${dir} قوي`;
      if (a >= 0.35) return `${dir} متوسط`;
      if (a >= 0.15) return `${dir} ضعيف`;
      return "ضعيف جداً / لا يوجد";
    };

    const filtered = p2.ddFilter === "all" ? dd.points : dd.points.filter((p) => p.quadrant === p2.ddFilter);
    const selected = dd.points.find((p) => p._id === p2.ddSelectedId) || filtered[0] || dd.points[0];

    // SVG scatter plot geometry (LTR numeric axes inside RTL layout)
    const W = 820, H = 370;
    const padL = 72, padR = 26, padT = 26, padB = 46;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const useLog = p2.ddScale === "log";

    const tx = (v) => useLog ? Math.log10(Math.max(0, Number(v || 0)) + 1) : Math.max(0, Number(v || 0));
    const ty = (v) => useLog ? Math.log10(Math.max(0, Number(v || 0)) + 1) : Math.max(0, Number(v || 0));

    const maxX = Math.max(1, ...dd.points.map((p) => tx(p.donation)));
    const maxY = Math.max(1, ...dd.points.map((p) => ty(p.weeklyDmg)));
    const sx = (v) => padL + (tx(v) / maxX) * innerW;
    const sy = (v) => padT + innerH - (ty(v) / maxY) * innerH;

    const medX = sx(Math.max(1, dd.medianDonation || 0));
    const medY = sy(Math.max(1, dd.medianWeeklyDmg || 0));

    const xTicks = useLog
      ? [0, 10, 100, 1000, 10000, 100000].filter((v) => tx(v) <= maxX * 1.02)
      : [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxX * f));
    const yTicks = useLog
      ? [0, 1000, 10000, 100000, 1000000, 10000000].filter((v) => ty(v) <= maxY * 1.02)
      : [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxY * f));

    // Simple OLS trend line on plotted scale
    const ptsT = dd.points.map((p) => ({ x: tx(p.donation), y: ty(p.weeklyDmg) }));
    const nT = ptsT.length;
    const mxT = ptsT.reduce((s, p) => s + p.x, 0) / nT;
    const myT = ptsT.reduce((s, p) => s + p.y, 0) / nT;
    let numT = 0, denT = 0;
    for (const p of ptsT) { numT += (p.x - mxT) * (p.y - myT); denT += (p.x - mxT) * (p.x - mxT); }
    const slope = denT > 0 ? numT / denT : 0;
    const intercept = myT - slope * mxT;
    const trendY1 = Math.max(0, Math.min(maxY, intercept));
    const trendY2 = Math.max(0, Math.min(maxY, intercept + slope * maxX));
    const svgLineY1 = padT + innerH - (trendY1 / maxY) * innerH;
    const svgLineY2 = padT + innerH - (trendY2 / maxY) * innerH;

    const avgDonPer1m = dd.totalWeeklyDmg > 0 ? (dd.totalDonations / (dd.totalWeeklyDmg / 1e6)) : 0;

    return `
      <div class="p1-kpi-grid">
        <div class="p1-kpi ${dd.pearsonAll >= 0.3 ? "emerald" : dd.pearsonAll <= -0.15 ? "crimson" : "gold"}">
          <span class="p1-kpi-label">معامل الارتباط (Pearson r)</span>
          <span class="p1-kpi-val mono">${dd.pearsonAll >= 0 ? "+" : ""}${dd.pearsonAll.toFixed(2)}</span>
          <span class="p1-kpi-sub">${corrLabel(dd.pearsonAll)} (المتبرعون فقط: ${dd.pearsonDonors >= 0 ? "+" : ""}${dd.pearsonDonors.toFixed(2)})</span>
        </div>
        <div class="p1-kpi emerald">
          <span class="p1-kpi-label">أبطال العطاء والقتال</span>
          <span class="p1-kpi-val mono">${dd.quadrants.champions}</span>
          <span class="p1-kpi-sub">تبرع ≥ $${fmtShort(dd.medianDonation)} ودامج ≥ ${fmtShort(dd.medianWeeklyDmg)}</span>
        </div>
        <div class="p1-kpi crimson">
          <span class="p1-kpi-label">مقاتلون بدون تبرع كافٍ</span>
          <span class="p1-kpi-val mono">${dd.quadrants.fighters}</span>
          <span class="p1-kpi-sub">نشطون قتالياً لكن تبرعهم أقل من الوسيط</span>
        </div>
        <div class="p1-kpi gold">
          <span class="p1-kpi-label">إجمالي العيّنة / نسبة الدعم</span>
          <span class="p1-kpi-val mono">$${fmtShort(dd.totalDonations)}</span>
          <span class="p1-kpi-sub">${dd.donorsCount} متبرع · $${avgDonPer1m.toFixed(2)} لكل 1M ضرر</span>
        </div>
      </div>

      <section class="p2-card p2-card-gold">
        <div class="p2-section-head">
          <div class="p2-section-title">📈 علاقة التبرعات بالدامج الأسبوعي (${dd.count} لاعب عراقي)</div>
          <div class="p2-btn-row">
            <div class="p1-subtabs">
              <button type="button" class="p1-subtab ${useLog ? "active" : ""}" data-p2-ddscale="log">لوغاريتمي (Log)</button>
              <button type="button" class="p1-subtab ${!useLog ? "active" : ""}" data-p2-ddscale="linear">خطي (Linear)</button>
            </div>
            <button type="button" class="p2-btn-ghost" id="p2-dd-copy">📋 نسخ التحليل لديسكورد</button>
          </div>
        </div>

        <div class="p1-chip-row">
          <button type="button" class="p1-chip ${p2.ddFilter === "all" ? "active" : ""}" data-p2-ddfilter="all">الكل (${dd.count})</button>
          <button type="button" class="p1-chip ${p2.ddFilter === "champions" ? "active" : ""}" data-p2-ddfilter="champions">🟢 أبطال (${dd.quadrants.champions})</button>
          <button type="button" class="p1-chip ${p2.ddFilter === "patrons" ? "active" : ""}" data-p2-ddfilter="patrons">🟡 داعمون (${dd.quadrants.patrons})</button>
          <button type="button" class="p1-chip ${p2.ddFilter === "fighters" ? "active" : ""}" data-p2-ddfilter="fighters">🔴 مقاتلون بدون تبرع كافٍ (${dd.quadrants.fighters})</button>
          <button type="button" class="p1-chip ${p2.ddFilter === "rising" ? "active" : ""}" data-p2-ddfilter="rising">🔵 صاعدون (${dd.quadrants.rising})</button>
        </div>

        <div class="p2-scatter-wrap" dir="ltr">
          <svg viewBox="0 0 ${W} ${H}" class="p2-scatter-svg" role="img" aria-label="التبرعات مقابل الدامج الأسبوعي">
            <!-- Quadrant backgrounds -->
            <rect x="${medX}" y="${padT}" width="${Math.max(0, W - padR - medX)}" height="${Math.max(0, medY - padT)}" fill="rgba(52,211,153,0.06)" />
            <rect x="${padL}" y="${padT}" width="${Math.max(0, medX - padL)}" height="${Math.max(0, medY - padT)}" fill="rgba(248,113,113,0.05)" />
            <rect x="${medX}" y="${medY}" width="${Math.max(0, W - padR - medX)}" height="${Math.max(0, padT + innerH - medY)}" fill="rgba(240,198,95,0.05)" />

            <!-- Grid lines & ticks -->
            ${yTicks.map((t) => {
              const py = sy(t);
              return `<g>
                <line x1="${padL}" y1="${py}" x2="${W - padR}" y2="${py}" stroke="rgba(158,181,170,0.14)" stroke-width="1" />
                <text x="${padL - 8}" y="${py + 4}" text-anchor="end" fill="#9eb5aa" font-size="11" font-family="IBM Plex Mono, monospace">${fmtShort(t)}</text>
              </g>`;
            }).join("")}
            ${xTicks.map((t) => {
              const px = sx(t);
              return `<g>
                <line x1="${px}" y1="${padT}" x2="${px}" y2="${padT + innerH}" stroke="rgba(158,181,170,0.12)" stroke-width="1" />
                <text x="${px}" y="${padT + innerH + 18}" text-anchor="middle" fill="#9eb5aa" font-size="11" font-family="IBM Plex Mono, monospace">$${fmtShort(t)}</text>
              </g>`;
            }).join("")}

            <!-- Axes -->
            <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + innerH}" stroke="rgba(158,181,170,0.45)" stroke-width="1.2" />
            <line x1="${padL}" y1="${padT + innerH}" x2="${W - padR}" y2="${padT + innerH}" stroke="rgba(158,181,170,0.45)" stroke-width="1.2" />

            <!-- Median dividers -->
            <line x1="${medX}" y1="${padT}" x2="${medX}" y2="${padT + innerH}" stroke="rgba(240,198,95,0.45)" stroke-dasharray="5 5" stroke-width="1.2" />
            <line x1="${padL}" y1="${medY}" x2="${W - padR}" y2="${medY}" stroke="rgba(240,198,95,0.45)" stroke-dasharray="5 5" stroke-width="1.2" />

            <!-- Trend line -->
            <line x1="${padL}" y1="${svgLineY1}" x2="${W - padR}" y2="${svgLineY2}" stroke="rgba(56,189,248,0.65)" stroke-dasharray="6 4" stroke-width="1.8" />

            <!-- Quadrant corner hints -->
            <text x="${W - padR - 8}" y="${padT + 16}" text-anchor="end" fill="#34d399" font-size="11" font-weight="700" font-family="Cairo, sans-serif">أبطال العطاء والقتال</text>
            <text x="${padL + 8}" y="${padT + 16}" text-anchor="start" fill="#f87171" font-size="11" font-weight="700" font-family="Cairo, sans-serif">مقاتلون بتبرع قليل</text>
            <text x="${W - padR - 8}" y="${padT + innerH - 8}" text-anchor="end" fill="#f0c65f" font-size="11" font-weight="700" font-family="Cairo, sans-serif">داعمون ماليون</text>

            <!-- Axis titles -->
            <text x="${padL + innerW / 2}" y="${H - 8}" text-anchor="middle" fill="#cbd5e1" font-size="12" font-weight="700" font-family="Cairo, sans-serif">إجمالي التبرعات ($) ${useLog ? "— مقياس لوغاريتمي" : "— مقياس خطي"}</text>
            <text x="16" y="${padT + innerH / 2}" transform="rotate(-90 16 ${padT + innerH / 2})" text-anchor="middle" fill="#cbd5e1" font-size="12" font-weight="700" font-family="Cairo, sans-serif">الدامج الأسبوعي</text>

            <!-- Data points -->
            ${filtered.map((pt) => {
              const cx = sx(pt.donation);
              const cy = sy(pt.weeklyDmg);
              const isSel = selected && selected._id === pt._id;
              const col = qMeta[pt.quadrant]?.color || "#7dd3fc";
              const r = isSel ? 9 : pt.donation > 0 ? 6 : 4.6;
              return `<circle class="p2-scatter-dot ${isSel ? "selected" : ""}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${col}" fill-opacity="${isSel ? "1" : "0.82"}" stroke="${isSel ? "#ffffff" : "#07140f"}" stroke-width="${isSel ? "2.4" : "1"}" data-p2-ddpt="${esc(pt._id)}"><title>${esc(pt.username)} | تبرع: $${fmt(pt.donation)} | دامج أسبوعي: ${fmtShort(pt.weeklyDmg)}</title></circle>`;
            }).join("")}
          </svg>
        </div>

        ${selected ? `
          <div class="p2-dd-inspector">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              ${p2.helpers.avatarHtml(selected, "avatar-md", true)}
              <div>
                <div style="font-weight:900;font-size:1rem">${esc(selected.username)} <span class="p2-badge ${qMeta[selected.quadrant]?.badge || ""}">${esc(qMeta[selected.quadrant]?.label || "")}</span></div>
                <div class="mono" style="font-size:0.8rem;color:var(--text-muted);margin-top:3px">Lv.${selected.level || "—"} · تبرع: <strong style="color:var(--gold-bright)">$${fmt(selected.donation)}</strong> · دامج الأسبوع: <strong style="color:#34d399">${fmtShort(selected.weeklyDmg)}</strong> ${selected.donPer1mDmg !== null ? `· $${selected.donPer1mDmg}/1M` : ""}</div>
              </div>
            </div>
            <div class="p2-btn-row">
              ${starBtn("player", selected._id, selected.username, `تبرع $${fmtShort(selected.donation)} · دامج ${fmtShort(selected.weeklyDmg)}`, "iq")}
              <button type="button" class="p2-btn-ghost" data-p2-vs-player="${esc(selected.username)}">⚔️ VS</button>
              <button type="button" class="p2-btn-ghost" data-p2-card-id="${esc(selected._id)}" data-p2-card-cat="donorDmg">🖼 PNG</button>
            </div>
          </div>
        ` : ""}
      </section>

      <section class="p2-card">
        <div class="p2-section-title" style="margin-bottom:10px">📋 جدول المقارنة (${filtered.length} لاعب — مرتّب حسب الأهمية)</div>
        <div class="p2-table-scroll">
          <table class="p2-table">
            <thead><tr><th>اللاعب</th><th>الفئة</th><th>التبرعات ($)</th><th>دامج الأسبوع</th><th>$ / 1M ضرر</th><th>إجراءات</th></tr></thead>
            <tbody>
              ${filtered.slice(0, 60).map((pt) => `
                <tr class="${selected && selected._id === pt._id ? "p2-row-active" : ""}" style="cursor:pointer" data-p2-ddpt="${esc(pt._id)}">
                  <td>${p2.helpers.avatarHtml(pt, "avatar-xs", true)} <strong>${esc(pt.username)}</strong></td>
                  <td><span class="p2-badge ${qMeta[pt.quadrant]?.badge || ""}">${esc(qMeta[pt.quadrant]?.label || "")}</span></td>
                  <td class="mono gold-text">$${fmt(pt.donation)}</td>
                  <td class="mono emerald-text">${fmtShort(pt.weeklyDmg)}</td>
                  <td class="mono">${pt.donPer1mDmg !== null ? "$" + pt.donPer1mDmg : "—"}</td>
                  <td><button type="button" class="p2-btn-ghost" data-p2-vs-player="${esc(pt.username)}">VS</button></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderMigration() {
    if (!p2.migrationImm && !p2.migrationImmLoading) {
      setTimeout(() => fetchP2Immigration(), 0);
    }
    const m = p2.intel.migration;
    const imm = p2.migrationImm;
    const isum = imm?.summary || null;

    return `
      <div class="p2-section-head">
        <p class="p2-note" style="margin:0;flex:1">ℹ️ ${esc(m.sourceNote)}</p>
        <button type="button" class="btn-primary" id="p2-open-imm-tab">✈️ فتح تبويب التحركات والتجنيد + إشعار ديسكورد</button>
      </div>
      <div class="p1-kpi-grid">
        <div class="p1-kpi emerald"><span class="p1-kpi-label">إجمالي السكان</span><span class="p1-kpi-val mono">${fmt(m.totalPopulation)}</span><span class="p1-kpi-sub">الترتيب العالمي للنشطين: #${m.activePopRank || "—"}</span></div>
        <div class="p1-kpi gold"><span class="p1-kpi-label">المواطنون النشطون</span><span class="p1-kpi-val mono">${fmt(m.activePopulation)}</span><span class="p1-kpi-sub">نسبة النشاط: ${m.activeRatio}%</span></div>
        <div class="p1-kpi cyan"><span class="p1-kpi-label">منضمون جدد (24س / 7ي)</span><span class="p1-kpi-val mono">${fmt(isum ? isum.joined24h : m.joins24h)} / ${fmt(isum ? isum.joined7d : m.joins7d)}</span><span class="p1-kpi-sub">آخر 14 يوم: ${fmt(isum ? isum.joined14d : m.joins14d)}</span></div>
        <div class="p1-kpi crimson"><span class="p1-kpi-label">مغادرون وتغيير جنسية</span><span class="p1-kpi-val mono">${isum ? fmt(isum.departedTotal) : "…"}</span><span class="p1-kpi-sub">${isum ? `وافدون بدون MU: ${fmt(isum.unrecruitedArrivals)}` : "جاري المسح الحي..."}</span></div>
      </div>

      ${imm ? `
        <div class="p2-grid-2">
          <section class="p2-card" style="margin:0">
            <div class="p2-section-title" style="margin-bottom:8px">🟢 أحدث المنضمين والمهاجرين للعراق (${(imm.joined || []).length})</div>
            <div class="p2-table-scroll">
              <table class="p2-table">
                <thead><tr><th>اللاعب</th><th>التصنيف</th><th>المستوى</th><th>الوحدة</th></tr></thead>
                <tbody>
                  ${(imm.joined || []).slice(0, 12).map((j) => `
                    <tr>
                      <td><strong>${esc(j.username)}</strong></td>
                      <td><span class="p2-badge ${j.isTransfer ? "pasta" : "iraq"}">${esc(j.movementKind)}</span></td>
                      <td class="mono">L${j.level}</td>
                      <td>${j.muName ? esc(j.muName) : `<span class="p2-badge gold">بدون MU</span>`}</td>
                    </tr>
                  `).join("") || `<tr><td colspan="4" class="muted">لا توجد حركات انضمام حديثة.</td></tr>`}
                </tbody>
              </table>
            </div>
          </section>
          <section class="p2-card" style="margin:0">
            <div class="p2-section-title" style="margin-bottom:8px">🔴 أحدث المغادرين ودول وجهتهم (${(imm.departed || []).length})</div>
            <div class="p2-table-scroll">
              <table class="p2-table">
                <thead><tr><th>اللاعب</th><th>الدولة الجديدة</th><th>المستوى</th><th>الضرر الأسبوعي</th></tr></thead>
                <tbody>
                  ${(imm.departed || []).slice(0, 12).map((d) => `
                    <tr>
                      <td><strong>${esc(d.username)}</strong></td>
                      <td>${d.newCountryCode ? `<img src="${flagUrl(d.newCountryCode)}" class="flag-xs" /> ` : ""}<span class="crimson-text">${esc(d.newCountryName)}</span></td>
                      <td class="mono">L${d.level}</td>
                      <td class="mono gold-text">${fmtShort(d.weeklyDmg)}</td>
                    </tr>
                  `).join("") || `<tr><td colspan="4" class="muted">لا توجد مغادرات مرصودة ✅</td></tr>`}
                </tbody>
              </table>
            </div>
          </section>
        </div>` : ""}

      <section class="p2-card" style="margin-top:14px">
        <div class="p2-section-title" style="margin-bottom:10px">📈 تدفق المواطنين الجدد اليومي (آخر 14 يوم)</div>
        ${renderBarChart14(m.dailyArrivals, (d) => d.count, "cyan", fmt)}
      </section>

      <section class="p2-card">
        <div class="p2-section-title" style="margin-bottom:10px">🤝 مقارنة السكان النشطين داخل تحالف P.A.S.T.A.</div>
        <div class="p2-table-scroll">
          <table class="p2-table">
            <thead><tr><th>الدولة</th><th>السكان</th><th>النشطون</th><th>نسبة النشاط</th><th>الترتيب العالمي</th><th>مقارنة</th></tr></thead>
            <tbody>
              ${(m.pastaPopCompare || []).map((c) => `
                <tr>
                  <td><img src="${flagUrl(c.code)}" class="flag-xs" /> <strong>${esc(countryArName(c.code, c.name))}</strong> ${c.isIraq ? `<span class="p2-badge iraq">${esc(getCountry().nameAr)}</span>` : ""}</td>
                  <td class="mono">${fmt(c.population)}</td>
                  <td class="mono">${fmt(c.activePop)}</td>
                  <td class="mono">${c.activeRatio}%</td>
                  <td class="mono">#${c.activePopRank || "—"}</td>
                  <td>${c.isIraq ? "—" : `<button type="button" class="p2-btn-ghost" data-p2-vs-country="${esc(c.code)}">⚔️ قارن</button>`}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderWealth() {
    const w = p2.intel.wealth;
    const maxCount = Math.max(1, ...(w.brackets || []).map((b) => b.count));
    const selBracket = w.brackets?.find((b) => b.id === p2.wealthBracketId) || null;
    return `
      <div class="p1-kpi-grid">
        <div class="p1-kpi gold"><span class="p1-kpi-label">ثروة العراق الكلية</span><span class="p1-kpi-val mono">$${fmtShort(w.countryWealthTotal)}</span><span class="p1-kpi-sub">العيّنة المحلّلة: ${w.sampledCount} لاعب</span></div>
        <div class="p1-kpi emerald"><span class="p1-kpi-label">المتوسط / الوسيط</span><span class="p1-kpi-val mono">$${fmtShort(w.meanWealth)}</span><span class="p1-kpi-sub">الوسيط: $${fmtShort(w.medianWealth)}</span></div>
        <div class="p1-kpi crimson"><span class="p1-kpi-label">حصة أعلى 10%</span><span class="p1-kpi-val mono">${w.top10SharePct}%</span><span class="p1-kpi-sub">مؤشر التركز (Gini): ${w.gini}</span></div>
      </div>

      <section class="p2-card">
        <div class="p2-section-title" style="margin-bottom:10px">📊 توزيع الثروة بين اللاعبين العراقيين (اضغط على شريحة لعرض اللاعبين)</div>
        <div class="p2-wealth-hist">
          ${(w.brackets || []).map((br) => {
            const h = Math.max(4, Math.round((br.count / maxCount) * 86));
            return `
              <div class="p2-wealth-col ${p2.wealthBracketId === br.id ? "active" : ""}" data-p2-wbracket="${esc(br.id)}">
                <div class="mono" style="font-weight:800;font-size:0.86rem">${br.count}</div>
                <div class="p2-wealth-bar-box"><div class="p2-wealth-bar" style="height:${h}px"></div></div>
                <div style="font-size:0.78rem;font-weight:800">${esc(br.label)}</div>
                <div class="mono" style="font-size:0.7rem;color:var(--text-muted)">${br.pct}%</div>
              </div>
            `;
          }).join("")}
        </div>
        ${selBracket ? `
          <div class="p2-note" style="margin-top:8px">
            <strong>لاعبو شريحة ${esc(selBracket.label)} (${selBracket.count}):</strong>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
              ${selBracket.samplePlayers.map((p) => `<span class="p2-badge gold">${esc(p.username)} · $${fmtShort(p.wealth)}</span>`).join("") || "—"}
            </div>
          </div>
        ` : ""}
      </section>

      <section class="p2-card">
        <div class="p2-section-title" style="margin-bottom:10px">👑 أغنى 10 لاعبين في العيّنة العراقية</div>
        <div class="p2-table-scroll">
          <table class="p2-table">
            <thead><tr><th>#</th><th>اللاعب</th><th>المستوى</th><th>الثروة</th><th>الضرر الكلي</th><th>إجراءات</th></tr></thead>
            <tbody>
              ${(w.richest || []).map((p, i) => `
                <tr>
                  <td class="mono">${i + 1}</td>
                  <td>${p2.helpers.avatarHtml(p, "avatar-sm", true)} <strong>${esc(p.username)}</strong></td>
                  <td class="mono">Lv.${p.level}</td>
                  <td class="mono gold-text">$${fmt(p.wealth)}</td>
                  <td class="mono">${fmtShort(p.totalDmg)}</td>
                  <td>
                    <div class="p2-btn-row">
                      ${starBtn("player", p._id, p.username, `Lv.${p.level} · $${fmtShort(p.wealth)}`, "iq")}
                      <button type="button" class="p2-btn-ghost" data-p2-vs-player="${esc(p.username)}">VS</button>
                      <button type="button" class="p2-btn-ghost" data-p2-card-id="${esc(p._id)}" data-p2-card-cat="wealth">PNG</button>
                    </div>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderHallOfFame() {
    const hof = p2.intel.hallOfFame || {};
    const cats = [
      { id: "totalDmg", label: "الضرر الكلي", fmt: fmtShort, suffix: "dmg" },
      { id: "weeklyDmg", label: "ضرر الأسبوع", fmt: fmtShort, suffix: "dmg" },
      { id: "wealth", label: "الثروة", fmt: (v) => "$" + fmtShort(v), suffix: "" },
      { id: "level", label: "المستوى", fmt: (v) => "Lv." + fmt(v), suffix: "" },
      { id: "donors", label: "كبار المتبرعين", fmt: (v) => "$" + fmtShort(v), suffix: "" },
      { id: "bounty", label: "البونتي", fmt: (v) => "$" + fmtShort(v), suffix: "" },
      { id: "casesOpened", label: "الصناديق المفتوحة", fmt: fmt, suffix: "صندوق" },
    ];
    const activeCat = cats.find((c) => c.id === p2.hofCat) || cats[0];
    const list = hof[activeCat.id] || [];
    const top3 = list.slice(0, 3);
    const medals = ["🥇", "🥈", "🥉"];

    return `
      <section class="p2-card p2-card-gold">
        <div class="p2-section-head">
          <div class="p2-section-title">🏆 قاعة مشاهير العراق (Hall of Fame)</div>
        </div>
        <div class="p1-chip-row">
          ${cats.map((c) => `<button type="button" class="p1-chip ${p2.hofCat === c.id ? "active" : ""}" data-p2-hofcat="${c.id}">${esc(c.label)}</button>`).join("")}
        </div>
        ${list.length ? `
          <div class="p2-podium">
            ${top3.map((p, i) => `
              <div class="p2-podium-card rank-${i + 1}">
                <div class="p2-medal">${medals[i]}</div>
                ${p2.helpers.avatarHtml(p, i === 0 ? "avatar-lg" : "avatar-md", true)}
                <div style="font-weight:900;font-size:${i === 0 ? "1.08rem" : "0.95rem"}">${esc(p.username)}</div>
                <div class="mono gold-text" style="font-weight:800;font-size:0.95rem">${esc(activeCat.fmt(p.value))} ${esc(activeCat.suffix)}</div>
                <div class="p2-btn-row" style="justify-content:center;margin-top:4px">
                  ${starBtn("player", p._id, p.username, activeCat.label, "iq")}
                  <button type="button" class="p2-btn-ghost" data-p2-vs-player="${esc(p.username)}">VS</button>
                  <button type="button" class="p2-btn-ghost" data-p2-card-id="${esc(p._id)}" data-p2-card-cat="${esc(activeCat.id)}">PNG</button>
                </div>
              </div>
            `).join("")}
          </div>

          <div class="p2-table-scroll">
            <table class="p2-table">
              <thead><tr><th>الترتيب</th><th>اللاعب</th><th>المستوى</th><th>${esc(activeCat.label)}</th><th>إجراءات</th></tr></thead>
              <tbody>
                ${list.map((p, i) => `
                  <tr>
                    <td class="mono">${i < 3 ? medals[i] : "#" + (i + 1)}</td>
                    <td>${p2.helpers.avatarHtml(p, "avatar-sm", true)} <strong>${esc(p.username)}</strong></td>
                    <td class="mono">Lv.${p.level || "—"}</td>
                    <td class="mono gold-text"><strong>${esc(activeCat.fmt(p.value))}</strong> ${esc(activeCat.suffix)}</td>
                    <td>
                      <div class="p2-btn-row">
                        ${starBtn("player", p._id, p.username, activeCat.label, "iq")}
                        <button type="button" class="p2-btn-ghost" data-p2-vs-player="${esc(p.username)}">VS</button>
                        <button type="button" class="p2-btn-ghost" data-p2-card-id="${esc(p._id)}" data-p2-card-cat="${esc(activeCat.id)}">PNG</button>
                      </div>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<p class="p2-note">لا تتوفر بيانات لهذه الفئة حالياً (فئة الصناديق تتطلب تحميل بيانات حيّة من تبويب الجاهزية أولاً).</p>`}
      </section>
    `;
  }

  function renderHistory14() {
    const h = p2.intel.history14d;
    const days = h.days || [];
    const evTypeMap = {
      battleOpened: "⚔️ معركة بدأت",
      battleEnded: "🏁 معركة انتهت",
      countryMoneyTransfer: "💸 تحويل مالي",
      defensivePactFormed: "🤝 ميثاق دفاع",
      defensivePactBroken: "💔 إلغاء ميثاق",
      warDeclared: "🔥 إعلان حرب",
      peaceMade: "🕊️ سلام",
      allianceMemberJoined: "🏴 انضمام للتحالف",
    };

    const metricCfg = {
      battles: { lbl: "المعارك المفتوحة", fn: (d) => d.battlesOpened, cls: "crimson", fmt: fmt },
      transfers: { lbl: "حجم التحويلات ($)", fn: (d) => d.transferVolume, cls: "gold", fmt: (v) => "$" + fmtShort(v) },
      donations: { lbl: "التبرعات ($)", fn: (d) => d.donationsAmount, cls: "", fmt: (v) => "$" + fmtShort(v) },
      citizens: { lbl: "المواطنون الجدد", fn: (d) => d.newCitizens, cls: "cyan", fmt: fmt },
    }[p2.h14Metric];

    let events = h.recentEvents || [];
    if (p2.h14EventFilter !== "all") events = events.filter((e) => e.type === p2.h14EventFilter);

    return `
      <div class="p1-kpi-grid">
        <div class="p1-kpi crimson"><span class="p1-kpi-label">معارك مفتوحة / منتهية</span><span class="p1-kpi-val mono">${h.totals.battlesOpened} / ${h.totals.battlesEnded}</span><span class="p1-kpi-sub">آخر 14 يوم</span></div>
        <div class="p1-kpi gold"><span class="p1-kpi-label">تحويلات واردة / صادرة</span><span class="p1-kpi-val mono">$${fmtShort(h.totals.transfersIn)}</span><span class="p1-kpi-sub">صادرة: $${fmtShort(h.totals.transfersOut)}</span></div>
        <div class="p1-kpi emerald"><span class="p1-kpi-label">تبرعات مسجّلة (14 يوم)</span><span class="p1-kpi-val mono">$${fmtShort(h.totals.donationsAmount)}</span><span class="p1-kpi-sub">حسب أحدث تحديث للسجل</span></div>
        <div class="p1-kpi cyan"><span class="p1-kpi-label">مواطنون جدد (14 يوم)</span><span class="p1-kpi-val mono">${fmt(h.totals.newCitizens)}</span><span class="p1-kpi-sub">أحداث مفحوصة: ${h.eventsCount}</span></div>
      </div>

      <section class="p2-card">
        <div class="p2-section-head">
          <div class="p2-section-title">📅 منحنى النشاط لآخر 14 يوم — ${esc(metricCfg.lbl)}</div>
          <div class="p1-chip-row" style="margin:0">
            <button type="button" class="p1-chip ${p2.h14Metric === "battles" ? "active" : ""}" data-p2-h14m="battles">المعارك</button>
            <button type="button" class="p1-chip ${p2.h14Metric === "transfers" ? "active" : ""}" data-p2-h14m="transfers">التحويلات</button>
            <button type="button" class="p1-chip ${p2.h14Metric === "donations" ? "active" : ""}" data-p2-h14m="donations">التبرعات</button>
            <button type="button" class="p1-chip ${p2.h14Metric === "citizens" ? "active" : ""}" data-p2-h14m="citizens">المواطنون</button>
          </div>
        </div>
        ${renderBarChart14(days, metricCfg.fn, metricCfg.cls, metricCfg.fmt)}
      </section>

      <section class="p2-card">
        <div class="p2-section-title" style="margin-bottom:10px">📊 جدول آخر 14 يوم التفصيلي</div>
        <div class="p2-table-scroll">
          <table class="p2-table">
            <thead><tr><th>التاريخ</th><th>معارك بدأت</th><th>معارك انتهت</th><th>وارد ($)</th><th>صادر ($)</th><th>تبرعات ($)</th><th>مواطنون جدد</th></tr></thead>
            <tbody>
              ${[...days].reverse().map((d) => `
                <tr>
                  <td class="mono">${esc(d.date)}</td>
                  <td class="mono">${d.battlesOpened}</td>
                  <td class="mono">${d.battlesEnded}</td>
                  <td class="mono emerald-text">${d.transfersIn ? "$" + fmt(d.transfersIn) : "—"}</td>
                  <td class="mono crimson-text">${d.transfersOut ? "$" + fmt(d.transfersOut) : "—"}</td>
                  <td class="mono gold-text">${d.donationsAmount ? "$" + fmt(d.donationsAmount) : "—"}</td>
                  <td class="mono">${d.newCitizens || "—"}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>

      <section class="p2-card">
        <div class="p2-section-head">
          <div class="p2-section-title">📰 سجل أحداث العراق الحية (${events.length})</div>
          <select class="p2-select" id="p2-ev-filter" style="width:auto">
            <option value="all" ${p2.h14EventFilter === "all" ? "selected" : ""}>جميع الأحداث</option>
            <option value="battleOpened" ${p2.h14EventFilter === "battleOpened" ? "selected" : ""}>معارك بدأت</option>
            <option value="battleEnded" ${p2.h14EventFilter === "battleEnded" ? "selected" : ""}>معارك انتهت</option>
            <option value="countryMoneyTransfer" ${p2.h14EventFilter === "countryMoneyTransfer" ? "selected" : ""}>تحويلات مالية</option>
            <option value="defensivePactFormed" ${p2.h14EventFilter === "defensivePactFormed" ? "selected" : ""}>مواثيق دفاع</option>
            <option value="warDeclared" ${p2.h14EventFilter === "warDeclared" ? "selected" : ""}>إعلان حرب</option>
          </select>
        </div>
        <div class="p2-table-scroll">
          <table class="p2-table">
            <thead><tr><th>النوع</th><th>الطرف الآخر</th><th>القيمة</th><th>الوقت</th></tr></thead>
            <tbody>
              ${events.slice(0, 40).map((ev) => `
                <tr>
                  <td>${esc(evTypeMap[ev.type] || ev.type)}</td>
                  <td>${ev.otherCode ? `<img src="${flagUrl(ev.otherCode)}" class="flag-xs" /> ${esc(countryArName(ev.otherCode, ev.otherName))}` : "—"}</td>
                  <td class="mono">${ev.money ? "$" + fmt(ev.money) : ev.wonByName ? `فاز: ${esc(countryArName(ev.wonByCode, ev.wonByName))}` : "—"}</td>
                  <td>${timeAgo(ev.createdAt)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  /* ===================== CTRL+K QUICK SEARCH & WATCHLIST ===================== */
  function buildCmdResults(q) {
    const low = String(q || "").trim().toLowerCase();
    const groups = [];
    const appData = p2.helpers.getAppData?.();

    const tabs = [
      { label: "الرئيسية", sub: "نظرة عامة", action: () => p2.helpers.switchTab("overview") },
      { label: "المتبرعون", sub: "داعمو العراق", action: () => p2.helpers.switchTab("donors") },
      { label: "اللاعبون", sub: "قائمة اللاعبين", action: () => p2.helpers.switchTab("players") },
      { label: "الجاهزية والوحدات", sub: "الحبوب والـ MU", action: () => p2.helpers.switchTab("readiness") },
      { label: "منحنيات 7 / 30 يوم", sub: "الحبوب وإيرادات الخزينة يومياً", action: () => { window.Phase1?.openTrends?.(); p2.helpers.switchTab("readiness"); } },
      { label: "التحركات والتجنيد", sub: "رصد المنضمين والمغادرين ودولهم", action: () => { window.Phase1?.openImmigration?.(); p2.helpers.switchTab("readiness"); } },
      { label: "رادار اللوت", sub: "أسهل لوت وبونتي", action: () => p2.helpers.switchTab("radar") },
      { label: "صائد الباونتي والعتاد السهل + ديسكورد", sub: "رصد الباونتي والعتاد البنفسجي والذهبي وتنبيهات ديسكورد", action: () => { window.Phase1?.openRadarHunters?.(); p2.helpers.switchTab("radar"); } },
      { label: "مدقق الجدد", sub: "فحص الأخطاء وغير المتبرعين", action: () => p2.helpers.switchTab("newcomers") },
      { label: "المواجهات (VS)", sub: "مقارنة مع صورة PNG", action: () => p2.helpers.switchTab("versus") },
      { label: "مقارنة العتاد والقدرات", sub: "مقارنة السلاح والمهارات والثروة للاعبين", action: () => { window.Phase2?.openVersusGear?.(); p2.helpers.switchTab("versus"); } },
      { label: "صيانة النفط + إشعارات ديسكورد", sub: "حاسبة النفط والـ Webhook التلقائي", action: () => { p2.strategySub = "burn"; p2.helpers.switchTab("strategy"); } },
      { label: "التوسع والموارد", sub: "الورق والنفط + Pathfinder + NAP", action: () => p2.helpers.switchTab("strategy") },
      { label: "التحليلات والمشاهير", sub: "Heatmap / هجرة / ثروة / 14 يوم", action: () => p2.helpers.switchTab("analytics") },
      { label: "المحاكي والاقتصاد", sub: "محاكي قتال 8h/24h + G/PP", action: () => p2.helpers.switchTab("sim") },
      { label: "حاسبة ربح المعركة الحية", sub: "حاسبة الدمج والباونتي والذخيرة", action: () => { window.Phase3?.openSimSub?.("profit"); p2.helpers.switchTab("sim"); } },
      { label: "حاسبة الاستنزاف (AFK)", sub: "ساعة 24h للصحة والأكل قبل الخروج", action: () => { window.Phase3?.openSimSub?.("edging"); p2.helpers.switchTab("sim"); } },
      { label: "الصناديق والصناعة (Cases EV)", sub: "فاحص الصناديق والحظ والدمج والصناعة", action: () => { window.Phase3?.openSimSub?.("cases"); p2.helpers.switchTab("sim"); } },
      { label: "أسعار السوق ودفتر الأوامر", sub: "منحنيات الأسعار والـ Order Book وArbitrage", action: () => { window.Phase3?.openSimSub?.("market"); p2.helpers.switchTab("sim"); } },
      { label: "الأخبار والمقالات", sub: "أخبار WarEra العربية والعالمية", action: () => { window.Phase4?.openSub?.("news"); p2.helpers.switchTab("phase4"); } },
      { label: "شركات المواطنين", sub: "مسح الشركات داخل وخارج العراق", action: () => { window.Phase4?.openSub?.("companies"); p2.helpers.switchTab("phase4"); } },
      { label: "مُحسّن العمال والأدوات", sub: "توزيع العمال والترقيات", action: () => { window.Phase4?.openSub?.("optimizer"); p2.helpers.switchTab("phase4"); } },
      { label: "موزّع العمال والمطارق (الحي)", sub: "ترتيب العمال وأعلى الشركات ربحية G/PP", action: () => { window.Phase4?.openSub?.("workers"); p2.helpers.switchTab("phase4"); } },
      { label: "محرر الأخبار والسحوبات", sub: "قوالب وزارة الإعلام + Giveaway Finder", action: () => { window.Phase4?.openSub?.("writer"); p2.helpers.switchTab("phase4"); } },
      { label: "محاكي Monte Carlo", sub: "5,000 تجربة عشوائية", action: () => { window.Phase4?.openSub?.("montecarlo"); p2.helpers.switchTab("phase4"); } },
      { label: "آلة الزمن والرؤساء", sub: "لقطات الخريطة وأرشيف العهدات", action: () => { window.Phase4?.openSub?.("archive"); p2.helpers.switchTab("phase4"); } },
      { label: "المساعد الذكي AI", sub: "محادثة Gemini + تقرير فوري", action: () => window.Phase3?.openAdvisor?.("ai") },
    ].filter((t) => !low || t.label.toLowerCase().includes(low) || t.sub.toLowerCase().includes(low));
    if (tabs.length) groups.push({ title: "التبويبات السريعة", items: tabs.map((t) => ({ kind: "tab", icon: "🧭", ...t })) });

    const players = (appData?.players || [])
      .filter((p) => !low || String(p.username || "").toLowerCase().includes(low))
      .slice(0, low ? 8 : 4)
      .map((p) => ({
        kind: "player",
        id: p._id,
        icon: "👤",
        label: p.username,
        sub: `Lv.${p.level || 0} · ضرر الأسبوع: ${fmtShort(p.rankings?.weeklyUserDamages?.value || 0)}`,
        code: "iq",
        action: () => { p2.helpers.switchTab("versus"); runVersus("player", p.username, "Jack88"); },
      }));
    if (players.length) groups.push({ title: "لاعبو العراق (اضغط للمواجهة VS)", items: players });

    const mc = getCountry();
    const countries = (p2.intel?.countries || [])
      .filter((c) => !low || c.name.toLowerCase().includes(low) || c.code.includes(low) || countryArName(c.code, c.name).toLowerCase().includes(low))
      .slice(0, low ? 8 : 3)
      .map((c) => ({
        kind: "country",
        id: c._id,
        icon: "🏳️",
        label: `${countryArName(c.code, c.name)} (${c.name})`,
        sub: `تطوير ${fmtShort(c.development)} · سكان نشطون ${fmt(c.activePop)}`,
        code: c.code,
        action: () => { p2.helpers.switchTab("versus"); runVersus("country", mc.code, c.code); },
      }));
    if (countries.length) groups.push({ title: `الدول (قارن مباشرة مع ${mc.nameAr})`, items: countries });

    const mus = (p2.intel?.mus?.iraq || [])
      .filter((m) => !low || m.name.toLowerCase().includes(low))
      .slice(0, 5)
      .map((m) => ({
        kind: "mu",
        id: m._id,
        icon: "🎖️",
        label: m.name,
        sub: `Lv.${m.level} · ${m.memberCount} عضو`,
        code: mc.code,
        action: () => p2.helpers.switchTab("readiness"),
      }));
    if (mus.length) groups.push({ title: `الوحدات العسكرية (${mc.nameAr})`, items: mus });

    return groups;
  }

  function renderCmdModal() {
    let backdrop = document.getElementById("p2-cmd-overlay");
    if (!p2.cmdOpen) {
      if (backdrop) backdrop.remove();
      return;
    }
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "p2-cmd-overlay";
      backdrop.className = "p2-cmd-backdrop";
      document.body.appendChild(backdrop);
      backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeCmd(); });
    }

    const groups = p2.cmdTab === "search" ? buildCmdResults(p2.cmdQuery) : [];
    const flat = groups.flatMap((g) => g.items);
    if (p2.cmdSelected >= flat.length) p2.cmdSelected = 0;

    let bodyHtml = "";
    if (p2.cmdTab === "watchlist") {
      bodyHtml = p2.watchlist.length
        ? p2.watchlist.map((w) => `
            <div class="p2-cmd-item">
              <div style="display:flex;align-items:center;gap:8px">
                <span>${w.kind === "country" ? `<img src="${flagUrl(w.code)}" class="flag-xs" />` : w.kind === "region" ? "📍" : w.kind === "mu" ? "🎖️" : "👤"}</span>
                <div>
                  <div style="font-weight:800">${esc(w.name)}</div>
                  <div style="font-size:0.74rem;color:var(--text-muted)">${esc(w.sub || w.kind)}</div>
                </div>
              </div>
              <div class="p2-btn-row">
                ${w.kind === "player" ? `<button type="button" class="p2-btn-ghost" data-p2-watch-go="player" data-p2-watch-val="${esc(w.name)}">VS</button>` : ""}
                ${w.kind === "country" ? `<button type="button" class="p2-btn-ghost" data-p2-watch-go="country" data-p2-watch-val="${esc(w.code || w.name)}">قارن</button>` : ""}
                ${starBtn(w.kind, w.id, w.name, w.sub, w.code)}
              </div>
            </div>
          `).join("")
        : `<p class="p2-note" style="text-align:center;margin:18px">قائمة المتابعة فارغة. اضغط أيقونة النجمة ☆ بجانب أي لاعب أو دولة أو منطقة لإضافته هنا.</p>`;
    } else {
      let idx = 0;
      bodyHtml = groups.length
        ? groups.map((g) => `
            <div class="p2-cmd-group">${esc(g.title)}</div>
            ${g.items.map((it) => {
              const curIdx = idx++;
              return `
                <div class="p2-cmd-item ${curIdx === p2.cmdSelected ? "selected" : ""}" data-p2-cmd-idx="${curIdx}">
                  <div style="display:flex;align-items:center;gap:8px">
                    <span>${it.code && it.kind === "country" ? `<img src="${flagUrl(it.code)}" class="flag-xs" />` : it.icon}</span>
                    <div>
                      <div style="font-weight:800">${esc(it.label)}</div>
                      <div style="font-size:0.73rem;color:var(--text-muted)">${esc(it.sub)}</div>
                    </div>
                  </div>
                  ${it.id && it.kind !== "tab" ? starBtn(it.kind, it.id, it.label, it.sub, it.code || "") : `<span class="p2-kbd">↵</span>`}
                </div>
              `;
            }).join("")}
          `).join("")
        : `<p class="p2-note" style="text-align:center;margin:18px">لا توجد نتائج مطابقة لـ "${esc(p2.cmdQuery)}".</p>`;
    }

    backdrop.innerHTML = `
      <div class="p2-cmd-box">
        <div class="p2-cmd-input-row">
          <span style="font-size:1.1rem">${p2.cmdTab === "watchlist" ? "★" : "🔍"}</span>
          <input id="p2-cmd-input" class="p2-cmd-input" placeholder="ابحث عن لاعب، دولة، وحدة، أو تبويب..." value="${esc(p2.cmdQuery)}" autocomplete="off" />
          <div class="p1-subtabs">
            <button type="button" class="p1-subtab ${p2.cmdTab === "search" ? "active" : ""}" id="p2-cmd-t-search">بحث</button>
            <button type="button" class="p1-subtab ${p2.cmdTab === "watchlist" ? "active" : ""}" id="p2-cmd-t-watch">المتابعة (${p2.watchlist.length})</button>
          </div>
        </div>
        <div class="p2-cmd-results">${bodyHtml}</div>
        <div class="p2-cmd-foot">
          <span>اختصار: <span class="p2-kbd">Ctrl+K</span> · التنقل: <span class="p2-kbd">↑↓</span> · اختيار: <span class="p2-kbd">Enter</span> · إغلاق: <span class="p2-kbd">Esc</span></span>
          <span>موقع العراق · 7ayawi</span>
        </div>
      </div>
    `;

    backdrop.querySelector("#p2-cmd-t-search").addEventListener("click", () => { p2.cmdTab = "search"; renderCmdModal(); });
    backdrop.querySelector("#p2-cmd-t-watch").addEventListener("click", () => { p2.cmdTab = "watchlist"; renderCmdModal(); });
    const inp = backdrop.querySelector("#p2-cmd-input");
    if (p2.cmdTab === "search") {
      inp.focus();
      inp.setSelectionRange(p2.cmdQuery.length, p2.cmdQuery.length);
      inp.addEventListener("input", (e) => { p2.cmdQuery = e.target.value; p2.cmdSelected = 0; renderCmdModal(); });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); p2.cmdSelected = (p2.cmdSelected + 1) % Math.max(1, flat.length); renderCmdModal(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); p2.cmdSelected = (p2.cmdSelected - 1 + Math.max(1, flat.length)) % Math.max(1, flat.length); renderCmdModal(); }
        else if (e.key === "Enter" && flat[p2.cmdSelected]) { e.preventDefault(); const fn = flat[p2.cmdSelected].action; closeCmd(); fn?.(); }
      });
    }

    backdrop.querySelectorAll("[data-p2-star]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        try { toggleWatch(JSON.parse(btn.dataset.p2Star)); } catch {}
      });
    });

    backdrop.querySelectorAll("[data-p2-cmd-idx]").forEach((el) => {
      el.addEventListener("click", () => {
        const it = flat[Number(el.dataset.p2CmdIdx)];
        if (it?.action) { closeCmd(); it.action(); }
      });
    });

    backdrop.querySelectorAll("[data-p2-watch-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.p2WatchGo;
        const val = btn.dataset.p2WatchVal;
        closeCmd();
        p2.helpers.switchTab("versus");
        if (kind === "player") runVersus("player", val, "Jack88");
        else runVersus("country", getCountry().code, val);
      });
    });
  }

  function openCmd(tab = "search") {
    if (!p2.intel && !p2.intelLoading) fetchIntel(false);
    p2.cmdTab = tab;
    p2.cmdOpen = true;
    renderCmdModal();
  }
  function closeCmd() {
    p2.cmdOpen = false;
    renderCmdModal();
  }

  /* ===================== EVENT BINDINGS ===================== */
  function bindEvents(root) {
    root.querySelectorAll("[data-p2-refresh]").forEach((b) => b.addEventListener("click", () => fetchIntel(true)));

    root.querySelectorAll("[data-p2-star]").forEach((b) => {
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        try { toggleWatch(JSON.parse(b.dataset.p2Star)); } catch {}
      });
    });

    // Versus
    root.querySelectorAll("[data-p2-vsmode]").forEach((b) => {
      b.addEventListener("click", () => {
        const mode = b.dataset.p2Vsmode;
        p2.vsMode = mode;
        p2.vsData = null;
        p2.vsErr = "";
        if (mode === "gear") {
          p2.helpers.rerender();
          return;
        }
        if (mode === "country") { p2.vsInputA = getCountry().code; p2.vsInputB = "ir"; }
        else if (mode === "party") {
          const pts = p2.intel?.parties || p2.helpers.getAppData?.()?.parties || [];
          p2.vsInputA = pts[0]?.name || "";
          p2.vsInputB = pts[1]?.name || "";
        } else if (mode === "mu") {
          const mus = p2.intel?.mus?.iraq || [];
          p2.vsInputA = mus[0]?.name || "";
          p2.vsInputB = mus[1]?.name || p2.intel?.mus?.others?.[0]?.name || "";
        } else {
          const pls = p2.helpers.getAppData?.()?.players || [];
          p2.vsInputA = pls[0]?.username || "ahmed_adnan";
          p2.vsInputB = pls[1]?.username || "Jack88";
        }
        p2.helpers.rerender();
      });
    });

    if (p2.helpers.getTab?.() === "versus" && p2.vsMode === "gear") {
      window.Phase6?.bindEvents?.(root);
    }

    const vsForm = root.querySelector("#p2-vs-form");
    if (vsForm) {
      vsForm.addEventListener("submit", (e) => {
        e.preventDefault();
        runVersus(p2.vsMode, root.querySelector("#p2-vs-a").value.trim(), root.querySelector("#p2-vs-b").value.trim());
      });
    }
    const vsSwap = root.querySelector("#p2-vs-swap");
    if (vsSwap) {
      vsSwap.addEventListener("click", () => {
        const a = root.querySelector("#p2-vs-a")?.value || p2.vsInputA;
        const b = root.querySelector("#p2-vs-b")?.value || p2.vsInputB;
        runVersus(p2.vsMode, b, a);
      });
    }
    root.querySelectorAll("[data-p2-vspreset-a]").forEach((b) => {
      b.addEventListener("click", () => runVersus(p2.vsMode, b.dataset.p2VspresetA, b.dataset.p2VspresetB));
    });
    const pngBtn = root.querySelector("#p2-vs-png-btn");
    if (pngBtn) pngBtn.addEventListener("click", openVersusPngModal);
    const copyTxtBtn = root.querySelector("#p2-vs-copy-txt");
    if (copyTxtBtn) {
      copyTxtBtn.addEventListener("click", () => {
        if (!p2.vsData) return;
        const { mode, a, b } = p2.vsData;
        const lines = vsMetricDefs(mode).map((m) => `• ${m.label}: **${m.fmt(a.stats[m.k])}** vs **${m.fmt(b.stats[m.k])}**`).join("\n");
        copyText(`⚔️ **${a.name} VS ${b.name}**\n${lines}\n— موقع العراق (7ayawi)`);
      });
    }

    // Strategy
    root.querySelectorAll("[data-p2-ssub]").forEach((b) => b.addEventListener("click", () => { p2.strategySub = b.dataset.p2Ssub; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-pfres]").forEach((b) => b.addEventListener("click", () => { p2.pfResource = b.dataset.p2Pfres; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-pffilter]").forEach((b) => b.addEventListener("click", () => { p2.pfFilter = b.dataset.p2Pffilter; p2.helpers.rerender(); }));
    const napToggle = root.querySelector("#p2-nap-toggle");
    if (napToggle) napToggle.addEventListener("change", (e) => { p2.napHideEnabled = Boolean(e.target.checked); p2.helpers.rerender(); });
    const napInput = root.querySelector("#p2-nap-input");
    if (napInput) napInput.addEventListener("change", (e) => {
      p2.napCountries = e.target.value;
      try { localStorage.setItem("iraq_nap_countries_v1", p2.napCountries); } catch {}
      p2.napDetourTargets = null;
      if (p2.napHideEnabled) p2.helpers.rerender();
    });
    const napReset = root.querySelector("#p2-nap-reset");
    if (napReset) napReset.addEventListener("click", () => { p2.napDetourTargets = null; p2.helpers.rerender(); });
    const napDetour = root.querySelector("#p2-nap-detour");
    if (napDetour) napDetour.addEventListener("click", async () => {
      const inp = root.querySelector("#p2-nap-input")?.value ?? p2.napCountries;
      p2.napCountries = inp;
      try { localStorage.setItem("iraq_nap_countries_v1", inp); } catch {}
      p2.napHideEnabled = true;
      p2.napDetourLoading = true;
      p2.helpers.rerender();
      try {
        const res = await fetch(`/api/phase4/pathfind?country=${encodeURIComponent(getCountry().code)}&avoid=${encodeURIComponent(inp)}`);
        const d = await res.json();
        if (res.ok && Array.isArray(d.targets)) {
          p2.napDetourTargets = d.targets;
          p2.helpers.showToast?.(`تم حساب ${d.targets.length} مسار بديل يتجاوز دول NAP.`);
        } else {
          p2.helpers.showToast?.(d.error || "تعذّر حساب المسارات البديلة.");
        }
      } catch {
        p2.helpers.showToast?.("تعذّر الاتصال بخادم المسارات.");
      } finally {
        p2.napDetourLoading = false;
        p2.helpers.rerender();
      }
    });
    const saveSt = root.querySelector("#p2-st-save");
    if (saveSt) {
      saveSt.addEventListener("click", () => {
        saveStock({
          paper: Number(root.querySelector("#p2-st-paper")?.value || 0),
          oil: Number(root.querySelector("#p2-st-oil")?.value || 0),
          paperAlert: Number(root.querySelector("#p2-st-palert")?.value || 0),
          oilAlert: Number(root.querySelector("#p2-st-oalert")?.value || 0),
          orgCoins: Number(root.querySelector("#p2-st-org")?.value || 0),
        });
      });
    }
    root.querySelectorAll("[data-p2-quick-add]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [field, amtStr] = String(btn.dataset.p2QuickAdd || "").split(":");
        const amt = Number(amtStr || 0);
        if (!field || !amt) return;
        saveStock({ [field]: Number(p2.stock[field] || 0) + amt });
      });
    });
    root.querySelectorAll("[data-p2-copy-path]").forEach((b) => {
      b.addEventListener("click", () => {
        const id = b.dataset.p2CopyPath;
        const t = (p2.napDetourTargets || []).find((x) => x._id === id) ||
          (p2.intel?.pathfinder?.closestOverall || []).find((x) => x._id === id) ||
          Object.values(p2.intel?.pathfinder?.byResource || {}).flat().find((x) => x._id === id);
        if (!t) return;
        const chain = t.path.map((h) => h.bunkerLevel ? `${h.name} (B${h.bunkerLevel})` : h.name).join(" ← ");
        copyText(`🧭 **مسار التوسع إلى ${t.labelAr} (${t.name})** — ${t.hops} قفزات\nالمالك: ${t.ownerName}\nالمسار: ${chain}\n— موقع العراق (7ayawi)`);
      });
    });

    // Quick jump to Versus
    root.querySelectorAll("[data-p2-vs-country]").forEach((b) => {
      b.addEventListener("click", () => {
        const codeA = b.dataset.p2VsB ? b.dataset.p2VsCountry : getCountry().code;
        const codeB = b.dataset.p2VsB || b.dataset.p2VsCountry;
        p2.helpers.switchTab("versus");
        runVersus("country", codeA, codeB);
      });
    });
    root.querySelectorAll("[data-p2-vs-player]").forEach((b) => {
      b.addEventListener("click", () => {
        const me = p2.helpers.getProfile?.()?.username || "ahmed_adnan";
        const target = b.dataset.p2VsPlayer;
        p2.helpers.switchTab("versus");
        runVersus("player", me === target ? "Jack88" : me, target);
      });
    });

    // Oil Maintenance Simulator + Discord Webhook Control Center
    const importOilBtn = root.querySelector("#p2-import-oil-btn");
    if (importOilBtn) importOilBtn.addEventListener("click", importOilCompanies);
    const oilProdInp = root.querySelector("#p2-oil-prod-input");
    if (oilProdInp) {
      oilProdInp.addEventListener("input", (e) => {
        p2.oilCalc.oilProdPerDay = Math.max(0, Number(e.target.value || 0));
        const pos = e.target.selectionStart;
        p2.helpers.rerender();
        const next = document.getElementById("p2-oil-prod-input");
        if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
      });
    }
    root.querySelectorAll("[data-p2-bld-toggle]").forEach((chk) => {
      chk.addEventListener("change", () => {
        p2.oilCalc.toggled[chk.dataset.p2BldToggle] = Boolean(chk.checked);
        p2.helpers.rerender();
      });
    });
    const oilAllOn = root.querySelector("#p2-oil-all-on");
    if (oilAllOn) oilAllOn.addEventListener("click", () => {
      (p2.intel?.burn?.buildings || []).forEach((b, i) => { p2.oilCalc.toggled[`${b.regionName}:${b.upgradeType}:${i}`] = true; });
      p2.helpers.rerender();
    });
    const oilAllOff = root.querySelector("#p2-oil-all-off");
    if (oilAllOff) oilAllOff.addEventListener("click", () => {
      (p2.intel?.burn?.buildings || []).forEach((b, i) => { p2.oilCalc.toggled[`${b.regionName}:${b.upgradeType}:${i}`] = false; });
      p2.helpers.rerender();
    });
    const oilReset = root.querySelector("#p2-oil-reset");
    if (oilReset) oilReset.addEventListener("click", () => { p2.oilCalc.toggled = {}; p2.helpers.rerender(); });

    const dcUrlInp = root.querySelector("#p2-dc-url");
    if (dcUrlInp) dcUrlInp.addEventListener("input", (e) => { p2.discord.webhookInput = e.target.value; });

    const readDcForm = () => ({
      webhookUrl: root.querySelector("#p2-dc-url")?.value?.trim() || undefined,
      settings: {
        minPillCoveragePct: Number(root.querySelector("#p2-dc-pills")?.value || 40),
        minOilDays: Number(root.querySelector("#p2-dc-oil")?.value || 3),
        notifyLowPills: Boolean(root.querySelector("#p2-dc-chk-pills")?.checked),
        notifyNewBattles: Boolean(root.querySelector("#p2-dc-chk-battles")?.checked),
        notifyLowOil: Boolean(root.querySelector("#p2-dc-chk-oil")?.checked),
        notifyImmigration: Boolean(root.querySelector("#p2-dc-chk-imm")?.checked),
      },
    });
    const dcSave = root.querySelector("#p2-dc-save");
    if (dcSave) dcSave.addEventListener("click", () => saveDiscordSettings(readDcForm()));
    const dcTest = root.querySelector("#p2-dc-test");
    if (dcTest) dcTest.addEventListener("click", () => triggerDiscordAction("test", { webhookUrl: root.querySelector("#p2-dc-url")?.value?.trim() || undefined }));
    const dcRun = root.querySelector("#p2-dc-run");
    if (dcRun) dcRun.addEventListener("click", () => triggerDiscordAction("run", { forceSummary: true }));
    const dcClear = root.querySelector("#p2-dc-clear");
    if (dcClear) dcClear.addEventListener("click", () => saveDiscordSettings({ clearWebhook: true }));

    const openImmBtn = root.querySelector("#p2-open-imm-tab");
    if (openImmBtn) openImmBtn.addEventListener("click", () => {
      window.Phase1?.openImmigration?.();
      p2.helpers.switchTab("readiness");
    });

    // Analytics
    root.querySelectorAll("[data-p2-asub]").forEach((b) => b.addEventListener("click", () => { p2.analyticsSub = b.dataset.p2Asub; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-hfilter]").forEach((b) => b.addEventListener("click", () => { p2.heatFilter = b.dataset.p2Hfilter; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-battle]").forEach((b) => b.addEventListener("click", () => { p2.selectedBattleId = b.dataset.p2Battle; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-wbracket]").forEach((b) => b.addEventListener("click", () => {
      p2.wealthBracketId = p2.wealthBracketId === b.dataset.p2Wbracket ? null : b.dataset.p2Wbracket;
      p2.helpers.rerender();
    }));
    root.querySelectorAll("[data-p2-hofcat]").forEach((b) => b.addEventListener("click", () => { p2.hofCat = b.dataset.p2Hofcat; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-h14m]").forEach((b) => b.addEventListener("click", () => { p2.h14Metric = b.dataset.p2H14m; p2.helpers.rerender(); }));
    const evSel = root.querySelector("#p2-ev-filter");
    if (evSel) evSel.addEventListener("change", (e) => { p2.h14EventFilter = e.target.value; p2.helpers.rerender(); });

    // Donations vs Weekly Damage chart
    root.querySelectorAll("[data-p2-ddscale]").forEach((b) => b.addEventListener("click", () => { p2.ddScale = b.dataset.p2Ddscale; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-ddfilter]").forEach((b) => b.addEventListener("click", () => { p2.ddFilter = b.dataset.p2Ddfilter; p2.helpers.rerender(); }));
    root.querySelectorAll("[data-p2-ddpt]").forEach((el) => el.addEventListener("click", (e) => {
      if (e.target.closest("[data-p2-vs-player]")) return;
      p2.ddSelectedId = el.dataset.p2Ddpt;
      p2.helpers.rerender();
    }));
    const ddCopy = root.querySelector("#p2-dd-copy");
    if (ddCopy) {
      ddCopy.addEventListener("click", () => {
        const dd = p2.intel?.donorDamage;
        if (!dd) return;
        const champs = (dd.points || []).filter((p) => p.quadrant === "champions").slice(0, 5).map((p) => `• **${p.username}**: $${fmtShort(p.donation)} · دامج أسبوعي ${fmtShort(p.weeklyDmg)}`).join("\n");
        const fighters = (dd.points || []).filter((p) => p.quadrant === "fighters").slice(0, 5).map((p) => `• **${p.username}**: دامج ${fmtShort(p.weeklyDmg)} · تبرع $${fmtShort(p.donation)}`).join("\n");
        copyText(`📈 **تحليل العلاقة بين التبرعات والدامج الأسبوعي — العراق (7ayawi)**\n• معامل الارتباط Pearson r: **${dd.pearsonAll >= 0 ? "+" : ""}${dd.pearsonAll.toFixed(2)}** (${dd.count} لاعب)\n• أبطال العطاء والقتال (${dd.quadrants.champions}):\n${champs || "—"}\n• أنشط مقاتلين بتبرع قليل (${dd.quadrants.fighters}):\n${fighters || "—"}`);
      });
    }

    // Open Phase 1 PNG player card from Hall of Fame / Wealth / Donations vs Damage
    root.querySelectorAll("[data-p2-card-id]").forEach((b) => {
      b.addEventListener("click", () => {
        const id = b.dataset.p2CardId;
        const cat = b.dataset.p2CardCat;
        const pool = cat === "donorDmg"
          ? (p2.intel?.donorDamage?.points || [])
          : (p2.intel?.hallOfFame?.[cat] || p2.intel?.wealth?.richest || []);
        const p = pool.find((x) => x._id === id);
        if (p && window.Phase1?.openCardModal) window.Phase1.openCardModal(p);
      });
    });
  }

  // Global Ctrl+K / Cmd+K & Escape handler
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (p2.cmdOpen && p2.cmdTab === "search") closeCmd();
      else openCmd("search");
    } else if (e.key === "Escape" && p2.cmdOpen) {
      closeCmd();
    }
  });

  window.Phase2 = {
    configure(h) {
      Object.assign(p2.helpers, h);
      updateWatchBadge();
    },
    setCountry(c) {
      p2.intel = null;
      p2.intelErr = "";
      p2.intelLoading = false;
      p2.vsData = null;
      p2.vsErr = "";
      if (p2.vsMode === "country" && c?.code) p2.vsInputA = c.code;
      p2.discord.data = null;
      p2.discord.err = "";
      p2.discord.loading = false;
      p2.discord.webhookInput = "";
      p2.migrationImm = null;
      p2.migrationImmLoading = false;
      p2.napDetourTargets = null;
      p2.oilCalc.imported = false;
      p2.oilCalc.toggled = {};
      p2.stockLoadedRemote = false;
      p2.stock = loadJson(stockStorageKey(), { paper: 5000, oil: 1000, paperAlert: 1000, oilAlert: 250, orgCoins: 0, updatedAt: 0 });
      const tab = p2.helpers.getTab?.();
      if (["versus", "strategy", "analytics"].includes(tab)) {
        fetchIntel(false);
      }
    },
    renderVersus,
    renderStrategy,
    renderAnalytics,
    bindEvents,
    openSearch: () => openCmd("search"),
    openWatchlist: () => openCmd("watchlist"),
    openDonorVsDmg: () => { p2.analyticsSub = "donorDmg"; if (!p2.intel && !p2.intelLoading) fetchIntel(false); },
    openPartyVersus: (a, b) => { p2.vsMode = "party"; if (a && b) runVersus("party", a, b); },
    openVersusGear: () => { p2.vsMode = "gear"; },
    toggleWatch,
    updateWatchBadge,
    getIntel: () => p2.intel,
    getIntelState: () => ({ loading: p2.intelLoading, err: p2.intelErr, hasData: Boolean(p2.intel) }),
    retryIntel: () => fetchIntel(true),
    ensureIntel: () => { if (!p2.intel && !p2.intelLoading && !p2.intelErr) fetchIntel(false); },
    getStock: () => p2.stock,
  };
})();
