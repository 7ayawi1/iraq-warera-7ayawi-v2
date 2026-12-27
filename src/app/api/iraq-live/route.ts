import { NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, pickKey, trpcBatch, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const IRAQ_ID = "683ddd2c24b5a2e114af15c3";
const CACHE_KEY = "iraq:live:bundle:v3";
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min Gateway-style TTL cache
const MAX_PLAYERS = 5000;
const PAGE_SIZE = 100; // upstream maximum for user.getUsersByCountry

type AnyObj = Record<string, any>;

/** Walks every page of user.getUsersByCountry so the roster covers all Iraqi citizens, not just the first page. */
async function fetchAllCountryUserIds(headers: Record<string, string>): Promise<AnyObj[]> {
  const cached = cacheGet<AnyObj[]>("iq:roster:ids");
  if (cached) return cached;
  const all: AnyObj[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < Math.ceil(MAX_PLAYERS / PAGE_SIZE); page++) {
    const inp: AnyObj = { countryId: IRAQ_ID, limit: PAGE_SIZE };
    if (cursor) inp.cursor = cursor;
    const data = await trpcCall("user.getUsersByCountry", inp, headers);
    const items: AnyObj[] = data?.items || [];
    all.push(...items);
    cursor = data?.nextCursor;
    if (!cursor || items.length < PAGE_SIZE) break;
  }
  if (all.length) cacheSet("iq:roster:ids", all, 15 * 60 * 1000);
  return all;
}

async function trpcCall(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetchWithTimeout(url, { headers }, 12000);
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 600 * (i + 1)));
        continue;
      }
      if (!res.ok) return null;
      const json = await res.json();
      return json?.result?.data ?? null;
    } catch {
      if (i === 1) return null;
    }
  }
  return null;
}

function shrinkCountry(c: AnyObj | null | undefined) {
  if (!c) return null;
  return {
    _id: c._id,
    name: c.name,
    code: c.code,
    money: Math.round((c.money || 0) * 100) / 100,
    taxes: c.taxes || {},
    govType: c.govType,
    currentPopulation: c.currentPopulation || 0,
    currentDevelopment: Math.round((c.currentDevelopment || 0) * 100) / 100,
    coreDevelopment: Math.round((c.coreDevelopment || 0) * 100) / 100,
    averageDevelopment: Math.round((c.averageDevelopment || 0) * 100) / 100,
    income: c.income || {},
    rankings: c.rankings || {},
    strategicResources: c.strategicResources || {},
    allianceId: c.allianceId,
    discordUrl: c.discordUrl,
    unrest: c.unrest,
  };
}

