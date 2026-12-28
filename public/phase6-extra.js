/* Phase 6 Extra: Auto-Discord Alert Watcher, Employee Manager, Market Order Book & History, Player Compare, Battle Profit Sim */
(function () {
  "use strict";

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const fmt = (n, d = 2) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: d });

  const safeDate = (iso) => {
    if (!iso) return "لم يعمل بعد";
    try {
      return new Date(iso).toLocaleString("ar-IQ", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch {
      return String(iso);
    }
  };

  function avatarHtml(profile, fallbackName) {
    const name = String(profile?.username || fallbackName || "?").trim();
    const init = esc(name.slice(0, 2).toUpperCase());
    const url = profile?.avatarUrl;
    if (url && /^https?:\/\//i.test(String(url))) {
      return `<img class="p6-avatar" src="/api/img-proxy?url=${encodeURIComponent(url)}" alt="${esc(name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'" /><span class="p6-avatar-fb" style="display:none">${init}</span>`;
    }
    return `<span class="p6-avatar-fb">${init}</span>`;
  }

  function getLeaderToken() {
    try {
      return localStorage.getItem("iraq_leader_token") || localStorage.getItem("leaderToken") || sessionStorage.getItem("iraq_leader_token") || "";
    } catch {
      return "";
    }
  }

  const st = {
    // Auto-alert watcher
    autoLoaded: false,
    autoLoading: false,
    autoBusy: false,
    autoData: null,
    autoErr: "",
    // Workers / Employee Manager
    workersLoading: false,
    workersData: null,
    workersErr: "",
    workersOwner: "",
    workersWagePerPP: 0.05,
    workersCountry: "",
    // Market Order Book & Price History
    marketLoading: false,
    marketData: null,
    marketErr: "",
    marketItem: "oil",
    // Player Compare
    cmpU1: "",
    cmpU2: "",
    cmpLoading: false,
    cmpData: null,
    cmpErr: "",
    // Battle Profit Simulator
    simPlayerQuery: "",
    simPlayerLoading: false,
    simPlayerName: "",
    simAttack: 1200,
    simCritChance: 35,
    simCritDmg: 250,
    simPrecision: 85,
    simEnemyArmor: 15,
    simAmmo: "ammo", // none | lightAmmo | ammo | heavyAmmo
    simFood: "bread", // none | bread | steak | cookedFish
    simUsePill: true,
    simHits: 100,
    simBattleIdx: -1,
    simRate1M: 40,
    simPool: 500,
  };

  async function apiGet(query) {
    const res = await fetch(`/api/tools-extra?${query}`, { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json;
  }

  async function apiPost(body) {
    const headers = {
      "Content-Type": "application/json",
      "X-Requested-With": "fetch",
    };
    const tok = getLeaderToken();
    if (tok) headers.Authorization = `Bearer ${tok}`;
    const res = await fetch("/api/tools-extra", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json;
  }

  async function loadAutoStatus(ctx, force = false) {
    if (st.autoLoading) return;
    if (st.autoLoaded && !force) return;
    st.autoLoading = true;
    st.autoErr = "";
    try {
      const code = ctx.getCountry()?.code || "iq";
      st.autoData = await apiGet(`mode=auto_status&country=${encodeURIComponent(code)}`);
      st.autoLoaded = true;
    } catch (e) {
      st.autoErr = e instanceof Error ? e.message : "تعذّر تحميل حالة الرصد التلقائي";
    } finally {
      st.autoLoading = false;
      ctx.rerender();
    }
  }

  async function loadWorkers(ctx, force = false) {
    if (st.workersLoading) return;
    const code = ctx.getCountry()?.code || "iq";
    if (!force && st.workersData && st.workersCountry === code && !st.workersOwner) return;
    st.workersLoading = true;
    st.workersErr = "";
    st.workersCountry = code;
    ctx.rerender();
    try {
      const q = new URLSearchParams({ mode: "workers", country: code });
      if (st.workersOwner.trim()) q.set("owner", st.workersOwner.trim());
      if (force) q.set("refresh", "1");
      st.workersData = await apiGet(q.toString());
    } catch (e) {
      st.workersErr = e instanceof Error ? e.message : "تعذّر تحميل بيانات العمال";
    } finally {
      st.workersLoading = false;
      ctx.rerender();
    }
  }

  async function loadMarket(ctx, force = false) {
    if (st.marketLoading) return;
    st.marketLoading = true;
    st.marketErr = "";
    ctx.rerender();
    try {
      const q = new URLSearchParams({ mode: "market", item: st.marketItem });
      if (force) q.set("refresh", "1");
      st.marketData = await apiGet(q.toString());
    } catch (e) {
      st.marketErr = e instanceof Error ? e.message : "تعذّر تحميل بيانات السوق";
    } finally {
      st.marketLoading = false;
      ctx.rerender();
    }
  }

  async function runCompare(ctx) {
    const u1 = st.cmpU1.trim();
    const u2 = st.cmpU2.trim();
    if (!u1 || !u2) {
      st.cmpErr = "أدخل اسمَي اللاعبَين أولاً";
      ctx.rerender();
      return;
    }
    st.cmpLoading = true;
    st.cmpErr = "";
    ctx.rerender();
    try {
      st.cmpData = await apiGet(`mode=compare&u1=${encodeURIComponent(u1)}&u2=${encodeURIComponent(u2)}`);
    } catch (e) {
      st.cmpData = null;
      st.cmpErr = e instanceof Error ? e.message : "تعذّرت المقارنة";
    } finally {
      st.cmpLoading = false;
      ctx.rerender();
    }
  }

  async function loadSimPlayer(ctx) {
    const u = st.simPlayerQuery.trim();
    if (!u) return;
    st.simPlayerLoading = true;
    ctx.rerender();
    try {
      const res = await apiGet(`mode=player&username=${encodeURIComponent(u)}`);
      const p = res.player;
      if (p?.skills) {
        st.simPlayerName = p.username;
        // Use attack base + weapon + level/rank without double-counting ammo/buff if possible
        st.simAttack = Math.round(p.skills.attackTotal || p.skills.attackBase || 1000);
        st.simCritChance = Math.min(100, Math.round(p.skills.critChance || 20));
        st.simCritDmg = Math.round(p.skills.critDamages || 200);
        st.simPrecision = Math.min(100, Math.round(p.skills.precision || 85));
        ctx.showToast(`تم تحميل إحصائيات ${p.username} الحقيقية ✓`);
      }
    } catch (e) {
      ctx.showToast(e instanceof Error ? e.message : "تعذّر جلب إحصائيات اللاعب");
    } finally {
      st.simPlayerLoading = false;
      ctx.rerender();
    }
  }

  /* ================= 1) Auto-Discord Alert Watcher Panel ================= */
  function renderAutoAlertPanel(ctx) {
    if (!st.autoLoaded && !st.autoLoading) {
      setTimeout(() => loadAutoStatus(ctx, false), 20);
    }
    const d = st.autoData;
    const c = d?.config || {
      enabled: false,
      intervalMin: 15,
      watchHighBounties: true,
      watchEasyGear: true,
      mentionEveryone: true,
      countryCode: ctx.getCountry()?.code || "iq",
    };

    return `
      <section class="p6-card p6-auto-panel">
        <div class="p6-row" style="justify-content:space-between;margin-bottom:8px">
          <div>
            <div class="p6-card-title">الرصد التلقائي لديسكورد (بدون ضغط يدوي)</div>
            <div class="p6-card-sub" style="margin-bottom:0">
              يفحص الخادم تلقائياً كل ${c.intervalMin} دقيقة ويرسل فقط الفرص الجديدة مع منع التكرار لنفس المعركة.
              ${d ? ` · الحالة: <strong class="${c.enabled ? "p6-pos" : ""}">${c.enabled ? "مفعّل" : "متوقف"}</strong> · آخر فحص: ${esc(safeDate(d.lastRunAt))}` : ""}
            </div>
          </div>
          <div class="p6-row">
            <button type="button" class="p6-btn p6-btn-discord" id="p6x-auto-run" ${st.autoBusy ? "disabled" : ""}>${st.autoBusy ? "جاري الفحص..." : "فحص وإرسال الآن"}</button>
          </div>
        </div>

        ${st.autoErr ? `<div class="p6-neg" style="font-size:.82rem;margin-bottom:8px">${esc(st.autoErr)}</div>` : ""}
        ${d && !d.webhookConfigured ? `<div class="p6-neg" style="font-size:.82rem;margin-bottom:8px">تنبيه: لم يتم ربط Discord Webhook بعد للدولة الحالية (${esc(d.countryNameAr || "")}). اربطه أولاً من إعدادات ديسكورد.</div>` : ""}

        <div class="p6-auto-grid">
          <label class="p6-check"><input type="checkbox" id="p6x-auto-enabled" ${c.enabled ? "checked" : ""} /> تفعيل الفحص التلقائي بالخلفية</label>
          <label class="p6-check"><input type="checkbox" id="p6x-auto-bounty" ${c.watchHighBounties ? "checked" : ""} /> رصد الباونتي (40+/1M و &gt;50g)</label>
          <label class="p6-check"><input type="checkbox" id="p6x-auto-gear" ${c.watchEasyGear ? "checked" : ""} /> رصد العتاد السهل (≤ 100K دمج)</label>
          <label class="p6-check"><input type="checkbox" id="p6x-auto-ping" ${c.mentionEveryone ? "checked" : ""} /> منشن @everyone</label>
          <div class="p6-row" style="gap:6px">
            <span class="p6-mini-lbl">كل:</span>
            <select class="p6-select" id="p6x-auto-interval" style="width:auto;min-width:110px">
              ${[5, 10, 15, 30, 60].map((m) => `<option value="${m}" ${Number(c.intervalMin) === m ? "selected" : ""}>${m} دقيقة</option>`).join("")}
            </select>
          </div>
          <div class="p6-row">
            <button type="button" class="p6-btn p6-btn-primary" id="p6x-auto-save" ${st.autoBusy ? "disabled" : ""}>حفظ الإعدادات</button>
            <button type="button" class="p6-btn" id="p6x-auto-clear" ${st.autoBusy ? "disabled" : ""}>مسح السجل</button>
          </div>
        </div>

        ${d?.lastSummary ? `<div class="p6-mini-lbl" style="margin-top:10px">آخر نتيجة: <strong style="color:var(--text)">${esc(d.lastSummary)}</strong>${d.sentKeysCount ? ` · معارك محفوظة لمنع التكرار: <span class="mono">${d.sentKeysCount}</span>` : ""}</div>` : ""}

        ${Array.isArray(d?.sentLog) && d.sentLog.length ? `
          <details style="margin-top:10px">
            <summary class="p6-mini-lbl" style="cursor:pointer;font-weight:700">سجل آخر التنبيهات التلقائية (${d.sentLog.length})</summary>
            <div class="p6-item-list" style="margin-top:8px">
              ${d.sentLog.slice(0, 8).map((row) => `
                <div class="p6-item" style="padding:7px 10px">
                  <span style="font-size:.81rem">${row.kind === "gear" ? "عتاد · " : "باونتي · "}<strong>${esc(row.title)}</strong></span>
                  <span class="p6-mini-lbl mono">${esc(safeDate(row.sentAt))}</span>
                </div>
              `).join("")}
            </div>
          </details>
        ` : ""}
      </section>
    `;
  }

  /* ================= 2) Employee & Hammer Manager ================= */
  function renderWorkersSub(ctx) {
    const code = ctx.getCountry()?.code || "iq";
    if (!st.workersData && !st.workersLoading && !st.workersErr) {
      setTimeout(() => loadWorkers(ctx, false), 20);
    } else if (st.workersCountry && st.workersCountry !== code && !st.workersLoading && !st.workersOwner) {
      setTimeout(() => loadWorkers(ctx, false), 20);
    }

    const d = st.workersData;
    const wage = Number(st.workersWagePerPP || 0);

    return `
      <section class="p6-card">
        <div class="p6-row" style="justify-content:space-between;margin-bottom:10px">
          <div>
            <div class="p6-card-title">موزّع العمال والمطارق (Employee Manager)</div>
            <div class="p6-card-sub" style="margin-bottom:0">يرتّب العمال حسب الإنتاج اليومي ويقترح أفضل توزيع على الشركات الأعلى ربحاً لكل نقطة إنتاج (Gold / PP).</div>
          </div>
          <div class="p6-row">
            <button type="button" class="p6-btn" id="p6x-w-refresh" ${st.workersLoading ? "disabled" : ""}>تحديث</button>
          </div>
        </div>

        <form class="p6-row" id="p6x-w-form" style="margin-bottom:12px">
          <input class="p6-input" id="p6x-w-owner" value="${esc(st.workersOwner)}" placeholder="اسم مالك شركات (اختياري لعرض شركاته فقط)" style="flex:1;min-width:210px" />
          <div class="p6-row" style="gap:6px">
            <label class="p6-mini-lbl" for="p6x-w-wage">الأجر / PP:</label>
            <input class="p6-input mono" id="p6x-w-wage" type="number" step="0.005" value="${esc(st.workersWagePerPP)}" style="width:105px" />
          </div>
          <button type="submit" class="p6-btn p6-btn-primary">${st.workersLoading ? "جاري التحميل..." : "تحليل التوزيع"}</button>
        </form>

        ${st.workersErr ? `<div class="p6-neg" style="margin-bottom:10px">${esc(st.workersErr)}</div>` : ""}
        ${st.workersLoading && !d ? `<div class="p6-empty">جاري جلب بيانات العمال والشركات وحساب أفضل توزيع...</div>` : ""}

        ${d ? `
          <div class="p6-grid-3" style="margin-bottom:14px">
            <div class="p6-mini-box">
              <div class="p6-mini-lbl">العمال المفحوصون / الشركات</div>
              <div class="p6-mini-val">${d.summary.workersScanned} / ${d.summary.companiesCount}</div>
            </div>
            <div class="p6-mini-box">
              <div class="p6-mini-lbl">أعلى ربحية شركة (G/PP)</div>
              <div class="p6-mini-val p6-pos">${fmt(d.summary.bestGoldPerPP, 4)}</div>
            </div>
            <div class="p6-mini-box">
              <div class="p6-mini-lbl">العائد اليومي المجمّع (أعلى 12)</div>
              <div class="p6-mini-val">${fmt(d.summary.totalEstDailyValue, 1)} g</div>
            </div>
          </div>

          <div class="p6-card-title" style="font-size:.9rem;margin-bottom:6px">توصيات التوزيع المقترحة (أقوى العمال → أعلى الشركات ربحاً)</div>
          <div class="p6-table-scroll" style="margin-bottom:16px">
            <table class="p6-table">
              <thead>
                <tr>
                  <th>العامل</th>
                  <th class="num">المستوى</th>
                  <th class="num">PP / يوم (تقديري)</th>
                  <th>الشركة المقترحة</th>
                  <th class="num">G/PP</th>
                  <th class="num">العائد اليومي</th>
                  <th class="num">الصافي بعد الأجر</th>
                </tr>
              </thead>
              <tbody>
                ${(d.recommendations || []).map((r) => {
                  const net = r.estDailyValue - r.estDailyPP * wage;
                  return `
                    <tr>
                      <td><strong>${esc(r.workerName)}</strong></td>
                      <td class="num">L${r.workerLevel}</td>
                      <td class="num">${fmt(r.estDailyPP, 1)}</td>
                      <td>${esc(r.companyName)} <span class="p6-mini-lbl">(${esc(r.itemNameAr)})</span></td>
                      <td class="num">${fmt(r.goldPerPP, 4)}</td>
                      <td class="num">${fmt(r.estDailyValue, 2)} g</td>
                      <td class="num ${net >= 0 ? "p6-pos" : "p6-neg"}">${net >= 0 ? "+" : ""}${fmt(net, 2)} g</td>
                    </tr>
                  `;
                }).join("") || `<tr><td colspan="7" class="p6-empty">لا توجد شركات رابحة حالياً للتوزيع.</td></tr>`}
              </tbody>
            </table>
          </div>

          <div class="p6-grid-2">
            <div>
              <div class="p6-card-title" style="font-size:.9rem;margin-bottom:6px">ترتيب العمال (${(d.workers || []).length})</div>
              <div class="p6-table-scroll">
                <table class="p6-table">
                  <thead><tr><th>اللاعب</th><th class="num">الإنتاج</th><th class="num">تجديد/س</th><th class="num">الأعمال</th></tr></thead>
                  <tbody>
                    ${(d.workers || []).slice(0, 15).map((w) => `
                      <tr>
                        <td><strong>${esc(w.username)}</strong> <span class="p6-mini-lbl">L${w.level}</span></td>
                        <td class="num">${fmt(w.productionTotal, 1)}</td>
                        <td class="num">${fmt(w.hourlyRegen, 2)}</td>
                        <td class="num">${fmt(w.worksCount, 0)}</td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <div class="p6-card-title" style="font-size:.9rem;margin-bottom:6px">${d.ownerInfo ? `شركات ${esc(d.ownerInfo.username)}` : "أعلى الشركات ربحية"} (${(d.companies || []).length})</div>
              <div class="p6-table-scroll">
                <table class="p6-table">
                  <thead><tr><th>الشركة</th><th>المنطقة</th><th class="num">G/PP</th><th>الحالة</th></tr></thead>
                  <tbody>
                    ${(d.companies || []).slice(0, 15).map((c) => `
                      <tr>
                        <td><strong>${esc(c.name)}</strong> <span class="p6-mini-lbl">(${esc(c.itemNameAr)})</span></td>
                        <td style="font-size:.8rem">${esc(c.regionName)}</td>
                        <td class="num ${c.goldPerPP >= 0 ? "p6-pos" : "p6-neg"}">${fmt(c.goldPerPP, 4)}</td>
                        <td class="p6-mini-lbl">${c.isFull ? "ممتلئة" : "متاحة"}</td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ` : ""}
      </section>
    `;
  }

  /* ================= 3) Market Price History & Order Book ================= */
  function renderHistorySvg(points) {
    if (!points || points.length < 2) {
      return `<div class="p6-empty" style="padding:20px 10px">تُبنى المنحنيات تلقائياً من لقطات الأسعار الحقيقية. عدد اللقطات الحالية لهذه السلعة: <strong class="mono">${points ? points.length : 0}</strong> — حدّث الصفحة لاحقاً لرؤية المسار الكامل.</div>`;
    }
    const vals = points.map((p) => p.price);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || max * 0.05 || 1;
    const w = 640;
    const h = 165;
    const padX = 12;
    const padY = 18;
    const coords = points.map((p, i) => {
      const x = padX + (i / (points.length - 1)) * (w - padX * 2);
      const y = h - padY - ((p.price - min) / span) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const area = `${padX},${h - padY} ${coords.join(" ")} ${w - padX},${h - padY}`;
    const first = points[0].price;
    const last = points[points.length - 1].price;
    const deltaPct = first > 0 ? ((last - first) / first) * 100 : 0;
    const stroke = deltaPct >= 0 ? "#1f9d6b" : "#d94848";

    return `
      <div class="p6-chart-wrap">
        <div class="p6-row" style="justify-content:space-between;margin-bottom:6px">
          <span class="p6-mini-lbl">أدنى: <strong class="mono">${fmt(min, 4)}</strong> · أعلى: <strong class="mono">${fmt(max, 4)}</strong> · ${points.length} لقطة حقيقية</span>
          <strong class="mono ${deltaPct >= 0 ? "p6-pos" : "p6-neg"}">${deltaPct >= 0 ? "+" : ""}${fmt(deltaPct, 2)}%</strong>
        </div>
        <svg viewBox="0 0 ${w} ${h}" class="p6-chart-svg" aria-label="منحنى تغير السعر">
          <polygon points="${area}" fill="${stroke}" opacity="0.14" />
          <polyline points="${coords.join(" ")}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        </svg>
      </div>
    `;
  }

  function renderMarketSub(ctx) {
    if (!st.marketData && !st.marketLoading && !st.marketErr) {
      setTimeout(() => loadMarket(ctx, false), 20);
    }
    const d = st.marketData;
    const ob = d?.orderBook;
    const maxBuyQty = Math.max(1, ...(ob?.buyOrders || []).map((o) => o.quantity || 0));
    const maxSellQty = Math.max(1, ...(ob?.sellOrders || []).map((o) => o.quantity || 0));

    return `
      <section class="p6-card">
        <div class="p6-row" style="justify-content:space-between;margin-bottom:10px">
          <div>
            <div class="p6-card-title">منحنيات أسعار السوق ودفتر الأوامر (Order Book)</div>
            <div class="p6-card-sub" style="margin-bottom:0">أسعار حية مع سجل تغيّر تاريخي وفرص الفرق بين الشراء والبيع (Arbitrage Spread).</div>
          </div>
          <div class="p6-row">
            <select class="p6-select" id="p6x-m-item" style="width:auto;min-width:150px">
              ${(d?.items || [{ code: st.marketItem, nameAr: st.marketItem, price: 0 }]).map((it) => `<option value="${esc(it.code)}" ${it.code === st.marketItem ? "selected" : ""}>${esc(it.nameAr)} (${fmt(it.price, 3)}g)</option>`).join("")}
            </select>
            <button type="button" class="p6-btn" id="p6x-m-refresh" ${st.marketLoading ? "disabled" : ""}>تحديث</button>
          </div>
        </div>

        ${st.marketErr ? `<div class="p6-neg" style="margin-bottom:10px">${esc(st.marketErr)}</div>` : ""}
        ${st.marketLoading && !d ? `<div class="p6-empty">جاري جلب دفتر الأوامر وأسعار السوق...</div>` : ""}

        ${d ? `
          <div class="p6-grid-3" style="margin-bottom:12px">
            <div class="p6-mini-box">
              <div class="p6-mini-lbl">أفضل طلب شراء (Bid)</div>
              <div class="p6-mini-val p6-pos">${ob.bestBid ? `${fmt(ob.bestBid, 4)} g` : "—"}</div>
            </div>
            <div class="p6-mini-box">
              <div class="p6-mini-lbl">أقل عرض بيع (Ask)</div>
              <div class="p6-mini-val p6-neg">${ob.bestAsk ? `${fmt(ob.bestAsk, 4)} g` : "—"}</div>
            </div>
            <div class="p6-mini-box">
              <div class="p6-mini-lbl">الفارق (Spread / فرصة ربح)</div>
              <div class="p6-mini-val">${fmt(ob.spread, 4)} g (${fmt(ob.spreadPct, 1)}%)</div>
            </div>
          </div>

          ${renderHistorySvg(d.history)}

          <div class="p6-grid-2" style="margin-top:14px">
            <div>
              <div class="p6-card-title" style="font-size:.88rem;margin-bottom:6px">طلبات الشراء (Buy Orders)</div>
              <div class="p6-ob-list">
                ${(ob.buyOrders || []).map((o) => `
                  <div class="p6-ob-row">
                    <span class="p6-ob-bar buy" style="width:${Math.max(4, Math.round((o.quantity / maxBuyQty) * 100))}%"></span>
                    <span class="mono p6-pos">${fmt(o.price, 4)} g</span>
                    <span class="mono p6-mini-lbl">${fmt(o.quantity, 0)}</span>
                  </div>
                `).join("") || `<div class="p6-empty" style="padding:10px">لا توجد طلبات شراء.</div>`}
              </div>
            </div>
            <div>
              <div class="p6-card-title" style="font-size:.88rem;margin-bottom:6px">عروض البيع (Sell Orders)</div>
              <div class="p6-ob-list">
                ${(ob.sellOrders || []).map((o) => `
                  <div class="p6-ob-row">
                    <span class="p6-ob-bar sell" style="width:${Math.max(4, Math.round((o.quantity / maxSellQty) * 100))}%"></span>
                    <span class="mono p6-neg">${fmt(o.price, 4)} g</span>
                    <span class="mono p6-mini-lbl">${fmt(o.quantity, 0)}</span>
                  </div>
                `).join("") || `<div class="p6-empty" style="padding:10px">لا توجد عروض بيع.</div>`}
              </div>
            </div>
          </div>

          <div style="margin-top:16px">
            <div class="p6-card-title" style="font-size:.9rem;margin-bottom:6px">ماسح الفروقات وفرص إعادة البيع (Arbitrage)</div>
            <div class="p6-table-scroll">
              <table class="p6-table">
                <thead>
                  <tr><th>السلعة</th><th class="num">سعر السوق</th><th class="num">شراء (Bid)</th><th class="num">بيع (Ask)</th><th class="num">الفارق %</th><th>إجراء</th></tr>
                </thead>
                <tbody>
                  ${(d.spreads || []).map((s) => `
                    <tr>
                      <td><strong>${esc(s.nameAr)}</strong></td>
                      <td class="num">${fmt(s.marketPrice, 4)}</td>
                      <td class="num p6-pos">${s.bestBid ? fmt(s.bestBid, 4) : "—"}</td>
                      <td class="num p6-neg">${s.bestAsk ? fmt(s.bestAsk, 4) : "—"}</td>
                      <td class="num ${s.spreadPct >= 8 ? "p6-pos" : ""}">${fmt(s.spreadPct, 1)}%</td>
                      <td><button type="button" class="p6-btn" style="min-height:30px;padding:0 10px;font-size:.76rem" data-p6x-pick-item="${esc(s.code)}">عرض</button></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        ` : ""}
      </section>
    `;
  }

  /* ================= 4) Player & Gear Compare ================= */
  function cmpRow(label, v1, v2, unit = "", dec = 0) {
    const a = Number(v1 || 0);
    const b = Number(v2 || 0);
    const max = Math.max(1, a, b);
    const p1Win = a > b;
    const p2Win = b > a;
    return `
      <div class="p6-cmp-row">
        <div class="p6-cmp-val ${p1Win ? "win" : ""} mono">${fmt(a, dec)}${unit}</div>
        <div class="p6-cmp-mid">
          <div class="p6-cmp-lbl">${esc(label)}</div>
          <div class="p6-cmp-bars">
            <div class="p6-cmp-track left"><span class="${p1Win ? "win" : ""}" style="width:${Math.round((a / max) * 100)}%"></span></div>
            <div class="p6-cmp-track right"><span class="${p2Win ? "win" : ""}" style="width:${Math.round((b / max) * 100)}%"></span></div>
          </div>
        </div>
        <div class="p6-cmp-val ${p2Win ? "win" : ""} mono" style="text-align:left">${fmt(b, dec)}${unit}</div>
      </div>
    `;
  }

  function renderCompareSub(ctx) {
    const myName = ctx.getProfile?.()?.username || "";
    const d = st.cmpData;
    const p1 = d?.p1;
    const p2 = d?.p2;

    return `
      <section class="p6-card">
        <div class="p6-card-title">مقارنة اللاعبين والعتاد (جنباً إلى جنب)</div>
        <div class="p6-card-sub">قارن قدرات القتال، مساهمة السلاح والعتاد، الضرر الأسبوعي، والثروة لأي لاعبين مباشرة من API اللعبة.</div>

        <form class="p6-row" id="p6x-cmp-form" style="margin-bottom:14px">
          <input class="p6-input" id="p6x-cmp-u1" value="${esc(st.cmpU1)}" placeholder="اللاعب الأول (مثال: ahmed_adnan)" style="flex:1;min-width:170px" />
          <span class="p6-mini-lbl" style="font-weight:800">ضد</span>
          <input class="p6-input" id="p6x-cmp-u2" value="${esc(st.cmpU2)}" placeholder="اللاعب الثاني" style="flex:1;min-width:170px" />
          <button type="submit" class="p6-btn p6-btn-primary">${st.cmpLoading ? "جاري المقارنة..." : "قارن الآن"}</button>
          ${myName ? `<button type="button" class="p6-btn" id="p6x-cmp-me">استخدم اسمي</button>` : ""}
        </form>

        ${st.cmpErr ? `<div class="p6-neg" style="margin-bottom:10px">${esc(st.cmpErr)}</div>` : ""}

        ${p1 && p2 ? `
          <div class="p6-grid-2" style="margin-bottom:14px">
            ${[p1, p2].map((p) => `
              <div class="p6-member">
                ${avatarHtml(p, p.username)}
                <div class="p6-member-body">
                  <div class="p6-member-name">${esc(p.username)}</div>
                  <div class="p6-member-meta">L${p.level} · ${esc(p.countryName)} · ${p.buffs?.length ? `بف: ${esc(p.buffs.join(", "))}` : "بدون بف"}</div>
                </div>
              </div>
            `).join("")}
          </div>

          <div class="p6-cmp-list">
            ${cmpRow("الهجوم الكلي (Attack Total)", p1.skills.attackTotal, p2.skills.attackTotal)}
            ${cmpRow("هجوم السلاح (Weapon Bonus)", p1.skills.attackWeapon, p2.skills.attackWeapon)}
            ${cmpRow("فرصة الضربة الحرجة (Crit %)", p1.skills.critChance, p2.skills.critChance, "%")}
            ${cmpRow("ضرر الحرجة (Crit Damage %)", p1.skills.critDamages, p2.skills.critDamages, "%")}
            ${cmpRow("الدقة (Precision %)", p1.skills.precision, p2.skills.precision, "%")}
            ${cmpRow("الدرع (Armor)", p1.skills.armor, p2.skills.armor)}
            ${cmpRow("المراوغة (Dodge)", p1.skills.dodge, p2.skills.dodge)}
            ${cmpRow("الضرر الأسبوعي", p1.weeklyDmg, p2.weeklyDmg)}
            ${cmpRow("إجمالي الضرر", p1.totalDmg, p2.totalDmg)}
            ${cmpRow("نقاط الإنتاج (Production)", p1.skills.productionTotal, p2.skills.productionTotal, "", 1)}
            ${cmpRow("الثروة الكلية (ذهب)", p1.wealthTotal, p2.wealthTotal, " g", 1)}
            ${cmpRow("قيمة السلاح والعتاد", p1.wealthBreakdown.weapons + p1.wealthBreakdown.equipments, p2.wealthBreakdown.weapons + p2.wealthBreakdown.equipments, " g", 1)}
          </div>
        ` : `<div class="p6-empty">أدخل اسمَي لاعبين واضغط «قارن الآن» لعرض المقارنة التفصيلية.</div>`}
      </section>
    `;
  }

  /* ================= 5) Battle Damage & Profit Simulator ================= */
  function renderProfitSub(ctx, mainData) {
    const prices = {};
    for (const c of mainData?.crafting || []) prices[c.code] = Number(c.sellPrice || 0);
    // Fallback realistic defaults only if market data hasn't loaded yet
    const marketPrices = st.marketData?.prices || {};
    const getPrice = (code, fb) => Number(marketPrices[code] ?? prices[code] ?? fb);

    const ammoMap = {
      none: { label: "بدون ذخيرة (0%)", pct: 0, price: 0 },
      lightAmmo: { label: "خفيفة (+10%)", pct: 10, price: getPrice("lightAmmo", 0.35) },
      ammo: { label: "متوسطة (+20%)", pct: 20, price: getPrice("ammo", 1.1) },
      heavyAmmo: { label: "ثقيلة (+40%)", pct: 40, price: getPrice("heavyAmmo", 3.16) },
    };
    const foodMap = {
      none: { label: "بدون أكل", hp: 0, price: 0 },
      bread: { label: "خبز (+10% HP)", hp: 10, price: getPrice("bread", 1.5) },
      steak: { label: "ستيك (+20% HP)", hp: 20, price: getPrice("steak", 3.2) },
      cookedFish: { label: "سمك مطبوخ (+40% HP)", hp: 40, price: getPrice("cookedFish", 8.2) },
    };

    const ammo = ammoMap[st.simAmmo] || ammoMap.ammo;
    const food = foodMap[st.simFood] || foodMap.bread;
    const pillPrice = st.simUsePill ? getPrice("cocain", 6) : 0;

    const bounties = mainData?.bounties || [];
    const selBounty = st.simBattleIdx >= 0 ? bounties[st.simBattleIdx] : null;
    const rate1M = selBounty ? Number(selBounty.moneyPer1mDamages || 0) : Number(st.simRate1M || 0);
    const pool = selBounty ? Number(selBounty.moneyPool || 0) : Number(st.simPool || 0);

    // Damage math
    const baseHit = Number(st.simAttack || 0) * (1 + ammo.pct / 100) * (st.simUsePill ? 1 : 0.92);
    const critC = Math.max(0, Math.min(1, Number(st.simCritChance || 0) / 100));
    const critMult = 1 + Number(st.simCritDmg || 0) / 100;
    const hitRate = Math.max(0.1, Math.min(1, Number(st.simPrecision || 85) / 100));
    const armorRed = Math.max(0, Math.min(0.6, Number(st.simEnemyArmor || 0) / 100));

    const avgHitDmg = baseHit * (1 - critC + critC * critMult) * hitRate * (1 - armorRed);
    const hits = Math.max(1, Number(st.simHits || 1));
    const totalDmg = avgHitDmg * hits;

    const rawReward = (totalDmg / 1_000_000) * rate1M;
    const grossReward = pool > 0 ? Math.min(rawReward, pool) : rawReward;

    // 100 hits typically consume ~10 HP per hit -> ~1000 HP? In WarEra 1 hit = 10 HP, food heals hp% of 100 HP
    const hpSpent = hits * 10;
    const foodCount = food.hp > 0 ? Math.ceil(hpSpent / Math.max(1, food.hp)) : 0;
    const ammoCost = hits * ammo.price;
    const foodCost = foodCount * food.price;
    const totalCost = ammoCost + foodCost + pillPrice;
    const netProfit = grossReward - totalCost;
    const roi = totalCost > 0 ? (netProfit / totalCost) * 100 : 0;
    const breakEvenRate = totalDmg > 0 ? (totalCost / (totalDmg / 1_000_000)) : 0;

    return `
      <section class="p6-card">
        <div class="p6-card-title">حاسبة صافي ربح المعركة (Battle Profit Simulator)</div>
        <div class="p6-card-sub">احسب الدمج المتوقع وتكلفة الطلقات والأكل مقابل مكافأة الباونتي الحقيقية قبل الدخول لأي معركة.</div>

        <form class="p6-row" id="p6x-sim-load" style="margin-bottom:12px">
          <input class="p6-input" id="p6x-sim-user" value="${esc(st.simPlayerQuery)}" placeholder="اسم لاعب لتحميل هجومه ودقته تلقائياً (اختياري)" style="flex:1;min-width:220px" />
          <button type="submit" class="p6-btn">${st.simPlayerLoading ? "جاري التحميل..." : "استيراد إحصائيات اللاعب"}</button>
          ${st.simPlayerName ? `<span class="p6-mini-lbl">المحمّل: <strong style="color:var(--text)">${esc(st.simPlayerName)}</strong></span>` : ""}
        </form>

        <div class="p6-row" style="margin-bottom:12px">
          <div style="flex:1;min-width:220px">
            <label class="p6-label">اختر معركة باونتي نشطة (أو أدخل يدوياً)</label>
            <select class="p6-select" id="p6x-sim-battle">
              <option value="-1" ${st.simBattleIdx === -1 ? "selected" : ""}>إدخال يدوي (${fmt(st.simRate1M, 1)} g/1M)</option>
              ${bounties.slice(0, 20).map((b, i) => `<option value="${i}" ${st.simBattleIdx === i ? "selected" : ""}>${esc(b.countryName)} (${esc(b.sideLabelAr)}) ضد ${esc(b.opponentName)} — ${fmt(b.moneyPer1mDamages, 1)}/1M (${fmt(b.moneyPool, 0)}g)</option>`).join("")}
            </select>
          </div>
          <div style="width:140px">
            <label class="p6-label">المكافأة / مليون</label>
            <input class="p6-input mono" id="p6x-sim-rate" type="number" step="0.5" value="${fmt(rate1M, 2).replace(/,/g, "")}" />
          </div>
          <div style="width:140px">
            <label class="p6-label">المتبقي بالصندوق</label>
            <input class="p6-input mono" id="p6x-sim-pool" type="number" step="1" value="${fmt(pool, 0).replace(/,/g, "")}" />
          </div>
        </div>

        <div class="p6-grid-3" style="margin-bottom:12px">
          <div><label class="p6-label">الهجوم الأساسي (Attack)</label><input class="p6-input mono" type="number" id="p6x-sim-atk" value="${st.simAttack}" /></div>
          <div><label class="p6-label">فرصة الحرجة (Crit %)</label><input class="p6-input mono" type="number" id="p6x-sim-cc" value="${st.simCritChance}" /></div>
          <div><label class="p6-label">ضرر الحرجة (Crit Dmg %)</label><input class="p6-input mono" type="number" id="p6x-sim-cd" value="${st.simCritDmg}" /></div>
          <div><label class="p6-label">الدقة (Precision %)</label><input class="p6-input mono" type="number" id="p6x-sim-prec" value="${st.simPrecision}" /></div>
          <div><label class="p6-label">درع الخصم التقديري (%)</label><input class="p6-input mono" type="number" id="p6x-sim-arm" value="${st.simEnemyArmor}" /></div>
          <div><label class="p6-label">عدد الطلقات (Hits)</label><input class="p6-input mono" type="number" min="1" id="p6x-sim-hits" value="${st.simHits}" /></div>
        </div>

        <div class="p6-row" style="margin-bottom:14px">
          <div style="flex:1;min-width:170px">
            <label class="p6-label">نوع الذخيرة</label>
            <select class="p6-select" id="p6x-sim-ammo">
              ${Object.entries(ammoMap).map(([k, v]) => `<option value="${k}" ${st.simAmmo === k ? "selected" : ""}>${esc(v.label)} · ${fmt(v.price, 2)}g</option>`).join("")}
            </select>
          </div>
          <div style="flex:1;min-width:170px">
            <label class="p6-label">نوع الأكل</label>
            <select class="p6-select" id="p6x-sim-food">
              ${Object.entries(foodMap).map(([k, v]) => `<option value="${k}" ${st.simFood === k ? "selected" : ""}>${esc(v.label)} · ${fmt(v.price, 2)}g</option>`).join("")}
            </select>
          </div>
          <label class="p6-check" style="margin-top:18px"><input type="checkbox" id="p6x-sim-pill" ${st.simUsePill ? "checked" : ""} /> احتساب تكلفة الحبة (${fmt(getPrice("cocain", 6), 2)}g)</label>
        </div>

        <div class="p6-grid-3">
          <div class="p6-mini-box">
            <div class="p6-mini-lbl">الدمج المتوقع (${hits} طلقة)</div>
            <div class="p6-mini-val">${fmt(totalDmg, 0)}</div>
            <div class="p6-mini-lbl mono" style="margin-top:2px">متوسط الطلقة: ${fmt(avgHitDmg, 0)}</div>
          </div>
          <div class="p6-mini-box">
            <div class="p6-mini-lbl">إجمالي المكافأة / التكلفة</div>
            <div class="p6-mini-val">${fmt(grossReward, 2)} / ${fmt(totalCost, 2)} g</div>
            <div class="p6-mini-lbl mono" style="margin-top:2px">ذخيرة ${fmt(ammoCost, 1)} · أكل ${fmt(foodCost, 1)} (${foodCount})</div>
          </div>
          <div class="p6-mini-box">
            <div class="p6-mini-lbl">صافي الربح (ROI ${fmt(roi, 1)}%)</div>
            <div class="p6-mini-val ${netProfit >= 0 ? "p6-pos" : "p6-neg"}">${netProfit >= 0 ? "+" : ""}${fmt(netProfit, 2)} g</div>
            <div class="p6-mini-lbl mono" style="margin-top:2px">نقطة التعادل: ${fmt(breakEvenRate, 1)} g/1M</div>
          </div>
        </div>
      </section>
    `;
  }

  /* ================= Event Binding ================= */
  function bindEvents(root, ctx) {
    // Auto-alert watcher
    root.querySelector("#p6x-auto-save")?.addEventListener("click", async () => {
      st.autoBusy = true;
      ctx.rerender();
      try {
        const res = await apiPost({
          action: "save_auto_config",
          config: {
            enabled: Boolean(root.querySelector("#p6x-auto-enabled")?.checked),
            watchHighBounties: Boolean(root.querySelector("#p6x-auto-bounty")?.checked),
            watchEasyGear: Boolean(root.querySelector("#p6x-auto-gear")?.checked),
            mentionEveryone: Boolean(root.querySelector("#p6x-auto-ping")?.checked),
            intervalMin: Number(root.querySelector("#p6x-auto-interval")?.value || 15),
            countryCode: ctx.getCountry()?.code || "iq",
          },
        });
        ctx.showToast(res?.message || "تم حفظ إعدادات الرصد التلقائي ✓");
        await loadAutoStatus(ctx, true);
      } catch (e) {
        ctx.showToast(e instanceof Error ? e.message : "فشل حفظ الإعدادات");
      } finally {
        st.autoBusy = false;
        ctx.rerender();
      }
    });

    root.querySelector("#p6x-auto-run")?.addEventListener("click", async () => {
      st.autoBusy = true;
      ctx.rerender();
      try {
        const res = await apiPost({ action: "run_auto_now" });
        ctx.showToast(res?.state?.lastSummary || `تم إرسال ${res?.sentCount || 0} تنبيه ✓`);
        await loadAutoStatus(ctx, true);
      } catch (e) {
        ctx.showToast(e instanceof Error ? e.message : "تعذّر تشغيل الرصد التلقائي");
      } finally {
        st.autoBusy = false;
        ctx.rerender();
      }
    });

    root.querySelector("#p6x-auto-clear")?.addEventListener("click", async () => {
      st.autoBusy = true;
      ctx.rerender();
      try {
        const res = await apiPost({ action: "clear_auto_log" });
        ctx.showToast(res?.message || "تم مسح السجل ✓");
        await loadAutoStatus(ctx, true);
      } catch (e) {
        ctx.showToast(e instanceof Error ? e.message : "تعذّر مسح السجل");
      } finally {
        st.autoBusy = false;
        ctx.rerender();
      }
    });

    // Workers / Employee Manager
    root.querySelector("#p6x-w-refresh")?.addEventListener("click", () => loadWorkers(ctx, true));
    root.querySelector("#p6x-w-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      st.workersOwner = root.querySelector("#p6x-w-owner")?.value || "";
      st.workersWagePerPP = Math.max(0, Number(root.querySelector("#p6x-w-wage")?.value || 0));
      loadWorkers(ctx, true);
    });
    root.querySelector("#p6x-w-wage")?.addEventListener("change", (e) => {
      st.workersWagePerPP = Math.max(0, Number(e.target.value || 0));
      ctx.rerender();
    });

    // Market Order Book & Price History
    root.querySelector("#p6x-m-refresh")?.addEventListener("click", () => loadMarket(ctx, true));
    root.querySelector("#p6x-m-item")?.addEventListener("change", (e) => {
      st.marketItem = e.target.value;
      loadMarket(ctx, false);
    });
    root.querySelectorAll("[data-p6x-pick-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.marketItem = btn.dataset.p6xPickItem;
        loadMarket(ctx, false);
      });
    });

    // Compare
    root.querySelector("#p6x-cmp-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      st.cmpU1 = root.querySelector("#p6x-cmp-u1")?.value || "";
      st.cmpU2 = root.querySelector("#p6x-cmp-u2")?.value || "";
      runCompare(ctx);
    });
    root.querySelector("#p6x-cmp-me")?.addEventListener("click", () => {
      const me = ctx.getProfile?.()?.username || "";
      if (me) {
        st.cmpU1 = me;
        ctx.rerender();
      }
    });

    // Profit Simulator
    root.querySelector("#p6x-sim-load")?.addEventListener("submit", (e) => {
      e.preventDefault();
      st.simPlayerQuery = root.querySelector("#p6x-sim-user")?.value || "";
      loadSimPlayer(ctx);
    });
    root.querySelector("#p6x-sim-battle")?.addEventListener("change", (e) => {
      st.simBattleIdx = Number(e.target.value);
      ctx.rerender();
    });
    const bindSim = (id, key, isNum = true) => {
      root.querySelector(id)?.addEventListener("change", (e) => {
        if (isNum) st[key] = Number(e.target.value || 0);
        else st[key] = e.target.value;
        if (key === "simRate1M" || key === "simPool") st.simBattleIdx = -1;
        ctx.rerender();
      });
    };
    bindSim("#p6x-sim-rate", "simRate1M");
    bindSim("#p6x-sim-pool", "simPool");
    bindSim("#p6x-sim-atk", "simAttack");
    bindSim("#p6x-sim-cc", "simCritChance");
    bindSim("#p6x-sim-cd", "simCritDmg");
    bindSim("#p6x-sim-prec", "simPrecision");
    bindSim("#p6x-sim-arm", "simEnemyArmor");
    bindSim("#p6x-sim-hits", "simHits");
    bindSim("#p6x-sim-ammo", "simAmmo", false);
    bindSim("#p6x-sim-food", "simFood", false);
    root.querySelector("#p6x-sim-pill")?.addEventListener("change", (e) => {
      st.simUsePill = Boolean(e.target.checked);
      ctx.rerender();
    });
  }

  window.Phase6Extra = {
    renderAutoAlertPanel,
    renderWorkersSub,
    renderMarketSub,
    renderCompareSub,
    renderProfitSub,
    bindEvents,
  };
})();
