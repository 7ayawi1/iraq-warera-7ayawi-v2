import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import {
  cacheGet,
  cacheSet,
  mapLimit,
  pickKey,
  upstreamHeaders,
} from "@/lib/warera";
import { MANAGED_COUNTRIES, resolveManagedCountry } from "@/lib/countries";
import { trpcGetFast } from "@/lib/mu-allocator";
import { getDiscordConfigState, sendDiscordWebhookPayload } from "@/lib/alerts-and-metrics";

type AnyObj = Record<string, any>;

export const HIGH_BOUNTY_RATE_PER_1K = 0.04; // >= 40 gold / 1M damage
export const HIGH_BOUNTY_MIN_POOL = 50;      // > 50 gold remaining
export const EASY_GEAR_MAX_DMG = 100_000;    // <= 100,000 dmg

export interface AutoAlertConfig {
  enabled: boolean;
  intervalMin: number;
  watchHighBounties: boolean;
  watchEasyGear: boolean;
  mentionEveryone: boolean;
  countryCode: string;
}

export interface AutoAlertLogEntry {
  key: string;
  kind: "bounty" | "gear";
  title: string;
  sentAt: string;
}

export interface AutoAlertState {
  config: AutoAlertConfig;
  sentKeys: string[];
  sentLog: AutoAlertLogEntry[];
  lastRunAt: string | null;
  lastSummary: string;
}

export const DEFAULT_AUTO_ALERT_CONFIG: AutoAlertConfig = {
  enabled: false,
  intervalMin: 15,
  watchHighBounties: true,
  watchEasyGear: true,
  mentionEveryone: true,
  countryCode: "iq",
};

const STATE_KEY = "global";
const MAX_SENT_KEYS = 400;
const MAX_SENT_LOG = 40;
const MAX_MEM_SNAPSHOTS = 180;

const g = globalThis as typeof globalThis & {
  __toolsAutoAlertState?: AutoAlertState;
  __toolsAutoAlertTimer?: ReturnType<typeof setInterval>;
  __toolsAutoAlertBusy?: boolean;
  __toolsMarketHistoryMem?: Array<{ ts: number; prices: Record<string, number> }>;
};

function getMemState(): AutoAlertState {
  if (!g.__toolsAutoAlertState) {
    g.__toolsAutoAlertState = {
      config: { ...DEFAULT_AUTO_ALERT_CONFIG },
      sentKeys: [],
      sentLog: [],
      lastRunAt: null,
      lastSummary: "لم يتم التشغيل بعد",
    };
  }
  return g.__toolsAutoAlertState;
}

let tablesReady: Promise<void> | null = null;
export function ensureToolsExtraTables() {
  if (!hasDatabase) return Promise.resolve();
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS market_price_snapshots (
          id BIGSERIAL PRIMARY KEY,
          taken_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          prices JSONB NOT NULL DEFAULT '{}'::jsonb
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_market_price_snapshots_time
        ON market_price_snapshots (taken_at DESC)
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS tools_auto_alert_state (
          state_key TEXT PRIMARY KEY,
          config JSONB NOT NULL DEFAULT '{}'::jsonb,
          sent_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
          sent_log JSONB NOT NULL DEFAULT '[]'::jsonb,
          last_run_at TIMESTAMPTZ,
          last_summary TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
    })().catch((e) => {
      tablesReady = null;
      throw e;
    });
  }
  return tablesReady;
}

export async function recordMarketSnapshot(prices: Record<string, number>) {
  if (!prices || typeof prices !== "object" || !Object.keys(prices).length) return;
  const now = Date.now();
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(prices)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) clean[k] = Math.round(n * 10000) / 10000;
  }
  if (!Object.keys(clean).length) return;

  if (!g.__toolsMarketHistoryMem) g.__toolsMarketHistoryMem = [];
  const lastMem = g.__toolsMarketHistoryMem.at(-1);
  // Record at most once every 3 minutes to keep chart smooth & storage tiny
  if (!lastMem || now - lastMem.ts >= 3 * 60 * 1000) {
    g.__toolsMarketHistoryMem.push({ ts: now, prices: clean });
    if (g.__toolsMarketHistoryMem.length > MAX_MEM_SNAPSHOTS) {
      g.__toolsMarketHistoryMem.splice(0, g.__toolsMarketHistoryMem.length - MAX_MEM_SNAPSHOTS);
    }
  }

  if (hasDatabase) {
    try {
      await ensureToolsExtraTables();
      const recent = await db.execute(sql`
        SELECT taken_at FROM market_price_snapshots ORDER BY taken_at DESC LIMIT 1
      `);
      const lastDbTs = (recent.rows?.[0] as AnyObj | undefined)?.taken_at
        ? new Date(String((recent.rows[0] as AnyObj).taken_at)).getTime()
        : 0;
      if (!lastDbTs || now - lastDbTs >= 5 * 60 * 1000) {
        await db.execute(sql`
          INSERT INTO market_price_snapshots (taken_at, prices)
          VALUES (NOW(), ${JSON.stringify(clean)}::jsonb)
        `);
        // Prune very old rows beyond 400 snapshots
        await db.execute(sql`
          DELETE FROM market_price_snapshots
          WHERE id NOT IN (
            SELECT id FROM market_price_snapshots ORDER BY taken_at DESC LIMIT 400
          )
        `);
      }
    } catch {
      /* non-fatal */
    }
  }
}

