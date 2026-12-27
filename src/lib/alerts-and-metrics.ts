import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import { cacheGet, cacheSet, fetchWithTimeout, pickKey, upstreamHeaders } from "@/lib/warera";
import {
  IRAQ_ID,
  fetchAllCountryMus,
  fetchAllCountryUserIds,
  fetchFullUsersBatched,
  trpcGetFast,
} from "@/lib/mu-allocator";
import { resolveManagedCountry } from "@/lib/countries";
import { getCountryState } from "@/lib/countryState";
import { readFile } from "node:fs/promises";
import path from "node:path";

type AnyObj = Record<string, any>;

export interface DiscordAlertThresholds {
  minPillCoveragePct: number;
  minOilDays: number;
  notifyLowPills: boolean;
  notifyNewBattles: boolean;
  notifyLowOil: boolean;
  notifyImmigration: boolean;
  dailyBriefing: boolean;
}

export const DEFAULT_THRESHOLDS: DiscordAlertThresholds = {
  minPillCoveragePct: 40,
  minOilDays: 3,
  notifyLowPills: true,
  notifyNewBattles: true,
  notifyLowOil: true,
  notifyImmigration: true,
  dailyBriefing: true,
};

const WEBHOOK_URL_RE =
  /^https:\/\/(?:discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d{15,22}\/[A-Za-z0-9_-]{30,120}$/;

export function validateDiscordWebhookUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (!WEBHOOK_URL_RE.test(trimmed)) return null;
  return trimmed;
}

export function maskWebhookUrl(url: string): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    const id = parts[2] || "••••";
    return `https://${u.hostname}/api/webhooks/${id.slice(0, 6)}••••/••••••`;
  } catch {
    return "https://discord.com/api/webhooks/••••";
  }
}

