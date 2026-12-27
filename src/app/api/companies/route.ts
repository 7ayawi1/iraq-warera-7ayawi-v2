import { NextRequest } from "next/server";
import {
  WARERA_TRPC,
  cacheGet,
  cacheSet,
  fetchWithTimeout,
  mapLimit,
  pickKey,
  trpcBatch,
  upstreamHeaders,
} from "@/lib/warera";

import { resolveManagedCountry } from "@/lib/countries";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const COMPANY_PROC = (process.env.WARERA_COMPANY_PROC || "company.getCompanies").trim();
const TTL_MS = 5 * 60 * 1000;
const MAX_OWNERS_SCAN = 200;
const CONCURRENCY = 10;

type AnyObj = Record<string, any>;

async function fetchWorldMaps(headers: Record<string, string>) {
  const ck = "p4:world:regions_countries";
  const hit = cacheGet<{ regions: Record<string, AnyObj>; countries: Record<string, AnyObj> }>(ck);
  if (hit) return hit;

  const [rRes, cRes] = await Promise.all([
    fetchWithTimeout(`${WARERA_TRPC}/region.getRegionsObject?input=${encodeURIComponent("{}")}`, { headers }, 20000).catch(() => null),
    fetchWithTimeout(`${WARERA_TRPC}/country.getAllCountries?input=${encodeURIComponent("{}")}`, { headers }, 15000).catch(() => null),
  ]);

  const regions: Record<string, AnyObj> = {};
  if (rRes?.ok) {
    const raw = (await rRes.json().catch(() => null))?.result?.data || {};
    for (const [id, r] of Object.entries(raw as Record<string, AnyObj>)) {
      regions[id] = {
        _id: id,
        name: r?.name || r?.code || id,
        code: r?.code || "",
        country: r?.country || null,
        countryCode: String(r?.countryCode || "").toLowerCase(),
      };
    }
  }

  const countries: Record<string, AnyObj> = {};
  if (cRes?.ok) {
    const arr: AnyObj[] = (await cRes.json().catch(() => null))?.result?.data || [];
    for (const c of arr) {
      if (c?._id) countries[c._id] = { _id: c._id, name: c.name, code: String(c.code || "").toLowerCase() };
    }
  }

  const out = { regions, countries };
  if (Object.keys(regions).length) cacheSet(ck, out, 15 * 60 * 1000);
  return out;
}

async function fetchCountryCitizenIds(
  countryId: string,
  headers: Record<string, string>,
  maxOwners: number,
): Promise<string[]> {
  const cached = cacheGet<AnyObj[]>(`roster:all:${countryId}:v2`);
  if (cached?.length) {
    return cached
      .map((u) => (typeof u === "string" ? u : u?._id || u?.id))
      .filter((x): x is string => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x))
      .slice(0, maxOwners);
  }
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let p = 0; p < 20 && ids.length < maxOwners; p++) {
    const inp: AnyObj = { countryId, limit: 100 };
    if (cursor) inp.cursor = cursor;
    const url = `${WARERA_TRPC}/user.getUsersByCountry?input=${encodeURIComponent(JSON.stringify(inp))}`;
    try {
      const res = await fetchWithTimeout(url, { headers }, 12000);
      if (!res.ok) break;
      const data = (await res.json())?.result?.data;
      const items: AnyObj[] = data?.items || [];
      for (const u of items) {
        const id = typeof u === "string" ? u : u?._id || u?.id;
        if (typeof id === "string" && /^[a-f0-9]{24}$/i.test(id)) ids.push(id);
      }
      cursor = data?.nextCursor;
      if (!cursor || items.length < 100) break;
    } catch {
      break;
    }
  }
  return [...new Set(ids)].slice(0, maxOwners);
}

async function fetchOwnerCompanyIds(ownerId: string, headers: Record<string, string>): Promise<string[]> {
  const ck = `p4:compids:${ownerId}`;
  const hit = cacheGet<string[]>(ck);
  if (hit) return hit;

  const url = `${WARERA_TRPC}/${COMPANY_PROC}?input=${encodeURIComponent(JSON.stringify({ userId: ownerId, perPage: 50 }))}`;
  try {
    const res = await fetchWithTimeout(url, { headers }, 12000);
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null))?.result?.data;
    const items: unknown[] = Array.isArray(data) ? data : data?.items || [];
    const ids = items
      .map((x: any) => (typeof x === "string" ? x : x?._id || x?.id))
      .filter((x): x is string => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x));
    cacheSet(ck, ids, TTL_MS);
    return ids;
  } catch {
    return [];
  }
}

