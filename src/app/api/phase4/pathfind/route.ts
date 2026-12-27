import { NextRequest } from "next/server";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, pickKey, upstreamHeaders } from "@/lib/warera";
import { resolveManagedCountry } from "@/lib/countries";

export const dynamic = "force-dynamic";

const STRAT_META: Record<string, { labelAr: string; icon: string }> = {
  uranium: { labelAr: "يورانيوم", icon: "☢️" },
  rareEarths: { labelAr: "معادن نادرة", icon: "💎" },
  lithium: { labelAr: "ليثيوم", icon: "🔋" },
  gold: { labelAr: "ذهب", icon: "🥇" },
  diamonds: { labelAr: "ألماس", icon: "💠" },
  coal: { labelAr: "فحم", icon: "🪨" },
  oil: { labelAr: "نفط", icon: "🛢️" },
};

type AnyObj = Record<string, any>;

/** NAP-aware shortest-path BFS across all regions, starting from selected managed country. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const avoidRaw = sp.get("avoid") || "";
  const avoidCodes = new Set(
    avoidRaw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[a-z]{2,3}$/.test(s) && s !== target.code),
  );
  const resourceFilter = (sp.get("resource") || "all").trim();

  const headers = upstreamHeaders(pickKey(req));
  const ck = "p4:world:pf_graph";
  let graph = cacheGet<{ regions: Record<string, AnyObj>; countries: Record<string, AnyObj> }>(ck);
  if (!graph) {
    const [rRes, cRes] = await Promise.all([
      fetchWithTimeout(`${WARERA_TRPC}/region.getRegionsObject?input=${encodeURIComponent("{}")}`, { headers }, 20000).catch(() => null),
      fetchWithTimeout(`${WARERA_TRPC}/country.getAllCountries?input=${encodeURIComponent("{}")}`, { headers }, 15000).catch(() => null),
    ]);
    if (!rRes?.ok) {
      return Response.json({ error: "تعذّر جلب بيانات الخريطة لحساب المسارات." }, { status: 502 });
    }
    const regions = (await rRes.json())?.result?.data || {};
    const cArr: AnyObj[] = cRes?.ok ? ((await cRes.json().catch(() => null))?.result?.data || []) : [];
    const countries: Record<string, AnyObj> = {};
    for (const c of cArr) if (c?._id) countries[c._id] = c;
    graph = { regions, countries };
    cacheSet(ck, graph, 5 * 60 * 1000);
  }

  const { regions, countries } = graph;
  const ownRegs = Object.values(regions).filter((r) => r?.country === target.id);
  const ownedIds = new Set(ownRegs.map((r) => r._id));

  const codeOf = (r: AnyObj) => String(countries[r?.country]?.code || r?.countryCode || "").toLowerCase();

  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const queue: string[] = [];
  for (const r of ownRegs) {
    dist.set(r._id, 0);
    prev.set(r._id, null);
    queue.push(r._id);
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curD = dist.get(cur) ?? 0;
    const node = regions[cur];
    if (!node || !Array.isArray(node.neighbors)) continue;
    for (const nb of node.neighbors) {
      const nbReg = regions[nb];
      if (!nbReg || dist.has(nb)) continue;
      const nbCode = codeOf(nbReg);
      if (avoidCodes.has(nbCode)) continue;
      dist.set(nb, curD + 1);
      prev.set(nb, cur);
      queue.push(nb);
    }
  }

  const targets: AnyObj[] = [];
  for (const r of Object.values(regions)) {
    const resType = r?.strategicResource;
    if (!resType || typeof resType !== "string") continue;
    if (resourceFilter !== "all" && resType !== resourceFilter) continue;
    if (ownedIds.has(r._id)) continue;
    const hops = dist.get(r._id);
    if (hops === undefined || hops > 15) continue;
    const chain: string[] = [];
    let cur: string | null | undefined = r._id;
    while (cur && chain.length < 25) {
      chain.push(cur);
      cur = prev.get(cur);
    }
    chain.reverse();
    const pathNodes = chain.map((id) => {
      const node = regions[id];
      const c = node?.country ? countries[node.country] : null;
      return {
        _id: id,
        name: node?.name || node?.code || id,
        countryCode: String(c?.code || node?.countryCode || "").toLowerCase(),
        countryName: c?.name || "—",
        bunkerLevel: Number(node?.activeUpgradeLevels?.bunker ?? node?.upgradesV2?.upgrades?.bunker?.level ?? 0),
        relation: node?.country === target.id ? "iraq" : "neutral",
      };
    });
    const owner = r?.country ? countries[r.country] : null;
    targets.push({
      _id: r._id,
      name: r.name,
      resource: resType,
      labelAr: STRAT_META[resType]?.labelAr || resType,
      icon: STRAT_META[resType]?.icon || "📦",
      hops,
      ownerCode: String(owner?.code || r?.countryCode || "").toLowerCase(),
      ownerName: owner?.name || "—",
      totalBunkers: pathNodes.slice(1).reduce((s, p) => s + p.bunkerLevel, 0),
      path: pathNodes,
    });
  }

  targets.sort((a, b) => a.hops - b.hops || a.totalBunkers - b.totalBunkers);
  return Response.json({
    countryId: target.id,
    avoid: [...avoidCodes],
    count: targets.length,
    targets: targets.slice(0, 20),
  });
}