export async function getMarketPriceHistory(itemCode: string, limit = 60): Promise<Array<{ ts: number; price: number }>> {
  const safeLimit = Math.max(5, Math.min(200, Math.round(limit)));
  const points: Array<{ ts: number; price: number }> = [];

  if (hasDatabase) {
    try {
      await ensureToolsExtraTables();
      const res = await db.execute(sql`
        SELECT taken_at, prices -> ${itemCode} AS p
        FROM market_price_snapshots
        WHERE prices ? ${itemCode}
        ORDER BY taken_at DESC
        LIMIT ${safeLimit}
      `);
      for (const r of (res.rows || []) as AnyObj[]) {
        const p = Number(r.p);
        const ts = new Date(String(r.taken_at)).getTime();
        if (Number.isFinite(p) && p > 0 && Number.isFinite(ts)) {
          points.push({ ts, price: Math.round(p * 10000) / 10000 });
        }
      }
      points.reverse();
    } catch {
      /* fallback to memory */
    }
  }

  if (!points.length && g.__toolsMarketHistoryMem?.length) {
    for (const snap of g.__toolsMarketHistoryMem.slice(-safeLimit)) {
      const p = Number(snap.prices?.[itemCode]);
      if (Number.isFinite(p) && p > 0) points.push({ ts: snap.ts, price: p });
    }
  }
  return points;
}

export async function loadAutoAlertState(): Promise<AutoAlertState> {
  if (hasDatabase) {
    try {
      await ensureToolsExtraTables();
      const res = await db.execute(sql`
        SELECT config, sent_keys, sent_log, last_run_at, last_summary
        FROM tools_auto_alert_state
        WHERE state_key = ${STATE_KEY}
        LIMIT 1
      `);
      const row = res.rows?.[0] as AnyObj | undefined;
      if (row) {
        const merged: AutoAlertState = {
          config: sanitizeAutoConfig(row.config, DEFAULT_AUTO_ALERT_CONFIG),
          sentKeys: Array.isArray(row.sent_keys) ? row.sent_keys.map(String).slice(-MAX_SENT_KEYS) : [],
          sentLog: Array.isArray(row.sent_log) ? (row.sent_log as AutoAlertLogEntry[]).slice(0, MAX_SENT_LOG) : [],
          lastRunAt: row.last_run_at ? new Date(String(row.last_run_at)).toISOString() : null,
          lastSummary: String(row.last_summary || "لم يتم التشغيل بعد"),
        };
        g.__toolsAutoAlertState = merged;
        return merged;
      }
    } catch {
      /* fall through to mem */
    }
  }
  return getMemState();
}

export async function saveAutoAlertState(next: AutoAlertState): Promise<void> {
  const safe: AutoAlertState = {
    config: sanitizeAutoConfig(next.config, DEFAULT_AUTO_ALERT_CONFIG),
    sentKeys: next.sentKeys.slice(-MAX_SENT_KEYS),
    sentLog: next.sentLog.slice(0, MAX_SENT_LOG),
    lastRunAt: next.lastRunAt,
    lastSummary: String(next.lastSummary || "").slice(0, 300),
  };
  g.__toolsAutoAlertState = safe;

  if (hasDatabase) {
    try {
      await ensureToolsExtraTables();
      await db.execute(sql`
        INSERT INTO tools_auto_alert_state (state_key, config, sent_keys, sent_log, last_run_at, last_summary, updated_at)
        VALUES (
          ${STATE_KEY},
          ${JSON.stringify(safe.config)}::jsonb,
          ${JSON.stringify(safe.sentKeys)}::jsonb,
          ${JSON.stringify(safe.sentLog)}::jsonb,
          ${safe.lastRunAt ? safe.lastRunAt : null}::timestamptz,
          ${safe.lastSummary},
          NOW()
        )
        ON CONFLICT (state_key) DO UPDATE SET
          config = EXCLUDED.config,
          sent_keys = EXCLUDED.sent_keys,
          sent_log = EXCLUDED.sent_log,
          last_run_at = EXCLUDED.last_run_at,
          last_summary = EXCLUDED.last_summary,
          updated_at = NOW()
      `);
    } catch {
      /* non-fatal */
    }
  }
}

