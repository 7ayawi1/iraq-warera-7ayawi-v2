import { NextRequest } from "next/server";
import { cacheGet, cacheSet, pickKey, upstreamHeaders } from "@/lib/warera";
import { trpcGetFast } from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";

const CACHE_KEY = "featured:figures:v1";
const CACHE_TTL_MS = 5 * 60 * 1000;

type AnyObj = Record<string, any>;

interface FigureBadge {
  icon: string;
  label: string;
  tone: "gold" | "emerald" | "crimson" | "purple" | "cyan";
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

/** GET /api/featured-figures — live WarEra profile data + community honorary titles. */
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

    const [countriesResp, userResults, govResults] = await Promise.all([
      countriesCached ?? trpcGetFast("country.getAllCountries", undefined, headers),
      Promise.all(FEATURED_FIGURES.map((f) => trpcGetFast("user.getUserLite", { userId: f.userId }, headers))),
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
      const weeklyDmg = Number(rk?.weeklyUserDamages?.value ?? 0);
      const weeklyDmgRank = rk?.weeklyUserDamages?.rank ?? null;
      const totalDmg = Number(rk?.userDamages?.value ?? u?.stats?.damagesCount ?? 0);
      const totalDmgRank = rk?.userDamages?.rank ?? null;
      const wealth = Number(rk?.userWealth?.value ?? 0);
      const casesOpened = Number(rk?.userCasesOpened?.value ?? 0);
      const casesOpenedRank = rk?.userCasesOpened?.rank ?? null;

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
        countryId: cid,
        countryCode: code,
        countryName,
        isVpLive: isSaudiVp,
        isPresidentLive: isSaudiPresident,
        vpRoleLabel: f.vpRoleLabel || "",
        level: u ? Number(u?.leveling?.level ?? u?.level ?? 0) : null,
        prestigeLevel: u ? Number(u?.prestigeLevel ?? u?.leveling?.prestigeLevel ?? 0) : null,
        militaryRank: u ? Number(u?.militaryRank ?? u?.rankings?.userMilitaryRank?.value ?? 0) : null,
        isActive: u ? Boolean(u?.isActive) : null,
        weeklyDmg: u ? weeklyDmg : null,
        weeklyDmgRank,
        totalDmg: u ? totalDmg : null,
        totalDmgRank,
        wealth: u ? Math.round(wealth * 100) / 100 : null,
        casesOpened: u ? casesOpened : null,
        casesOpenedRank,
        subscribers: u ? Number(u?.subscribersCount ?? u?.infos?.subscribersCount ?? u?.subscribers?.length ?? 0) : null,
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
          countryId: f.countryId,
          countryCode: "sa",
          countryName: "السعودية",
          isVpLive: false,
          isPresidentLive: false,
          vpRoleLabel: f.vpRoleLabel || "",
          level: null,
          prestigeLevel: null,
          militaryRank: null,
          isActive: null,
          weeklyDmg: null,
          weeklyDmgRank: null,
          totalDmg: null,
          totalDmgRank: null,
          wealth: null,
          casesOpened: null,
          casesOpenedRank: null,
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
