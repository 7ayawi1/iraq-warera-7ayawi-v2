/* Ministry of Media & Emergency Announcements — موقع العراق (7ayawi)
 * - Broadcasts visible to EVERY visitor right below the status strip
 * - Publishing/deleting & treasury saves restricted to Iraq President/VP/Ministers (WARERA_API_KEY)
 *   or Ministry of Media access code (verified via HMAC token, API key is never stored!)
 */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const TOKEN_KEY = "iraq_leader_token_cache";

  const SEV_META = {
    critical: { label: "عاجل جداً", icon: "🚨" },
    battle: { label: "نداء قتال", icon: "⚔️" },
    warning: { label: "تحذير", icon: "⚠️" },
    info: { label: "بيان رسمي", icon: "📢" },
  };

  const state = {
    announcements: [],
    session: null,
    token: sessionStorage.getItem(TOKEN_KEY) || "",
    modalOpen: false,
    modalTab: "feed", // feed | auth
    authMode: "apikey", // apikey | code
    busy: false,
    err: "",
    dbOffline: false,
  };

  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 3000);
  }

  function timeAgo(ts) {
    const d = Date.now() - Number(ts || 0);
    if (d < 60000) return "الآن";
    const m = Math.floor(d / 60000);
    if (m < 60) return `منذ ${m} د`;
    const h = Math.floor(m / 60);
    if (h < 24) return `منذ ${h} س`;
    return `منذ ${Math.floor(h / 24)} ي`;
  }

  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    if (state.token) h["Authorization"] = `Bearer ${state.token}`;
    return h;
  }

  async function copyText(txt) {
    try { await navigator.clipboard.writeText(txt); toast("تم نسخ البيان لديسكورد ✓"); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = txt; document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); ta.remove(); toast("تم نسخ البيان لديسكورد ✓");
    }
  }

  async function loadAnnouncements() {
    try {
      const res = await fetch("/api/announcements", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      state.announcements = Array.isArray(data.announcements) ? data.announcements : [];
      state.dbOffline = Boolean(data.dbOffline);
      renderBanner();
      updateHeaderBtn();
      if (state.modalOpen) renderModal();
    } catch {}
  }

  async function checkSession() {
    try {
      const res = await fetch("/api/media-auth", { headers: authHeaders(), credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      state.session = data.authenticated ? data.session : null;
      if (!data.authenticated) { state.token = ""; sessionStorage.removeItem(TOKEN_KEY); }
      updateHeaderBtn();
      if (state.modalOpen) renderModal();
    } catch {}
  }

  function updateHeaderBtn() {
    const btn = document.getElementById("media-open-btn");
    if (!btn) return;
    btn.classList.toggle("verified", Boolean(state.session));
    const dot = btn.querySelector(".media-count-dot");
    if (dot) {
      const n = state.announcements.length;
      dot.textContent = String(n);
      dot.classList.toggle("hidden", n === 0);
    }
  }

  function renderBanner() {
    let el = document.getElementById("media-broadcast-banner");
    const top = state.announcements[0];
    if (!top) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement("div");
      el.id = "media-broadcast-banner";
      el.addEventListener("click", () => { state.modalTab = "feed"; state.modalOpen = true; renderModal(); });
      const strip = document.querySelector(".status-strip");
      if (strip && strip.parentNode) strip.parentNode.insertBefore(el, strip.nextSibling);
      else document.body.prepend(el);
    }
    const meta = SEV_META[top.severity] || SEV_META.critical;
    el.className = `media-banner sev-${esc(top.severity)}`;
    el.innerHTML = `
      <div class="media-banner-inner">
        <div class="media-banner-main">
          <span class="media-live-pill"><i class="media-live-dot"></i> ${meta.icon} ${esc(meta.label)}</span>
          <span class="media-banner-text">${esc(top.title)} — ${esc(top.body)}</span>
        </div>
        <span class="media-banner-meta">👑 ${esc(top.authorRole)} · ${timeAgo(top.createdAt)} ${state.announcements.length > 1 ? `(+${state.announcements.length - 1})` : ""} ◂</span>
      </div>
    `;
  }

  function renderModal() {
    let overlay = document.getElementById("media-modal-overlay");
    if (!state.modalOpen) { if (overlay) overlay.remove(); return; }
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "media-modal-overlay";
      overlay.className = "media-backdrop";
      document.body.appendChild(overlay);
      overlay.addEventListener("click", (e) => { if (e.target === overlay) { state.modalOpen = false; renderModal(); } });
    }

    const feedHtml = state.announcements.length
      ? state.announcements.map((a) => {
          const meta = SEV_META[a.severity] || SEV_META.critical;
          return `
            <div class="media-card sev-${esc(a.severity)}">
              <div class="media-card-head">
                <strong style="font-size:0.96rem">${a.pinned ? "📌 " : ""}${meta.icon} ${esc(a.title)}</strong>
                <span class="p1-badge ${a.severity === "critical" || a.severity === "battle" ? "debuff" : a.severity === "warning" ? "none" : "ready"}">${esc(meta.label)}</span>
              </div>
              <div class="media-card-body">${esc(a.body)}</div>
              <div class="media-card-foot">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <span class="media-role-badge">👑 ${esc(a.authorRole)}</span>
                  <span>${esc(a.authorName)} · ${timeAgo(a.createdAt)}</span>
                </div>
                <div class="p2-btn-row">
                  <button type="button" class="p2-btn-ghost" data-media-copy="${esc(a.id)}">📋 نسخ لديسكورد</button>
                  ${state.session ? `<button type="button" class="p2-btn-ghost" style="color:#f87171" data-media-del="${esc(a.id)}">حذف</button>` : ""}
                </div>
              </div>
            </div>
          `;
        }).join("")
      : `<div class="p2-note" style="text-align:center;margin:0">لا توجد إعلانات طارئة حالياً. ستظهر هنا كل البيانات الرسمية فور نشرها من القيادة أو وزارة الإعلام.</div>`;

    const authSection = state.session
      ? `
        <div class="media-verified-bar">
          <div>✅ موثّق: <strong>${esc(state.session.username)}</strong> <span class="media-role-badge">${esc(state.session.roleLabel)}</span></div>
          <button type="button" class="p2-btn-ghost" id="media-logout">تسجيل خروج</button>
        </div>
        <form id="media-post-form" class="media-auth-box">
          <div style="font-weight:800;font-size:0.92rem">📢 نشر إعلان طارئ جديد (يظهر فوراً لكل زوار الموقع)</div>
          ${state.dbOffline ? `<div class="p2-note" style="margin:0;border-color:rgba(245,158,11,0.5);color:#fbbf24">⚠️ قاعدة البيانات غير متصلة حالياً (تحقق من متغير <code>DATABASE_URL</code> على Vercel) — قد يتعذّر حفظ الإعلان حتى يتم ربط قاعدة البيانات.</div>` : ""}
          <div class="p2-field"><label>العنوان</label><input class="p2-input" id="media-title" maxlength="120" placeholder="مثال: نداء قتال عاجل — جبهة بغداد" required /></div>
          <div class="p2-field"><label>نص الإعلان</label><textarea class="media-textarea" id="media-body" maxlength="1800" placeholder="اكتب التوجيه أو الخبر العاجل..." required></textarea></div>
          <div class="media-row-2">
            <div class="p2-field"><label>الأولوية</label>
              <select class="p2-select" id="media-sev">
                <option value="critical">🚨 عاجل جداً</option>
                <option value="battle">⚔️ نداء قتال</option>
                <option value="warning">⚠️ تحذير</option>
                <option value="info">📢 بيان رسمي</option>
              </select>
            </div>
            <div class="p2-field"><label>مدة البقاء (ساعات، 0 = دائم)</label><input class="p2-input mono" type="number" min="0" max="720" id="media-hrs" value="24" /></div>
          </div>
          <label class="p1-nc-check"><input type="checkbox" id="media-pin" checked /> <span>تثبيت الإعلان أعلى البث الطارئ</span></label>
          ${state.err ? `<div class="crimson-text" style="font-size:0.82rem">${esc(state.err)}</div>` : ""}
          <button type="submit" class="btn-primary" ${state.busy ? "disabled" : ""}>${state.busy ? "جاري النشر..." : "🚨 بث الإعلان للجميع"}</button>
        </form>
      `
      : `
        <div class="media-auth-box">
          <div style="font-weight:800;font-size:0.92rem">🔐 بوابة القيادة ووزارة الإعلام (للمصرّح لهم فقط)</div>
          <p class="p2-note" style="margin:0">يُتيح هذا التوثيق نشر/حذف الإعلانات الطارئة وحفظ مخزون الخزينة. لا يُخزّن مفتاح اللعبة أبداً على الخادم أو المتصفح — يُستخدم مرة واحدة للتحقق من منصبك الرسمي في حكومة العراق فقط.</p>
          <div class="p1-subtabs">
            <button type="button" class="p1-subtab ${state.authMode === "apikey" ? "active" : ""}" data-media-amode="apikey">🔑 مفتاح WarEra (رئيس/نائب/وزير)</button>
            <button type="button" class="p1-subtab ${state.authMode === "code" ? "active" : ""}" data-media-amode="code">🛡️ رمز وزارة الإعلام</button>
          </div>
          <form id="media-auth-form" style="display:flex;flex-direction:column;gap:8px">
            ${state.authMode === "apikey"
              ? `<div class="p2-field"><label>WARERA_API_KEY الخاص بك</label><input class="p2-input mono" type="password" id="media-key-input" placeholder="أدخل مفتاح API الخاص بحسابك في WarEra" autocomplete="off" required /></div>`
              : `<div class="p2-field"><label>رمز الوصول السري (MEDIA_ACCESS_CODE)</label><input class="p2-input mono" type="password" id="media-code-input" placeholder="أدخل رمز وزارة الإعلام" autocomplete="off" required /></div>`
            }
            ${state.err ? `<div class="crimson-text" style="font-size:0.82rem">${esc(state.err)}</div>` : ""}
            <button type="submit" class="btn-primary" ${state.busy ? "disabled" : ""}>${state.busy ? "جاري التحقق..." : "تحقق وافتح لوحة البث"}</button>
          </form>
        </div>
      `;

    overlay.innerHTML = `
      <div class="media-modal" role="dialog" aria-modal="true">
        <div class="media-modal-head">
          <div class="media-modal-title">
            <div class="media-emblem">📡</div>
            <div>
              <strong style="font-size:1.05rem">وزارة الإعلام والإعلانات الطارئة</strong>
              <div style="font-size:0.75rem;color:var(--text-muted)">البث الرسمي لجمهورية العراق — مرئي لجميع زوار الموقع</div>
            </div>
          </div>
          <button type="button" class="p2-btn-ghost" id="media-close">إغلاق ×</button>
        </div>
        <div class="media-modal-body">
          <div class="p1-subtabs">
            <button type="button" class="p1-subtab ${state.modalTab === "feed" ? "active" : ""}" data-media-tab="feed">📢 البث والإعلانات (${state.announcements.length})</button>
            <button type="button" class="p1-subtab ${state.modalTab === "auth" ? "active" : ""}" data-media-tab="auth">${state.session ? "✍️ نشر إعلان" : "🔐 دخول القيادة"}</button>
          </div>
          ${state.modalTab === "feed" ? feedHtml : authSection}
        </div>
      </div>
    `;

    overlay.querySelector("#media-close")?.addEventListener("click", () => { state.modalOpen = false; renderModal(); });
    overlay.querySelectorAll("[data-media-tab]").forEach((b) => b.addEventListener("click", () => { state.err = ""; state.modalTab = b.dataset.mediaTab; renderModal(); }));
    overlay.querySelectorAll("[data-media-amode]").forEach((b) => b.addEventListener("click", () => { state.err = ""; state.authMode = b.dataset.mediaAmode; renderModal(); }));

    overlay.querySelectorAll("[data-media-copy]").forEach((b) => b.addEventListener("click", () => {
      const a = state.announcements.find((x) => x.id === b.dataset.mediaCopy);
      if (!a) return;
      const meta = SEV_META[a.severity] || SEV_META.critical;
      copyText(`${meta.icon} **${a.title}** (${meta.label})\n${a.body}\n— ${a.authorRole} (${a.authorName}) | موقع العراق (7ayawi)`);
    }));

    overlay.querySelectorAll("[data-media-del]").forEach((b) => b.addEventListener("click", async () => {
      try {
        const res = await fetch(`/api/announcements?id=${encodeURIComponent(b.dataset.mediaDel)}`, { method: "DELETE", headers: authHeaders(), credentials: "same-origin" });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          toast(err.error || "تعذّر حذف الإعلان.");
          return;
        }
        toast("تم حذف الإعلان.");
        await loadAnnouncements();
      } catch { toast("تعذّر حذف الإعلان."); }
    }));

    overlay.querySelector("#media-logout")?.addEventListener("click", async () => {
      await fetch("/api/media-auth", { method: "DELETE", credentials: "same-origin" }).catch(() => {});
      state.session = null; state.token = ""; sessionStorage.removeItem(TOKEN_KEY);
      updateHeaderBtn(); toast("تم تسجيل الخروج من لوحة القيادة."); renderModal();
    });

    overlay.querySelector("#media-auth-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      state.busy = true; state.err = ""; renderModal();
      const payload = state.authMode === "apikey"
        ? { apiKey: document.getElementById("media-key-input")?.value?.trim() || "" }
        : { accessCode: document.getElementById("media-code-input")?.value?.trim() || "" };
      try {
        const res = await fetch("/api/media-auth", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(payload) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { state.err = data.error || "فشل التحقق."; return; }
        state.token = data.token || "";
        if (state.token) sessionStorage.setItem(TOKEN_KEY, state.token);
        state.session = data.session || null;
        updateHeaderBtn();
        toast(`أهلاً بك — تم توثيق صفتك: ${state.session?.roleLabel || "قيادة"} ✓`);
      } catch { state.err = "تعذّر الاتصال بالخادم."; }
      finally { state.busy = false; renderModal(); }
    });

    overlay.querySelector("#media-post-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      state.busy = true; state.err = "";
      const title = document.getElementById("media-title")?.value?.trim() || "";
      const body = document.getElementById("media-body")?.value?.trim() || "";
      const severity = document.getElementById("media-sev")?.value || "critical";
      const expiresInHours = Number(document.getElementById("media-hrs")?.value || 0);
      const pinned = Boolean(document.getElementById("media-pin")?.checked);
      renderModal();
      try {
        const res = await fetch("/api/announcements", {
          method: "POST",
          headers: authHeaders(),
          credentials: "same-origin",
          body: JSON.stringify({ title, body, severity, expiresInHours, pinned }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { state.err = data.error || "تعذّر نشر الإعلان."; return; }
        toast("🚨 تم بث الإعلان الطارئ لجميع زوار الموقع!");
        state.modalTab = "feed";
        await loadAnnouncements();
      } catch { state.err = "تعذّر الاتصال بالخادم."; }
      finally { state.busy = false; renderModal(); }
    });
  }

  function init() {
    const actions = document.querySelector(".header-actions");
    if (actions && !document.getElementById("media-open-btn")) {
      const btn = document.createElement("button");
      btn.id = "media-open-btn";
      btn.type = "button";
      btn.className = "icon-btn media-hdr-btn";
      btn.title = "وزارة الإعلام والإعلانات الطارئة";
      btn.innerHTML = `<span>📢</span><span class="btn-label">الإعلام</span><span class="media-count-dot hidden">0</span>`;
      btn.addEventListener("click", () => { state.err = ""; state.modalOpen = true; renderModal(); });
      actions.prepend(btn);
    }
    loadAnnouncements();
    checkSession();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.MediaHub = {
    openModal: (tab = "feed") => { state.err = ""; state.modalTab = tab; state.modalOpen = true; renderModal(); },
    openAuthModal: () => { state.err = ""; state.modalTab = "auth"; state.modalOpen = true; renderModal(); },
    getToken: () => state.token,
    getSession: () => state.session,
    refresh: loadAnnouncements,
  };
})();
