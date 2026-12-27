import { NextRequest } from "next/server";
import { cacheGet, cacheSet, mapLimit, pickKey, upstreamHeaders } from "@/lib/warera";
import {
  IRAQ_ID,
  computeMuRecommendations,
  fetchAllIraqDonations,
  fetchAllIraqMus,
  fetchAllIraqUserIds,
  fetchFullUsersBatched,
  trpcGetFast,
} from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_KEY = "iraq:phase1:newcomers:v3";
const CACHE_TTL_MS = 6 * 60 * 1000;

type AnyObj = Record<string, any>;

function itemTier(code: string | undefined | null): number {
  const m = String(code || "").match(/(\d+)$/);
  return m ? Number(m[1]) : 1;
}

function auditNewcomer(u: AnyObj, eq?: AnyObj | null) {
  const level = Number(u?.leveling?.level ?? 0);
  const skills = u?.skills || {};
  const casesOpened = Number(u?.rankings?.userCasesOpened?.value ?? 0);
  const wealth = Number(u?.rankings?.userWealth?.value ?? 0);
  const totalDmg = Number(u?.stats?.damagesCount ?? 0);
  const weeklyDmg = Number(u?.rankings?.weeklyUserDamages?.value ?? 0);
  const lastConn = u?.dates?.lastConnectionAt || null;
  const hoursInactive = lastConn ? (Date.now() - new Date(lastConn).getTime()) / 36e5 : null;

  const issues: { code: string; severity: "high" | "medium" | "low"; label: string; detail: string }[] = [];

  if (casesOpened >= 5 && level <= 25) {
    issues.push({
      code: "opened_cases",
      severity: casesOpened >= 20 ? "high" : "medium",
      label: "فتح صناديق بدل بيعها",
      detail: `فتح ${casesOpened} صندوق بمستوى ${level} — بيع الصناديق بالبداية يعطي سيولة أسرع.`,
    });
  } else if (casesOpened > 0 && level <= 15) {
    issues.push({
      code: "opened_cases",
      severity: "low",
      label: "فتح صناديق مبكراً",
      detail: `فتح ${casesOpened} صندوق بمستوى ${level}.`,
    });
  }

  const highTierGear: string[] = [];
  if (eq && typeof eq === "object") {
    for (const slot of ["weapon", "helmet", "chest", "pants", "boots", "gloves"]) {
      const item = eq[slot];
      if (item?.code && itemTier(item.code) >= 3 && level <= 22) highTierGear.push(item.code);
    }
    if (highTierGear.length > 0) {
      issues.push({
        code: "expensive_gear",
        severity: highTierGear.length >= 2 ? "high" : "medium",
        label: "عتاد غالي بالبداية",
        detail: `مجهز بقطع T3+ (${highTierGear.join(", ")}) بمستوى ${level}.`,
      });
    }
  }

  const mgmtLvl = Number(skills?.management?.level ?? 0);
  const compLvl = Number(skills?.companies?.level ?? 0);
  const atkLvl = Number(skills?.attack?.level ?? 0);
  const hpLvl = Number(skills?.health?.level ?? 0);
  const prodLvl = Number(skills?.production?.level ?? 0);
  const skillLevels = Object.values(skills)
    .map((x) => Number((x as AnyObj)?.level ?? 0))
    .filter((v) => v > 0);
  const leveledSkillsCount = skillLevels.length;

  if (level <= 20 && (mgmtLvl >= 2 || compLvl >= 2) && atkLvl === 0 && prodLvl === 0) {
    issues.push({
      code: "skill_mismatch",
      severity: "high",
      label: "توزيع مهارات غلط",
      detail: `رفع إدارة/شركات (إدارة ${mgmtLvl}، شركات ${compLvl}) قبل الهجوم أو الإنتاج.`,
    });
  } else if (level <= 18 && leveledSkillsCount >= 5 && Math.max(...skillLevels, 0) <= 2) {
    issues.push({
      code: "skill_mismatch",
      severity: "medium",
      label: "تشتيت نقاط المهارات",
      detail: `وزع النقاط على ${leveledSkillsCount} مهارات مختلفة بدون تخصص واضح.`,
    });
  } else if (level >= 10 && totalDmg > 10000 && atkLvl === 0 && hpLvl === 0) {
    issues.push({
      code: "skill_mismatch",
      severity: "low",
      label: "بدون تطوير هجوم/صحة",
      detail: `بدأ القتال (${Math.round(totalDmg / 1000)}K ضرر) لكن الهجوم والصحة مستوى 0.`,
    });
  }

  if (level >= 5 && !u.mu) {
    issues.push({
      code: "no_mu",
      severity: "medium",
      label: "بدون وحدة عسكرية",
      detail: `وصل مستوى ${level} وما انضم لأي وحدة عسكرية (MU).`,
    });
  }

  if (level >= 12 && wealth > 0 && wealth < 1500) {
    issues.push({
      code: "low_wealth",
      severity: "low",
      label: "ثروة ضعيفة جداً",
      detail: `الثروة ${Math.round(wealth)} فقط عند مستوى ${level}.`,
    });
  }

  if (hoursInactive !== null && hoursInactive > 48) {
    issues.push({
      code: "inactive",
      severity: hoursInactive > 168 ? "high" : "low",
      label: "منقطع عن اللعبة",
      detail: `آخر ظهور قبل ${Math.round(hoursInactive / 24)} يوم.`,
    });
  }

  return {
    _id: u._id,
    username: u.username || "—",
    avatarUrl: u.avatarUrl || null,
    isActive: !!u.isActive,
    level,
    createdAt: u.createdAt || null,
    lastConnectionAt: lastConn,
    hoursInactive: hoursInactive !== null ? Math.round(hoursInactive * 10) / 10 : null,
    muId: u.mu || null,
    recommendedMu: null as AnyObj | null,
    recommendationStatus: null as "assigned" | "full" | null,
    casesOpened,
    wealth: Math.round(wealth * 100) / 100,
    totalDmg,
    weeklyDmg,
    attackTotal: Number(skills?.attack?.total ?? 0),
    attackLevel: atkLvl,
    healthLevel: hpLvl,
    prodLevel: prodLvl,
    mgmtLevel: mgmtLvl,
    compLevel: compLvl,
    leveledSkillsCount,
    highTierGear,
    weaponCode: eq?.weapon?.code || null,
    issues,
    hasIssues: issues.length > 0,
    highCount: issues.filter((i) => i.severity === "high").length,
  };
}

