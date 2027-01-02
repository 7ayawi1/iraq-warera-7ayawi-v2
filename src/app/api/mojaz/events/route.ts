import { NextRequest } from "next/server";
import { cacheGet, cacheSet, extractLeaderToken, pickKey, upstreamHeaders, verifyLeaderToken } from "@/lib/warera";
import { IRAQ_ID, trpcGetFast } from "@/lib/mu-allocator";
import { GET as getAllianceIntel } from "../../alliance-intel/route";

const STRATEGIC_KEYS = ["coal", "lithium", "gold", "rareEarths", "diamonds", "uranium"] as const;

export const dynamic = "force-dynamic";
export const maxDuration = 45;

type AnyObj = Record<string, any>;

const BAGHDAD_TZ = "Asia/Baghdad";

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
  kg: "قيرغيزستان", tj: "طاجيكستان", lk: "سريلانكا", np: "نيبال",
  mm: "ميانمار", la: "لاوس", tw: "تايوان", hk: "هونغ كونغ",
  by: "بيلاروسيا", cy: "قبرص", is: "آيسلندا", lu: "لوكسمبورغ",
  mc: "موناكو", sm: "سان مارينو", ad: "أندورا", gh: "غانا",
  sn: "السنغال", ci: "ساحل العاج", tz: "تنزانيا", ug: "أوغندا",
  ao: "أنغولا", mz: "موزمبيق", zw: "زيمبابوي", na: "ناميبيا",
  bw: "بوتسوانا", zm: "زامبيا", mw: "مالاوي", mg: "مدغشقر",
  ht: "هايتي", do: "الدومينيكان", jm: "جامايكا", pa: "بنما",
  cr: "كوستاريكا", gt: "غواتيمالا", hn: "هندوراس", ni: "نيكاراغوا",
  sv: "السلفادور", ec: "الإكوادور", bo: "بوليفيا", py: "باراغواي",
  uy: "أوروغواي", bn: "بروناي", bt: "بوتان",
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
      if (label && label.toLowerCase() !== cc) {
        // Avoid raw ambiguous "مالي" substring collisions inside articles
        if (label === "مالي") return "جمهورية مالي";
        return label;
      }
    } catch {
      /* fallback below */
    }
  }
  return String(fallback || "—");
}

function toBaghdadParts(iso: string | Date): { date: string; time: string } {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: "", time: "" };
  const dateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: BAGHDAD_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  const timeFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: BAGHDAD_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return { date: dateFmt, time: timeFmt };
}

function computeIssueNumber(isoDate: string): number {
  const base = new Date("2027-01-01T00:00:00Z").getTime();
  const cur = new Date((isoDate || "2027-01-01") + "T00:00:00Z").getTime();
  if (Number.isNaN(cur)) return 1;
  return Math.max(1, Math.floor((cur - base) / 86400000) + 1);
}

const EVENT_META: Record<string, { label: string; category: "battles" | "diplomacy" | "economy" | "general" }> = {
  battleEnded: { label: "معركة محسومة", category: "battles" },
  battleOpened: { label: "جبهة مفتوحة", category: "battles" },
  warDeclared: { label: "إعلان حرب", category: "battles" },
  peaceMade: { label: "اتفاق سلام", category: "diplomacy" },
  defensivePactFormed: { label: "ميثاق دفاع", category: "diplomacy" },
  defensivePactBroken: { label: "فسخ ميثاق دفاع", category: "diplomacy" },
  allianceBroken: { label: "فسخ تحالف", category: "diplomacy" },
  allianceJoined: { label: "انضمام للتحالف", category: "diplomacy" },
  allianceLeft: { label: "مغادرة التحالف", category: "diplomacy" },
  regionTransfer: { label: "نقل إقليم", category: "diplomacy" },
  regionSold: { label: "بيع إقليم", category: "diplomacy" },
  electionEnded: { label: "انتخابات", category: "diplomacy" },
  presidentElected: { label: "انتخابات", category: "diplomacy" },
  countryMoneyTransfer: { label: "تحويل مالي", category: "economy" },
  bankruptcy: { label: "إفلاس دولة", category: "economy" },
  newResource: { label: "مورد جديد", category: "economy" },
  strategicResourceFound: { label: "مورد جديد", category: "economy" },
};

