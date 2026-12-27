import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import {
  WARERA_TRPC,
  extractLeaderToken,
  fetchWithTimeout,
  pickKey,
  safeEqual,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";
import {
  evaluateAndDispatchAlerts,
  gatherLiveIraqAlertSnapshot,
  syncAndLoadImmigration,
} from "@/lib/alerts-and-metrics";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const IRAQ_ID = (process.env.IRAQ_COUNTRY_ID || "683ddd2c24b5a2e114af15c3").trim();
const MAP_PROC = (process.env.WARERA_MAP_PROC || "region.getRegionsObject").trim();
const GOV_PROC = (process.env.WARERA_GOV_PROC || "government.getByCountryId").trim();

type AnyObj = Record<string, any>;

async function ensureTables() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS map_snapshots (
      id BIGSERIAL PRIMARY KEY,
      country_id TEXT NOT NULL,
      taken_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      data JSONB NOT NULL
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS idx_map_snapshots_country_time
    ON map_snapshots (country_id, taken_at DESC)
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS president_terms (
      id BIGSERIAL PRIMARY KEY,
      country_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ,
      snapshot JSONB,
      UNIQUE (country_id, user_id, started_at)
    )
  `);
}

function isAuthorized(req: NextRequest): boolean {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const auth = (req.headers.get("authorization") || "").trim();
  if (cronSecret && auth.startsWith("Bearer ")) {
    const provided = auth.slice(7).trim();
    if (safeEqual(provided, cronSecret)) return true;
  }
  const leader = verifyLeaderToken(extractLeaderToken(req));
  return Boolean(leader);
}

async function syncPresidentTerm(headers: Record<string, string>) {
  try {
    const gRes = await fetchWithTimeout(
      `${WARERA_TRPC}/${GOV_PROC}?input=${encodeURIComponent(JSON.stringify({ countryId: IRAQ_ID }))}`,
      { headers },
      15000,
    );
    if (!gRes.ok) return { ok: false, reason: "gov_fetch_failed" };
    const gov = (await gRes.json())?.result?.data;
    const pid = typeof gov?.president === "string" ? gov.president : gov?.president?._id || gov?.president?.id;
    if (!pid) return { ok: false, reason: "no_president" };

    let username: string | null = null;
    try {
      const uRes = await fetchWithTimeout(
        `${WARERA_TRPC}/user.getUserLite?input=${encodeURIComponent(JSON.stringify({ userId: pid }))}`,
        { headers },
        10000,
      );
      if (uRes.ok) {
        const u = (await uRes.json())?.result?.data;
        username = u?.username || null;
      }
    } catch {
      /* ignore */
    }

    const openRes = await db.execute(sql`
      SELECT user_id FROM president_terms
      WHERE country_id = ${IRAQ_ID} AND ended_at IS NULL
      ORDER BY started_at DESC
      LIMIT 1
    `);
    const currentOpen = (openRes.rows?.[0] as AnyObj | undefined)?.user_id;
    if (currentOpen && currentOpen !== pid) {
      await db.execute(sql`
        UPDATE president_terms
        SET ended_at = NOW()
        WHERE country_id = ${IRAQ_ID} AND user_id = ${currentOpen} AND ended_at IS NULL
      `);
    }
    if (currentOpen !== pid) {
      await db.execute(sql`
        INSERT INTO president_terms (country_id, user_id, username, snapshot)
        VALUES (${IRAQ_ID}, ${pid}, ${username}, ${JSON.stringify({ presidentId: pid, username, ministersCount: Array.isArray(gov?.ministers) ? gov.ministers.length : 0 })}::jsonb)
      `);
    }
    return { ok: true, presidentId: pid, username, changed: currentOpen !== pid };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return Response.json({ error: "Unauthorized — يتطلب CRON_SECRET أو جلسة وزارة الإعلام." }, { status: 401 });
  }
  if (!hasDatabase) {
    return Response.json({ error: "DATABASE_URL غير مهيّأ على الخادم.", dbOffline: true }, { status: 503 });
  }

  const headers = upstreamHeaders(pickKey(req));
  const [rRes, cRes] = await Promise.all([
    fetchWithTimeout(`${WARERA_TRPC}/${MAP_PROC}?input=${encodeURIComponent("{}")}`, { headers }, 30000),
    fetchWithTimeout(`${WARERA_TRPC}/country.getAllCountries?input=${encodeURIComponent("{}")}`, { headers }, 15000).catch(() => null),
  ]);

  if (!rRes.ok) {
    return Response.json({ error: "WarEra map fetch failed", status: rRes.status }, { status: 502 });
  }

  const regionsObj: Record<string, AnyObj> = (await rRes.json())?.result?.data || {};
  const countriesArr: AnyObj[] = cRes?.ok ? ((await cRes.json().catch(() => null))?.result?.data || []) : [];
  const countryById = new Map<string, AnyObj>();
  for (const c of countriesArr) if (c?._id) countryById.set(c._id, c);

  const iraqRegs = Object.values(regionsObj).filter((r) => r?.country === IRAQ_ID);
  const iraqNeighborIds = new Set<string>();
  for (const r of iraqRegs) {
    iraqNeighborIds.add(r._id);
    for (const nb of r?.neighbors || []) iraqNeighborIds.add(nb);
  }

  // Store compact map of ALL 742 regions ownership + full details for Iraq & neighbors
  const ownership: Record<string, { c: string; dev: number; pop: number; res?: string | null; n: string; cap?: boolean }> = {};
  for (const [id, r] of Object.entries(regionsObj)) {
    const c = r?.country ? countryById.get(r.country) : null;
    ownership[id] = {
      c: String(c?.code || r?.countryCode || "").toLowerCase(),
      dev: Math.round(Number(r?.development || 0) * 10) / 10,
      pop: Number(r?.currentPopulation ?? r?.population ?? 0),
      res: r?.strategicResource || null,
      n: String(r?.name || r?.code || id),
      cap: Boolean(r?.isCapital) || undefined,
    };
  }

  const iraqSummary = countryById.get(IRAQ_ID);
  const snapshotData = {
    takenAt: new Date().toISOString(),
    iraqCount: iraqRegs.length,
    iraqDevelopment: Math.round(Number(iraqSummary?.currentDevelopment || 0) * 100) / 100,
    iraqPopulation: Number(iraqSummary?.currentPopulation || 0),
    iraqRegions: iraqRegs.map((r) => r._id),
    trackedNeighbors: [...iraqNeighborIds],
    ownership,
  };

  try {
    await ensureTables();
    await db.execute(sql`
      INSERT INTO map_snapshots (country_id, data)
      VALUES (${IRAQ_ID}, ${JSON.stringify(snapshotData)}::jsonb)
    `);
    await db.execute(sql`
      DELETE FROM map_snapshots
      WHERE country_id = ${IRAQ_ID} AND taken_at < NOW() - INTERVAL '90 days'
    `);
    // Also sync presidential term, daily metrics, immigration, and Discord alerts inside the same daily Hobby cron!
    const presidentSync = await syncPresidentTerm(headers);
    const [dailyRes, immRes] = await Promise.allSettled([
      gatherLiveIraqAlertSnapshot(headers, true),
      syncAndLoadImmigration(headers, true),
    ]);
    const discordAlert = await evaluateAndDispatchAlerts({
      reqHeaders: headers,
      sendNewOnly: true,
      includeImmigration: true,
      triggerSource: "cron",
    }).catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));

    return Response.json({
      ok: true,
      iraqRegions: iraqRegs.length,
      totalRegions: Object.keys(ownership).length,
      presidentSync,
      dailyMetricsRecorded: dailyRes.status === "fulfilled",
      immigrationSynced: immRes.status === "fulfilled",
      discordAlert,
    });
  } catch (e) {
    return Response.json(
      { error: "تعذّر حفظ اللقطة في قاعدة البيانات", details: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