let tablesReady: Promise<void> | null = null;
export function ensureAlertAndMetricsTables() {
  if (!hasDatabase) return Promise.resolve();
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS country_daily_metrics (
          country_id TEXT NOT NULL,
          metric_date DATE NOT NULL,
          pills_buffed INTEGER NOT NULL DEFAULT 0,
          pills_no_pill INTEGER NOT NULL DEFAULT 0,
          pills_debuffed INTEGER NOT NULL DEFAULT 0,
          pills_coverage_pct NUMERIC NOT NULL DEFAULT 0,
          ready_to_fight INTEGER NOT NULL DEFAULT 0,
          total_players INTEGER NOT NULL DEFAULT 0,
          treasury_money NUMERIC NOT NULL DEFAULT 0,
          daily_income NUMERIC NOT NULL DEFAULT 0,
          population INTEGER NOT NULL DEFAULT 0,
          active_pop INTEGER NOT NULL DEFAULT 0,
          development NUMERIC NOT NULL DEFAULT 0,
          regions_count INTEGER NOT NULL DEFAULT 0,
          weekly_dmg BIGINT NOT NULL DEFAULT 0,
          oil_per_day NUMERIC NOT NULL DEFAULT 0,
          oil_stock NUMERIC NOT NULL DEFAULT 0,
          paper_stock NUMERIC NOT NULL DEFAULT 0,
          data JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (country_id, metric_date)
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_daily_metrics_country_date
        ON country_daily_metrics (country_id, metric_date DESC)
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS citizen_movements (
          id BIGSERIAL PRIMARY KEY,
          country_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          username TEXT NOT NULL,
          avatar_url TEXT,
          level INTEGER NOT NULL DEFAULT 0,
          weekly_dmg BIGINT NOT NULL DEFAULT 0,
          movement_type TEXT NOT NULL,
          other_country_id TEXT,
          other_country_code TEXT,
          other_country_name TEXT,
          mu_id TEXT,
          mu_name TEXT,
          occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (country_id, user_id, movement_type, occurred_at)
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_citizen_movements_country_time
        ON citizen_movements (country_id, occurred_at DESC)
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS discord_alert_state (
          country_id TEXT PRIMARY KEY,
          webhook_url TEXT,
          settings JSONB NOT NULL DEFAULT '{}'::jsonb,
          sent_log JSONB NOT NULL DEFAULT '[]'::jsonb,
          known_roster JSONB NOT NULL DEFAULT '[]'::jsonb,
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

export interface DailyMetricPoint {
  date: string;
  label: string;
  pillsBuffed: number;
  pillsNoPill: number;
  pillsDebuffed: number;
  pillsCoveragePct: number;
  readyToFight: number;
  totalPlayers: number;
  treasuryMoney: number;
  dailyIncome: number;
  population: number;
  activePop: number;
  development: number;
  regionsCount: number;
  weeklyDmg: number;
  oilPerDay: number;
  oilStock: number;
  paperStock: number;
  source: "db" | "snapshot" | "live";
}

export async function upsertDailyMetric(countryId: string, pt: Omit<DailyMetricPoint, "label" | "source">) {
  const memKey = `metrics:mem:${countryId}`;
  const memMap = cacheGet<Record<string, DailyMetricPoint>>(memKey) || {};
  memMap[pt.date] = { ...pt, label: pt.date.slice(5), source: "live" };
  cacheSet(memKey, memMap, 24 * 60 * 60 * 1000);

  if (!hasDatabase) return;
  try {
    await ensureAlertAndMetricsTables();
    await db.execute(sql`
      INSERT INTO country_daily_metrics (
        country_id, metric_date, pills_buffed, pills_no_pill, pills_debuffed, pills_coverage_pct,
        ready_to_fight, total_players, treasury_money, daily_income,
        population, active_pop, development, regions_count, weekly_dmg,
        oil_per_day, oil_stock, paper_stock, data, updated_at
      ) VALUES (
        ${countryId}, ${pt.date}::date, ${Math.round(pt.pillsBuffed)}, ${Math.round(pt.pillsNoPill)},
        ${Math.round(pt.pillsDebuffed)}, ${pt.pillsCoveragePct}, ${Math.round(pt.readyToFight)},
        ${Math.round(pt.totalPlayers)}, ${pt.treasuryMoney}, ${pt.dailyIncome},
        ${Math.round(pt.population)}, ${Math.round(pt.activePop)}, ${pt.development},
        ${Math.round(pt.regionsCount)}, ${Math.round(pt.weeklyDmg)}, ${pt.oilPerDay},
        ${pt.oilStock}, ${pt.paperStock}, ${JSON.stringify(pt)}::jsonb, NOW()
      )
      ON CONFLICT (country_id, metric_date) DO UPDATE SET
        pills_buffed = GREATEST(country_daily_metrics.pills_buffed, EXCLUDED.pills_buffed),
        pills_no_pill = EXCLUDED.pills_no_pill,
        pills_debuffed = EXCLUDED.pills_debuffed,
        pills_coverage_pct = CASE
          WHEN EXCLUDED.pills_coverage_pct > 0 THEN EXCLUDED.pills_coverage_pct
          ELSE country_daily_metrics.pills_coverage_pct
        END,
        ready_to_fight = GREATEST(country_daily_metrics.ready_to_fight, EXCLUDED.ready_to_fight),
        total_players = GREATEST(country_daily_metrics.total_players, EXCLUDED.total_players),
        treasury_money = EXCLUDED.treasury_money,
        daily_income = EXCLUDED.daily_income,
        population = EXCLUDED.population,
        active_pop = EXCLUDED.active_pop,
        development = EXCLUDED.development,
        regions_count = EXCLUDED.regions_count,
        weekly_dmg = GREATEST(country_daily_metrics.weekly_dmg, EXCLUDED.weekly_dmg),
        oil_per_day = CASE WHEN EXCLUDED.oil_per_day > 0 THEN EXCLUDED.oil_per_day ELSE country_daily_metrics.oil_per_day END,
        oil_stock = CASE WHEN EXCLUDED.oil_stock > 0 THEN EXCLUDED.oil_stock ELSE country_daily_metrics.oil_stock END,
        paper_stock = CASE WHEN EXCLUDED.paper_stock > 0 THEN EXCLUDED.paper_stock ELSE country_daily_metrics.paper_stock END,
        data = EXCLUDED.data,
        updated_at = NOW()
    `);
  } catch {
    /* keep non-fatal so live requests never fail */
  }
}

export function calcOilPerDayFromRegions(
  regsObj: Record<string, AnyObj>,
  countryObj: AnyObj,
  upgradesCfg: AnyObj,
  countryId: string = IRAQ_ID,
): { oilPerHour: number; oilPerDay: number; activeCount: number; totalCount: number } {
  const coreDev = Number(countryObj?.coreDevelopment ?? countryObj?.currentDevelopment ?? 0);
  let oilPerHour = 0;
  let activeCount = 0;
  let totalCount = 0;
  for (const r of Object.values(regsObj || {})) {
    if (r?.country !== countryId) continue;
    const upObj = r?.upgradesV2?.upgrades || {};
    const activeObj = r?.activeUpgradeLevels || {};
    const rDev = Number(r.development ?? 0);
    for (const bType of ["bunker", "base", "pacificationCenter"]) {
      const meta = upObj[bType];
      const actLvl = Number(activeObj[bType] ?? 0);
      const lvl = Number(meta?.level ?? actLvl ?? 0);
      if (!lvl && !meta) continue;
      totalCount++;
      if (actLvl <= 0) continue;
      activeCount++;
      const cfg = upgradesCfg?.[bType]?.levels?.[String(Math.max(actLvl, lvl))];
      if (!cfg) continue;
      let raw = 0;
      if (typeof cfg.maintenanceCostCountryDevScale === "number") {
        raw = Math.max(Number(cfg.minimumMaintenanceCost || 0), cfg.maintenanceCostCountryDevScale * coreDev);
      } else if (typeof cfg.maintenanceCostRegionDevScale === "number") {
        raw = Math.max(Number(cfg.minimumMaintenanceCost || 0), cfg.maintenanceCostRegionDevScale * rDev);
      } else if (typeof cfg.maintenanceCost === "number") {
        raw = Number(cfg.maintenanceCost);
      }
      oilPerHour += raw;
    }
  }
  return {
    oilPerHour: Math.round(oilPerHour * 100) / 100,
    oilPerDay: Math.round(oilPerHour * 24 * 10) / 10,
    activeCount,
    totalCount,
  };
}

export async function gatherLiveIraqAlertSnapshot(
  headers: Record<string, string>,
  force = false,
  countryId: string = IRAQ_ID,
) {
  const ck = `country:alert:snapshot:${countryId}:v1`;
  if (!force) {
    const hit = cacheGet<AnyObj>(ck);
    if (hit) return hit;
  }

  const readinessCache =
    cacheGet<AnyObj>(`phase1:readiness:${countryId}:v6`) ??
    (countryId === IRAQ_ID ? cacheGet<AnyObj>("iraq:phase1:readiness:v5") : undefined);

  const [countriesRaw, regsObjRaw, gameConfigRaw, battlesRaw, readinessCached, stateRow] = await Promise.all([
    cacheGet<AnyObj[]>("meta:countries") ?? cacheGet<AnyObj[]>("meta:countries:all") ?? trpcGetFast("country.getAllCountries", undefined, headers, 12000),
    cacheGet<Record<string, AnyObj>>("meta:regions") ?? cacheGet<Record<string, AnyObj>>("meta:regions:obj") ?? trpcGetFast("region.getRegionsObject", undefined, headers, 15000),
    cacheGet<AnyObj>("meta:gameConfig") ?? trpcGetFast("gameConfig.getGameConfig", undefined, headers, 12000),
    trpcGetFast("battle.getBattles", { isActive: true, limit: 100 }, headers, 12000),
    Promise.resolve(readinessCache),
    hasDatabase ? getCountryState(countryId).catch(() => null) : Promise.resolve(null),
  ]);

  const countries: AnyObj[] = Array.isArray(countriesRaw) ? countriesRaw : [];
  const regsObj: Record<string, AnyObj> = regsObjRaw && typeof regsObjRaw === "object" ? regsObjRaw : {};
  if (countries.length) cacheSet("meta:countries", countries, 15 * 60 * 1000);
  if (Object.keys(regsObj).length) cacheSet("meta:regions", regsObj, 15 * 60 * 1000);
  if (gameConfigRaw) cacheSet("meta:gameConfig", gameConfigRaw, 30 * 60 * 1000);

  const countryById = new Map<string, AnyObj>();
  for (const c of countries) if (c?._id) countryById.set(c._id, c);
  const managed = resolveManagedCountry(countryId);
  const targetCountry = countryById.get(countryId) || countries.find((c) => c.code === managed.code) || {};

  // Compute pill metrics from cached readiness OR light full-user batch if empty (on cron)
  let buffed = Number(readinessCached?.readiness?.buffed ?? 0);
  let debuffed = Number(readinessCached?.readiness?.debuffed ?? 0);
  let noPill = Number(readinessCached?.readiness?.noPill ?? 0);
  let readyToFight = Number(readinessCached?.readiness?.readyToFight ?? 0);
  let totalPlayers = Number(readinessCached?.readiness?.sampledPlayers ?? 0);

  if (!totalPlayers) {
    const roster = await fetchAllCountryUserIds(countryId, headers, false);
    const ids = roster.map((u) => u?._id).filter((x): x is string => typeof x === "string");
    if (ids.length) {
      const fullMap = await fetchFullUsersBatched(ids, headers, false);
      const cUsers = [...fullMap.values()].filter((u) => u?.country === countryId);
      totalPlayers = cUsers.length;
      for (const u of cUsers) {
        const atk = u?.skills?.attack || {};
        const hp = u?.skills?.health || {};
        const hg = u?.skills?.hunger || {};
        const buffsPct = Number(atk.buffsPercent ?? 0);
        const debuffsPct = Number(atk.debuffsPercent ?? 0);
        if (buffsPct > 0) buffed++;
        else if (debuffsPct > 0) debuffed++;
        else noPill++;
        const hpPct = (Number(hp.currentBarValue ?? 0) / Math.max(1, Number(hp.total ?? hp.value ?? 100))) * 100;
        const hgCur = Number(hg.currentBarValue ?? 0);
        const hgMax = Math.max(1, Number(hg.total ?? hg.value ?? 4));
        if (hpPct >= 50 && (hgCur >= 1 || (hgCur / hgMax) * 100 >= 25)) readyToFight++;
      }
    }
  }

  const pillsCoveragePct = totalPlayers > 0 ? Math.round((buffed / totalPlayers) * 1000) / 10 : 0;
  const oilMetrics = calcOilPerDayFromRegions(regsObj, targetCountry, gameConfigRaw?.upgradesConfig || {}, countryId);
  const treasuryStock = (stateRow?.treasury || {}) as AnyObj;
  const oilStock = Number(treasuryStock.oil ?? 0);
  const paperStock = Number(treasuryStock.paper ?? 0);
  const oilDaysRemaining =
    oilMetrics.oilPerDay > 0 && treasuryStock.oil !== undefined
      ? Math.round((oilStock / oilMetrics.oilPerDay) * 10) / 10
      : null;

  const activeIraqBattles = (battlesRaw?.items || [])
    .filter(
      (b: AnyObj) =>
        b?.attacker?.country === countryId ||
        b?.defender?.country === countryId ||
        (b?.attacker?.countryOrders || []).includes(countryId) ||
        (b?.defender?.countryOrders || []).includes(countryId),
    )
    .map((b: AnyObj) => {
      const atkC = b?.attacker?.country ? countryById.get(b.attacker.country) : null;
      const defC = b?.defender?.country ? countryById.get(b.defender.country) : null;
      const defR = b?.defender?.region ? regsObj[b.defender.region] : null;
      return {
        _id: String(b._id),
        type: String(b.type || "war"),
        regionName: String(defR?.name || "جبهة"),
        attackerName: String(atkC?.name || "—"),
        attackerCode: String(atkC?.code || "").toLowerCase(),
        defenderName: String(defC?.name || "—"),
        defenderCode: String(defC?.code || "").toLowerCase(),
        createdAt: b.createdAt || null,
        totalDmg: Number(b?.attacker?.damages || 0) + Number(b?.defender?.damages || 0),
      };
    });

  const countryRegionsCount = Object.values(regsObj).filter((r) => r?.country === countryId).length;
  const todayStr = new Date().toISOString().slice(0, 10);

  const metricPoint: Omit<DailyMetricPoint, "label" | "source"> = {
    date: todayStr,
    pillsBuffed: buffed,
    pillsNoPill: noPill,
    pillsDebuffed: debuffed,
    pillsCoveragePct,
    readyToFight,
    totalPlayers,
    treasuryMoney: Math.round(Number(targetCountry?.money ?? 0) * 100) / 100,
    dailyIncome: Math.round(Number(targetCountry?.income?.total ?? 0) * 100) / 100,
    population: Number(targetCountry?.currentPopulation ?? 0),
    activePop: Number(targetCountry?.rankings?.countryActivePopulation?.value ?? 0),
    development: Math.round(Number(targetCountry?.currentDevelopment ?? 0) * 100) / 100,
    regionsCount: countryRegionsCount,
    weeklyDmg: Number(targetCountry?.rankings?.weeklyCountryDamages?.value ?? 0),
    oilPerDay: oilMetrics.oilPerDay,
    oilStock,
    paperStock,
  };

  await upsertDailyMetric(countryId, metricPoint);

  const out = {
    fetchedAt: new Date().toISOString(),
    countryId,
    iraq: targetCountry,
    metricPoint,
    oilMetrics,
    oilStock,
    oilHasSavedStock: treasuryStock.oil !== undefined,
    oilDaysRemaining,
    activeIraqBattles,
  };
  cacheSet(ck, out, 2 * 60 * 1000);
  return out;
}

export async function getDailyMetricsHistory(
  countryId: string,
  days: number,
  headers: Record<string, string>,
) {
  const safeDays = days >= 20 ? 30 : 7;
  const liveSnap = await gatherLiveIraqAlertSnapshot(headers, false, countryId).catch(() => null);

  const byDate = new Map<string, DailyMetricPoint>();

  // 1) Load persisted daily metrics + fallback map_snapshots from PostgreSQL
  if (hasDatabase) {
    try {
      await ensureAlertAndMetricsTables();
      const [mRes, snapRes] = await Promise.all([
        db.execute(sql`
          SELECT
            to_char(metric_date, 'YYYY-MM-DD') AS d,
            pills_buffed, pills_no_pill, pills_debuffed, pills_coverage_pct,
            ready_to_fight, total_players, treasury_money, daily_income,
            population, active_pop, development, regions_count, weekly_dmg,
            oil_per_day, oil_stock, paper_stock
          FROM country_daily_metrics
          WHERE country_id = ${countryId}
            AND metric_date >= (NOW()::date - (${String(safeDays)} || ' days')::interval)
          ORDER BY metric_date ASC
        `),
        db.execute(sql`
          SELECT to_char(taken_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d, data
          FROM map_snapshots
          WHERE country_id = ${countryId}
            AND taken_at >= NOW() - (${String(safeDays)} || ' days')::interval
          ORDER BY taken_at ASC
        `),
      ]);

      for (const r of (snapRes.rows || []) as AnyObj[]) {
        const d = String(r.d || "");
        if (!d) continue;
        const data = (r.data || {}) as AnyObj;
        byDate.set(d, {
          date: d,
          label: d.slice(5),
          pillsBuffed: 0,
          pillsNoPill: 0,
          pillsDebuffed: 0,
          pillsCoveragePct: 0,
          readyToFight: 0,
          totalPlayers: 0,
          treasuryMoney: 0,
          dailyIncome: 0,
          population: Number(data.iraqPopulation || 0),
          activePop: 0,
          development: Number(data.iraqDevelopment || 0),
          regionsCount: Number(data.iraqCount || 0),
          weeklyDmg: 0,
          oilPerDay: 0,
          oilStock: 0,
          paperStock: 0,
          source: "snapshot",
        });
      }

      for (const r of (mRes.rows || []) as AnyObj[]) {
        const d = String(r.d || "");
        if (!d) continue;
        byDate.set(d, {
          date: d,
          label: d.slice(5),
          pillsBuffed: Number(r.pills_buffed || 0),
          pillsNoPill: Number(r.pills_no_pill || 0),
          pillsDebuffed: Number(r.pills_debuffed || 0),
          pillsCoveragePct: Math.round(Number(r.pills_coverage_pct || 0) * 10) / 10,
          readyToFight: Number(r.ready_to_fight || 0),
          totalPlayers: Number(r.total_players || 0),
          treasuryMoney: Math.round(Number(r.treasury_money || 0) * 100) / 100,
          dailyIncome: Math.round(Number(r.daily_income || 0) * 100) / 100,
          population: Number(r.population || 0),
          activePop: Number(r.active_pop || 0),
          development: Math.round(Number(r.development || 0) * 100) / 100,
          regionsCount: Number(r.regions_count || 0),
          weeklyDmg: Number(r.weekly_dmg || 0),
          oilPerDay: Math.round(Number(r.oil_per_day || 0) * 10) / 10,
          oilStock: Number(r.oil_stock || 0),
          paperStock: Number(r.paper_stock || 0),
          source: "db",
        });
      }
    } catch {
      /* fallback to memory/live */
    }
  }

  // 2) Merge in-memory daily points + today's live WarEra snapshot
  const memMap = cacheGet<Record<string, DailyMetricPoint>>(`metrics:mem:${countryId}`) || {};
  for (const [d, val] of Object.entries(memMap)) {
    if (!byDate.has(d)) byDate.set(d, val);
  }
  if (liveSnap?.metricPoint) {
    const mp = liveSnap.metricPoint as Omit<DailyMetricPoint, "label" | "source">;
    const prev = byDate.get(mp.date);
    byDate.set(mp.date, {
      ...mp,
      pillsBuffed: mp.pillsBuffed || prev?.pillsBuffed || 0,
      pillsCoveragePct: mp.pillsCoveragePct || prev?.pillsCoveragePct || 0,
      label: mp.date.slice(5),
      source: "live",
    });
  }

  // Build ordered timeline for requested window (last 7 or 30 UTC days, filtering empty placeholders cleanly vs keeping calendar)
  const calendar: DailyMetricPoint[] = [];
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10);
    const hit = byDate.get(d);
    if (hit) calendar.push(hit);
  }

  const recordedDays = calendar.length;
  const latest = calendar.at(-1) || null;
  const first = calendar[0] || null;

  return {
    days: safeDays,
    recordedDays,
    series: calendar,
    latest,
    deltas: latest && first && recordedDays > 1
      ? {
          pillsPctDelta: Math.round((latest.pillsCoveragePct - first.pillsCoveragePct) * 10) / 10,
          incomeDelta: Math.round((latest.dailyIncome - first.dailyIncome) * 100) / 100,
          treasuryDelta: Math.round((latest.treasuryMoney - first.treasuryMoney) * 100) / 100,
          devDelta: Math.round((latest.development - first.development) * 100) / 100,
          popDelta: latest.population - first.population,
        }
      : null,
    dbOffline: !hasDatabase,
  };
}

export async function syncAndLoadImmigration(
  headers: Record<string, string>,
  force = false,
  countryId: string = IRAQ_ID,
) {
  const ck = `country:immigration:${countryId}:v1`;
  if (!force) {
    const hit = cacheGet<AnyObj>(ck);
    if (hit) return hit;
  }

  const managed = resolveManagedCountry(countryId);

  // Baseline IDs from local snapshot (only for Iraq) so departures since snapshot are caught immediately
  let baselineIds: string[] = [];
  if (countryId === IRAQ_ID) {
    try {
      const raw = await readFile(path.join(process.cwd(), "public", "data", "iraq-live.json"), "utf8");
      const j = JSON.parse(raw);
      baselineIds = (j?.players || []).map((p: AnyObj) => p?._id).filter((x: unknown): x is string => typeof x === "string");
    } catch {}
  }

  const [rosterStubs, countryMus, countriesResp, dbKnownRow] = await Promise.all([
    fetchAllCountryUserIds(countryId, headers, force),
    fetchAllCountryMus(countryId, headers, force),
    cacheGet<AnyObj[]>("meta:countries") ?? trpcGetFast("country.getAllCountries", undefined, headers, 12000),
    hasDatabase
      ? (async () => {
          await ensureAlertAndMetricsTables();
          const res = await db.execute(sql`SELECT known_roster FROM discord_alert_state WHERE country_id = ${countryId} LIMIT 1`);
          return (res.rows?.[0] as AnyObj | undefined)?.known_roster || [];
        })().catch(() => [])
      : Promise.resolve([]),
  ]);

  const countries: AnyObj[] = Array.isArray(countriesResp) ? countriesResp : [];
  if (countries.length) cacheSet("meta:countries", countries, 15 * 60 * 1000);
  const countryMap = new Map<string, AnyObj>();
  for (const c of countries) if (c?._id) countryMap.set(c._id, c);

  const muNameMap = new Map<string, string>();
  for (const m of countryMus) if (m?._id) muNameMap.set(m._id, m.name || "وحدة عسكرية");

  const currentRosterIds = new Set<string>(rosterStubs.map((u) => u._id).filter(Boolean));
  const previousRosterIds = new Set<string>([
    ...baselineIds,
    ...(Array.isArray(dbKnownRow) ? dbKnownRow.filter((x): x is string => typeof x === "string") : []),
  ]);

  // IDs that disappeared from roster -> inspect to confirm departure destination country
  const missingFromCurrent = [...previousRosterIds].filter((id) => !currentRosterIds.has(id));
  const poolToFetch = new Set<string>([...currentRosterIds, ...missingFromCurrent]);
  const fullMap = await fetchFullUsersBatched([...poolToFetch], headers, force);

  const nowMs = Date.now();
  const cut14d = 14 * 86400000;
  const joined: AnyObj[] = [];
  const departed: AnyObj[] = [];

  for (const u of fullMap.values()) {
    if (!u?._id) continue;
    const lvl = Number(u?.leveling?.level ?? u?.level ?? 0);
    const wDmg = Number(u?.rankings?.weeklyUserDamages?.value ?? 0);
    const muId = u.mu || null;
    const muName = muId ? muNameMap.get(muId) || null : null;

    if (u.country === countryId) {
      const citChangedAt = u?.dates?.lastCitizenshipChangeAt || u?.dates?.citizenSince || null;
      const createdAt = u?.createdAt || null;
      const citTs = citChangedAt ? new Date(citChangedAt).getTime() : 0;
      const crTs = createdAt ? new Date(createdAt).getTime() : 0;
      const latestTs = Math.max(citTs, crTs);
      const isNewFromPrev = previousRosterIds.size > 0 && !previousRosterIds.has(u._id);
      const isRecent14d = latestTs > 0 && nowMs - latestTs <= cut14d;
      if (isRecent14d || isNewFromPrev) {
        const isTransfer = Boolean(citTs && crTs && Math.abs(citTs - crTs) > 6 * 3600000);
        joined.push({
          userId: u._id,
          username: u.username || "—",
          avatarUrl: u.avatarUrl || null,
          isActive: Boolean(u.isActive),
          level: lvl,
          weeklyDmg: wDmg,
          muId,
          muName,
          movementKind: isTransfer ? `هجرة / تجنيد إلى ${managed.nameAr}` : "مواطن جديد",
          isTransfer,
          occurredAt: (citTs >= crTs ? citChangedAt : createdAt) || new Date().toISOString(),
        });
      }
    } else if (u.country && u.country !== countryId && previousRosterIds.has(u._id)) {
      const dest = countryMap.get(u.country);
      departed.push({
        userId: u._id,
        username: u.username || "—",
        avatarUrl: u.avatarUrl || null,
        isActive: Boolean(u.isActive),
        level: lvl,
        weeklyDmg: wDmg,
        muId,
        muName,
        newCountryId: u.country,
        newCountryCode: String(dest?.code || "").toLowerCase(),
        newCountryName: dest?.name || "دولة أخرى",
        occurredAt: u?.dates?.lastCitizenshipChangeAt || u?.dates?.citizenSince || new Date().toISOString(),
      });
    }
  }

  joined.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime() || b.level - a.level);
  departed.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime() || b.weeklyDmg - a.weeklyDmg);

  if (hasDatabase) {
    try {
      await ensureAlertAndMetricsTables();
      for (const j of joined.slice(0, 60)) {
        await db.execute(sql`
          INSERT INTO citizen_movements (
            country_id, user_id, username, avatar_url, level, weekly_dmg,
            movement_type, mu_id, mu_name, occurred_at
          ) VALUES (
            ${countryId}, ${j.userId}, ${j.username}, ${j.avatarUrl}, ${j.level}, ${Math.round(j.weeklyDmg)},
            'joined', ${j.muId}, ${j.muName}, ${new Date(j.occurredAt).toISOString()}::timestamptz
          )
          ON CONFLICT (country_id, user_id, movement_type, occurred_at) DO UPDATE SET
            level = EXCLUDED.level,
            weekly_dmg = EXCLUDED.weekly_dmg,
            mu_id = EXCLUDED.mu_id,
            mu_name = EXCLUDED.mu_name
        `);
      }
      for (const d of departed.slice(0, 60)) {
        await db.execute(sql`
          INSERT INTO citizen_movements (
            country_id, user_id, username, avatar_url, level, weekly_dmg,
            movement_type, other_country_id, other_country_code, other_country_name, mu_id, mu_name, occurred_at
          ) VALUES (
            ${countryId}, ${d.userId}, ${d.username}, ${d.avatarUrl}, ${d.level}, ${Math.round(d.weeklyDmg)},
            'departed', ${d.newCountryId}, ${d.newCountryCode}, ${d.newCountryName}, ${d.muId}, ${d.muName},
            ${new Date(d.occurredAt).toISOString()}::timestamptz
          )
          ON CONFLICT (country_id, user_id, movement_type, occurred_at) DO UPDATE SET
            other_country_id = EXCLUDED.other_country_id,
            other_country_code = EXCLUDED.other_country_code,
            other_country_name = EXCLUDED.other_country_name
        `);
      }
      const nextRoster = [...currentRosterIds].slice(0, 4000);
      if (nextRoster.length) {
        await db.execute(sql`
          INSERT INTO discord_alert_state (country_id, known_roster, updated_at)
          VALUES (${countryId}, ${JSON.stringify(nextRoster)}::jsonb, NOW())
          ON CONFLICT (country_id) DO UPDATE SET
            known_roster = EXCLUDED.known_roster,
            updated_at = NOW()
        `);
      }
    } catch {
      /* keep live results even if DB write hits transient error */
    }
  }

  const joined24h = joined.filter((x) => nowMs - new Date(x.occurredAt).getTime() <= 86400000).length;
  const joined7d = joined.filter((x) => nowMs - new Date(x.occurredAt).getTime() <= 7 * 86400000).length;
  const departed7d = departed.filter((x) => nowMs - new Date(x.occurredAt).getTime() <= 7 * 86400000).length;

  const destSummaryMap = new Map<string, { code: string; name: string; count: number }>();
  for (const d of departed) {
    const key = d.newCountryId || d.newCountryCode || "other";
    const cur = destSummaryMap.get(key) || { code: d.newCountryCode, name: d.newCountryName, count: 0 };
    cur.count++;
    destSummaryMap.set(key, cur);
  }

  const result = {
    fetchedAt: new Date().toISOString(),
    countryId,
    countryNameAr: managed.nameAr,
    summary: {
      totalIraqCitizens: currentRosterIds.size,
      joined24h,
      joined7d,
      joined14d: joined.length,
      departedTotal: departed.length,
      departed7d,
      net7d: joined7d - departed7d,
      unrecruitedArrivals: joined.filter((j) => !j.muId).length,
    },
    destinations: [...destSummaryMap.values()].sort((a, b) => b.count - a.count),
    joined: joined.slice(0, 250),
    departed: departed.slice(0, 250),
  };
  cacheSet(ck, result, 4 * 60 * 1000);
  return result;
}