export async function GET(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json({ error: "يتطلب هذا القسم تسجيل دخول مخوّل من وزارة الإعلام أو رئاسة دولة." }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const requestedDate = (sp.get("date") || "").trim();
  const force = sp.get("refresh") === "1";
  const headers = upstreamHeaders(pickKey(req));

  try {
    const cachedCountries = cacheGet<AnyObj[]>("meta:countries");
    const cachedRegions = cacheGet<Record<string, AnyObj>>("meta:regions");

    const [countriesResp, regionsResp, alliancesResp] = await Promise.all([
      cachedCountries ?? trpcGetFast("country.getAllCountries", undefined, headers),
      cachedRegions ?? trpcGetFast("region.getRegionsObject", undefined, headers).catch(() => ({})),
      trpcGetFast("alliance.getManyPaginated", { limit: 40 }, headers).catch(() => null),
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

    // Ordered alliance member list (Iraq first) for banner flag strip
    const allianceMembers = [...allianceMemberIds]
      .filter((id) => byId.has(id))
      .map(cBrief)
      .sort((a, b) => {
        if (a.id === String(iraq._id)) return -1;
        if (b.id === String(iraq._id)) return 1;
        return a.nameAr.localeCompare(b.nameAr, "ar");
      });

    const eventsCacheKey = `mojaz:raw-events:${IRAQ_ID}:v2`;
    let rawEvents = force ? null : cacheGet<AnyObj[]>(eventsCacheKey);
    if (!rawEvents) {
      const [iqEv, p1] = await Promise.all([
        trpcGetFast("event.getEventsPaginated", { countryId: IRAQ_ID, limit: 60 }, headers).catch(() => null),
        trpcGetFast("event.getEventsPaginated", { limit: 100 }, headers).catch(() => null),
      ]);
      const pages: AnyObj[] = [];
      if (Array.isArray(iqEv?.items)) pages.push(...iqEv.items);
      if (Array.isArray(p1?.items)) pages.push(...p1.items);

      let cursor = p1?.nextCursor;
      for (let step = 0; step < 3 && cursor; step++) {
        const next = await trpcGetFast("event.getEventsPaginated", { limit: 100, cursor }, headers).catch(() => null);
        if (Array.isArray(next?.items)) pages.push(...next.items);
        cursor = next?.nextCursor;
      }

      const dedup = new Map<string, AnyObj>();
      for (const ev of pages) {
        if (ev?._id && !dedup.has(String(ev._id))) dedup.set(String(ev._id), ev);
      }
      rawEvents = [...dedup.values()].sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime(),
      );
      cacheSet(eventsCacheKey, rawEvents, 2 * 60 * 1000);
    }

    const normalize = (ev: AnyObj) => {
      const data = ev?.data || {};
      const type = String(data.type || "general");
      const meta = EVENT_META[type] || { label: "حدث عام", category: "general" as const };
      const cIds = new Set<string>();
      for (const id of Array.isArray(ev?.countries) ? ev.countries : []) if (id) cIds.add(String(id));
      for (const id of Array.isArray(data?.countries) ? data.countries : []) if (id) cIds.add(String(id));
      if (data.attackerCountry) cIds.add(String(data.attackerCountry));
      if (data.defenderCountry) cIds.add(String(data.defenderCountry));
      if (data.country) cIds.add(String(data.country));

      const idsArr = [...cIds].filter((id) => byId.has(id));
      const isIraq = idsArr.includes(String(iraq._id));
      const isAlliance = !isIraq && idsArr.some((id) => allianceMemberIds.has(id));
      const scope: "iraq" | "alliance" | "world" = isIraq ? "iraq" : isAlliance ? "alliance" : "world";

      const regId = String(data.defenderRegion || data.region || data.attackerRegion || "");
      const regionName = regId && regionsObj[regId]?.name ? String(regionsObj[regId].name) : "";

      const attId = data.attackerCountry ? String(data.attackerCountry) : "";
      const defId = data.defenderCountry ? String(data.defenderCountry) : "";
      const att = attId && byId.has(attId) ? cBrief(attId) : null;
      const def = defId && byId.has(defId) ? cBrief(defId) : null;
      const attAlly = attId ? allianceMemberIds.has(attId) : false;
      const defAlly = defId ? allianceMemberIds.has(defId) : false;

      let winnerCountry = null as ReturnType<typeof cBrief> | null;
      let loserCountry = null as ReturnType<typeof cBrief> | null;
      let sideRelation: "win" | "loss" | "openedByUs" | "openedAgainstUs" | "neutral" = "neutral";

      if (type === "battleEnded" && att && def) {
        const attWon = data.wonBy === "attacker";
        winnerCountry = attWon ? att : def;
        loserCountry = attWon ? def : att;
        const winAlly = allianceMemberIds.has(winnerCountry.id);
        const loseAlly = allianceMemberIds.has(loserCountry.id);
        if (winAlly && !loseAlly) sideRelation = "win";
        else if (loseAlly && !winAlly) sideRelation = "loss";
      } else if (type === "battleOpened" && att && def) {
        if (attAlly && !defAlly) sideRelation = "openedByUs";
        else if (defAlly && !attAlly) sideRelation = "openedAgainstUs";
      } else if (type === "warDeclared" && idsArr.length >= 2) {
        sideRelation = "openedAgainstUs";
      }

      const money = Number(data.money || 0);
      const { date, time } = toBaghdadParts(ev.createdAt || new Date());
      const pairAr = idsArr.slice(0, 2).map((id) => cBrief(id).nameAr);

      let summaryAr = "";
      if (type === "battleEnded" && winnerCountry && loserCountry) {
        summaryAr = `${winnerCountry.nameAr} تنتصر على ${loserCountry.nameAr}${regionName ? ` (${regionName})` : ""}`;
      } else if (type === "battleOpened" && att && def) {
        summaryAr = `${att.nameAr} تفتح معركة ضد ${def.nameAr}${regionName ? ` (${regionName})` : ""}`;
      } else if (type === "warDeclared") {
        summaryAr = `إعلان حرب بين ${pairAr.join(" و")}`;
      } else if (type === "peaceMade") {
        summaryAr = `اتفاق سلام بين ${pairAr.join(" و")}`;
      } else if (type === "defensivePactFormed") {
        summaryAr = `توقيع ميثاق دفاع مشترك بين ${pairAr.join(" و")}`;
      } else if (type === "defensivePactBroken") {
        summaryAr = `فسخ ميثاق دفاع مشترك بين ${pairAr.join(" و")}`;
      } else if (type === "allianceBroken") {
        summaryAr = `فسخ تحالف بين ${pairAr.join(" و")}`;
      } else if (type === "allianceJoined") {
        summaryAr = `${pairAr[0] || "دولة"} تنضم إلى التحالف`;
      } else if (type === "allianceLeft") {
        summaryAr = `${pairAr[0] || "دولة"} تغادر التحالف`;
      } else if (type === "countryMoneyTransfer") {
        summaryAr = `تحويل مالي بقيمة ${Math.round(money).toLocaleString("en-US")} عملة بين ${pairAr.join(" و")}`;
      } else if (type === "regionTransfer" || type === "regionSold") {
        summaryAr = `${type === "regionSold" ? "بيع" : "نقل"} إقليم ${regionName || "—"} بين ${pairAr.join(" و")}`;
      } else if (type === "bankruptcy") {
        summaryAr = `إفلاس دولة ${pairAr[0] || "—"}`;
      } else {
        summaryAr = `${meta.label}${pairAr.length ? `: ${pairAr.join(" و")}` : ""}${regionName ? ` (${regionName})` : ""}`;
      }

      const muId = String(data.mu || data.muId || ev?.mu || "").trim();
      const muName = String(data.muName || ev?.muName || "").trim();

      return {
        id: String(ev._id),
        battleId: data.battle ? String(data.battle) : "",
        createdAt: String(ev.createdAt || ""),
        baghdadDate: date,
        baghdadTime: time,
        type,
        typeAr: meta.label,
        category: meta.category,
        scope,
        sideRelation,
        countries: idsArr.slice(0, 4).map(cBrief),
        attackerCountry: att,
        defenderCountry: def,
        winnerCountry,
        loserCountry,
        mu: muId ? { id: muId, name: muName || muId } : null,
        wonBy: data.wonBy || null,
        regionName,
        money: money > 0 ? Math.round(money) : 0,
        enemyCost: 0,
        summaryAr,
      };
    };

    const allNorm = rawEvents.map(normalize).filter((e) => e.baghdadDate);
    const inScope = allNorm.filter((e) => e.scope === "iraq" || e.scope === "alliance");
    const dateSet = new Set<string>();
    for (const e of inScope) dateSet.add(e.baghdadDate);
    if (!dateSet.size) for (const e of allNorm) dateSet.add(e.baghdadDate);
    const availableDates = [...dateSet].sort((a, b) => (a < b ? 1 : -1)).slice(0, 7);

    const todayBaghdad = toBaghdadParts(new Date()).date;
    const selectedDate =
      requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
        ? requestedDate
        : availableDates[0] || todayBaghdad;

    const eventsForDay = inScope.filter((e) => e.baghdadDate === selectedDate).slice(0, 60);
    const worldCountForDay = allNorm.filter((e) => e.baghdadDate === selectedDate && e.scope === "world").length;

    // Fetch live enemy money drain from battle.getById for ended alliance battles on this day
    const endedBattles = eventsForDay.filter((e) => e.type === "battleEnded" && e.battleId).slice(0, 10);
    const drainCacheKey = `mojaz:drain:${selectedDate}:v1`;
    let enemyDrain = force ? null : cacheGet<{
      total: number;
      count: number;
      avg: number;
      byBattleId: Record<string, number>;
      maxBattle: { winnerId?: string; loserId?: string; winnerAr: string; loserAr: string; regionName: string; cost: number; time: string } | null;
    }>(drainCacheKey);

    if (!enemyDrain && endedBattles.length) {
      const results = await Promise.allSettled(
        endedBattles.map((ev) => trpcGetFast("battle.getById", { battleId: ev.battleId }, headers)),
      );
      const byBattleId: Record<string, number> = {};
      let total = 0;
      let count = 0;
      let maxBattle: { winnerId?: string; loserId?: string; winnerAr: string; loserAr: string; regionName: string; cost: number; time: string } | null = null;

      results.forEach((res, idx) => {
        if (res.status !== "fulfilled" || !res.value) return;
        const ev = endedBattles[idx];
        const b = res.value as AnyObj;
        const attIsAlly = ev.attackerCountry ? allianceMemberIds.has(ev.attackerCountry.id) : false;
        const defIsAlly = ev.defenderCountry ? allianceMemberIds.has(ev.defenderCountry.id) : false;
        let enemySide: AnyObj | null = null;
        if (attIsAlly && !defIsAlly) enemySide = b.defender;
        else if (defIsAlly && !attIsAlly) enemySide = b.attacker;
        else enemySide = b.attacker;

        const dmg = Number(enemySide?.damages || 0);
        const per1k = Number(enemySide?.moneyPer1kDamages || 0);
        const cost = dmg > 0 && per1k > 0 ? Math.round((dmg / 1000) * per1k) : 0;
        if (cost > 0) {
          byBattleId[ev.battleId] = cost;
          total += cost;
          count++;
          if (!maxBattle || cost > maxBattle.cost) {
            maxBattle = {
              winnerId: ev.winnerCountry?.id || ev.attackerCountry?.id || "",
              loserId: ev.loserCountry?.id || ev.defenderCountry?.id || "",
              winnerAr: ev.winnerCountry?.nameAr || ev.attackerCountry?.nameAr || "—",
              loserAr: ev.loserCountry?.nameAr || ev.defenderCountry?.nameAr || "—",
              regionName: ev.regionName || "",
              cost,
              time: ev.baghdadTime,
            };
          }
        }
      });

      enemyDrain = {
        total,
        count,
        avg: count > 0 ? Math.round(total / count) : 0,
        byBattleId,
        maxBattle,
      };
      cacheSet(drainCacheKey, enemyDrain, 3 * 60 * 1000);
    }

    if (enemyDrain) {
      for (const ev of eventsForDay) {
        if (ev.battleId && enemyDrain.byBattleId[ev.battleId]) {
          ev.enemyCost = enemyDrain.byBattleId[ev.battleId];
        }
      }
    }

    // Battle & transfer tallies for the selected day
    let wins = 0;
    let losses = 0;
    let openedByUs = 0;
    let openedAgainstUs = 0;
    let transferTotal = 0;
    let transferCount = 0;
    for (const ev of eventsForDay) {
      if (ev.type === "battleEnded") {
        if (ev.sideRelation === "win") wins++;
        else if (ev.sideRelation === "loss") losses++;
      } else if (ev.type === "battleOpened") {
        if (ev.sideRelation === "openedByUs") openedByUs++;
        else if (ev.sideRelation === "openedAgainstUs") openedAgainstUs++;
      } else if (ev.type === "warDeclared") {
        openedAgainstUs++;
      } else if (ev.type === "countryMoneyTransfer") {
        transferTotal += ev.money || 0;
        transferCount++;
      }
    }

    // Correct live WarEra KPIs (rankings.countryWealth = actual state treasury!)
    const treasury = Math.round(Number(iraq.rankings?.countryWealth?.value ?? iraq.money ?? 0));
    const liquidMoney = Math.round(Number(iraq.money ?? 0));
    const dailyIncome = Math.round(Number(iraq.income?.total ?? 0) * 24);
    const activeCitizens = Number(iraq.rankings?.countryActivePopulation?.value ?? 0);
    const population = Number(iraq.currentPopulation ?? 0);
    const development = Math.round(Number(iraq.currentDevelopment ?? iraq.rankings?.countryDevelopment?.value ?? 0) * 10) / 10;

    // Compute live strategic resources (/18) directly from alliance members
    let strategicLevels = 0;
    let strategicCopies = 0;
    for (const rk of STRATEGIC_KEYS) {
      let copies = 0;
      for (const cid of allianceMemberIds) {
        const arr = byId.get(cid)?.strategicResources?.resources?.[rk];
        if (Array.isArray(arr)) copies += arr.length;
      }
      strategicCopies += copies;
      strategicLevels += copies >= 3 ? 3 : copies >= 2 ? 2 : copies >= 1 ? 1 : 0;
    }

    // Auto-warm alliance cohesion from alliance-intel so first load never shows "قيد الرصد"
    let cachedIntel = cacheGet<AnyObj>(`alliance:intel:${IRAQ_ID}:v1`);
    if (!cachedIntel) {
      try {
        const intelReq = new NextRequest(new URL("/api/alliance-intel?country=iq", req.url), {
          headers: req.headers,
        });
        const intelRes = await getAllianceIntel(intelReq);
        if (intelRes.ok) cachedIntel = await intelRes.json();
      } catch {
        cachedIntel = undefined;
      }
    }
    const myRes = cachedIntel?.strategicResources?.byAlliance?.find((a: AnyObj) => a.isOurs);
    const finalDrainTotal = enemyDrain?.total || 0;
    const treasuryPct = treasury > 0 && finalDrainTotal > 0 ? Math.round((finalDrainTotal / treasury) * 1000) / 10 : 0;

    const topCarrierMember = cachedIntel?.whoCarriesWhom?.members?.find((m: AnyObj) => m.tag === "carrier") || null;
    const topCarrierObj = topCarrierMember?.id && byId.has(String(topCarrierMember.id))
      ? cBrief(String(topCarrierMember.id))
      : topCarrierMember?.name
        ? { id: String(topCarrierMember.id || ""), code: String(topCarrierMember.code || ""), name: String(topCarrierMember.name), nameAr: String(topCarrierMember.nameAr || topCarrierMember.name) }
        : null;

    return Response.json({
      fetchedAt: new Date().toISOString(),
      todayBaghdad,
      selectedDate,
      issueNumber: computeIssueNumber(selectedDate),
      availableDates,
      iraqId: String(iraq._id),
      allianceId: myAllianceId,
      allianceName: String(myAlliance?.name || "P.A.S.T.A."),
      allianceMemberCount: allianceMembers.length,
      allianceMembers,
      kpis: {
        treasury,
        liquidMoney,
        dailyIncome,
        population,
        activeCitizens,
        development,
        alliesCount: Array.isArray(iraq.allies) ? iraq.allies.length : 0,
        pactsCount: Array.isArray(iraq.defensivePacts) ? iraq.defensivePacts.length : 0,
        warsCount: Array.isArray(iraq.warsWith) ? iraq.warsWith.length : 0,
        eventsToday: eventsForDay.length,
        worldEventsToday: worldCountForDay,
        wins,
        losses,
        openedByUs,
        openedAgainstUs,
        transferTotal,
        transferCount,
      },
      enemyDrain: enemyDrain
        ? {
            total: enemyDrain.total,
            count: enemyDrain.count,
            avg: enemyDrain.avg,
            treasuryPct,
            maxBattle: enemyDrain.maxBattle,
          }
        : { total: 0, count: 0, avg: 0, treasuryPct: 0, maxBattle: null },
      allianceCohesion: {
        battlePct: cachedIntel?.cohesion?.battleCohesionPct ?? null,
        transfersKeptPct: cachedIntel?.cohesion?.transfersKeptInsidePct ?? null,
        strategicLevels: myRes?.totalLevels ?? strategicLevels,
        strategicCopies: myRes?.totalCopies ?? strategicCopies,
        topCarrier: topCarrierMember?.name || null,
        topCarrierObj,
      },
      events: eventsForDay,
      capabilities: {
        imgbbConfigured: Boolean((process.env.IMGBB_KEY || process.env.IMGBB_API_KEY || "").trim()),
        geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
      },
      editor: {
        username: session.username,
        roleLabel: session.roleLabel,
      },
    });
  } catch (e) {
    return Response.json(
      { error: "تعذر جلب سجل أحداث الموجز من WarEra", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
