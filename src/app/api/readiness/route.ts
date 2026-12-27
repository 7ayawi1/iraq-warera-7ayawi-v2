import { NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, mapLimit, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const IRAQ_ID = "683ddd2c24b5a2e114af15c3";
const CACHE_KEY = "iraq:phase1:readiness:v3";
const CACHE_TTL_MS = 4 * 60 * 1000;

type AnyObj = Record<string, any>;

async function trpcGet(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetchWithTimeout(url, { headers }, 12000);
      if (res.status === 429) {
        const ra = Number(res.headers.get("retry-after") || 0);
        await new Promise((r) => setTimeout(r, Math.min(4000, Math.max(900, ra * 1000 || 900 * (i + 1)))));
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

  // WarEra returns u.buffs as an object: { buffCodes, buffEndAt, debuffCodes, debuffEndAt }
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

  let status: "buffed" | "debuffed" | "none" = "none";
  if (buffsPct > 0) status = "buffed";
  else if (debuffsPct > 0) status = "debuffed";

  return {
    _id: u._id,
    username: u.username || "—",
    avatarUrl: u.avatarUrl || null,
    isActive: !!u.isActive,
    level,
    militaryRank: Number(u?.militaryRank ?? 0),
    muId: u.mu || null,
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
    hgCur: Math.round(hgCur * 10) / 10,
    hgMax: Math.round(hgMax),
    hgPct,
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
  const force = req.nextUrl.searchParams.get("refresh") === "1";
  if (!force) {
    const cached = cacheGet<AnyObj>(CACHE_KEY);
    if (cached) return Response.json({ ...cached, cacheStatus: "HIT" });
  }

  const key = pickKey(req);
  const hasKey = Boolean(key);
  const headers = upstreamHeaders(key);
  const fetchedAt = Date.now();

  // Respect WarEra rate limit (100 req/min public, 500 req/min per WARERA_API_KEY)
  const MAX_PLAYERS = hasKey ? 180 : 40;
  const MAX_EQ = hasKey ? 60 : 14;
  const MAX_MUS = hasKey ? 50 : 20;
  const CONC = hasKey ? 12 : 5;

  try {
    const [muPage1, localIds] = await Promise.all([
      cacheGet<AnyObj>("meta:mu:p1") ?? trpcGet("mu.getManyPaginated", { limit: 100 }, headers),
      readLocalPlayerIds(),
    ]);
    if (muPage1?.items?.length) cacheSet("meta:mu:p1", muPage1, 10 * 60 * 1000);

    const muMap = new Map<string, AnyObj>();
    for (const m of (muPage1?.items || []).filter((x: AnyObj) => x?.country === IRAQ_ID)) {
      muMap.set(m._id, m);
    }
    if (hasKey && muPage1?.nextCursor) {
      const muPage2 = await trpcGet("mu.getManyPaginated", { limit: 100, cursor: muPage1.nextCursor }, headers);
      for (const m of (muPage2?.items || []).filter((x: AnyObj) => x?.country === IRAQ_ID)) {
        muMap.set(m._id, m);
      }
    }

    // Build verified Iraqi player ID pool (iraq-live players first, then Iraqi MU members)
    const playerIdSet = new Set<string>();
    for (const id of localIds) playerIdSet.add(id);
    for (const m of muMap.values()) {
      for (const mid of Array.isArray(m.members) ? m.members : []) {
        if (typeof mid === "string" && /^[a-f0-9]{24}$/i.test(mid)) playerIdSet.add(mid);
      }
    }

    const sampleIds = [...playerIdSet].slice(0, MAX_PLAYERS);

    const userObjs = await mapLimit(sampleIds, CONC, async (id) => {
      const ck = `fulluser:${id}`;
      const hit = cacheGet<AnyObj>(ck);
      if (hit && !force) return hit;
      const u = await trpcGet("user.getUserById", { userId: id }, headers);
      if (u?._id) cacheSet(ck, u, 5 * 60 * 1000);
      return u;
    });

    const localIdSet = new Set(localIds);
    const iraqUsers = userObjs.filter((u): u is AnyObj => !!u && u.country === IRAQ_ID);
    const departedRaw = userObjs.filter((u): u is AnyObj => !!u && localIdSet.has(u._id) && Boolean(u.country) && u.country !== IRAQ_ID);

    let countryMap = cacheGet<Map<string, AnyObj>>("meta:countries:map");
    if (!countryMap && departedRaw.length > 0) {
      const cList = await trpcGet("country.getAllCountries", undefined, headers);
      if (Array.isArray(cList)) {
        countryMap = new Map(cList.map((c: AnyObj) => [c._id, c]));
        cacheSet("meta:countries:map", countryMap, 30 * 60 * 1000);
      }
    }
    const departedPlayers = departedRaw.map((u) => {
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
    }).sort((a, b) => b.weeklyDmg - a.weeklyDmg);

    const missingMuIds = new Set<string>();
    for (const u of iraqUsers) {
      if (u.mu && !muMap.has(u.mu)) missingMuIds.add(u.mu);
    }
    const fetchedMissingMus = await mapLimit([...missingMuIds].slice(0, MAX_MUS), Math.min(CONC, 4), async (muId) => {
      const ck = `mu:${muId}`;
      const hit = cacheGet<AnyObj>(ck);
      if (hit && !force) return hit;
      const m = await trpcGet("mu.getById", { muId }, headers);
      if (m?._id) cacheSet(ck, m, 10 * 60 * 1000);
      return m;
    });
    for (const m of fetchedMissingMus) {
      if (m?._id) muMap.set(m._id, m);
    }

    const activeTop = [...iraqUsers]
      .sort((a, b) => Number(b?.rankings?.weeklyUserDamages?.value ?? 0) - Number(a?.rankings?.weeklyUserDamages?.value ?? 0))
      .slice(0, MAX_EQ);
    const eqMap = new Map<string, AnyObj>();
    await mapLimit(activeTop, Math.min(CONC, 4), async (u) => {
      const ck = `eq:${u._id}`;
      const hit = cacheGet<AnyObj>(ck);
      if (hit && !force) {
        eqMap.set(u._id, hit);
        return;
      }
      const eq = await trpcGet("inventory.fetchCurrentEquipment", { userId: u._id }, headers);
      if (eq && typeof eq === "object") {
        eqMap.set(u._id, eq);
        cacheSet(ck, eq, 6 * 60 * 1000);
      }
    });

    const players = iraqUsers
      .map((u) => normalizePlayer(u, eqMap.get(u._id)))
      .sort((a, b) => b.weeklyDmg - a.weeklyDmg);

    if (players.length === 0) {
      return Response.json(
        { error: "تم تجاوز حد طلبات WarEra مؤقتاً (429) — انتظر ثوانٍ ثم اضغط تحديث." },
        { status: 429 },
      );
    }

    const playerById = new Map(players.map((p) => [p._id, p]));
    const total = players.length;
    const activeNow = players.filter((p) => p.isActive).length;
    const buffed = players.filter((p) => p.pillStatus === "buffed").length;
    const debuffed = players.filter((p) => p.pillStatus === "debuffed").length;
    const noPill = total - buffed - debuffed;
    const readyToFight = players.filter((p) => p.readyToFight).length;
    const lowHp = players.filter((p) => p.hpPct < 50).length;
    const withAmmo = players.filter((p) => !!p.ammoCode || p.ammoPct > 0).length;
    const lowWealth = players.filter((p) => p.lowWealth).length;
    const noMu = players.filter((p) => !p.muId).length;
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
            muName: (p as AnyObj).muName || null,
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

    const muNameMap = new Map<string, string>();
    for (const [id, m] of muMap.entries()) muNameMap.set(id, m.name || "وحدة عسكرية");
    for (const p of players) (p as AnyObj).muName = p.muId ? muNameMap.get(p.muId) || "وحدة غير معروفة" : null;
    for (const d of debuffTimelinePlayers) {
      const ref = playerById.get(d._id) as AnyObj | undefined;
      d.muName = ref?.muName || null;
    }

    const worked24h = players.filter((p) => p.workedLast24h).length;
    const claimedDaily24h = players.filter((p) => p.claimedDaily24h).length;
    const recentArrivals = players.filter((p) => p.changedCitizenship7d).sort((a, b) => {
      const ta = a.lastCitizenshipChangeAt ? new Date(a.lastCitizenshipChangeAt).getTime() : 0;
      const tb = b.lastCitizenshipChangeAt ? new Date(b.lastCitizenshipChangeAt).getTime() : 0;
      return tb - ta;
    });
    const unrecruitedTop = players.filter((p) => !p.muId).sort((a, b) => b.weeklyDmg - a.weeklyDmg);

    // Peak debuff recovery hour window
    let peakHourIdx = -1;
    let peakHourCount = 0;
    debuffBuckets24.forEach((cnt, idx) => {
      if (cnt > peakHourCount) { peakHourCount = cnt; peakHourIdx = idx; }
    });

    const dailyGoals = [
      {
        id: "pills",
        icon: "💊",
        label: "تغطية الحبوب (Buff)",
        current: buffed,
        target: Math.ceil(total * 0.7),
        pct: total ? Math.min(100, Math.round((buffed / Math.max(1, Math.ceil(total * 0.7))) * 100)) : 0,
        hint: noPill > 0 ? `${noPill} لاعب جاهز لتفعيل حبة اليوم` : "تغطية ممتازة",
      },
      {
        id: "ready",
        icon: "⚔️",
        label: "جاهزية القتال (HP≥50% + أكل)",
        current: readyToFight,
        target: Math.ceil(total * 0.8),
        pct: total ? Math.min(100, Math.round((readyToFight / Math.max(1, Math.ceil(total * 0.8))) * 100)) : 0,
        hint: lowHp > 0 ? `${lowHp} لاعب يحتاج تعبئة صحة وأكل` : "الجبهة جاهزة",
      },
      {
        id: "work",
        icon: "🏭",
        label: "العمل اليومي (آخر 24 ساعة)",
        current: worked24h,
        target: Math.ceil(total * 0.85),
        pct: total ? Math.min(100, Math.round((worked24h / Math.max(1, Math.ceil(total * 0.85))) * 100)) : 0,
        hint: total - worked24h > 0 ? `${total - worked24h} لاعب لم يعمل اليوم` : "التزام كامل",
      },
      {
        id: "recruit",
        icon: "🪖",
        label: "نسبة التجنيد في الوحدات (MU)",
        current: total - noMu,
        target: Math.ceil(total * 0.9),
        pct: total ? Math.min(100, Math.round(((total - noMu) / Math.max(1, Math.ceil(total * 0.9))) * 100)) : 0,
        hint: noMu > 0 ? `${noMu} لاعب بدون وحدة عسكرية` : "الجميع مجنّد",
      },
    ];

    const mus = [...muMap.values()]
      .filter((m) => (m.members?.length || 0) > 0 || m.country === IRAQ_ID)
      .map((m) => {
        const memberIds: string[] = Array.isArray(m.members) ? m.members : [];
        const trackedMembers = memberIds.map((id) => playerById.get(id)).filter((x): x is ReturnType<typeof normalizePlayer> => !!x);
        const leader = playerById.get(m.user);
        return {
          _id: m._id,
          name: m.name || "وحدة عسكرية",
          avatarUrl: m.avatarUrl || null,
          isIraqMu: m.country === IRAQ_ID,
          level: Number(m?.leveling?.level ?? 1),
          monthlyDamages: Number(m?.leveling?.monthlyDamages ?? 0),
          mercenaryReputation: Number(m?.mercenaryReputation ?? 0),
          leaderId: m.user || null,
          leaderName: leader?.username || null,
          memberCount: memberIds.length,
          trackedCount: trackedMembers.length,
          activeCount: trackedMembers.filter((p) => p.isActive).length,
          buffedCount: trackedMembers.filter((p) => p.pillStatus === "buffed").length,
          debuffedCount: trackedMembers.filter((p) => p.pillStatus === "debuffed").length,
          readyCount: trackedMembers.filter((p) => p.readyToFight).length,
          trackedWeeklyDmg: trackedMembers.reduce((s, p) => s + p.weeklyDmg, 0),
          avgAttack: trackedMembers.length
            ? Math.round(trackedMembers.reduce((s, p) => s + p.attackTotal, 0) / trackedMembers.length)
            : 0,
          members: trackedMembers.sort((a, b) => b.weeklyDmg - a.weeklyDmg),
          createdAt: m.createdAt || null,
        };
      })
      .sort((a, b) => {
        if (a.isIraqMu !== b.isIraqMu) return a.isIraqMu ? -1 : 1;
        return (b.monthlyDamages || 0) - (a.monthlyDamages || 0) || b.memberCount - a.memberCount;
      })
      .slice(0, 35);

    const payload = {
      fetchedAt,
      source: "api2.warera.io/trpc",
      sampleMode: hasKey ? "full" : "lite",
      readiness: {
        sampledPlayers: total,
        activeNow,
        buffed,
        debuffed,
        noPill,
        readyToFight,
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
      dailyGoals,
      debuffTimeline: debuffTimelinePlayers.slice(0, 20),
      buffExpiringSoon: buffExpiringSoon.slice(0, 12),
      unrecruitedTop: unrecruitedTop.slice(0, 25),
      departedPlayers,
      recentArrivals: recentArrivals.slice(0, 25),
      mus,
      players,
    };

    cacheSet(CACHE_KEY, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذّر تحميل بيانات الجاهزية والوحدات", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
