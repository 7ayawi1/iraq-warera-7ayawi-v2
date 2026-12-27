import { NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheGet, cacheSet, pickKey, upstreamHeaders } from "@/lib/warera";
import {
  IRAQ_ID,
  fetchAllIraqDonations,
  fetchAllIraqUserIds,
  fetchLiteUsersBatched,
  trpcGetFast,
} from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_KEY = "iraq:live:bundle:v4";
const CACHE_TTL_MS = 5 * 60 * 1000;

type AnyObj = Record<string, any>;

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

async function buildLiveBundle(headers: Record<string, string>, force: boolean) {
  const [countries, alliancesResp, gov, donAllResp, partiesResp, usersRaw, battlesResp, regsObj] = await Promise.all([
    cacheGet<AnyObj[]>("meta:countries") ?? trpcGetFast("country.getAllCountries", undefined, headers),
    cacheGet<AnyObj>("meta:alliances") ?? trpcGetFast("alliance.getManyPaginated", { limit: 50 }, headers),
    trpcGetFast("government.getByCountryId", { countryId: IRAQ_ID }, headers),
    fetchAllIraqDonations(headers, force),
    trpcGetFast("party.getManyPaginated", { countryId: IRAQ_ID, limit: 50 }, headers),
    fetchAllIraqUserIds(headers, force),
    trpcGetFast("battle.getBattles", { isActive: true, limit: 100 }, headers),
    cacheGet<AnyObj>("meta:regions") ?? trpcGetFast("region.getRegionsObject", undefined, headers),
  ]);

  if (!Array.isArray(countries) || !countries.length) return null;
  cacheSet("meta:countries", countries, 15 * 60 * 1000);
  if (alliancesResp?.items?.length) cacheSet("meta:alliances", alliancesResp, 15 * 60 * 1000);
  if (regsObj && typeof regsObj === "object") cacheSet("meta:regions", regsObj, 30 * 60 * 1000);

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

  // Aggregate ALL Iraq donations without any 40 cap
  const donorAgg = new Map<string, AnyObj>();
  for (const d of donAllResp.items) {
    const uid = d?.userId;
    if (typeof uid !== "string" || !uid) continue;
    const prev = donorAgg.get(uid);
    const amt = Number(d.amount || 0);
    if (!prev) {
      donorAgg.set(uid, {
        _id: d._id,
        userId: uid,
        amount: amt,
        updatedAt: d.updatedAt || d.createdAt || null,
        createdAt: d.createdAt || null,
      });
    } else {
      prev.amount = Math.max(prev.amount, amt);
      if (d.updatedAt && (!prev.updatedAt || d.updatedAt > prev.updatedAt)) prev.updatedAt = d.updatedAt;
      if (d.createdAt && (!prev.createdAt || d.createdAt < prev.createdAt)) prev.createdAt = d.createdAt;
    }
  }
  const donRaw: AnyObj[] = [...donorAgg.values()].sort((a, b) => (b.amount || 0) - (a.amount || 0));
  const partiesRaw: AnyObj[] = partiesResp?.items || [];

  const uidSet = new Set<string>();
  for (const id of [gov?.president, gov?.vicePresident]) if (typeof id === "string") uidSet.add(id);
  for (const m of gov?.ministers || []) if (typeof m?.user === "string") uidSet.add(m.user);
  for (const cid of gov?.congressMembers || []) if (typeof cid === "string") uidSet.add(cid);
  for (const d of donRaw) if (typeof d?.userId === "string") uidSet.add(d.userId);
  for (const p of partiesRaw) if (typeof p?.leader === "string") uidSet.add(p.leader);
  for (const u of usersRaw) if (typeof u?._id === "string") uidSet.add(u._id);

  const usersMap = await fetchLiteUsersBatched([...uidSet], headers, force);

  const pastaIds = new Set<string>([...allianceMembers.map((m) => m._id), iraq._id]);
  const battles = (battlesResp?.items || [])
    .filter((b: AnyObj) => pastaIds.has(b?.attacker?.country) || pastaIds.has(b?.defender?.country))
    .slice(0, 30)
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

  const totalDonatedAll = Math.round(donors.reduce((s, d) => s + (d.amount || 0), 0) * 100) / 100;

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
      totalDonated: totalDonatedAll,
      totalDonatedTop40: totalDonatedAll,
      donorCount: donors.length,
      donationPagesScanned: donAllResp.pagesScanned,
      donationsExhausted: donAllResp.exhausted,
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
    const live = await buildLiveBundle(upstreamHeaders(pickKey(req)), forceRefresh);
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
