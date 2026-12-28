/* Phase 5: Military Unit Leagues & Same-Country Combat Transfer Optimizer */
(function () {
  "use strict";

  let cfg = {
    showToast: () => {},
    rerender: () => {},
    getTab: () => "",
  };

  const state = {
    loading: false,
    error: null,
    data: null,
    subView: "standings", // standings | transfers
    selectedDiv: "all",   // "all" | 0..15
    standingsScope: "ours", // ours | global
    recFilter: "all",     // all | fill | swap | rankup
    search: "",
    enabledCountries: new Set(["iq", "lb", "sa", "ae"]), // default per request; user can toggle Oman (DiMeo Div 15)
    expandedMuId: null,
  };

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const fmt = (n) => Number(n || 0).toLocaleString("en-US");
  const fmtShort = (n) => {
    const v = Number(n || 0);
    const abs = Math.abs(v);
    if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return String(Math.round(v));
  };

  const flagUrl = (code) => {
    const c = String(code || "").trim().toLowerCase();
    return /^[a-z]{2}$/.test(c) ? `https://flagcdn.com/w40/${c}.png` : "";
  };

  const divShort = (d) => (Number(d) === 15 ? "Master 15" : `Div ${d}`);

  const muLogoHtml = (mu) => {
    const initial = esc(String(mu.name || "M").trim().slice(0, 2).toUpperCase());
    if (mu.avatarUrl) {
      return `<img class="p5-mu-logo" src="/api/img-proxy?url=${encodeURIComponent(mu.avatarUrl)}" alt="${esc(mu.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'" /><span class="p5-mu-fallback" style="display:none">${initial}</span>`;
    }
    return `<span class="p5-mu-fallback">${initial}</span>`;
  };

  const memAvatarHtml = (mem) => {
    const initial = esc(String(mem.username || "?").trim().slice(0, 2).toUpperCase());
    if (mem.avatarUrl) {
      return `<img class="p5-mem-av" src="/api/img-proxy?url=${encodeURIComponent(mem.avatarUrl)}" alt="${esc(mem.username)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'" /><span class="p5-mu-fallback" style="display:none;width:30px;height:30px;border-radius:50%;font-size:.7rem">${initial}</span>`;
    }
    return `<span class="p5-mu-fallback" style="width:30px;height:30px;border-radius:50%;font-size:.7rem">${initial}</span>`;
  };

  async function fetchLeagues(force = false) {
    if (state.loading) return;
    state.loading = true;
    state.error = null;
    if (cfg.getTab() === "leagues") cfg.rerender();
    try {
      const res = await fetch(`/api/mu-leagues${force ? "?refresh=1" : ""}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      state.data = json;
      if (force) cfg.showToast("تم تحديث دوري الوحدات ومقترحات النقل");
    } catch (e) {
      state.error = e instanceof Error ? e.message : "تعذّر جلب بيانات دوري الوحدات";
    } finally {
      state.loading = false;
      if (cfg.getTab() === "leagues") cfg.rerender();
    }
  }

  function getFilteredCoalitionMus() {
    const d = state.data;
    if (!d) return [];
    const q = state.search.trim().toLowerCase();
    return (d.coalitionMus || []).filter((m) => {
      if (!state.enabledCountries.has(m.countryCode)) return false;
      if (state.selectedDiv !== "all" && m.leagueDivision !== Number(state.selectedDiv)) return false;
      if (q) {
        const hitMu = String(m.name || "").toLowerCase().includes(q) || String(m.countryName || "").toLowerCase().includes(q);
        const hitMem = (m.members || []).some((u) => String(u.username || "").toLowerCase().includes(q));
        if (!hitMu && !hitMem) return false;
      }
      return true;
    });
  }

  function getFilteredRecommendations() {
    const d = state.data;
    if (!d) return [];
    const q = state.search.trim().toLowerCase();
    return (d.recommendations || []).filter((r) => {
      if (!state.enabledCountries.has(r.countryCode)) return false;
      if (state.selectedDiv !== "all" && r.targetDivision !== Number(state.selectedDiv)) return false;
      if (state.recFilter === "fill" && r.kind !== "fill") return false;
      if (state.recFilter === "swap" && r.kind !== "swap") return false;
      if (state.recFilter === "rankup" && !(r.ranksGained > 0)) return false;
      if (q) {
        const blob = `${r.targetMuName} ${r.sourceMuName} ${r.incoming?.username || ""} ${r.outgoing?.username || ""} ${r.countryNameAr}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }

  function renderDrawerHtml(mu) {
    const b = mu.buildCounts || {};
    const members = mu.members || [];
    const roleLabel = (m) => {
      if (m.isOwner) return "قائد";
      if (m.isManager) return "مدير";
      if (m.isCommander) return "آمر";
      return "";
    };
    const pillText = (p) => (p === "buffed" ? "حبة مفعّلة" : p === "debuffed" ? "ديبف" : "");

    return `
      <div class="p5-drawer">
        <div class="p5-drawer-head">
          <div>
            <div class="p5-drawer-title">مجندو وحدة ${esc(mu.name)} (${members.length} / ${mu.capacity})</div>
            <div class="p5-drawer-meta">
              ترقية السكن: <span class="mono">${mu.dormLevel}</span>
              · حربي: <strong>${b.damage || 0}</strong>
              · اقتصادي: <strong>${b.eco || 0}</strong>
              · لوتر: <strong>${b.loot || 0}</strong>
              · هايبرد: <strong>${b.hybrid || 0}</strong>
              · خامل: <strong>${b.inactive || 0}</strong>
              ${b.foreignMembers ? `· من خارج الدولة: <strong>${b.foreignMembers}</strong>` : ""}
            </div>
          </div>
          <div class="p5-drawer-meta">
            القائد: <strong>${esc(mu.leaderName || "—")}</strong>
            ${mu.nextRivalName ? `· المنافس الأعلى: <strong>${esc(mu.nextRivalName)}</strong> (فارق <span class="mono">${fmtShort(mu.gapToNextDmg)}</span>)` : "· في صدارة الديفيجن"}
          </div>
        </div>
        <div class="p5-members-grid">
          ${members.map((m) => {
            const rl = roleLabel(m);
            const pt = pillText(m.pillStatus);
            const metaParts = [
              `L${m.level}`,
              m.build?.labelAr === "حربي" ? `حربي ${m.build.combatPct}%` : esc(m.build?.labelAr || "—"),
              m.isActive ? "نشط" : "خامل",
              rl,
              pt,
              !m.isHomeCountry ? String(m.countryCode || "").toUpperCase() : "",
            ].filter(Boolean);
            return `
              <div class="p5-mem">
                ${memAvatarHtml(m)}
                <div class="p5-mem-body">
                  <div class="p5-mem-name">${esc(m.username)}</div>
                  <div class="p5-mem-sub">${metaParts.join(" · ")}</div>
                </div>
                <div class="p5-mem-dmg">${fmtShort(m.weeklyDmg)}</div>
              </div>
            `;
          }).join("") || `<div class="p5-drawer-meta">لا يوجد مجندون مسجّلون في هذه الوحدة.</div>`}
        </div>
      </div>
    `;
  }

  function renderStandingsTable() {
    const d = state.data;
    const isGlobalDiv = state.selectedDiv !== "all" && state.standingsScope === "global";

    if (isGlobalDiv) {
      const divObj = (d.divisions || []).find((x) => x.division === Number(state.selectedDiv));
      const rows = (divObj?.topUnits || []).filter((u) => {
        const q = state.search.trim().toLowerCase();
        if (!q) return true;
        return String(u.name || "").toLowerCase().includes(q) || String(u.countryName || "").toLowerCase().includes(q);
      });
      return `
        <section class="p5-table-card">
          <div class="p5-table-head">
            <div>
              <div class="p5-table-title">ترتيب ${esc(divObj?.label || divShort(state.selectedDiv))} العالمي</div>
              <div class="p5-table-meta">${divObj?.totalUnits || rows.length} وحدة في هذا الديفيجن · الوحدات التابعة لنا مظلّلة بالأخضر</div>
            </div>
            <div class="p5-seg">
              <button type="button" class="p5-seg-btn ${state.standingsScope === "ours" ? "active" : ""}" data-p5-scope="ours">وحداتنا فقط</button>
              <button type="button" class="p5-seg-btn ${state.standingsScope === "global" ? "active" : ""}" data-p5-scope="global">كل منافسي الديفيجن</button>
            </div>
          </div>
          <div class="p5-table-scroll">
            <table class="p5-table">
              <thead>
                <tr>
                  <th class="num">#</th>
                  <th>الوحدة العسكرية</th>
                  <th>الدولة</th>
                  <th class="num">السعة</th>
                  <th class="num">الضرر الأسبوعي</th>
                  <th class="num">الترتيب العالمي</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((u) => {
                  const fullDetail = u.isManaged ? (d.coalitionMus || []).find((cm) => cm._id === u._id) : null;
                  const isExp = Boolean(fullDetail && state.expandedMuId === u._id);
                  const capPct = u.capacity ? Math.min(100, Math.round((u.memberCount / u.capacity) * 100)) : 0;
                  return `
                    <tr class="p5-row ${u.isManaged ? "is-ours" : ""} ${isExp ? "is-expanded" : ""}" ${fullDetail ? `data-p5-toggle-mu="${esc(u._id)}"` : ""}>
                      <td class="num">${u.divisionRank}</td>
                      <td>
                        <div class="p5-mu-cell">
                          ${muLogoHtml(u)}
                          <div>
                            <div class="p5-mu-name">${esc(u.name)}</div>
                            <div class="p5-mu-sub">${u.isManaged ? "اضغط لعرض المجندين" : (u.tier ? esc(u.tier) : "—")}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        ${flagUrl(u.countryCode) ? `<img src="${flagUrl(u.countryCode)}" class="flag-xs" alt="" /> ` : ""}${esc(u.countryName)}
                      </td>
                      <td class="num">
                        <div>${u.memberCount}/${u.capacity}</div>
                        <div class="p5-cap-bar"><div class="p5-cap-fill ${u.memberCount >= u.capacity ? "full" : ""}" style="width:${capPct}%"></div></div>
                      </td>
                      <td class="num">${fmtShort(u.weeklyDamages)}</td>
                      <td class="num">${u.globalRank ? `#${u.globalRank}` : "—"}</td>
                    </tr>
                    ${isExp ? `<tr><td colspan="6" class="p5-drawer-cell">${renderDrawerHtml(fullDetail)}</td></tr>` : ""}
                  `;
                }).join("") || `<tr><td colspan="6" class="p5-empty">لا توجد وحدات مطابقة في هذا الديفيجن.</td></tr>`}
              </tbody>
            </table>
          </div>
        </section>
      `;
    }

    const rows = getFilteredCoalitionMus();
    return `
      <section class="p5-table-card">
        <div class="p5-table-head">
          <div>
            <div class="p5-table-title">الوحدات العسكرية المصفّاة (${rows.length})</div>
            <div class="p5-table-meta">السعة محسوبة فعلياً حسب ترقية السكن (5 / 10 / 15 / 20 / 25) · اضغط على أي وحدة لعرض جميع مجنديها وتوزيعهم</div>
          </div>
          ${state.selectedDiv !== "all" ? `
            <div class="p5-seg">
              <button type="button" class="p5-seg-btn ${state.standingsScope === "ours" ? "active" : ""}" data-p5-scope="ours">وحداتنا فقط</button>
              <button type="button" class="p5-seg-btn ${state.standingsScope === "global" ? "active" : ""}" data-p5-scope="global">كل منافسي الديفيجن</button>
            </div>
          ` : ""}
        </div>
        <div class="p5-table-scroll">
          <table class="p5-table">
            <thead>
              <tr>
                <th>الدوري / الترتيب</th>
                <th>الوحدة العسكرية</th>
                <th>الدولة</th>
                <th class="num">السعة الحقيقية</th>
                <th>توزيع المجندين</th>
                <th class="num">الضرر الأسبوعي</th>
                <th class="num">الفجوة للأعلى</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map((m) => {
                const isExp = state.expandedMuId === m._id;
                const capPct = m.capacity ? Math.min(100, Math.round((m.memberCount / m.capacity) * 100)) : 0;
                const b = m.buildCounts || {};
                return `
                  <tr class="p5-row is-ours ${isExp ? "is-expanded" : ""}" data-p5-toggle-mu="${esc(m._id)}">
                    <td>
                      <div style="font-weight:800;color:var(--gold-bright)">${esc(divShort(m.leagueDivision))}</div>
                      <div class="p5-inline-meta"><span class="mono">#${m.divisionRank}</span> / ${m.divisionTotal}</div>
                    </td>
                    <td>
                      <div class="p5-mu-cell">
                        ${muLogoHtml(m)}
                        <div>
                          <div class="p5-mu-name">${esc(m.name)}</div>
                          <div class="p5-mu-sub">
                            ${m.openSlots > 0 ? `${m.openSlots} مقعد شاغر` : "مكتملة"}
                            ${m.globalRank ? `· عالمياً #${m.globalRank}` : ""}
                            · ${isExp ? "إخفاء المجندين" : "عرض المجندين"}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <img src="${flagUrl(m.countryCode)}" class="flag-xs" alt="" /> ${esc(m.countryName)}
                    </td>
                    <td class="num">
                      <div>${m.memberCount}/${m.capacity}</div>
                      <div class="p5-cap-bar"><div class="p5-cap-fill ${m.openSlots === 0 ? "full" : ""}" style="width:${capPct}%"></div></div>
                    </td>
                    <td class="p5-inline-meta">
                      <span class="dmg-role">${b.damage || 0} حربي</span>
                      · <span class="eco-role">${b.eco || 0} ايكو</span>
                      · ${b.inactive || 0} خامل
                    </td>
                    <td class="num">${fmtShort(m.weeklyDamages)}</td>
                    <td class="num">${m.gapToNextDmg > 0 ? fmtShort(m.gapToNextDmg) : "الأول"}</td>
                  </tr>
                  ${isExp ? `<tr><td colspan="7" class="p5-drawer-cell">${renderDrawerHtml(m)}</td></tr>` : ""}
                `;
              }).join("") || `<tr><td colspan="7" class="p5-empty">لا توجد وحدات مطابقة للفلاتر المختارة.</td></tr>`}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function formatOrderText(r) {
    if (r.kind === "swap" && r.outgoing) {
      return `أمر نقل واستبدال تكتيكي — ${r.countryNameAr}\n` +
        `الوحدة المستهدفة: ${r.targetMuName} (${divShort(r.targetDivision)})\n` +
        `إضافة المقاتل الحربي: ${r.incoming.username} (L${r.incoming.level} · ضرر أسبوعي ${fmtShort(r.incoming.weeklyDmg)})\n` +
        `قادماً من: ${r.sourceMuName}\n` +
        `استبدالاً بـ: ${r.outgoing.username} (${r.outgoing.reasonTag} · ضرر ${fmtShort(r.outgoing.weeklyDmg)})\n` +
        `المكسب الصافي للوحدة: +${fmtShort(r.netDmgGain)} ضرر أسبوعي` +
        (r.ranksGained > 0 ? ` (يرفع الترتيب من #${r.rankBefore} إلى #${r.rankAfter})` : "");
    }
    return `أمر تجنيد حربي — ${r.countryNameAr}\n` +
      `الوحدة المستهدفة: ${r.targetMuName} (${divShort(r.targetDivision)} · مقاعد شاغرة: ${r.targetOpenSlotsBefore})\n` +
      `المقاتل الحربي المقترح: ${r.incoming.username} (L${r.incoming.level} · ضرر أسبوعي ${fmtShort(r.incoming.weeklyDmg)})\n` +
      `المصدر الحالي: ${r.sourceMuName}\n` +
      `المكسب للوحدة: +${fmtShort(r.netDmgGain)} ضرر أسبوعي` +
      (r.ranksGained > 0 ? ` (يرفع الترتيب من #${r.rankBefore} إلى #${r.rankAfter})` : "");
  }

  function renderTransfersView() {
    const recs = getFilteredRecommendations();
    return `
      <div class="p5-toolbar-row" style="margin-bottom:4px">
        <div class="p5-seg">
          <button type="button" class="p5-seg-btn ${state.recFilter === "all" ? "active" : ""}" data-p5-recfilter="all">الكل</button>
          <button type="button" class="p5-seg-btn ${state.recFilter === "fill" ? "active" : ""}" data-p5-recfilter="fill">ملء الشواغر (حربي)</button>
          <button type="button" class="p5-seg-btn ${state.recFilter === "swap" ? "active" : ""}" data-p5-recfilter="swap">استبدال ايكو/خامل</button>
          <button type="button" class="p5-seg-btn ${state.recFilter === "rankup" ? "active" : ""}" data-p5-recfilter="rankup">ترفع الترتيب فوراً</button>
        </div>
        <div class="p5-table-meta">النقل والاستبدال يتم داخل نفس الدولة فقط · القادة والمدراء محميّون من النقل · المقاتل الحربي فقط</div>
      </div>
      ${recs.length ? `
        <div class="p5-recs-grid">
          ${recs.map((r) => `
            <article class="p5-rec-card">
              <div class="p5-rec-top">
                <div class="p5-rec-kicker">
                  <span class="${r.kind === "swap" ? "p5-rec-kind-swap" : "p5-rec-kind-fill"}">
                    ${r.kind === "swap" ? "استبدال تكتيكي" : "ملء مقعد شاغر"}
                  </span>
                  <span>·</span>
                  <span><img src="${flagUrl(r.countryCode)}" class="flag-xs" alt="" /> ${esc(r.countryNameAr)}</span>
                  <span>·</span>
                  <span>${esc(divShort(r.targetDivision))}</span>
                </div>
                <div class="p5-rec-gain">+${fmtShort(r.netDmgGain)}</div>
              </div>

              <div class="p5-rec-flow">
                <div class="p5-rec-entity">
                  <div class="p5-rec-label">${r.incoming.fromUnrecruited ? "مقاتل بدون وحدة" : `من: ${esc(r.sourceMuName)}`}</div>
                  <div class="p5-rec-name">${esc(r.incoming.username)}</div>
                  <div class="p5-rec-detail">L${r.incoming.level} · حربي ${r.incoming.combatPct}% · ${fmtShort(r.incoming.weeklyDmg)}</div>
                </div>
                <div class="p5-rec-arrow" aria-hidden="true">←</div>
                <div class="p5-rec-entity">
                  <div class="p5-rec-label">إلى الوحدة (${esc(divShort(r.targetDivision))})</div>
                  <div class="p5-rec-name">${esc(r.targetMuName)}</div>
                  <div class="p5-rec-detail">الترتيب #${r.rankBefore} من ${r.divisionTotal} · ${fmtShort(r.muDmgBefore)}</div>
                </div>
              </div>

              ${r.kind === "swap" && r.outgoing ? `
                <div class="p5-rec-swapout">
                  <span>بدلاً من: <strong>${esc(r.outgoing.username)}</strong> (${esc(r.outgoing.reasonTag)})</span>
                  <span class="mono">L${r.outgoing.level} · ${fmtShort(r.outgoing.weeklyDmg)}</span>
                </div>
              ` : ""}

              <div class="p5-rec-impact">
                <span>
                  ${r.ranksGained > 0
                    ? `<span class="p5-rank-up">يرفع الترتيب: #${r.rankBefore} ← #${r.rankAfter} (+${r.ranksGained})</span>`
                    : `الترتيب الحالي: #${r.rankBefore} من ${r.divisionTotal}`}
                </span>
                <span>
                  ${r.gapAfter > 0
                    ? `الفجوة للأعلى: <span class="mono">${fmtShort(r.gapBefore)}</span> ← <span class="mono">${fmtShort(r.gapAfter)}</span>`
                    : "يتصدر الديفيجن"}
                </span>
              </div>

              <div class="p5-rec-reason">${esc(r.reason)}</div>

              <div class="p5-rec-foot">
                <button type="button" class="p5-btn" data-p5-copy-rec="${esc(r.id)}">نسخ رسالة الأمر</button>
              </div>
            </article>
          `).join("")}
        </div>
      ` : `<div class="p5-empty">لا توجد مقترحات نقل أو استبدال مطابقة للفلاتر الحالية.</div>`}
    `;
  }

  function renderLeaguesTab() {
    if (!state.data && !state.loading && !state.error) {
      setTimeout(() => fetchLeagues(false), 10);
    }

    if (state.loading && !state.data) {
      return `
        <div class="p5-wrap">
          <div class="p5-hero">
            <div>
              <h1 class="p5-title">دوري الوحدات العسكرية ومُحسّن النقل الحربي</h1>
              <p class="p5-sub">جاري جلب بيانات الدوري العالمي (Div 0–15) ومجندي وحدات العراق ولبنان والسعودية والإمارات...</p>
            </div>
          </div>
          <div class="p5-skeleton"></div>
          <div class="p5-skeleton"></div>
          <div class="p5-skeleton"></div>
          <div class="p5-skeleton"></div>
        </div>
      `;
    }

    if (state.error && !state.data) {
      return `
        <div class="p5-wrap">
          <div class="p5-empty">
            <div style="font-weight:800;color:var(--crimson);margin-bottom:8px">${esc(state.error)}</div>
            <button type="button" class="p5-btn p5-btn-primary" id="p5-retry">إعادة المحاولة</button>
          </div>
        </div>
      `;
    }

    const d = state.data;
    const filteredMus = getFilteredCoalitionMus();
    const filteredRecs = getFilteredRecommendations();
    const openSlotsTotal = filteredMus.reduce((s, m) => s + m.openSlots, 0);
    const rankUpsCount = filteredRecs.filter((r) => r.ranksGained > 0).length;
    const potentialGain = filteredRecs.reduce((s, r) => s + r.netDmgGain, 0);

    const countryMeta = d?.countries || [];
    const divisionsList = d?.divisions || [];

    return `
      <div class="p5-wrap">
        <div class="p5-hero">
          <div>
            <h1 class="p5-title">دوري الوحدات العسكرية ومُحسّن النقل الحربي</h1>
            <p class="p5-sub">تصنيف وحدات العراق ولبنان والسعودية والإمارات (مع خيار عُمان) حسب الديفيجن، تفصيل المجندين، واقتراح نقل أو استبدال المقاتلين الحربيين داخل نفس الدولة لرفع الترتيب والضرر الأسبوعي.</p>
          </div>
          <div class="p5-hero-actions">
            <button type="button" class="p5-btn" id="p5-refresh">${state.loading ? "جاري التحديث..." : "تحديث البيانات"}</button>
          </div>
        </div>

        <section class="p5-kpis">
          <div class="p5-kpi">
            <span class="p5-kpi-label">الوحدات المصفّاة</span>
            <span class="p5-kpi-val">${fmt(filteredMus.length)}</span>
            <span class="p5-kpi-meta">ضمن ${state.enabledCountries.size} دول مختارة</span>
          </div>
          <div class="p5-kpi">
            <span class="p5-kpi-label">المقاعد الشاغرة الفعلية</span>
            <span class="p5-kpi-val gold">${fmt(openSlotsTotal)}</span>
            <span class="p5-kpi-meta">حسب ترقية السكن الحقيقية</span>
          </div>
          <div class="p5-kpi">
            <span class="p5-kpi-label">مقترحات النقل والاستبدال</span>
            <span class="p5-kpi-val">${fmt(filteredRecs.length)}</span>
            <span class="p5-kpi-meta">${rankUpsCount} منها ترفع الترتيب مباشرة</span>
          </div>
          <div class="p5-kpi">
            <span class="p5-kpi-label">المكسب الأسبوعي المحتمل</span>
            <span class="p5-kpi-val emerald">+${fmtShort(potentialGain)}</span>
            <span class="p5-kpi-meta">من مقاتلين حربيين بنفس الدولة</span>
          </div>
        </section>

        <section class="p5-toolbar">
          <div class="p5-toolbar-row">
            <div class="p5-seg">
              <button type="button" class="p5-seg-btn ${state.subView === "standings" ? "active" : ""}" data-p5-view="standings">جدول الدوري والمجندين</button>
              <button type="button" class="p5-seg-btn ${state.subView === "transfers" ? "active" : ""}" data-p5-view="transfers">مقترحات النقل والاستبدال (${filteredRecs.length})</button>
            </div>
            <input type="search" class="p5-search" id="p5-search" value="${esc(state.search)}" placeholder="ابحث عن وحدة أو اسم لاعب..." />
          </div>

          <div class="p5-country-bar">
            ${countryMeta.map((c) => {
              const on = state.enabledCountries.has(c.code);
              return `
                <button type="button" class="p5-cbtn ${on ? "active" : ""}" data-p5-country="${esc(c.code)}">
                  <img src="${flagUrl(c.code)}" class="flag-xs" alt="" />
                  <span>${esc(c.nameAr)}</span>
                  <span class="p5-cnt">${c.muCount}</span>
                </button>
              `;
            }).join("")}
          </div>

          <div class="p5-div-strip" aria-label="اختيار الديفيجن">
            <button type="button" class="p5-div-btn ${state.selectedDiv === "all" ? "active" : ""}" data-p5-div="all">الكل</button>
            ${divisionsList.map((dv) => {
              const oursInDiv = (d.coalitionMus || []).filter((m) => m.leagueDivision === dv.division && state.enabledCountries.has(m.countryCode)).length;
              return `
                <button type="button" class="p5-div-btn ${String(state.selectedDiv) === String(dv.division) ? "active" : ""} ${oursInDiv ? "has-ours" : ""}" data-p5-div="${dv.division}">
                  <span>${esc(divShort(dv.division))}</span>
                  ${oursInDiv ? `<span class="mono">(${oursInDiv})</span>` : ""}
                </button>
              `;
            }).join("")}
          </div>
        </section>

        ${state.subView === "standings" ? renderStandingsTable() : renderTransfersView()}

        <div class="p5-note">${esc(d?.apiNote || "")}</div>
      </div>
    `;
  }

  function bindEvents(root) {
    root.querySelector("#p5-refresh")?.addEventListener("click", () => fetchLeagues(true));
    root.querySelector("#p5-retry")?.addEventListener("click", () => fetchLeagues(true));

    root.querySelectorAll("[data-p5-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.subView = btn.dataset.p5View;
        cfg.rerender();
      });
    });

    root.querySelectorAll("[data-p5-scope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.standingsScope = btn.dataset.p5Scope;
        cfg.rerender();
      });
    });

    root.querySelectorAll("[data-p5-recfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.recFilter = btn.dataset.p5Recfilter;
        cfg.rerender();
      });
    });

    root.querySelectorAll("[data-p5-country]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.dataset.p5Country;
        if (state.enabledCountries.has(code)) {
          if (state.enabledCountries.size > 1) state.enabledCountries.delete(code);
        } else {
          state.enabledCountries.add(code);
        }
        cfg.rerender();
      });
    });

    root.querySelectorAll("[data-p5-div]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.p5Div;
        state.selectedDiv = v === "all" ? "all" : Number(v);
        if (v !== "all") state.standingsScope = "global";
        else state.standingsScope = "ours";
        cfg.rerender();
      });
    });

    const searchEl = root.querySelector("#p5-search");
    if (searchEl) {
      searchEl.addEventListener("input", () => {
        const pos = searchEl.selectionStart;
        state.search = searchEl.value;
        cfg.rerender();
        const next = document.getElementById("p5-search");
        if (next) {
          next.focus();
          try { next.setSelectionRange(pos, pos); } catch {}
        }
      });
    }

    root.querySelectorAll("[data-p5-toggle-mu]").forEach((row) => {
      row.addEventListener("click", () => {
        const id = row.dataset.p5ToggleMu;
        state.expandedMuId = state.expandedMuId === id ? null : id;
        cfg.rerender();
      });
    });

    root.querySelectorAll("[data-p5-copy-rec]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.p5CopyRec;
        const rec = (state.data?.recommendations || []).find((x) => x.id === id);
        if (!rec) return;
        const text = formatOrderText(rec);
        try {
          await navigator.clipboard.writeText(text);
          cfg.showToast("تم نسخ رسالة أمر النقل ✓");
        } catch {
          cfg.showToast("تعذّر النسخ التلقائي");
        }
      });
    });
  }

  window.Phase5 = {
    configure(nextCfg) {
      cfg = { ...cfg, ...nextCfg };
    },
    renderLeaguesTab,
    bindEvents,
    refresh() {
      return fetchLeagues(true);
    },
  };
})();