export async function getDiscordConfigState(countryId = IRAQ_ID) {
  const envWebhook = (process.env.DISCORD_WEBHOOK_URL || "").trim();
  let dbWebhook = "";
  let parentDbWebhook = "";
  let settings: DiscordAlertThresholds = { ...DEFAULT_THRESHOLDS };
  let sentLog: Array<{ key: string; kind: string; title: string; sentAt: string }> = [];

  if (hasDatabase) {
    try {
      await ensureAlertAndMetricsTables();
      const res = await db.execute(
        sql`SELECT country_id, webhook_url, settings, sent_log FROM discord_alert_state WHERE country_id IN (${countryId}, ${IRAQ_ID})`,
      );
      const rows = (res.rows || []) as AnyObj[];
      const row = rows.find((r) => r.country_id === countryId);
      const parentRow = rows.find((r) => r.country_id === IRAQ_ID);
      if (parentRow && typeof parentRow.webhook_url === "string") {
        parentDbWebhook = parentRow.webhook_url.trim();
      }
      if (row) {
        dbWebhook = typeof row.webhook_url === "string" ? row.webhook_url.trim() : "";
        if (row.settings && typeof row.settings === "object") {
          settings = { ...DEFAULT_THRESHOLDS, ...(row.settings as Partial<DiscordAlertThresholds>) };
        }
        if (Array.isArray(row.sent_log)) {
          sentLog = row.sent_log.slice(0, 40);
        }
      }
    } catch {
      /* ignore */
    }
  } else {
    const memCfg = cacheGet<AnyObj>(`discord:cfg:${countryId}`);
    if (memCfg) {
      dbWebhook = memCfg.webhookUrl || "";
      settings = { ...DEFAULT_THRESHOLDS, ...(memCfg.settings || {}) };
      sentLog = memCfg.sentLog || [];
    }
    if (!dbWebhook && countryId !== IRAQ_ID) {
      parentDbWebhook = cacheGet<AnyObj>(`discord:cfg:${IRAQ_ID}`)?.webhookUrl || "";
    }
  }

  const effectiveWebhook = envWebhook || dbWebhook || (countryId !== IRAQ_ID ? parentDbWebhook : "");
  const webhookSource = envWebhook
    ? "env"
    : dbWebhook
      ? "db"
      : countryId !== IRAQ_ID && parentDbWebhook
        ? "inherited_iraq"
        : "none";
  return {
    effectiveWebhook,
    webhookConfigured: Boolean(effectiveWebhook),
    webhookSource,
    webhookMasked: effectiveWebhook ? maskWebhookUrl(effectiveWebhook) : "",
    settings,
    sentLog,
  };
}

