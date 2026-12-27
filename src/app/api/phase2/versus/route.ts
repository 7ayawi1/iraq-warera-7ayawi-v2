import { NextRequest } from "next/server";
import { resolveManagedCountry } from "@/lib/countries";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, mapLimit, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const CACHE_TTL_MS = 2 * 60 * 1000;
type AnyObj = Record<string, any>;

async function trpcGet(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  try {
    const res = await fetchWithTimeout(url, { headers }, 12000);
    if (!res.ok) return null;
    const json = await res.json();
    return json?.result?.data ?? null;
  } catch {
    return null;
  }
}

function isObjectId(s: string) {
  return /^[a-f0-9]{24}$/i.test(s);
}

async function resolveCountry(q: string, headers: Record<string, string>): Promise<AnyObj | null> {
  const list = cacheGet<AnyObj[]>("meta:countries:all") ?? (await trpcGet("country.getAllCountries", undefined, headers));
  if (!Array.isArray(list)) return null;
  cacheSet("meta:countries:all", list, 5 * 60 * 1000);
  const low = q.toLowerCase();
  const c =
    list.find((x) => x._id === q) ||
    list.find((x) => String(x.code || "").toLowerCase() === low) ||
    list.find((x) => String(x.name || "").toLowerCase() === low) ||
    list.find((x) => String(x.name || "").toLowerCase().includes(low));
  if (!c) return null;
  let stratCount = 0;
  for (const v of Object.values(c?.strategicResources?.resources || {})) {
    if (Array.isArray(v)) stratCount += v.length;
  }
  return {
    _id: c._id,
    kind: "country",
    name: c.name,
    code: String(c.code || "").toLowerCase(),
    subtitle: String(c.govType || "—"),
    flagUrl: `https://flagcdn.com/w80/${String(c.code || "iq").toLowerCase()}.png`,
    stats: {
      development: Math.round(Number(c.currentDevelopment || 0) * 10) / 10,
      coreDev: Math.round(Number(c.coreDevelopment || 0) * 10) / 10,
      population: Number(c.currentPopulation || 0),
      activePop: Number(c.rankings?.countryActivePopulation?.value ?? 0),
      weeklyDmg: Number(c.rankings?.weeklyCountryDamages?.value ?? 0),
      totalDmg: Number(c.rankings?.countryDamages?.value ?? 0),
      wealth: Math.round(Number(c.rankings?.countryWealth?.value ?? 0)),
      incomeTotal: Math.round(Number(c.income?.total ?? 0) * 10) / 10,
      money: Math.round(Number(c.money || 0)),
      alliesCount: Array.isArray(c.allies) ? c.allies.length : 0,
      warsCount: Array.isArray(c.warsWith) ? c.warsWith.length : 0,
      stratCount,
    },
    ranks: {
      dev: c.rankings?.countryDevelopment?.rank ?? null,
      activePop: c.rankings?.countryActivePopulation?.rank ?? null,
      weeklyDmg: c.rankings?.weeklyCountryDamages?.rank ?? null,
      totalDmg: c.rankings?.countryDamages?.rank ?? null,
      wealth: c.rankings?.countryWealth?.rank ?? null,
    },
  };
}

