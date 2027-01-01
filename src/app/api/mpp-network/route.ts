import { NextRequest } from "next/server";
import { cacheGet, cacheSet, pickKey, upstreamHeaders } from "@/lib/warera";
import { trpcGetFast } from "@/lib/mu-allocator";
import { resolveManagedCountry } from "@/lib/countries";

export const dynamic = "force-dynamic";

type AnyObj = Record<string, any>;

const CACHE_TTL_MS = 5 * 60 * 1000;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const force = sp.get("refresh") === "1";
  const cacheKey = `mpp:network:${target.id}:v2`;

  if (!force) {
    const hit = cacheGet<AnyObj>(cacheKey);
    if (hit) return Response.json({ ...hit, cacheStatus: "HIT" });
  }

  const headers = upstreamHeaders(pickKey(req));
  try {
    const cachedCountries = cacheGet<AnyObj[]>("meta:countries");
    const [countriesResp, alliancesResp] = await Promise.all([
      cachedCountries ?? trpcGetFast("country.getAllCountries", undefined, headers),
      trpcGetFast("alliance.getManyPaginated", { limit: 30 }, headers).catch(() => null),
    ]);

    const countries: AnyObj[] = Array.isArray(countriesResp) ? countriesResp : [];
    if (countries.length && !cachedCountries) {
      cacheSet("meta:countries", countries, 15 * 60 * 1000);
    }

    const byId = new Map<string, AnyObj>();
    for (const c of countries) {
      if (c?._id) byId.set(String(c._id), c);
    }

    const root = byId.get(target.id) || countries.find((c) => String(c.code || "").toLowerCase() === target.code);
    if (!root) {
      return Response.json({ error: "تعذر العثور على بيانات الدولة في WarEra." }, { status: 404 });
    }

    const brief = (c: AnyObj) => ({
      id: String(c._id),
      code: String(c.code || "").toLowerCase(),
      name: String(c.name || "—"),
      allianceId: c.allianceId ? String(c.allianceId) : null,
      dev: Math.round(Number(c.currentDevelopment ?? 0) * 10) / 10,
      pop: Number(c.currentPopulation ?? 0),
    });

    // Degree-1 defensive pacts (symmetric check: root.defensivePacts OR other lists root)
    const d1Set = new Set<string>();
    for (const id of Array.isArray(root.defensivePacts) ? root.defensivePacts : []) {
      const sid = String(id);
      if (sid !== root._id && byId.has(sid)) d1Set.add(sid);
    }
    for (const c of countries) {
      if (String(c._id) === root._id) continue;
      if (Array.isArray(c.defensivePacts) && c.defensivePacts.map(String).includes(String(root._id))) {
        d1Set.add(String(c._id));
      }
    }

    // Degree-2 defensive pacts (countries linked to any Degree-1 node, excluding root & D1)
    const d2Map = new Map<string, string[]>(); // d2Id -> list of bridge d1Ids
    for (const d1Id of d1Set) {
      const d1 = byId.get(d1Id);
      if (!d1) continue;
      const linked = new Set<string>();
      for (const oid of Array.isArray(d1.defensivePacts) ? d1.defensivePacts : []) linked.add(String(oid));
      for (const oid of linked) {
        if (oid === String(root._id) || d1Set.has(oid) || !byId.has(oid)) continue;
        const arr = d2Map.get(oid) || [];
        if (!arr.includes(d1Id)) arr.push(d1Id);
        d2Map.set(oid, arr);
      }
    }

    const degree1 = [...d1Set]
      .map((id) => {
        const c = byId.get(id)!;
        const mutualCount = Array.isArray(c.defensivePacts) ? c.defensivePacts.length : 0;
        return { ...brief(c), pactsCount: mutualCount };
      })
      .sort((a, b) => b.dev - a.dev || b.pop - a.pop);

    const degree2 = [...d2Map.entries()]
      .map(([id, bridges]) => ({
        ...brief(byId.get(id)!),
        bridges: bridges.slice(0, 4),
      }))
      .sort((a, b) => b.bridges.length - a.bridges.length || b.dev - a.dev)
      .slice(0, 42);

    // Edges between D1 <-> D1 and D1 <-> D2 for SVG network graph
    const d1ToD1: Array<[string, string]> = [];
    for (let i = 0; i < degree1.length; i++) {
      const a = byId.get(degree1[i].id);
      const aPacts = new Set((Array.isArray(a?.defensivePacts) ? a.defensivePacts : []).map(String));
      for (let j = i + 1; j < degree1.length; j++) {
        if (aPacts.has(degree1[j].id)) {
          d1ToD1.push([degree1[i].id, degree1[j].id]);
        }
      }
    }

    const d1ToD2: Array<[string, string]> = [];
    for (const n of degree2) {
      for (const bId of n.bridges) d1ToD2.push([bId, n.id]);
    }

    const allies = (Array.isArray(root.allies) ? root.allies : [])
      .map((id: any) => byId.get(String(id)))
      .filter((c): c is AnyObj => Boolean(c))
      .map((c) => brief(c));

    const wars = (Array.isArray(root.warsWith) ? root.warsWith : [])
      .map((id: any) => byId.get(String(id)))
      .filter((c): c is AnyObj => Boolean(c))
      .map((c) => brief(c));

    const alliancesList: AnyObj[] = Array.isArray(alliancesResp?.items)
      ? alliancesResp.items
      : Array.isArray(alliancesResp)
        ? alliancesResp
        : [];
    const countriesInAlliance = new Set<string>();
    const majorAlliances = alliancesList
      .map((al) => {
        const memberIds: string[] = Array.isArray(al.memberCountries)
          ? al.memberCountries.map((mc: AnyObj) => String(mc?.country || "")).filter(Boolean)
          : Array.isArray(al.members)
            ? al.members.map(String)
            : [];
        memberIds.forEach((id) => countriesInAlliance.add(id));
        const memberCountries = memberIds.map((id) => byId.get(id)).filter((c): c is AnyObj => Boolean(c));
        const totalDev = Number(al.currentDevelopment ?? 0) || memberCountries.reduce((s, c) => s + Number(c.currentDevelopment ?? 0), 0);
        return {
          id: String(al._id),
          name: String(al.name || "تحالف"),
          memberCount: memberIds.length,
          totalDev: Math.round(totalDev * 10) / 10,
          isOurs: String(al._id) === String(root.allianceId || ""),
          members: memberCountries.slice(0, 18).map((c) => brief(c)),
        };
      })
      .filter((a) => a.memberCount > 0)
      .sort((a, b) => b.totalDev - a.totalDev)
      .slice(0, 8);

    const independentCountries = countries.filter((c) => !c.allianceId).length;
    const totalCountries = Math.max(1, countries.length);
    const networkTotal = 1 + d1Set.size + d2Map.size;
    const globalCoveragePct = Math.round((networkTotal / totalCountries) * 1000) / 10;

    const payload = {
      fetchedAt: new Date().toISOString(),
      root: brief(root),
      nonAggressionUntil: root.nonAggressionUntil || null,
      stats: {
        totalCountries: countries.length,
        countriesInAlliance: countriesInAlliance.size || countries.length - independentCountries,
        independentCountries,
        totalAlliances: alliancesList.length,
        degree1Count: d1Set.size,
        degree2Count: d2Map.size,
        networkReach: d1Set.size + d2Map.size,
        globalCoveragePct,
        alliesCount: allies.length,
        warsCount: wars.length,
      },
      degree1,
      degree2,
      edges: { d1ToD1, d1ToD2 },
      allies,
      wars,
      majorAlliances,
    };

    cacheSet(cacheKey, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذّر بناء شبكة الدفاع المشترك", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
