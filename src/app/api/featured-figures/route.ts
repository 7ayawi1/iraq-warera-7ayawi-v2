import { NextRequest } from "next/server";
import { cacheGet, cacheSet, pickKey, upstreamHeaders } from "@/lib/warera";
import { trpcGetFast } from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";

const CACHE_KEY = "featured:figures:v2";
const CACHE_TTL_MS = 5 * 60 * 1000;

type AnyObj = Record<string, any>;

interface FigureBadge {
  icon: string;
  label: string;
  tone: "gold" | "emerald" | "crimson" | "purple" | "cyan";
}

interface RankEntry {
  key: string;
  label: string;
  icon: string;
  value: number;
  rank: number | null;
  tier: string;
  format: "short" | "int" | "money";
}

interface FigureConfig {
  id: string;
  userId: string;
  fallbackName: string;
  countryId: string;
  vpOfCountryId?: string;
  vpRoleLabel?: string;
  roleTag: string;
  honoraryTitle: string;
  education?: string;
  note: string;
  badges: FigureBadge[];
}

const RANKING_DEFS: Array<{
  key: string;
  label: string;
  icon: string;
  format: "short" | "int" | "money";
}> = [
  { key: "weeklyUserDamages", label: "دامج الأسبوع", icon: "🔥", format: "short" },
  { key: "userDamages", label: "إجمالي الضرر", icon: "⚔️", format: "short" },
  { key: "userCasesOpened", label: "الصناديق المفتوحة", icon: "💼", format: "int" },
  { key: "userWealth", label: "الثروة الكلية", icon: "💰", format: "short" },
  { key: "userLevel", label: "الخبرة (XP)", icon: "✨", format: "short" },
  { key: "userSkinsOwned", label: "السكنات المملوكة", icon: "🎨", format: "int" },
  { key: "userMilestoneTiers", label: "مستويات الإنجازات", icon: "🏆", format: "int" },
  { key: "userMissionsClaimed", label: "المهام المكتملة", icon: "📜", format: "int" },
  { key: "userBounty", label: "أرباح الباونتي", icon: "🎯", format: "short" },
  { key: "userMercenaryEarnings", label: "أرباح المرتزقة", icon: "📝", format: "short" },
  { key: "userTerrain", label: "المساحة / التضاريس", icon: "⛰️", format: "int" },
  { key: "userSubscribers", label: "المتابعون", icon: "📡", format: "int" },
  { key: "userReferrals", label: "الدعوات", icon: "🤝", format: "int" },
  { key: "userPremiumMonths", label: "أشهر البريميوم", icon: "👑", format: "int" },
  { key: "userWelcomeGifts", label: "هدايا الترحيب", icon: "🎁", format: "int" },
];

const TIER_SCORE: Record<string, number> = {
  legend: 7,
  mythic: 7,
  grandmaster: 6,
  master: 5,
  diamond: 4,
  platinum: 3,
  gold: 2,
  silver: 1,
  bronze: 0,
  iron: -1,
};

const TIER_LABEL_AR: Record<string, string> = {
  legend: "أسطوري",
  mythic: "خرافي",
  grandmaster: "غراند ماستر",
  master: "ماستر",
  diamond: "ماسي",
  platinum: "بلاتيني",
  gold: "ذهبي",
  silver: "فضي",
  bronze: "برونزي",
  iron: "حديدي",
};

const FEATURED_FIGURES: FigureConfig[] = [
  {
    id: "khaleesi",
    userId: "69ace0b8618b3d609e44d590",
    fallbackName: "khaleesi",
    countryId: "6813b6d546e731854c7ac8cb",
    vpOfCountryId: "6813b6d546e731854c7ac8cb",
    vpRoleLabel: "نائبة الرئيس في السعودية",
    roleTag: "شخصية بارزة ومؤثرة",
    honoraryTitle: "الوريثة الشرعية للسعودية والعراق والموصلية",
    education: "خريجة أدبي",
    note: "شخصية بارزة ومؤثرة في مجتمع WarEra والسيرفر؛ نائبة الرئيس في السعودية، معروفة بلقب أم التنانين وكارهة أوفرسير وأكثر شخص ينكتل بالمافيا.",
    badges: [
      { icon: "🐉", label: "أم التنانين", tone: "crimson" },
      { icon: "🚫", label: "كارهة أوفرسير", tone: "gold" },
      { icon: "🏛️", label: "وزيرة بالسيرفر", tone: "emerald" },
      { icon: "🔫", label: "أكثر شخص ينكتل بالمافيا", tone: "purple" },
      { icon: "📚", label: "خريجة أدبي", tone: "cyan" },
    ],
  },
];