export async function sendDiscordWebhookPayload(webhookUrl: string, payload: AnyObj) {
  const valid = validateDiscordWebhookUrl(webhookUrl);
  if (!valid) {
    return { ok: false, error: "رابط Discord Webhook غير صالح (يجب أن يبدأ بـ https://discord.com/api/webhooks/...)." };
  }
  const res = await fetchWithTimeout(
    valid,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    12000,
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    return { ok: false, status: res.status, error: `رفض ديسكورد الإرسال (${res.status}): ${txt.slice(0, 140)}` };
  }
  return { ok: true, status: res.status };
}

export async function evaluateAndDispatchAlerts(opts: {
  countryId?: string;
  reqHeaders?: Record<string, string>;
  forceSummary?: boolean;
  sendNewOnly?: boolean;
  includeImmigration?: boolean;
  triggerSource?: string;
}) {
  const countryId = opts.countryId || IRAQ_ID;
  const managed = resolveManagedCountry(countryId);
  const headers = opts.reqHeaders || upstreamHeaders(pickKey(new Request("https://local")));
  const cfg = await getDiscordConfigState(countryId);
  const snap = await gatherLiveIraqAlertSnapshot(headers, false, countryId);
  const t = cfg.settings;

  const mp = snap.metricPoint;
  const lowPillsTriggered = t.notifyLowPills && mp.totalPlayers > 0 && mp.pillsCoveragePct < t.minPillCoveragePct;
  const lowOilTriggered =
    t.notifyLowOil && snap.oilDaysRemaining !== null && snap.oilDaysRemaining < t.minOilDays;
  const battles = snap.activeIraqBattles as AnyObj[];
  const sentKeys = new Set(cfg.sentLog.map((x) => x.key));

  const todayKey = new Date().toISOString().slice(0, 10);
  const alertsToSend: Array<{ key: string; kind: string; title: string; embed: AnyObj }> = [];

  if (lowPillsTriggered) {
    const key = `pills:${countryId}:${todayKey}`;
    if (!opts.sendNewOnly || !sentKeys.has(key)) {
      alertsToSend.push({
        key,
        kind: "low_pills",
        title: `انخفاض تغطية الحبوب في ${managed.nameAr} إلى ${mp.pillsCoveragePct}%`,
        embed: {
          title: `💊 تنبيه جاهزية الحبوب — ${managed.nameAr}`,
          color: 0xd94848,
          description: `تغطية الحبوب اليوم في **${managed.nameAr}** انخفضت إلى **${mp.pillsCoveragePct}%** (أقل من الحد المعتمد **${t.minPillCoveragePct}%**).`,
          fields: [
            { name: "مفعّلو Buff", value: `${mp.pillsBuffed} لاعب`, inline: true },
            { name: "بدون حبة", value: `${mp.pillsNoPill} لاعب`, inline: true },
            { name: "عليهم Debuff", value: `${mp.pillsDebuffed} لاعب`, inline: true },
          ],
          footer: { text: `موقع العراق (7ayawi) · ${managed.shortRole}` },
          timestamp: new Date().toISOString(),
        },
      });
    }
  }

  if (lowOilTriggered) {
    const key = `oil:${countryId}:${todayKey}`;
    if (!opts.sendNewOnly || !sentKeys.has(key)) {
      alertsToSend.push({
        key,
        kind: "low_oil",
        title: `مخزون النفط في ${managed.nameAr} يكفي ${snap.oilDaysRemaining} يوم فقط`,
        embed: {
          title: `🛢️ تحذير مخزون النفط الحرج — ${managed.nameAr}`,
          color: 0xf59e0b,
          description: `مخزون النفط في خزينة **${managed.nameAr}** يكفي لـ **${snap.oilDaysRemaining} يوم** فقط (أقل من **${t.minOilDays} أيام**)!`,
          fields: [
            { name: "المخزون المسجّل", value: `${snap.oilStock.toLocaleString("en-US")} نفط`, inline: true },
            { name: "الاستهلاك اليومي", value: `${snap.oilMetrics.oilPerDay.toLocaleString("en-US")} نفط/يوم`, inline: true },
            { name: "المنشآت المفعّلة", value: `${snap.oilMetrics.activeCount} / ${snap.oilMetrics.totalCount}`, inline: true },
          ],
          footer: { text: `موقع العراق (7ayawi) · ${managed.shortRole}` },
          timestamp: new Date().toISOString(),
        },
      });
    }
  }

  if (t.notifyNewBattles && battles.length > 0) {
    for (const b of battles.slice(0, 5)) {
      const key = `battle:${countryId}:${b._id}`;
      if (!opts.sendNewOnly || !sentKeys.has(key)) {
        alertsToSend.push({
          key,
          kind: "new_battle",
          title: `معركة نشطة (${managed.nameAr}): ${b.regionName}`,
          embed: {
            title: `⚔️ فتح معركة جديدة (${managed.nameAr}) — ${b.regionName}`,
            color: 0xef4444,
            description: `**${b.attackerName}** ⬅️ **${b.defenderName}**`,
            fields: [
              { name: "المنطقة", value: b.regionName, inline: true },
              { name: "النوع", value: b.type, inline: true },
              { name: "الضرر الحالي", value: Number(b.totalDmg || 0).toLocaleString("en-US"), inline: true },
            ],
            footer: { text: `موقع العراق (7ayawi) · ${managed.shortRole}` },
            timestamp: new Date().toISOString(),
          },
        });
      }
    }
  }

  if (opts.includeImmigration || (t.notifyImmigration && opts.forceSummary)) {
    const imm = await syncAndLoadImmigration(headers, false, countryId).catch(() => null);
    if (imm && (imm.summary.joined24h > 0 || imm.summary.departedTotal > 0)) {
      const key = `imm:${countryId}:${todayKey}`;
      if (!opts.sendNewOnly || !sentKeys.has(key)) {
        const jLines = (imm.joined || []).slice(0, 6).map((j: AnyObj) => `• **${j.username}** (Lv.${j.level}) — ${j.movementKind}`).join("\n") || "لا يوجد";
        const dLines = (imm.departed || []).slice(0, 6).map((d: AnyObj) => `• **${d.username}** (Lv.${d.level}) ⬅️ **${d.newCountryName}**`).join("\n") || "لا يوجد";
        alertsToSend.push({
          key,
          kind: "immigration",
          title: `تحركات ${managed.nameAr}: +${imm.summary.joined7d} منضم / ${imm.summary.departedTotal} مغادر`,
          embed: {
            title: `✈️ تقرير التحركات والتجنيد — ${managed.nameAr}`,
            color: 0x38bdf8,
            fields: [
              { name: `🟢 منضمون جدد (24س: ${imm.summary.joined24h} · 7ي: ${imm.summary.joined7d})`, value: jLines, inline: false },
              { name: `🔴 مغادرون (${imm.summary.departedTotal})`, value: dLines, inline: false },
            ],
            footer: { text: `موقع العراق (7ayawi) · ${managed.shortRole}` },
            timestamp: new Date().toISOString(),
          },
        });
      }
    }
  }

  if (opts.forceSummary && alertsToSend.length === 0) {
    alertsToSend.push({
      key: `summary:${countryId}:${Date.now()}`,
      kind: "daily_summary",
      title: `التقرير اليومي لحالة ${managed.nameAr}`,
      embed: {
        title: `📊 الملخص اليومي لحالة ${managed.nameAr} — WarEra`,
        color: 0x10b981,
        description: `تم فحص جميع مؤشرات **${managed.nameAr}** (${managed.shortRole}) الآن؛ الوضع تحت السيطرة.`,
        fields: [
          { name: "💊 تغطية الحبوب", value: `${mp.pillsCoveragePct}% (${mp.pillsBuffed} مفعّل)`, inline: true },
          { name: "💰 الخزينة / الدخل", value: `$${mp.treasuryMoney.toLocaleString("en-US")} (+$${mp.dailyIncome}/ي)`, inline: true },
          { name: "⚔️ المعارك النشطة", value: `${battles.length} معركة`, inline: true },
          { name: "🛢️ كفاية النفط", value: snap.oilDaysRemaining !== null ? `${snap.oilDaysRemaining} يوم (${snap.oilMetrics.oilPerDay}/ي)` : `استهلاك ${snap.oilMetrics.oilPerDay}/ي`, inline: true },
        ],
        footer: { text: `موقع العراق (7ayawi) · ${managed.shortRole}` },
        timestamp: new Date().toISOString(),
      },
    });
  }

  let sentCount = 0;
  let sendError = "";
  const newlySent: Array<{ key: string; kind: string; title: string; sentAt: string }> = [];

  if (alertsToSend.length > 0 && cfg.effectiveWebhook) {
    const chunk = alertsToSend.slice(0, 10);
    const res = await sendDiscordWebhookPayload(cfg.effectiveWebhook, {
      username: `غرفة عمليات ${managed.nameAr} — WarEra`,
      embeds: chunk.map((a) => a.embed),
    });
    if (res.ok) {
      sentCount = chunk.length;
      const nowIso = new Date().toISOString();
      for (const a of chunk) newlySent.push({ key: a.key, kind: a.kind, title: a.title, sentAt: nowIso });
    } else {
      sendError = res.error || "تعذر إرسال الإشعار لديسكورد";
    }
  } else if (alertsToSend.length > 0 && !cfg.effectiveWebhook) {
    sendError = "لم يتم ضبط رابط Discord Webhook بعد.";
  }

  if (newlySent.length > 0) {
    const mergedLog = [...newlySent, ...cfg.sentLog].slice(0, 40);
    if (hasDatabase) {
      try {
        await ensureAlertAndMetricsTables();
        await db.execute(sql`
          INSERT INTO discord_alert_state (country_id, sent_log, updated_at)
          VALUES (${countryId}, ${JSON.stringify(mergedLog)}::jsonb, NOW())
          ON CONFLICT (country_id) DO UPDATE SET
            sent_log = EXCLUDED.sent_log,
            updated_at = NOW()
        `);
      } catch {}
    } else {
      const memCfg = cacheGet<AnyObj>(`discord:cfg:${countryId}`) || {};
      cacheSet(`discord:cfg:${countryId}`, { ...memCfg, sentLog: mergedLog }, 24 * 60 * 60 * 1000);
    }
  }

  return {
    evaluatedAt: new Date().toISOString(),
    countryId,
    triggerSource: opts.triggerSource || "manual",
    webhookConfigured: cfg.webhookConfigured,
    sentCount,
    sendError: sendError || undefined,
    evaluation: {
      pillsCoveragePct: mp.pillsCoveragePct,
      minPillCoveragePct: t.minPillCoveragePct,
      lowPillsTriggered,
      oilStock: snap.oilStock,
      oilPerDay: snap.oilMetrics.oilPerDay,
      oilDaysRemaining: snap.oilDaysRemaining,
      minOilDays: t.minOilDays,
      lowOilTriggered,
      activeBattlesCount: battles.length,
      activeBattles: battles,
    },
    dispatched: newlySent,
    pendingPreview: alertsToSend.map((a) => ({ kind: a.kind, title: a.title })),
  };
}
