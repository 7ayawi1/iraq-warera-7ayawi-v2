import { NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheGet, cacheSet, mapLimit, pickKey, trpcBatch, upstreamHeaders } from "@/lib/warera";
import {
  IRAQ_ID,
  MU_CAPACITY,
  computeMuRecommendations,
  fetchAllCountryMus,
  fetchAllCountryUserIds,
  fetchFullUsersBatched,
  fetchLiteUsersBatched,
  getMuCapacity,
  getMuDormLevel,
  trpcGetFast,
} from "@/lib/mu-allocator";
import { resolveManagedCountry } from "@/lib/countries";
import { upsertDailyMetric } from "@/lib/alerts-and-metrics";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_TTL_MS = 4 * 60 * 1000;

type AnyObj = Record<string, any>;

const COMBAT_SKILLS = [
  "attack",
  "precision",
  "criticalChance",
  "criticalDamages",
  "armor",
  "dodge",
  "health",
  "hunger",
  "stamina",
] as const;
const ECO_SKILLS = ["energy", "companies", "production", "management"] as const;
const LOOT_SKILLS = ["lootChance"] as const;

/** Exact WarEra skill point cost: level L requires L*(L+1)/2 total skill points */
const tri = (lvl: unknown) => {
  const n = Math.max(0, Math.round(Number(lvl || 0)));
  return (n * (n + 1)) / 2;
};

function classifyPlayerBuild(u: AnyObj) {
  const s = u?.skills || {};
  const combatPts = COMBAT_SKILLS.reduce((sum, k) => sum + tri(s[k]?.level), 0);
  const ecoPts = ECO_SKILLS.reduce((sum, k) => sum + tri(s[k]?.level), 0);
  const lootPts = LOOT_SKILLS.reduce((sum, k) => sum + tri(s[k]?.level), 0);
  const totalPts = combatPts + ecoPts + lootPts;

  if (totalPts === 0) {
    return {
      type: "unallocated" as const,
      labelAr: "بدون توزيع",
      combatPts: 0,
      ecoPts: 0,
      lootPts: 0,
      totalPts: 0,
      combatPct: 0,
      ecoPct: 0,
      lootPct: 0,
    };
  }

  const combatPct = Math.round((combatPts / totalPts) * 100);
  const ecoPct = Math.round((ecoPts / totalPts) * 100);
  const lootPct = Math.round((lootPts / totalPts) * 100);

  let type: "damage" | "eco" | "loot" | "hybrid" = "hybrid";
  let labelAr = "هايبرد متوازن";
  if (combatPts / totalPts > 0.5) {
    type = "damage";
    labelAr = "حربي";
  } else if (ecoPts / totalPts > 0.5) {
    type = "eco";
    labelAr = "اقتصادي";
  } else if (lootPts / totalPts > 0.5) {
    type = "loot";
    labelAr = "لوتر / حظ";
  }

  return {
    type,
    labelAr,
    combatPts,
    ecoPts,
    lootPts,
    totalPts,
    combatPct,
    ecoPct,
    lootPct,
  };
}

