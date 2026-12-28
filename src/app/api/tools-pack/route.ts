import { NextRequest } from "next/server";
import {
  cacheGet,
  cacheSet,
  extractLeaderToken,
  mapLimit,
  pickKey,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";
import { MANAGED_COUNTRIES, resolveManagedCountry } from "@/lib/countries";
import { trpcGetFast } from "@/lib/mu-allocator";
import { getDiscordConfigState, sendDiscordWebhookPayload } from "@/lib/alerts-and-metrics";
import { recordMarketSnapshot } from "@/lib/tools-extra";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AnyObj = Record<string, any>;

const ITEM_NAMES_AR: Record<string, string> = {
  limestone: "حجر جيري",
  grain: "قمح",
  livestock: "ماشية",
  fish: "سمك",
  iron: "حديد",
  coca: "كوكا",
  lead: "رصاص",
  petroleum: "بترول خام",
  wood: "خشب",
  concrete: "خرسانة",
  steel: "فولاذ",
  bread: "خبز",
  steak: "ستيك",
  cookedFish: "سمك مطبوخ",
  lightAmmo: "ذخيرة خفيفة",
  ammo: "ذخيرة متوسطة",
  heavyAmmo: "ذخيرة ثقيلة",
  cocain: "حبوب/كوكايين",
  oil: "نفط مكرر",
  paper: "ورق",
  case1: "صندوق عادي (Case 1)",
  case2: "صندوق متميز (Case 2)",
  woodenCase: "صندوق خشبي",
  scraps: "خردة (Scraps)",
  toolScraps: "خردة أدوات",
};

const GIVEAWAY_RE = /(giveaway|raffle|free\s+(?:gold|money|case|item|ammo|food|bread|steak|pill)|سحب|هدية|جائزة|توزيع|مسابقة|قرعة)/i;

const HIGH_BOUNTY_RATE_PER_1K = 0.04; // 40 gold per 1,000,000 damage
const HIGH_BOUNTY_MIN_POOL = 50;      // > 50 gold remaining
const EASY_GEAR_MAX_DMG = 100_000;    // 10,000 - 100,000 dmg or less

function stripHtml(s: string): string {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function tierFromCode(code: string | undefined | null): { tier: number; rarity: string; labelAr: string } {
  const c = String(code || "");
  const m = c.match(/(\d+)$/);
  const n = m ? Number(m[1]) : 1;
  if (n >= 6) return { tier: 6, rarity: "mythic", labelAr: "ذهبي / خرافي (T6)" };
  if (n === 5) return { tier: 5, rarity: "legendary", labelAr: "ذهبي / أسطوري (T5)" };
  if (n === 4) return { tier: 4, rarity: "epic", labelAr: "بنفسجي / ملحمي (T4)" };
  if (n === 3) return { tier: 3, rarity: "rare", labelAr: "أزرق / نادر (T3)" };
  if (n === 2) return { tier: 2, rarity: "uncommon", labelAr: "أخضر / غير شائع (T2)" };
  return { tier: 1, rarity: "common", labelAr: "شائع (T1)" };
}

function gearNameAr(code: string): string {
  const c = String(code || "").toLowerCase();
  const base = c.startsWith("helmet") ? "خوذة"
    : c.startsWith("chest") ? "درع صدر"
    : c.startsWith("pants") ? "بنطال"
    : c.startsWith("boots") ? "حذاء"
    : c.startsWith("gloves") ? "قفازات"
    : c.startsWith("sickle") ? "منجل"
    : c.startsWith("pickaxe") ? "معول"
    : c.startsWith("skillet") ? "مقلاة"
    : c.startsWith("hammer") ? "مطرقة"
    : c.startsWith("flask") ? "قارورة"
    : c.startsWith("caliper") ? "فرجار"
    : code;
  const num = String(code || "").match(/(\d+)$/)?.[1];
  return num ? `${base} T${num}` : base;
}

const fmt = (n: number, d = 1) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: d });

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const key = pickKey(req);
  const headers = upstreamHeaders(key);

  // Optional player lookup for Luck Inspector
  const lookup = (sp.get("lookup") || "").trim();
  if (lookup) {
    try {
      const search = await trpcGetFast("search.searchAnything", { searchText: lookup }, headers, 8000);
      const userIds: string[] = Array.isArray(search?.userIds) ? search.userIds : [];
      if (!userIds.length) {
        return Response.json({ ok: false, error: "لم يتم العثور على لاعب بهذا الاسم" }, { status: 404 });
      }
      const u = await trpcGetFast("user.getUserById", { userId: userIds[0] }, headers, 8000);
      if (!u?._id) {
        return Response.json({ ok: false, error: "تعذّر تحميل بيانات اللاعب" }, { status: 404 });
      }
      const casesOpened = Number(u?.rankings?.userCasesOpened?.value ?? 0);
      const casesRank = u?.rankings?.userCasesOpened?.rank ?? null;
      const casesTier = u?.rankings?.userCasesOpened?.tier ?? null;
      const wealth = Number(u?.rankings?.userWealth?.value ?? 0);
      const lootPts = Number(u?.skills?.lootChance?.level ?? 0);
      return Response.json({
        ok: true,
        player: {
          _id: u._id,
          username: u.username || lookup,
          avatarUrl: u.avatarUrl || null,
          level: Number(u?.leveling?.level ?? 0),
          casesOpened,
          casesRank,
          casesTier,
          wealth: Math.round(wealth * 100) / 100,
          lootSkillLevel: lootPts,
        },
      });
    } catch {
      return Response.json({ ok: false, error: "فشل البحث في API اللعبة" }, { status: 502 });
    }
  }

  const force = sp.get("refresh") === "1";
  const cacheKey = "tools-pack:v2";
  if (!force) {
    const hit = cacheGet<AnyObj>(cacheKey);
    if (hit) return Response.json({ ...hit, cacheStatus: "HIT" }, { headers: { "Cache-Control": "public, max-age=60" } });
  }

  const pingStart = Date.now();
  try {
    const [gameConfig, pricesResp, battlesResp, articlesResp, countriesResp, regsObj] = await Promise.all([
      cacheGet<AnyObj>("meta:gameConfig") ?? trpcGetFast("gameConfig.getGameConfig", undefined, headers, 10000),
      trpcGetFast("itemTrading.getPrices", undefined, headers, 10000),
      trpcGetFast("battle.getBattles", { isActive: true, limit: 100 }, headers, 10000),
      trpcGetFast("article.getArticlesPaginated", { type: "last", limit: 40 }, headers, 10000),
      cacheGet<AnyObj[]>("meta:countries") ?? trpcGetFast("country.getAllCountries", undefined, headers, 10000),
      cacheGet<AnyObj>("meta:regions") ?? trpcGetFast("region.getRegionsObject", undefined, headers, 10000),
    ]);
    const latencyMs = Date.now() - pingStart;

    if (gameConfig && typeof gameConfig === "object") cacheSet("meta:gameConfig", gameConfig, 30 * 60 * 1000);
    if (Array.isArray(countriesResp) && countriesResp.length) cacheSet("meta:countries", countriesResp, 15 * 60 * 1000);
    if (regsObj && typeof regsObj === "object") cacheSet("meta:regions", regsObj, 30 * 60 * 1000);

    const prices: Record<string, number> = pricesResp && typeof pricesResp === "object" ? pricesResp : {};
    recordMarketSnapshot(prices).catch(() => {});
    const itemsCfg: Record<string, AnyObj> = gameConfig?.items || {};
    const mergingCost: Record<string, number> = gameConfig?.mergingCost || {
      common: 2,
      uncommon: 4,
      rare: 8,
      epic: 16,
      legendary: 32,
      mythic: 64,
    };

    // 1) Crafting Profitability Calculator
    const crafting = Object.entries(itemsCfg)
      .filter(([code, def]) => def?.productionNeeds && typeof def.productionNeeds === "object" && Object.keys(def.productionNeeds).length > 0 && Number(prices[code] ?? 0) > 0)
      .map(([code, def]) => {
        const needs = Object.entries(def.productionNeeds as Record<string, number>).map(([mat, qty]) => {
          const matPrice = Number(prices[mat] ?? 0);
          return {
            code: mat,
            nameAr: ITEM_NAMES_AR[mat] || mat,
            qty: Number(qty || 0),
            unitPrice: Math.round(matPrice * 1000) / 1000,
            totalCost: Math.round(matPrice * Number(qty || 0) * 1000) / 1000,
          };
        });
        const inputCost = needs.reduce((s, n) => s + n.totalCost, 0);
        const sellPrice = Number(prices[code] ?? 0);
        const profit = sellPrice - inputCost;
        const marginPct = inputCost > 0 ? Math.round((profit / inputCost) * 1000) / 10 : 0;
        const pp = Number(def.productionPoints || 1);
        const goldPerPP = pp > 0 ? Math.round((profit / pp) * 10000) / 10000 : 0;
        return {
          code,
          nameAr: ITEM_NAMES_AR[code] || code,
          rarity: def.rarity || "common",
          productionPoints: pp,
          needs,
          inputCost: Math.round(inputCost * 1000) / 1000,
          sellPrice: Math.round(sellPrice * 1000) / 1000,
          profit: Math.round(profit * 1000) / 1000,
          marginPct,
          goldPerPP,
          profitable: profit > 0,
        };
      })
      .sort((a, b) => b.goldPerPP - a.goldPerPP);

    // 2) Cases & Merging Costs
    const scrapPrice = Number(prices.scraps ?? 0);
    const cases = ["case1", "case2", "woodenCase"]
      .filter((c) => itemsCfg[c])
      .map((code) => ({
        code,
        nameAr: ITEM_NAMES_AR[code] || code,
        rarity: itemsCfg[code]?.rarity || "rare",
        marketPrice: Math.round(Number(prices[code] ?? 0) * 100) / 100,
        tradable: Boolean(itemsCfg[code]?.isTradable),
      }));

    const merging = Object.entries(mergingCost).map(([rarity, scrapsNeeded]) => ({
      rarity,
      scrapsNeeded: Number(scrapsNeeded || 0),
      estimatedCost: Math.round(Number(scrapsNeeded || 0) * scrapPrice * 100) / 100,
    }));

    // 3) Bounty Hunter across ALL active battles (highlighting >= 40/1M & pool > 50!)
    const managedIds = new Set(MANAGED_COUNTRIES.map((c) => c.id));
    const countryById = new Map<string, AnyObj>();
    for (const c of Array.isArray(countriesResp) ? countriesResp : []) if (c?._id) countryById.set(c._id, c);

    const activeBattles: AnyObj[] = Array.isArray(battlesResp?.items) ? battlesResp.items : [];
    const bounties: AnyObj[] = [];
    for (const b of activeBattles) {
      const reg = b?.defender?.region && regsObj ? regsObj[b.defender.region] : null;
      const attC = countryById.get(b?.attacker?.country) || {};
      const defC = countryById.get(b?.defender?.country) || {};
      for (const side of ["attacker", "defender"] as const) {
        const sd = b?.[side];
        const pool = Number(sd?.moneyPool ?? 0);
        const rate1k = Number(sd?.moneyPer1kDamages ?? 0);
        if (pool <= 0 && rate1k <= 0) continue;
        const orders: string[] = Array.isArray(sd?.countryOrders) ? sd.countryOrders : [];
        const isManagedSide = managedIds.has(sd?.country);
        const hasManagedOrder = orders.some((id) => managedIds.has(id));
        const rate1m = Math.round(rate1k * 1000 * 100) / 100;
        const isHighBounty = rate1k >= HIGH_BOUNTY_RATE_PER_1K && pool > HIGH_BOUNTY_MIN_POOL;
        bounties.push({
          battleId: String(b._id),
          side,
          sideLabelAr: side === "attacker" ? "مهاجم" : "مدافع",
          countryCode: String((side === "attacker" ? attC : defC)?.code || "").toLowerCase(),
          countryName: String((side === "attacker" ? attC : defC)?.name || "—"),
          opponentName: String((side === "attacker" ? defC : attC)?.name || "—"),
          regionName: String(reg?.name || "منطقة قتال"),
          moneyPool: Math.round(pool * 100) / 100,
          moneyPoolTotal: Math.round(Number(sd?.moneyPoolTotal ?? pool) * 100) / 100,
          moneyPer1kDamages: Math.round(rate1k * 10000) / 10000,
          moneyPer1mDamages: rate1m,
          isHighBounty,
          isManaged: isManagedSide || hasManagedOrder,
          roundNumber: Number(b?.currentRound?.number ?? 1),
          url: `https://app.warera.io/battle/${b._id}`,
        });
      }
    }
    bounties.sort(
      (a, b) =>
        (b.isHighBounty ? 1 : 0) - (a.isHighBounty ? 1 : 0) ||
        (b.isManaged ? 1 : 0) - (a.isManaged ? 1 : 0) ||
        b.moneyPer1mDamages - a.moneyPer1mDamages ||
        b.moneyPool - a.moneyPool,
    );

    // 4) Easy Epic (Purple T4) / Legendary & Mythic (Gold T5/T6) Gear Hunter (<= 100,000 DMG!)
    const scanTargets = [...activeBattles]
      .sort((a, b) => {
        const aDmg = Number(a?.currentRound?.attacker?.damages ?? 0) + Number(a?.currentRound?.defender?.damages ?? 0);
        const bDmg = Number(b?.currentRound?.attacker?.damages ?? 0) + Number(b?.currentRound?.defender?.damages ?? 0);
        // Favor newer / lower-damage battles where epic/gold drops are easier to snipe
        return aDmg - bDmg;
      })
      .slice(0, key ? 32 : 18);

    const easyGearBattles: AnyObj[] = [];
    await mapLimit(scanTargets, key ? 8 : 5, async (b) => {
      const [atkRank, defRank] = await Promise.all([
        trpcGetFast("battleRanking.getRanking", { battleId: b._id, type: "user", side: "attacker", dataType: "damage", limit: 35 }, headers, 7000),
        trpcGetFast("battleRanking.getRanking", { battleId: b._id, type: "user", side: "defender", dataType: "damage", limit: 35 }, headers, 7000),
      ]);
      const reg = b?.defender?.region && regsObj ? regsObj[b.defender.region] : null;
      const attC = countryById.get(b?.attacker?.country) || {};
      const defC = countryById.get(b?.defender?.country) || {};

      const checkSide = (side: "attacker" | "defender", rankResp: AnyObj | null) => {
        const items: AnyObj[] = Array.isArray(rankResp?.items) ? rankResp.items : [];
        const hits: AnyObj[] = [];
        for (const row of items) {
          const code = row?.lootItem?.code;
          if (!code) continue;
          const info = tierFromCode(code);
          const dmg = Number(row?.value ?? 0);
          if (info.tier >= 4 && dmg <= EASY_GEAR_MAX_DMG) {
            hits.push({
              code,
              nameAr: gearNameAr(code),
              tier: info.tier,
              rarity: info.rarity,
              labelAr: info.labelAr,
              damage: dmg,
              rank: row?.rank ?? null,
            });
          }
        }
        if (!hits.length) return;
        hits.sort((x, y) => y.tier - x.tier || x.damage - y.damage);
        const best = hits[0];
        const sideCountry = side === "attacker" ? attC : defC;
        const oppCountry = side === "attacker" ? defC : attC;
        easyGearBattles.push({
          battleId: String(b._id),
          side,
          sideLabelAr: side === "attacker" ? "مهاجم" : "مدافع",
          countryCode: String(sideCountry?.code || "").toLowerCase(),
          countryName: String(sideCountry?.name || "—"),
          opponentName: String(oppCountry?.name || "—"),
          regionName: String(reg?.name || "منطقة قتال"),
          roundNumber: Number(b?.currentRound?.number ?? 1),
          bestItem: best,
          allHitsCount: hits.length,
          hits: hits.slice(0, 5),
          minDamage: Math.min(...hits.map((h) => h.damage)),
          maxTier: Math.max(...hits.map((h) => h.tier)),
          isManaged: managedIds.has(b?.[side]?.country),
          url: `https://app.warera.io/battle/${b._id}`,
        });
      };
      checkSide("attacker", atkRank);
      checkSide("defender", defRank);
    });

    easyGearBattles.sort((a, b) => b.maxTier - a.maxTier || a.minDamage - b.minDamage);

    // 5) Giveaway Finder
    const rawArticles: AnyObj[] = Array.isArray(articlesResp?.items) ? articlesResp.items : [];
    const giveaways = rawArticles
      .map((a) => {
        const title = String(a?.title || "");
        const excerpt = stripHtml(String(a?.content || "")).slice(0, 180);
        const matched = GIVEAWAY_RE.test(title) || GIVEAWAY_RE.test(excerpt);
        if (!matched) return null;
        return {
          _id: String(a._id),
          title: title || "مقال بدون عنوان",
          excerpt,
          language: String(a?.language || "—"),
          createdAt: a?.publishedAt || a?.createdAt || null,
          url: `https://app.warera.io/article/${a._id}`,
        };
      })
      .filter(Boolean);

    const statusOk = Boolean(gameConfig && pricesResp);
    const payload = {
      fetchedAt: Date.now(),
      status: {
        ok: statusOk,
        latencyMs,
        labelAr: !statusOk ? "متوقف" : latencyMs < 1500 ? "متاح وسريع" : latencyMs < 3500 ? "متاح (بطيء نسبياً)" : "بطء مرتفع",
      },
      thresholds: {
        highBountyPer1M: 40,
        highBountyMinPool: HIGH_BOUNTY_MIN_POOL,
        easyGearMaxDmg: EASY_GEAR_MAX_DMG,
      },
      lootConfig: gameConfig?.loot || null,
      scrapPrice: Math.round(scrapPrice * 1000) / 1000,
      cases,
      merging,
      crafting,
      bounties,
      highBountiesCount: bounties.filter((x) => x.isHighBounty).length,
      easyGearBattles,
      scannedBattlesForGear: scanTargets.length,
      giveaways,
      scannedArticlesCount: rawArticles.length,
    };

    cacheSet(cacheKey, payload, 2 * 60 * 1000);
    return Response.json({ ...payload, cacheStatus: force ? "REFRESHED" : "MISS" }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json(
      {
        status: { ok: false, latencyMs: Date.now() - pingStart, labelAr: "تعذّر الاتصال" },
        error: "تعذّر تحميل بيانات الأدوات الإضافية",
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 502 },
    );
  }
}

