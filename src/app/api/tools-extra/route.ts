import { NextRequest } from "next/server";
import {
  cacheGet,
  cacheSet,
  extractLeaderToken,
  mapLimit,
  pickKey,
  safeEqual,
  trpcBatch,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";
import { resolveManagedCountry } from "@/lib/countries";
import { fetchAllCountryUserIds, trpcGetFast } from "@/lib/mu-allocator";
import { getDiscordConfigState } from "@/lib/alerts-and-metrics";
import {
  DEFAULT_AUTO_ALERT_CONFIG,
  ensureAutoAlertScheduler,
  getMarketPriceHistory,
  loadAutoAlertState,
  recordMarketSnapshot,
  runAutoBattleAlertScan,
  sanitizeAutoConfig,
  saveAutoAlertState,
} from "@/lib/tools-extra";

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
  case1: "صندوق عادي",
  case2: "صندوق متميز",
  woodenCase: "صندوق خشبي",
  scraps: "خردة",
};

const MARKET_WATCH_ITEMS = [
  "oil",
  "paper",
  "steel",
  "concrete",
  "bread",
  "steak",
  "cookedFish",
  "lightAmmo",
  "ammo",
  "heavyAmmo",
  "cocain",
  "iron",
  "lead",
  "grain",
  "petroleum",
  "wood",
  "limestone",
  "coca",
  "scraps",
  "case1",
  "case2",
];

function summarizePlayer(u: AnyObj) {
  const s = u?.skills || {};
  const atk = s.attack || {};
  const hp = s.health || {};
  const hg = s.hunger || {};
  const en = s.energy || {};
  const prod = s.production || {};
  const mgmt = s.management || {};
  const critC = s.criticalChance || {};
  const critD = s.criticalDamages || {};
  const prec = s.precision || {};
  const arm = s.armor || {};
  const dodge = s.dodge || {};
  const loot = s.lootChance || {};
  const comps = s.companies || {};
  const wealth = u?.stats?.wealth || {};
  return {
    _id: String(u._id || ""),
    username: String(u.username || "—"),
    avatarUrl: u.avatarUrl || null,
    isActive: Boolean(u.isActive),
    level: Number(u?.leveling?.level ?? 0),
    militaryRank: Number(u?.militaryRank ?? 0),
    countryId: u.country || null,
    muId: u.mu || null,
    buffs: Array.isArray(u?.buffs?.buffCodes) ? u.buffs.buffCodes : [],
    buffEndAt: u?.buffs?.buffEndAt || null,
    weeklyDmg: Number(u?.rankings?.weeklyUserDamages?.value ?? 0),
    totalDmg: Number(u?.rankings?.userDamages?.value ?? 0),
    wealthTotal: Math.round(Number(wealth.total ?? u?.rankings?.userWealth?.value ?? 0) * 100) / 100,
    wealthBreakdown: {
      companies: Math.round(Number(wealth.companies ?? 0) * 100) / 100,
      items: Math.round(Number(wealth.items ?? 0) * 100) / 100,
      money: Math.round(Number(wealth.money ?? 0) * 100) / 100,
      equipments: Math.round(Number(wealth.equipments ?? 0) * 100) / 100,
      weapons: Math.round(Number(wealth.weapons ?? 0) * 100) / 100,
    },
    casesOpened: Number(u?.rankings?.userCasesOpened?.value ?? 0),
    skills: {
      attackTotal: Number(atk.total ?? atk.value ?? 0),
      attackBase: Number(atk.value ?? 0),
      attackWeapon: Number(atk.weapon ?? 0),
      attackLevel: Number(atk.level ?? 0),
      ammoPercent: Number(atk.ammoPercent ?? 0),
      buffsPercent: Number(atk.buffsPercent ?? 0),
      debuffsPercent: Number(atk.debuffsPercent ?? 0),
      militaryRankPercent: Number(atk.militaryRankPercent ?? 0),
      critChance: Number(critC.total ?? critC.value ?? 0),
      critChanceWeapon: Number(critC.weapon ?? 0),
      critDamages: Number(critD.total ?? critD.value ?? 0),
      critDamagesEquip: Number(critD.equipment ?? 0),
      precision: Number(prec.total ?? prec.value ?? 0),
      precisionEquip: Number(prec.equipment ?? 0),
      armor: Number(arm.total ?? arm.value ?? 0),
      dodge: Number(dodge.total ?? dodge.value ?? 0),
      healthCur: Number(hp.currentBarValue ?? 0),
      healthMax: Number(hp.total ?? hp.value ?? 100),
      hungerCur: Number(hg.currentBarValue ?? 0),
      hungerMax: Number(hg.total ?? hg.value ?? 4),
      energyCur: Number(en.currentBarValue ?? 0),
      energyMax: Number(en.total ?? en.value ?? 100),
      productionTotal: Number(prod.total ?? prod.value ?? 0),
      productionHourly: Number(prod.hourlyBarRegen ?? 0),
      productionLevel: Number(prod.level ?? 0),
      managementTotal: Number(mgmt.total ?? mgmt.value ?? 0),
      lootChance: Number(loot.total ?? loot.value ?? 0),
      companiesLevel: Number(comps.level ?? 0),
    },
  };
}