export async function GET(req: NextRequest) {
  const force = req.nextUrl.searchParams.get("refresh") === "1";
  if (!force) {
    const cached = cacheGet<AnyObj>(CACHE_KEY);
    if (cached) return Response.json({ ...cached, cacheStatus: "HIT" });
  }

  const key = pickKey(req);
  const headers = upstreamHeaders(key);
  const fetchedAt = Date.now();

  try {
    // 1. Fetch ALL Iraqi citizens, ALL donations, and ALL Iraqi MUs in parallel (NO artificial caps!)
    const [allRoster, donAllResp, iraqMusList] = await Promise.all([
      fetchAllIraqUserIds(headers, force),
      fetchAllIraqDonations(headers, force),
      fetchAllIraqMus(headers, force),
    ]);

    const allIds = allRoster.map((x) => x?._id).filter(Boolean);
    const fullUserMap = await fetchFullUsersBatched(allIds, headers, force);
    const allIraqUsers = [...fullUserMap.values()].filter((u) => u && u.country === IRAQ_ID);

    // 2. Check gear for newcomer-range players (level 3..25, active recently, up to 160 for speed)
    const gearCheckTargets = allIraqUsers
      .filter((u) => {
        const lvl = Number(u?.leveling?.level ?? 0);
        return lvl >= 3 && lvl <= 25;
      })
      .sort((a, b) => new Date(b?.dates?.lastConnectionAt || 0).getTime() - new Date(a?.dates?.lastConnectionAt || 0).getTime())
      .slice(0, key ? 160 : 80);

    const eqMap = new Map<string, AnyObj>();
    await mapLimit(gearCheckTargets, key ? 10 : 6, async (u) => {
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

    // Audit ALL Iraqi citizens (no 160 cap!)
    const newcomers = allIraqUsers
      .map((u) => auditNewcomer(u, eqMap.get(u._id)))
      .sort((a, b) => b.highCount - a.highCount || b.issues.length - a.issues.length || b.level - a.level);

    // 3. Round-robin MU recommendation for ALL players without a MU (capacity 25, sorted by level desc)
    const unrecruitedAll = newcomers.filter((n) => !n.muId);
    const muAlloc = computeMuRecommendations(iraqMusList, unrecruitedAll);
    for (const n of unrecruitedAll) {
      const rec = muAlloc.assignments.get(n._id);
      if (rec) {
        n.recommendedMu = rec.recommendedMu;
        n.recommendationStatus = rec.status;
      }
    }

    // 4. Match ALL Iraq donations against ALL Iraqi citizens (no 60 fighter / 600 donation cap!)
    const now = Date.now();
    const weekCut = now - 7 * 24 * 36e5;
    const monthCut = now - 30 * 24 * 36e5;
    const donorAll = new Map<string, { amount: number; updatedAt: string | null }>();
    const donorWeek = new Set<string>();
    const donorMonth = new Set<string>();

    for (const d of donAllResp.items) {
      if (!d?.userId) continue;
      const ts = d.updatedAt || d.createdAt;
      const ms = ts ? new Date(ts).getTime() : 0;
      const prev = donorAll.get(d.userId);
      donorAll.set(d.userId, {
        amount: Math.max(prev?.amount || 0, Number(d.amount || 0)),
        updatedAt: ts && (!prev?.updatedAt || ts > prev.updatedAt) ? ts : prev?.updatedAt || null,
      });
      if (ms >= weekCut) donorWeek.add(d.userId);
      if (ms >= monthCut) donorMonth.add(d.userId);
    }

    const nonDonorCandidates = allIraqUsers
      .map((u) => {
        const rec = donorAll.get(u._id);
        return {
          _id: u._id,
          username: u.username || "—",
          avatarUrl: u.avatarUrl || null,
          isActive: !!u.isActive,
          level: Number(u?.leveling?.level ?? u?.level ?? 0),
          weeklyDmg: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
          wealth: Math.round(Number(u?.rankings?.userWealth?.value ?? 0) * 100) / 100,
          muId: u.mu || null,
          donatedTotal: rec ? Math.round(rec.amount * 100) / 100 : 0,
          lastDonationAt: rec?.updatedAt || null,
          donatedWeek: donorWeek.has(u._id),
          donatedMonth: donorMonth.has(u._id),
          donatedEverInScan: donorAll.has(u._id),
        };
      })
      .sort((a, b) => b.weeklyDmg - a.weeklyDmg || b.level - a.level);

    if (newcomers.length === 0 && nonDonorCandidates.length === 0) {
      return Response.json(
        { error: "تم تجاوز حد طلبات WarEra مؤقتاً (429) — انتظر ثوانٍ ثم اضغط تحديث." },
        { status: 429 },
      );
    }

    const summary = {
      scannedNewcomers: newcomers.length,
      totalCitizens: allRoster.length,
      gearCheckedCount: eqMap.size,
      withIssues: newcomers.filter((n) => n.hasIssues).length,
      openedCases: newcomers.filter((n) => n.issues.some((i) => i.code === "opened_cases")).length,
      expensiveGear: newcomers.filter((n) => n.issues.some((i) => i.code === "expensive_gear")).length,
      skillMismatch: newcomers.filter((n) => n.issues.some((i) => i.code === "skill_mismatch")).length,
      noMu: newcomers.filter((n) => !n.muId).length,
      inactive: newcomers.filter((n) => n.issues.some((i) => i.code === "inactive")).length,
      donationsScanned: donAllResp.items.length,
      donationPagesScanned: donAllResp.pagesScanned,
      donationsExhausted: donAllResp.exhausted,
      activeTracked: nonDonorCandidates.length,
      nonDonorsWeek: nonDonorCandidates.filter((p) => !p.donatedWeek).length,
      nonDonorsMonth: nonDonorCandidates.filter((p) => !p.donatedMonth).length,
      nonDonorsAll: nonDonorCandidates.filter((p) => !p.donatedEverInScan).length,
    };

    const payload = {
      fetchedAt,
      source: "api2.warera.io/trpc",
      sampleMode: "full",
      summary,
      muRecommendationSummary: muAlloc.summary,
      newcomers,
      nonDonorPool: nonDonorCandidates,
    };

    cacheSet(CACHE_KEY, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذّر تدقيق اللاعبين الجدد أو غير المتبرعين", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