export async function POST(req: NextRequest) {
  const leader = verifyLeaderToken(extractLeaderToken(req));
  if (!leader) {
    return Response.json(
      { error: "إرسال تنبيهات ديسكورد يتطلب تسجيل دخول القيادة أو وزارة الإعلام من زر «الإعلام» أعلى الموقع." },
      { status: 401 },
    );
  }

  let body: AnyObj = {};
  try {
    body = await req.json();
  } catch {}

  const action = String(body?.action || "");
  const target = resolveManagedCountry(body?.country || req.nextUrl.searchParams.get("country"));
  const cfg = await getDiscordConfigState(target.id);

  if (!cfg.effectiveWebhook) {
    return Response.json(
      { error: "لم يتم ربط Discord Webhook بعد. افتح تبويب «التوسع والموارد» ← إعدادات ديسكورد وأضف الرابط أولاً." },
      { status: 400 },
    );
  }

  const pingEveryone = body?.mentionEveryone !== false;
  const contentPrefix = pingEveryone ? "@everyone " : "";
  const allowed_mentions = pingEveryone ? { parse: ["everyone"] } : { parse: [] };

  try {
    if (action === "send_bounty" && body?.bounty) {
      const b = body.bounty;
      const rate1m = Number(b.moneyPer1mDamages ?? (Number(b.moneyPer1kDamages || 0) * 1000));
      const res = await sendDiscordWebhookPayload(cfg.effectiveWebhook, {
        username: "صائد العقود والمكافآت — WarEra",
        content: `${contentPrefix}${b.isHighBounty ? "🔥 **فرصة باونتي عالية!**" : "💰 **تنبيه عقد / مكافأة معركة**"}`,
        allowed_mentions,
        embeds: [
          {
            title: `💰 ${b.countryName} (${b.sideLabelAr}) ضد ${b.opponentName}`,
            url: b.url || undefined,
            color: b.isHighBounty ? 0xf59e0b : 0x10b981,
            fields: [
              { name: "📍 المنطقة", value: String(b.regionName || "—"), inline: true },
              { name: "💵 المكافأة / مليون دمج", value: `**${fmt(rate1m, 1)} عملة / 1M**`, inline: true },
              { name: "🏦 المتبقي بالصندوق", value: `**${fmt(Number(b.moneyPool || 0), 1)} عملة**`, inline: true },
            ],
            footer: { text: `موقع العراق (7ayawi) · أرسل بواسطة ${leader.username || "القيادة"}` },
            timestamp: new Date().toISOString(),
          },
        ],
      });
      if (!res.ok) return Response.json({ error: res.error || "فشل الإرسال لديسكورد" }, { status: 502 });
      return Response.json({ ok: true, message: "تم إرسال معلومات الباونتي إلى ديسكورد بنجاح ✓" });
    }

    if (action === "send_high_bounties") {
      const list: AnyObj[] = Array.isArray(body?.bounties) ? body.bounties : [];
      if (!list.length) return Response.json({ error: "لا توجد معارك باونتي مطابقة (40+/1M و >50 عملة) حالياً." }, { status: 400 });
      const lines = list.slice(0, 12).map((b) =>
        `• **${b.countryName}** (${b.sideLabelAr}) ضد **${b.opponentName}** — \`${b.regionName}\` | **${fmt(b.moneyPer1mDamages, 1)}/1M** | متبقي **${fmt(b.moneyPool, 1)}g** | [دخول](${b.url})`,
      );
      const res = await sendDiscordWebhookPayload(cfg.effectiveWebhook, {
        username: "صائد الباونتي — WarEra",
        content: `${contentPrefix}🔥 **رصد ${list.length} معركة باونتي عالية (≥ 40 عملة / مليون وأكثر من 50 عملة)!**`,
        allowed_mentions,
        embeds: [
          {
            title: "💰 أعلى مكافآت المعارك النشطة الآن",
            color: 0xf59e0b,
            description: lines.join("\n"),
            footer: { text: `موقع العراق (7ayawi) · أرسل بواسطة ${leader.username || "القيادة"}` },
            timestamp: new Date().toISOString(),
          },
        ],
      });
      if (!res.ok) return Response.json({ error: res.error || "فشل الإرسال لديسكورد" }, { status: 502 });
      return Response.json({ ok: true, message: `تم إرسال ${list.length} باونتي إلى ديسكورد مع منشن @everyone ✓` });
    }

    if (action === "send_easy_gear") {
      const list: AnyObj[] = Array.isArray(body?.items) ? body.items : body?.item ? [body.item] : [];
      if (!list.length) return Response.json({ error: "لا يوجد عتاد بنفسجي أو ذهبي سهل مرصود حالياً." }, { status: 400 });
      const lines = list.slice(0, 12).map((g) => {
        const bi = g.bestItem || {};
        const tag = bi.tier >= 5 ? "🟡 ذهبي" : "🟣 بنفسجي";
        return `• ${tag} **${bi.nameAr || bi.code}** — **${g.countryName}** (${g.sideLabelAr}) ضد **${g.opponentName}** (\`${g.regionName}\`) | دمج مطلوب: **${fmt(bi.damage, 0)}** | [دخول](${g.url})`;
      });
      const res = await sendDiscordWebhookPayload(cfg.effectiveWebhook, {
        username: "صائد العتاد السهل — WarEra",
        content: `${contentPrefix}🎯 **رصد عتاد بنفسجي/ذهبي سهل في المعارك (≤ 100,000 دمج)!**`,
        allowed_mentions,
        embeds: [
          {
            title: "🛡️ فرص لوت بنفسجي وذهبي بدمج منخفض الآن",
            color: 0xa855f7,
            description: lines.join("\n"),
            footer: { text: `موقع العراق (7ayawi) · أرسل بواسطة ${leader.username || "القيادة"}` },
            timestamp: new Date().toISOString(),
          },
        ],
      });
      if (!res.ok) return Response.json({ error: res.error || "فشل الإرسال لديسكورد" }, { status: 502 });
      return Response.json({ ok: true, message: `تم إرسال تنبيه العتاد (${list.length}) مع منشن @everyone ✓` });
    }

    return Response.json({ error: "أمر غير معروف." }, { status: 400 });
  } catch (e) {
    return Response.json(
      { error: "تعذّر الإرسال إلى ديسكورد", details: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