export function sanitizeAutoConfig(raw: AnyObj | undefined, base: AutoAlertConfig): AutoAlertConfig {
  if (!raw || typeof raw !== "object") return { ...base };
  const rawInt = Number(raw.intervalMin);
  const allowedIntervals = [5, 10, 15, 30, 60];
  const intervalMin = allowedIntervals.includes(rawInt)
    ? rawInt
    : Number.isFinite(rawInt)
      ? Math.max(5, Math.min(60, Math.round(rawInt)))
      : base.intervalMin;
  const code = String(raw.countryCode || base.countryCode || "iq").toLowerCase();
  const validCode = MANAGED_COUNTRIES.some((c) => c.code === code) ? code : "iq";
  return {
    enabled: raw.enabled === undefined ? base.enabled : Boolean(raw.enabled),
    intervalMin,
    watchHighBounties: raw.watchHighBounties === undefined ? base.watchHighBounties : Boolean(raw.watchHighBounties),
    watchEasyGear: raw.watchEasyGear === undefined ? base.watchEasyGear : Boolean(raw.watchEasyGear),
    mentionEveryone: raw.mentionEveryone === undefined ? base.mentionEveryone : Boolean(raw.mentionEveryone),
    countryCode: validCode,
  };
}

function tierFromCode(code: string | undefined | null): { tier: number; labelAr: string } {
  const m = String(code || "").match(/(\d+)$/);
  const n = m ? Number(m[1]) : 1;
  if (n >= 6) return { tier: 6, labelAr: "ذهبي / خرافي (T6)" };
  if (n === 5) return { tier: 5, labelAr: "ذهبي / أسطوري (T5)" };
  if (n === 4) return { tier: 4, labelAr: "بنفسجي / ملحمي (T4)" };
  if (n === 3) return { tier: 3, labelAr: "أزرق / نادر (T3)" };
  if (n === 2) return { tier: 2, labelAr: "أخضر (T2)" };
  return { tier: 1, labelAr: "شائع (T1)" };
}

function gearNameAr(code: string): string {
  const c = String(code || "").toLowerCase();
  const base = c.startsWith("helmet") ? "خوذة"
    : c.startsWith("chest") ? "درع صدر"
    : c.startsWith("pants") ? "بنطال"
    : c.startsWith("boots") ? "حذاء"
    : c.startsWith("gloves") ? "قفازات"
    : c.startsWith("sickle") ? "منجل"
    : c.startsWith("pickaxe") ? "معول"
    : c.startsWith("skillet") ? "مقلاة"
    : c.startsWith("hammer") ? "مطرقة"
    : c.startsWith("flask") ? "قارورة"
    : c.startsWith("caliper") ? "فرجار"
    : code;
  const num = String(code || "").match(/(\d+)$/)?.[1];
  return num ? `${base} T${num}` : base;
}

const fmtNum = (n: number, d = 1) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: d });

