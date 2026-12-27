import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import { resolveManagedCountry } from "@/lib/countries";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";

type AnyObj = Record<string, any>;

async function fetchLiveMapSummary(headers: Record<string, string>, countryId: string) {
  const ck = `p4:map:live_summary:${countryId}`;
  const hit = cacheGet<AnyObj>(ck);
  if (hit) return hit;

  const [rRes, cRes] = await Promise.all([
    fetchWithTimeout(`${WARERA_TRPC}/region.getRegionsObject?input=${encodeURIComponent("{}")}`, { headers }, 20000).catch(() => null),
    fetchWithTimeout(`${WARERA_TRPC}/country.getAllCountries?input=${encodeURIComponent("{}")}`, { headers }, 15000).catch(() => null),
  ]);
  if (!rRes?.ok) return null;

  const regionsObj: Record<string, AnyObj> = (await rRes.json().catch(() => null))?.result?.data || {};
  const countriesArr: AnyObj[] = cRes?.ok ? ((await cRes.json().catch(() => null))?.result?.data || []) : [];
  const cById = new Map<string, AnyObj>();
  for (const c of countriesArr) if (c?._id) cById.set(c._id, c);

  const ownership: Record<string, { c: string; dev: number; pop: number; res?: string | null; n: string; cap?: boolean }> = {};
  const iraqRegions: string[] = [];
  for (const [id, r] of Object.entries(regionsObj)) {
    const c = r?.country ? cById.get(r.country) : null;
    const code = String(c?.code || r?.countryCode || "").toLowerCase();
    ownership[id] = {
      c: code,
      dev: Math.round(Number(r?.development || 0) * 10) / 10,
      pop: Number(r?.currentPopulation ?? r?.population ?? 0),
      res: r?.strategicResource || null,
      n: String(r?.name || r?.code || id),
      cap: Boolean(r?.isCapital) || undefined,
    };
    if (r?.country === countryId) iraqRegions.push(id);
  }

  const targetCountry = cById.get(countryId);
  const summary = {
    takenAt: new Date().toISOString(),
    iraqCount: iraqRegions.length,
    iraqDevelopment: Math.round(Number(targetCountry?.currentDevelopment || 0) * 100) / 100,
    iraqPopulation: Number(targetCountry?.currentPopulation || 0),
    iraqRegions,
    ownership,
  };
  cacheSet(ck, summary, 2 * 60 * 1000);
  return summary;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const countryId = target.id;
  const days = Math.max(1, Math.min(Number(sp.get("days") || 30) || 30, 90));
  const headers = upstreamHeaders(pickKey(req));

  const live = await fetchLiveMapSummary(headers, countryId);

  if (!hasDatabase) {
    return Response.json({
      count: 0,
      snapshots: [],
      live,
      dbOffline: true,
      note: "قاعدة البيانات غير متصلة حالياً — يتم عرض اللقطة الحية لليوم.",
    });
  }

  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS map_snapshots (
        id BIGSERIAL PRIMARY KEY,
        country_id TEXT NOT NULL,
        taken_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        data JSONB NOT NULL
      )
    `);
    const res = await db.execute(sql`
      SELECT id, taken_at, data
      FROM map_snapshots
      WHERE country_id = ${countryId}
        AND taken_at >= NOW() - (${String(days)} || ' days')::interval
      ORDER BY taken_at ASC
      LIMIT 90
    `);
    const rows = (res.rows || []) as AnyObj[];
    return Response.json({
      count: rows.length,
      snapshots: rows.map((r) => ({
        id: r.id,
        takenAt: r.taken_at,
        data: r.data,
      })),
      live,
      dbOffline: false,
    });
  } catch {
    return Response.json({
      count: 0,
      snapshots: [],
      live,
      dbOffline: true,
    });
  }
}