function normalizePlayer(u: AnyObj, eq?: AnyObj | null) {
  const s = u?.skills || {};
  const atk = s.attack || {};
  const hp = s.health || {};
  const hg = s.hunger || {};
  const en = s.energy || {};

  const hpCur = Number(hp.currentBarValue ?? 0);
  const hpMax = Math.max(1, Number(hp.total ?? hp.value ?? 100));
  const hpPct = Math.round((hpCur / hpMax) * 100);

  const hgCur = Number(hg.currentBarValue ?? 0);
  const hgMax = Math.max(1, Number(hg.total ?? hg.value ?? 4));
  const hgPct = Math.round((hgCur / hgMax) * 100);

  const enCur = Number(en.currentBarValue ?? 0);
  const enMax = Math.max(1, Number(en.total ?? en.value ?? 100));
  const enPct = Math.round((enCur / enMax) * 100);

  const buffsPct = Number(atk.buffsPercent ?? 0);
  const debuffsPct = Number(atk.debuffsPercent ?? 0);
  const ammoPct = Number(atk.ammoPercent ?? 0);

  const buffsObj = u?.buffs && !Array.isArray(u.buffs) && typeof u.buffs === "object" ? u.buffs : null;
  const buffCodes: string[] = Array.isArray(buffsObj?.buffCodes)
    ? buffsObj.buffCodes.filter(Boolean).map(String)
    : Array.isArray(u?.buffs)
      ? u.buffs.map((b: AnyObj | string) => (typeof b === "string" ? b : b?.code || "")).filter(Boolean)
      : [];
  const debuffCodes: string[] = Array.isArray(buffsObj?.debuffCodes)
    ? buffsObj.debuffCodes.filter(Boolean).map(String)
    : Array.isArray(u?.debuffs)
      ? u.debuffs.map((b: AnyObj | string) => (typeof b === "string" ? b : b?.code || "")).filter(Boolean)
      : [];

  let debuffEndAt: string | null = buffsObj?.debuffEndAt || u?.debuffEndAt || null;
  if (!debuffEndAt && Array.isArray(u?.debuffs) && u.debuffs[0]?.endAt) debuffEndAt = u.debuffs[0].endAt;
  let buffEndAt: string | null = buffsObj?.buffEndAt || u?.buffEndAt || null;
  if (!buffEndAt && Array.isArray(u?.buffs) && u.buffs[0]?.endAt) buffEndAt = u.buffs[0].endAt;

  const lastConn = u?.dates?.lastConnectionAt || u?.lastSeen || null;
  const lastWorkAt = u?.dates?.lastWorkAt || null;
  const lastDailyCalendarAt = u?.dates?.lastDailyCalendarClaimedAt || null;
  const lastCitizenshipChangeAt = u?.dates?.lastCitizenshipChangeAt || u?.dates?.citizenSince || null;
  const hoursSinceSeen = lastConn ? (Date.now() - new Date(lastConn).getTime()) / 36e5 : null;
  const workedLast24h = lastWorkAt ? (Date.now() - new Date(lastWorkAt).getTime()) < 24 * 36e5 : false;
  const claimedDaily24h = lastDailyCalendarAt ? (Date.now() - new Date(lastDailyCalendarAt).getTime()) < 24 * 36e5 : false;
  const changedCitizenship7d = lastCitizenshipChangeAt ? (Date.now() - new Date(lastCitizenshipChangeAt).getTime()) < 7 * 24 * 36e5 : false;
  const wealth = Number(u?.rankings?.userWealth?.value ?? 0);
  const weeklyDmg = Number(u?.rankings?.weeklyUserDamages?.value ?? 0);
  const totalDmg = Number(u?.stats?.damagesCount ?? u?.rankings?.userDamages?.value ?? 0);
  const level = Number(u?.leveling?.level ?? u?.level ?? 0);
  const readyToFight = hpPct >= 50 && (hgCur >= 1 || hgPct >= 25);
  const fullHp = hpPct >= 95;
  const fullHunger = hgPct >= 80 || hgCur >= hgMax;

  let status: "buffed" | "debuffed" | "none" = "none";
  if (buffsPct > 0) status = "buffed";
  else if (debuffsPct > 0) status = "debuffed";

  const build = classifyPlayerBuild(u);

  return {
    _id: u._id,
    username: u.username || "—",
    avatarUrl: u.avatarUrl || null,
    isActive: !!u.isActive,
    level,
    build,
    militaryRank: Number(u?.militaryRank ?? 0),
    muId: u.mu || null,
    muName: null as string | null,
    recommendedMu: null as AnyObj | null,
    recommendationStatus: null as "assigned" | "full" | null,
    lastConnectionAt: lastConn,
    lastWorkAt,
    lastDailyCalendarAt,
    lastCitizenshipChangeAt,
    workedLast24h,
    claimedDaily24h,
    changedCitizenship7d,
    hoursSinceSeen: hoursSinceSeen !== null ? Math.round(hoursSinceSeen * 10) / 10 : null,
    buffsPct,
    debuffsPct,
    buffCodes,
    debuffCodes,
    buffEndAt,
    debuffEndAt,
    pillStatus: status,
    ammoPct,
    ammoCode: eq?.ammo || null,
    weaponCode: eq?.weapon?.code || null,
    attackTotal: Number(atk.total ?? atk.value ?? 0),
    attackLevel: Number(atk.level ?? 0),
    critChance: Number(s.criticalChance?.total ?? s.criticalChance?.value ?? 0),
    critDamage: Number(s.criticalDamages?.total ?? s.criticalDamages?.value ?? 0),
    armor: Number(s.armor?.total ?? s.armor?.value ?? 0),
    dodge: Number(s.dodge?.total ?? s.dodge?.value ?? 0),
    precision: Number(s.precision?.total ?? s.precision?.value ?? 0),
    lootChance: Number(s.lootChance?.total ?? s.lootChance?.value ?? 0),
    hpCur: Math.round(hpCur * 10) / 10,
    hpMax: Math.round(hpMax),
    hpPct,
    fullHp,
    hgCur: Math.round(hgCur * 10) / 10,
    hgMax: Math.round(hgMax),
    hgPct,
    fullHunger,
    enCur: Math.round(enCur * 10) / 10,
    enMax: Math.round(enMax),
    enPct,
    readyToFight,
    wealth: Math.round(wealth * 100) / 100,
    lowWealth: wealth > 0 && wealth < 2000,
    weeklyDmg,
    totalDmg,
    bountyValue: Math.round(Number(u?.rankings?.userBounty?.value ?? 0) * 100) / 100,
    casesOpened: Number(u?.rankings?.userCasesOpened?.value ?? 0),
    rankings: {
      weeklyDmgRank: u?.rankings?.weeklyUserDamages?.rank ?? null,
      weeklyDmgTier: u?.rankings?.weeklyUserDamages?.tier ?? null,
      dmgRank: u?.rankings?.userDamages?.rank ?? null,
      dmgTier: u?.rankings?.userDamages?.tier ?? null,
      wealthRank: u?.rankings?.userWealth?.rank ?? null,
      wealthTier: u?.rankings?.userWealth?.tier ?? null,
      levelRank: u?.rankings?.userLevel?.rank ?? null,
      levelTier: u?.rankings?.userLevel?.tier ?? null,
      bountyRank: u?.rankings?.userBounty?.rank ?? null,
      bountyTier: u?.rankings?.userBounty?.tier ?? null,
    },
  };
}