async function lookupPlayerByUsername(username: string, headers: Record<string, string>) {
  const clean = username.trim().slice(0, 60);
  if (!clean) return null;
  const search = await trpcGetFast("search.searchAnything", { searchText: clean }, headers, 8000);
  const userIds: string[] = Array.isArray(search?.userIds) ? search.userIds : [];
  if (!userIds.length) return null;
  const u = await trpcGetFast("user.getUserById", { userId: userIds[0] }, headers, 8000);
  return u?._id ? u : null;
}

function isSameOriginOk(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser or same-origin without Origin header
  try {
    const oHost = new URL(origin).host;
    const reqHost = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
    return Boolean(reqHost && oHost === reqHost);
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  ensureAutoAlertScheduler();
  const sp = req.nextUrl.searchParams;
  const mode = (sp.get("mode") || "auto_status").trim();
  const headers = upstreamHeaders(pickKey(req));

  // 1) Auto-alert watcher status
  if (mode === "auto_status") {
    const target = resolveManagedCountry(sp.get("country") || "iq");
    const [state, discord] = await Promise.all([
      loadAutoAlertState(),
      getDiscordConfigState(target.id),
    ]);
    return Response.json(
      {
        ok: true,
        config: state.config,
        lastRunAt: state.lastRunAt,
        lastSummary: state.lastSummary,
        sentLog: state.sentLog,
        sentKeysCount: state.sentKeys.length,
        webhookConfigured: discord.webhookConfigured,
        webhookMasked: discord.webhookMasked,
        countryNameAr: target.nameAr,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // 2) Single player lookup for Profit Simulator
  if (mode === "player") {
    const username = (sp.get("username") || "").trim();
    if (!username) return Response.json({ error: "أدخل اسم اللاعب" }, { status: 400 });
    try {
      const u = await lookupPlayerByUsername(username, headers);
      if (!u) return Response.json({ error: "لم يتم العثور على اللاعب" }, { status: 404 });
      return Response.json({ ok: true, player: summarizePlayer(u) }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return Response.json({ error: "تعذّر جلب بيانات اللاعب" }, { status: 502 });
    }
  }

  // 3) Side-by-side Player & Gear Compare
  if (mode === "compare") {
    const u1Name = (sp.get("u1") || "").trim();
    const u2Name = (sp.get("u2") || "").trim();
    if (!u1Name || !u2Name) {
      return Response.json({ error: "يرجى إدخال اسمَي اللاعبَين للمقارنة" }, { status: 400 });
    }
    try {
      const [u1Raw, u2Raw, countriesResp] = await Promise.all([
        lookupPlayerByUsername(u1Name, headers),
        lookupPlayerByUsername(u2Name, headers),
        cacheGet<AnyObj[]>("meta:countries") ?? trpcGetFast("country.getAllCountries", undefined, headers, 10000),
      ]);
      if (Array.isArray(countriesResp) && countriesResp.length) cacheSet("meta:countries", countriesResp, 15 * 60 * 1000);
      const cMap = new Map<string, string>();
      for (const c of Array.isArray(countriesResp) ? countriesResp : []) if (c?._id) cMap.set(c._id, String(c.name || ""));

      const wrap = (u: AnyObj | null) => {
        if (!u) return null;
        const sum = summarizePlayer(u);
        return { ...sum, countryName: (sum.countryId && cMap.get(sum.countryId)) || "—" };
      };
      const p1 = wrap(u1Raw);
      const p2 = wrap(u2Raw);
      if (!p1 || !p2) {
        return Response.json(
          { error: !p1 ? `لم يتم العثور على اللاعب: ${u1Name}` : `لم يتم العثور على اللاعب: ${u2Name}` },
          { status: 404 },
        );
      }
      return Response.json({ ok: true, p1, p2 }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return Response.json({ error: "تعذّر مقارنة اللاعبَين حالياً" }, { status: 502 });
    }
  }

  // 4) Market Price History, Order Book & Arbitrage Spreads
  if (mode === "market") {
    const rawItem = (sp.get("item") || "oil").trim();
    const item = MARKET_WATCH_ITEMS.includes(rawItem) ? rawItem : "oil";
    const force = sp.get("refresh") === "1";
    const ck = `tools-extra:market:${item}`;
    if (!force) {
      const hit = cacheGet<AnyObj>(ck);
      if (hit) return Response.json({ ...hit, cacheStatus: "HIT" }, { headers: { "Cache-Control": "public, max-age=30" } });
    }
    try {
      const [pricesResp, selectedBook] = await Promise.all([
        trpcGetFast("itemTrading.getPrices", undefined, headers, 10000),
        trpcGetFast("tradingOrder.getTopOrders", { itemCode: item, limit: 12 }, headers, 8000),
      ]);
      const prices: Record<string, number> = pricesResp && typeof pricesResp === "object" ? pricesResp : {};
      await recordMarketSnapshot(prices);

      // Scan order-book spreads across key commodities (fast batched/limited concurrency)
      const spreadTargets = MARKET_WATCH_ITEMS.slice(0, 14);
      const spreads: AnyObj[] = [];
      await mapLimit(spreadTargets, 5, async (code) => {
        const bk = code === item
          ? selectedBook
          : await trpcGetFast("tradingOrder.getTopOrders", { itemCode: code, limit: 4 }, headers, 6000);
        const sells: AnyObj[] = Array.isArray(bk?.sellOrders) ? bk.sellOrders : [];
        const buys: AnyObj[] = Array.isArray(bk?.buyOrders) ? bk.buyOrders : [];
        const bestAsk = sells.length ? Math.min(...sells.map((o) => Number(o.price || 0)).filter((x) => x > 0)) : 0;
        const bestBid = buys.length ? Math.max(...buys.map((o) => Number(o.price || 0)).filter((x) => x > 0)) : 0;
        const spread = bestAsk > 0 && bestBid > 0 ? bestAsk - bestBid : 0;
        const spreadPct = bestBid > 0 && spread > 0 ? Math.round((spread / bestBid) * 1000) / 10 : 0;
        spreads.push({
          code,
          nameAr: ITEM_NAMES_AR[code] || code,
          marketPrice: Math.round(Number(prices[code] || 0) * 10000) / 10000,
          bestBid: Math.round(bestBid * 10000) / 10000,
          bestAsk: Math.round(bestAsk * 10000) / 10000,
          spread: Math.round(spread * 10000) / 10000,
          spreadPct,
          askQty: Number(sells[0]?.quantity || 0),
          bidQty: Number(buys[0]?.quantity || 0),
        });
      });
      spreads.sort((a, b) => b.spreadPct - a.spreadPct);

      const history = await getMarketPriceHistory(item, 60);
      const buyOrders = (Array.isArray(selectedBook?.buyOrders) ? selectedBook.buyOrders : [])
        .map((o: AnyObj) => ({ price: Number(o.price || 0), quantity: Number(o.quantity || 0), offerAt: o.offerAt || null }))
        .filter((o: AnyObj) => o.price > 0)
        .sort((a: AnyObj, b: AnyObj) => b.price - a.price);
      const sellOrders = (Array.isArray(selectedBook?.sellOrders) ? selectedBook.sellOrders : [])
        .map((o: AnyObj) => ({ price: Number(o.price || 0), quantity: Number(o.quantity || 0), offerAt: o.offerAt || null }))
        .filter((o: AnyObj) => o.price > 0)
        .sort((a: AnyObj, b: AnyObj) => a.price - b.price);

      const bestBid = buyOrders[0]?.price || 0;
      const bestAsk = sellOrders[0]?.price || 0;
      const payload = {
        ok: true,
        fetchedAt: Date.now(),
        selectedItem: item,
        selectedNameAr: ITEM_NAMES_AR[item] || item,
        items: MARKET_WATCH_ITEMS.map((code) => ({
          code,
          nameAr: ITEM_NAMES_AR[code] || code,
          price: Math.round(Number(prices[code] || 0) * 10000) / 10000,
        })).filter((x) => x.price > 0),
        orderBook: {
          bestBid: Math.round(bestBid * 10000) / 10000,
          bestAsk: Math.round(bestAsk * 10000) / 10000,
          spread: bestAsk > 0 && bestBid > 0 ? Math.round((bestAsk - bestBid) * 10000) / 10000 : 0,
          spreadPct: bestAsk > 0 && bestBid > 0 ? Math.round(((bestAsk - bestBid) / bestBid) * 1000) / 10 : 0,
          buyOrders: buyOrders.slice(0, 10),
          sellOrders: sellOrders.slice(0, 10),
        },
        history,
        spreads,
        prices,
      };
      cacheSet(ck, payload, 60 * 1000);
      return Response.json({ ...payload, cacheStatus: "LIVE" }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return Response.json({ error: "تعذّر تحميل بيانات السوق ودفتر الأوامر" }, { status: 502 });
    }
  }

  // 5) Employee & Hammer Manager (Country or Specific Owner Companies + Optimal Assignment)
  if (mode === "workers") {
    const target = resolveManagedCountry(sp.get("country") || "iq");
    const ownerName = (sp.get("owner") || "").trim();
    const force = sp.get("refresh") === "1";
    const ck = `tools-extra:workers:${target.id}:${ownerName.toLowerCase()}`;
    if (!force && !ownerName) {
      const hit = cacheGet<AnyObj>(ck);
      if (hit) return Response.json({ ...hit, cacheStatus: "HIT" }, { headers: { "Cache-Control": "public, max-age=120" } });
    }
    try {
      const [gameConfig, pricesResp, regsObj, roster] = await Promise.all([
        cacheGet<AnyObj>("meta:gameConfig") ?? trpcGetFast("gameConfig.getGameConfig", undefined, headers, 10000),
        trpcGetFast("itemTrading.getPrices", undefined, headers, 10000),
        cacheGet<AnyObj>("meta:regions") ?? trpcGetFast("region.getRegionsObject", undefined, headers, 10000),
        fetchAllCountryUserIds(target.id, headers, force),
      ]);
      if (gameConfig) cacheSet("meta:gameConfig", gameConfig, 30 * 60 * 1000);
      if (regsObj) cacheSet("meta:regions", regsObj, 30 * 60 * 1000);

      const prices: Record<string, number> = pricesResp && typeof pricesResp === "object" ? pricesResp : {};
      const itemsCfg: Record<string, AnyObj> = gameConfig?.items || {};

      // Gold per PP for each item
      const goldPerPPByItem = new Map<string, number>();
      for (const [code, def] of Object.entries(itemsCfg)) {
        const sell = Number(prices[code] ?? 0);
        if (sell <= 0) continue;
        const needs = (def?.productionNeeds || {}) as Record<string, number>;
        const matCost = Object.entries(needs).reduce((s, [m, q]) => s + Number(prices[m] ?? 0) * Number(q || 0), 0);
        const pp = Math.max(1, Number(def?.productionPoints || 1));
        goldPerPPByItem.set(code, Math.round(((sell - matCost) / pp) * 10000) / 10000);
      }

      // Fetch owner companies if requested, else top active companies from cached company scan / top owners
      let ownerInfo: AnyObj | null = null;
      let companies: AnyObj[] = [];

      if (ownerName) {
        const owner = await lookupPlayerByUsername(ownerName, headers);
        if (!owner) return Response.json({ error: `لم يتم العثور على المالك: ${ownerName}` }, { status: 404 });
        ownerInfo = summarizePlayer(owner);
        const cResp = await trpcGetFast("company.getCompanies", { userId: owner._id, perPage: 30 }, headers, 10000);
        const cIds: string[] = (Array.isArray(cResp) ? cResp : cResp?.items || [])
          .map((x: any) => (typeof x === "string" ? x : x?._id))
          .filter((x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x));
        if (cIds.length) {
          const rawComps = await trpcBatch("company.getById", cIds.map((companyId) => ({ companyId })), headers, { chunkSize: 30, concurrency: 3, timeoutMs: 12000 });
          for (const c of rawComps as AnyObj[]) {
            if (!c?._id) continue;
            const reg = c.region && regsObj ? regsObj[c.region] : null;
            const code = String(c.itemCode || c.type || "");
            const gpp = goldPerPPByItem.get(code) ?? 0;
            companies.push({
              _id: c._id,
              name: c.name || "شركة",
              itemCode: code,
              itemNameAr: ITEM_NAMES_AR[code] || code,
              regionName: reg?.name || "—",
              isFull: Boolean(c.isFull),
              production: Math.round(Number(c.production || 0) * 10) / 10,
              autoEngineLvl: Number(c?.activeUpgradeLevels?.automatedEngine ?? 0),
              storageLvl: Number(c?.activeUpgradeLevels?.storage ?? 0),
              breakRoomLvl: Number(c?.activeUpgradeLevels?.breakRoom ?? 0),
              goldPerPP: gpp,
              estimatedValue: Math.round(Number(c.estimatedValue || 0) * 100) / 100,
              ownerName: owner.username,
            });
          }
        }
      } else {
        const cachedComp = cacheGet<AnyObj>(`p4:companies:${target.id}:120`);
        const sampleIds = roster.map((u) => u._id).filter((x): x is string => typeof x === "string").slice(0, 18);
        if (Array.isArray(cachedComp?.topCompanies) && cachedComp.topCompanies.length) {
          companies = cachedComp.topCompanies.slice(0, 25).map((c: AnyObj) => {
            const code = String(c.type || "");
            return {
              _id: c.companyId,
              name: c.name || "شركة",
              itemCode: code,
              itemNameAr: ITEM_NAMES_AR[code] || code,
              regionName: c.regionName || "—",
              isFull: Boolean(c.isFull),
              production: Math.round(Number(c.production || 0) * 10) / 10,
              autoEngineLvl: Number(c.autoEngineLvl ?? 0),
              storageLvl: Number(c.storageLvl ?? 0),
              breakRoomLvl: Number(c.breakRoomLvl ?? 0),
              goldPerPP: goldPerPPByItem.get(code) ?? 0,
              estimatedValue: Number(c.estimatedValue || 0),
              ownerName: c.ownerName || "—",
            };
          });
        } else if (sampleIds.length) {
          const lists = await mapLimit(sampleIds, 6, async (uid) => {
            const cr = await trpcGetFast("company.getCompanies", { userId: uid, perPage: 10 }, headers, 7000);
            return (Array.isArray(cr) ? cr : cr?.items || []).map((x: any) => (typeof x === "string" ? x : x?._id)).filter(Boolean);
          });
          const uniq = [...new Set(lists.flat())].slice(0, 25);
          if (uniq.length) {
            const rawComps = await trpcBatch("company.getById", uniq.map((companyId) => ({ companyId })), headers, { chunkSize: 25, concurrency: 3, timeoutMs: 12000 });
            for (const c of rawComps as AnyObj[]) {
              if (!c?._id) continue;
              const reg = c.region && regsObj ? regsObj[c.region] : null;
              const code = String(c.itemCode || c.type || "");
              companies.push({
                _id: c._id,
                name: c.name || "شركة",
                itemCode: code,
                itemNameAr: ITEM_NAMES_AR[code] || code,
                regionName: reg?.name || "—",
                isFull: Boolean(c.isFull),
                production: Math.round(Number(c.production || 0) * 10) / 10,
                autoEngineLvl: Number(c?.activeUpgradeLevels?.automatedEngine ?? 0),
                storageLvl: Number(c?.activeUpgradeLevels?.storage ?? 0),
                breakRoomLvl: Number(c?.activeUpgradeLevels?.breakRoom ?? 0),
                goldPerPP: goldPerPPByItem.get(code) ?? 0,
                estimatedValue: Math.round(Number(c.estimatedValue || 0) * 100) / 100,
                ownerName: "—",
              });
            }
          }
        }
      }
      companies.sort((a, b) => b.goldPerPP - a.goldPerPP || b.autoEngineLvl - a.autoEngineLvl);

      // Load active eco/worker profiles from country roster (sample top 40 for speed)
      const workerIds = roster.map((u) => u._id).filter((x): x is string => typeof x === "string").slice(0, 40);
      const rawWorkers = workerIds.length
        ? await trpcBatch("user.getUserById", workerIds.map((userId) => ({ userId })), headers, { chunkSize: 20, concurrency: 3, timeoutMs: 14000 })
        : [];
      const workers = (rawWorkers as AnyObj[])
        .filter((u) => u?._id)
        .map((u) => {
          const p = u?.skills?.production || {};
          const m = u?.skills?.management || {};
          const prodTotal = Number(p.total ?? p.value ?? 0);
          const hourlyRegen = Number(p.hourlyBarRegen ?? 0);
          const estDailyPP = Math.round(hourlyRegen * 24 * 10) / 10 || Math.round(prodTotal * 10) / 10;
          return {
            _id: String(u._id),
            username: String(u.username || "—"),
            avatarUrl: u.avatarUrl || null,
            isActive: Boolean(u.isActive),
            level: Number(u?.leveling?.level ?? 0),
            productionTotal: Math.round(prodTotal * 10) / 10,
            productionLevel: Number(p.level ?? 0),
            hourlyRegen: Math.round(hourlyRegen * 100) / 100,
            estDailyPP,
            managementTotal: Number(m.total ?? m.value ?? 0),
            worksCount: Number(u?.stats?.worksCount ?? 0),
          };
        })
        .sort((a, b) => b.estDailyPP - a.estDailyPP || b.productionTotal - a.productionTotal);

      // Optimal assignment pairing: top daily-PP workers -> highest Gold/PP open companies
      const openCompanies = companies.filter((c) => !c.isFull && c.goldPerPP > 0);
      const targetPool = openCompanies.length ? openCompanies : companies.filter((c) => c.goldPerPP > 0);
      const recommendations = workers.slice(0, 12).map((w, idx) => {
        const comp = targetPool.length ? targetPool[idx % targetPool.length] : null;
        const estDailyValue = comp ? Math.round(w.estDailyPP * comp.goldPerPP * 100) / 100 : 0;
        return {
          workerName: w.username,
          workerLevel: w.level,
          estDailyPP: w.estDailyPP,
          productionTotal: w.productionTotal,
          companyId: comp?._id || null,
          companyName: comp?.name || "—",
          itemNameAr: comp?.itemNameAr || "—",
          goldPerPP: comp?.goldPerPP ?? 0,
          estDailyValue,
        };
      });

      const payload = {
        ok: true,
        fetchedAt: Date.now(),
        countryNameAr: target.nameAr,
        ownerInfo,
        companies: companies.slice(0, 30),
        workers: workers.slice(0, 30),
        recommendations,
        summary: {
          workersScanned: workers.length,
          companiesCount: companies.length,
          openCompaniesCount: openCompanies.length,
          bestGoldPerPP: targetPool[0]?.goldPerPP ?? 0,
          totalEstDailyValue: Math.round(recommendations.reduce((s, r) => s + r.estDailyValue, 0) * 100) / 100,
        },
      };
      if (!ownerName) cacheSet(ck, payload, 3 * 60 * 1000);
      return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return Response.json({ error: "تعذّر تحميل بيانات العمال والشركات" }, { status: 502 });
    }
  }

  return Response.json({ error: "وضع غير معروف" }, { status: 400 });
}

export async function POST(req: NextRequest) {
  ensureAutoAlertScheduler();
  if (!isSameOriginOk(req)) {
    return Response.json({ error: "طلب غير مصرح من هذا المصدر" }, { status: 403 });
  }

  const leader = verifyLeaderToken(extractLeaderToken(req));
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const authHeader = (req.headers.get("authorization") || "").trim();
  const cronOk = Boolean(
    cronSecret && authHeader.startsWith("Bearer ") && safeEqual(authHeader.slice(7).trim(), cronSecret),
  );

  let body: AnyObj = {};
  try {
    body = await req.json();
  } catch {}
  const action = String(body?.action || "");

  if (!leader && !(action === "run_auto_now" && cronOk)) {
    return Response.json(
      { error: "إدارة الرصد التلقائي لديسكورد تتطلب تسجيل دخول القيادة أو وزارة الإعلام." },
      { status: 401 },
    );
  }

  const state = await loadAutoAlertState();

  if (action === "save_auto_config") {
    const nextCfg = sanitizeAutoConfig(body?.config, state.config || DEFAULT_AUTO_ALERT_CONFIG);
    state.config = nextCfg;
    await saveAutoAlertState(state);
    return Response.json({
      ok: true,
      config: state.config,
      message: nextCfg.enabled
        ? `تم تفعيل الرصد التلقائي كل ${nextCfg.intervalMin} دقيقة ✓`
        : "تم إيقاف الرصد التلقائي ✓",
    });
  }

  if (action === "clear_auto_log") {
    state.sentKeys = [];
    state.sentLog = [];
    state.lastSummary = "تم مسح سجل منع التكرار";
    await saveAutoAlertState(state);
    return Response.json({ ok: true, message: "تم مسح سجل التنبيهات المرسلة ✓" });
  }

  if (action === "run_auto_now") {
    const res = await runAutoBattleAlertScan({
      headers: upstreamHeaders(pickKey(req)),
      forceBypassDedupe: Boolean(body?.forceResend),
      triggerSource: leader ? `manual:${leader.username || "leader"}` : "cron_api",
    });
    return Response.json(res, { status: res.ok ? 200 : 400 });
  }

  return Response.json({ error: "أمر غير معروف" }, { status: 400 });
}
