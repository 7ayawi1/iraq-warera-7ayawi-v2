/* Phase 1 — موقع العراق (7ayawi)
 * 1) جاهزية الحبوب والهجوم (فلاتر متعددة) + مراقب جميع الوحدات العراقية (صور + كل الأعضاء) + خوارزمية ترشيح الوحدات (25/وحدة حسب اللفل)
 * 2) رادار اللوت السهل والبونتي وصافي الربح (إصلاح radarNet crash + timeout)
 * 3) مدقق الجدد وأخطاءهم + قائمة غير المتبرعين (بدون حدود 40/60) + بطاقة شخصية PNG لديسكورد
 */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  };
  const flagUrl = (code) => `https://flagcdn.com/w80/${String(code || "iq").toLowerCase()}.png`;
  const proxyImg = (url) => (url && /^https:\/\//i.test(url) ? `/api/img-proxy?url=${encodeURIComponent(url)}` : "");

  const p1 = {
    readiness: null,
    readinessLoading: false,
    readinessErr: "",
    readinessSub: "players", // players | mus | alerts
    readinessFilters: new Set(), // multi-select AND filters! Empty = all
    readinessSearch: "",
    readinessLimit: 120,
    muFilter: "all", // all | iraq | open | full
    muSearch: "",
    expandedMu: null,
    alertsLimit: 100,

    radar: null,
    radarUserId: "",
    radarLoading: false,
    radarErr: "",
    radarFilter: "all", // all | profitable | iraq | pasta | bounty
    radarSort: "easiest", // easiest | netProfit | bounty | iraq | active
    radarNet: {
      attack: 120,
      ammoType: "lightAmmo",
      foodType: "bread",
      pillBonus: 0,
      contractPer1k: 0,
      includeLoot: true,
    },

    newcomers: null,
    newcomersLoading: false,
    newcomersErr: "",
    newcomersSub: "audit", // audit | nondonors
    auditFilter: "issues", // all | issues | opened_cases | expensive_gear | skill_mismatch | no_mu | inactive
    auditSearch: "",
    auditLimit: 120,
    nonDonorRange: "week", // week | month | all
    nonDonorSearch: "",
    nonDonorLimit: 120,

    helpers: {
      showToast: (m) => alert(m),
      avatarHtml: () => "",
      cname: (c) => c?.name || "—",
      getProfile: () => null,
      rerender: () => {},
    },
  };

  function toast(msg) {
    if (p1.helpers.showToast) p1.helpers.showToast(msg);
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

  async function fetchJsonWithTimeout(url, timeoutMs = 45000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
      return data;
    } catch (e) {
      if (e && e.name === "AbortError") throw new Error("انتهت مهلة التحميل — اضغط إعادة المحاولة.");
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  function avatarImg(person, size = "avatar-sm") {
    if (p1.helpers.avatarHtml) return p1.helpers.avatarHtml(person, size, true);
    const name = person?.username || "IQ";
    const ch = esc((String(name).trim()[0] || "I").toUpperCase());
    const fb = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#14533b"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#f0c65f" font-family="sans-serif" font-size="34" font-weight="800">${ch}</text></svg>`);
    const src = person?.avatarUrl ? proxyImg(person.avatarUrl) : fb;
    return `<img class="avatar ${size}" src="${src}" alt="${esc(name)}" loading="lazy" onerror="this.onerror=null;this.src='${fb}'" />`;
  }

  function muAvatarImg(mu, cls = "p1-mu-avatar") {
    const ch = esc((String(mu?.name || "MU").trim()[0] || "M").toUpperCase());
    const fb = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="14" fill="#103628"/><text x="50%" y="55%" dominant-baseline="middle" text-anchor="middle" fill="#f0c65f" font-family="sans-serif" font-size="30" font-weight="800">${ch}</text></svg>`);
    const src = mu?.avatarUrl ? proxyImg(mu.avatarUrl) : fb;
    return `<img class="${cls}" src="${src}" alt="${esc(mu?.name || "MU")}" loading="lazy" onerror="this.onerror=null;this.src='${fb}'" />`;
  }

  function recMuBadge(row) {
    if (row.muId) return "";
    if (row.recommendedMu) {
      const m = row.recommendedMu;
      return `<span class="p1-rec-mu" title="مقاعد متاحة: ${m.openSlots} (${m.memberCount}/${m.capacity})">${muAvatarImg(m, "p1-mu-avatar-xs")}<span>${esc(m.name)}</span><span class="mono" style="opacity:0.8">${m.memberCount}/${m.capacity}</span></span>`;
    }
    if (row.recommendationStatus === "full") {
      return `<span class="p1-badge muted" title="جميع الوحدات العراقية مكتملة 25/25">الوحدات مكتملة</span>`;
    }
    return `<span class="p1-badge medium">بدون MU</span>`;
  }

  function pillBadge(p) {
    if (p.liteOnly) return `<span class="p1-badge muted">—</span>`;
    if (p.pillStatus === "buffed") return `<span class="p1-badge buff">💊 Buff +${esc(p.buffsPct)}%</span>`;
    if (p.pillStatus === "debuffed") return `<span class="p1-badge debuff">⚠ إرهاق -${esc(p.debuffsPct)}%</span>`;
    return `<span class="p1-badge none">⏳ بدون حبة</span>`;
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

  /* ===================== LOADERS ===================== */
  async function fetchReadiness(force = false) {
    if (p1.readinessLoading) return;
    p1.readinessLoading = true;
    p1.readinessErr = "";
    p1.helpers.rerender();
    try {
      p1.readiness = await fetchJsonWithTimeout(`/api/readiness${force ? "?refresh=1" : ""}`, 55000);
    } catch (e) {
      p1.readinessErr = e.message || "تعذّر جلب بيانات الجاهزية والوحدات";
    } finally {
      p1.readinessLoading = false;
      p1.helpers.rerender();
    }
  }

  async function fetchRadar(force = false) {
    if (p1.radarLoading) return;
    const prof = p1.helpers.getProfile?.();
    const uid = prof?._id || "";
    p1.radarLoading = true;
    p1.radarErr = "";
    p1.radarUserId = uid;
    p1.helpers.rerender();
    try {
      const qs = new URLSearchParams();
      if (uid) qs.set("userId", uid);
      if (force) qs.set("refresh", "1");
      p1.radar = await fetchJsonWithTimeout(`/api/loot-radar${qs.toString() ? "?" + qs.toString() : ""}`, 35000);
    } catch (e) {
      p1.radarErr = e.message || "تعذّر جلب رادار اللوت والبونتي";
    } finally {
      p1.radarLoading = false;
      p1.helpers.rerender();
    }
  }

  async function fetchNewcomers(force = false) {
    if (p1.newcomersLoading) return;
    p1.newcomersLoading = true;
    p1.newcomersErr = "";
    p1.helpers.rerender();
    try {
      p1.newcomers = await fetchJsonWithTimeout(`/api/newcomers${force ? "?refresh=1" : ""}`, 55000);
    } catch (e) {
      p1.newcomersErr = e.message || "تعذّر جلب مدقق الجدد وغير المتبرعين";
    } finally {
      p1.newcomersLoading = false;
      p1.helpers.rerender();
    }
  }

  function matchesReadinessFilters(p) {
    for (const f of p1.readinessFilters) {
      if (f === "buffed" && p.pillStatus !== "buffed") return false;
      if (f === "none" && p.pillStatus !== "none") return false;
      if (f === "debuffed" && p.pillStatus !== "debuffed") return false;
      if (f === "ready" && !p.readyToFight) return false;
      if (f === "fullHp" && !(p.hpPct >= 95)) return false;
      if (f === "fullHunger" && !(p.hgPct >= 80 || p.hgCur >= p.hgMax)) return false;
      if (f === "lowWealth" && !p.lowWealth) return false;
      if (f === "noMu" && !!p.muId) return false;
      if (f === "active" && !p.isActive) return false;
    }
    return true;
  }

  /* ===================== TAB 1: READINESS + MU MONITOR ===================== */
  function renderReadiness() {
    if (!p1.readiness && !p1.readinessLoading && !p1.readinessErr) fetchReadiness(false);
    if (p1.readinessLoading && !p1.readiness) {
      return `<div class="panel p1-loading"><div class="spinner" style="margin:0 auto 12px"></div><p>جاري فحص جاهزية جميع لاعبي العراق وجميع الوحدات العسكرية وأعضائها من WarEra...</p></div>`;
    }
    if (p1.readinessErr && !p1.readiness) {
      return `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(p1.readinessErr)}</p><button class="p1-btn primary" data-p1-refresh="readiness" style="margin-top:10px">إعادة المحاولة</button></div>`;
    }
    const r = p1.readiness.readiness;
    const total = Math.max(1, r.sampledPlayers);
    const buffW = ((r.buffed / total) * 100).toFixed(1);
    const noneW = ((r.noPill / total) * 100).toFixed(1);
    const debuffW = ((r.debuffed / total) * 100).toFixed(1);
    const fullHpCount = r.fullHpCount ?? p1.readiness.players.filter((p) => p.hpPct >= 95).length;
    const fullHungerCount = r.fullHungerCount ?? p1.readiness.players.filter((p) => p.hgPct >= 80 || p.hgCur >= p.hgMax).length;

    const kpis = `
      <div class="p1-kpi-grid">
        <div class="p1-kpi emerald"><span class="p1-kpi-label">مفعّلين Buff حالياً</span><span class="p1-kpi-val emerald-text">${fmt(r.buffed)}</span><span class="p1-kpi-sub">${r.buffedPct}% من ${fmt(r.sampledPlayers)} لاعب</span></div>
        <div class="p1-kpi gold"><span class="p1-kpi-label">بدون حبة اليوم</span><span class="p1-kpi-val gold-text">${fmt(r.noPill)}</span><span class="p1-kpi-sub">${Math.round((r.noPill / total) * 100)}% متاحين للتفعيل</span></div>
        <div class="p1-kpi crimson"><span class="p1-kpi-label">عليهم إرهاق (Debuff)</span><span class="p1-kpi-val crimson-text">${fmt(r.debuffed)}</span><span class="p1-kpi-sub">${Math.round((r.debuffed / total) * 100)}% قيد الراحة</span></div>
        <div class="p1-kpi cyan"><span class="p1-kpi-label">جاهزون للضرب الآن</span><span class="p1-kpi-val">${fmt(r.readyToFight)}</span><span class="p1-kpi-sub">${r.readyPct}% (HP≥50% + أكل)</span></div>
        <div class="p1-kpi"><span class="p1-kpi-label">ثروة أقل من 2K</span><span class="p1-kpi-val">${r.lowWealthPct}%</span><span class="p1-kpi-sub">${fmt(r.lowWealth)} لاعب يحتاج دعم</span></div>
        <div class="p1-kpi"><span class="p1-kpi-label">بدون وحدة (MU)</span><span class="p1-kpi-val">${fmt(r.noMu)}</span><span class="p1-kpi-sub">متوسط الهجوم: ${fmt(r.avgAttack)}</span></div>
      </div>`;

    const formatLeft = (iso) => {
      if (!iso) return "";
      const hrs = (new Date(iso).getTime() - Date.now()) / 36e5;
      if (hrs <= 0) return "الآن";
      if (hrs < 1) return `${Math.max(1, Math.round(hrs * 60))}د`;
      return `${hrs.toFixed(1)}س`;
    };

    const buckets24 = Array.isArray(r.debuffBuckets24) && r.debuffBuckets24.length === 24
      ? r.debuffBuckets24
      : (Array.isArray(r.debuffBuckets) ? r.debuffBuckets : []);
    const maxB24 = Math.max(1, ...buckets24);
    const tlPlayers = Array.isArray(p1.readiness.debuffTimeline) ? p1.readiness.debuffTimeline : [];
    const expBuffs = Array.isArray(p1.readiness.buffExpiringSoon) ? p1.readiness.buffExpiringSoon : [];
    const goals = Array.isArray(p1.readiness.dailyGoals) ? p1.readiness.dailyGoals : [];
    const departed = Array.isArray(p1.readiness.departedPlayers) ? p1.readiness.departedPlayers : [];
    const unrecTop = Array.isArray(p1.readiness.unrecruitedTop) ? p1.readiness.unrecruitedTop : [];
    const arrivals = Array.isArray(p1.readiness.recentArrivals) ? p1.readiness.recentArrivals : [];
    const muRecSum = p1.readiness.muRecommendationSummary || null;

    const barHtml = `
      <div class="panel" style="margin-bottom:14px">
        <div class="p1-toolbar" style="margin-bottom:6px">
          <div>
            <h2 style="font-size:1.05rem;margin:0">📊 توزيع جاهزية الحبوب والهجوم — العراق</h2>
            <p class="muted" style="font-size:0.78rem;margin:2px 0 0">بيانات حية كاملة لـ ${fmt(r.sampledPlayers)} لاعب عراقي (${fmt(r.activeNow)} نشط الآن · عمل خلال 24س: ${fmt(r.worked24h ?? 0)} · فُحص عتاد أعلى ${fmt(r.eqSampledCount)} لاعب)</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="p1-btn gold" data-p1-copy="readiness">📋 نسخ تقرير القيادة لديسكورد</button>
            <button class="p1-btn" data-p1-refresh="readiness">↻ تحديث</button>
          </div>
        </div>
        <div class="p1-seg-bar" title="توزيع الحبوب">
          <div class="p1-seg-buff" style="width:${buffW}%"></div>
          <div class="p1-seg-none" style="width:${noneW}%"></div>
          <div class="p1-seg-debuff" style="width:${debuffW}%"></div>
        </div>
        <div class="p1-legend">
          <span><i class="p1-dot" style="background:#22c55e"></i>Buff: <strong>${fmt(r.buffed)}</strong> (${buffW}%)</span>
          <span><i class="p1-dot" style="background:#eab308"></i>بدون حبة: <strong>${fmt(r.noPill)}</strong> (${noneW}%)</span>
          <span><i class="p1-dot" style="background:#ef4444"></i>Debuff: <strong>${fmt(r.debuffed)}</strong> (${debuffW}%)</span>
          <span><i class="p1-dot" style="background:#38bdf8"></i>جاهز HP≥50%: <strong>${fmt(r.readyToFight)}</strong> · بذخيرة: <strong>${fmt(r.withAmmo)}</strong></span>
        </div>
        ${r.hasDebuffTimestamps ? `
          <div style="margin-top:12px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div style="font-size:0.82rem;color:var(--text-muted);font-weight:800">⏱️ توزيع العائدين من الديبف بالساعة (خلال ${buckets24.length} ساعة قادمة):</div>
              ${r.peakDebuffHour ? `<span class="p1-badge gold">ذروة العودة: بعد +${r.peakDebuffHour.hourOffset}س (${fmt(r.peakDebuffHour.count)} لاعب)</span>` : ""}
            </div>
            <div class="p1-debuff-bars-24">
              ${buckets24.map((val, idx) => {
                const h = Math.round((val / maxB24) * 56);
                const isPeak = r.peakDebuffHour && r.peakDebuffHour.hourOffset === idx + 1;
                return `<div class="p1-debuff-col" title="بعد +${idx + 1} ساعة: ${val} لاعب"><span class="mono" style="font-size:0.66rem;color:${val ? "var(--text)" : "var(--text-muted)"}">${val || ""}</span><div class="p1-debuff-fill ${isPeak ? "peak" : ""}" style="height:${val ? Math.max(8, h) : 3}px;opacity:${val ? 1 : 0.2}"></div><span style="font-size:0.64rem;color:var(--text-muted)">+${idx + 1}س</span></div>`;
              }).join("")}
            </div>
            ${tlPlayers.length ? `
              <div class="p1-soon-list">
                <span style="font-size:0.74rem;color:var(--text-muted);font-weight:700;padding:3px 0">أقرب العائدين:</span>
                ${tlPlayers.slice(0, 10).map((d) => `<span class="p1-soon-pill"><strong>${esc(d.username)}</strong> <span class="mono gold-text">${d.hoursLeft}س</span></span>`).join("")}
              </div>` : ""}
          </div>` : `<div class="p1-note" style="margin-top:10px;margin-bottom:0">لا يوجد لاعبون لديهم ديبف ينتهي خلال 24 ساعة حالياً.</div>`}
        ${expBuffs.length ? `
          <div class="p1-soon-list" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border)">
            <span style="font-size:0.74rem;color:#fbbf24;font-weight:700;padding:3px 0">⚡ حبوب تنتهي خلال ساعتين:</span>
            ${expBuffs.slice(0, 10).map((b) => `<span class="p1-soon-pill" style="border-color:rgba(245,158,11,0.4)"><strong>${esc(b.username)}</strong> <span class="mono" style="color:#fbbf24">${b.hoursLeft}س</span></span>`).join("")}
          </div>` : ""}
      </div>`;

    const goalsHtml = goals.length ? `
      <div class="panel" style="margin-bottom:14px">
        <div class="p1-toolbar" style="margin-bottom:4px">
          <div>
            <h2 style="font-size:1rem;margin:0">🎯 أهداف اليوم التشغيلية — قيادة العراق</h2>
            <p class="muted" style="font-size:0.76rem;margin:2px 0 0">مقارنة الأداء الحي مع الأهداف اليومية لتنسيق الوزارات والوحدات</p>
          </div>
          <button class="p1-btn" data-p1-copy="goals">📋 نسخ أهداف اليوم لديسكورد</button>
        </div>
        <div class="p1-goals-grid">
          ${goals.map((g) => {
            const color = g.pct >= 90 ? "#22c55e" : g.pct >= 65 ? "#f59e0b" : "#ef4444";
            return `
              <div class="p1-goal-card">
                <div class="p1-goal-head">
                  <span>${esc(g.icon)} ${esc(g.label)}</span>
                  <span class="mono" style="color:${color}">${g.pct}%</span>
                </div>
                <div class="p1-goal-bar"><i style="width:${g.pct}%;background:${color}"></i></div>
                <div class="p1-goal-meta">
                  <span class="p1-goal-ratio mono">${fmt(g.current)} / ${fmt(g.target)}</span>
                  <span>${esc(g.hint)}</span>
                </div>
              </div>`;
          }).join("")}
        </div>
      </div>` : "";

    const alertCount = departed.length + unrecTop.length;
    const subtabs = `
      <div class="p1-toolbar">
        <div class="p1-subtabs">
          <button class="p1-subtab ${p1.readinessSub === "players" ? "active" : ""}" data-p1-rsub="players">جاهزية اللاعبين (${fmt(p1.readiness.players.length)})</button>
          <button class="p1-subtab ${p1.readinessSub === "mus" ? "active" : ""}" data-p1-rsub="mus">مراقب الوحدات العراقية (${fmt(p1.readiness.mus.length)})</button>
          <button class="p1-subtab ${p1.readinessSub === "alerts" ? "active" : ""}" data-p1-rsub="alerts">🚨 غير المجندين والمغادرون (${fmt(alertCount)})</button>
        </div>
      </div>`;

    if (p1.readinessSub === "alerts") {
      const departedHtml = departed.length
        ? `<div class="p1-table-wrap"><table class="p1-table">
            <thead><tr><th>اللاعب</th><th>الدولة الجديدة</th><th>المستوى</th><th>دامج الأسبوع</th><th>التغيير</th></tr></thead>
            <tbody>
              ${departed.map((d) => `<tr>
                <td><div style="display:flex;align-items:center;gap:7px">${avatarImg(d, "avatar-xs")}<strong>${esc(d.username)}</strong></div></td>
                <td>${d.newCountryCode ? `<img class="p1-alert-flag" src="${flagUrl(d.newCountryCode)}" alt="" /> ` : ""}<span class="crimson-text" style="font-weight:700">${esc(d.newCountryName)}</span></td>
                <td class="mono">${d.level}</td>
                <td class="mono gold-text">${fmtShort(d.weeklyDmg)}</td>
                <td style="font-size:0.74rem;color:var(--text-muted)">${timeAgo(d.changedAt)}</td>
              </tr>`).join("")}
            </tbody>
          </table></div>`
        : `<p class="muted" style="font-size:0.84rem;margin:8px 0">لا توجد حالات مغادرة أو تغيير جنسية مرصودة حالياً ✅</p>`;

      const recSummaryHtml = muRecSum ? `
        <div class="p1-note" style="margin-bottom:10px">
          <strong>🪖 توزيع الوحدات التلقائي (الحد الأقصى ${muRecSum.capacityPerMu} عضو/وحدة · الأولوية للأعلى مستوى · توزيع متوازن على وحدات مختلفة):</strong>
          <div style="margin-top:4px">
            الوحدات العراقية: <strong>${fmt(muRecSum.totalIraqMus)}</strong> · متاحة بها مقاعد: <strong class="emerald-text">${fmt(muRecSum.openMusCount)}</strong> · مكتملة 25/25: <strong>${fmt(muRecSum.fullMusCount)}</strong> · إجمالي المقاعد الشاغرة: <strong class="gold-text">${fmt(muRecSum.totalOpenSlots)}</strong> · تم ترشيح: <strong class="emerald-text">${fmt(muRecSum.assignedCount)}</strong> لاعب · بدون ترشيح (اكتمال الوحدات): <strong>${fmt(muRecSum.leftUnassignedDueToFull)}</strong>
          </div>
          ${muRecSum.openMus?.length ? `
            <div class="p1-mu-open-strip">
              ${muRecSum.openMus.slice(0, 12).map((u) => `<span class="p1-soon-pill">${muAvatarImg(u, "p1-mu-avatar-xs")}<strong>${esc(u.name)}</strong> <span class="mono gold-text">${u.memberCount}/${muRecSum.capacityPerMu}</span> <span class="muted">(رُشّح +${u.assignedNow})</span></span>`).join("")}
            </div>` : ""}
        </div>` : "";

      const visibleUnrec = unrecTop.slice(0, p1.alertsLimit);
      const unrecHtml = unrecTop.length
        ? `<div class="p1-table-wrap"><table class="p1-table">
            <thead><tr><th>اللاعب</th><th>المستوى</th><th>الوحدة المرشحة (MU)</th><th>دامج الأسبوع</th><th>الحالة</th><th>إجراء</th></tr></thead>
            <tbody>
              ${visibleUnrec.map((u) => `<tr>
                <td><div style="display:flex;align-items:center;gap:7px">${avatarImg(u, "avatar-xs")}<strong>${esc(u.username)}</strong></div></td>
                <td class="mono">${u.level}</td>
                <td>${recMuBadge(u)}</td>
                <td class="mono gold-text">${fmtShort(u.weeklyDmg)}</td>
                <td>${pillBadge(u)}</td>
                <td><button class="p1-btn xs" data-p1-card-id="${esc(u._id)}" data-p1-card-src="readiness">PNG</button></td>
              </tr>`).join("")}
            </tbody>
          </table>
          ${unrecTop.length > p1.alertsLimit ? `
            <div class="p1-load-more">
              <span>عرض ${fmt(visibleUnrec.length)} من أصل ${fmt(unrecTop.length)}</span>
              <button class="p1-btn" data-p1-more="alerts">عرض المزيد (+150)</button>
              <button class="p1-btn gold" data-p1-all="alerts">عرض الكل (${fmt(unrecTop.length)})</button>
            </div>` : ""}
          </div>`
        : `<p class="muted" style="font-size:0.84rem;margin:8px 0">جميع اللاعبين منضمّون لوحدات عسكرية (MU) ✅</p>`;

      const arrivalsHtml = arrivals.length
        ? `<div class="p1-soon-list">${arrivals.slice(0, 30).map((a) => `<span class="p1-soon-pill"><strong>${esc(a.username)}</strong> <span class="muted">Lvl ${a.level} · ${timeAgo(a.lastCitizenshipChangeAt)}</span></span>`).join("")}</div>`
        : `<p class="muted" style="font-size:0.8rem;margin:4px 0">لا توجد تغييرات جنسية حديثة داخل العراق خلال آخر 7 أيام.</p>`;

      return kpis + goalsHtml + barHtml + subtabs + recSummaryHtml + `
        <div class="p1-alert-grid">
          <div class="panel">
            <div class="p1-toolbar" style="margin-bottom:6px">
              <h3 style="margin:0;font-size:0.95rem">🚩 المغادرون / تغيير الجنسية (${fmt(departed.length)})</h3>
              ${departed.length ? `<button class="p1-btn xs" data-p1-copy="alerts">📋 نسخ تقرير</button>` : ""}
            </div>
            <p class="muted" style="font-size:0.74rem;margin:0 0 8px">مقارنة مباشرة بين قائمة العراق المرجعية وجنسية اللاعب الحية حالياً في WarEra.</p>
            ${departedHtml}
          </div>
          <div class="panel">
            <div class="p1-toolbar" style="margin-bottom:6px">
              <h3 style="margin:0;font-size:0.95rem">🪖 غير المجندين — بدون MU (${fmt(unrecTop.length)})</h3>
              <button class="p1-btn xs" data-p1-copy="alerts">📋 نسخ الترشيحات</button>
            </div>
            <p class="muted" style="font-size:0.74rem;margin:0 0 8px">مرتّبون من الأعلى مستوى إلى الأقل — كل لاعب مرشّح لوحدة مختلفة حتى امتلاء 25/25.</p>
            ${unrecHtml}
          </div>
        </div>
        <div class="panel" style="margin-top:12px">
          <h3 style="margin:0 0 6px;font-size:0.92rem">🛂 تغيّر جنسية خلال آخر 7 أيام داخل العراق (${fmt(arrivals.length)})</h3>
          ${arrivalsHtml}
        </div>`;
    }

    if (p1.readinessSub === "mus") {
      const mq = p1.muSearch.trim().toLowerCase();
      const allMus = p1.readiness.mus || [];
      const iraqMusCount = allMus.filter((m) => m.isIraqMu).length;
      const openMusCount = allMus.filter((m) => m.isIraqMu && (m.openSlots ?? (25 - m.memberCount)) > 0).length;
      const fullMusCount = allMus.filter((m) => m.isIraqMu && (m.openSlots ?? (25 - m.memberCount)) <= 0).length;

      const filteredMus = allMus.filter((m) => {
        if (p1.muFilter === "iraq" && !m.isIraqMu) return false;
        if (p1.muFilter === "open" && (!m.isIraqMu || (m.openSlots ?? (25 - m.memberCount)) <= 0)) return false;
        if (p1.muFilter === "full" && (!m.isIraqMu || (m.openSlots ?? (25 - m.memberCount)) > 0)) return false;
        if (mq && !String(m.name || "").toLowerCase().includes(mq) && !String(m.leaderName || "").toLowerCase().includes(mq)) return false;
        return true;
      });

      const musToolbar = `
        <div class="p1-chip-row">
          <button class="p1-chip ${p1.muFilter === "all" ? "active" : ""}" data-p1-mufilter="all">الكل (${fmt(allMus.length)})</button>
          <button class="p1-chip ${p1.muFilter === "iraq" ? "active" : ""}" data-p1-mufilter="iraq">🇮🇶 وحدات العراق (${fmt(iraqMusCount)})</button>
          <button class="p1-chip ${p1.muFilter === "open" ? "active" : ""}" data-p1-mufilter="open">مقاعد شاغرة (${fmt(openMusCount)})</button>
          <button class="p1-chip ${p1.muFilter === "full" ? "active" : ""}" data-p1-mufilter="full">مكتملة 25/25 (${fmt(fullMusCount)})</button>
        </div>
        <div class="p1-search-row">
          <input class="p1-input" id="p1-mu-search" placeholder="ابحث باسم الوحدة العسكرية أو القائد..." value="${esc(p1.muSearch)}" />
        </div>`;

      const musHtml = filteredMus.map((mu) => {
        const open = p1.expandedMu === mu._id;
        const cap = mu.capacity || 25;
        const openSlots = mu.openSlots ?? Math.max(0, cap - mu.memberCount);
        const wDmg = mu.weeklyDamages ?? mu.monthlyDamages ?? 0;
        return `
          <div class="p1-mu-card ${mu.isIraqMu ? "iraq-mu" : ""}">
            <button class="p1-mu-head" type="button" data-p1-mu-toggle="${esc(mu._id)}">
              <div class="p1-mu-title">
                ${muAvatarImg(mu, "p1-mu-avatar")}
                <div>
                  <div style="font-weight:800;font-size:0.96rem">${esc(mu.name)} ${mu.isIraqMu ? `<span class="p1-badge buff">وحدة عراقية</span>` : `<span class="p1-badge muted">وحدة مشتركة</span>`} ${openSlots > 0 ? `<span class="p1-badge ready">متاح ${openSlots}</span>` : `<span class="p1-badge gold">مكتملة</span>`}</div>
                  <div style="font-size:0.76rem;color:var(--text-muted)">المستوى ${mu.level} · الأعضاء: <strong class="mono">${mu.memberCount}/${cap}</strong> ${mu.rank ? `· ترتيب #${mu.rank}` : ""} ${mu.leaderName ? `· القائد: ${esc(mu.leaderName)}` : ""}</div>
                </div>
              </div>
              <div class="p1-mu-stats">
                <span class="p1-badge buff">💊 ${mu.buffedCount}</span>
                <span class="p1-badge debuff">⚠ ${mu.debuffedCount}</span>
                <span class="p1-badge ready">⚡ ${mu.readyCount} جاهز</span>
                <span class="p1-badge gold">أسبوعي: ${fmtShort(wDmg)}</span>
                ${mu.totalDamages ? `<span class="p1-badge muted">كلي: ${fmtShort(mu.totalDamages)}</span>` : ""}
                <span class="p1-badge muted">${open ? "إخفاء ▲" : `عرض الأعضاء (${mu.members.length}) ▼`}</span>
              </div>
            </button>
            ${open ? `
              <div class="p1-mu-body">
                ${mu.members.length === 0
                  ? `<p class="muted" style="font-size:0.82rem;margin:4px">لا يوجد أعضاء في هذه الوحدة حالياً.</p>`
                  : `<div class="p1-table-wrap"><table class="p1-table">
                      <thead><tr><th>اللاعب</th><th>المستوى</th><th>الحبوب</th><th>الهجوم</th><th>الصحة</th><th>الذخيرة</th><th>دامج الأسبوع</th><th>إجراء</th></tr></thead>
                      <tbody>
                        ${mu.members.map((m) => `<tr>
                          <td><div style="display:flex;align-items:center;gap:7px">${avatarImg(m, "avatar-xs")}<strong>${esc(m.username)}</strong>${m.foreignMember ? ` <span class="p1-badge muted" style="font-size:0.62rem">دولي</span>` : ""}</div></td>
                          <td class="mono">${m.level || "—"}</td>
                          <td>${pillBadge(m)}</td>
                          <td class="mono">${m.liteOnly ? "—" : fmt(m.attackTotal)}</td>
                          <td>${m.liteOnly ? `<span class="muted">—</span>` : `<span class="p1-mini-bar"><i style="width:${Math.min(100, m.hpPct)}%;background:${m.hpPct >= 50 ? "#22c55e" : "#ef4444"}"></i></span> <span class="mono">${m.hpPct}%</span>`}</td>
                          <td>${m.ammoCode ? `<span class="p1-badge gold mono">${esc(m.ammoCode)}</span>` : m.ammoPct > 0 ? `<span class="p1-badge gold">+${m.ammoPct}%</span>` : `<span class="muted">—</span>`}</td>
                          <td class="mono gold-text">${fmtShort(m.weeklyDmg)}</td>
                          <td><button class="p1-btn xs" data-p1-card-id="${esc(m._id)}" data-p1-card-src="mu" data-p1-mu-id="${esc(mu._id)}">بطاقة PNG</button></td>
                        </tr>`).join("")}
                      </tbody>
                    </table></div>`}
              </div>` : ""}
          </div>`;
      }).join("");
      return kpis + goalsHtml + barHtml + subtabs + musToolbar + `<div class="p1-mu-grid">${musHtml || `<div class="panel">لا توجد وحدات مطابقة للبحث.</div>`}</div>`;
    }

    // Players list with MULTI-SELECT AND filters + load-more pagination
    const q = p1.readinessSearch.trim().toLowerCase();
    const list = p1.readiness.players.filter((p) => {
      if (!matchesReadinessFilters(p)) return false;
      if (q && !p.username.toLowerCase().includes(q) && !(p.muName || "").toLowerCase().includes(q)) return false;
      return true;
    });

    const filters = [
      ["buffed", `مفعّل حبة (${fmt(r.buffed)})`],
      ["none", `بدون حبة (${fmt(r.noPill)})`],
      ["debuffed", `إرهاق ديبف (${fmt(r.debuffed)})`],
      ["ready", `جاهز للضرب (${fmt(r.readyToFight)})`],
      ["fullHp", `فل هيلث HP≥95% (${fmt(fullHpCount)})`],
      ["fullHunger", `أكل مكتمل (${fmt(fullHungerCount)})`],
      ["active", `متصل الآن (${fmt(r.activeNow)})`],
      ["lowWealth", `ثروة < 2K (${fmt(r.lowWealth)})`],
      ["noMu", `بدون وحدة (${fmt(r.noMu)})`],
    ];

    const visiblePlayers = list.slice(0, p1.readinessLimit);
    const activeCount = p1.readinessFilters.size;

    return kpis + goalsHtml + barHtml + subtabs + `
      <div class="p1-chip-row">
        <button class="p1-chip ${activeCount === 0 ? "active" : ""}" data-p1-rfilter="all">الكل (${fmt(p1.readiness.players.length)})</button>
        ${filters.map(([k, lbl]) => `<button class="p1-chip ${p1.readinessFilters.has(k) ? "active-multi" : ""}" data-p1-rfilter="${k}">${p1.readinessFilters.has(k) ? "✓ " : ""}${lbl}</button>`).join("")}
        ${activeCount > 0 ? `<button class="p1-chip" data-p1-rfilter="all" style="border-color:rgba(239,68,68,0.5);color:#f87171">مسح الفلاتر (${activeCount}) ×</button>` : ""}
      </div>
      <div class="muted" style="font-size:0.75rem;margin:-6px 0 8px">يمكنك تفعيل أكثر من شرط معاً (مثلاً: جاهز للضرب + فل هيلث + بدون وحدة) · النتائج المطابقة: <strong class="gold-text">${fmt(list.length)}</strong></div>
      <div class="p1-search-row">
        <input class="p1-input" id="p1-readiness-search" placeholder="ابحث باسم اللاعب أو الوحدة العسكرية..." value="${esc(p1.readinessSearch)}" />
      </div>
      <div class="p1-table-wrap">
        <table class="p1-table">
          <thead><tr><th>اللاعب</th><th>الوحدة / الترشيح</th><th>الحالة</th><th>الصحة</th><th>الأكل</th><th>الهجوم</th><th>الثروة</th><th>دامج الأسبوع</th><th>بطاقة</th></tr></thead>
          <tbody>
            ${visiblePlayers.map((p) => {
              const cd = p.pillStatus === "debuffed" && p.debuffEndAt ? `ينتهي بعد ${formatLeft(p.debuffEndAt)}` : p.pillStatus === "buffed" && p.buffEndAt ? `متبقي ${formatLeft(p.buffEndAt)}` : "";
              return `<tr>
              <td><div style="display:flex;align-items:center;gap:8px">${avatarImg(p, "avatar-xs")}<div><strong>${esc(p.username)}</strong><div style="font-size:0.72rem;color:var(--text-muted)">Lvl ${p.level} · ${timeAgo(p.lastConnectionAt)}</div></div></div></td>
              <td>${p.muName ? esc(p.muName) : recMuBadge(p)}</td>
              <td>${pillBadge(p)}${cd ? `<div class="mono" style="font-size:0.68rem;color:var(--text-muted);margin-top:2px">${esc(cd)}</div>` : ""}</td>
              <td><span class="p1-mini-bar"><i style="width:${Math.min(100, p.hpPct)}%;background:${p.hpPct >= 50 ? "#22c55e" : "#ef4444"}"></i></span> <span class="mono">${p.hpPct}%</span></td>
              <td class="mono">${p.hgCur}/${p.hgMax}</td>
              <td class="mono">${fmt(p.attackTotal)}${p.ammoPct > 0 ? ` <span style="color:var(--gold-bright);font-size:0.72rem">+${p.ammoPct}%</span>` : ""}</td>
              <td class="mono ${p.lowWealth ? "crimson-text" : ""}">${fmtShort(p.wealth)}</td>
              <td class="mono gold-text">${fmtShort(p.weeklyDmg)}</td>
              <td><button class="p1-btn xs" data-p1-card-id="${esc(p._id)}" data-p1-card-src="readiness">🖼 PNG</button></td>
            </tr>`;
            }).join("")}
          </tbody>
        </table>
        ${list.length > p1.readinessLimit ? `
          <div class="p1-load-more">
            <span>عرض ${fmt(visiblePlayers.length)} من أصل ${fmt(list.length)} لاعب</span>
            <button class="p1-btn" data-p1-more="readiness">عرض المزيد (+200)</button>
            <button class="p1-btn gold" data-p1-all="readiness">عرض الكل (${fmt(list.length)})</button>
          </div>` : ""}
      </div>`;
  }

  function calcRadarStrikeCost() {
    const prices = p1.radar?.prices || {};
    const cfg = p1.radarNet || { attack: 120, ammoType: "lightAmmo", foodType: "bread", pillBonus: 0, contractPer1k: 0, includeLoot: true };
    const ammoMult = { none: 1, lightAmmo: 1.1, ammo: 1.25, heavyAmmo: 1.45 }[cfg.ammoType] || 1;
    const ammoPrice = cfg.ammoType === "none" ? 0 : Number(prices[cfg.ammoType] ?? { lightAmmo: 0.21, ammo: 0.82, heavyAmmo: 3.12 }[cfg.ammoType]);
    const foodPrice = Number(prices[cfg.foodType] ?? { bread: 1.58, steak: 3.73, cookedFish: 8.29 }[cfg.foodType]);
    const foodHealPct = { bread: 10, steak: 20, cookedFish: 35 }[cfg.foodType] || 10;
    const avgHitDmg = Math.max(10, Number(cfg.attack || 120) * ammoMult * (1 + Number(cfg.pillBonus || 0) / 100));
    const foodCostPerHit = (10 / foodHealPct) * foodPrice;
    const costPerHit = ammoPrice + foodCostPerHit;
    const costPer1k = costPerHit / (avgHitDmg / 1000);
    return { avgHitDmg, ammoPrice, foodPrice, costPerHit, costPer1k };
  }

  function calcSideProfit(side, strike) {
    const cfg = p1.radarNet || { contractPer1k: 0, includeLoot: true };
    const bountyPer1k = Number(side.moneyPer1kDamages || 0);
    const contractPer1k = Math.max(0, Number(cfg.contractPer1k || 0));
    const lootPer1k = cfg.includeLoot ? Number(side.loot?.estLootPer1k || 0) : 0;
    const revPer1k = bountyPer1k + contractPer1k + lootPer1k;
    const netPer1k = revPer1k - strike.costPer1k;
    const roiPct = strike.costPer1k > 0 ? (netPer1k / strike.costPer1k) * 100 : 0;
    return { bountyPer1k, contractPer1k, lootPer1k, revPer1k, netPer1k, roiPct };
  }

  /* ===================== TAB 2: EASY LOOT & NET PROFIT RADAR ===================== */
  function renderRadar() {
    const curUid = p1.helpers.getProfile?.()?._id || "";
    if ((!p1.radar && !p1.radarLoading && !p1.radarErr) || (p1.radar && curUid !== p1.radarUserId && !p1.radarLoading)) {
      fetchRadar(false);
    }
    if (p1.radarLoading && !p1.radar) {
      return `<div class="panel p1-loading"><div class="spinner" style="margin:0 auto 12px"></div><p>جاري مسح المعارك الحية لحساب أقل دامج للوت وصافي الربح لكل جبهة...</p></div>`;
    }
    if (p1.radarErr && !p1.radar) {
      return `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(p1.radarErr)}</p><button class="p1-btn primary" data-p1-refresh="radar" style="margin-top:10px">إعادة المحاولة</button></div>`;
    }
    const s = p1.radar.summary;
    const cfg = p1.radarNet;
    const strike = calcRadarStrikeCost();

    const enriched = p1.radar.battles.map((b) => {
      const atkNet = calcSideProfit(b.attacker, strike);
      const defNet = calcSideProfit(b.defender, strike);
      const bestSide = atkNet.netPer1k >= defNet.netPer1k ? "attacker" : "defender";
      const bestNetPer1k = Math.max(atkNet.netPer1k, defNet.netPer1k);
      return { ...b, atkNet, defNet, bestSide, bestNetPer1k };
    });

    const profitableCount = enriched.filter((b) => b.bestNetPer1k > 0).length;
    const bestOverallNet = enriched.length ? Math.max(...enriched.map((b) => b.bestNetPer1k)) : null;

    const kpis = `
      <div class="p1-kpi-grid">
        <div class="p1-kpi ${bestOverallNet !== null && bestOverallNet > 0 ? "emerald" : "crimson"}">
          <span class="p1-kpi-label">أعلى صافي ربح / 1K</span>
          <span class="p1-kpi-val mono ${bestOverallNet !== null && bestOverallNet > 0 ? "emerald-text" : "crimson-text"}">${bestOverallNet !== null ? `${bestOverallNet >= 0 ? "+" : ""}$${bestOverallNet.toFixed(2)}` : "—"}</span>
          <span class="p1-kpi-sub">بونتي + عقود + لوت − تكلفة</span>
        </div>
        <div class="p1-kpi gold">
          <span class="p1-kpi-label">جبهات مربحة الآن</span>
          <span class="p1-kpi-val gold-text">${fmt(profitableCount)}</span>
          <span class="p1-kpi-sub">من أصل ${fmt(s.activeScanned)} معركة ممسوحة</span>
        </div>
        <div class="p1-kpi cyan">
          <span class="p1-kpi-label">تكلفة الضربة / 1K ضرر</span>
          <span class="p1-kpi-val mono">$${strike.costPer1k.toFixed(2)}</span>
          <span class="p1-kpi-sub">ضربة واحدة: $${strike.costPerHit.toFixed(2)} (${fmtShort(strike.avgHitDmg)} dmg)</span>
        </div>
        <div class="p1-kpi emerald"><span class="p1-kpi-label">معارك العراق / بونتي</span><span class="p1-kpi-val emerald-text">${fmt(s.iraqCount)} / ${fmt(s.bountyCount)}</span><span class="p1-kpi-sub">مجموع البونتي: $${fmtShort(s.totalBountyPool)}</span></div>
        <div class="p1-kpi"><span class="p1-kpi-label">أسهل عتبة لوت</span><span class="p1-kpi-val mono">${s.lowestLootDmg ? fmtShort(s.lowestLootDmg) : "—"}</span><span class="p1-kpi-sub">أفضل بونتي: $${s.bestRate.toFixed(3)}/1K</span></div>
      </div>`;

    let battles = [...enriched];
    if (p1.radarFilter === "iraq") battles = battles.filter((b) => b.isIraq);
    else if (p1.radarFilter === "pasta") battles = battles.filter((b) => b.isPasta);
    else if (p1.radarFilter === "bounty") battles = battles.filter((b) => b.hasBounty);
    else if (p1.radarFilter === "profitable") battles = battles.filter((b) => b.bestNetPer1k > 0);

    battles.sort((a, b) => {
      if (p1.radarSort === "netProfit") return b.bestNetPer1k - a.bestNetPer1k;
      if (p1.radarSort === "easiest") return (a.easiestLootDmg ?? 1e15) - (b.easiestLootDmg ?? 1e15);
      if (p1.radarSort === "bounty") return b.maxBountyRate - a.maxBountyRate || b.totalBountyPool - a.totalBountyPool;
      if (p1.radarSort === "active") return b.totalDmg - a.totalDmg;
      return (b.isIraq ? 1 : 0) - (a.isIraq ? 1 : 0) || b.bestNetPer1k - a.bestNetPer1k;
    });

    const sideHtml = (side, netObj, label, isBest) => {
      const l = side.loot;
      const my = l.myEntry;
      const pos = netObj.netPer1k >= 0;
      return `
        <div class="p1-side-box ${isBest && pos ? "p1-side-best" : ""}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <span style="display:flex;align-items:center;gap:5px;font-weight:700;font-size:0.82rem">
              ${side.code ? `<img src="${flagUrl(side.code)}" alt="" class="flag-xs" />` : ""}
              ${esc(side.name)}
            </span>
            <span style="font-size:0.7rem;color:var(--text-muted)">${isBest ? "★ " : ""}${label}</span>
          </div>
          <div class="p1-net-strip ${pos ? "pos" : "neg"}">
            <span>صافي / 1K</span>
            <strong class="mono">${pos ? "+" : ""}$${netObj.netPer1k.toFixed(2)} (${netObj.roiPct >= 0 ? "+" : ""}${Math.round(netObj.roiPct)}%)</strong>
          </div>
          <div class="p1-net-breakdown mono">
            <span>بونتي: $${netObj.bountyPer1k.toFixed(2)}</span>
            <span>عقود: $${netObj.contractPer1k.toFixed(2)}</span>
            <span>لوت: $${netObj.lootPer1k.toFixed(2)}</span>
            <span>تكلفة: -$${strike.costPer1k.toFixed(2)}</span>
          </div>
          <div style="font-size:0.75rem;display:flex;justify-content:space-between">
            <span class="muted">الدامج:</span><strong class="mono">${fmtShort(side.damages)} (${side.pct}%)</strong>
          </div>
          ${(side.countryOrdersCount || side.muOrdersCount) ? `
            <div style="display:flex;gap:4px;flex-wrap:wrap">
              ${side.hasIraqOrder ? `<span class="p1-badge buff" style="font-size:0.64rem">أمر العراق</span>` : ""}
              ${side.countryOrdersCount ? `<span class="p1-badge ready" style="font-size:0.64rem">${side.countryOrdersCount} أمر دولة</span>` : ""}
              ${side.muOrdersCount ? `<span class="p1-badge muted" style="font-size:0.64rem">${side.muOrdersCount} أمر MU</span>` : ""}
            </div>` : ""}
          <div style="font-size:0.75rem;display:flex;justify-content:space-between">
            <span class="muted">🎁 أسهل لوت:</span>
            <strong class="mono ${l.minLootDmg !== null ? "emerald-text" : ""}">${l.minLootDmg !== null ? fmtShort(l.minLootDmg) : "—"}</strong>
          </div>
          ${l.tiers.length ? `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:2px">
            ${l.tiers.slice(0, 3).map((t) => `<span class="p1-badge p1-tier-${t.tier}" style="font-size:0.68rem">T${t.tier}: ${fmtShort(t.minDmg)} (${t.count})</span>`).join("")}
          </div>` : ""}
          ${my ? `<div style="font-size:0.72rem;border-top:1px solid var(--border-subtle);padding-top:4px;margin-top:2px">
            🎯 ترتيبك: <strong class="mono">#${my.rank}</strong> (${fmtShort(my.damage)}) ${my.hasLoot ? `<span class="p1-badge buff" style="font-size:0.66rem">لوت ✓</span>` : `<span class="p1-badge none" style="font-size:0.66rem">خارج اللوت</span>`}
          </div>` : ""}
        </div>`;
    };

    const netBar = `
      <div class="panel p1-net-bar" style="margin-bottom:14px">
        <div class="p1-net-bar-title">
          <strong>💹 حاسبة صافي ربح الجبهة (بونتي + عقود + لوت − تكلفة الضربة)</strong>
          <span class="muted" style="font-size:0.76rem">أسعار السوق الحية: خبز $${(p1.radar.prices?.bread ?? 1.58).toFixed(2)} · ذخيرة خفيفة $${(p1.radar.prices?.lightAmmo ?? 0.21).toFixed(2)} · متوسطة $${(p1.radar.prices?.ammo ?? 0.82).toFixed(2)}</span>
        </div>
        <div class="p1-net-controls">
          <label class="p1-nc"><span>الهجوم (Attack)</span><input type="number" class="p1-input mono" id="p1-rn-atk" value="${cfg.attack}" /></label>
          <label class="p1-nc"><span>الذخيرة</span>
            <select class="p1-select" id="p1-rn-ammo">
              <option value="none" ${cfg.ammoType === "none" ? "selected" : ""}>بدون ذخيرة</option>
              <option value="lightAmmo" ${cfg.ammoType === "lightAmmo" ? "selected" : ""}>خفيفة (+10%)</option>
              <option value="ammo" ${cfg.ammoType === "ammo" ? "selected" : ""}>متوسطة (+25%)</option>
              <option value="heavyAmmo" ${cfg.ammoType === "heavyAmmo" ? "selected" : ""}>ثقيلة (+45%)</option>
            </select>
          </label>
          <label class="p1-nc"><span>الأكل</span>
            <select class="p1-select" id="p1-rn-food">
              <option value="bread" ${cfg.foodType === "bread" ? "selected" : ""}>خبز (+10% HP)</option>
              <option value="steak" ${cfg.foodType === "steak" ? "selected" : ""}>ستيك (+20% HP)</option>
              <option value="cookedFish" ${cfg.foodType === "cookedFish" ? "selected" : ""}>سمك (+35% HP)</option>
            </select>
          </label>
          <label class="p1-nc"><span>الحبة</span>
            <select class="p1-select" id="p1-rn-pill">
              <option value="0" ${cfg.pillBonus === 0 ? "selected" : ""}>بدون حبة</option>
              <option value="20" ${cfg.pillBonus === 20 ? "selected" : ""}>+20%</option>
              <option value="35" ${cfg.pillBonus === 35 ? "selected" : ""}>+35%</option>
            </select>
          </label>
          <label class="p1-nc"><span>عقد إضافي ($/1K)</span><input type="number" step="0.05" min="0" class="p1-input mono" id="p1-rn-contract" value="${cfg.contractPer1k}" /></label>
          <label class="p1-nc-check"><input type="checkbox" id="p1-rn-loot" ${cfg.includeLoot ? "checked" : ""} /> <span>احتساب اللوت المقدّر</span></label>
        </div>
      </div>`;

    return kpis + netBar + `
      <div class="panel" style="margin-bottom:14px">
        <div class="p1-toolbar" style="margin-bottom:8px">
          <div class="p1-chip-row" style="margin-bottom:0">
            <button class="p1-chip ${p1.radarFilter === "all" ? "active" : ""}" data-p1-bfilter="all">الكل (${enriched.length})</button>
            <button class="p1-chip ${p1.radarFilter === "profitable" ? "active" : ""}" data-p1-bfilter="profitable">💹 مربحة فقط (${profitableCount})</button>
            <button class="p1-chip ${p1.radarFilter === "iraq" ? "active" : ""}" data-p1-bfilter="iraq">🇮🇶 العراق (${s.iraqCount})</button>
            <button class="p1-chip ${p1.radarFilter === "pasta" ? "active" : ""}" data-p1-bfilter="pasta">تحالف P.A.S.T.A. (${s.pastaCount})</button>
            <button class="p1-chip ${p1.radarFilter === "bounty" ? "active" : ""}" data-p1-bfilter="bounty">💰 بونتي نشط (${s.bountyCount})</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <select class="p1-select" id="p1-radar-sort">
              <option value="netProfit" ${p1.radarSort === "netProfit" ? "selected" : ""}>ترتيب: أعلى صافي ربح</option>
              <option value="easiest" ${p1.radarSort === "easiest" ? "selected" : ""}>ترتيب: أسهل لوت</option>
              <option value="bounty" ${p1.radarSort === "bounty" ? "selected" : ""}>ترتيب: أعلى بونتي</option>
              <option value="iraq" ${p1.radarSort === "iraq" ? "selected" : ""}>ترتيب: العراق أولاً</option>
              <option value="active" ${p1.radarSort === "active" ? "selected" : ""}>ترتيب: الأعلى دامجاً</option>
            </select>
            <button class="p1-btn gold" data-p1-copy="radar">📋 نسخ لديسكورد</button>
            <button class="p1-btn" data-p1-refresh="radar">↻ تحديث</button>
          </div>
        </div>
        ${curUid ? `<div class="p1-note" style="margin-bottom:0">تم ربط الرادار بحسابك المسجّل — إذا كنت مشاركاً في أي معركة سيظهر ترتيبك وحالة اللوت مباشرة داخل البطاقة.</div>` : `<div class="p1-note" style="margin-bottom:0">سجّل اسم لاعبك في الشريط العلوي ليظهر ترتيبك الشخصي وحالة اللوت بكل معركة تلقائياً!</div>`}
      </div>
      <div class="p1-radar-grid">
        ${battles.length === 0
          ? `<div class="panel" style="grid-column:1/-1;text-align:center">لا توجد معارك مطابقة لهذا الفلتر حالياً.</div>`
          : battles.map((b) => `
            <div class="p1-battle-card ${b.isIraq ? "iraq" : b.bestNetPer1k > 0 ? "profitable" : b.hasBounty ? "bounty" : ""}">
              <div class="p1-battle-head">
                <strong style="font-size:0.9rem">📍 ${esc(b.regionName)}</strong>
                <div style="display:flex;gap:4px;flex-wrap:wrap">
                  ${b.bestNetPer1k > 0 ? `<span class="p1-badge buff mono">+$${b.bestNetPer1k.toFixed(2)}/1K</span>` : ""}
                  ${b.isIraq ? `<span class="p1-badge buff">العراق</span>` : ""}
                  ${b.isPasta && !b.isIraq ? `<span class="p1-badge ready">P.A.S.T.A.</span>` : ""}
                  ${b.hasBounty ? `<span class="p1-badge gold">بونتي</span>` : ""}
                  <span class="p1-badge muted">جولة ${b.roundNumber}</span>
                </div>
              </div>
              <div class="p1-tug"><div class="p1-tug-atk" style="width:${b.attacker.pct}%"></div><div class="p1-tug-def" style="width:${b.defender.pct}%"></div></div>
              <div class="p1-side-grid">
                ${sideHtml(b.attacker, b.atkNet, "مهاجم", b.bestSide === "attacker")}
                ${sideHtml(b.defender, b.defNet, "مدافع", b.bestSide === "defender")}
              </div>
            </div>`).join("")}
      </div>`;
  }

  /* ===================== TAB 3: NEWCOMER AUDITOR + NON-DONORS ===================== */
  function renderNewcomers() {
    if (!p1.newcomers && !p1.newcomersLoading && !p1.newcomersErr) fetchNewcomers(false);
    if (p1.newcomersLoading && !p1.newcomers) {
      return `<div class="panel p1-loading"><div class="spinner" style="margin:0 auto 12px"></div><p>جاري تدقيق جميع لاعبي العراق وفحص كل سجلات التبرعات وترشيح الوحدات العسكرية...</p></div>`;
    }
    if (p1.newcomersErr && !p1.newcomers) {
      return `<div class="panel" style="text-align:center"><p class="crimson-text">${esc(p1.newcomersErr)}</p><button class="p1-btn primary" data-p1-refresh="newcomers" style="margin-top:10px">إعادة المحاولة</button></div>`;
    }
    const s = p1.newcomers.summary;
    const subtabs = `
      <div class="p1-toolbar">
        <div class="p1-subtabs">
          <button class="p1-subtab ${p1.newcomersSub === "audit" ? "active" : ""}" data-p1-nsub="audit">🎓 مدقق الجدد (${fmt(s.scannedNewcomers)})</button>
          <button class="p1-subtab ${p1.newcomersSub === "nondonors" ? "active" : ""}" data-p1-nsub="nondonors">💸 غير المتبرعين (${fmt(s.nonDonorsWeek)} أسبوع)</button>
        </div>
        <button class="p1-btn" data-p1-refresh="newcomers">↻ تحديث</button>
      </div>`;

    if (p1.newcomersSub === "nondonors") {
      const pool = p1.newcomers.nonDonorPool;
      const q = p1.nonDonorSearch.trim().toLowerCase();
      const filtered = pool.filter((p) => {
        if (p1.nonDonorRange === "week" && p.donatedWeek) return false;
        if (p1.nonDonorRange === "month" && p.donatedMonth) return false;
        if (p1.nonDonorRange === "all" && p.donatedEverInScan) return false;
        if (q && !p.username.toLowerCase().includes(q)) return false;
        return true;
      });
      const visible = filtered.slice(0, p1.nonDonorLimit);

      return subtabs + `
        <div class="p1-kpi-grid">
          <div class="p1-kpi"><span class="p1-kpi-label">المقاتلون المفحوصون</span><span class="p1-kpi-val">${fmt(s.activeTracked)}</span><span class="p1-kpi-sub">من أصل ${fmt(s.totalCitizens ?? s.activeTracked)} مواطن عراقي</span></div>
          <div class="p1-kpi crimson"><span class="p1-kpi-label">لم يتبرعوا هذا الأسبوع</span><span class="p1-kpi-val crimson-text">${fmt(s.nonDonorsWeek)}</span><span class="p1-kpi-sub">آخر 7 أيام</span></div>
          <div class="p1-kpi gold"><span class="p1-kpi-label">لم يتبرعوا هذا الشهر</span><span class="p1-kpi-val gold-text">${fmt(s.nonDonorsMonth)}</span><span class="p1-kpi-sub">آخر 30 يوم</span></div>
          <div class="p1-kpi"><span class="p1-kpi-label">سجلات التبرع الممسوحة</span><span class="p1-kpi-val">${fmt(s.donationsScanned)}</span><span class="p1-kpi-sub">${s.donationsExhausted ? "مسح كامل للسجل ✓" : `${s.donationPagesScanned} صفحات`}</span></div>
        </div>
        <div class="p1-note">شفافية البيانات: تم فحص <strong>${fmt(s.donationsScanned)}</strong> سجل تبرع من خزينة العراق (${s.donationsExhausted ? "السجل الكامل" : s.donationPagesScanned + " صفحة"}) ومطابقتها مع <strong>${fmt(s.activeTracked)}</strong> مواطن عراقي بدون أي حد.</div>
        <div class="p1-toolbar">
          <div class="p1-chip-row" style="margin-bottom:0">
            <button class="p1-chip ${p1.nonDonorRange === "week" ? "active" : ""}" data-p1-ndrange="week">لم يتبرعوا هذا الأسبوع (${fmt(s.nonDonorsWeek)})</button>
            <button class="p1-chip ${p1.nonDonorRange === "month" ? "active" : ""}" data-p1-ndrange="month">هذا الشهر (${fmt(s.nonDonorsMonth)})</button>
            <button class="p1-chip ${p1.nonDonorRange === "all" ? "active" : ""}" data-p1-ndrange="all">أبداً ضمن المسح (${fmt(s.nonDonorsAll)})</button>
          </div>
          <button class="p1-btn gold" data-p1-copy="nondonors">📋 نسخ القائمة لديسكورد</button>
        </div>
        <div class="p1-search-row">
          <input class="p1-input" id="p1-nondonor-search" placeholder="ابحث باسم اللاعب..." value="${esc(p1.nonDonorSearch)}" />
        </div>
        <div class="p1-table-wrap">
          <table class="p1-table">
            <thead><tr><th>اللاعب</th><th>المستوى</th><th>دامج الأسبوع</th><th>الثروة</th><th>إجمالي تبرعه</th><th>آخر تبرع</th><th>بطاقة</th></tr></thead>
            <tbody>
              ${visible.map((p) => `<tr>
                <td><div style="display:flex;align-items:center;gap:8px">${avatarImg(p, "avatar-xs")}<strong>${esc(p.username)}</strong></div></td>
                <td class="mono">${p.level}</td>
                <td class="mono gold-text">${fmtShort(p.weeklyDmg)}</td>
                <td class="mono">${fmtShort(p.wealth)}</td>
                <td class="mono ${p.donatedTotal > 0 ? "emerald-text" : "muted"}">${p.donatedTotal > 0 ? fmtShort(p.donatedTotal) : "0"}</td>
                <td style="font-size:0.78rem;color:var(--text-muted)">${p.lastDonationAt ? timeAgo(p.lastDonationAt) : "لم يُرصد"}</td>
                <td><button class="p1-btn xs" data-p1-card-id="${esc(p._id)}" data-p1-card-src="nondonor">🖼 PNG</button></td>
              </tr>`).join("")}
            </tbody>
          </table>
          ${filtered.length > p1.nonDonorLimit ? `
            <div class="p1-load-more">
              <span>عرض ${fmt(visible.length)} من أصل ${fmt(filtered.length)} لاعب</span>
              <button class="p1-btn" data-p1-more="nondonor">عرض المزيد (+200)</button>
              <button class="p1-btn gold" data-p1-all="nondonor">عرض الكل (${fmt(filtered.length)})</button>
            </div>` : ""}
        </div>`;
    }

    // Newcomer audit with MU recommendations
    const q = p1.auditSearch.trim().toLowerCase();
    const list = p1.newcomers.newcomers.filter((n) => {
      if (p1.auditFilter === "issues" && !n.hasIssues) return false;
      if (p1.auditFilter === "no_mu" && !!n.muId) return false;
      if (["opened_cases", "expensive_gear", "skill_mismatch", "inactive"].includes(p1.auditFilter)) {
        if (!n.issues.some((i) => i.code === p1.auditFilter)) return false;
      }
      if (q && !n.username.toLowerCase().includes(q)) return false;
      return true;
    });
    const visibleNew = list.slice(0, p1.auditLimit);
    const muRecSum = p1.newcomers.muRecommendationSummary || null;

    const filters = [
      ["issues", `عندهم أخطاء (${fmt(s.withIssues)})`],
      ["all", `الكل (${fmt(s.scannedNewcomers)})`],
      ["opened_cases", `فتح صناديق (${fmt(s.openedCases)})`],
      ["expensive_gear", `عتاد غالي T3+ (${fmt(s.expensiveGear)})`],
      ["skill_mismatch", `توزيع مهارات غلط (${fmt(s.skillMismatch)})`],
      ["no_mu", `بدون وحدة (${fmt(s.noMu)})`],
      ["inactive", `منقطع (${fmt(s.inactive)})`],
    ];

    return subtabs + `
      <div class="p1-kpi-grid">
        <div class="p1-kpi"><span class="p1-kpi-label">اللاعبون المفحوصون</span><span class="p1-kpi-val">${fmt(s.scannedNewcomers)}</span><span class="p1-kpi-sub">فحص عتاد لـ ${fmt(s.gearCheckedCount)} لاعب</span></div>
        <div class="p1-kpi crimson"><span class="p1-kpi-label">بحاجة توجيه</span><span class="p1-kpi-val crimson-text">${fmt(s.withIssues)}</span><span class="p1-kpi-sub">${Math.round((s.withIssues / Math.max(1, s.scannedNewcomers)) * 100)}%</span></div>
        <div class="p1-kpi gold"><span class="p1-kpi-label">فتحوا صناديق</span><span class="p1-kpi-val gold-text">${fmt(s.openedCases)}</span><span class="p1-kpi-sub">بدل بيعها للسيولة</span></div>
        <div class="p1-kpi"><span class="p1-kpi-label">عتاد غالي T3+</span><span class="p1-kpi-val">${fmt(s.expensiveGear)}</span><span class="p1-kpi-sub">بالمستويات الأولى</span></div>
        <div class="p1-kpi"><span class="p1-kpi-label">بدون وحدة (MU)</span><span class="p1-kpi-val">${fmt(s.noMu)}</span><span class="p1-kpi-sub">${muRecSum ? `مقاعد متاحة: ${fmt(muRecSum.totalOpenSlots)}` : "ترشيح تلقائي"}</span></div>
      </div>
      ${muRecSum ? `
        <div class="p1-note">
          🪖 <strong>خوارزمية ترشيح الوحدات العسكرية:</strong>
          تم توزيع <strong>${fmt(muRecSum.assignedCount)}</strong> لاعب (الأعلى مستوى أولاً) بالتناوب على <strong>${fmt(muRecSum.openMusCount)}</strong> وحدة عراقية شاغرة (حد 25 عضو/وحدة). ${muRecSum.leftUnassignedDueToFull > 0 ? `اللاعبون الأقل مستوى (<strong>${fmt(muRecSum.leftUnassignedDueToFull)}</strong>) بدون ترشيح لاكتمال الوحدات 25/25.` : "توجد مقاعد شاغرة للجميع!"}
        </div>` : ""}
      <div class="p1-toolbar">
        <div class="p1-chip-row" style="margin-bottom:0">
          ${filters.map(([k, lbl]) => `<button class="p1-chip ${p1.auditFilter === k ? "active" : ""}" data-p1-afilter="${k}">${lbl}</button>`).join("")}
        </div>
        <button class="p1-btn gold" data-p1-copy="audit">📋 نسخ تقرير الجدد لديسكورد</button>
      </div>
      <div class="p1-search-row">
        <input class="p1-input" id="p1-audit-search" placeholder="ابحث باسم اللاعب..." value="${esc(p1.auditSearch)}" />
      </div>
      <div class="p1-table-wrap">
        <table class="p1-table">
          <thead><tr><th>اللاعب</th><th>المستوى</th><th>الوحدة المرشحة</th><th>صناديق مفتوحة</th><th>الثروة</th><th>الأخطاء المكتشفة</th><th>إجراء</th></tr></thead>
          <tbody>
            ${visibleNew.map((n) => `<tr>
              <td><div style="display:flex;align-items:center;gap:8px">${avatarImg(n, "avatar-xs")}<div><strong>${esc(n.username)}</strong><div style="font-size:0.71rem;color:var(--text-muted)">آخر ظهور: ${timeAgo(n.lastConnectionAt)}</div></div></div></td>
              <td class="mono">${n.level}</td>
              <td>${n.muId ? `<span class="p1-badge buff" style="font-size:0.7rem">مجنّد ✓</span>` : recMuBadge(n)}</td>
              <td class="mono ${n.casesOpened > 0 ? "gold-text" : ""}">${n.casesOpened}</td>
              <td class="mono">${fmtShort(n.wealth)}</td>
              <td style="white-space:normal;min-width:220px"><div class="p1-issues">${n.issues.length ? n.issues.map((i) => `<span class="p1-badge ${i.severity}" title="${esc(i.detail)}">${esc(i.label)}</span>`).join("") : `<span class="p1-badge buff">ممتاز ✓</span>`}</div></td>
              <td>
                <div style="display:flex;gap:4px">
                  <button class="p1-btn xs gold" data-p1-guide="${esc(n._id)}" title="نسخ رسالة توجيه مخصصة">رسالة</button>
                  <button class="p1-btn xs" data-p1-card-id="${esc(n._id)}" data-p1-card-src="audit">PNG</button>
                </div>
              </td>
            </tr>`).join("")}
          </tbody>
        </table>
        ${list.length > p1.auditLimit ? `
          <div class="p1-load-more">
            <span>عرض ${fmt(visibleNew.length)} من أصل ${fmt(list.length)} لاعب</span>
            <button class="p1-btn" data-p1-more="audit">عرض المزيد (+200)</button>
            <button class="p1-btn gold" data-p1-all="audit">عرض الكل (${fmt(list.length)})</button>
          </div>` : ""}
      </div>`;
  }

  /* ===================== SHAREABLE PLAYER CARD PNG (CANVAS RTL 2X) ===================== */
  function loadImage(src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  async function drawPlayerCard(canvas, player) {
    const W = 900, H = 520;
    const dpr = 2;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#081812");
    bg.addColorStop(0.55, "#0f2c22");
    bg.addColorStop(1, "#091510");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(760, 90, 10, 760, 90, 320);
    glow.addColorStop(0, "rgba(212, 165, 58, 0.24)");
    glow.addColorStop(1, "rgba(212, 165, 58, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(212, 165, 58, 0.55)";
    ctx.lineWidth = 2.5;
    roundRect(ctx, 18, 18, W - 36, H - 36, 22);
    ctx.stroke();

    ctx.save();
    roundRect(ctx, 40, 34, 170, 8, 4);
    ctx.clip();
    ctx.fillStyle = "#ce1126"; ctx.fillRect(40, 34, 57, 8);
    ctx.fillStyle = "#ffffff"; ctx.fillRect(97, 34, 56, 8);
    ctx.fillStyle = "#000000"; ctx.fillRect(153, 34, 57, 8);
    ctx.restore();

    ctx.direction = "ltr";
    ctx.textAlign = "left";
    ctx.fillStyle = "#f0c65f";
    ctx.font = "800 18px Cairo, sans-serif";
    ctx.fillText("7AYAWI · IRAQ WARERA", 42, 68);
    ctx.fillStyle = "rgba(238,245,241,0.65)";
    ctx.font = "600 13px Cairo, sans-serif";
    ctx.fillText("P.A.S.T.A. ALLIANCE · LIVE DATA", 42, 90);

    const [avatar, flag] = await Promise.all([
      loadImage(player.avatarUrl ? proxyImg(player.avatarUrl) : ""),
      loadImage(proxyImg("https://flagcdn.com/w80/iq.png")),
    ]);

    const avX = W - 110, avY = 135, avR = 54;
    ctx.save();
    ctx.beginPath();
    ctx.arc(avX, avY, avR + 4, 0, Math.PI * 2);
    ctx.fillStyle = "#d4a53a";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(avX, avY, avR, 0, Math.PI * 2);
    ctx.clip();
    if (avatar) ctx.drawImage(avatar, avX - avR, avY - avR, avR * 2, avR * 2);
    else {
      ctx.fillStyle = "#14533b";
      ctx.fillRect(avX - avR, avY - avR, avR * 2, avR * 2);
      ctx.fillStyle = "#f0c65f";
      ctx.font = "800 42px Cairo, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText((player.username || "I")[0].toUpperCase(), avX, avY + 2);
    }
    ctx.restore();

    if (flag) {
      ctx.save();
      roundRect(ctx, avX - 66, avY + 26, 36, 24, 5);
      ctx.clip();
      ctx.drawImage(flag, avX - 66, avY + 26, 36, 24);
      ctx.restore();
    }

    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 38px Cairo, sans-serif";
    ctx.fillText(player.username || "لاعب عراقي", W - 185, 130);

    const statusLabel = player.pillStatus === "buffed"
      ? `💊 مفعّل Buff (+${player.buffsPct}%)`
      : player.pillStatus === "debuffed"
        ? `⚠ إرهاق Debuff (-${player.debuffsPct}%)`
        : player.isActive ? "🟢 متصل الآن" : "⚪ مواطن عراقي";

    ctx.fillStyle = "#f0c65f";
    ctx.font = "700 18px Cairo, sans-serif";
    ctx.fillText(`المستوى ${player.level ?? 0}  ·  ${player.muName || (player.muId ? "منضم لوحدة عسكرية" : "بدون وحدة")}  ·  ${statusLabel}`, W - 185, 166);

    const stats = [
      { label: "دامج الأسبوع", val: fmtShort(player.weeklyDmg ?? player.rankings?.weeklyUserDamages?.value ?? 0), accent: "#f0c65f" },
      { label: "إجمالي الضرر", val: fmtShort(player.totalDmg ?? player.stats?.damagesCount ?? 0), accent: "#4ade80" },
      { label: "الثروة", val: fmtShort(player.wealth ?? player.rankings?.userWealth?.value ?? 0), accent: "#7dd3fc" },
      { label: "قوة الهجوم", val: fmt(player.attackTotal ?? player.skills?.attack?.total ?? 0), accent: "#fb923c" },
      { label: "الحرجة / الدرع", val: `${player.critChance ?? 0}% / ${player.armor ?? 0}%`, accent: "#c084fc" },
      { label: "صناديق / باونتي", val: `${fmt(player.casesOpened ?? player.rankings?.userCasesOpened?.value ?? 0)} / ${fmtShort(player.bountyValue ?? player.rankings?.userBounty?.value ?? 0)}`, accent: "#eef5f1" },
    ];

    const startX = 46, startY = 228, gap = 16;
    const cardW = (W - startX * 2 - gap * 2) / 3;
    const cardH = 98;
    stats.forEach((st, idx) => {
      const col = 2 - (idx % 3);
      const row = Math.floor(idx / 3);
      const x = startX + col * (cardW + gap);
      const y = startY + row * (cardH + gap);
      ctx.fillStyle = "rgba(17, 36, 29, 0.85)";
      roundRect(ctx, x, y, cardW, cardH, 16);
      ctx.fill();
      ctx.strokeStyle = "rgba(212, 165, 58, 0.22)";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.direction = "rtl";
      ctx.textAlign = "right";
      ctx.fillStyle = "#9eb5aa";
      ctx.font = "600 15px Cairo, sans-serif";
      ctx.fillText(st.label, x + cardW - 18, y + 32);

      ctx.direction = "ltr";
      ctx.textAlign = "right";
      ctx.fillStyle = st.accent;
      ctx.font = "800 28px IBM Plex Mono, Cairo, monospace";
      ctx.fillText(st.val, x + cardW - 18, y + 74);
    });

    ctx.fillStyle = "rgba(255,255,255,0.52)";
    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.font = "600 14px Cairo, sans-serif";
    ctx.fillText("تم التوليد من موقع العراق (7ayawi)", W - 46, H - 40);
    ctx.direction = "ltr";
    ctx.textAlign = "left";
    ctx.fillText(new Date().toLocaleDateString("en-GB"), 46, H - 40);
  }

  function openCardModal(player) {
    if (!player) return;
    document.getElementById("p1-card-modal")?.remove();
    const wrap = document.createElement("div");
    wrap.id = "p1-card-modal";
    wrap.className = "p1-modal-backdrop";
    wrap.innerHTML = `
      <div class="p1-modal">
        <div class="p1-modal-head">
          <h3 style="margin:0;font-size:1.05rem">🖼 بطاقة اللاعب الجاهزة لديسكورد — ${esc(player.username)}</h3>
          <button class="p1-btn xs" id="p1-card-close">✕ إغلاق</button>
        </div>
        <div class="p1-card-canvas-wrap">
          <canvas id="p1-card-canvas"></canvas>
        </div>
        <div class="p1-modal-actions">
          <button class="p1-btn gold" id="p1-card-copy">📋 نسخ الصورة لديسكورد</button>
          <button class="p1-btn primary" id="p1-card-dl">⬇ تحميل PNG</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);

    const canvas = document.getElementById("p1-card-canvas");
    drawPlayerCard(canvas, player);

    const close = () => wrap.remove();
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    document.getElementById("p1-card-close").addEventListener("click", close);

    document.getElementById("p1-card-dl").addEventListener("click", () => {
      const a = document.createElement("a");
      a.download = `7ayawi-${(player.username || "player").replace(/[^a-zA-Z0-9_-]/g, "_")}.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
      toast("تم تحميل البطاقة بصيغة PNG!");
    });

    document.getElementById("p1-card-copy").addEventListener("click", async () => {
      try {
        const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
        if (blob && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          toast("تم نسخ الصورة! الصقها مباشرة في ديسكورد (Ctrl+V)");
          return;
        }
        toast("متصفحك لا يدعم نسخ الصور مباشرة — استخدم زر التحميل PNG.");
      } catch {
        toast("تعذّر نسخ الصورة تلقائياً — استخدم زر تحميل PNG.");
      }
    });
  }

  /* ===================== DISCORD COPY BUILDERS ===================== */
  function handleCopy(kind) {
    if (kind === "readiness" && p1.readiness) {
      const r = p1.readiness.readiness;
      const peakLine = r.peakDebuffHour ? `• ⏱️ ذروة عودة الديبف: بعد **+${r.peakDebuffHour.hourOffset}س** (**${r.peakDebuffHour.count}** لاعب)` : null;
      const depCount = (p1.readiness.departedPlayers || []).length;
      const txt = [
        `📊 **تقرير جاهزية الحبوب والهجوم — العراق**`,
        `• إجمالي اللاعبين المفحوصين: **${r.sampledPlayers}** لاعب (${r.activeNow} نشط · عمل 24س: ${r.worked24h ?? 0})`,
        `• 💊 مفعّل Buff: **${r.buffed}** (${r.buffedPct}%)`,
        `• ⏳ بدون حبة: **${r.noPill}**`,
        `• ⚠ إرهاق Debuff: **${r.debuffed}**`,
        peakLine,
        `• ⚡ جاهزون للضرب (HP≥50% + أكل): **${r.readyToFight}** (${r.readyPct}%)`,
        `• 💸 ثروة < 2K: **${r.lowWealth}** (${r.lowWealthPct}%) | بدون وحدة: **${r.noMu}**${depCount ? ` | مغادرون: **${depCount}**` : ""}`,
        `🔗 موقع العراق (7ayawi)`,
      ].filter(Boolean).join("\n");
      copyText(txt);
    } else if (kind === "goals" && p1.readiness) {
      const goals = p1.readiness.dailyGoals || [];
      const lines = goals.map((g) => `• ${g.icon} **${g.label}**: ${g.current}/${g.target} (**${g.pct}%**) — ${g.hint}`);
      copyText(`🎯 **أهداف اليوم التشغيلية — قيادة العراق (7ayawi)**\n${lines.join("\n")}`);
    } else if (kind === "alerts" && p1.readiness) {
      const dep = p1.readiness.departedPlayers || [];
      const unrec = (p1.readiness.unrecruitedTop || []).slice(0, 30);
      const parts = [`🚨 **تقرير غير المجندين وترشيحات الوحدات — العراق (7ayawi)**`];
      if (dep.length) {
        parts.push(`**🚩 مغادرون / تغيير جنسية (${dep.length}):**`);
        dep.slice(0, 15).forEach((d) => parts.push(`• **${d.username}** → ${d.newCountryName} (Lvl ${d.level})`));
      }
      if (unrec.length) {
        parts.push(`**🪖 غير مجندين مع الترشيح المتوازن (الأعلى مستوى أولاً — حد 25/وحدة):**`);
        unrec.forEach((u, i) => {
          const recTxt = u.recommendedMu ? `→ **${u.recommendedMu.name}** (${u.recommendedMu.memberCount}/${u.recommendedMu.capacity})` : "→ *(الوحدات مكتملة)*";
          parts.push(`${i + 1}. **${u.username}** (Lvl ${u.level}) ${recTxt}`);
        });
      }
      copyText(parts.join("\n"));
    } else if (kind === "radar" && p1.radar) {
      const strike = calcRadarStrikeCost();
      const top = p1.radar.battles
        .map((b) => {
          const atk = calcSideProfit(b.attacker, strike);
          const def = calcSideProfit(b.defender, strike);
          const best = atk.netPer1k >= def.netPer1k ? { label: b.attacker.name, ...atk } : { label: b.defender.name, ...def };
          return { b, best };
        })
        .sort((x, y) => y.best.netPer1k - x.best.netPer1k)
        .slice(0, 8);
      const lines = top.map(({ b, best }) => `• **${b.regionName}** (أفضل جانب: ${best.label}) — صافي: \`${best.netPer1k >= 0 ? "+" : ""}$${best.netPer1k.toFixed(2)}/1K\` | بونتي: \`$${best.bountyPer1k.toFixed(2)}\` | لوت: \`$${best.lootPer1k.toFixed(2)}\` | أسهل لوت: \`${b.easiestLootDmg ? fmtShort(b.easiestLootDmg) : "—"}\``);
      copyText(`💹 **رادار الجبهات حسب صافي الربح — العراق (7ayawi)**\nتكلفة الضربة: \`$${strike.costPer1k.toFixed(2)}/1K\` (${p1.radarNet.ammoType} / ${p1.radarNet.foodType})\n${lines.join("\n")}`);
    } else if (kind === "audit" && p1.newcomers) {
      const flagged = p1.newcomers.newcomers.filter((n) => n.hasIssues).slice(0, 25);
      const lines = flagged.map((n) => {
        const rec = n.recommendedMu ? ` | مرشّح لـ: **${n.recommendedMu.name}**` : (!n.muId && n.recommendationStatus === "full" ? " | *(الوحدات مكتملة)*" : "");
        return `• **${n.username}** (Lvl ${n.level}): ${n.issues.map((i) => i.label).join("، ")}${rec}`;
      });
      copyText(`🎓 **مدقق اللاعبين الجدد — وزارة التعليم (العراق)**\n${lines.join("\n")}`);
    } else if (kind === "nondonors" && p1.newcomers) {
      const label = p1.nonDonorRange === "week" ? "هذا الأسبوع" : p1.nonDonorRange === "month" ? "هذا الشهر" : "ضمن المسح";
      const list = p1.newcomers.nonDonorPool
        .filter((p) => (p1.nonDonorRange === "week" ? !p.donatedWeek : p1.nonDonorRange === "month" ? !p.donatedMonth : !p.donatedEverInScan))
        .slice(0, 50);
      const lines = list.map((p, i) => `${i + 1}. **${p.username}** (Lvl ${p.level} · دامج الأسبوع: ${fmtShort(p.weeklyDmg)})`);
      copyText(`💸 **قائمة غير المتبرعين (${label}) — مقاتلو العراق**\n${lines.join("\n")}`);
    }
  }

  /* ===================== DYNAMIC EVENT BINDING ===================== */
  function bindEvents(root) {
    root.querySelectorAll("[data-p1-refresh]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const w = btn.dataset.p1Refresh;
        if (w === "readiness") fetchReadiness(true);
        else if (w === "radar") fetchRadar(true);
        else if (w === "newcomers") fetchNewcomers(true);
      });
    });

    root.querySelectorAll("[data-p1-copy]").forEach((btn) => {
      btn.addEventListener("click", () => handleCopy(btn.dataset.p1Copy));
    });

    root.querySelectorAll("[data-p1-rsub]").forEach((btn) => {
      btn.addEventListener("click", () => { p1.readinessSub = btn.dataset.p1Rsub; p1.helpers.rerender(); });
    });

    // MULTI-SELECT filter toggle
    root.querySelectorAll("[data-p1-rfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.p1Rfilter;
        if (k === "all") {
          p1.readinessFilters.clear();
        } else {
          if (p1.readinessFilters.has(k)) p1.readinessFilters.delete(k);
          else p1.readinessFilters.add(k);
        }
        p1.readinessLimit = 120;
        p1.helpers.rerender();
      });
    });

    root.querySelectorAll("[data-p1-mufilter]").forEach((btn) => {
      btn.addEventListener("click", () => { p1.muFilter = btn.dataset.p1Mufilter; p1.helpers.rerender(); });
    });

    root.querySelectorAll("[data-p1-mu-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.p1MuToggle;
        p1.expandedMu = p1.expandedMu === id ? null : id;
        p1.helpers.rerender();
      });
    });

    root.querySelectorAll("[data-p1-more]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const w = btn.dataset.p1More;
        if (w === "readiness") p1.readinessLimit += 200;
        else if (w === "alerts") p1.alertsLimit += 150;
        else if (w === "audit") p1.auditLimit += 200;
        else if (w === "nondonor") p1.nonDonorLimit += 200;
        p1.helpers.rerender();
      });
    });

    root.querySelectorAll("[data-p1-all]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const w = btn.dataset.p1All;
        if (w === "readiness") p1.readinessLimit = 100000;
        else if (w === "alerts") p1.alertsLimit = 100000;
        else if (w === "audit") p1.auditLimit = 100000;
        else if (w === "nondonor") p1.nonDonorLimit = 100000;
        p1.helpers.rerender();
      });
    });

    const bindSearch = (id, key, resetLimitKey) => {
      const el = root.querySelector(id);
      if (!el) return;
      el.addEventListener("input", (e) => {
        p1[key] = e.target.value;
        if (resetLimitKey) p1[resetLimitKey] = 120;
        const pos = e.target.selectionStart;
        p1.helpers.rerender();
        const next = document.getElementById(id.slice(1));
        if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
      });
    };
    bindSearch("#p1-readiness-search", "readinessSearch", "readinessLimit");
    bindSearch("#p1-mu-search", "muSearch", null);
    bindSearch("#p1-audit-search", "auditSearch", "auditLimit");
    bindSearch("#p1-nondonor-search", "nonDonorSearch", "nonDonorLimit");

    root.querySelectorAll("[data-p1-bfilter]").forEach((btn) => {
      btn.addEventListener("click", () => { p1.radarFilter = btn.dataset.p1Bfilter; p1.helpers.rerender(); });
    });

    const rSort = root.querySelector("#p1-radar-sort");
    if (rSort) rSort.addEventListener("change", (e) => { p1.radarSort = e.target.value; p1.helpers.rerender(); });

    const bindRnNum = (id, key) => {
      const el = root.querySelector(id);
      if (el) el.addEventListener("change", (e) => { p1.radarNet[key] = Number(e.target.value || 0); p1.helpers.rerender(); });
    };
    const bindRnStr = (id, key) => {
      const el = root.querySelector(id);
      if (el) el.addEventListener("change", (e) => { p1.radarNet[key] = e.target.value; p1.helpers.rerender(); });
    };
    bindRnNum("#p1-rn-atk", "attack");
    bindRnStr("#p1-rn-ammo", "ammoType");
    bindRnStr("#p1-rn-food", "foodType");
    bindRnNum("#p1-rn-pill", "pillBonus");
    bindRnNum("#p1-rn-contract", "contractPer1k");
    const rnLoot = root.querySelector("#p1-rn-loot");
    if (rnLoot) rnLoot.addEventListener("change", (e) => { p1.radarNet.includeLoot = Boolean(e.target.checked); p1.helpers.rerender(); });

    root.querySelectorAll("[data-p1-nsub]").forEach((btn) => {
      btn.addEventListener("click", () => { p1.newcomersSub = btn.dataset.p1Nsub; p1.helpers.rerender(); });
    });

    root.querySelectorAll("[data-p1-afilter]").forEach((btn) => {
      btn.addEventListener("click", () => { p1.auditFilter = btn.dataset.p1Afilter; p1.auditLimit = 120; p1.helpers.rerender(); });
    });

    root.querySelectorAll("[data-p1-ndrange]").forEach((btn) => {
      btn.addEventListener("click", () => { p1.nonDonorRange = btn.dataset.p1Ndrange; p1.nonDonorLimit = 120; p1.helpers.rerender(); });
    });

    root.querySelectorAll("[data-p1-guide]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const n = p1.newcomers?.newcomers?.find((x) => x._id === btn.dataset.p1Guide);
        if (!n) return;
        const tips = n.issues.map((i) => `- ${i.label}: ${i.detail}`).join("\n");
        const muLine = n.recommendedMu
          ? `\n🪖 نرشّح لك الانضمام إلى الوحدة العسكرية: **${n.recommendedMu.name}** (${n.recommendedMu.memberCount}/${n.recommendedMu.capacity})`
          : (!n.muId && n.recommendationStatus === "full" ? "\n(الوحدات العراقية مكتملة حالياً 25/25 — سنرشّح لك وحدة فور توفر مقعد)." : "");
        copyText(`أهلاً بك يا **${n.username}** في مجتمع العراق 🇮🇶\nلاحظنا بعض النصائح لتطوير حسابك بسرعة:\n${tips || "- أداؤك ممتاز، استمر!"}${muLine}`);
      });
    });

    root.querySelectorAll("[data-p1-card-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.p1CardId;
        const src = btn.dataset.p1CardSrc;
        let player = null;
        if (src === "readiness") player = p1.readiness?.players?.find((x) => x._id === id);
        else if (src === "audit") player = p1.newcomers?.newcomers?.find((x) => x._id === id);
        else if (src === "nondonor") player = p1.newcomers?.nonDonorPool?.find((x) => x._id === id);
        else if (src === "mu") {
          const mu = p1.readiness?.mus?.find((m) => m._id === btn.dataset.p1MuId);
          player = mu?.members?.find((x) => x._id === id) || p1.readiness?.players?.find((x) => x._id === id);
        }
        if (player) openCardModal(player);
      });
    });
  }

  window.Phase1 = {
    configure(h) { Object.assign(p1.helpers, h); },
    renderReadiness,
    renderRadar,
    renderNewcomers,
    bindEvents,
    openCardModal,
    openNonDonors() {
      p1.newcomersSub = "nondonors";
    },
  };
})();
