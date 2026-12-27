import { NextRequest } from "next/server";
import { resolveManagedCountry } from "@/lib/countries";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, mapLimit, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_TTL_MS = 2 * 60 * 1000;

type AnyObj = Record<string, any>;

async function trpcGet(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetchWithTimeout(url, { headers }, 8000);
      if (res.status === 429) {
        const ra = Number(res.headers.get("retry-after") || 0);
        await new Promise((r) => setTimeout(r, Math.min(2500, Math.max(600, ra * 1000 || 600 * (i + 1)))));
        continue;
      }
      if (!res.ok) return null;
      const json = await res.json();
      return json?.result?.data ?? null;
    } catch {
      if (i === 1) return null;
    }
  }
  return null;
}

function tierFromCode(code: string | undefined | null): { tier: number; rarity: string; labelAr: string } {
  const c = String(code || "");
  const m = c.match(/(\d+)$/);
  const n = m ? Number(m[1]) : 1;
  if (n >= 6) return { tier: 6, rarity: "mythic", labelAr: "خرافي (T6)" };
  if (n === 5) return { tier: 5, rarity: "legendary", labelAr: "أسطوري (T5)" };
  if (n === 4) return { tier: 4, rarity: "epic", labelAr: "ملحمي (T4)" };
  if (n === 3) return { tier: 3, rarity: "rare", labelAr: "نادر (T3)" };
  if (n === 2) return { tier: 2, rarity: "uncommon", labelAr: "غير شائع (T2)" };
  return { tier: 1, rarity: "common", labelAr: "شائع (T1)" };
}

function summarizeSideRanking(
  items: AnyObj[],
  userId: string,
  sideTotalDmg: number,
  tierValues: Record<number, number>,
) {
  const withLoot = items.filter((x) => x?.lootItem && typeof x.lootItem === "object");
  const lowestLoot = withLoot.length ? withLoot[withLoot.length - 1] : null;
  const highestLoot = withLoot.length ? withLoot[0] : null;

  const byTier: Record<number, { tier: number; rarity: string; labelAr: string; minDmg: number; count: number; sampleCode: string; estUnitUsd: number }> = {};
  let estLootPoolUsd = 0;
  for (const row of withLoot) {
    const info = tierFromCode(row.lootItem?.code);
    const dmg = Number(row.value || 0);
    const unitUsd = Number(tierValues[info.tier] ?? 0);
    estLootPoolUsd += unitUsd;
    if (!byTier[info.tier]) {
      byTier[info.tier] = { ...info, minDmg: dmg, count: 1, sampleCode: row.lootItem?.code || "item", estUnitUsd: unitUsd };
    } else {
      byTier[info.tier].count++;
      if (dmg < byTier[info.tier].minDmg) {
        byTier[info.tier].minDmg = dmg;
        byTier[info.tier].sampleCode = row.lootItem?.code || byTier[info.tier].sampleCode;
      }
    }
  }

  let myEntry: AnyObj | null = null;
  if (userId) {
    const hit = items.find((x) => x?.user === userId);
    if (hit) {
      myEntry = {
        rank: hit.rank ?? null,
        damage: Number(hit.value || 0),
        hasLoot: !!hit.lootItem,
        lootCode: hit.lootItem?.code || null,
        lootTier: hit.lootItem ? tierFromCode(hit.lootItem.code).rarity : null,
      };
    }
  }

  const rankedDmgSum = items.reduce((s, x) => s + Number(x?.value || 0), 0);
  const dmgBase = Math.max(sideTotalDmg || 0, rankedDmgSum, 0);
  const estLootPer1k = dmgBase > 0 && estLootPoolUsd > 0
    ? Math.round(Math.min(5, estLootPoolUsd / (dmgBase / 1000)) * 1000) / 1000
    : 0;

  return {
    rankedCount: items.length,
    lootSlots: withLoot.length,
    minLootDmg: lowestLoot ? Number(lowestLoot.value || 0) : null,
    minLootCode: lowestLoot?.lootItem?.code || null,
    minLootRarity: lowestLoot ? tierFromCode(lowestLoot.lootItem.code).rarity : null,
    topDmg: highestLoot ? Number(highestLoot.value || 0) : (items[0] ? Number(items[0].value || 0) : 0),
    estLootPoolUsd: Math.round(estLootPoolUsd * 100) / 100,
    estLootPer1k,
    tiers: Object.values(byTier).sort((a, b) => a.tier - b.tier),
    myEntry,
  };
}

