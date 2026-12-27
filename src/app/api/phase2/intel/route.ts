import { NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { IRAQ_ID, resolveManagedCountry } from "@/lib/countries";
import {
  fetchAllCountryDonations,
  fetchAllCountryUserIds,
  fetchAllGlobalMus,
  fetchLiteUsersBatched,
} from "@/lib/mu-allocator";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, mapLimit, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_TTL_MS = 3 * 60 * 1000;

type AnyObj = Record<string, any>;

const STRAT_META: Record<string, { labelAr: string; icon: string; bonusHint: string }> = {
  uranium: { labelAr: "اليورانيوم", icon: "☢️", bonusHint: "مكافأة استراتيجية نووية / طاقة" },
  rareEarths: { labelAr: "المعادن النادرة", icon: "🧪", bonusHint: "مكافأة إنتاج متقدم" },
  lithium: { labelAr: "الليثيوم", icon: "🔋", bonusHint: "مكافأة تقنية وطاقة" },
  gold: { labelAr: "الذهب", icon: "🥇", bonusHint: "مكافأة دخل وخزينة" },
  diamonds: { labelAr: "الألماس", icon: "💎", bonusHint: "مكافأة قيمة وثروة" },
  coal: { labelAr: "الفحم", icon: "⚫", bonusHint: "مكافأة صناعة ثقيلة" },
};

async function trpcGet(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetchWithTimeout(url, { headers }, 14000);
      if (res.status === 429) {
        const ra = Number(res.headers.get("retry-after") || 0);
        await new Promise((r) => setTimeout(r, Math.min(4000, Math.max(800, ra * 1000 || 800 * (i + 1)))));
        continue;
      }
      if (!res.ok) return null;
      const json = await res.json();
      return json?.result?.data ?? null;
    } catch {
      if (i === 2) return null;
    }
  }
  return null;
}

