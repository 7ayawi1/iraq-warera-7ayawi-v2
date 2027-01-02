import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { cacheGet, cacheSet, extractLeaderToken, pickKey, trpcBatch, upstreamHeaders, verifyLeaderToken } from "@/lib/warera";
import { IRAQ_ID, fetchAllGlobalMus, fetchLiteUsersBatched, trpcGetFast } from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AnyObj = Record<string, any>;

const BAGHDAD_TZ = "Asia/Baghdad";
const EIGHT_DAYS_MS = 8 * 86400 * 1000;
const SEVEN_DAYS_MS = 7 * 86400 * 1000;

const COUNTRY_AR_OVERRIDES: Record<string, string> = {
  iq: "العراق", it: "إيطاليا", in: "الهند", tn: "تونس", lb: "لبنان",
  lv: "لاتفيا", sa: "السعودية", pg: "بابوا غينيا الجديدة", er: "إريتريا",
  si: "سلوفينيا", li: "ليختنشتاين", ae: "الإمارات", om: "عُمان", bh: "البحرين",
  af: "أفغانستان", pr: "بورتوريكو", ee: "إستونيا", mn: "منغوليا",
  ps: "فلسطين", co: "كولومبيا", jp: "اليابان", td: "تشاد", cm: "الكاميرون",
  cg: "الكونغو", cd: "الكونغو الديمقراطية", be: "بلجيكا", sl: "سيراليون",
  za: "جنوب أفريقيا", ma: "المغرب", dk: "الدنمارك", lt: "ليتوانيا",
  hr: "كرواتيا", mt: "مالطا", hu: "المجر", fj: "فيجي", lr: "ليبيريا",
  az: "أذربيجان", tr: "تركيا", bg: "بلغاريا", nl: "هولندا", ls: "ليسوتو",
  sd: "السودان", ph: "الفلبين", fr: "فرنسا", gr: "اليونان",
  us: "الولايات المتحدة", il: "إسرائيل", md: "مولدوفا", ve: "فنزويلا",
  ir: "إيران", am: "أرمينيا", so: "الصومال", mv: "المالديف", sy: "سوريا",
  kw: "الكويت", eg: "مصر", pk: "باكستان", ly: "ليبيا", au: "أستراليا",
  th: "تايلاند", tl: "تيمور - ليشتي", bd: "بنغلاديش", kh: "كمبوديا",
  mu: "موريشيوس", ch: "سويسرا", qa: "قطر", id: "إندونيسيا", vn: "فيتنام",
  my: "ماليزيا", sg: "سنغافورة", ru: "روسيا", ua: "أوكرانيا", de: "ألمانيا",
  gb: "بريطانيا", es: "إسبانيا", pt: "البرتغال", pl: "بولندا", ro: "رومانيا",
  se: "السويد", no: "النرويج", fi: "فنلندا", br: "البرازيل", ar: "الأرجنتين",
  mx: "المكسيك", ca: "كندا", cn: "الصين", kr: "كوريا الجنوبية",
  kp: "كوريا الشمالية", jo: "الأردن", ye: "اليمن", dz: "الجزائر",
  ml: "جمهورية مالي", ng: "نيجيريا", ke: "كينيا", et: "إثيوبيا",
  nz: "نيوزيلندا", cu: "كوبا", cl: "تشيلي", pe: "بيرو",
  cz: "التشيك", sk: "سلوفاكيا", at: "النمسا", ie: "أيرلندا",
  rs: "صربيا", ba: "البوسنة والهرسك", al: "ألبانيا", mk: "مقدونيا الشمالية",
  ge: "جورجيا", kz: "كازاخستان", uz: "أوزبكستان", tm: "تركمانستان",
};

const arDisplayNames = (() => {
  try {
    return new Intl.DisplayNames(["ar"], { type: "region" });
  } catch {
    return null;
  }
})();

function countryNameAr(code?: string, fallback?: string): string {
  const cc = String(code || "").trim().toLowerCase();
  if (cc && COUNTRY_AR_OVERRIDES[cc]) return COUNTRY_AR_OVERRIDES[cc];
  if (cc && /^[a-z]{2}$/.test(cc) && arDisplayNames) {
    try {
      const label = arDisplayNames.of(cc.toUpperCase());
      if (label && label.toLowerCase() !== cc) return label === "مالي" ? "جمهورية مالي" : label;
    } catch {
      /* fallback below */
    }
  }
  return String(fallback || "—");
}