export async function runAutoBattleAlertScan(opts: {
  headers?: Record<string, string>;
  forceBypassDedupe?: boolean;
  triggerSource?: string;
} = {}) {
  if (g.__toolsAutoAlertBusy) {
    return { ok: false, skipped: true, reason: "فحص آخر قيد التنفيذ حالياً" };
  }
  g.__toolsAutoAlertBusy = true;
  try {
    const state = await loadAutoAlertState();
    const cfg = state.config;
    const target = resolveManagedCountry(cfg.countryCode);
    const discord = await getDiscordConfigState(target.id);
    const headers = opts.headers || upstreamHeaders(pickKey(new Request("https://local")));
    const nowIso = new Date().toISOString();

    if (!discord.effectiveWebhook) {
      state.lastRunAt = nowIso;
      state.lastSummary = `لم يتم الإرسال: لا يوجد Discord Webhook مربوط لـ ${target.nameAr}`;
      await saveAutoAlertState(state);
      return { ok: false, sentCount: 0, error: state.lastSummary, state };
    }

    const [battlesResp, countriesResp, regsObj] = await Promise.all([
      trpcGetFast("battle.getBattles", { isActive: true, limit: 100 }, headers, 10000),
      cacheGet<AnyObj[]>("meta:countries") ?? trpcGetFast("country.getAllCountries", undefined, headers, 10000),
      cacheGet<AnyObj>("meta:regions") ?? trpcGetFast("region.getRegionsObject", undefined, headers, 10000),
    ]);
    if (Array.isArray(countriesResp) && countriesResp.length) cacheSet("meta:countries", countriesResp, 15 * 60 * 1000);
    if (regsObj && typeof regsObj === "object") cacheSet("meta:regions", regsObj, 30 * 60 * 1000);

    const countryById = new Map<string, AnyObj>();
    for (const c of Array.isArray(countriesResp) ? countriesResp : []) if (c?._id) countryById.set(c._id, c);

    const activeBattles: AnyObj[] = Array.isArray(battlesResp?.items) ? battlesResp.items : [];
    const sentSet = new Set(opts.forceBypassDedupe ? [] : state.sentKeys);

    const newBounties: Array<{ key: string; line: string; title: string }> = [];
    if (cfg.watchHighBounties) {
      for (const b of activeBattles) {
        const reg = b?.defender?.region && regsObj ? regsObj[b.defender.region] : null;
        const attC = countryById.get(b?.attacker?.country) || {};
        const defC = countryById.get(b?.defender?.country) || {};
        const round = Number(b?.currentRound?.number ?? 1);
        for (const side of ["attacker", "defender"] as const) {
          const sd = b?.[side];
          const pool = Number(sd?.moneyPool ?? 0);
          const rate1k = Number(sd?.moneyPer1kDamages ?? 0);
          if (rate1k < HIGH_BOUNTY_RATE_PER_1K || pool <= HIGH_BOUNTY_MIN_POOL) continue;
          const key = `bounty:${b._id}:${side}:${round}`;
          if (sentSet.has(key)) continue;
          const cName = String((side === "attacker" ? attC : defC)?.name || "—");
          const oName = String((side === "attacker" ? defC : attC)?.name || "—");
          const sideAr = side === "attacker" ? "مهاجم" : "مدافع";
          const rate1m = Math.round(rate1k * 1000 * 100) / 100;
          newBounties.push({
            key,
            title: `باونتي ${fmtNum(rate1m, 1)}/1M: ${cName} ضد ${oName}`,
            line: `• **${cName}** (${sideAr}) ضد **${oName}** — \`${reg?.name || "منطقة"}\` | **${fmtNum(rate1m, 1)} عملة/1M** | متبقي **${fmtNum(pool, 1)}g** | [دخول](https://app.warera.io/battle/${b._id})`,
          });
        }
      }
    }

    const newGear: Array<{ key: string; line: string; title: string }> = [];
    if (cfg.watchEasyGear) {
      const scanTargets = [...activeBattles]
        .sort((a, b) => {
          const aDmg = Number(a?.currentRound?.attacker?.damages ?? 0) + Number(a?.currentRound?.defender?.damages ?? 0);
          const bDmg = Number(b?.currentRound?.attacker?.damages ?? 0) + Number(b?.currentRound?.defender?.damages ?? 0);
          return aDmg - bDmg;
        })
        .slice(0, 24);

      await mapLimit(scanTargets, 6, async (b) => {
        const [atkRank, defRank] = await Promise.all([
          trpcGetFast("battleRanking.getRanking", { battleId: b._id, type: "user", side: "attacker", dataType: "damage", limit: 30 }, headers, 7000),
          trpcGetFast("battleRanking.getRanking", { battleId: b._id, type: "user", side: "defender", dataType: "damage", limit: 30 }, headers, 7000),
        ]);
        const reg = b?.defender?.region && regsObj ? regsObj[b.defender.region] : null;
        const attC = countryById.get(b?.attacker?.country) || {};
        const defC = countryById.get(b?.defender?.country) || {};
        for (const [side, rankResp] of [["attacker", atkRank], ["defender", defRank]] as const) {
          const items: AnyObj[] = Array.isArray(rankResp?.items) ? rankResp.items : [];
          for (const row of items) {
            const code = row?.lootItem?.code;
            if (!code) continue;
            const info = tierFromCode(code);
            const dmg = Number(row?.value ?? 0);
            if (info.tier < 4 || dmg > EASY_GEAR_MAX_DMG) continue;
            const key = `gear:${b._id}:${side}:${code}`;
            if (sentSet.has(key)) continue;
            sentSet.add(key);
            const cName = String((side === "attacker" ? attC : defC)?.name || "—");
            const oName = String((side === "attacker" ? defC : attC)?.name || "—");
            const sideAr = side === "attacker" ? "مهاجم" : "مدافع";
            const tag = info.tier >= 5 ? "ذهبي" : "بنفسجي";
            const gName = gearNameAr(code);
            newGear.push({
              key,
              title: `${tag} سهل (${gName}): ${cName} ضد ${oName}`,
              line: `• **${tag} ${gName}** — **${cName}** (${sideAr}) ضد **${oName}** (\`${reg?.name || "منطقة"}\`) | دمج: **${fmtNum(dmg, 0)}** | [دخول](https://app.warera.io/battle/${b._id})`,
            });
          }
        }
      });
    }

    const pingEveryone = cfg.mentionEveryone;
    const allowed_mentions = pingEveryone ? { parse: ["everyone"] } : { parse: [] };
    const prefix = pingEveryone ? "@everyone " : "";
    let sentCount = 0;
    const newEntries: AutoAlertLogEntry[] = [];
    const embeds: AnyObj[] = [];

    if (newBounties.length) {
      embeds.push({
        title: `رصد تلقائي: ${newBounties.length} باونتي عالية جديدة (>= 40/1M)`,
        color: 0xf59e0b,
        description: newBounties.slice(0, 10).map((x) => x.line).join("\n"),
        footer: { text: `رصد تلقائي · موقع العراق (7ayawi) · ${opts.triggerSource || "auto"}` },
        timestamp: nowIso,
      });
    }
    if (newGear.length) {
      embeds.push({
        title: `رصد تلقائي: ${newGear.length} عتاد بنفسجي/ذهبي سهل (<= 100K دمج)`,
        color: 0xa855f7,
        description: newGear.slice(0, 10).map((x) => x.line).join("\n"),
        footer: { text: `رصد تلقائي · موقع العراق (7ayawi) · ${opts.triggerSource || "auto"}` },
        timestamp: nowIso,
      });
    }

    if (embeds.length) {
      const res = await sendDiscordWebhookPayload(discord.effectiveWebhook, {
        username: "الراصد التلقائي — WarEra",
        content: `${prefix}**تنبيه تلقائي من غرفة عمليات ${target.nameAr}**`,
        allowed_mentions,
        embeds,
      });
      if (!res.ok) {
        state.lastRunAt = nowIso;
        state.lastSummary = `فشل الإرسال لديسكورد: ${res.error || "خطأ غير معروف"}`;
        await saveAutoAlertState(state);
        return { ok: false, sentCount: 0, error: state.lastSummary, state };
      }
      for (const b of newBounties.slice(0, 10)) {
        state.sentKeys.push(b.key);
        newEntries.push({ key: b.key, kind: "bounty", title: b.title, sentAt: nowIso });
      }
      for (const gr of newGear.slice(0, 10)) {
        state.sentKeys.push(gr.key);
        newEntries.push({ key: gr.key, kind: "gear", title: gr.title, sentAt: nowIso });
      }
      state.sentLog = [...newEntries, ...state.sentLog].slice(0, MAX_SENT_LOG);
      sentCount = newEntries.length;
    }

    state.lastRunAt = nowIso;
    state.lastSummary = sentCount > 0
      ? `تم إرسال ${sentCount} تنبيه جديد (${newBounties.length} باونتي، ${newGear.length} عتاد)`
      : `تم الفحص (${activeBattles.length} معركة) — لا توجد فرص جديدة غير مرسلة`;
    await saveAutoAlertState(state);

    return {
      ok: true,
      sentCount,
      newBountiesCount: newBounties.length,
      newGearCount: newGear.length,
      scannedBattles: activeBattles.length,
      state,
    };
  } finally {
    g.__toolsAutoAlertBusy = false;
  }
}

export function ensureAutoAlertScheduler() {
  if (g.__toolsAutoAlertTimer) return;
  g.__toolsAutoAlertTimer = setInterval(async () => {
    try {
      const state = await loadAutoAlertState();
      if (!state.config.enabled) return;
      const lastMs = state.lastRunAt ? new Date(state.lastRunAt).getTime() : 0;
      const waitMs = Math.max(5, state.config.intervalMin) * 60 * 1000;
      if (Date.now() - lastMs < waitMs) return;
      await runAutoBattleAlertScan({ triggerSource: "scheduler" });
    } catch {
      /* keep timer alive */
    }
  }, 60 * 1000);
  // Don't block Node exit
  if (typeof g.__toolsAutoAlertTimer.unref === "function") {
    g.__toolsAutoAlertTimer.unref();
  }
}