async function resolveMu(q: string, headers: Record<string, string>): Promise<AnyObj | null> {
  let mu: AnyObj | null = null;
  if (isObjectId(q)) {
    mu = cacheGet<AnyObj>(`mu:${q}`) ?? (await trpcGet("mu.getById", { muId: q }, headers));
    if (mu?._id) cacheSet(`mu:${q}`, mu, 5 * 60 * 1000);
  } else {
    const p1 = cacheGet<AnyObj>("meta:mu:p1") ?? (await trpcGet("mu.getManyPaginated", { limit: 100 }, headers));
    if (p1?.items?.length) cacheSet("meta:mu:p1", p1, 10 * 60 * 1000);
    const low = q.toLowerCase();
    mu =
      (p1?.items || []).find((m: AnyObj) => String(m.name || "").toLowerCase() === low) ||
      (p1?.items || []).find((m: AnyObj) => String(m.name || "").toLowerCase().includes(low)) ||
      null;
    if (mu?._id) {
      const full = await trpcGet("mu.getById", { muId: mu._id }, headers);
      if (full?._id) mu = full;
    }
  }
  if (!mu?._id) return null;

  const countries = cacheGet<AnyObj[]>("meta:countries:all") ?? [];
  const c = countries.find((x) => x._id === mu!.country);
  const dmg = Number(mu?.leveling?.monthlyDamages ?? mu?.rankings?.muDamages?.value ?? 0);
  const memberCount = Array.isArray(mu.members) ? mu.members.length : 0;
  return {
    _id: mu._id,
    kind: "mu",
    name: mu.name || "MU",
    code: String(c?.code || "").toLowerCase(),
    subtitle: c?.name || "وحدة عسكرية",
    avatarUrl: mu.avatarUrl || null,
    stats: {
      level: Number(mu?.leveling?.level ?? 1),
      memberCount,
      monthlyDamages: dmg,
      avgDmgPerMember: memberCount ? Math.round(dmg / memberCount) : 0,
      mercenaryReputation: Number(mu?.mercenaryReputation ?? 0),
      totalXp: Number(mu?.leveling?.totalXp ?? mu?.leveling?.xp ?? 0),
      hqLevel: Number(mu?.activeUpgradeLevels?.headquarters ?? mu?.upgrades?.headquarters?.level ?? 0),
      dormLevel: Number(mu?.activeUpgradeLevels?.dormitories ?? mu?.upgrades?.dormitories?.level ?? 0),
    },
    ranks: {},
  };
}

async function resolvePlayer(q: string, headers: Record<string, string>): Promise<AnyObj | null> {
  let id = isObjectId(q) ? q : "";
  if (!id) {
    const sr = await trpcGet("search.searchAnything", { searchText: q }, headers);
    const uids: string[] = sr?.userIds || [];
    if (uids.length) id = uids[0];
  }
  if (!id) return null;

  let u = cacheGet<AnyObj>(`fulluser:${id}`);
  if (!u?._id) {
    u = await trpcGet("user.getUserById", { userId: id }, headers);
    if (u?._id) cacheSet(`fulluser:${id}`, u, 5 * 60 * 1000);
  }
  if (!u?._id) return null;

  const countries = cacheGet<AnyObj[]>("meta:countries:all") ?? [];
  const c = countries.find((x) => x._id === u!.country);
  const s = u.skills || {};
  return {
    _id: u._id,
    kind: "player",
    name: u.username || "—",
    code: String(c?.code || "").toLowerCase(),
    subtitle: c?.name || "لاعب",
    avatarUrl: u.avatarUrl || null,
    isActive: Boolean(u.isActive),
    stats: {
      level: Number(u?.leveling?.level ?? u.level ?? 0),
      totalDmg: Number(u?.stats?.damagesCount ?? u?.rankings?.userDamages?.value ?? 0),
      weeklyDmg: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
      wealth: Math.round(Number(u?.rankings?.userWealth?.value ?? 0) * 100) / 100,
      bounty: Math.round(Number(u?.rankings?.userBounty?.value ?? 0) * 100) / 100,
      casesOpened: Number(u?.rankings?.userCasesOpened?.value ?? 0),
      attack: Number(s.attack?.total ?? s.attack?.value ?? 0),
      critChance: Number(s.criticalChance?.total ?? s.criticalChance?.value ?? 0),
      critDamage: Number(s.criticalDamages?.total ?? s.criticalDamages?.value ?? 0),
      armor: Number(s.armor?.total ?? s.armor?.value ?? 0),
      dodge: Number(s.dodge?.total ?? s.dodge?.value ?? 0),
      lootChance: Number(s.lootChance?.total ?? s.lootChance?.value ?? 0),
      health: Number(s.health?.total ?? s.health?.value ?? 0),
      militaryRank: Number(u.militaryRank ?? 0),
    },
    ranks: {
      totalDmg: u?.rankings?.userDamages?.rank ?? null,
      weeklyDmg: u?.rankings?.weeklyUserDamages?.rank ?? null,
      wealth: u?.rankings?.userWealth?.rank ?? null,
      level: u?.rankings?.userLevel?.rank ?? null,
    },
  };
}

