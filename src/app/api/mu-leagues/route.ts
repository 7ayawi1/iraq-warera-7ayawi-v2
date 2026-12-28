import { NextRequest } from "next/server";
import { cacheGet, cacheSet, pickKey, upstreamHeaders } from "@/lib/warera";
import { MANAGED_COUNTRIES, IRAQ_ID } from "@/lib/countries";
import {
  fetchAllCountryUserIds,
  fetchAllGlobalMus,
  fetchFullUsersBatched,
  getMuCapacity,
  getMuDormLevel,
  trpcGetFast,
} from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_TTL_MS = 5 * 60 * 1000;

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

const tri = (lvl: unknown) => {
  const n = Math.max(0, Math.round(Number(lvl || 0)));
  return (n * (n + 1)) / 2;
};

function classifyBuild(u: AnyObj) {
  const s = u?.skills || {};
  const combatPts = COMBAT_SKILLS.reduce((sum, k) => sum + tri(s[k]?.level), 0);
  const ecoPts = ECO_SKILLS.reduce((sum, k) => sum + tri(s[k]?.level), 0);
  const lootPts = LOOT_SKILLS.reduce((sum, k) => sum + tri(s[k]?.level), 0);
  const totalPts = combatPts + ecoPts + lootPts;

  if (totalPts === 0) {
    return { type: "unallocated" as const, labelAr: "بدون توزيع", combatPct: 0, ecoPct: 0, lootPct: 0 };
  }

  const combatPct = Math.round((combatPts / totalPts) * 100);
  const ecoPct = Math.round((ecoPts / totalPts) * 100);
  const lootPct = Math.round((lootPts / totalPts) * 100);

  let type: "damage" | "eco" | "loot" | "hybrid" = "hybrid";
  let labelAr = "هايبرد";
  if (combatPts / totalPts > 0.5) {
    type = "damage";
    labelAr = "حربي";
  } else if (ecoPts / totalPts > 0.5) {
    type = "eco";
    labelAr = "اقتصادي";
  } else if (lootPts / totalPts > 0.5) {
    type = "loot";
    labelAr = "لوتر";
  }

  return { type, labelAr, combatPct, ecoPct, lootPct };
}

function getPillStatus(u: AnyObj): "buffed" | "debuffed" | "none" {
  const atk = u?.skills?.attack || {};
  if (Number(atk.buffsPercent ?? 0) > 0) return "buffed";
  if (Number(atk.debuffsPercent ?? 0) > 0) return "debuffed";
  return "none";
}

function divisionLabel(div: number): string {
  if (div === 15) return "Master (Div 15)";
  if (div >= 13) return `Diamond (Div ${div})`;
  if (div >= 10) return `Platinum (Div ${div})`;
  if (div >= 6) return `Gold (Div ${div})`;
  if (div >= 3) return `Silver (Div ${div})`;
  return `Bronze (Div ${div})`;
}

interface MemberItem {
  _id: string;
  username: string;
  avatarUrl: string | null;
  level: number;
  countryId: string | null;
  countryCode: string;
  isHomeCountry: boolean;
  isActive: boolean;
  pillStatus: "buffed" | "debuffed" | "none";
  weeklyDmg: number;
  totalDmg: number;
  build: {
    type: "damage" | "eco" | "loot" | "hybrid" | "unallocated";
    labelAr: string;
    combatPct: number;
    ecoPct: number;
    lootPct: number;
  };
  isOwner: boolean;
  isManager: boolean;
  isCommander: boolean;
  protected: boolean;
}

interface LeagueMuRow {
  _id: string;
  name: string;
  avatarUrl: string | null;
  countryId: string;
  countryCode: string;
  countryName: string;
  isManaged: boolean;
  leagueDivision: number;
  divisionRank: number;
  divisionTotal: number;
  gapToNextDmg: number;
  nextRivalName: string | null;
  weeklyDamages: number;
  totalDamages: number;
  globalRank: number | null;
  tier: string | null;
  memberCount: number;
  capacity: number;
  dormLevel: number;
  openSlots: number;
  leaderId: string | null;
  leaderName: string | null;
  mercenaryReputation: number;
  buildCounts?: {
    damage: number;
    eco: number;
    loot: number;
    hybrid: number;
    unallocated: number;
    inactive: number;
    active: number;
    buffed: number;
    foreignMembers: number;
  };
  members?: MemberItem[];
  trackedWeeklyDmg?: number;
}