async function scanCompanies(owners: string[], headers: Record<string, string>, targetCountryId: string) {
  const [{ regions, countries }, companyIdLists] = await Promise.all([
    fetchWorldMaps(headers),
    mapLimit(owners, CONCURRENCY, (uid) => fetchOwnerCompanyIds(uid, headers)),
  ]);

  const uniqueCompanyIds = [...new Set(companyIdLists.flat())];
  const companiesRaw = new Map<string, AnyObj>();
  const missingCompIds: string[] = [];
  for (const cid of uniqueCompanyIds) {
    const hit = cacheGet<AnyObj>(`p4:comp:${cid}`);
    if (hit) companiesRaw.set(cid, hit);
    else missingCompIds.push(cid);
  }

  // Batch fetch missing company objects (fast HTTP batching!)
  const cappedMissing = missingCompIds.slice(0, 600);
  if (cappedMissing.length) {
    const fetched = await trpcBatch(
      "company.getById",
      cappedMissing.map((companyId) => ({ companyId })),
      headers,
      { chunkSize: 40, concurrency: 4, timeoutMs: 20000 },
    );
    cappedMissing.forEach((cid, i) => {
      const c = fetched[i] as AnyObj | null;
      if (c && typeof c === "object" && c._id) {
        companiesRaw.set(cid, c);
        cacheSet(`p4:comp:${cid}`, c, TTL_MS);
      }
    });
  }

  // Fetch owner usernames from cache or batch
  const activeOwnerIds = [...new Set([...companiesRaw.values()].map((c) => c.user).filter((x): x is string => typeof x === "string"))];
  const ownerMap = new Map<string, string>();
  const missingOwners: string[] = [];
  for (const oid of activeOwnerIds) {
    const hit = cacheGet<AnyObj>(`iq:lite:${oid}`);
    if (hit?.username) ownerMap.set(oid, hit.username);
    else missingOwners.push(oid);
  }
  if (missingOwners.length) {
    const fetchedOwners = await trpcBatch(
      "user.getUserLite",
      missingOwners.slice(0, 200).map((userId) => ({ userId })),
      headers,
      { chunkSize: 40, concurrency: 3, timeoutMs: 15000 },
    );
    missingOwners.slice(0, 200).forEach((oid, i) => {
      const u = fetchedOwners[i] as AnyObj | null;
      if (u?.username) {
        ownerMap.set(oid, u.username);
        cacheSet(`iq:lite:${oid}`, { _id: u._id, username: u.username, avatarUrl: u.avatarUrl, country: u.country, level: u.leveling?.level ?? 1 }, 10 * 60 * 1000);
      }
    });
  }

  const all = [...companiesRaw.values()].map((c) => {
    const reg = c.region ? regions[c.region] : null;
    const countryId = reg?.country || null;
    const country = countryId ? countries[countryId] : null;
    const isInside = countryId === targetCountryId;
    const upgrades = c.activeUpgradeLevels || {};
    return {
      companyId: c._id,
      name: c.name || "شركة",
      type: c.itemCode || c.type || "unknown",
      ownerId: c.user || "",
      ownerName: ownerMap.get(c.user) || (c.user ? `لاعب_${String(c.user).slice(-4)}` : "—"),
      regionId: c.region || null,
      regionName: reg?.name || "غير معروف",
      countryId,
      countryCode: country?.code || reg?.countryCode || "xx",
      countryName: country?.name || "غير معروف",
      insideIraq: isInside,
      production: Number(c.production || 0),
      estimatedValue: Math.round(Number(c.estimatedValue || 0) * 100) / 100,
      concreteInvested: Number(c.concreteInvested || 0),
      isFull: Boolean(c.isFull),
      storageLvl: Number(upgrades.storage || 0),
      autoEngineLvl: Number(upgrades.automatedEngine || 0),
      breakRoomLvl: Number(upgrades.breakRoom || 0),
      updatedAt: c.updatedAt || null,
    };
  });

  const byTypeMap: Record<string, { type: string; count: number; inside: number; outside: number; production: number; value: number }> = {};
  const byCountryMap: Record<string, { countryId: string; code: string; name: string; count: number; insideIraq: boolean; value: number }> = {};
  let insideCount = 0;
  let outsideCount = 0;
  let totalValue = 0;
  let totalProduction = 0;

  for (const c of all) {
    if (c.insideIraq) insideCount++;
    else outsideCount++;
    totalValue += c.estimatedValue;
    totalProduction += c.production;

    if (!byTypeMap[c.type]) {
      byTypeMap[c.type] = { type: c.type, count: 0, inside: 0, outside: 0, production: 0, value: 0 };
    }
    byTypeMap[c.type].count++;
    if (c.insideIraq) byTypeMap[c.type].inside++;
    else byTypeMap[c.type].outside++;
    byTypeMap[c.type].production += c.production;
    byTypeMap[c.type].value += c.estimatedValue;

    const ck = c.countryId || "unknown";
    if (!byCountryMap[ck]) {
      byCountryMap[ck] = { countryId: ck, code: c.countryCode, name: c.countryName, count: 0, insideIraq: c.insideIraq, value: 0 };
    }
    byCountryMap[ck].count++;
    byCountryMap[ck].value += c.estimatedValue;
  }

  const oilCompanies = all.filter((c) => c.type === "oil");
  const oilInside = oilCompanies.filter((c) => c.insideIraq);
  const oilSummary = {
    count: oilCompanies.length,
    insideIraq: oilInside.length,
    outsideIraq: oilCompanies.length - oilInside.length,
    totalProduction: Math.round(oilCompanies.reduce((s, c) => s + Number(c.production || 0), 0) * 10) / 10,
    insideProduction: Math.round(oilInside.reduce((s, c) => s + Number(c.production || 0), 0) * 10) / 10,
  };

  return {
    total: all.length,
    totalDiscoveredIds: uniqueCompanyIds.length,
    insideIraq: insideCount,
    outsideIraq: outsideCount,
    requestedOwners: owners.length,
    totalEstimatedValue: Math.round(totalValue * 100) / 100,
    totalProduction: Math.round(totalProduction * 100) / 100,
    oilSummary,
    byType: Object.values(byTypeMap).sort((a, b) => b.count - a.count),
    byCountry: Object.values(byCountryMap).sort((a, b) => b.count - a.count).slice(0, 20),
    topCompanies: [...all].sort((a, b) => b.estimatedValue - a.estimatedValue).slice(0, 40),
    topProduction: [...all].sort((a, b) => b.production - a.production).slice(0, 30),
    iraqId: targetCountryId,
    countryId: targetCountryId,
    proc: COMPANY_PROC,
    fetchedAt: Date.now(),
  };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const maxOwners = Math.max(10, Math.min(Number(sp.get("limit") || 120) || 120, MAX_OWNERS_SCAN));
  const forceRefresh = sp.get("refresh") === "1";
  const cacheKey = `p4:companies:${target.id}:${maxOwners}`;
  if (!forceRefresh) {
    const cached = cacheGet<AnyObj>(cacheKey);
    if (cached) return Response.json({ ...cached, cacheStatus: "HIT" }, { headers: { "Cache-Control": "public, max-age=120" } });
  }

  const headers = upstreamHeaders(pickKey(req));
  const owners = await fetchCountryCitizenIds(target.id, headers, maxOwners);
  if (!owners.length) {
    return Response.json({ error: `تعذّر جلب قائمة مواطني ${target.nameAr}.` }, { status: 502 });
  }
  const payload = await scanCompanies(owners, headers, target.id);
  cacheSet(cacheKey, payload, TTL_MS);
  return Response.json({ ...payload, countryNameAr: target.nameAr, cacheStatus: "LIVE" }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  let owners: string[] = [];
  try {
    const body = await req.json();
    owners = Array.isArray(body?.userIds) ? body.userIds : [];
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  owners = [
    ...new Set(owners.filter((x): x is string => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x))),
  ].slice(0, MAX_OWNERS_SCAN);

  if (!owners.length) {
    return Response.json({ error: "يرجى تمرير قائمة userIds صالحة." }, { status: 400 });
  }

  const headers = upstreamHeaders(pickKey(req));
  const payload = await scanCompanies(owners, headers, target.id);
  return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
}