async function readLocalSnapshot(): Promise<AnyObj | null> {
  try {
    const raw = await readFile(path.join(process.cwd(), "public", "data", "iraq-live.json"), "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function dayKey(ts: string | number | Date | undefined | null): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function buildLast14Days(): string[] {
  const days: string[] = [];
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

function computeGini(values: number[]): number {
  const arr = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const n = arr.length;
  if (n < 2) return 0;
  const sum = arr.reduce((a, b) => a + b, 0);
  if (sum <= 0) return 0;
  let weighted = 0;
  for (let i = 0; i < n; i++) weighted += (i + 1) * arr[i];
  const gini = (2 * weighted) / (n * sum) - (n + 1) / n;
  return Math.max(0, Math.min(1, Math.round(gini * 1000) / 1000));
}

function computeMedian(values: number[]): number {
  const arr = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const n = arr.length;
  if (!n) return 0;
  return n % 2 ? arr[(n - 1) / 2] : (arr[n / 2 - 1] + arr[n / 2]) / 2;
}

function computePearson(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;
  let sumX = 0, sumY = 0;
  for (let i = 0; i < n; i++) { sumX += xs[i]; sumY += ys[i]; }
  const mx = sumX / n;
  const my = sumY / n;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  if (denom <= 0) return 0;
  return Math.max(-1, Math.min(1, Math.round((num / denom) * 1000) / 1000));
}

function summarizeCountryCompact(c: AnyObj, targetId: string, pastaSet: Set<string>, allySet: Set<string>, enemySet: Set<string>, pactSet: Set<string>) {
  const stratResources: Record<string, number> = {};
  let stratTotal = 0;
  for (const [k, v] of Object.entries(c?.strategicResources?.resources || {})) {
    const cnt = Array.isArray(v) ? v.length : 0;
    if (cnt > 0) {
      stratResources[k] = cnt;
      stratTotal += cnt;
    }
  }
  return {
    _id: c._id,
    name: c.name || "—",
    code: String(c.code || "").toLowerCase(),
    money: Math.round((c.money || 0) * 100) / 100,
    population: Number(c.currentPopulation || 0),
    activePop: Number(c.rankings?.countryActivePopulation?.value ?? 0),
    activePopRank: c.rankings?.countryActivePopulation?.rank ?? null,
    development: Math.round(Number(c.currentDevelopment || 0) * 100) / 100,
    coreDev: Math.round(Number(c.coreDevelopment || 0) * 100) / 100,
    avgDev: Math.round(Number(c.averageDevelopment || 0) * 100) / 100,
    devRank: c.rankings?.countryDevelopment?.rank ?? null,
    wealth: Math.round(Number(c.rankings?.countryWealth?.value ?? 0) * 100) / 100,
    wealthRank: c.rankings?.countryWealth?.rank ?? null,
    totalDmg: Number(c.rankings?.countryDamages?.value ?? 0),
    dmgRank: c.rankings?.countryDamages?.rank ?? null,
    weeklyDmg: Number(c.rankings?.weeklyCountryDamages?.value ?? 0),
    weeklyDmgRank: c.rankings?.weeklyCountryDamages?.rank ?? null,
    bounty: Math.round(Number(c.rankings?.countryBounty?.value ?? 0) * 100) / 100,
    regionDiff: Number(c.rankings?.countryRegionDiff?.value ?? 0),
    incomeTotal: Math.round(Number(c.income?.total ?? 0) * 100) / 100,
    taxIncome: Number(c.taxes?.income ?? 0),
    taxMarket: Number(c.taxes?.market ?? 0),
    govType: c.govType || "—",
    allianceId: c.allianceId || null,
    alliesCount: Array.isArray(c.allies) ? c.allies.length : 0,
    warsCount: Array.isArray(c.warsWith) ? c.warsWith.length : 0,
    stratResources,
    stratTotal,
    isIraq: c._id === targetId,
    isPasta: pastaSet.has(c._id),
    isAlly: allySet.has(c._id),
    isPact: pactSet.has(c._id),
    isEnemy: enemySet.has(c._id),
    unrestBar: Number(c.unrest?.bar ?? 0),
    unrestMax: Number(c.unrest?.barMax ?? 0),
  };
}

function calcUpgradeOilPerHour(
  type: string,
  level: number,
  regionDev: number,
  countryCoreDev: number,
  upgradesCfg: AnyObj,
): { oilPerHour: number; bonusLabel: string } {
  const cfg = upgradesCfg?.[type]?.levels?.[String(level)];
  if (!cfg) return { oilPerHour: 0, bonusLabel: "—" };
  let raw = 0;
  if (typeof cfg.maintenanceCostCountryDevScale === "number") {
    raw = Math.max(Number(cfg.minimumMaintenanceCost || 0), cfg.maintenanceCostCountryDevScale * countryCoreDev);
  } else if (typeof cfg.maintenanceCostRegionDevScale === "number") {
    raw = Math.max(Number(cfg.minimumMaintenanceCost || 0), cfg.maintenanceCostRegionDevScale * regionDev);
  } else if (typeof cfg.maintenanceCost === "number") {
    raw = Number(cfg.maintenanceCost);
  }
  let bonusLabel = "—";
  if (cfg.stats?.defenseBonus) bonusLabel = `دفاع +${cfg.stats.defenseBonus}%`;
  else if (cfg.stats?.attackBonus) bonusLabel = `هجوم +${cfg.stats.attackBonus}%`;
  else if (cfg.stats?.resistanceGrowthReduction) bonusLabel = `تهدئة -${Math.round(cfg.stats.resistanceGrowthReduction * 100)}%`;
  return { oilPerHour: Math.round(raw * 100) / 100, bonusLabel };
}

function runConquestPathfinder(
  targetId: string,
  regsObj: Record<string, AnyObj>,
  countryById: Map<string, AnyObj>,
  pastaSet: Set<string>,
  allySet: Set<string>,
  enemySet: Set<string>,
  pactSet: Set<string>,
) {
  const iraqRegs = Object.values(regsObj).filter((r) => r?.country === targetId);
  const ownedIds = new Set(iraqRegs.map((r) => r._id));

  // BFS multi-source from all owned Iraqi regions
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const queue: string[] = [];
  for (const r of iraqRegs) {
    dist.set(r._id, 0);
    prev.set(r._id, null);
    queue.push(r._id);
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curD = dist.get(cur) ?? 0;
    const node = regsObj[cur];
    if (!node || !Array.isArray(node.neighbors)) continue;
    for (const nb of node.neighbors) {
      if (!regsObj[nb] || dist.has(nb)) continue;
      dist.set(nb, curD + 1);
      prev.set(nb, cur);
      queue.push(nb);
    }
  }

  const buildRelation = (cid: string | undefined) => {
    if (!cid) return "neutral";
    if (cid === targetId) return "iraq";
    if (enemySet.has(cid)) return "enemy";
    if (pastaSet.has(cid)) return "pasta";
    if (allySet.has(cid)) return "ally";
    if (pactSet.has(cid)) return "pact";
    return "neutral";
  };

  const reconstructPath = (targetId: string) => {
    const chain: string[] = [];
    let cur: string | null | undefined = targetId;
    while (cur && chain.length < 25) {
      chain.push(cur);
      cur = prev.get(cur);
    }
    chain.reverse();
    return chain.map((id) => {
      const r = regsObj[id];
      const c = r?.country ? countryById.get(r.country) : null;
      const bunkerLvl = Number(r?.activeUpgradeLevels?.bunker ?? r?.upgradesV2?.upgrades?.bunker?.level ?? 0);
      const baseLvl = Number(r?.activeUpgradeLevels?.base ?? r?.upgradesV2?.upgrades?.base?.level ?? 0);
      const rel = buildRelation(r?.country);
      return {
        _id: id,
        name: r?.name || r?.code || id,
        code: r?.code || "",
        countryId: r?.country || null,
        countryCode: String(c?.code || r?.countryCode || "").toLowerCase(),
        countryName: c?.name || "غير محدد",
        development: Math.round(Number(r?.development || 0) * 10) / 10,
        population: Number(r?.currentPopulation ?? r?.population ?? 0),
        bunkerLevel: bunkerLvl,
        baseLevel: baseLvl,
        resistance: Number(r?.resistance ?? 0),
        resistanceMax: Number(r?.resistanceMax ?? 0),
        isCapital: Boolean(r?.isCapital),
        strategicResource: r?.strategicResource || null,
        relation: rel,
      };
    });
  };

  const ownedResources: AnyObj[] = [];
  const allTargets: AnyObj[] = [];
  for (const r of Object.values(regsObj)) {
    const resType = r?.strategicResource;
    if (!resType || typeof resType !== "string") continue;
    const c = r.country ? countryById.get(r.country) : null;
    if (ownedIds.has(r._id)) {
      ownedResources.push({
        _id: r._id,
        name: r.name,
        resource: resType,
        labelAr: STRAT_META[resType]?.labelAr || resType,
        icon: STRAT_META[resType]?.icon || "📦",
        development: Math.round(Number(r.development || 0) * 10) / 10,
      });
      continue;
    }
    const hops = dist.get(r._id);
    if (hops === undefined || hops > 12) continue;
    const pathNodes = reconstructPath(r._id);
    const hostileSteps = pathNodes.slice(1).filter((p) => p.relation === "enemy");
    const friendlyBlockers = pathNodes.slice(1).filter((p) => p.relation === "pasta" || p.relation === "ally" || p.relation === "pact");
    const totalBunkers = pathNodes.slice(1).reduce((s, p) => s + p.bunkerLevel, 0);
    allTargets.push({
      _id: r._id,
      name: r.name,
      resource: resType,
      labelAr: STRAT_META[resType]?.labelAr || resType,
      icon: STRAT_META[resType]?.icon || "📦",
      bonusHint: STRAT_META[resType]?.bonusHint || "",
      hops,
      ownerId: r.country || null,
      ownerCode: String(c?.code || r.countryCode || "").toLowerCase(),
      ownerName: c?.name || "—",
      ownerRelation: buildRelation(r.country),
      ownerDev: Math.round(Number(c?.currentDevelopment || 0)),
      regionDev: Math.round(Number(r.development || 0) * 10) / 10,
      isCapital: Boolean(r.isCapital),
      totalBunkers,
      hostileSteps: hostileSteps.length,
      friendlyBlockers: friendlyBlockers.length,
      entryRegion: pathNodes[0]?.name || "—",
      path: pathNodes,
    });
  }

  allTargets.sort((a, b) => a.hops - b.hops || a.friendlyBlockers - b.friendlyBlockers || a.totalBunkers - b.totalBunkers || a.ownerDev - b.ownerDev);

  const byResource: Record<string, AnyObj[]> = {};
  for (const key of Object.keys(STRAT_META)) {
    byResource[key] = allTargets.filter((t) => t.resource === key).slice(0, 6);
  }

  // Also include a compact list of Iraq's immediate border neighbors (hops === 1)
  const borderTargets = [...dist.entries()]
    .filter(([, d]) => d === 1)
    .map(([id]) => {
      const r = regsObj[id];
      const c = r?.country ? countryById.get(r.country) : null;
      return {
        _id: id,
        name: r.name,
        ownerId: r.country || null,
        ownerCode: String(c?.code || r.countryCode || "").toLowerCase(),
        ownerName: c?.name || "—",
        relation: buildRelation(r.country),
        development: Math.round(Number(r.development || 0) * 10) / 10,
        bunkerLevel: Number(r?.activeUpgradeLevels?.bunker ?? r?.upgradesV2?.upgrades?.bunker?.level ?? 0),
        strategicResource: r.strategicResource || null,
        resourceLabelAr: r.strategicResource ? (STRAT_META[r.strategicResource]?.labelAr || r.strategicResource) : null,
      };
    })
    .sort((a, b) => (b.strategicResource ? 1 : 0) - (a.strategicResource ? 1 : 0) || a.development - b.development);

  return {
    ownedCount: iraqRegs.length,
    ownedResources,
    resourceMeta: STRAT_META,
    closestOverall: allTargets.slice(0, 12),
    byResource,
    borderTargets,
  };
}

export async function GET(req: NextRequest) {
  const target = resolveManagedCountry(
    req.nextUrl.searchParams.get("country") || req.nextUrl.searchParams.get("countryId"),
  );
  const targetId = target.id;
  const cacheKey = `iraq:phase2:intel:${targetId}:v4`;
  const force = req.nextUrl.searchParams.get("refresh") === "1";
  if (!force) {
    const cached = cacheGet<AnyObj>(cacheKey);
    if (cached) return Response.json({ ...cached, cacheStatus: "HIT" });
  }

  const key = pickKey(req);
  const hasKey = Boolean(key);
  const headers = upstreamHeaders(key);
  const fetchedAt = Date.now();

  try {
    // Load heavy semi-static data from cache where possible to keep latency fast & avoid 429
    const [
      countriesRaw,
      regsObjRaw,
      gameConfigRaw,
      pricesRaw,
      alliancesRaw,
      activeBattlesRaw,
      inactiveBattlesP1,
      eventsP1,
      donationsRaw,
      iraqPartiesRaw,
      countryRosterRaw,
      globalMus,
      localSnap,
    ] = await Promise.all([
      (force ? null : cacheGet<AnyObj[]>("meta:countries:all")) ?? trpcGet("country.getAllCountries", undefined, headers),
      (force ? null : cacheGet<Record<string, AnyObj>>("meta:regions:obj")) ?? trpcGet("region.getRegionsObject", undefined, headers),
      cacheGet<AnyObj>("meta:gameConfig") ?? trpcGet("gameConfig.getGameConfig", undefined, headers),
      (force ? null : cacheGet<AnyObj>("meta:prices")) ?? trpcGet("itemTrading.getPrices", undefined, headers),
      (force ? null : cacheGet<AnyObj>("meta:alliances:p1")) ?? trpcGet("alliance.getManyPaginated", { limit: 50 }, headers),
      trpcGet("battle.getBattles", { isActive: true, limit: 100 }, headers),
      trpcGet("battle.getBattles", { isActive: false, limit: 100 }, headers),
      trpcGet("event.getEventsPaginated", { countryId: targetId, limit: 100 }, headers),
      fetchAllCountryDonations(targetId, headers, force),
      (force ? null : cacheGet<AnyObj>(`meta:${targetId}:parties`)) ?? trpcGet("party.getManyPaginated", { countryId: targetId, limit: 50 }, headers),
      fetchAllCountryUserIds(targetId, headers, force),
      fetchAllGlobalMus(headers, force),
      targetId === IRAQ_ID ? readLocalSnapshot() : Promise.resolve(null),
    ]);

    const countries: AnyObj[] = Array.isArray(countriesRaw) ? countriesRaw : [];
    if (countries.length) cacheSet("meta:countries:all", countries, 5 * 60 * 1000);
    const regsObj: Record<string, AnyObj> = regsObjRaw && typeof regsObjRaw === "object" ? regsObjRaw : {};
    if (Object.keys(regsObj).length) cacheSet("meta:regions:obj", regsObj, 10 * 60 * 1000);
    if (gameConfigRaw) cacheSet("meta:gameConfig", gameConfigRaw, 30 * 60 * 1000);
    if (pricesRaw) cacheSet("meta:prices", pricesRaw, 5 * 60 * 1000);
    if (alliancesRaw?.items?.length) cacheSet("meta:alliances:p1", alliancesRaw, 10 * 60 * 1000);
    if (iraqPartiesRaw?.items?.length) cacheSet(`meta:${targetId}:parties`, iraqPartiesRaw, 10 * 60 * 1000);

    if (!countries.length) {
      return Response.json({ error: "تعذّر جلب بيانات الدول من WarEra حالياً." }, { status: 502 });
    }

    const countryById = new Map<string, AnyObj>();
    for (const c of countries) countryById.set(c._id, c);
    const iraq = countryById.get(targetId) || countries.find((c) => c.code === target.code);
    if (!iraq) return Response.json({ error: `لم يتم العثور على بيانات ${target.nameAr}.` }, { status: 502 });

    // Optional second page of country events for fuller 14-day coverage
    let events: AnyObj[] = Array.isArray(eventsP1?.items) ? [...eventsP1.items] : [];
    if (eventsP1?.nextCursor) {
      const lastEv = events.at(-1);
      const oldestTs = lastEv?.createdAt ? new Date(lastEv.createdAt).getTime() : Date.now();
      if (Date.now() - oldestTs < 15 * 86400000) {
        const eventsP2 = await trpcGet("event.getEventsPaginated", { countryId: targetId, limit: 100, cursor: eventsP1.nextCursor }, headers);
        if (Array.isArray(eventsP2?.items)) events = events.concat(eventsP2.items);
      }
    }

    const recentJoinRows: AnyObj[] = Array.isArray(countryRosterRaw) ? countryRosterRaw : [];

    // Alliance & diplomatic sets
    const allAlliances: AnyObj[] = alliancesRaw?.items || [];
    const pasta = allAlliances.find((a) => a._id === iraq.allianceId) || null;
    const pastaSet = new Set<string>((pasta?.memberCountries || []).map((m: AnyObj) => m.country).filter(Boolean));
    const allySet = new Set<string>(iraq.allies || []);
    const pactSet = new Set<string>(iraq.defensivePacts || []);
    const enemySet = new Set<string>(iraq.warsWith || []);

    const compactCountries = countries
      .map((c) => summarizeCountryCompact(c, targetId, pastaSet, allySet, enemySet, pactSet))
      .sort((a, b) => (a.isIraq ? -1 : b.isIraq ? 1 : b.development - a.development));

    // Fetch target country MU list from globally cached MUs
    const musPool: AnyObj[] = Array.isArray(globalMus) ? globalMus : [];
    const iraqMus = musPool
      .filter((m: AnyObj) => m?.country === targetId)
      .map((m: AnyObj) => ({
        _id: m._id,
        name: m.name || "وحدة عسكرية",
        avatarUrl: m.avatarUrl || null,
        memberCount: Array.isArray(m.members) ? m.members.length : 0,
        level: Number(m?.leveling?.level ?? 1),
        monthlyDamages: Number(m?.leveling?.monthlyDamages ?? 0),
        isIraqMu: true,
      }))
      .sort((a: AnyObj, b: AnyObj) => b.monthlyDamages - a.monthlyDamages || b.memberCount - a.memberCount);
    const otherMus = musPool
      .filter((m: AnyObj) => m?.country !== targetId)
      .slice(0, 40)
      .map((m: AnyObj) => {
        const c = m.country ? countryById.get(m.country) : null;
        return {
          _id: m._id,
          name: m.name || "MU",
          countryCode: String(c?.code || "").toLowerCase(),
          countryName: c?.name || "—",
          avatarUrl: m.avatarUrl || null,
          memberCount: Array.isArray(m.members) ? m.members.length : 0,
          level: Number(m?.leveling?.level ?? 1),
          monthlyDamages: Number(m?.leveling?.monthlyDamages ?? 0),
          isIraqMu: false,
        };
      });

    // ============ 1) PAPER & OIL BURN BAR ============
    const upgradesCfg = gameConfigRaw?.upgradesConfig || {};
    const prices = pricesRaw || {};
    const oilPrice = Number(prices.oil ?? 0);
    const paperPrice = Number(prices.paper ?? 0);
    const iraqCoreDev = Number(iraq.coreDevelopment ?? iraq.currentDevelopment ?? 0);
    const activePop = Number(iraq.rankings?.countryActivePopulation?.value ?? Math.round((iraq.currentPopulation || 0) * 0.55));
    const countryOrderMoneyCost = Number(gameConfigRaw?.battle?.setCountryOrderMoneyCost ?? 30);
    const muOrderMoneyCost = Number(gameConfigRaw?.battle?.setMuOrderMoneyCost ?? 10);
    const paperPerOrder = paperPrice > 0 ? Math.max(1, Math.round(countryOrderMoneyCost / paperPrice)) : 140;

    const iraqRegions = Object.values(regsObj).filter((r) => r?.country === targetId);
    const buildings: AnyObj[] = [];
    let totalOilPerHour = 0;
    for (const r of iraqRegions) {
      const upObj = r?.upgradesV2?.upgrades || {};
      const activeObj = r?.activeUpgradeLevels || {};
      const rDev = Number(r.development ?? 0);
      for (const bType of ["bunker", "base", "pacificationCenter"]) {
        const meta = upObj[bType];
        const actLvl = Number(activeObj[bType] ?? 0);
        const lvl = Number(meta?.level ?? actLvl ?? 0);
        if (!lvl && !meta) continue;
        const status = actLvl > 0 ? "active" : meta?.isUnderConstruction ? "pending" : meta?.status === "disabled" ? "disabled" : meta?.status || "none";
        const { oilPerHour, bonusLabel } = calcUpgradeOilPerHour(bType, Math.max(actLvl, lvl), rDev, iraqCoreDev, upgradesCfg);
        const activeBurn = status === "active" ? oilPerHour : 0;
        totalOilPerHour += activeBurn;
        buildings.push({
          regionId: r._id,
          regionName: r.name,
          upgradeType: bType,
          upgradeLabelAr: bType === "bunker" ? "مخبأ دفاعي" : bType === "base" ? "قاعدة هجومية" : "مركز تهدئة",
          level: lvl,
          activeLevel: actLvl,
          status,
          oilPerHour: activeBurn,
          potentialOilPerHour: oilPerHour,
          oilPerDay: Math.round(activeBurn * 24 * 10) / 10,
          bonusLabel,
          regionDev: Math.round(rDev * 10) / 10,
        });
      }
    }

    const totalOilPerDay = Math.round(totalOilPerHour * 24 * 10) / 10;
    const dailyOilCostUsd = Math.round(totalOilPerDay * oilPrice * 100) / 100;
    const activeOrderBattles = (activeBattlesRaw?.items || []).filter(
      (b: AnyObj) => (b?.attacker?.countryOrders || []).includes(targetId) || (b?.defender?.countryOrders || []).includes(targetId),
    ).length;

    const rawItemsCfg = gameConfigRaw?.items || {};
    const ecoCodes = [
      "limestone", "grain", "livestock", "fish", "iron", "coca", "lead", "petroleum", "wood",
      "concrete", "steel", "bread", "steak", "cookedFish", "lightAmmo", "ammo", "heavyAmmo",
      "oil", "paper", "cocain",
    ];
    const economyItems = ecoCodes
      .map((code) => {
        const cfg = rawItemsCfg[code] || {};
        const price = Number(prices[code] ?? 0);
        const pp = Math.max(1, Number(cfg.productionPoints ?? 1));
        const needs = cfg.productionNeeds && typeof cfg.productionNeeds === "object" ? cfg.productionNeeds : {};
        let inputCost = 0;
        for (const [nc, qty] of Object.entries(needs)) {
          inputCost += Number(prices[nc] ?? 0) * Number(qty || 0);
        }
        const grossGpp = price / pp;
        const netGpp = (price - inputCost) / pp;
        return {
          code,
          rarity: cfg.rarity || "common",
          pp,
          price: Math.round(price * 1000) / 1000,
          inputCost: Math.round(inputCost * 1000) / 1000,
          needs,
          grossGpp: Math.round(grossGpp * 1000) / 1000,
          netGpp: Math.round(netGpp * 1000) / 1000,
          isConsumable: Boolean(cfg.isConsumable),
          flatStats: cfg.flatStats || null,
        };
      })
      .sort((a, b) => b.netGpp - a.netGpp);

    const burn = {
      countryMoney: Math.round(Number(iraq.money || 0) * 100) / 100,
      dailyIncomeTotal: Math.round(Number(iraq.income?.total ?? 0) * 100) / 100,
      incomeBreakdown: iraq.income || {},
      oilPrice: Math.round(oilPrice * 1000) / 1000,
      paperPrice: Math.round(paperPrice * 1000) / 1000,
      ammoPrice: Math.round(Number(prices.ammo ?? 0) * 1000) / 1000,
      breadPrice: Math.round(Number(prices.bread ?? 0) * 1000) / 1000,
      steakPrice: Math.round(Number(prices.steak ?? 0) * 1000) / 1000,
      prices,
      economyItems,
      activePop,
      totalPop: Number(iraq.currentPopulation || 0),
      coreDev: Math.round(iraqCoreDev * 10) / 10,
      oilPerHour: Math.round(totalOilPerHour * 100) / 100,
      oilPerDay: totalOilPerDay,
      dailyOilCostUsd,
      paperPerOrder,
      countryOrderMoneyCost,
      muOrderMoneyCost,
      activeOrderBattles,
      estimatedPaperPerDay: Math.round(Math.max(1, activeOrderBattles) * paperPerOrder),
      buildings: buildings.sort((a, b) => b.oilPerHour - a.oilPerHour || b.potentialOilPerHour - a.potentialOilPerHour),
      regionsCount: iraqRegions.length,
    };

    // ============ 2) CONQUEST PATHFINDER ============
    const pathfinder = runConquestPathfinder(targetId, regsObj, countryById, pastaSet, allySet, enemySet, pactSet);

    // ============ 3) BATTLE HEATMAP ============
    const mapBattle = (b: AnyObj, isLive: boolean) => {
      const atkC = b?.attacker?.country ? countryById.get(b.attacker.country) : null;
      const defC = b?.defender?.country ? countryById.get(b.defender.country) : null;
      const atkR = b?.attacker?.region ? regsObj[b.attacker.region] : null;
      const defR = b?.defender?.region ? regsObj[b.defender.region] : null;
      const atkDmg = Number(b?.attacker?.damages || 0);
      const defDmg = Number(b?.defender?.damages || 0);
      const totalDmg = atkDmg + defDmg;
      const atkHits = Number(b?.attacker?.hitCount || 0);
      const defHits = Number(b?.defender?.hitCount || 0);
      const totalHits = atkHits + defHits;
      const atkPool = Number(b?.attacker?.moneyPool || 0);
      const defPool = Number(b?.defender?.moneyPool || 0);
      const atkP1k = Number(b?.attacker?.moneyPer1kDamages || 0);
      const defP1k = Number(b?.defender?.moneyPer1kDamages || 0);
      const isIraq =
        b?.attacker?.country === targetId ||
        b?.defender?.country === targetId ||
        (b?.attacker?.countryOrders || []).includes(targetId) ||
        (b?.defender?.countryOrders || []).includes(targetId);
      const isPasta =
        pastaSet.has(b?.attacker?.country) ||
        pastaSet.has(b?.defender?.country) ||
        (b?.attacker?.countryOrders || []).some((id: string) => pastaSet.has(id)) ||
        (b?.defender?.countryOrders || []).some((id: string) => pastaSet.has(id));
      return {
        _id: b._id,
        type: b.type || "war",
        isActive: isLive,
        createdAt: b.createdAt || null,
        endedAt: b.endedAt || null,
        wonBy: b.wonBy || null,
        currentRound: Number(b.currentRound || 1),
        roundsToWin: Number(b.roundsToWin || 2),
        totalDmg,
        totalHits,
        totalBounty: Math.round((atkPool + defPool) * 100) / 100,
        maxPer1k: Math.max(atkP1k, defP1k),
        isIraq,
        isPasta,
        hasOrder: (b?.attacker?.countryOrders || []).length > 0 || (b?.defender?.countryOrders || []).length > 0,
        coords: Array.isArray(defR?.position) ? defR.position : null,
        strategicResource: defR?.strategicResource || null,
        attacker: {
          countryId: b?.attacker?.country || null,
          code: String(atkC?.code || atkR?.countryCode || "").toLowerCase(),
          name: atkC?.name || "—",
          regionName: atkR?.name || "—",
          damages: atkDmg,
          hits: atkHits,
          wonRounds: Number(b?.attacker?.wonRoundsCount || 0),
          moneyPool: Math.round(atkPool * 100) / 100,
          moneyPer1k: atkP1k,
        },
        defender: {
          countryId: b?.defender?.country || null,
          code: String(defC?.code || defR?.countryCode || "").toLowerCase(),
          name: defC?.name || "—",
          regionName: defR?.name || "—",
          damages: defDmg,
          hits: defHits,
          wonRounds: Number(b?.defender?.wonRoundsCount || 0),
          moneyPool: Math.round(defPool * 100) / 100,
          moneyPer1k: defP1k,
        },
      };
    };

    const liveBattles = (activeBattlesRaw?.items || [])
      .map((b: AnyObj) => mapBattle(b, true))
      .sort((a: AnyObj, b: AnyObj) => (b.isIraq ? 1 : 0) - (a.isIraq ? 1 : 0) || b.totalDmg - a.totalDmg);
    const recentEndedBattles = (inactiveBattlesP1?.items || []).map((b: AnyObj) => mapBattle(b, false));
    const heatmap = {
      liveCount: liveBattles.length,
      iraqLiveCount: liveBattles.filter((b: AnyObj) => b.isIraq).length,
      pastaLiveCount: liveBattles.filter((b: AnyObj) => b.isPasta).length,
      totalLiveDmg: liveBattles.reduce((s: number, b: AnyObj) => s + b.totalDmg, 0),
      totalLiveHits: liveBattles.reduce((s: number, b: AnyObj) => s + b.totalHits, 0),
      totalLiveBounty: Math.round(liveBattles.reduce((s: number, b: AnyObj) => s + b.totalBounty, 0) * 100) / 100,
      liveBattles,
      recentIraqBattles: recentEndedBattles.filter((b: AnyObj) => b.isIraq || b.isPasta).slice(0, 18),
    };

    // ============ 4) 14-DAY HISTORY TABLES ============
    const days = buildLast14Days();
    const bucketMap = new Map<string, AnyObj>();
    for (const d of days) {
      bucketMap.set(d, {
        date: d,
        label: d.slice(5),
        battlesOpened: 0,
        battlesEnded: 0,
        transfersIn: 0,
        transfersOut: 0,
        transferVolume: 0,
        pactsFormed: 0,
        pactsBroken: 0,
        warsOrPeace: 0,
        donationsCount: 0,
        donationsAmount: 0,
        newCitizens: 0,
        endedWorldBattles: 0,
        endedIraqDmg: 0,
      });
    }

    const recentEvents: AnyObj[] = [];
    for (const ev of events) {
      const dk = dayKey(ev.createdAt);
      const t = ev?.data?.type || "unknown";
      const b = dk ? bucketMap.get(dk) : null;
      const otherIds: string[] = (ev.countries || []).filter((id: string) => id !== targetId);
      const otherC = otherIds[0] ? countryById.get(otherIds[0]) : null;
      if (b) {
        if (t === "battleOpened") b.battlesOpened++;
        else if (t === "battleEnded") b.battlesEnded++;
        else if (t === "countryMoneyTransfer") {
          const amt = Number(ev?.data?.money || 0);
          b.transferVolume += amt;
          if (ev?.data?.countries?.[0] === targetId) b.transfersOut += amt;
          else b.transfersIn += amt;
        } else if (t === "defensivePactFormed") b.pactsFormed++;
        else if (t === "defensivePactBroken") b.pactsBroken++;
        else if (t === "warDeclared" || t === "peaceMade") b.warsOrPeace++;
      }
      if (recentEvents.length < 80) {
        recentEvents.push({
          _id: ev._id,
          type: t,
          createdAt: ev.createdAt,
          money: Number(ev?.data?.money || 0) || null,
          fromCode: ev?.data?.countries?.[0] ? String(countryById.get(ev.data.countries[0])?.code || "").toLowerCase() : null,
          fromName: ev?.data?.countries?.[0] ? (countryById.get(ev.data.countries[0])?.name || "—") : null,
          otherCode: otherC ? String(otherC.code || "").toLowerCase() : null,
          otherName: otherC?.name || null,
          wonByCode: ev?.data?.wonBy ? String(countryById.get(ev.data.wonBy)?.code || "").toLowerCase() : null,
          wonByName: ev?.data?.wonBy ? (countryById.get(ev.data.wonBy)?.name || null) : null,
        });
      }
    }

    const donItems: AnyObj[] = Array.isArray(donationsRaw?.items) ? donationsRaw.items : [];
    for (const d of donItems) {
      const dk = dayKey(d.updatedAt || d.createdAt);
      const b = dk ? bucketMap.get(dk) : null;
      if (b) {
        b.donationsCount++;
        b.donationsAmount += Number(d.amount || 0);
      }
    }

    for (const bt of recentEndedBattles) {
      const dk = dayKey(bt.endedAt || bt.createdAt);
      const b = dk ? bucketMap.get(dk) : null;
      if (b) {
        b.endedWorldBattles++;
        if (bt.isIraq) b.endedIraqDmg += bt.totalDmg;
      }
    }

    const nowMs = Date.now();
    let joins24h = 0;
    let joins7d = 0;
    let joins14d = 0;
    for (const u of recentJoinRows) {
      const ts = u?.createdAt ? new Date(u.createdAt).getTime() : 0;
      if (!ts) continue;
      const age = nowMs - ts;
      if (age <= 86400000) joins24h++;
      if (age <= 7 * 86400000) joins7d++;
      if (age <= 14 * 86400000) joins14d++;
      const dk = dayKey(ts);
      const b = dk ? bucketMap.get(dk) : null;
      if (b) b.newCitizens++;
    }

    const daysList: AnyObj[] = [...bucketMap.values()].map((x) => ({
      ...x,
      transfersIn: Math.round(x.transfersIn * 100) / 100,
      transfersOut: Math.round(x.transfersOut * 100) / 100,
      transferVolume: Math.round(x.transferVolume * 100) / 100,
      donationsAmount: Math.round(x.donationsAmount * 100) / 100,
    }));

    const history14d = {
      days: daysList,
      totals: {
        battlesOpened: daysList.reduce((s, x) => s + x.battlesOpened, 0),
        battlesEnded: daysList.reduce((s, x) => s + x.battlesEnded, 0),
        transfersIn: Math.round(daysList.reduce((s, x) => s + x.transfersIn, 0) * 100) / 100,
        transfersOut: Math.round(daysList.reduce((s, x) => s + x.transfersOut, 0) * 100) / 100,
        donationsAmount: Math.round(daysList.reduce((s, x) => s + x.donationsAmount, 0) * 100) / 100,
        newCitizens: joins14d,
      },
      recentEvents,
      eventsCount: events.length,
    };

    // ============ 5) IMMIGRATION / CITIZEN FLOW ============
    const activeRatio = iraq.currentPopulation ? Math.round((activePop / iraq.currentPopulation) * 1000) / 10 : 0;
    const pastaPopCompare = compactCountries
      .filter((c) => c.isIraq || c.isPasta)
      .sort((a, b) => b.activePop - a.activePop)
      .slice(0, 12)
      .map((c) => ({
        _id: c._id,
        name: c.name,
        code: c.code,
        isIraq: c.isIraq,
        population: c.population,
        activePop: c.activePop,
        activeRatio: c.population ? Math.round((c.activePop / c.population) * 100) : 0,
        activePopRank: c.activePopRank,
      }));
    const migration = {
      sourceNote: "البيانات الحية مبنية على حسابات المواطنين الجدد (user.getUsersByCountry) ومقارنة السكان النشطين وأحداث الدبلوماسية (لا يوفّر الـ API العام سجل هجرة فردي مباشر).",
      totalPopulation: Number(iraq.currentPopulation || 0),
      activePopulation: activePop,
      inactivePopulation: Math.max(0, Number(iraq.currentPopulation || 0) - activePop),
      activeRatio,
      activePopRank: iraq.rankings?.countryActivePopulation?.rank ?? null,
      joins24h,
      joins7d,
      joins14d,
      sampledJoinRows: recentJoinRows.length,
      dailyArrivals: history14d.days.map((d) => ({ date: d.date, label: d.label, count: d.newCitizens })),
      unrestBar: Number(iraq.unrest?.bar ?? 0),
      unrestMax: Number(iraq.unrest?.barMax ?? 0),
      pastaPopCompare,
      diplomaticChanges: {
        pactsFormed: history14d.days.reduce((s, d) => s + d.pactsFormed, 0),
        pactsBroken: history14d.days.reduce((s, d) => s + d.pactsBroken, 0),
        warsOrPeace: history14d.days.reduce((s, d) => s + d.warsOrPeace, 0),
      },
    };

    // ============ 6) WEALTH DISTRIBUTION + HALL OF FAME ============
    // Combine snapshot players (for Iraq) + live roster profiles (for all proxy states & cached full profiles)
    const playerPool = new Map<string, AnyObj>();
    for (const p of localSnap?.players || []) {
      if (!p?._id) continue;
      playerPool.set(p._id, {
        _id: p._id,
        username: p.username || "—",
        avatarUrl: p.avatarUrl || null,
        isActive: Boolean(p.isActive),
        level: Number(p.level || 0),
        muId: p.mu || null,
        totalDmg: Number(p.stats?.damagesCount ?? p.rankings?.userDamages?.value ?? 0),
        weeklyDmg: Number(p.rankings?.weeklyUserDamages?.value ?? 0),
        wealth: Math.round(Number(p.rankings?.userWealth?.value ?? 0) * 100) / 100,
        bounty: Math.round(Number(p.rankings?.userBounty?.value ?? 0) * 100) / 100,
        casesOpened: Number(p.rankings?.userCasesOpened?.value ?? 0),
        dmgRank: p.rankings?.userDamages?.rank ?? null,
        wealthRank: p.rankings?.userWealth?.rank ?? null,
        levelRank: p.rankings?.userLevel?.rank ?? null,
        weeklyDmgRank: p.rankings?.weeklyUserDamages?.rank ?? null,
      });
    }

    // For proxy countries (or any country without local snapshot), batch-load lite profiles for roster + donors
    const donItemsList: AnyObj[] = Array.isArray(donationsRaw?.items) ? donationsRaw.items : [];
    const rosterIds = recentJoinRows.map((u: AnyObj) => u?._id).filter(Boolean);
    const donIds = donItemsList.map((d: AnyObj) => d?.userId).filter(Boolean);
    if (!playerPool.size && (rosterIds.length || donIds.length)) {
      const liteNeeded = [...new Set([...rosterIds.slice(0, 300), ...donIds.slice(0, 100)])];
      const liteMap = await fetchLiteUsersBatched(liteNeeded, headers, force);
      for (const [id, u] of liteMap.entries()) {
        if (!u?._id) continue;
        playerPool.set(id, {
          _id: u._id,
          username: u.username || "—",
          avatarUrl: u.avatarUrl || null,
          isActive: Boolean(u.isActive),
          level: Number(u?.leveling?.level ?? u.level ?? 0),
          muId: u.mu || null,
          totalDmg: Number(u?.stats?.damagesCount ?? u?.rankings?.userDamages?.value ?? 0),
          weeklyDmg: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
          wealth: Math.round(Number(u?.rankings?.userWealth?.value ?? 0) * 100) / 100,
          bounty: Math.round(Number(u?.rankings?.userBounty?.value ?? 0) * 100) / 100,
          casesOpened: Number(u?.rankings?.userCasesOpened?.value ?? 0),
          dmgRank: u?.rankings?.userDamages?.rank ?? null,
          wealthRank: u?.rankings?.userWealth?.rank ?? null,
          levelRank: u?.rankings?.userLevel?.rank ?? null,
          weeklyDmgRank: u?.rankings?.weeklyUserDamages?.rank ?? null,
        });
      }
    }

    // Upgrade with fresher cached full user objects when present
    for (const id of [...playerPool.keys()]) {
      const live = cacheGet<AnyObj>(`fulluser:${id}`);
      if (!live?._id) continue;
      playerPool.set(id, {
        _id: live._id,
        username: live.username || "—",
        avatarUrl: live.avatarUrl || null,
        isActive: Boolean(live.isActive),
        level: Number(live?.leveling?.level ?? live.level ?? 0),
        muId: live.mu || null,
        totalDmg: Number(live?.stats?.damagesCount ?? live?.rankings?.userDamages?.value ?? 0),
        weeklyDmg: Number(live?.rankings?.weeklyUserDamages?.value ?? 0),
        wealth: Math.round(Number(live?.rankings?.userWealth?.value ?? 0) * 100) / 100,
        bounty: Math.round(Number(live?.rankings?.userBounty?.value ?? 0) * 100) / 100,
        casesOpened: Number(live?.rankings?.userCasesOpened?.value ?? 0),
        dmgRank: live?.rankings?.userDamages?.rank ?? null,
        wealthRank: live?.rankings?.userWealth?.rank ?? null,
        levelRank: live?.rankings?.userLevel?.rank ?? null,
        weeklyDmgRank: live?.rankings?.weeklyUserDamages?.rank ?? null,
      });
    }

    // Always enrich a throttled batch of top country players (cached 15 min) so Hall of Fame casesOpened works directly
    const casesMissing = [...playerPool.values()].filter((p) => p.casesOpened > 0).length < 5;
    if (casesMissing && playerPool.size > 0) {
      const topIds = [...playerPool.values()]
        .sort((a, b) => (b.totalDmg || 0) - (a.totalDmg || 0))
        .slice(0, hasKey ? 24 : 14)
        .map((p) => p._id);
      await mapLimit(topIds, hasKey ? 6 : 4, async (id) => {
        if (cacheGet(`fulluser:${id}`)) return;
        const u = await trpcGet("user.getUserById", { userId: id }, headers);
        if (u?._id && u.country === targetId) {
          cacheSet(`fulluser:${id}`, u, 15 * 60 * 1000);
          playerPool.set(id, {
            _id: u._id,
            username: u.username || "—",
            avatarUrl: u.avatarUrl || null,
            isActive: Boolean(u.isActive),
            level: Number(u?.leveling?.level ?? u.level ?? 0),
            muId: u.mu || null,
            totalDmg: Number(u?.stats?.damagesCount ?? u?.rankings?.userDamages?.value ?? 0),
            weeklyDmg: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
            wealth: Math.round(Number(u?.rankings?.userWealth?.value ?? 0) * 100) / 100,
            bounty: Math.round(Number(u?.rankings?.userBounty?.value ?? 0) * 100) / 100,
            casesOpened: Number(u?.rankings?.userCasesOpened?.value ?? 0),
            dmgRank: u?.rankings?.userDamages?.rank ?? null,
            wealthRank: u?.rankings?.userWealth?.rank ?? null,
            levelRank: u?.rankings?.userLevel?.rank ?? null,
            weeklyDmgRank: u?.rankings?.weeklyUserDamages?.rank ?? null,
          });
        }
      });
    }

    const playersArr = [...playerPool.values()];
    const wealthVals = playersArr.map((p) => p.wealth).filter((v) => v > 0).sort((a, b) => a - b);
    const totalWealth = wealthVals.reduce((s, v) => s + v, 0);
    const meanWealth = wealthVals.length ? totalWealth / wealthVals.length : 0;
    const medianWealth = wealthVals.length
      ? wealthVals.length % 2
        ? wealthVals[(wealthVals.length - 1) / 2]
        : (wealthVals[wealthVals.length / 2 - 1] + wealthVals[wealthVals.length / 2]) / 2
      : 0;
    const top10Count = Math.max(1, Math.ceil(wealthVals.length * 0.1));
    const top10Sum = wealthVals.slice(-top10Count).reduce((s, v) => s + v, 0);
    const top10SharePct = totalWealth > 0 ? Math.round((top10Sum / totalWealth) * 1000) / 10 : 0;

    const bracketDefs = [
      { id: "lt2k", label: "أقل من 2K", min: 0, max: 2000 },
      { id: "2k_10k", label: "2K – 10K", min: 2000, max: 10000 },
      { id: "10k_50k", label: "10K – 50K", min: 10000, max: 50000 },
      { id: "50k_200k", label: "50K – 200K", min: 50000, max: 200000 },
      { id: "200k_1m", label: "200K – 1M", min: 200000, max: 1000000 },
      { id: "1m_plus", label: "أكثر من 1M", min: 1000000, max: Infinity },
    ];
    const brackets = bracketDefs.map((br) => {
      const matched = playersArr.filter((p) => p.wealth >= br.min && p.wealth < br.max).sort((a, b) => b.wealth - a.wealth);
      const sum = matched.reduce((s, p) => s + p.wealth, 0);
      return {
        id: br.id,
        label: br.label,
        count: matched.length,
        pct: playersArr.length ? Math.round((matched.length / playersArr.length) * 1000) / 10 : 0,
        wealthSum: Math.round(sum * 100) / 100,
        samplePlayers: matched.slice(0, 8).map((p) => ({ _id: p._id, username: p.username, avatarUrl: p.avatarUrl, wealth: p.wealth, level: p.level })),
      };
    });

    const wealth = {
      sampledCount: playersArr.length,
      totalWealth: Math.round(totalWealth * 100) / 100,
      countryWealthTotal: Math.round(Number(iraq.rankings?.countryWealth?.value ?? 0) * 100) / 100,
      meanWealth: Math.round(meanWealth * 100) / 100,
      medianWealth: Math.round(medianWealth * 100) / 100,
      gini: computeGini(wealthVals),
      top10SharePct,
      richest: [...playersArr].sort((a, b) => b.wealth - a.wealth).slice(0, 10),
      brackets,
    };

    // Merge live donation aggregation with snapshot donors when available
    const aggLiveDon = new Map<string, number>();
    for (const d of donItems) {
      if (d?.userId) aggLiveDon.set(d.userId, Math.max(aggLiveDon.get(d.userId) || 0, Number(d.amount || 0)));
    }
    const donorsList = localSnap?.donors?.length
      ? localSnap.donors.map((d: AnyObj) => ({
          _id: d.userId || d._id,
          username: d.username || "—",
          avatarUrl: d.avatarUrl || null,
          isActive: Boolean(d.isActive),
          level: Number(d.level || 0),
          value: Math.round(Number(d.amount || 0) * 100) / 100,
          totalDmg: Number(d.totalDmg || 0),
          weeklyDmg: Number(d.weeklyDmg || 0),
        }))
      : [...aggLiveDon.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 60)
          .map(([uid, amt]) => {
            const p = playerPool.get(uid);
            return {
              _id: uid,
              username: p?.username || "متبرع",
              avatarUrl: p?.avatarUrl || null,
              isActive: Boolean(p?.isActive),
              level: Number(p?.level || 0),
              value: Math.round(amt * 100) / 100,
              totalDmg: Number(p?.totalDmg || 0),
              weeklyDmg: Number(p?.weeklyDmg || 0),
            };
          });

    const hallOfFame = {
      totalDmg: [...playersArr].sort((a, b) => b.totalDmg - a.totalDmg).slice(0, 12).map((p) => ({ ...p, value: p.totalDmg })),
      weeklyDmg: [...playersArr].sort((a, b) => b.weeklyDmg - a.weeklyDmg).slice(0, 12).map((p) => ({ ...p, value: p.weeklyDmg })),
      wealth: [...playersArr].sort((a, b) => b.wealth - a.wealth).slice(0, 12).map((p) => ({ ...p, value: p.wealth })),
      level: [...playersArr].sort((a, b) => b.level - a.level || b.totalDmg - a.totalDmg).slice(0, 12).map((p) => ({ ...p, value: p.level })),
      bounty: [...playersArr].sort((a, b) => b.bounty - a.bounty).slice(0, 12).map((p) => ({ ...p, value: p.bounty })),
      casesOpened: [...playersArr].filter((p) => p.casesOpened > 0).sort((a, b) => b.casesOpened - a.casesOpened).slice(0, 12).map((p) => ({ ...p, value: p.casesOpened })),
      donors: donorsList.slice(0, 12),
    };

    // ============ 7) IRAQ PARTIES (for Party vs Party) ============
    const iraqParties = (Array.isArray(iraqPartiesRaw?.items) ? iraqPartiesRaw.items : [])
      .map((p: AnyObj) => ({
        _id: p._id,
        name: p.name || "حزب",
        avatarUrl: p.avatarUrl || null,
        memberCount: Array.isArray(p.members) ? p.members.length : Number(p.memberCount || 0),
        councilCount: Array.isArray(p.councilMembers) ? p.councilMembers.length : 0,
        congressListCount: Array.isArray(p.congressList) ? p.congressList.length : 0,
        isRuling: Boolean(iraq.rulingParty && iraq.rulingParty === p._id),
      }))
      .sort((a: AnyObj, b: AnyObj) => (b.isRuling ? 1 : 0) - (a.isRuling ? 1 : 0) || b.memberCount - a.memberCount);

    // ============ 8) DONATIONS vs WEEKLY DAMAGE CORRELATION ============
    const ddMap = new Map<string, AnyObj>();
    const addDonorTotal = (uid: string, amt: number, meta?: AnyObj) => {
      if (!uid) return;
      const cur = ddMap.get(uid) || {
        _id: uid,
        username: meta?.username || "—",
        avatarUrl: meta?.avatarUrl || null,
        level: Number(meta?.level || 0),
        isActive: Boolean(meta?.isActive),
        donation: 0,
        weeklyDmg: Number(meta?.weeklyDmg || 0),
        totalDmg: Number(meta?.totalDmg || 0),
      };
      cur.donation = Math.max(cur.donation, amt);
      if (meta?.username && cur.username === "—") cur.username = meta.username;
      if (meta?.avatarUrl && !cur.avatarUrl) cur.avatarUrl = meta.avatarUrl;
      if (meta?.level && !cur.level) cur.level = Number(meta.level);
      if (meta?.weeklyDmg && meta.weeklyDmg > cur.weeklyDmg) cur.weeklyDmg = Number(meta.weeklyDmg);
      if (meta?.totalDmg && meta.totalDmg > cur.totalDmg) cur.totalDmg = Number(meta.totalDmg);
      ddMap.set(uid, cur);
    };

    for (const p of playersArr) {
      if (!p?._id) continue;
      ddMap.set(p._id, {
        _id: p._id,
        username: p.username || "—",
        avatarUrl: p.avatarUrl || null,
        level: Number(p.level || 0),
        isActive: Boolean(p.isActive),
        donation: 0,
        weeklyDmg: Number(p.weeklyDmg || 0),
        totalDmg: Number(p.totalDmg || 0),
      });
    }
    for (const d of donorsList) {
      addDonorTotal(d._id, Number(d.value || 0), d);
    }
    // Merge live donation records (sum per user when multiple records exist)
    const liveDonTotals = new Map<string, number>();
    for (const d of donItems) {
      if (d?.userId) liveDonTotals.set(d.userId, (liveDonTotals.get(d.userId) || 0) + Number(d.amount || 0));
    }
    for (const [uid, sum] of liveDonTotals.entries()) {
      const lite = playerPool.get(uid) || cacheGet<AnyObj>(`iq:lite:${uid}`) || cacheGet<AnyObj>(`fulluser:${uid}`);
      addDonorTotal(uid, sum, lite ? {
        username: lite.username,
        avatarUrl: lite.avatarUrl,
        level: lite.level ?? lite.leveling?.level ?? 0,
        isActive: lite.isActive,
        weeklyDmg: lite.weeklyDmg ?? lite.rankings?.weeklyUserDamages?.value ?? 0,
        totalDmg: lite.totalDmg ?? lite.stats?.damagesCount ?? lite.rankings?.userDamages?.value ?? 0,
      } : undefined);
    }

    const ddAll = [...ddMap.values()]
      .filter((p) => p.username !== "—" && (p.donation > 0 || p.weeklyDmg > 0))
      .map((p) => ({
        ...p,
        donation: Math.round(p.donation * 100) / 100,
        weeklyDmg: Math.round(p.weeklyDmg),
        totalDmg: Math.round(p.totalDmg),
        donPer1mDmg: p.weeklyDmg > 0 ? Math.round((p.donation / (p.weeklyDmg / 1e6)) * 100) / 100 : null,
      }))
      .sort((a, b) => b.donation + b.weeklyDmg / 1000 - (a.donation + a.weeklyDmg / 1000));

    const donorPoints = ddAll.filter((p) => p.donation > 0);
    const dmgMedian = computeMedian(ddAll.map((p) => p.weeklyDmg));
    const donMedian = donorPoints.length ? computeMedian(donorPoints.map((p) => p.donation)) : 0;
    const ddPoints = ddAll.slice(0, 120).map((p) => {
      const hiDon = p.donation >= Math.max(1, donMedian);
      const hiDmg = p.weeklyDmg >= Math.max(1, dmgMedian);
      const quadrant = hiDon && hiDmg ? "champions" : hiDon && !hiDmg ? "patrons" : !hiDon && hiDmg ? "fighters" : "rising";
      return { ...p, quadrant };
    });
    const qCounts = { champions: 0, patrons: 0, fighters: 0, rising: 0 };
    for (const pt of ddPoints) qCounts[pt.quadrant as keyof typeof qCounts]++;

    const donorDamage = {
      count: ddPoints.length,
      donorsCount: ddPoints.filter((p) => p.donation > 0).length,
      nonDonorsCount: ddPoints.filter((p) => p.donation <= 0).length,
      pearsonAll: computePearson(ddPoints.map((p) => p.donation), ddPoints.map((p) => p.weeklyDmg)),
      pearsonDonors: computePearson(donorPoints.map((p) => p.donation), donorPoints.map((p) => p.weeklyDmg)),
      medianDonation: Math.round(donMedian * 100) / 100,
      medianWeeklyDmg: Math.round(dmgMedian),
      totalDonations: Math.round(ddPoints.reduce((s, p) => s + p.donation, 0) * 100) / 100,
      totalWeeklyDmg: Math.round(ddPoints.reduce((s, p) => s + p.weeklyDmg, 0)),
      quadrants: qCounts,
      points: ddPoints,
    };

    const payload = {
      fetchedAt,
      source: "api2.warera.io/trpc",
      country: target,
      iraqId: targetId,
      pastaName: pasta?.name || "P.A.S.T.A.",
      countries: compactCountries,
      mus: {
        iraq: iraqMus,
        others: otherMus,
      },
      parties: iraqParties,
      burn,
      pathfinder,
      heatmap,
      history14d,
      migration,
      wealth,
      hallOfFame,
      donorDamage,
    };

    cacheSet(cacheKey, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذّر تحميل بيانات المرحلة الثانية", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