const COUNTRY_NAME_AR: Record<string, string> = {
  sa: "السعودية",
  iq: "العراق",
};

function sanitizeAvatarUrl(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || !/^https:\/\//i.test(s)) return "";
  return s;
}

function cleanBio(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  return s.slice(0, 220);
}

function computeDaysPlayed(createdAt: unknown): number | null {
  if (!createdAt || typeof createdAt !== "string") return null;
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return Math.max(1, Math.floor((Date.now() - ts) / 86_400_000));
}

function extractAllRankings(rk: AnyObj): RankEntry[] {
  const out: RankEntry[] = [];
  for (const def of RANKING_DEFS) {
    const raw = rk?.[def.key];
    if (!raw || typeof raw !== "object") continue;
    const value = Number(raw.value ?? 0);
    const rank = typeof raw.rank === "number" && Number.isFinite(raw.rank) ? raw.rank : null;
    const tier = typeof raw.tier === "string" ? raw.tier.toLowerCase() : "";
    out.push({
      key: def.key,
      label: def.label,
      icon: def.icon,
      value: Math.round(value * 100) / 100,
      rank,
      tier,
      format: def.format,
    });
  }
  return out;
}

function buildTopRankBadges(entries: RankEntry[]): Array<{
  icon: string;
  label: string;
  tier: string;
  tierAr: string;
  rank: number | null;
  key: string;
}> {
  return [...entries]
    .filter((e) => e.rank != null && e.rank > 0)
    .sort((a, b) => {
      const sa = TIER_SCORE[a.tier] ?? -2;
      const sb = TIER_SCORE[b.tier] ?? -2;
      if (sb !== sa) return sb - sa;
      return (a.rank ?? 999999) - (b.rank ?? 999999);
    })
    .slice(0, 5)
    .map((e) => ({
      icon: e.icon,
      label: `${e.label} #${e.rank}`,
      tier: e.tier || "gold",
      tierAr: TIER_LABEL_AR[e.tier] || e.tier || "",
      rank: e.rank,
      key: e.key,
    }));
}

function normalizeEquipment(eq: AnyObj | null): AnyObj | null {
  if (!eq || typeof eq !== "object") return null;
  const slots = ["weapon", "helmet", "chest", "gloves", "pants", "boots"] as const;
  const items: AnyObj[] = [];
  for (const slot of slots) {
    const it = eq?.[slot];
    if (!it || typeof it !== "object") continue;
    items.push({
      slot,
      code: String(it.code || slot),
      rarity: String(it.rarity || ""),
      state: typeof it.state === "number" ? it.state : null,
      maxState: typeof it.maxState === "number" ? it.maxState : null,
      skills: it.skills && typeof it.skills === "object" ? it.skills : {},
    });
  }
  return {
    ammo: typeof eq.ammo === "string" ? eq.ammo : null,
    items,
  };
}