async function resolveParty(q: string, headers: Record<string, string>, countryId: string): Promise<AnyObj | null> {
  const [countries, iraqPartiesResp, iraqGov] = await Promise.all([
    cacheGet<AnyObj[]>("meta:countries:all") ?? trpcGet("country.getAllCountries", undefined, headers),
    cacheGet<AnyObj>(`meta:${countryId}:parties`) ?? trpcGet("party.getManyPaginated", { countryId, limit: 50 }, headers),
    cacheGet<AnyObj>(`meta:${countryId}:gov`) ?? trpcGet("government.getByCountryId", { countryId }, headers),
  ]);
  if (Array.isArray(countries) && countries.length) cacheSet("meta:countries:all", countries, 5 * 60 * 1000);
  if (iraqPartiesResp?.items?.length) cacheSet(`meta:${countryId}:parties`, iraqPartiesResp, 10 * 60 * 1000);
  if (iraqGov) cacheSet(`meta:${countryId}:gov`, iraqGov, 5 * 60 * 1000);

  let party: AnyObj | null = null;
  if (isObjectId(q)) {
    party = cacheGet<AnyObj>(`party:${q}`) ?? (await trpcGet("party.getById", { partyId: q }, headers));
  } else {
    const list: AnyObj[] = Array.isArray(iraqPartiesResp?.items) ? iraqPartiesResp.items : [];
    const low = q.toLowerCase();
    const hit =
      list.find((p) => String(p.name || "").toLowerCase() === low) ||
      list.find((p) => String(p.name || "").toLowerCase().includes(low)) ||
      null;
    if (hit?._id) {
      party = cacheGet<AnyObj>(`party:${hit._id}`) ?? (await trpcGet("party.getById", { partyId: hit._id }, headers)) ?? hit;
    } else {
      const sr = await trpcGet("search.searchAnything", { searchText: q }, headers);
      const pid = Array.isArray(sr?.partyIds) ? sr.partyIds[0] : null;
      if (pid) {
        party = cacheGet<AnyObj>(`party:${pid}`) ?? (await trpcGet("party.getById", { partyId: pid }, headers));
      }
    }
  }
  if (!party?._id) return null;
  cacheSet(`party:${party._id}`, party, 5 * 60 * 1000);

  const countryList = Array.isArray(countries) ? countries : [];
  const c = countryList.find((x) => x._id === party!.country);
  const memberIds: string[] = Array.isArray(party.members) ? party.members.filter((x: unknown) => typeof x === "string") : [];
  const councilIds: string[] = Array.isArray(party.councilMembers) ? party.councilMembers.filter((x: unknown) => typeof x === "string") : [];
  const congressListIds: string[] = Array.isArray(party.congressList) ? party.congressList.filter((x: unknown) => typeof x === "string") : [];
  const iraqCongressSet = new Set<string>(
    party.country === countryId && Array.isArray(iraqGov?.congressMembers) ? iraqGov.congressMembers : [],
  );
  const congressSeats = memberIds.filter((id) => iraqCongressSet.has(id)).length;
  const isRuling = Boolean(c?.rulingParty && c.rulingParty === party._id);

  // Sample up to 20 members (prioritizing leader, treasurer, council, congress list) for real strength aggregation
  const priorityIds = [
    ...(typeof party.leader === "string" ? [party.leader] : []),
    ...(typeof party.treasurer === "string" ? [party.treasurer] : []),
    ...councilIds,
    ...congressListIds,
    ...memberIds,
  ];
  const sampleIds: string[] = [];
  const seen = new Set<string>();
  for (const id of priorityIds) {
    if (seen.has(id) || !isObjectId(id)) continue;
    seen.add(id);
    sampleIds.push(id);
    if (sampleIds.length >= 20) break;
  }

  let activeMembers = 0;
  let totalLevel = 0;
  let totalDmg = 0;
  let weeklyDmg = 0;
  let totalWealth = 0;
  let sampledMembers = 0;
  let leaderName = "";

  const memberBatch = await mapLimit(sampleIds, 5, async (uid) => {
    const ck = `iq:lite:${uid}`;
    const cached = cacheGet<AnyObj>(ck);
    if (cached) return { uid, u: cached };
    const u = await trpcGet("user.getUserLite", { userId: uid }, headers);
    if (u?._id) cacheSet(ck, {
      _id: u._id,
      username: u.username,
      avatarUrl: u.avatarUrl,
      country: u.country,
      isActive: u.isActive,
      level: u.leveling?.level ?? u.level ?? 1,
      rankings: u.rankings || {},
      stats: u.stats || {},
    }, 10 * 60 * 1000);
    return { uid, u };
  });

  for (const { uid, u } of memberBatch) {
    if (!u?._id) continue;
    sampledMembers++;
    if (uid === party.leader) leaderName = u.username || "";
    if (u.isActive) activeMembers++;
    totalLevel += Number(u.level ?? u.leveling?.level ?? 0);
    totalDmg += Number(u.stats?.damagesCount ?? u.rankings?.userDamages?.value ?? 0);
    weeklyDmg += Number(u.rankings?.weeklyUserDamages?.value ?? 0);
    totalWealth += Number(u.rankings?.userWealth?.value ?? 0);
  }

  const createdTs = party.createdAt ? new Date(party.createdAt).getTime() : 0;
  const ageDays = createdTs ? Math.max(0, Math.floor((Date.now() - createdTs) / 86400000)) : 0;
  const subParts = [
    isRuling ? "الحزب الحاكم" : (c?.name || "حزب سياسي"),
    leaderName ? `القائد: ${leaderName}` : null,
    sampledMembers < memberIds.length ? `عيّنة: ${sampledMembers}/${memberIds.length}` : null,
  ].filter(Boolean);

  return {
    _id: party._id,
    kind: "party",
    name: party.name || "حزب",
    code: String(c?.code || "iq").toLowerCase(),
    subtitle: subParts.join(" · "),
    avatarUrl: party.avatarUrl || null,
    isRuling,
    sampledMembers,
    totalMembersRaw: memberIds.length,
    leaderName: leaderName || null,
    stats: {
      memberCount: memberIds.length,
      congressSeats,
      congressListCount: congressListIds.length,
      councilCount: councilIds.length,
      activeMembers,
      avgLevel: sampledMembers ? Math.round((totalLevel / sampledMembers) * 10) / 10 : 0,
      weeklyDmg: Math.round(weeklyDmg),
      totalDmg: Math.round(totalDmg),
      totalWealth: Math.round(totalWealth),
      ageDays,
    },
    ranks: {},
  };
}

