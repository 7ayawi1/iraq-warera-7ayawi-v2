import { NextRequest } from "next/server";
import { cacheGet, cacheSet, pickKey, upstreamHeaders } from "@/lib/warera";
import { trpcGetFast } from "@/lib/mu-allocator";
import { resolveManagedCountry } from "@/lib/countries";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AnyObj = Record<string, any>;

const CACHE_TTL_MS = 5 * 60 * 1000;
const STRATEGIC_KEYS = ["coal", "lithium", "gold", "rareEarths", "diamonds", "uranium"] as const;
const STRATEGIC_META: Record<string, { label: string; icon: string }> = {
  coal: { label: "الفحم", icon: "🪨" },
  lithium: { label: "الليثيوم", icon: "🔋" },
  gold: { label: "الذهب", icon: "🥇" },
  rareEarths: { label: "العناصر النادرة", icon: "🧲" },
  diamonds: { label: "الألماس", icon: "💎" },
  uranium: { label: "اليورانيوم", icon: "☢️" },
};

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const force = sp.get("refresh") === "1";
  const cacheKey = `alliance:intel:${target.id}:v1`;

  if (!force) {
    const hit = cacheGet<AnyObj>(cacheKey);
    if (hit) return Response.json({ ...hit, cacheStatus: "HIT" });
  }

  const headers = upstreamHeaders(pickKey(req));
  try {
    const cachedCountries = cacheGet<AnyObj[]>("meta:countries");
    const [countriesResp, alliancesResp, activeBattlesResp, recentBattlesResp, txPage1] = await Promise.all([
      cachedCountries ?? trpcGetFast("country.getAllCountries", undefined, headers),
      trpcGetFast("alliance.getManyPaginated", { limit: 50 }, headers).catch(() => null),
      trpcGetFast("battle.getBattles", { isActive: true, limit: 25 }, headers).catch(() => null),
      trpcGetFast("battle.getBattles", { isActive: false, limit: 35 }, headers).catch(() => null),
      trpcGetFast("transaction.getPaginatedTransactions", { transactionType: "countryMoneyTransfer", limit: 100 }, headers).catch(() => null),
    ]);

    const countries: AnyObj[] = Array.isArray(countriesResp) ? countriesResp : [];
    if (countries.length && !cachedCountries) {
      cacheSet("meta:countries", countries, 15 * 60 * 1000);
    }

    const byId = new Map<string, AnyObj>();
    for (const c of countries) {
      if (c?._id) byId.set(String(c._id), c);
    }

    const root = byId.get(target.id) || countries.find((c) => String(c.code || "").toLowerCase() === target.code);
    if (!root) {
      return Response.json({ error: "تعذر العثور على بيانات الدولة في WarEra." }, { status: 404 });
    }

    const brief = (c: AnyObj) => ({
      id: String(c._id),
      code: String(c.code || "").toLowerCase(),
      name: String(c.name || "—"),
      allianceId: c.allianceId ? String(c.allianceId) : null,
      dev: Math.round(Number(c.currentDevelopment ?? 0) * 10) / 10,
    });

    const alliancesRaw: AnyObj[] = Array.isArray(alliancesResp?.items)
      ? alliancesResp.items
      : Array.isArray(alliancesResp)
        ? alliancesResp
        : [];

    const allianceById = new Map<string, AnyObj>();
    const allianceMembersMap = new Map<string, string[]>();
    const countryAllianceMap = new Map<string, string>();

    for (const al of alliancesRaw) {
      const aid = String(al?._id || "");
      if (!aid) continue;
      allianceById.set(aid, al);
      const memberIds: string[] = Array.isArray(al.memberCountries)
        ? al.memberCountries.map((mc: AnyObj) => String(mc?.country || "")).filter((id: string) => id && byId.has(id))
        : Array.isArray(al.members)
          ? al.members.map(String).filter((id: string) => id && byId.has(id))
          : [];
      allianceMembersMap.set(aid, memberIds);
      for (const cid of memberIds) {
        countryAllianceMap.set(cid, aid);
      }
    }
    // Backfill countryAllianceMap from countries list if any alliance wasn't in first page
    for (const c of countries) {
      const cid = String(c._id || "");
      if (cid && c.allianceId && !countryAllianceMap.has(cid)) {
        countryAllianceMap.set(cid, String(c.allianceId));
      }
    }

    const myAllianceId = String(root.allianceId || countryAllianceMap.get(String(root._id)) || "");
    const myAlliance = myAllianceId ? allianceById.get(myAllianceId) : null;
    const myMemberIds: string[] = myAllianceId
      ? (allianceMembersMap.get(myAllianceId) ||
          countries.filter((c) => String(c.allianceId || "") === myAllianceId).map((c) => String(c._id)))
      : [String(root._id)];
    const myMemberSet = new Set(myMemberIds);

    /* ---------- 1) Strategic Resources by Alliance ---------- */
    const strategicByAlliance = alliancesRaw
      .map((al) => {
        const aid = String(al._id);
        const mIds = allianceMembersMap.get(aid) || [];
        const resources: Record<string, { copies: number; level: number }> = {};
        let totalCopies = 0;
        let totalLevels = 0;
        for (const rk of STRATEGIC_KEYS) {
          let copies = 0;
          for (const cid of mIds) {
            const c = byId.get(cid);
            const arr = c?.strategicResources?.resources?.[rk];
            if (Array.isArray(arr)) copies += arr.length;
          }
          const level = copies >= 3 ? 3 : copies >= 2 ? 2 : copies >= 1 ? 1 : 0;
          resources[rk] = { copies, level };
          totalCopies += copies;
          totalLevels += level;
        }
        const totalDev = Number(al.currentDevelopment ?? 0) || mIds.reduce((s, id) => s + Number(byId.get(id)?.currentDevelopment ?? 0), 0);
        return {
          id: aid,
          name: String(al.name || "تحالف"),
          memberCount: mIds.length,
          totalDev: Math.round(totalDev * 10) / 10,
          isOurs: aid === myAllianceId,
          totalCopies,
          totalLevels, // max 18 (6 resources × 3 levels)
          resources,
        };
      })
      .filter((a) => a.memberCount > 0)
      .sort((a, b) => b.totalLevels - a.totalLevels || b.totalCopies - a.totalCopies || b.totalDev - a.totalDev)
      .slice(0, 16);

    const myResourceBreakdown = STRATEGIC_KEYS.map((rk) => {
      const holders: Array<{ id: string; code: string; name: string; copies: number }> = [];
      let totalCopies = 0;
      for (const cid of myMemberIds) {
        const c = byId.get(cid);
        const arr = c?.strategicResources?.resources?.[rk];
        const count = Array.isArray(arr) ? arr.length : 0;
        if (count > 0) {
          totalCopies += count;
          holders.push({
            id: cid,
            code: String(c?.code || "").toLowerCase(),
            name: String(c?.name || "—"),
            copies: count,
          });
        }
      }
      holders.sort((a, b) => b.copies - a.copies);
      const level = totalCopies >= 3 ? 3 : totalCopies >= 2 ? 2 : totalCopies >= 1 ? 1 : 0;
      return {
        key: rk,
        label: STRATEGIC_META[rk].label,
        icon: STRATEGIC_META[rk].icon,
        copies: totalCopies,
        level,
        holders,
      };
    });

    /* ---------- 2) Sworn Enemies ---------- */
    const swornEnemies: Array<{
      from: ReturnType<typeof brief>;
      to: ReturnType<typeof brief>;
      involvingOurs: boolean;
      fromAlliance: string;
      toAlliance: string;
    }> = [];
    for (const c of countries) {
      const eid = c?.enemy ? String(c.enemy) : "";
      if (!eid || !byId.has(eid)) continue;
      const to = byId.get(eid)!;
      const fId = String(c._id);
      const involvingOurs = myMemberSet.has(fId) || myMemberSet.has(eid);
      const fAid = countryAllianceMap.get(fId);
      const tAid = countryAllianceMap.get(eid);
      swornEnemies.push({
        from: brief(c),
        to: brief(to),
        involvingOurs,
        fromAlliance: (fAid && allianceById.get(fAid)?.name) || "مستقلة",
        toAlliance: (tAid && allianceById.get(tAid)?.name) || "مستقلة",
      });
    }
    swornEnemies.sort((a, b) => Number(b.involvingOurs) - Number(a.involvingOurs));

    /* ---------- 3) Live Battle Cohesion + Who Carries Whom ---------- */
    const battleMap = new Map<string, AnyObj>();
    for (const resp of [activeBattlesResp, recentBattlesResp]) {
      const items = Array.isArray(resp?.items) ? resp.items : Array.isArray(resp) ? resp : [];
      for (const b of items) {
        if (b?._id && !battleMap.has(String(b._id))) battleMap.set(String(b._id), b);
      }
    }
    const battles = [...battleMap.values()]
      .filter((b) => Number(b?.attacker?.damages || 0) + Number(b?.defender?.damages || 0) > 0)
      .sort((a, b) => {
        const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
        const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
        return tb - ta;
      })
      .slice(0, 42);

    const rankingsPerBattle = await mapPool(battles, 8, async (b) => {
      const bid = String(b._id);
      const [attR, defR] = await Promise.all([
        trpcGetFast("battleRanking.getRanking", { battleId: bid, side: "attacker", dataType: "damage", type: "country", limit: 20 }, headers).catch(() => null),
        trpcGetFast("battleRanking.getRanking", { battleId: bid, side: "defender", dataType: "damage", type: "country", limit: 20 }, headers).catch(() => null),
      ]);
      const toList = (r: AnyObj | null) =>
        (Array.isArray(r?.items) ? r.items : [])
          .map((x: AnyObj) => ({ country: String(x?.country || ""), value: Number(x?.value || 0) }))
          .filter((x: { country: string; value: number }) => x.country && x.value > 0 && byId.has(x.country));
      return {
        battle: b,
        attCountry: String(b?.attacker?.country || ""),
        defCountry: String(b?.defender?.country || ""),
        att: toList(attR),
        def: toList(defR),
      };
    });

    let ownWarsDmg = 0;
    let alliedHelpDmg = 0;
    let otherWarsDmg = 0;
    let againstAlliesDmg = 0;

    // Pairwise matrix within our alliance: give[from][to] = dmg
    const giveMatrix = new Map<string, Map<string, number>>();
    const totalOutput = new Map<string, number>();
    const totalOutToAllies = new Map<string, number>();
    const totalInFromAllies = new Map<string, number>();
    const totalSideDmgReceived = new Map<string, number>();

    // Inter-alliance fighting ties with our alliance
    const alTies = new Map<string, { togetherDmg: number; againstDmg: number }>();
    const addAlTie = (aid: string, field: "togetherDmg" | "againstDmg", amt: number) => {
      if (!aid || aid === myAllianceId || !allianceById.has(aid)) return;
      const cur = alTies.get(aid) || { togetherDmg: 0, againstDmg: 0 };
      cur[field] += amt;
      alTies.set(aid, cur);
    };

    const addGive = (from: string, to: string, amt: number) => {
      if (!from || !to || from === to) return;
      let inner = giveMatrix.get(from);
      if (!inner) {
        inner = new Map<string, number>();
        giveMatrix.set(from, inner);
      }
      inner.set(to, (inner.get(to) || 0) + amt);
      totalOutToAllies.set(from, (totalOutToAllies.get(from) || 0) + amt);
      totalInFromAllies.set(to, (totalInFromAllies.get(to) || 0) + amt);
    };

    let battlesInvolvingOurs = 0;
    for (const row of rankingsPerBattle) {
      const attOwner = row.attCountry;
      const defOwner = row.defCountry;
      const attOwnerInOurs = myMemberSet.has(attOwner);
      const defOwnerInOurs = myMemberSet.has(defOwner);

      if (attOwnerInOurs || defOwnerInOurs) battlesInvolvingOurs++;

      if (attOwnerInOurs) {
        const sDmg = row.att.reduce((s, x) => s + x.value, 0);
        totalSideDmgReceived.set(attOwner, (totalSideDmgReceived.get(attOwner) || 0) + sDmg);
      }
      if (defOwnerInOurs) {
        const sDmg = row.def.reduce((s, x) => s + x.value, 0);
        totalSideDmgReceived.set(defOwner, (totalSideDmgReceived.get(defOwner) || 0) + sDmg);
      }

      const processSide = (
        entries: Array<{ country: string; value: number }>,
        sideOwner: string,
        enemyOwner: string,
      ) => {
        const sideOwnerInOurs = myMemberSet.has(sideOwner);
        const enemyOwnerInOurs = myMemberSet.has(enemyOwner);
        for (const e of entries) {
          const cid = e.country;
          const val = e.value;
          const cInOurs = myMemberSet.has(cid);
          const cAid = countryAllianceMap.get(cid) || "";

          if (cInOurs) {
            totalOutput.set(cid, (totalOutput.get(cid) || 0) + val);
            if (cid === sideOwner) {
              ownWarsDmg += val;
            } else if (sideOwnerInOurs) {
              alliedHelpDmg += val;
              addGive(cid, sideOwner, val);
            } else if (enemyOwnerInOurs) {
              againstAlliesDmg += val;
            } else {
              otherWarsDmg += val;
            }
            // Credit other alliances that fought alongside/against our member on primary side
            const oppAid = countryAllianceMap.get(enemyOwner) || "";
            const sideAid = countryAllianceMap.get(sideOwner) || "";
            if (sideAid && sideAid !== myAllianceId) addAlTie(sideAid, "togetherDmg", val);
            if (oppAid && oppAid !== myAllianceId) addAlTie(oppAid, "againstDmg", val);
          } else if (cAid && cAid !== myAllianceId) {
            if (sideOwnerInOurs) addAlTie(cAid, "togetherDmg", val);
            else if (enemyOwnerInOurs) addAlTie(cAid, "againstDmg", val);
          }
        }
      };

      processSide(row.att, attOwner, defOwner);
      processSide(row.def, defOwner, attOwner);
    }

    const totalAllianceBattleDmg = ownWarsDmg + alliedHelpDmg + otherWarsDmg + againstAlliesDmg;
    const cohesionPct = totalAllianceBattleDmg
      ? Math.round(((ownWarsDmg + alliedHelpDmg) / totalAllianceBattleDmg) * 1000) / 10
      : 0;

    /* ---------- Build Who-Carries-Whom Summary & Top Pairs ---------- */
    const activeMembers = myMemberIds
      .filter((id) => (totalOutput.get(id) || 0) > 0 || (totalSideDmgReceived.get(id) || 0) > 0 || (totalInFromAllies.get(id) || 0) > 0)
      .map((id) => {
        const c = byId.get(id)!;
        const outDmg = Math.round(totalOutput.get(id) || 0);
        const givesDmg = Math.round(totalOutToAllies.get(id) || 0);
        const getsDmg = Math.round(totalInFromAllies.get(id) || 0);
        const sideTotal = Math.round(totalSideDmgReceived.get(id) || 0);
        const givesPct = outDmg > 0 ? Math.round((givesDmg / outDmg) * 1000) / 10 : 0;
        const getsPct = sideTotal > 0 ? Math.round((getsDmg / sideTotal) * 1000) / 10 : 0;
        let tag: "carrier" | "supported" | "balanced" | "solo" = "solo";
        if (givesDmg >= 500_000 && givesPct >= 40 && getsDmg < givesDmg * 0.6) tag = "carrier";
        else if (getsDmg >= 500_000 && getsPct >= 40 && givesDmg < getsDmg * 0.6) tag = "supported";
        else if (givesDmg > 0 && getsDmg > 0) tag = "balanced";
        return {
          ...brief(c),
          outDmg,
          givesDmg,
          getsDmg,
          sideTotal,
          givesPct,
          getsPct,
          netDmg: givesDmg - getsDmg,
          tag,
        };
      })
      .sort((a, b) => (b.givesDmg + b.getsDmg) - (a.givesDmg + a.getsDmg));

    const oneSidedPairs: Array<{
      from: ReturnType<typeof brief>;
      to: ReturnType<typeof brief>;
      damage: number;
      backDamage: number;
      shareOfFromPct: number;
    }> = [];
    for (const [fromId, inner] of giveMatrix.entries()) {
      for (const [toId, dmg] of inner.entries()) {
        if (dmg < 100_000) continue;
        const back = giveMatrix.get(toId)?.get(fromId) || 0;
        const out = totalOutput.get(fromId) || dmg;
        oneSidedPairs.push({
          from: brief(byId.get(fromId)!),
          to: brief(byId.get(toId)!),
          damage: Math.round(dmg),
          backDamage: Math.round(back),
          shareOfFromPct: out > 0 ? Math.round((dmg / out) * 1000) / 10 : 0,
        });
      }
    }
    oneSidedPairs.sort((a, b) => b.damage - a.damage);

    // Compact matrix (up to top 10 most active alliance members)
    const matrixMembers = activeMembers.slice(0, 10);
    const matrixRows = matrixMembers.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      cells: matrixMembers.map((col) => {
        if (r.id === col.id) return { dmg: 0, pct: 0, self: true };
        const dmg = Math.round(giveMatrix.get(r.id)?.get(col.id) || 0);
        const pct = r.outDmg > 0 ? Math.round((dmg / r.outDmg) * 100) : 0;
        return { dmg, pct, self: false };
      }),
    }));

    /* ---------- 4) Inter-Alliance Real Ties ---------- */
    const allianceTies = alliancesRaw
      .filter((al) => String(al._id) !== myAllianceId)
      .map((al) => {
        const aid = String(al._id);
        const mIds = allianceMembersMap.get(aid) || [];
        const mSet = new Set(mIds);
        let pactsCount = 0;
        let swornCount = 0;
        for (const mid of myMemberIds) {
          const mc = byId.get(mid);
          if (!mc) continue;
          for (const pid of Array.isArray(mc.defensivePacts) ? mc.defensivePacts : []) {
            if (mSet.has(String(pid))) pactsCount++;
          }
          if (mc.enemy && mSet.has(String(mc.enemy))) swornCount++;
        }
        for (const oid of mIds) {
          const oc = byId.get(oid);
          if (oc?.enemy && myMemberSet.has(String(oc.enemy))) swornCount++;
        }
        const tie = alTies.get(aid) || { togetherDmg: 0, againstDmg: 0 };
        return {
          id: aid,
          name: String(al.name || "تحالف"),
          memberCount: mIds.length,
          togetherDmg: Math.round(tie.togetherDmg),
          againstDmg: Math.round(tie.againstDmg),
          pactsCount,
          swornCount,
        };
      })
      .filter((x) => x.togetherDmg > 0 || x.againstDmg > 0 || x.pactsCount > 0 || x.swornCount > 0)
      .sort((a, b) => (b.togetherDmg + b.againstDmg) - (a.togetherDmg + a.againstDmg) || b.pactsCount - a.pactsCount)
      .slice(0, 12);

    /* ---------- 5) Treasury-to-Treasury Transfers Cohesion ---------- */
    let txItems: AnyObj[] = Array.isArray(txPage1?.items) ? txPage1.items : [];
    const nextCursor = txPage1?.nextCursor;
    if (nextCursor) {
      const txPage2 = await trpcGetFast(
        "transaction.getPaginatedTransactions",
        { transactionType: "countryMoneyTransfer", limit: 100, cursor: nextCursor },
        headers,
      ).catch(() => null);
      if (Array.isArray(txPage2?.items)) txItems = txItems.concat(txPage2.items);
    }

    let txInside = 0;
    let txToOutside = 0;
    let txFromOutside = 0;
    let txCountInside = 0;
    let txCountOutside = 0;
    const recentTransfers: Array<{
      id: string;
      from: ReturnType<typeof brief>;
      to: ReturnType<typeof brief>;
      money: number;
      inside: boolean;
      createdAt: string;
    }> = [];

    for (const tx of txItems) {
      const money = Number(tx?.money || 0);
      const fromId = String(tx?.buyerCountryId || "");
      const toId = String(tx?.sellerCountryId || "");
      if (!money || !byId.has(fromId) || !byId.has(toId)) continue;
      const fromOurs = myMemberSet.has(fromId);
      const toOurs = myMemberSet.has(toId);
      if (!fromOurs && !toOurs) continue;
      if (fromOurs && toOurs) {
        txInside += money;
        txCountInside++;
      } else if (fromOurs) {
        txToOutside += money;
        txCountOutside++;
      } else {
        txFromOutside += money;
        txCountOutside++;
      }
      if (recentTransfers.length < 12) {
        recentTransfers.push({
          id: String(tx._id),
          from: brief(byId.get(fromId)!),
          to: brief(byId.get(toId)!),
          money: Math.round(money),
          inside: fromOurs && toOurs,
          createdAt: String(tx.createdAt || ""),
        });
      }
    }
    const txOutTotal = txInside + txToOutside;
    const txKeptInsidePct = txOutTotal > 0 ? Math.round((txInside / txOutTotal) * 1000) / 10 : null;

    const payload = {
      fetchedAt: new Date().toISOString(),
      root: brief(root),
      alliance: {
        id: myAllianceId,
        name: String(myAlliance?.name || "مستقلة"),
        memberCount: myMemberIds.length,
      },
      sample: {
        battlesScanned: battles.length,
        battlesInvolvingOurs,
        transfersScanned: txItems.length,
      },
      cohesion: {
        battleCohesionPct: cohesionPct,
        totalBattleDmg: Math.round(totalAllianceBattleDmg),
        ownWarsDmg: Math.round(ownWarsDmg),
        alliedHelpDmg: Math.round(alliedHelpDmg),
        otherWarsDmg: Math.round(otherWarsDmg),
        againstAlliesDmg: Math.round(againstAlliesDmg),
        transfersKeptInsidePct: txKeptInsidePct,
        transfersInside: Math.round(txInside),
        transfersToOutside: Math.round(txToOutside),
        transfersFromOutside: Math.round(txFromOutside),
        transfersCountInside: txCountInside,
        transfersCountOutside: txCountOutside,
        recentTransfers,
      },
      whoCarriesWhom: {
        members: activeMembers,
        oneSidedPairs: oneSidedPairs.slice(0, 14),
        matrixMembers: matrixMembers.map((m) => ({ id: m.id, code: m.code, name: m.name })),
        matrixRows,
      },
      strategicResources: {
        keys: STRATEGIC_KEYS.map((k) => ({ key: k, ...STRATEGIC_META[k] })),
        byAlliance: strategicByAlliance,
        myBreakdown: myResourceBreakdown,
      },
      swornEnemies: swornEnemies.slice(0, 20),
      allianceTies,
    };

    cacheSet(cacheKey, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذر جلب استخبارات التحالف من WarEra", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