function toBaghdadDate(iso: string | Date): string {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BAGHDAD_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

let poolReady: Promise<void> | null = null;
function ensurePoolTable() {
  if (!poolReady) {
    poolReady = db
      .execute(sql`create table if not exists weekly_events_pool (
        id text primary key,
        baghdad_date text not null,
        created_at bigint not null,
        type text not null,
        payload_json text not null
      )`)
      .then(() => undefined)
      .catch((e) => {
        poolReady = null;
        throw e;
      });
  }
  return poolReady;
}

async function syncEventsPool(freshEvents: AnyObj[]): Promise<AnyObj[]> {
  const cutoffMs = Date.now() - EIGHT_DAYS_MS;
  const memKey = `weekly:pool:${IRAQ_ID}:v1`;
  const memMap = new Map<string, AnyObj>();

  const existingMem = cacheGet<AnyObj[]>(memKey) || [];
  for (const e of existingMem) {
    if (e?.id && Number(e.ts || 0) >= cutoffMs) memMap.set(String(e.id), e);
  }
  for (const e of freshEvents) {
    if (e?.id && Number(e.ts || 0) >= cutoffMs) memMap.set(String(e.id), e);
  }

  try {
    await ensurePoolTable();
    for (const e of freshEvents.slice(0, 220)) {
      if (!e?.id) continue;
      await db.execute(sql`
        insert into weekly_events_pool (id, baghdad_date, created_at, type, payload_json)
        values (${String(e.id)}, ${String(e.baghdadDate || "")}, ${Number(e.ts || Date.now())}, ${String(e.type || "general")}, ${JSON.stringify(e)})
        on conflict (id) do nothing
      `);
    }
    await db.execute(sql`delete from weekly_events_pool where created_at < ${cutoffMs}`);
    const rows = await db.execute(sql`
      select payload_json from weekly_events_pool
      where created_at >= ${cutoffMs}
      order by created_at desc
      limit 600
    `);
    for (const row of (rows.rows || []) as Array<Record<string, any>>) {
      try {
        const parsed = JSON.parse(String(row.payload_json || ""));
        if (parsed?.id && Number(parsed.ts || 0) >= cutoffMs) memMap.set(String(parsed.id), parsed);
      } catch {
        /* ignore malformed row */
      }
    }
  } catch {
    /* DB offline: cleanly continue with in-memory rolling pool + client localStorage merge */
  }

  const merged = [...memMap.values()].sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
  cacheSet(memKey, merged, 30 * 60 * 1000);
  return merged;
}

type SnapLite = {
  snapDate: string;
  countries: Array<{ id: string; rank: number; value: number }>;
  mus: Array<{ id: string; rank: number; value: number }>;
  fighters: Array<{ id: string; rank: number; value: number }>;
};

let snapReady: Promise<void> | null = null;
function ensureSnapTable() {
  if (!snapReady) {
    snapReady = db
      .execute(sql`create table if not exists weekly_report_snapshots (
        snap_date text primary key,
        created_at bigint not null,
        payload_json text not null
      )`)
      .then(() => undefined)
      .catch((e) => {
        snapReady = null;
        throw e;
      });
  }
  return snapReady;
}

async function syncSnapshots(todayDate: string, currentSnap: SnapLite): Promise<SnapLite | null> {
  const memKey = `weekly:snaps:${IRAQ_ID}:v1`;
  const memSnaps = cacheGet<Record<string, SnapLite>>(memKey) || {};
  memSnaps[todayDate] = currentSnap;

  const chooseBestBaseline = (map: Record<string, SnapLite>): SnapLite | null => {
    const dates = Object.keys(map)
      .filter((d) => d < todayDate)
      .sort((a, b) => (a < b ? 1 : -1));
    if (!dates.length) return null;
    const target7d = toBaghdadDate(new Date(Date.now() - SEVEN_DAYS_MS));
    // Prefer closest snapshot around 5-8 days ago; otherwise use oldest stored comparison < today
    const weekOld = dates.find((d) => d <= target7d);
    return map[weekOld || dates[dates.length - 1]] || null;
  };

  try {
    await ensureSnapTable();
    await db.execute(sql`
      insert into weekly_report_snapshots (snap_date, created_at, payload_json)
      values (${todayDate}, ${Date.now()}, ${JSON.stringify(currentSnap)})
      on conflict (snap_date) do update set
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `);
    const cutoff = Date.now() - 35 * 86400 * 1000;
    await db.execute(sql`delete from weekly_report_snapshots where created_at < ${cutoff}`);
    const rows = await db.execute(sql`
      select snap_date, payload_json from weekly_report_snapshots
      order by snap_date desc
      limit 35
    `);
    for (const row of (rows.rows || []) as Array<Record<string, any>>) {
      try {
        const parsed = JSON.parse(String(row.payload_json || ""));
        if (parsed?.snapDate) memSnaps[String(parsed.snapDate)] = parsed;
      } catch {
        /* ignore malformed snapshot */
      }
    }
  } catch {
    /* DB offline: continue with memory snapshot map */
  }

  cacheSet(memKey, memSnaps, 6 * 60 * 60 * 1000);
  return chooseBestBaseline(memSnaps);
}

export async function GET(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json(
      { error: "يتطلب هذا القسم تسجيل دخول مخوّل من وزارة الإعلام أو رئاسة دولة." },
      { status: 401 },
    );
  }

  const force = req.nextUrl.searchParams.get("refresh") === "1";
  const headers = upstreamHeaders(pickKey(req));
  const reportCacheKey = `weekly:report:${IRAQ_ID}:v2`;

  if (!force) {
    const cached = cacheGet<AnyObj>(reportCacheKey);
    if (cached) return Response.json({ ...cached, fromCache: true });
  }

  try {
    const cachedCountries = cacheGet<AnyObj[]>("meta:countries");
    const cachedRegions = cacheGet<Record<string, AnyObj>>("meta:regions");
    const [
      countriesResp,
      regionsResp,
      alliancesResp,
      rkCountryResp,
      rkUserResp,
      rkMuResp,
      globalMusResp,
    ] = await Promise.all([
      cachedCountries ?? trpcGetFast("country.getAllCountries", undefined, headers, 12000),
      cachedRegions ?? trpcGetFast("region.getRegionsObject", undefined, headers).catch(() => ({})),
      trpcGetFast("alliance.getManyPaginated", { limit: 40 }, headers, 10000).catch(() => null),
      trpcGetFast("ranking.getRanking", { rankingType: "weeklyCountryDamages" }, headers, 12000).catch(() => null),
      trpcGetFast("ranking.getRanking", { rankingType: "weeklyUserDamages" }, headers, 12000).catch(() => null),
      trpcGetFast("ranking.getRanking", { rankingType: "muWeeklyDamages" }, headers, 12000).catch(() => null),
      fetchAllGlobalMus(headers, force).catch(() => []),
    ]);

    const countries: AnyObj[] = Array.isArray(countriesResp) ? countriesResp : [];
    if (countries.length && !cachedCountries) cacheSet("meta:countries", countries, 15 * 60 * 1000);

    const regionsObj: Record<string, AnyObj> =
      regionsResp && typeof regionsResp === "object" && !Array.isArray(regionsResp) ? regionsResp : {};
    if (Object.keys(regionsObj).length && !cachedRegions) cacheSet("meta:regions", regionsObj, 20 * 60 * 1000);

    const byId = new Map<string, AnyObj>();
    for (const c of countries) {
      if (c?._id) byId.set(String(c._id), c);
    }

    const iraq = byId.get(IRAQ_ID) || countries.find((c) => String(c.code || "").toLowerCase() === "iq");
    if (!iraq) {
      return Response.json({ error: "تعذر العثور على بيانات العراق من WarEra." }, { status: 404 });
    }

    const myAllianceId = String(iraq.allianceId || "");
    const alliancesArr: AnyObj[] = Array.isArray(alliancesResp?.items)
      ? alliancesResp.items
      : Array.isArray(alliancesResp)
        ? alliancesResp
        : [];
    const myAlliance = alliancesArr.find((a) => String(a?._id) === myAllianceId) || null;
    const allianceName = String(myAlliance?.name || "P.A.S.T.A.");

    const allianceMemberIds = new Set<string>([String(iraq._id)]);
    if (Array.isArray(myAlliance?.memberCountries)) {
      for (const mc of myAlliance.memberCountries) {
        if (mc?.country) allianceMemberIds.add(String(mc.country));
      }
    }
    if (myAllianceId) {
      for (const c of countries) {
        if (String(c?.allianceId || "") === myAllianceId) allianceMemberIds.add(String(c._id));
      }
    }

    const cBrief = (cid: string) => {
      const c = byId.get(cid);
      const code = String(c?.code || "").toLowerCase();
      const name = String(c?.name || "—");
      return {
        id: cid,
        code,
        name,
        nameAr: countryNameAr(code, name),
      };
    };

    // 1) Top 5 Alliance Countries by weeklyCountryDamages
    const rkCountryItems: AnyObj[] = Array.isArray(rkCountryResp?.items) ? rkCountryResp.items : [];
    const countryRkMap = new Map<string, { value: number; rank: number | null }>();
    for (const row of rkCountryItems) {
      const cid = String(row?.country || "");
      if (cid) {
        countryRkMap.set(cid, {
          value: Number(row?.value || 0),
          rank: Number(row?.rank) || null,
        });
      }
    }
    const sortedCountriesAll = [...allianceMemberIds]
      .filter((cid) => byId.has(cid))
      .map((cid) => {
        const c = byId.get(cid)!;
        const rk = countryRkMap.get(cid);
        const value = Math.round(rk?.value ?? Number(c?.rankings?.weeklyCountryDamages?.value ?? 0));
        const globalRank = rk?.rank ?? (Number(c?.rankings?.weeklyCountryDamages?.rank) || null);
        return { ...cBrief(cid), value, globalRank };
      })
      .sort((a, b) => b.value - a.value)
      .map((c, idx) => ({ ...c, rank: idx + 1 }));
    const topCountries = sortedCountriesAll.slice(0, 5);

    // 2) Alliance Military Units (MU) — combine global ranking + up to 65 alliance MUs
    const globalMus: AnyObj[] = Array.isArray(globalMusResp) ? globalMusResp : [];
    const muMetaMap = new Map<string, AnyObj>();
    for (const m of globalMus) {
      if (m?._id) muMetaMap.set(String(m._id), m);
    }

    const rkMuItems: AnyObj[] = Array.isArray(rkMuResp?.items) ? rkMuResp.items : [];
    const muRankMap = new Map<string, { value: number; rank: number | null }>();
    const candidateMuIds = new Set<string>();

    for (const row of rkMuItems) {
      const mid = String(row?.mu || "");
      if (!mid) continue;
      muRankMap.set(mid, {
        value: Number(row?.value || 0),
        rank: Number(row?.rank) || null,
      });
      const meta = muMetaMap.get(mid);
      if (meta && allianceMemberIds.has(String(meta.country || ""))) {
        candidateMuIds.add(mid);
      }
    }

    // Add up to 65 alliance MUs sorted by weekly damage
    const allianceMusRaw = globalMus
      .filter((m) => m?._id && allianceMemberIds.has(String(m.country || "")))
      .sort(
        (a, b) =>
          (muRankMap.get(String(b._id))?.value ?? Number(b?.rankings?.muWeeklyDamages?.value ?? 0)) -
          (muRankMap.get(String(a._id))?.value ?? Number(a?.rankings?.muWeeklyDamages?.value ?? 0)),
      )
      .slice(0, 65);
    for (const m of allianceMusRaw) candidateMuIds.add(String(m._id));

    // Hydrate top candidate MUs via mu.getById (up to 25) to ensure avatarUrl & memberCount are fresh
    const muIdsToHydrate = [...candidateMuIds]
      .sort(
        (a, b) =>
          (muRankMap.get(b)?.value ?? Number(muMetaMap.get(b)?.rankings?.muWeeklyDamages?.value ?? 0)) -
          (muRankMap.get(a)?.value ?? Number(muMetaMap.get(a)?.rankings?.muWeeklyDamages?.value ?? 0)),
      )
      .slice(0, 25);

    const missingMuIds = muIdsToHydrate.filter((id) => {
      const m = muMetaMap.get(id);
      return !m || !m.avatarUrl;
    });
    if (missingMuIds.length) {
      const fetchedMus = await trpcBatch(
        "mu.getById",
        missingMuIds.map((muId) => ({ muId })),
        headers,
        { chunkSize: 25, concurrency: 2, timeoutMs: 12000 },
      ).catch(() => []);
      missingMuIds.forEach((id, i) => {
        const full = fetchedMus[i] as AnyObj | null;
        if (full?._id) muMetaMap.set(id, { ...muMetaMap.get(id), ...full });
      });
    }

    const sortedMusAll = [...candidateMuIds]
      .map((mid) => {
        const m = muMetaMap.get(mid);
        if (!m) return null;
        const cid = String(m.country || "");
        if (!allianceMemberIds.has(cid)) return null;
        const rk = muRankMap.get(mid);
        const value = Math.round(rk?.value ?? Number(m?.rankings?.muWeeklyDamages?.value ?? 0));
        const globalRank = rk?.rank ?? (Number(m?.rankings?.muWeeklyDamages?.rank) || null);
        const memberCount = Array.isArray(m.members) ? m.members.length : Number(m.memberCount || 0);
        const c = cBrief(cid);
        return {
          id: mid,
          name: String(m.name || "MU"),
          avatarUrl: m.avatarUrl || null,
          memberCount,
          countryId: cid,
          countryCode: c.code,
          countryName: c.name,
          countryNameAr: c.nameAr,
          value,
          globalRank,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x && x.value > 0))
      .sort((a, b) => b.value - a.value)
      .map((m, idx) => ({ ...m, rank: idx + 1 }));
    const topMus = sortedMusAll.slice(0, 5);

    // 3) Deep scan of alliance fighters (global top 100 + up to 25 citizens from Iraq & top alliance countries)
    const rkUserItems: AnyObj[] = Array.isArray(rkUserResp?.items) ? rkUserResp.items : [];
    const candidateUserMap = new Map<string, { value: number; rank: number | null; countryId: string; muId: string }>();

    for (const row of rkUserItems) {
      const uid = String(row?.user || "");
      const cid = String(row?.country || "");
      if (!uid || !allianceMemberIds.has(cid)) continue;
      candidateUserMap.set(uid, {
        value: Number(row?.value || 0),
        rank: Number(row?.rank) || null,
        countryId: cid,
        muId: String(row?.mu || ""),
      });
    }

    const scanCountryIds = [...new Set([String(iraq._id), ...topCountries.map((c) => c.id)])].slice(0, 6);
    const citizenScans = await Promise.allSettled(
      scanCountryIds.map((countryId) =>
        trpcGetFast("user.getUsersByCountry", { countryId, limit: 25 }, headers, 9000),
      ),
    );
    citizenScans.forEach((res, idx) => {
      if (res.status !== "fulfilled" || !Array.isArray(res.value?.items)) return;
      const cid = scanCountryIds[idx];
      for (const u of res.value.items as AnyObj[]) {
        const uid = String(u?._id || "");
        if (!uid || candidateUserMap.has(uid)) continue;
        candidateUserMap.set(uid, {
          value: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
          rank: Number(u?.rankings?.weeklyUserDamages?.rank) || null,
          countryId: String(u?.country || cid),
          muId: String(u?.mu || ""),
        });
      }
    });

    // Hydrate lite profiles for top candidates (limit 120 max for fast response)
    const userIdsToHydrate = [...candidateUserMap.keys()]
      .sort((a, b) => (candidateUserMap.get(b)?.value || 0) - (candidateUserMap.get(a)?.value || 0))
      .slice(0, 120);
    const userProfiles = await fetchLiteUsersBatched(userIdsToHydrate, headers, false).catch(() => new Map<string, AnyObj>());

    // Resolve any extra MU names referenced by Top 10 fighters
    const fighterRowsAll = userIdsToHydrate
      .map((uid) => {
        const base = candidateUserMap.get(uid)!;
        const prof = userProfiles.get(uid);
        const cid = String(prof?.country || base.countryId || "");
        if (!allianceMemberIds.has(cid)) return null;
        const value = Math.round(Math.max(base.value, Number(prof?.rankings?.weeklyUserDamages?.value ?? 0)));
        const globalRank = base.rank ?? (Number(prof?.rankings?.weeklyUserDamages?.rank) || null);
        const muId = String(prof?.mu || base.muId || "");
        return {
          id: uid,
          username: String(prof?.username || "Fighter"),
          avatarUrl: prof?.avatarUrl || null,
          countryId: cid,
          muId,
          value,
          globalRank,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x && x.value > 0))
      .sort((a, b) => b.value - a.value);
    const fighterRows = fighterRowsAll.slice(0, 10);

    const extraMuIds = fighterRows
      .map((f) => f.muId)
      .filter((id) => id && !muMetaMap.has(id));
    if (extraMuIds.length) {
      const uniq = [...new Set(extraMuIds)];
      const extraMus = await trpcBatch(
        "mu.getById",
        uniq.map((muId) => ({ muId })),
        headers,
        { chunkSize: 15, concurrency: 2, timeoutMs: 8000 },
      ).catch(() => []);
      uniq.forEach((id, i) => {
        const m = extraMus[i] as AnyObj | null;
        if (m?._id) muMetaMap.set(id, m);
      });
    }

    const topFighters = fighterRows.map((f, idx) => {
      const c = cBrief(f.countryId);
      const muObj = f.muId ? muMetaMap.get(f.muId) : null;
      return {
        rank: idx + 1,
        id: f.id,
        username: f.username,
        avatarUrl: f.avatarUrl,
        countryId: f.countryId,
        countryCode: c.code,
        countryName: c.name,
        countryNameAr: c.nameAr,
        muId: f.muId || "",
        muName: String(muObj?.name || ""),
        value: f.value,
        globalRank: f.globalRank,
      };
    });

    // 4) Rolling 7-day events accumulator (8-day safety buffer)
    const [iqEv, p1] = await Promise.all([
      trpcGetFast("event.getEventsPaginated", { countryId: IRAQ_ID, limit: 80 }, headers, 10000).catch(() => null),
      trpcGetFast("event.getEventsPaginated", { limit: 100 }, headers, 10000).catch(() => null),
    ]);
    const pages: AnyObj[] = [];
    if (Array.isArray(iqEv?.items)) pages.push(...iqEv.items);
    if (Array.isArray(p1?.items)) pages.push(...p1.items);

    let cursor = p1?.nextCursor;
    for (let step = 0; step < 5 && cursor; step++) {
      const next = await trpcGetFast("event.getEventsPaginated", { limit: 100, cursor }, headers, 10000).catch(() => null);
      if (Array.isArray(next?.items)) pages.push(...next.items);
      cursor = next?.nextCursor;
    }

    const freshNormalized: AnyObj[] = [];
    const seenFresh = new Set<string>();
    for (const ev of pages) {
      const id = String(ev?._id || "");
      if (!id || seenFresh.has(id)) continue;
      seenFresh.add(id);
      const data = ev?.data || {};
      const type = String(data.type || "general");
      const cIds = new Set<string>();
      for (const c of Array.isArray(ev?.countries) ? ev.countries : []) if (c) cIds.add(String(c));
      for (const c of Array.isArray(data?.countries) ? data.countries : []) if (c) cIds.add(String(c));
      if (data.attackerCountry) cIds.add(String(data.attackerCountry));
      if (data.defenderCountry) cIds.add(String(data.defenderCountry));
      if (data.country) cIds.add(String(data.country));
      if (data.fromCountry) cIds.add(String(data.fromCountry));
      if (data.toCountry) cIds.add(String(data.toCountry));
      if (![...cIds].some((cid) => allianceMemberIds.has(cid))) continue;

      const ts = new Date(ev.createdAt || Date.now()).getTime();
      if (!Number.isFinite(ts) || ts < Date.now() - EIGHT_DAYS_MS) continue;

      const regId = String(data.defenderRegion || data.region || data.attackerRegion || "");
      const regionName = regId && regionsObj[regId]?.name ? String(regionsObj[regId].name) : "";

      freshNormalized.push({
        id,
        ts,
        baghdadDate: toBaghdadDate(new Date(ts)),
        type,
        battleId: data.battle ? String(data.battle) : "",
        attackerCountry: data.attackerCountry ? String(data.attackerCountry) : "",
        defenderCountry: data.defenderCountry ? String(data.defenderCountry) : "",
        wonBy: data.wonBy ? String(data.wonBy) : "",
        regionName,
        countries: [...cIds].slice(0, 4),
        fromCountry: data.fromCountry ? String(data.fromCountry) : "",
        toCountry: data.toCountry ? String(data.toCountry) : "",
        money: Number(data.money || 0),
      });
    }

    const poolEvents = await syncEventsPool(freshNormalized);

    // Filter to rolling 7-day Baghdad window
    const daySet = new Set<string>();
    const endedBattles: AnyObj[] = [];
    let wins = 0;
    let losses = 0;

    // Outbound financial aid tracker (sender alliance country -> recipients outside sender)
    const senderAgg = new Map<string, { count: number; total: number; rec: Map<string, number> }>();

    for (const ev of poolEvents) {
      if (ev.baghdadDate) daySet.add(String(ev.baghdadDate));
      if (ev.type === "battleEnded" && ev.attackerCountry && ev.defenderCountry) {
        const attIsAlly = allianceMemberIds.has(ev.attackerCountry);
        const defIsAlly = allianceMemberIds.has(ev.defenderCountry);
        if (attIsAlly !== defIsAlly) {
          const winnerIsAlly = ev.wonBy === "attacker" ? attIsAlly : defIsAlly;
          if (winnerIsAlly) wins++;
          else losses++;
          if (ev.battleId) endedBattles.push(ev);
        }
      } else if (ev.type === "countryMoneyTransfer" && Number(ev.money || 0) > 0) {
        const fromId = ev.fromCountry || (Array.isArray(ev.countries) ? ev.countries[0] : "") || "";
        const toId = ev.toCountry || (Array.isArray(ev.countries) ? ev.countries.find((x: string) => x !== fromId) : "") || "";
        if (!fromId || !toId || fromId === toId) continue;
        if (!allianceMemberIds.has(fromId)) continue;
        if (!byId.has(fromId) || !byId.has(toId)) continue;
        const amt = Math.round(Number(ev.money || 0));
        let entry = senderAgg.get(fromId);
        if (!entry) {
          entry = { count: 0, total: 0, rec: new Map<string, number>() };
          senderAgg.set(fromId, entry);
        }
        entry.count++;
        entry.total += amt;
        entry.rec.set(toId, (entry.rec.get(toId) || 0) + amt);
      }
    }

    // Fetch enemy drain + damage + region details for ended battles (cached individually 1h)
    type BattleInfo = { drain: number; allyDmg: number; enemyDmg: number; totalDmg: number; regionName: string };
    let enemyDrainTotal = 0;
    const battleInfoMap = new Map<string, BattleInfo>();
    const battlesToFetch = endedBattles.slice(0, 35);
    const missingBattleIds: string[] = [];
    for (const ev of battlesToFetch) {
      const ck = `weekly:binfo:${ev.battleId}`;
      const hit = cacheGet<BattleInfo>(ck);
      if (hit && typeof hit.drain === "number") {
        enemyDrainTotal += hit.drain;
        battleInfoMap.set(ev.battleId, hit);
      } else {
        missingBattleIds.push(ev.battleId);
      }
    }
    if (missingBattleIds.length) {
      const uniq = [...new Set(missingBattleIds)];
      const bRes = await trpcBatch(
        "battle.getById",
        uniq.map((battleId) => ({ battleId })),
        headers,
        { chunkSize: 18, concurrency: 2, timeoutMs: 12000 },
      ).catch(() => []);
      const bMap = new Map<string, AnyObj>();
      uniq.forEach((id, i) => {
        if (bRes[i]) bMap.set(id, bRes[i] as AnyObj);
      });
      for (const ev of battlesToFetch) {
        if (!uniq.includes(ev.battleId)) continue;
        const b = bMap.get(ev.battleId);
        if (!b) continue;
        const attIsAlly = allianceMemberIds.has(ev.attackerCountry);
        const allySide = attIsAlly ? b.attacker : b.defender;
        const enemySide = attIsAlly ? b.defender : b.attacker;
        const allyDmg = Math.round(Number(allySide?.damages || 0));
        const enemyDmg = Math.round(Number(enemySide?.damages || 0));
        const per1k = Number(enemySide?.moneyPer1kDamages || 0);
        const drain = enemyDmg > 0 && per1k > 0 ? Math.round((enemyDmg / 1000) * per1k) : 0;
        const bRegId = typeof b.region === "string" ? b.region : String(b.region?._id || "");
        const bRegName = String(b.region?.name || regionsObj[bRegId]?.name || ev.regionName || "");
        const info: BattleInfo = { drain, allyDmg, enemyDmg, totalDmg: allyDmg + enemyDmg, regionName: bRegName };
        cacheSet(`weekly:binfo:${ev.battleId}`, info, 60 * 60 * 1000);
        battleInfoMap.set(ev.battleId, info);
        enemyDrainTotal += drain;
      }
    }

    const battleWinCounts = new Map<string, number>();
    const topBattles = battlesToFetch
      .map((ev) => {
        const attIsAlly = allianceMemberIds.has(ev.attackerCountry);
        const winnerIsAlly = ev.wonBy === "attacker" ? attIsAlly : !attIsAlly;
        const allyCid = attIsAlly ? ev.attackerCountry : ev.defenderCountry;
        const enemyCid = attIsAlly ? ev.defenderCountry : ev.attackerCountry;
        if (winnerIsAlly) battleWinCounts.set(allyCid, (battleWinCounts.get(allyCid) || 0) + 1);
        const allyC = cBrief(allyCid);
        const enemyC = cBrief(enemyCid);
        const info = battleInfoMap.get(ev.battleId) || { drain: 0, allyDmg: 0, enemyDmg: 0, totalDmg: 0, regionName: ev.regionName || "" };
        const regName = info.regionName || String(ev.regionName || "");
        return {
          battleId: ev.battleId,
          ts: Number(ev.ts || 0),
          baghdadDate: String(ev.baghdadDate || ""),
          allyWon: winnerIsAlly,
          allyCountry: allyC,
          enemyCountry: enemyC,
          winner: winnerIsAlly ? allyC : enemyC,
          loser: winnerIsAlly ? enemyC : allyC,
          regionName: regName,
          enemyDrain: info.drain,
          allyDmg: info.allyDmg,
          enemyDmg: info.enemyDmg,
          totalDmg: info.totalDmg,
        };
      })
      .sort((a, b) => {
        const aScore = (a.allyWon ? 1e12 : 0) + a.enemyDrain * 1000 + a.totalDmg;
        const bScore = (b.allyWon ? 1e12 : 0) + b.enemyDrain * 1000 + b.totalDmg;
        return bScore - aScore;
      })
      .slice(0, 6);

    const topSenders = [...senderAgg.entries()]
      .map(([cid, info]) => {
        const c = cBrief(cid);
        const topRecipients = [...info.rec.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([rid, amount]) => ({ ...cBrief(rid), amount }));
        return {
          ...c,
          count: info.count,
          total: info.total,
          topRecipients,
        };
      })
      .sort((a, b) => b.total - a.total)
      .slice(0, 3)
      .map((s, idx) => ({ ...s, rank: idx + 1 }));

    const sortedDates = [...daySet].sort();
    const todayBaghdad = toBaghdadDate(new Date());
    const fallbackStart = toBaghdadDate(new Date(Date.now() - SEVEN_DAYS_MS + 86400000));
    const weekStart = sortedDates[0] || fallbackStart;
    const weekEnd = sortedDates[sortedDates.length - 1] || todayBaghdad;

    // 5) Snapshot baseline & Rank/Damage Delta Comparison
    const currentSnap: SnapLite = {
      snapDate: todayBaghdad,
      countries: sortedCountriesAll.slice(0, 20).map((c) => ({ id: c.id, rank: c.rank, value: c.value })),
      mus: sortedMusAll.slice(0, 25).map((m) => ({ id: m.id, rank: m.rank, value: m.value })),
      fighters: fighterRowsAll.slice(0, 40).map((f, i) => ({ id: f.id, rank: i + 1, value: f.value })),
    };
    const baseline = await syncSnapshots(todayBaghdad, currentSnap);

    const applyDelta = <T extends { id: string; rank: number; value: number }>(
      items: T[],
      baseList?: Array<{ id: string; rank: number; value: number }>,
    ) => {
      if (!baseline || !Array.isArray(baseList)) {
        return items.map((x) => ({ ...x, prevRank: null as number | null, rankDelta: null as number | null, dmgDelta: null as number | null, isNew: false }));
      }
      const bMap = new Map(baseList.map((b) => [b.id, b]));
      return items.map((x) => {
        const prev = bMap.get(x.id);
        if (!prev) return { ...x, prevRank: null, rankDelta: null, dmgDelta: null, isNew: true };
        return {
          ...x,
          prevRank: prev.rank,
          rankDelta: prev.rank - x.rank,
          dmgDelta: x.value - prev.value,
          isNew: false,
        };
      });
    };

    const topCountriesWithDelta = applyDelta(topCountries, baseline?.countries);
    const topMusWithDelta = applyDelta(topMus, baseline?.mus);
    const topFightersWithDelta = applyDelta(topFighters, baseline?.fighters);

    // 6) Real Data-Driven Weekly Awards
    const mostCohesiveMu = [...topMusWithDelta]
      .filter((m) => m.memberCount > 0)
      .sort((a, b) => b.value / Math.max(1, b.memberCount) - a.value / Math.max(1, a.memberCount))[0] || null;
    const risingStar =
      [...topFightersWithDelta]
        .filter((f) => typeof f.rankDelta === "number" && f.rankDelta > 0)
        .sort((a, b) => (b.rankDelta || 0) - (a.rankDelta || 0))[0] ||
      topFightersWithDelta.find((f) => f.isNew) ||
      topFightersWithDelta.find((f) => f.countryId === String(iraq._id) && f.rank > 1) ||
      topFightersWithDelta[1] ||
      null;
    const topBattleCountryId = [...battleWinCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || topCountriesWithDelta[0]?.id || "";
    const battleKing = topBattleCountryId
      ? { ...cBrief(topBattleCountryId), winsCount: battleWinCounts.get(topBattleCountryId) || 0 }
      : null;

    const awards = {
      mvp: topFightersWithDelta[0]
        ? {
            id: topFightersWithDelta[0].id || "",
            countryId: topFightersWithDelta[0].countryId || "",
            muId: topFightersWithDelta[0].muId || "",
            name: topFightersWithDelta[0].username,
            sub: `${topFightersWithDelta[0].countryNameAr}${topFightersWithDelta[0].muName ? ` · ${topFightersWithDelta[0].muName}` : ""}`,
            value: topFightersWithDelta[0].value,
          }
        : null,
      cohesiveMu: mostCohesiveMu
        ? {
            id: mostCohesiveMu.id || "",
            countryId: mostCohesiveMu.countryId || "",
            name: mostCohesiveMu.name,
            sub: `${mostCohesiveMu.countryNameAr} · ${mostCohesiveMu.memberCount} عضو`,
            avgPerMember: Math.round(mostCohesiveMu.value / Math.max(1, mostCohesiveMu.memberCount)),
            value: mostCohesiveMu.value,
          }
        : null,
      risingStar: risingStar
        ? {
            id: risingStar.id || "",
            countryId: risingStar.countryId || "",
            name: risingStar.username,
            sub: `${risingStar.countryNameAr} · #${risingStar.rank}`,
            rankDelta: risingStar.rankDelta,
            isNew: risingStar.isNew,
            value: risingStar.value,
          }
        : null,
      shieldOrSpear: topSenders[0]
        ? {
            kind: "aid" as const,
            id: topSenders[0].id || "",
            name: topSenders[0].nameAr,
            nameEn: topSenders[0].name,
            value: topSenders[0].total,
            count: topSenders[0].count,
          }
        : battleKing
          ? {
              kind: "battles" as const,
              id: battleKing.id || "",
              name: battleKing.nameAr,
              nameEn: battleKing.name,
              value: battleKing.winsCount,
              count: battleKing.winsCount,
            }
          : null,
    };

    const payload = {
      fetchedAt: new Date().toISOString(),
      weekStart,
      weekEnd,
      allianceId: myAllianceId,
      allianceName,
      memberCount: allianceMemberIds.size,
      iraqId: String(iraq._id),
      hasBaseline: Boolean(baseline),
      baselineDate: baseline?.snapDate || null,
      summary: {
        daysTracked: sortedDates.length || 1,
        eventsCount: poolEvents.length,
        wins,
        losses,
        enemyDrainTotal,
      },
      topCountries: topCountriesWithDelta,
      topMus: topMusWithDelta,
      topFighters: topFightersWithDelta,
      topSenders,
      topBattles,
      awards,
      poolEvents: poolEvents.slice(0, 300),
      capabilities: {
        imgbbConfigured: Boolean((process.env.IMGBB_KEY || process.env.IMGBB_API_KEY || "").trim()),
      },
      editor: {
        username: session.username,
        roleLabel: session.roleLabel,
      },
    };

    cacheSet(reportCacheKey, payload, 3 * 60 * 1000);
    return Response.json(payload);
  } catch (e) {
    return Response.json(
      {
        error: "تعذر جلب بيانات التقرير الحربي الأسبوعي من WarEra",
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 502 },
    );
  }
}