export async function GET(req: NextRequest) {
  const mode = (req.nextUrl.searchParams.get("mode") || "country").toLowerCase();
  const target = resolveManagedCountry(
    req.nextUrl.searchParams.get("country") || req.nextUrl.searchParams.get("countryId"),
  );
  const aQ = (req.nextUrl.searchParams.get("a") || "").trim();
  const bQ = (req.nextUrl.searchParams.get("b") || "").trim();
  if (!aQ || !bQ) {
    return Response.json({ error: "يرجى اختيار الطرف الأول والطرف الثاني للمقارنة." }, { status: 400 });
  }
  if (!["country", "mu", "player", "party"].includes(mode)) {
    return Response.json({ error: "Invalid mode" }, { status: 400 });
  }

  const ck = `versus:${mode}:${target.id}:${aQ.toLowerCase()}:${bQ.toLowerCase()}`;
  const cached = cacheGet<AnyObj>(ck);
  if (cached) return Response.json({ ...cached, cacheStatus: "HIT" });

  const headers = upstreamHeaders(pickKey(req));
  const [a, b] =
    mode === "country"
      ? await Promise.all([resolveCountry(aQ, headers), resolveCountry(bQ, headers)])
      : mode === "mu"
        ? await Promise.all([resolveMu(aQ, headers), resolveMu(bQ, headers)])
        : mode === "party"
          ? await Promise.all([resolveParty(aQ, headers, target.id), resolveParty(bQ, headers, target.id)])
          : await Promise.all([resolvePlayer(aQ, headers), resolvePlayer(bQ, headers)]);
  if (!a || !b) {
    return Response.json(
      { error: !a && !b ? "تعذّر العثور على الطرفين." : !a ? `لم يتم العثور على الطرف الأول (${aQ}).` : `لم يتم العثور على الطرف الثاني (${bQ}).` },
      { status: 404 },
    );
  }

  const payload = { mode, a, b, fetchedAt: Date.now() };
  cacheSet(ck, payload, CACHE_TTL_MS);
  return Response.json({ ...payload, cacheStatus: "MISS" });
}