async function readSnapshotFallback(): Promise<AnyObj | null> {
  try {
    const filePath = path.join(process.cwd(), "public", "data", "iraq-live.json");
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function buildLiveBundle(headers: Record<string, string>) {
  const [countries, alliancesResp, gov, donResp, partiesResp, usersResp, battlesResp, regsObj] = await Promise.all([
    trpcCall("country.getAllCountries", undefined, headers),
    trpcCall("alliance.getManyPaginated", { limit: 50 }, headers),
    trpcCall("government.getByCountryId", { countryId: IRAQ_ID }, headers),
    trpcCall("donation.getManyPaginated", { countryId: IRAQ_ID, limit: 50 }, headers),
    trpcCall("party.getManyPaginated", { countryId: IRAQ_ID, limit: 20 }, headers),
    fetchAllCountryUserIds(headers),
    trpcCall("battle.getBattles", { isActive: true, limit: 100 }, headers),
    trpcCall("region.getRegionsObject", undefined, headers),
  ]);

  if (!Array.isArray(countries) || !countries.length) return null;

  const byId = new Map<string, AnyObj>();
  for (const c of countries) byId.set(c._id, c);
  const iraq = byId.get(IRAQ_ID) || countries.find((c: AnyObj) => c.code === "iq");
  if (!iraq) return null;

  const allAlliances: AnyObj[] = alliancesResp?.items || [];
  const pasta = allAlliances.find((a) => a._id === iraq.allianceId) || null;
  const allianceMembers: AnyObj[] = [];
  if (pasta?.memberCountries) {
    for (const m of pasta.memberCountries) {
      const mc = byId.get(m.country);
      if (mc) {
        allianceMembers.push({
          ...shrinkCountry(mc),
          allianceCoreDev: m.coreDevelopment,
          allianceAvgDev: m.averageDevelopment,
          suspended: Boolean(m.suspended),
        });
      }
    }
  }

  const allies = (iraq.allies || []).map((id: string) => shrinkCountry(byId.get(id))).filter(Boolean);
  const defensivePacts = (iraq.defensivePacts || []).map((id: string) => shrinkCountry(byId.get(id))).filter(Boolean);
  const warsWith = (iraq.warsWith || []).map((id: string) => shrinkCountry(byId.get(id))).filter(Boolean);

  const donRaw: AnyObj[] = [...(donResp?.items || [])].sort((a, b) => (b.amount || 0) - (a.amount || 0)).slice(0, 40);
  const partiesRaw: AnyObj[] = partiesResp?.items || [];
  const usersRaw: AnyObj[] = usersResp;

  const uidSet = new Set<string>();
  for (const id of [gov?.president, gov?.vicePresident]) if (typeof id === "string") uidSet.add(id);
  for (const m of gov?.ministers || []) if (typeof m?.user === "string") uidSet.add(m.user);
  for (const cid of gov?.congressMembers || []) if (typeof cid === "string") uidSet.add(cid);
  for (const d of donRaw) if (typeof d?.userId === "string") uidSet.add(d.userId);
  for (const p of partiesRaw) if (typeof p?.leader === "string") uidSet.add(p.leader);
  for (const u of usersRaw) if (typeof u?._id === "string") uidSet.add(u._id);

  const uids = [...uidSet].filter((x) => /^[a-f0-9]{24}$/i.test(x)).slice(0, MAX_PLAYERS + 200);
  const usersMap = new Map<string, AnyObj>();

  const missing: string[] = [];
  for (const uid of uids) {
    const cached = cacheGet<AnyObj>(`iq:lite:${uid}`);
    if (cached) usersMap.set(uid, cached);
    else missing.push(uid);
  }

  const fetched = await trpcBatch(
    "user.getUserLite",
    missing.map((userId) => ({ userId })),
    headers,
  );
  missing.forEach((uid, i) => {
    const d = fetched[i] as AnyObj | null;
    if (d && typeof d === "object") {
      const compact: AnyObj = {
        _id: d._id,
        username: d.username,
        avatarUrl: d.avatarUrl,
        country: d.country,
        isActive: d.isActive,
        militaryRank: d.militaryRank,
        level: d.leveling?.level ?? 1,
        xp: d.leveling?.totalXp ?? 0,
        lastSeen: d.dates?.lastConnectionAt,
        createdAt: d.createdAt,
        mu: d.mu,
        party: d.party,
        stats: d.stats || {},
        rankings: {
          userDamages: d.rankings?.userDamages,
          weeklyUserDamages: d.rankings?.weeklyUserDamages,
          userWealth: d.rankings?.userWealth,
          userLevel: d.rankings?.userLevel,
          userBounty: d.rankings?.userBounty,
        },
      };
      usersMap.set(uid, compact);
      cacheSet(`iq:lite:${uid}`, compact, 10 * 60 * 1000);
    }
  });

  const pastaIds = new Set<string>([...allianceMembers.map((m) => m._id), iraq._id]);
  const battles = (battlesResp?.items || [])
    .filter((b: AnyObj) => pastaIds.has(b?.attacker?.country) || pastaIds.has(b?.defender?.country))
    .slice(0, 20)
    .map((b: AnyObj) => {
      const ac = byId.get(b?.attacker?.country) || {};
      const dc = byId.get(b?.defender?.country) || {};
      return {
        _id: b._id,
        type: b.type,
        isIraq: b?.attacker?.country === iraq._id || b?.defender?.country === iraq._id,
        attacker: {
          code: ac.code,
          name: ac.name,
          damages: b?.attacker?.damages || 0,
          wonRoundsCount: b?.attacker?.wonRoundsCount || 0,
          hitCount: b?.attacker?.hitCount || 0,
        },
        defender: {
          code: dc.code,
          name: dc.name,
          damages: b?.defender?.damages || 0,
          wonRoundsCount: b?.defender?.wonRoundsCount || 0,
          hitCount: b?.defender?.hitCount || 0,
        },
      };
    });

  const regions = Object.values(regsObj || {})
    .filter((r: any) => r?.country === iraq._id)
    .map((r: any) => ({
      _id: r._id,
      name: r.name,
      code: r.code,
      development: r.development,
      isCapital: Boolean(r.isCapital),
      deposit: r.deposit ?? null,
      neighborsCount: Array.isArray(r.neighbors) ? r.neighbors.length : 0,
    }));

  const donors = donRaw.map((d) => {
    const u = usersMap.get(d.userId) || {};
    return {
      _id: d._id,
      userId: d.userId,
      username: u.username || `Player_${String(d.userId || "").slice(-4)}`,
      avatarUrl: u.avatarUrl || null,
      level: u.level || 1,
      isActive: Boolean(u.isActive),
      countryCode: byId.get(u.country)?.code || "iq",
      amount: Math.round((d.amount || 0) * 100) / 100,
      updatedAt: d.updatedAt,
      createdAt: d.createdAt,
      weeklyDmg: u.rankings?.weeklyUserDamages?.value || 0,
      totalDmg: u.rankings?.userDamages?.value || 0,
    };
  });

  const players = [...usersMap.values()]
    .filter((u) => u.country === iraq._id)
    .sort((a, b) => (b.rankings?.weeklyUserDamages?.value || 0) - (a.rankings?.weeklyUserDamages?.value || 0));

  return {
    fetchedAt: Date.now(),
    source: "api2.warera.io/trpc (live)",
    developer: "7ayawi",
    siteName: "موقع العراق — WarEra",
    iraq: shrinkCountry(iraq),
    alliance: {
      _id: pasta?._id || null,
      name: pasta?.name || "P.A.S.T.A.",
      scheme: pasta?.scheme || "amber",
      leader: pasta?.leader ? usersMap.get(pasta.leader) || null : null,
      memberCount: allianceMembers.length,
      members: allianceMembers.sort((a, b) => (b.currentDevelopment || 0) - (a.currentDevelopment || 0)),
    },
    allies: allies.sort((a: AnyObj, b: AnyObj) => (b.currentDevelopment || 0) - (a.currentDevelopment || 0)),
    defensivePacts: defensivePacts.sort((a: AnyObj, b: AnyObj) => (b.currentDevelopment || 0) - (a.currentDevelopment || 0)),
    warsWith: warsWith.sort((a: AnyObj, b: AnyObj) => (b.currentDevelopment || 0) - (a.currentDevelopment || 0)),
    government: {
      president: gov?.president ? usersMap.get(gov.president) || null : null,
      vicePresident: gov?.vicePresident ? usersMap.get(gov.vicePresident) || null : null,
      ministers: (gov?.ministers || []).map((m: AnyObj) => ({ ...m, profile: usersMap.get(m.user) || null })),
      congressMembers: (gov?.congressMembers || []).map((id: string) => usersMap.get(id)).filter(Boolean),
    },
    donors,
    players,
    parties: partiesRaw.map((p) => ({
      _id: p._id,
      name: p.name,
      leader: p.leader ? usersMap.get(p.leader) || null : null,
      memberCount: p.memberCount ?? (Array.isArray(p.members) ? p.members.length : 0),
      isRuling: p._id === iraq.rulingParty,
      color: p.color,
    })),
    regions,
    battles,
    stats: {
      totalDonatedTop40: Math.round(donors.reduce((s, d) => s + (d.amount || 0), 0) * 100) / 100,
      donorsWithAvatars: donors.filter((d) => d.avatarUrl).length,
      playersWithAvatars: players.filter((p) => p.avatarUrl).length,
      allianceTotalDev: Math.round(allianceMembers.reduce((s, m) => s + (m.currentDevelopment || 0), 0) * 100) / 100,
      allianceTotalPop: allianceMembers.reduce((s, m) => s + (m.currentPopulation || 0), 0),
    },
  };
}

export async function GET(req: NextRequest) {
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

  if (!forceRefresh) {
    const cached = cacheGet<AnyObj>(CACHE_KEY);
    if (cached) {
      return Response.json({ ...cached, cacheStatus: "HIT" }, { headers: { "Cache-Control": "public, max-age=60" } });
    }
  }

  try {
    const live = await buildLiveBundle(upstreamHeaders(pickKey(req)));
    if (live) {
      cacheSet(CACHE_KEY, live, CACHE_TTL_MS);
      return Response.json({ ...live, cacheStatus: forceRefresh ? "REFRESHED" : "MISS" }, { headers: { "Cache-Control": "no-store" } });
    }
  } catch {
    /* fall through to bundled snapshot */
  }

  const fallback = await readSnapshotFallback();
  if (fallback) {
    return Response.json(
      { ...fallback, cacheStatus: "SNAPSHOT_FALLBACK" },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return Response.json({ error: "تعذر جلب بيانات العراق حالياً" }, { status: 502 });
}