/** GET /api/featured-figures — live WarEra profile data + all 15 rankings + gear + honorary titles. */
export async function GET(req: NextRequest) {
  const force = req.nextUrl.searchParams.get("refresh") === "1";
  if (!force) {
    const cached = cacheGet<AnyObj>(CACHE_KEY);
    if (cached) return Response.json({ ...cached, cacheStatus: "HIT" });
  }

  const headers = upstreamHeaders(pickKey(req));
  const stale = cacheGet<AnyObj>(`${CACHE_KEY}:stale`);

  try {
    const countriesCached = cacheGet<AnyObj[]>("meta:countries");
    const uniqueGovIds = [...new Set(FEATURED_FIGURES.map((f) => f.vpOfCountryId).filter(Boolean))] as string[];

    const [countriesResp, userResults, eqResults, govResults] = await Promise.all([
      countriesCached ?? trpcGetFast("country.getAllCountries", undefined, headers),
      Promise.all(FEATURED_FIGURES.map((f) => trpcGetFast("user.getUserLite", { userId: f.userId }, headers))),
      Promise.all(FEATURED_FIGURES.map((f) => trpcGetFast("inventory.fetchCurrentEquipment", { userId: f.userId }, headers, 8000))),
      Promise.all(uniqueGovIds.map((cid) => trpcGetFast("government.getByCountryId", { countryId: cid }, headers))),
    ]);

    const countries: AnyObj[] = Array.isArray(countriesResp) ? countriesResp : [];
    if (countries.length && !countriesCached) {
      cacheSet("meta:countries", countries, 15 * 60 * 1000);
    }
    const countryById = new Map<string, AnyObj>();
    for (const c of countries) {
      if (c?._id) countryById.set(c._id, c);
    }

    const govByCountry = new Map<string, AnyObj>();
    uniqueGovIds.forEach((cid, i) => {
      if (govResults[i] && typeof govResults[i] === "object") {
        govByCountry.set(cid, govResults[i] as AnyObj);
      }
    });

    const figures = FEATURED_FIGURES.map((f, idx) => {
      const u = (userResults[idx] || null) as AnyObj | null;
      const eq = normalizeEquipment((eqResults[idx] as AnyObj) || null);
      const cid = String(u?.country || f.countryId || "");
      const country = countryById.get(cid) || countryById.get(f.countryId) || null;
      const code = String(country?.code || (cid === "6813b6d546e731854c7ac8cb" ? "sa" : "")).toLowerCase();
      const countryName = COUNTRY_NAME_AR[code] || String(country?.name || "—");

      const gov = f.vpOfCountryId ? govByCountry.get(f.vpOfCountryId) : null;
      const isSaudiVp = Boolean(
        f.vpOfCountryId &&
          (gov?.vicePresident === f.userId || u?.infos?.vicePresidentOf === f.vpOfCountryId),
      );
      const isSaudiPresident = Boolean(
        f.vpOfCountryId &&
          (gov?.president === f.userId || u?.infos?.presidentOf === f.vpOfCountryId),
      );

      const rk = (u?.rankings || {}) as AnyObj;
      const allRankings = extractAllRankings(rk);
      const topRankBadges = buildTopRankBadges(allRankings);

      const weeklyDmg = Number(rk?.weeklyUserDamages?.value ?? 0);
      const weeklyDmgRank = rk?.weeklyUserDamages?.rank ?? null;
      const weeklyDmgTier = rk?.weeklyUserDamages?.tier ?? "";
      const totalDmg = Number(rk?.userDamages?.value ?? u?.stats?.damagesCount ?? 0);
      const totalDmgRank = rk?.userDamages?.rank ?? null;
      const totalDmgTier = rk?.userDamages?.tier ?? "";
      const wealth = Number(rk?.userWealth?.value ?? 0);
      const wealthRank = rk?.userWealth?.rank ?? null;
      const wealthTier = rk?.userWealth?.tier ?? "";
      const casesOpened = Number(rk?.userCasesOpened?.value ?? 0);
      const casesOpenedRank = rk?.userCasesOpened?.rank ?? null;
      const casesOpenedTier = rk?.userCasesOpened?.tier ?? "";
      const skinsOwned = Number(rk?.userSkinsOwned?.value ?? 0);
      const skinsOwnedRank = rk?.userSkinsOwned?.rank ?? null;
      const skinsOwnedTier = rk?.userSkinsOwned?.tier ?? "";
      const milestoneTiers = Number(rk?.userMilestoneTiers?.value ?? 0);
      const milestoneTiersRank = rk?.userMilestoneTiers?.rank ?? null;
      const milestoneTiersTier = rk?.userMilestoneTiers?.tier ?? "";
      const bountyValue = Number(rk?.userBounty?.value ?? 0);
      const bountyRank = rk?.userBounty?.rank ?? null;
      const bountyTier = rk?.userBounty?.tier ?? "";
      const levelRank = rk?.userLevel?.rank ?? null;
      const levelTier = rk?.userLevel?.tier ?? "";
      const mercenaryEarnings = Number(rk?.userMercenaryEarnings?.value ?? 0);
      const mercenaryRank = rk?.userMercenaryEarnings?.rank ?? null;

      return {
        id: f.id,
        userId: f.userId,
        username: String(u?.username || f.fallbackName),
        avatarUrl: sanitizeAvatarUrl(u?.animatedAvatarUrl || u?.avatarUrl),
        staticAvatarUrl: sanitizeAvatarUrl(u?.avatarUrl),
        roleTag: f.roleTag,
        honoraryTitle: f.honoraryTitle,
        education: f.education || "",
        note: f.note,
        badges: f.badges,
        topRankBadges,
        allRankings,
        rankingsRaw: rk,
        equipment: eq,
        countryId: cid,
        countryCode: code,
        countryName,
        muId: typeof u?.mu === "string" ? u.mu : null,
        isVpLive: isSaudiVp,
        isPresidentLive: isSaudiPresident,
        vpRoleLabel: f.vpRoleLabel || "",
        level: u ? Number(u?.leveling?.level ?? u?.level ?? 0) : null,
        prestigeLevel: u ? Number(u?.prestigeLevel ?? u?.leveling?.prestigeLevel ?? 0) : null,
        levelRank,
        levelTier,
        militaryRank: u ? Number(u?.militaryRank ?? u?.rankings?.userMilitaryRank?.value ?? 0) : null,
        daysPlayed: computeDaysPlayed(u?.createdAt),
        createdAt: u?.createdAt || null,
        isPremium: Boolean(u?.infos?.isPremium),
        premiumMonths: Number(u?.infos?.premiumMonthsCount ?? rk?.userPremiumMonths?.value ?? 0),
        isActive: u ? Boolean(u?.isActive) : null,
        weeklyDmg: u ? weeklyDmg : null,
        weeklyDmgRank,
        weeklyDmgTier,
        totalDmg: u ? totalDmg : null,
        totalDmgRank,
        totalDmgTier,
        wealth: u ? Math.round(wealth * 100) / 100 : null,
        wealthRank,
        wealthTier,
        casesOpened: u ? casesOpened : null,
        casesOpenedRank,
        casesOpenedTier,
        skinsOwned: u ? skinsOwned : null,
        skinsOwnedRank,
        skinsOwnedTier,
        milestoneTiers: u ? milestoneTiers : null,
        milestoneTiersRank,
        milestoneTiersTier,
        bountyValue: u ? Math.round(bountyValue * 100) / 100 : null,
        bountyRank,
        bountyTier,
        mercenaryEarnings: u ? Math.round(mercenaryEarnings * 100) / 100 : null,
        mercenaryRank,
        subscribers: u ? Number(rk?.userSubscribers?.value ?? u?.subscribersCount ?? 0) : null,
        bio: cleanBio(u?.infos?.description),
        liveLoaded: Boolean(u),
        profileUrl: `https://app.warera.io/user/${encodeURIComponent(f.userId)}`,
      };
    });

    const payload = {
      figures,
      fetchedAt: new Date().toISOString(),
      cacheStatus: "MISS",
    };

    if (figures.some((x) => x.liveLoaded)) {
      cacheSet(CACHE_KEY, payload, CACHE_TTL_MS);
      cacheSet(`${CACHE_KEY}:stale`, payload, 24 * 60 * 60 * 1000);
    } else if (stale) {
      return Response.json({ ...stale, cacheStatus: "STALE" });
    }

    return Response.json(payload);
  } catch (err: any) {
    if (stale) {
      return Response.json({ ...stale, cacheStatus: "STALE" });
    }
    return Response.json(
      {
        figures: FEATURED_FIGURES.map((f) => ({
          id: f.id,
          userId: f.userId,
          username: f.fallbackName,
          avatarUrl: "",
          staticAvatarUrl: "",
          roleTag: f.roleTag,
          honoraryTitle: f.honoraryTitle,
          education: f.education || "",
          note: f.note,
          badges: f.badges,
          topRankBadges: [],
          allRankings: [],
          rankingsRaw: {},
          equipment: null,
          countryId: f.countryId,
          countryCode: "sa",
          countryName: "السعودية",
          muId: null,
          isVpLive: false,
          isPresidentLive: false,
          vpRoleLabel: f.vpRoleLabel || "",
          level: null,
          prestigeLevel: null,
          levelRank: null,
          levelTier: "",
          militaryRank: null,
          daysPlayed: null,
          createdAt: null,
          isPremium: false,
          premiumMonths: 0,
          isActive: null,
          weeklyDmg: null,
          weeklyDmgRank: null,
          weeklyDmgTier: "",
          totalDmg: null,
          totalDmgRank: null,
          totalDmgTier: "",
          wealth: null,
          wealthRank: null,
          wealthTier: "",
          casesOpened: null,
          casesOpenedRank: null,
          casesOpenedTier: "",
          skinsOwned: null,
          skinsOwnedRank: null,
          skinsOwnedTier: "",
          milestoneTiers: null,
          milestoneTiersRank: null,
          milestoneTiersTier: "",
          bountyValue: null,
          bountyRank: null,
          bountyTier: "",
          mercenaryEarnings: null,
          mercenaryRank: null,
          subscribers: null,
          bio: "",
          liveLoaded: false,
          profileUrl: `https://app.warera.io/user/${encodeURIComponent(f.userId)}`,
        })),
        fetchedAt: new Date().toISOString(),
        cacheStatus: "FALLBACK",
        error: String(err?.message || err),
      },
      { status: 200 },
    );
  }
}