interface TransferRec {
  id: string;
  kind: "fill" | "swap";
  countryCode: string;
  countryNameAr: string;
  targetMuId: string;
  targetMuName: string;
  targetMuAvatar: string | null;
  targetDivision: number;
  targetOpenSlotsBefore: number;
  sourceMuId: string | null;
  sourceMuName: string;
  sourceDivision: number | null;
  incoming: {
    _id: string;
    username: string;
    avatarUrl: string | null;
    level: number;
    weeklyDmg: number;
    combatPct: number;
    isActive: boolean;
    pillStatus: string;
    fromUnrecruited: boolean;
  };
  outgoing: {
    _id: string;
    username: string;
    avatarUrl: string | null;
    level: number;
    weeklyDmg: number;
    buildType: string;
    buildLabelAr: string;
    isActive: boolean;
    reasonTag: string;
  } | null;
  netDmgGain: number;
  muDmgBefore: number;
  muDmgAfter: number;
  rankBefore: number;
  rankAfter: number;
  ranksGained: number;
  divisionTotal: number;
  gapBefore: number;
  gapAfter: number;
  closesGapToNext: boolean;
  reason: string;
}

function getRankInDivision(
  divList: Array<{ _id: string; name: string; weeklyDamages: number }>,
  muId: string,
  simulatedDmg: number,
): { rank: number; gapToNext: number; nextName: string | null } {
  const virtual = divList
    .map((x) => ({
      _id: x._id,
      name: x.name,
      dmg: x._id === muId ? simulatedDmg : x.weeklyDamages,
    }))
    .sort((a, b) => b.dmg - a.dmg);
  const idx = virtual.findIndex((x) => x._id === muId);
  if (idx < 0) return { rank: virtual.length, gapToNext: 0, nextName: null };
  const prev = idx > 0 ? virtual[idx - 1] : null;
  return {
    rank: idx + 1,
    gapToNext: prev ? Math.max(0, Math.round(prev.dmg - simulatedDmg)) : 0,
    nextName: prev ? prev.name : null,
  };
}