export async function GET(req: NextRequest) {
  const target = resolveManagedCountry(
    req.nextUrl.searchParams.get("country") || req.nextUrl.searchParams.get("countryId"),
  );
  const targetId = target.id;
  const userId = (req.nextUrl.searchParams.get("userId") || "").trim();
  const force = req.nextUrl.searchParams.get("refresh") === "1";
  const cacheKey = `iraq:phase1:loot-radar:${targetId}:v4:${userId || "anon"}`;

  if (!force) {
    const cached = cacheGet<AnyObj>(cacheKey);
    if (cached) return Response.json({ ...cached, cacheStatus: "HIT" });
  }

  const key = pickKey(req);
  const hasKey = Boolean(key);
  const headers = upstreamHeaders(key);
  const fetchedAt = Date.now();
  const MAX_BATTLES = hasKey ? 24 : 12;
  const CONC = hasKey ? 8 : 4;

  try {
    // Reuse static metadata & live market prices from cache to save WarEra quota
    const [battlesResp, countries, regionsObj, alliancesResp, pricesRaw] = await Promise.all([
      trpcGet("battle.getBattles", { isActive: true, limit: 60 }, headers),
      cacheGet<AnyObj[]>("meta:countries") ?? trpcGet("country.getAllCountries", undefined, headers),
      cacheGet<AnyObj>("meta:regions") ?? trpcGet("region.getRegionsObject", undefined, headers),
      cacheGet<AnyObj>("meta:alliances") ?? trpcGet("alliance.getManyPaginated", { limit: 50 }, headers),
      cacheGet<AnyObj>("meta:prices") ?? trpcGet("itemTrading.getPrices", undefined, headers),
    ]);

    if (Array.isArray(countries) && countries.length) cacheSet("meta:countries", countries, 15 * 60 * 1000);
    if (regionsObj && typeof regionsObj === "object") cacheSet("meta:regions", regionsObj, 30 * 60 * 1000);
    if (alliancesResp?.items?.length) cacheSet("meta:alliances", alliancesResp, 15 * 60 * 1000);
    if (pricesRaw && typeof pricesRaw === "object") cacheSet("meta:prices", pricesRaw, 5 * 60 * 1000);

    const pObj = pricesRaw && typeof pricesRaw === "object" ? pricesRaw : {};
    const prices = {
      lightAmmo: Math.round(Number(pObj.lightAmmo ?? 0.21) * 1000) / 1000,
      ammo: Math.round(Number(pObj.ammo ?? 0.82) * 1000) / 1000,
      heavyAmmo: Math.round(Number(pObj.heavyAmmo ?? 3.12) * 1000) / 1000,
      bread: Math.round(Number(pObj.bread ?? 1.58) * 1000) / 1000,
      steak: Math.round(Number(pObj.steak ?? 3.73) * 1000) / 1000,
      cookedFish: Math.round(Number(pObj.cookedFish ?? 8.29) * 1000) / 1000,
      case1: Math.round(Number(pObj.case1 ?? 3.85) * 1000) / 1000,
      woodenCase: Math.round(Number(pObj.woodenCase ?? 7.03) * 1000) / 1000,
      case2: Math.round(Number(pObj.case2 ?? 27.3) * 1000) / 1000,
    };
    // Conservative expected drop USD values per loot tier anchored to live case prices
    const lootTierValues: Record<number, number> = {
      1: Math.round(Math.max(1.2, prices.case1 * 0.4) * 100) / 100,
      2: Math.round(Math.max(3, prices.woodenCase * 0.75) * 100) / 100,
      3: Math.round(Math.max(8, prices.case1 * 2.5) * 100) / 100,
      4: Math.round(Math.max(22, prices.case2 * 0.95) * 100) / 100,
      5: Math.round(Math.max(60, prices.case2 * 2.5) * 100) / 100,
      6: Math.round(Math.max(150, prices.case2 * 6) * 100) / 100,
    };

    const rawBattles: AnyObj[] = Array.isArray(battlesResp?.items) ? battlesResp.items : [];
    if (!rawBattles.length) {
      return Response.json(
        { error: "تم تجاوز حد طلبات WarEra مؤقتاً (429) — انتظر ثوانٍ ثم اضغط تحديث." },
        { status: 429 },
      );
    }

    const cById = new Map<string, AnyObj>();
    for (const c of Array.isArray(countries) ? countries : []) cById.set(c._id, c);
    const iraq = cById.get(targetId);
    const pastaMemberIds = new Set<string>();
    const pasta = (alliancesResp?.items || []).find((a: AnyObj) => a._id === iraq?.allianceId);
    for (const m of pasta?.memberCountries || []) if (m?.country) pastaMemberIds.add(m.country);
    const regions = regionsObj && typeof regionsObj === "object" ? regionsObj : {};

    const rankedBattles = rawBattles
      .map((b) => {
        const atkId = b?.attacker?.country;
        const defId = b?.defender?.country;
        const isIraq = atkId === targetId || defId === targetId;
        const isPasta = pastaMemberIds.has(atkId) || pastaMemberIds.has(defId);
        const atkPool = Number(b?.attacker?.moneyPool || 0);
        const defPool = Number(b?.defender?.moneyPool || 0);
        const atkRate = Number(b?.attacker?.moneyPer1kDamages || 0);
        const defRate = Number(b?.defender?.moneyPer1kDamages || 0);
        const hasBounty = atkPool > 0 || defPool > 0 || atkRate > 0 || defRate > 0;
        const priority = (isIraq ? 1000 : 0) + (isPasta ? 200 : 0) + (hasBounty ? 100 : 0) + Math.min(99, atkPool + defPool);
        return { b, isIraq, isPasta, hasBounty, priority };
      })
      .sort((a, b) => b.priority - a.priority)
      .slice(0, MAX_BATTLES);

    const enriched = await mapLimit(rankedBattles, CONC, async ({ b, isIraq, isPasta, hasBounty }) => {
      const [atkRank, defRank] = await Promise.all([
        trpcGet("battleRanking.getRanking", { battleId: b._id, type: "user", side: "attacker", dataType: "damage", limit: 35 }, headers),
        trpcGet("battleRanking.getRanking", { battleId: b._id, type: "user", side: "defender", dataType: "damage", limit: 35 }, headers),
      ]);

      const atkC = cById.get(b?.attacker?.country) || {};
      const defC = cById.get(b?.defender?.country) || {};
      const targetReg = regions[b?.defender?.region] || regions[b?.attacker?.region] || {};
      const round = b?.currentRound || {};
      const atkDmg = Number(round?.attacker?.damages ?? b?.attacker?.damages ?? 0);
      const defDmg = Number(round?.defender?.damages ?? b?.defender?.damages ?? 0);
      const totalDmg = atkDmg + defDmg;
      const atkPct = totalDmg > 0 ? Math.round((atkDmg / totalDmg) * 100) : 50;

      const atkSummary = summarizeSideRanking(atkRank?.items || [], userId, atkDmg, lootTierValues);
      const defSummary = summarizeSideRanking(defRank?.items || [], userId, defDmg, lootTierValues);

      const thresholds = [atkSummary.minLootDmg, defSummary.minLootDmg].filter((x): x is number => x !== null && x > 0);
      const easiestLootDmg = thresholds.length ? Math.min(...thresholds) : null;

      const atkCountryOrders: string[] = Array.isArray(b?.attacker?.countryOrders) ? b.attacker.countryOrders : [];
      const defCountryOrders: string[] = Array.isArray(b?.defender?.countryOrders) ? b.defender.countryOrders : [];
      const atkMuOrders: string[] = Array.isArray(b?.attacker?.muOrders) ? b.attacker.muOrders : [];
      const defMuOrders: string[] = Array.isArray(b?.defender?.muOrders) ? b.defender.muOrders : [];

      return {
        _id: b._id,
        type: b.type || "war",
        isIraq,
        isPasta,
        hasBounty,
        regionName: targetReg?.name || "منطقة نشطة",
        regionCode: targetReg?.code || null,
        deposit: targetReg?.deposit || null,
        roundNumber: Number(round?.number ?? 1),
        roundsToWin: Number(b?.roundsToWin ?? 2),
        totalDmg,
        hitCount: Number(b?.attacker?.hitCount || 0) + Number(b?.defender?.hitCount || 0),
        updatedAt: b.updatedAt || b.createdAt || null,
        easiestLootDmg,
        maxBountyRate: Math.max(Number(b?.attacker?.moneyPer1kDamages || 0), Number(b?.defender?.moneyPer1kDamages || 0)),
        totalBountyPool: Math.round((Number(b?.attacker?.moneyPool || 0) + Number(b?.defender?.moneyPool || 0)) * 100) / 100,
        attacker: {
          countryId: b?.attacker?.country || null,
          code: atkC.code || "",
          name: atkC.name || "—",
          damages: atkDmg,
          pct: atkPct,
          wonRounds: Number(b?.attacker?.wonRoundsCount ?? 0),
          points: Number(round?.attacker?.points ?? 0),
          hitCount: Number(b?.attacker?.hitCount ?? 0),
          moneyPool: Math.round(Number(b?.attacker?.moneyPool || 0) * 100) / 100,
          moneyPoolTotal: Math.round(Number(b?.attacker?.moneyPoolTotal || 0) * 100) / 100,
          moneyPer1kDamages: Number(b?.attacker?.moneyPer1kDamages || 0),
          bountyEffectiveAt: b?.attacker?.bountyEffectiveAt || null,
          countryOrdersCount: atkCountryOrders.length,
          muOrdersCount: atkMuOrders.length,
          hasIraqOrder: atkCountryOrders.includes(targetId),
          loot: atkSummary,
        },
        defender: {
          countryId: b?.defender?.country || null,
          code: defC.code || "",
          name: defC.name || "—",
          damages: defDmg,
          pct: 100 - atkPct,
          wonRounds: Number(b?.defender?.wonRoundsCount ?? 0),
          points: Number(round?.defender?.points ?? 0),
          hitCount: Number(b?.defender?.hitCount ?? 0),
          moneyPool: Math.round(Number(b?.defender?.moneyPool || 0) * 100) / 100,
          moneyPoolTotal: Math.round(Number(b?.defender?.moneyPoolTotal || 0) * 100) / 100,
          moneyPer1kDamages: Number(b?.defender?.moneyPer1kDamages || 0),
          bountyEffectiveAt: b?.defender?.bountyEffectiveAt || null,
          countryOrdersCount: defCountryOrders.length,
          muOrdersCount: defMuOrders.length,
          hasIraqOrder: defCountryOrders.includes(targetId),
          loot: defSummary,
        },
      };
    });

    const summary = {
      activeScanned: enriched.length,
      totalActiveBattles: rawBattles.length,
      iraqCount: enriched.filter((x) => x.isIraq).length,
      pastaCount: enriched.filter((x) => x.isPasta).length,
      bountyCount: enriched.filter((x) => x.hasBounty).length,
      totalBountyPool: Math.round(enriched.reduce((s, x) => s + x.totalBountyPool, 0) * 100) / 100,
      bestRate: enriched.reduce((m, x) => Math.max(m, x.maxBountyRate), 0),
      lowestLootDmg: enriched
        .map((x) => x.easiestLootDmg)
        .filter((v): v is number => v !== null && v > 0)
        .sort((a, b) => a - b)[0] ?? null,
    };

    const payload = {
      fetchedAt,
      source: "api2.warera.io/trpc",
      country: target,
      sampleMode: hasKey ? "full" : "lite",
      userId: userId || null,
      prices,
      lootTierValues,
      summary,
      battles: enriched,
    };

    cacheSet(cacheKey, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذّر تحميل رادار اللوت والبونتي", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