async function readLocalPlayerIds(): Promise<string[]> {
  try {
    const raw = await readFile(path.join(process.cwd(), "public", "data", "iraq-live.json"), "utf8");
    const j = JSON.parse(raw);
    const ids = new Set<string>();
    for (const p of j?.players || []) if (p?._id) ids.add(p._id);
    return [...ids];
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const force = sp.get("refresh") === "1";
  const cacheKey = `phase1:readiness:${target.id}:v6`;
  if (!force) {
    const cached = cacheGet<AnyObj>(cacheKey);
    if (cached) return Response.json({ ...cached, cacheStatus: "HIT" });
  }

  const key = pickKey(req);
  const headers = upstreamHeaders(key);
  const fetchedAt = Date.now();

  try {
    const [allRoster, countryMusList, localIds] = await Promise.all([
      fetchAllCountryUserIds(target.id, headers, force),
      fetchAllCountryMus(target.id, headers, force),
      target.id === IRAQ_ID ? readLocalPlayerIds() : Promise.resolve([]),
    ]);

    const muMap = new Map<string, AnyObj>();
    for (const m of countryMusList) muMap.set(m._id, m);

    const playerIdSet = new Set<string>();
    for (const u of allRoster) if (u?._id) playerIdSet.add(u._id);
    for (const m of countryMusList) {
      for (const mid of Array.isArray(m.members) ? m.members : []) {
        if (typeof mid === "string" && /^[a-f0-9]{24}$/i.test(mid)) playerIdSet.add(mid);
      }
      if (typeof m.user === "string" && /^[a-f0-9]{24}$/i.test(m.user)) playerIdSet.add(m.user);
    }
    for (const id of localIds) playerIdSet.add(id);

    const fullUserMap = await fetchFullUsersBatched([...playerIdSet], headers, force);

    const localIdSet = new Set(localIds);
    const countryUsers = [...fullUserMap.values()].filter((u) => u && u.country === target.id);
    const departedRaw = [...fullUserMap.values()].filter(
      (u) => u && localIdSet.has(u._id) && Boolean(u.country) && u.country !== target.id,
    );

    let countryMap = cacheGet<Map<string, AnyObj>>("meta:countries:map");
    if (!countryMap && departedRaw.length > 0) {
      const cList = cacheGet<AnyObj[]>("meta:countries") ?? (await trpcGetFast("country.getAllCountries", undefined, headers));
      if (Array.isArray(cList)) {
        cacheSet("meta:countries", cList, 15 * 60 * 1000);
        countryMap = new Map(cList.map((c: AnyObj) => [c._id, c]));
        cacheSet("meta:countries:map", countryMap, 30 * 60 * 1000);
      }
    }
    const departedPlayers = departedRaw
      .map((u) => {
        const dest = countryMap?.get(u.country);
        return {
          _id: u._id,
          username: u.username || "—",
          avatarUrl: u.avatarUrl || null,
          isActive: !!u.isActive,
          level: Number(u?.leveling?.level ?? u?.level ?? 0),
          weeklyDmg: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
          totalDmg: Number(u?.stats?.damagesCount ?? u?.rankings?.userDamages?.value ?? 0),
          newCountryId: u.country,
          newCountryCode: dest?.code || "",
          newCountryName: dest?.name || "دولة أخرى",
          changedAt: u?.dates?.lastCitizenshipChangeAt || u?.dates?.citizenSince || null,
        };
      })
      .sort((a, b) => b.weeklyDmg - a.weeklyDmg);

    // 3. Batch-fetch any foreign/shared MUs that players belong to (so names & avatars resolve)
    const missingMuIds = [...new Set(countryUsers.map((u) => u.mu).filter((id): id is string => typeof id === "string" && !muMap.has(id)))];
    if (missingMuIds.length) {
      const fetchedMissing = await trpcBatch(
        "mu.getById",
        missingMuIds.map((muId) => ({ muId })),
        headers,
        { chunkSize: 30, concurrency: 4, timeoutMs: 15000 },
      );
      fetchedMissing.forEach((m: any) => {
        if (m?._id) {
          muMap.set(m._id, m);
          cacheSet(`mu:${m._id}`, m, 10 * 60 * 1000);
        }
      });
    }

    // 4. Fetch equipment for top active fighters
    const activeTop = [...countryUsers]
      .sort((a, b) => Number(b?.rankings?.weeklyUserDamages?.value ?? 0) - Number(a?.rankings?.weeklyUserDamages?.value ?? 0))
      .slice(0, key ? 160 : 80);
    const eqMap = new Map<string, AnyObj>();
    await mapLimit(activeTop, key ? 10 : 6, async (u) => {
      const ck = `eq:${u._id}`;
      const hit = cacheGet<AnyObj>(ck);
      if (hit && !force) {
        eqMap.set(u._id, hit);
        return;
      }
      const eq = await trpcGetFast("inventory.fetchCurrentEquipment", { userId: u._id }, headers, 8000);
      if (eq && typeof eq === "object") {
        eqMap.set(u._id, eq);
        cacheSet(ck, eq, 6 * 60 * 1000);
      }
    });

    // 5. Fetch lite profiles for any MU members not already in fullUserMap
    const missingMemberIds: string[] = [];
    for (const m of muMap.values()) {
      for (const mid of Array.isArray(m.members) ? m.members : []) {
        if (typeof mid === "string" && !fullUserMap.has(mid)) missingMemberIds.push(mid);
      }
      if (typeof m.user === "string" && !fullUserMap.has(m.user)) missingMemberIds.push(m.user);
    }
    const extraLiteMap = missingMemberIds.length ? await fetchLiteUsersBatched(missingMemberIds, headers, force) : new Map<string, AnyObj>();

    const players = countryUsers
      .map((u) => normalizePlayer(u, eqMap.get(u._id)))
      .sort((a, b) => b.weeklyDmg - a.weeklyDmg);

    if (players.length === 0 && allRoster.length > 0) {
      return Response.json(
        { error: "تم تجاوز حد طلبات WarEra مؤقتاً (429) — انتظر ثوانٍ ثم اضغط تحديث." },
        { status: 429 },
      );
    }

    const playerById = new Map(players.map((p) => [p._id, p]));
    const muNameMap = new Map<string, string>();
    for (const [id, m] of muMap.entries()) muNameMap.set(id, m.name || "وحدة عسكرية");
    for (const p of players) p.muName = p.muId ? muNameMap.get(p.muId) || "وحدة غير معروفة" : null;

    // 6. Run Round-Robin MU Recommendation Algorithm on ALL unrecruited players
    const unrecruitedAll = players.filter((p) => !p.muId);
    const muAlloc = computeMuRecommendations(countryMusList, unrecruitedAll, target.id);
    for (const p of unrecruitedAll) {
      const rec = muAlloc.assignments.get(p._id);
      if (rec) {
        p.recommendedMu = rec.recommendedMu;
        p.recommendationStatus = rec.status;
      }
    }

    const total = players.length;
    const activeNow = players.filter((p) => p.isActive).length;
    const buffed = players.filter((p) => p.pillStatus === "buffed").length;
    const debuffed = players.filter((p) => p.pillStatus === "debuffed").length;
    const noPill = total - buffed - debuffed;
    const readyToFight = players.filter((p) => p.readyToFight).length;
    const fullHpCount = players.filter((p) => p.fullHp).length;
    const fullHungerCount = players.filter((p) => p.fullHunger).length;
    const lowHp = players.filter((p) => p.hpPct < 50).length;
    const withAmmo = players.filter((p) => !!p.ammoCode || p.ammoPct > 0).length;
    const lowWealth = players.filter((p) => p.lowWealth).length;
    const noMu = unrecruitedAll.length;
    const avgAttack = total ? Math.round(players.reduce((s, p) => s + p.attackTotal, 0) / total) : 0;
    const avgHpPct = total ? Math.round(players.reduce((s, p) => s + p.hpPct, 0) / total) : 0;

    const nowMs = Date.now();
    const debuffBuckets = Array.from({ length: 12 }, () => 0);
    const debuffBuckets24 = Array.from({ length: 24 }, () => 0);
    const debuffTimelinePlayers: Array<{ _id: string; username: string; avatarUrl: string | null; isActive: boolean; debuffEndAt: string; hoursLeft: number; debuffsPct: number; weeklyDmg: number; muName: string | null }> = [];
    const buffExpiringSoon: Array<{ _id: string; username: string; avatarUrl: string | null; isActive: boolean; buffEndAt: string; hoursLeft: number; buffsPct: number }> = [];
    let hasDebuffTimestamps = false;

    for (const p of players) {
      if (p.debuffEndAt) {
        const hrs = (new Date(p.debuffEndAt).getTime() - nowMs) / 36e5;
        if (hrs >= 0 && hrs < 24) {
          hasDebuffTimestamps = true;
          const idx = Math.floor(hrs);
          debuffBuckets24[idx]++;
          if (idx < 12) debuffBuckets[idx]++;
          debuffTimelinePlayers.push({
            _id: p._id,
            username: p.username,
            avatarUrl: p.avatarUrl,
            isActive: p.isActive,
            debuffEndAt: p.debuffEndAt,
            hoursLeft: Math.round(hrs * 10) / 10,
            debuffsPct: p.debuffsPct,
            weeklyDmg: p.weeklyDmg,
            muName: p.muName,
          });
        }
      }
      if (p.pillStatus === "buffed" && p.buffEndAt) {
        const hrs = (new Date(p.buffEndAt).getTime() - nowMs) / 36e5;
        if (hrs >= 0 && hrs <= 2) {
          buffExpiringSoon.push({
            _id: p._id,
            username: p.username,
            avatarUrl: p.avatarUrl,
            isActive: p.isActive,
            buffEndAt: p.buffEndAt,
            hoursLeft: Math.round(hrs * 10) / 10,
            buffsPct: p.buffsPct,
          });
        }
      }
    }
    debuffTimelinePlayers.sort((a, b) => a.hoursLeft - b.hoursLeft);
    buffExpiringSoon.sort((a, b) => a.hoursLeft - b.hoursLeft);

    const worked24h = players.filter((p) => p.workedLast24h).length;
    const claimedDaily24h = players.filter((p) => p.claimedDaily24h).length;
    const recentArrivals = players
      .filter((p) => p.changedCitizenship7d)
      .sort((a, b) => {
        const ta = a.lastCitizenshipChangeAt ? new Date(a.lastCitizenshipChangeAt).getTime() : 0;
        const tb = b.lastCitizenshipChangeAt ? new Date(b.lastCitizenshipChangeAt).getTime() : 0;
        return tb - ta;
      });

    // Sort unrecruited by LEVEL descending (matching the MU recommendation algorithm)
    const unrecruitedSorted = [...unrecruitedAll].sort(
      (a, b) => b.level - a.level || b.weeklyDmg - a.weeklyDmg || b.totalDmg - a.totalDmg,
    );

    let peakHourIdx = -1;
    let peakHourCount = 0;
    debuffBuckets24.forEach((cnt, idx) => {
      if (cnt > peakHourCount) {
        peakHourCount = cnt;
        peakHourIdx = idx;
      }
    });

    const dailyGoals = [
      {
        id: "pills",
        icon: "💊",
        label: "تغطية الحبوب (Buff)",
        current: buffed,
        target: Math.ceil(total * 0.7),
        pct: total ? Math.min(100, Math.round((buffed / Math.max(1, Math.ceil(total * 0.7))) * 100)) : 0,
        hint: noPill > 0 ? `${noPill.toLocaleString("en-US")} بدون حبة` : "تغطية ممتازة",
      },
      {
        id: "ready",
        icon: "⚔️",
        label: "جاهزية القتال (HP≥50% + أكل)",
        current: readyToFight,
        target: Math.ceil(total * 0.8),
        pct: total ? Math.min(100, Math.round((readyToFight / Math.max(1, Math.ceil(total * 0.8))) * 100)) : 0,
        hint: lowHp > 0 ? `${lowHp.toLocaleString("en-US")} يحتاج تعبئة` : "الجبهة جاهزة",
      },
      {
        id: "work",
        icon: "🏭",
        label: "العمل اليومي (آخر 24 ساعة)",
        current: worked24h,
        target: Math.ceil(total * 0.85),
        pct: total ? Math.min(100, Math.round((worked24h / Math.max(1, Math.ceil(total * 0.85))) * 100)) : 0,
        hint: total - worked24h > 0 ? `${(total - worked24h).toLocaleString("en-US")} لم يعمل اليوم` : "التزام كامل",
      },
      {
        id: "recruit",
        icon: "🪖",
        label: "نسبة التجنيد في الوحدات (MU)",
        current: total - noMu,
        target: Math.ceil(total * 0.9),
        pct: total ? Math.min(100, Math.round(((total - noMu) / Math.max(1, Math.ceil(total * 0.9))) * 100)) : 0,
        hint: noMu > 0 ? `${noMu.toLocaleString("en-US")} بدون وحدة` : "الجميع مجنّد",
      },
    ];

    // Build ALL Iraqi MUs + shared MUs with ALL members (no 35 cap!) and REAL damage & avatars
    const mus = [...muMap.values()]
      .filter((m) => m.country === target.id || (m.members?.length || 0) > 0)
      .map((m) => {
        const memberIds: string[] = Array.isArray(m.members) ? m.members : [];
        const membersList = memberIds.map((id) => {
          const full = playerById.get(id);
          if (full) return full;
          const anyFull = fullUserMap.get(id);
          if (anyFull) return normalizePlayer(anyFull, null);
          const lite = extraLiteMap.get(id);
          if (lite) {
            return {
              _id: lite._id,
              username: lite.username || "—",
              avatarUrl: lite.avatarUrl || null,
              isActive: !!lite.isActive,
              level: Number(lite.level ?? 0),
              pillStatus: "none" as const,
              buffsPct: 0,
              debuffsPct: 0,
              attackTotal: 0,
              hpPct: 0,
              ammoCode: null,
              ammoPct: 0,
              readyToFight: false,
              weeklyDmg: Number(lite?.rankings?.weeklyUserDamages?.value ?? 0),
              totalDmg: Number(lite?.stats?.damagesCount ?? lite?.rankings?.userDamages?.value ?? 0),
              liteOnly: true,
              foreignMember: lite.country && lite.country !== target.id,
            };
          }
          return {
            _id: id,
            username: `عضو_${id.slice(-4)}`,
            avatarUrl: null,
            isActive: false,
            level: 0,
            pillStatus: "none" as const,
            buffsPct: 0,
            debuffsPct: 0,
            attackTotal: 0,
            hpPct: 0,
            ammoCode: null,
            ammoPct: 0,
            readyToFight: false,
            weeklyDmg: 0,
            totalDmg: 0,
            liteOnly: true,
          };
        });

        const leaderFull = playerById.get(m.user) || fullUserMap.get(m.user);
        const leaderLite = extraLiteMap.get(m.user);
        const leaderName = leaderFull?.username || leaderLite?.username || null;
        const fullTracked = membersList.filter((x: any) => !x.liteOnly);
        const weeklyDamages = Number(m?.rankings?.muWeeklyDamages?.value ?? 0);
        const totalDamages = Number(m?.rankings?.muDamages?.value ?? 0);
        const muWealth = Number(m?.rankings?.muWealth?.value ?? 0);
        const capacity = getMuCapacity(m);
        const dormLevel = getMuDormLevel(m);
        const openSlots = Math.max(0, capacity - memberIds.length);

        return {
          _id: m._id,
          name: m.name || "وحدة عسكرية",
          avatarUrl: m.avatarUrl || null,
          isIraqMu: m.country === target.id,
          level: Number(m?.leveling?.level ?? 1),
          leagueDivision: typeof m?.leagueDivision === "number" ? m.leagueDivision : null,
          dormLevel,
          weeklyDamages,
          totalDamages,
          monthlyDamages: weeklyDamages, // backwards compat alias showing real weekly damage instead of broken 0
          muWealth: Math.round(muWealth * 100) / 100,
          rank: m?.rankings?.muWeeklyDamages?.rank ?? null,
          tier: m?.rankings?.muWeeklyDamages?.tier ?? null,
          mercenaryReputation: Number(m?.mercenaryReputation ?? 0),
          leaderId: m.user || null,
          leaderName,
          memberCount: memberIds.length,
          capacity,
          openSlots,
          trackedCount: membersList.length,
          activeCount: membersList.filter((p: any) => p.isActive).length,
          buffedCount: fullTracked.filter((p: any) => p.pillStatus === "buffed").length,
          debuffedCount: fullTracked.filter((p: any) => p.pillStatus === "debuffed").length,
          readyCount: fullTracked.filter((p: any) => p.readyToFight).length,
          trackedWeeklyDmg: membersList.reduce((s: number, p: any) => s + Number(p.weeklyDmg || 0), 0),
          avgAttack: fullTracked.length
            ? Math.round(fullTracked.reduce((s: number, p: any) => s + Number(p.attackTotal || 0), 0) / fullTracked.length)
            : 0,
          members: membersList.sort((a: any, b: any) => (b.weeklyDmg || 0) - (a.weeklyDmg || 0) || (b.level || 0) - (a.level || 0)),
          createdAt: m.createdAt || null,
        };
      })
      .sort((a, b) => {
        if (a.isIraqMu !== b.isIraqMu) return a.isIraqMu ? -1 : 1;
        return b.weeklyDamages - a.weeklyDamages || b.memberCount - a.memberCount;
      });

    // SpyWarEra-style Build Counts (>50% spent skill points), Level Histogram, & Hall of Fame
    const buildCounts = {
      damage: players.filter((p) => p.build.type === "damage").length,
      eco: players.filter((p) => p.build.type === "eco").length,
      loot: players.filter((p) => p.build.type === "loot").length,
      hybrid: players.filter((p) => p.build.type === "hybrid").length,
      unallocated: players.filter((p) => p.build.type === "unallocated").length,
    };
    const pctOfTotal = (n: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);

    const levelBandsDef = [
      { label: "1–10", min: 0, max: 10 },
      { label: "11–20", min: 11, max: 20 },
      { label: "21–30", min: 21, max: 30 },
      { label: "31–40", min: 31, max: 40 },
      { label: "41–50", min: 41, max: 50 },
      { label: "51+", min: 51, max: 999 },
    ];
    const levelDistribution = levelBandsDef.map((band) => {
      const inBand = players.filter((p) => p.level >= band.min && p.level <= band.max);
      return {
        label: band.label,
        total: inBand.length,
        damage: inBand.filter((p) => p.build.type === "damage").length,
        eco: inBand.filter((p) => p.build.type === "eco").length,
        loot: inBand.filter((p) => p.build.type === "loot").length,
        hybrid: inBand.filter((p) => p.build.type === "hybrid").length,
      };
    });

    const damageFighters = players.filter((p) => p.build.type === "damage");
    const damageFightersLowWealth = damageFighters.filter((p) => p.lowWealth).length;
    const damageFightersReadyNow = damageFighters.filter((p) => p.pillStatus === "buffed" && p.readyToFight).length;
    const damageFightersNoPill = damageFighters.filter((p) => p.pillStatus !== "buffed").length;
    const totalWeeklyDmgAll = players.reduce((s, p) => s + Number(p.weeklyDmg || 0), 0);
    const avgWeeklyDmgPerFighter = damageFighters.length
      ? Math.round(damageFighters.reduce((s, p) => s + Number(p.weeklyDmg || 0), 0) / damageFighters.length)
      : 0;

    const pickBrief = (p: AnyObj) => ({
      _id: p._id,
      username: p.username,
      avatarUrl: p.avatarUrl,
      level: p.level,
      buildType: p.build?.type || "unallocated",
      weeklyDmg: p.weeklyDmg,
      totalDmg: p.totalDmg,
      wealth: p.wealth,
      muName: p.muName,
    });

    const spywarera = {
      builds: {
        ...buildCounts,
        damagePct: pctOfTotal(buildCounts.damage),
        ecoPct: pctOfTotal(buildCounts.eco),
        lootPct: pctOfTotal(buildCounts.loot),
        hybridPct: pctOfTotal(buildCounts.hybrid),
        unallocatedPct: pctOfTotal(buildCounts.unallocated),
      },
      fighterReadiness: {
        damageTotal: damageFighters.length,
        readyBuffedNow: damageFightersReadyNow,
        noPillCount: damageFightersNoPill,
        lowWealthCount: damageFightersLowWealth,
        lowWealthPct: damageFighters.length ? Math.round((damageFightersLowWealth / damageFighters.length) * 100) : 0,
        totalWeeklyDmgAll,
        avgWeeklyDmgPerFighter,
      },
      levelDistribution,
      hallOfFame: {
        topWeeklyDmg: [...players].sort((a, b) => b.weeklyDmg - a.weeklyDmg).slice(0, 5).map(pickBrief),
        topLifetimeDmg: [...players].sort((a, b) => b.totalDmg - a.totalDmg).slice(0, 5).map(pickBrief),
        wealthiest: [...players].sort((a, b) => b.wealth - a.wealth).slice(0, 5).map(pickBrief),
        topMusWeekly: mus
          .filter((m) => m.isIraqMu)
          .sort((a, b) => b.weeklyDamages - a.weeklyDamages)
          .slice(0, 5)
          .map((m) => ({
            _id: m._id,
            name: m.name,
            avatarUrl: m.avatarUrl,
            weeklyDamages: m.weeklyDamages,
            memberCount: m.memberCount,
            buffedCount: m.buffedCount,
            pillsPerMember: m.memberCount ? Math.round((m.buffedCount / m.memberCount) * 100) / 100 : 0,
          })),
        topMusPills: mus
          .filter((m) => m.isIraqMu && m.buffedCount > 0)
          .sort((a, b) => b.buffedCount - a.buffedCount)
          .slice(0, 5)
          .map((m) => ({
            _id: m._id,
            name: m.name,
            avatarUrl: m.avatarUrl,
            memberCount: m.memberCount,
            buffedCount: m.buffedCount,
            pillsPerMember: m.memberCount ? Math.round((m.buffedCount / m.memberCount) * 100) / 100 : 0,
          })),
      },
    };

    const payload = {
      fetchedAt,
      countryId: target.id,
      countryCode: target.code,
      countryNameAr: target.nameAr,
      source: "api2.warera.io/trpc",
      sampleMode: "full",
      readiness: {
        sampledPlayers: total,
        totalCitizens: allRoster.length,
        activeNow,
        buffed,
        debuffed,
        noPill,
        readyToFight,
        fullHpCount,
        fullHungerCount,
        readyPct: total ? Math.round((readyToFight / total) * 100) : 0,
        buffedPct: total ? Math.round((buffed / total) * 100) : 0,
        worked24h,
        claimedDaily24h,
        lowHp,
        withAmmo,
        lowWealth,
        lowWealthPct: total ? Math.round((lowWealth / total) * 100) : 0,
        noMu,
        avgAttack,
        avgHpPct,
        hasDebuffTimestamps,
        debuffBuckets,
        debuffBuckets24,
        peakDebuffHour: peakHourIdx >= 0 ? { hourOffset: peakHourIdx + 1, count: peakHourCount } : null,
        eqSampledCount: eqMap.size,
      },
      spywarera,
      muRecommendationSummary: muAlloc.summary,
      dailyGoals,
      debuffTimeline: debuffTimelinePlayers.slice(0, 30),
      buffExpiringSoon: buffExpiringSoon.slice(0, 20),
      unrecruitedTop: unrecruitedSorted,
      departedPlayers,
      recentArrivals,
      mus,
      players,
    };

    cacheSet(cacheKey, payload, CACHE_TTL_MS);

    // Record live pill coverage & readiness metrics for 7/30-day SpyWarEra evolution curves
    const countryMeta = cacheGet<AnyObj[]>("meta:countries")?.find((c) => c?._id === target.id || c?.code === target.code);
    const todayIso = new Date().toISOString().slice(0, 10);
    await upsertDailyMetric(target.id, {
      date: todayIso,
      pillsBuffed: buffed,
      pillsNoPill: noPill,
      pillsDebuffed: debuffed,
      pillsCoveragePct: total ? Math.round((buffed / total) * 1000) / 10 : 0,
      readyToFight,
      totalPlayers: total,
      treasuryMoney: Math.round(Number(countryMeta?.money ?? 0) * 100) / 100,
      dailyIncome: Math.round(Number(countryMeta?.income?.total ?? 0) * 100) / 100,
      population: Number(countryMeta?.currentPopulation ?? allRoster.length ?? 0),
      activePop: Number(countryMeta?.rankings?.countryActivePopulation?.value ?? activeNow),
      development: Math.round(Number(countryMeta?.currentDevelopment ?? 0) * 100) / 100,
      regionsCount: Number(cacheGet<Record<string, AnyObj>>("meta:regions") ? Object.values(cacheGet<Record<string, AnyObj>>("meta:regions") || {}).filter((r) => r?.country === target.id).length : 0),
      weeklyDmg: Number(countryMeta?.rankings?.weeklyCountryDamages?.value ?? spywarera?.fighterReadiness?.totalWeeklyDmgAll ?? 0),
      oilPerDay: 0,
      oilStock: 0,
      paperStock: 0,
    }).catch(() => {});

    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذّر تحميل بيانات الجاهزية والوحدات", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