function buildRecommendationsForCountry(
  countryCode: string,
  countryNameAr: string,
  countryId: string,
  countryMus: LeagueMuRow[],
  unrecruitedUsers: AnyObj[],
  divGlobalLists: Map<number, Array<{ _id: string; name: string; weeklyDamages: number }>>,
): TransferRec[] {
  const recs: TransferRec[] = [];

  // Rank target MUs by competitive importance (highest division, then weekly dmg)
  const prioritized = [...countryMus]
    .filter((m) => m.weeklyDamages > 0 || m.memberCount >= 3 || m.leagueDivision > 0)
    .sort((a, b) => b.leagueDivision - a.leagueDivision || b.weeklyDamages - a.weeklyDamages);

  if (!prioritized.length) return recs;

  const muById = new Map<string, LeagueMuRow>();
  for (const m of countryMus) muById.set(m._id, m);

  // Track simulated damage & open slots across recommendations so we don't double-assign anyone
  const simDmg = new Map<string, number>();
  const simSlots = new Map<string, number>();
  for (const m of countryMus) {
    simDmg.set(m._id, m.weeklyDamages);
    simSlots.set(m._id, m.openSlots);
  }

  const movedUsers = new Set<string>();
  const removedUsers = new Set<string>();

  // Build combat candidate pool (strictly damage >50% residing in this country)
  interface CombatCandidate {
    _id: string;
    username: string;
    avatarUrl: string | null;
    level: number;
    weeklyDmg: number;
    combatPct: number;
    isActive: boolean;
    pillStatus: string;
    sourceMuId: string | null;
    sourceMuName: string;
    sourceDivision: number | null;
    sourceMuDmg: number;
    fromUnrecruited: boolean;
  }

  const candidates: CombatCandidate[] = [];
  const seenCand = new Set<string>();

  // 1) Unrecruited combat players in this country
  for (const u of unrecruitedUsers) {
    if (!u?._id || u.country !== countryId || u.mu || seenCand.has(u._id)) continue;
    const b = classifyBuild(u);
    if (b.type !== "damage") continue;
    const wkDmg = Number(u?.rankings?.weeklyUserDamages?.value ?? 0);
    const lvl = Number(u?.leveling?.level ?? u?.level ?? 0);
    if (wkDmg < 50_000 && lvl < 20) continue;
    seenCand.add(u._id);
    candidates.push({
      _id: u._id,
      username: u.username || "—",
      avatarUrl: u.avatarUrl || null,
      level: lvl,
      weeklyDmg: wkDmg,
      combatPct: b.combatPct,
      isActive: Boolean(u.isActive),
      pillStatus: getPillStatus(u),
      sourceMuId: null,
      sourceMuName: "بدون وحدة عسكرية",
      sourceDivision: null,
      sourceMuDmg: 0,
      fromUnrecruited: true,
    });
  }

  // 2) Combat players currently inside LOWER-priority MUs in the SAME country (never owners/managers)
  for (const mu of countryMus) {
    for (const mem of mu.members || []) {
      if (mem.protected || !mem.isHomeCountry || seenCand.has(mem._id)) continue;
      if (mem.build.type !== "damage") continue;
      if (mem.weeklyDmg < 50_000 && mem.level < 20) continue;
      seenCand.add(mem._id);
      candidates.push({
        _id: mem._id,
        username: mem.username,
        avatarUrl: mem.avatarUrl,
        level: mem.level,
        weeklyDmg: mem.weeklyDmg,
        combatPct: mem.build.combatPct,
        isActive: mem.isActive,
        pillStatus: mem.pillStatus,
        sourceMuId: mu._id,
        sourceMuName: mu.name,
        sourceDivision: mu.leagueDivision,
        sourceMuDmg: mu.weeklyDamages,
        fromUnrecruited: false,
      });
    }
  }

  // Sort strongest fighters first (weekly DMG desc, then active, then level)
  candidates.sort(
    (a, b) =>
      b.weeklyDmg - a.weeklyDmg ||
      Number(b.isActive) - Number(a.isActive) ||
      b.level - a.level,
  );

  // Only consider top competitive targets per country (keep noise minimal and actionable)
  const targets = prioritized.slice(0, 8);

  const canPullFrom = (cand: CombatCandidate, target: LeagueMuRow): boolean => {
    if (movedUsers.has(cand._id) || removedUsers.has(cand._id)) return false;
    if (cand.fromUnrecruited) return true;
    if (cand.sourceMuId === target._id) return false;
    const srcDiv = cand.sourceDivision ?? -1;
    // Never poach fighters from a higher-division MU
    if (srcDiv > target.leagueDivision) return false;
    // If same division, only pull from a substantially weaker MU so we don't cannibalize a rival ally
    if (srcDiv === target.leagueDivision && cand.sourceMuDmg >= target.weeklyDamages * 0.78) return false;
    return true;
  };

  for (const target of targets) {
    const divList = divGlobalLists.get(target.leagueDivision) || [];

    // --- Phase A: Fill open slots with strongest eligible combat players ---
    let openNow = simSlots.get(target._id) ?? target.openSlots;
    let fillCount = 0;
    while (openNow > 0 && fillCount < 4) {
      const picked = candidates.find((c) => canPullFrom(c, target));
      if (!picked) break;

      const beforeDmg = simDmg.get(target._id) ?? target.weeklyDamages;
      const afterDmg = beforeDmg + picked.weeklyDmg;
      const rb = getRankInDivision(divList, target._id, beforeDmg);
      const ra = getRankInDivision(divList, target._id, afterDmg);

      const reason = picked.fromUnrecruited
        ? `مقعد شاغر — لاعب حربي (${picked.combatPct}%) غير منضم لأي وحدة`
        : `ترقية لاعب حربي من وحدة أضعف (Div ${picked.sourceDivision ?? 0}) إلى وحدة منافسة (Div ${target.leagueDivision})`;

      recs.push({
        id: `fill:${target._id}:${picked._id}`,
        kind: "fill",
        countryCode,
        countryNameAr,
        targetMuId: target._id,
        targetMuName: target.name,
        targetMuAvatar: target.avatarUrl,
        targetDivision: target.leagueDivision,
        targetOpenSlotsBefore: openNow,
        sourceMuId: picked.sourceMuId,
        sourceMuName: picked.sourceMuName,
        sourceDivision: picked.sourceDivision,
        incoming: {
          _id: picked._id,
          username: picked.username,
          avatarUrl: picked.avatarUrl,
          level: picked.level,
          weeklyDmg: picked.weeklyDmg,
          combatPct: picked.combatPct,
          isActive: picked.isActive,
          pillStatus: picked.pillStatus,
          fromUnrecruited: picked.fromUnrecruited,
        },
        outgoing: null,
        netDmgGain: Math.round(picked.weeklyDmg),
        muDmgBefore: Math.round(beforeDmg),
        muDmgAfter: Math.round(afterDmg),
        rankBefore: rb.rank,
        rankAfter: ra.rank,
        ranksGained: Math.max(0, rb.rank - ra.rank),
        divisionTotal: divList.length || target.divisionTotal,
        gapBefore: rb.gapToNext,
        gapAfter: ra.gapToNext,
        closesGapToNext: rb.gapToNext > 0 && ra.gapToNext < rb.gapToNext,
        reason,
      });

      movedUsers.add(picked._id);
      simDmg.set(target._id, afterDmg);
      openNow--;
      simSlots.set(target._id, openNow);
      fillCount++;
    }

    // --- Phase B: Tactical Eco / Inactive Swap (only if MU is full OR weak Eco slots exist) ---
    const members = target.members || [];
    const memberDmgs = members.map((m) => m.weeklyDmg).sort((a, b) => a - b);
    const medianDmg = memberDmgs.length ? memberDmgs[Math.floor(memberDmgs.length / 2)] : 0;

    // Prioritize swapping out: eco/unallocated/inactive non-protected members with lowest weekly damage
    const removable = members
      .filter((m) => {
        if (m.protected || removedUsers.has(m._id) || movedUsers.has(m._id)) return false;
        const isNonCombat = m.build.type === "eco" || m.build.type === "unallocated" || m.build.type === "loot";
        const isVeryWeak = m.weeklyDmg < Math.max(100_000, medianDmg * 0.25);
        return isNonCombat || !m.isActive || isVeryWeak;
      })
      .sort((a, b) => {
        const pri = (x: MemberItem) => {
          if (x.build.type === "eco" && !x.isActive) return 0;
          if (x.build.type === "eco") return 1;
          if (x.build.type === "unallocated") return 2;
          if (!x.isActive) return 3;
          if (x.build.type === "loot") return 4;
          return 5;
        };
        return pri(a) - pri(b) || a.weeklyDmg - b.weeklyDmg;
      });

    let swapCount = 0;
    const maxSwaps = openNow === 0 ? 4 : 2;
    for (const outMem of removable) {
      if (swapCount >= maxSwaps) break;

      const minGain = Math.max(80_000, outMem.weeklyDmg * 0.5);
      const picked = candidates.find(
        (c) =>
          canPullFrom(c, target) &&
          (c.isActive || c.weeklyDmg > outMem.weeklyDmg * 2) &&
          c.weeklyDmg - outMem.weeklyDmg >= minGain,
      );
      if (!picked) continue;

      const beforeDmg = simDmg.get(target._id) ?? target.weeklyDamages;
      const netGain = picked.weeklyDmg - outMem.weeklyDmg;
      const afterDmg = beforeDmg + netGain;
      const rb = getRankInDivision(divList, target._id, beforeDmg);
      const ra = getRankInDivision(divList, target._id, afterDmg);

      const reasonTag =
        outMem.build.type === "eco"
          ? "اقتصادي (Eco)"
          : outMem.build.type === "unallocated"
            ? "بدون توزيع"
            : !outMem.isActive
              ? "خامل حالياً"
              : outMem.build.type === "loot"
                ? "لوتر ضعيف الضرر"
                : "ضرر أسبوعي منخفض";

      const reason =
        outMem.build.type === "eco"
          ? `استبدال عضو اقتصادي بضرر محدود بمقاتل حربي (${picked.combatPct}%) لرفع تصنيف الوحدة في Div ${target.leagueDivision}`
          : `استبدال (${reasonTag}) بمقاتل حربي نشط لتقوية الضرر الأسبوعي`;

      recs.push({
        id: `swap:${target._id}:${outMem._id}:${picked._id}`,
        kind: "swap",
        countryCode,
        countryNameAr,
        targetMuId: target._id,
        targetMuName: target.name,
        targetMuAvatar: target.avatarUrl,
        targetDivision: target.leagueDivision,
        targetOpenSlotsBefore: openNow,
        sourceMuId: picked.sourceMuId,
        sourceMuName: picked.sourceMuName,
        sourceDivision: picked.sourceDivision,
        incoming: {
          _id: picked._id,
          username: picked.username,
          avatarUrl: picked.avatarUrl,
          level: picked.level,
          weeklyDmg: picked.weeklyDmg,
          combatPct: picked.combatPct,
          isActive: picked.isActive,
          pillStatus: picked.pillStatus,
          fromUnrecruited: picked.fromUnrecruited,
        },
        outgoing: {
          _id: outMem._id,
          username: outMem.username,
          avatarUrl: outMem.avatarUrl,
          level: outMem.level,
          weeklyDmg: outMem.weeklyDmg,
          buildType: outMem.build.type,
          buildLabelAr: outMem.build.labelAr,
          isActive: outMem.isActive,
          reasonTag,
        },
        netDmgGain: Math.round(netGain),
        muDmgBefore: Math.round(beforeDmg),
        muDmgAfter: Math.round(afterDmg),
        rankBefore: rb.rank,
        rankAfter: ra.rank,
        ranksGained: Math.max(0, rb.rank - ra.rank),
        divisionTotal: divList.length || target.divisionTotal,
        gapBefore: rb.gapToNext,
        gapAfter: ra.gapToNext,
        closesGapToNext: rb.gapToNext > 0 && ra.gapToNext < rb.gapToNext,
        reason,
      });

      movedUsers.add(picked._id);
      removedUsers.add(outMem._id);
      simDmg.set(target._id, afterDmg);
      swapCount++;
    }
  }

  return recs.sort(
    (a, b) =>
      (b.ranksGained > 0 ? 1 : 0) - (a.ranksGained > 0 ? 1 : 0) ||
      b.ranksGained - a.ranksGained ||
      b.targetDivision - a.targetDivision ||
      b.netDmgGain - a.netDmgGain,
  );
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const force = sp.get("refresh") === "1";
  const cacheKey = "coalition:mu-leagues:v1";

  if (!force) {
    const hit = cacheGet<AnyObj>(cacheKey);
    if (hit) return Response.json({ ...hit, cacheStatus: "HIT" }, { headers: { "Cache-Control": "public, max-age=120" } });
  }

  const headers = upstreamHeaders(pickKey(req));
  const managedIds = new Set(MANAGED_COUNTRIES.map((c) => c.id));
  const managedById = new Map(MANAGED_COUNTRIES.map((c) => [c.id, c]));

  try {
    const [globalMus, countriesResp] = await Promise.all([
      fetchAllGlobalMus(headers, force),
      cacheGet<AnyObj[]>("meta:countries") ?? trpcGetFast("country.getAllCountries", undefined, headers, 12000),
    ]);

    const countries: AnyObj[] = Array.isArray(countriesResp) ? countriesResp : [];
    if (countries.length) cacheSet("meta:countries", countries, 15 * 60 * 1000);
    const countryMap = new Map<string, AnyObj>();
    for (const c of countries) if (c?._id) countryMap.set(c._id, c);

    // Build global division standings (0..15) so rivals are accurate
    const divBuckets = new Map<number, AnyObj[]>();
    for (const m of globalMus) {
      if (typeof m?.leagueDivision !== "number") continue;
      const d = m.leagueDivision;
      const wk = Number(m?.rankings?.muWeeklyDamages?.value ?? 0);
      const memCnt = Array.isArray(m?.members) ? m.members.length : 0;
      if (wk <= 0 && memCnt === 0) continue;
      if (!divBuckets.has(d)) divBuckets.set(d, []);
      divBuckets.get(d)!.push(m);
    }

    const divGlobalLists = new Map<number, Array<{ _id: string; name: string; weeklyDamages: number }>>();
    for (const [d, list] of divBuckets.entries()) {
      list.sort(
        (a, b) =>
          Number(b?.rankings?.muWeeklyDamages?.value ?? 0) - Number(a?.rankings?.muWeeklyDamages?.value ?? 0) ||
          (Array.isArray(b?.members) ? b.members.length : 0) - (Array.isArray(a?.members) ? a.members.length : 0),
      );
      divGlobalLists.set(
        d,
        list.map((m) => ({
          _id: String(m._id),
          name: String(m.name || "Military Unit"),
          weeklyDamages: Number(m?.rankings?.muWeeklyDamages?.value ?? 0),
        })),
      );
    }

    // Active coalition MUs across IQ, LB, SA, AE, OM
    const coalitionMusRaw = globalMus.filter(
      (m) =>
        m &&
        managedIds.has(m.country) &&
        ((Array.isArray(m.members) && m.members.length > 0) || Number(m?.rankings?.muWeeklyDamages?.value ?? 0) > 0),
    );

    // Collect all member IDs + owner IDs of coalition MUs
    const memberIdsToFetch = new Set<string>();
    for (const m of coalitionMusRaw) {
      if (typeof m.user === "string" && /^[a-f0-9]{24}$/i.test(m.user)) memberIdsToFetch.add(m.user);
      for (const mid of Array.isArray(m.members) ? m.members : []) {
        if (typeof mid === "string" && /^[a-f0-9]{24}$/i.test(mid)) memberIdsToFetch.add(mid);
      }
    }

    // Fetch unrecruited citizens from the 4 smaller proxy states + Iraq (reusing cached Iraq roster when available!)
    const rosterPerCountry = new Map<string, string[]>();
    await Promise.all(
      MANAGED_COUNTRIES.map(async (mc) => {
        try {
          if (mc.id === IRAQ_ID) {
            const cachedIraqRoster = cacheGet<AnyObj[]>(`roster:all:${IRAQ_ID}:v2`);
            if (cachedIraqRoster?.length) {
              rosterPerCountry.set(
                mc.id,
                cachedIraqRoster.map((u) => u?._id).filter((x): x is string => typeof x === "string"),
              );
              return;
            }
          }
          const stubs = await fetchAllCountryUserIds(mc.id, headers, false);
          rosterPerCountry.set(
            mc.id,
            stubs.map((u) => u?._id).filter((x): x is string => typeof x === "string"),
          );
        } catch {
          rosterPerCountry.set(mc.id, []);
        }
      }),
    );

    // Combine member IDs + proxy citizens + cached Iraq fullusers for unrecruited scanning
    const unrecruitedPoolIds = new Set<string>();
    const alreadyInAnyMu = new Set<string>();
    for (const m of globalMus) {
      for (const mid of Array.isArray(m?.members) ? m.members : []) {
        if (typeof mid === "string") alreadyInAnyMu.add(mid);
      }
    }

    for (const mc of MANAGED_COUNTRIES) {
      const ids = rosterPerCountry.get(mc.id) || [];
      for (const id of ids) {
        if (!alreadyInAnyMu.has(id)) {
          // For Iraq, cap newly-fetched unrecruited profiles to keep response ultra fast (cached fullusers are always checked below!)
          if (mc.id === IRAQ_ID) {
            if (cacheGet(`fulluser:${id}`)) unrecruitedPoolIds.add(id);
          } else {
            unrecruitedPoolIds.add(id);
          }
        }
      }
    }
    // Also grab up to 200 most recent unrecruited Iraqi IDs if we haven't cached Iraq fullusers yet
    const iraqRoster = rosterPerCountry.get(IRAQ_ID) || [];
    let iraqAdded = 0;
    for (const id of iraqRoster) {
      if (iraqAdded >= 120) break;
      if (!alreadyInAnyMu.has(id) && !unrecruitedPoolIds.has(id)) {
        unrecruitedPoolIds.add(id);
        iraqAdded++;
      }
    }

    const allUserIds = [...new Set([...memberIdsToFetch, ...unrecruitedPoolIds])];
    const fullUserMap = await fetchFullUsersBatched(allUserIds, headers, false);

    // Build enriched coalition MU rows
    const coalitionMus: LeagueMuRow[] = coalitionMusRaw
      .map((m) => {
        const div = typeof m.leagueDivision === "number" ? m.leagueDivision : 0;
        const divList = divGlobalLists.get(div) || [];
        const wkDmg = Number(m?.rankings?.muWeeklyDamages?.value ?? 0);
        const totalDmg = Number(m?.rankings?.muDamages?.value ?? 0);
        const rankInfo = getRankInDivision(divList, m._id, wkDmg);

        const mc = managedById.get(m.country)!;
        const memberIds: string[] = Array.isArray(m.members) ? m.members : [];
        const managersSet = new Set<string>(Array.isArray(m?.roles?.managers) ? m.roles.managers : []);
        const commandersSet = new Set<string>(Array.isArray(m?.roles?.commanders) ? m.roles.commanders : []);
        const ownerId = typeof m.user === "string" ? m.user : null;

        const members: MemberItem[] = memberIds
          .map((id) => {
            const u = fullUserMap.get(id);
            const cObj = u?.country ? countryMap.get(u.country) : null;
            const build = u
              ? classifyBuild(u)
              : { type: "unallocated" as const, labelAr: "غير محمّل", combatPct: 0, ecoPct: 0, lootPct: 0 };
            const isOwner = id === ownerId;
            const isManager = managersSet.has(id);
            const isCommander = commandersSet.has(id);
            return {
              _id: id,
              username: u?.username || `لاعب_${id.slice(-4)}`,
              avatarUrl: u?.avatarUrl || null,
              level: Number(u?.leveling?.level ?? u?.level ?? 0),
              countryId: u?.country || null,
              countryCode: String(cObj?.code || mc.code).toLowerCase(),
              isHomeCountry: !u?.country || u.country === m.country,
              isActive: Boolean(u?.isActive),
              pillStatus: u ? getPillStatus(u) : "none",
              weeklyDmg: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
              totalDmg: Number(u?.stats?.damagesCount ?? u?.rankings?.userDamages?.value ?? 0),
              build,
              isOwner,
              isManager,
              isCommander,
              protected: isOwner || isManager,
            };
          })
          .sort((a, b) => b.weeklyDmg - a.weeklyDmg || b.level - a.level);

        const buildCounts = {
          damage: members.filter((x) => x.build.type === "damage").length,
          eco: members.filter((x) => x.build.type === "eco").length,
          loot: members.filter((x) => x.build.type === "loot").length,
          hybrid: members.filter((x) => x.build.type === "hybrid").length,
          unallocated: members.filter((x) => x.build.type === "unallocated").length,
          inactive: members.filter((x) => !x.isActive).length,
          active: members.filter((x) => x.isActive).length,
          buffed: members.filter((x) => x.pillStatus === "buffed").length,
          foreignMembers: members.filter((x) => !x.isHomeCountry).length,
        };

        const cap = getMuCapacity(m);
        const dormLevel = getMuDormLevel(m);
        const leaderUser = ownerId ? fullUserMap.get(ownerId) : null;

        return {
          _id: String(m._id),
          name: String(m.name || "وحدة عسكرية"),
          avatarUrl: m.avatarUrl || null,
          countryId: mc.id,
          countryCode: mc.code,
          countryName: mc.nameAr,
          isManaged: true,
          leagueDivision: div,
          divisionRank: rankInfo.rank,
          divisionTotal: divList.length || 1,
          gapToNextDmg: rankInfo.gapToNext,
          nextRivalName: rankInfo.nextName,
          weeklyDamages: Math.round(wkDmg),
          totalDamages: Math.round(totalDmg),
          globalRank: m?.rankings?.muWeeklyDamages?.rank ?? null,
          tier: m?.rankings?.muWeeklyDamages?.tier ?? null,
          memberCount: memberIds.length,
          capacity: cap,
          dormLevel,
          openSlots: Math.max(0, cap - memberIds.length),
          leaderId: ownerId,
          leaderName: leaderUser?.username || null,
          mercenaryReputation: Number(m?.mercenaryReputation ?? 0),
          buildCounts,
          members,
          trackedWeeklyDmg: members.reduce((s, x) => s + x.weeklyDmg, 0),
        };
      })
      .sort((a, b) => b.leagueDivision - a.leagueDivision || b.weeklyDamages - a.weeklyDamages);

    // Build global division standings arrays (lightweight) for the league explorer view
    const divisionsSummary: Array<{
      division: number;
      label: string;
      totalUnits: number;
      coalitionUnitsCount: number;
      topUnits: Array<{
        _id: string;
        name: string;
        avatarUrl: string | null;
        countryCode: string;
        countryName: string;
        isManaged: boolean;
        divisionRank: number;
        weeklyDamages: number;
        globalRank: number | null;
        tier: string | null;
        memberCount: number;
        capacity: number;
      }>;
    }> = [];

    for (let d = 15; d >= 0; d--) {
      const list = divBuckets.get(d) || [];
      if (!list.length) continue;
      const topUnits = list.slice(0, d >= 12 ? 30 : 25).map((m, idx) => {
        const cObj = countryMap.get(m.country);
        const mc = managedById.get(m.country);
        return {
          _id: String(m._id),
          name: String(m.name || "Military Unit"),
          avatarUrl: m.avatarUrl || null,
          countryCode: String(mc?.code || cObj?.code || "").toLowerCase(),
          countryName: String(mc?.nameAr || cObj?.name || "—"),
          isManaged: Boolean(mc),
          divisionRank: idx + 1,
          weeklyDamages: Math.round(Number(m?.rankings?.muWeeklyDamages?.value ?? 0)),
          globalRank: m?.rankings?.muWeeklyDamages?.rank ?? null,
          tier: m?.rankings?.muWeeklyDamages?.tier ?? null,
          memberCount: Array.isArray(m.members) ? m.members.length : 0,
          capacity: getMuCapacity(m),
        };
      });
      // Always include coalition units inside this division even if outside top 25
      const inTop = new Set(topUnits.map((x) => x._id));
      for (const cm of coalitionMus) {
        if (cm.leagueDivision === d && !inTop.has(cm._id)) {
          topUnits.push({
            _id: cm._id,
            name: cm.name,
            avatarUrl: cm.avatarUrl,
            countryCode: cm.countryCode,
            countryName: cm.countryName,
            isManaged: true,
            divisionRank: cm.divisionRank,
            weeklyDamages: cm.weeklyDamages,
            globalRank: cm.globalRank,
            tier: cm.tier,
            memberCount: cm.memberCount,
            capacity: cm.capacity,
          });
        }
      }
      topUnits.sort((a, b) => a.divisionRank - b.divisionRank);
      divisionsSummary.push({
        division: d,
        label: divisionLabel(d),
        totalUnits: list.length,
        coalitionUnitsCount: coalitionMus.filter((x) => x.leagueDivision === d).length,
        topUnits,
      });
    }

    // Build same-country smart combat transfer & eco-swap recommendations
    const unrecruitedAll = [...fullUserMap.values()].filter((u) => u?._id && !u.mu);
    const recommendations: TransferRec[] = [];
    for (const mc of MANAGED_COUNTRIES) {
      const countryMus = coalitionMus.filter((m) => m.countryId === mc.id);
      const recs = buildRecommendationsForCountry(
        mc.code,
        mc.nameAr,
        mc.id,
        countryMus,
        unrecruitedAll,
        divGlobalLists,
      );
      recommendations.push(...recs);
    }

    const payload = {
      fetchedAt: Date.now(),
      countries: MANAGED_COUNTRIES.map((mc) => ({
        id: mc.id,
        code: mc.code,
        nameAr: mc.nameAr,
        isProxy: mc.isProxy,
        defaultEnabled: mc.code !== "om", // default: Iraq, Lebanon, Saudi Arabia, UAE (+ 1-click Oman toggle)
        muCount: coalitionMus.filter((m) => m.countryCode === mc.code).length,
        activeMembers: coalitionMus.filter((m) => m.countryCode === mc.code).reduce((s, m) => s + m.memberCount, 0),
        openSlots: coalitionMus.filter((m) => m.countryCode === mc.code).reduce((s, m) => s + m.openSlots, 0),
        weeklyDamages: coalitionMus.filter((m) => m.countryCode === mc.code).reduce((s, m) => s + m.weeklyDamages, 0),
      })),
      coalitionMus,
      divisions: divisionsSummary,
      recommendations: recommendations.sort(
        (a, b) =>
          (b.ranksGained > 0 ? 1 : 0) - (a.ranksGained > 0 ? 1 : 0) ||
          b.targetDivision - a.targetDivision ||
          b.netDmgGain - a.netDmgGain,
      ),
      stats: {
        totalCoalitionMus: coalitionMus.length,
        totalOpenSlots: coalitionMus.reduce((s, m) => s + m.openSlots, 0),
        totalRecommendations: recommendations.length,
        fillRecommendations: recommendations.filter((r) => r.kind === "fill").length,
        swapRecommendations: recommendations.filter((r) => r.kind === "swap").length,
        rankUpRecommendations: recommendations.filter((r) => r.ranksGained > 0).length,
        totalPotentialDmgGain: recommendations.reduce((s, r) => s + r.netDmgGain, 0),
      },
      apiNote: "API WarEra العام يوفّر leagueDivision (0–15) والضرر الأسبوعي والترتيب العالمي؛ تقسيم المجموعتين الداخلي وقيمة POT غير متاحة في الـ API العام.",
    };

    cacheSet(cacheKey, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: force ? "REFRESHED" : "MISS" }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json(
      { error: "تعذّر تحميل دوري الوحدات العسكرية ومقترحات النقل", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
