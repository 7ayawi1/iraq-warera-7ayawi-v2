import { NextRequest } from "next/server";
import { cacheGet, cacheSet, pickKey, upstreamHeaders } from "@/lib/warera";
import { fetchFullUsersBatched, trpcGetFast } from "@/lib/mu-allocator";
import { resolveManagedCountry } from "@/lib/countries";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AnyObj = Record<string, any>;

const CACHE_TTL_MS = 5 * 60 * 1000;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const force = sp.get("refresh") === "1";
  const cacheKey = `party:analytics:${target.id}:v2`;

  if (!force) {
    const hit = cacheGet<AnyObj>(cacheKey);
    if (hit) return Response.json({ ...hit, cacheStatus: "HIT" });
  }

  const headers = upstreamHeaders(pickKey(req));
  try {
    const [partiesResp, govResp, donationsResp] = await Promise.all([
      trpcGetFast("party.getManyPaginated", { countryId: target.id, limit: 100 }, headers),
      trpcGetFast("government.getByCountryId", { countryId: target.id }, headers).catch(() => null),
      trpcGetFast("donation.getManyPaginated", { countryId: target.id, limit: 100 }, headers).catch(() => null),
    ]);

    const parties: AnyObj[] = Array.isArray(partiesResp?.items)
      ? partiesResp.items
      : Array.isArray(partiesResp)
        ? partiesResp
        : [];

    const rulingPartyId = String(govResp?.rulingParty || "");

    // Map recent donations by userId
    const donationItems: AnyObj[] = Array.isArray(donationsResp?.items)
      ? donationsResp.items
      : Array.isArray(donationsResp)
        ? donationsResp
        : [];
    const donated7dByUser = new Map<string, number>();
    const donatedAllByUser = new Map<string, number>();
    const cutoff7d = Date.now() - 7 * 86_400_000;
    for (const d of donationItems) {
      const uid = String(d?.user || d?.userId || "");
      if (!uid) continue;
      const amt = Number(d?.money ?? d?.amount ?? 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      donatedAllByUser.set(uid, (donatedAllByUser.get(uid) || 0) + amt);
      const ts = d?.createdAt ? Date.parse(d.createdAt) : 0;
      if (ts >= cutoff7d) {
        donated7dByUser.set(uid, (donated7dByUser.get(uid) || 0) + amt);
      }
    }

    // Collect unique member IDs across top 30 biggest parties (fast, avoids timeout)
    const rankedRaw = [...parties].sort((a, b) => (b.members?.length || 0) - (a.members?.length || 0)).slice(0, 30);
    const idSet = new Set<string>();
    for (const p of rankedRaw) {
      for (const mid of Array.isArray(p.members) ? p.members : []) {
        if (typeof mid === "string" && /^[a-f0-9]{24}$/i.test(mid)) idSet.add(mid);
      }
      if (typeof p.leader === "string" && /^[a-f0-9]{24}$/i.test(p.leader)) idSet.add(p.leader);
    }

    const userMap = idSet.size ? await fetchFullUsersBatched([...idSet], headers, force) : new Map<string, AnyObj>();
    const now = Date.now();
    const d7 = 7 * 86_400_000;

    const rows = parties.map((p) => {
      const memberIds: string[] = Array.isArray(p.members) ? p.members.map(String) : [];
      let weeklyDmg = 0;
      let totalDmg = 0;
      let active7d = 0;
      let inactive7d = 0;
      let lv20 = 0;
      let lv30 = 0;
      let donations7d = 0;
      let donationsTotal = 0;
      let sampled = 0;

      for (const uid of memberIds) {
        donations7d += donated7dByUser.get(uid) || 0;
        donationsTotal += donatedAllByUser.get(uid) || 0;
        const u = userMap.get(uid);
        if (!u) continue;
        sampled++;
        weeklyDmg += Number(u?.rankings?.weeklyUserDamages?.value ?? 0);
        totalDmg += Number(u?.stats?.damagesCount ?? u?.rankings?.userDamages?.value ?? 0);
        const lv = Number(u?.leveling?.level ?? u?.level ?? 0);
        if (lv >= 20) lv20++;
        if (lv >= 30) lv30++;
        const lastConn = u?.dates?.lastConnectionAt || u?.lastSeen || null;
        const ts = lastConn ? Date.parse(lastConn) : 0;
        if (ts > 0 && now - ts <= d7) active7d++;
        else inactive7d++;
      }

      const leader = userMap.get(String(p.leader || "")) || null;
      const memberCount = memberIds.length;
      const avgWeeklyDmg = memberCount ? Math.round(weeklyDmg / memberCount) : 0;
      const congressCount = Array.isArray(p.congressList) ? p.congressList.length : 0;
      const score = Math.round(
        weeklyDmg / 5_000_000 +
          memberCount * 0.25 +
          donations7d / 1000 +
          (String(p._id) === rulingPartyId ? 5 : 0),
      );

      const PARTY_HONORARY: Array<{ id?: string; match?: string; labels: string[] }> = [
        { id: "6a73c35d9b7e078fa6f4c1dc", match: "النضال الوطني", labels: ["عضال", "حزب طافي", "حزب 56"] },
      ];
      const pid = String(p._id);
      const pname = String(p.name || "حزب");
      const honoraryTitles = PARTY_HONORARY.find((h) => h.id === pid || (h.match && pname.includes(h.match)))?.labels || [];

      return {
        id: pid,
        name: pname,
        description: String(p.description || "").trim().slice(0, 400),
        avatarUrl: typeof p.avatarUrl === "string" ? p.avatarUrl : "",
        leaderId: leader?._id ? String(leader._id) : String(p.leader || ""),
        leaderName: leader?.username || "—",
        leaderAvatarUrl: typeof leader?.avatarUrl === "string" ? leader.avatarUrl : "",
        isRuling: pid === rulingPartyId,
        honoraryTitles,
        memberCount,
        sampled,
        active7d,
        inactive7d,
        activePct: sampled ? Math.round((active7d / sampled) * 100) : 0,
        lv20,
        lv30,
        congressCount,
        weeklyDmg: Math.round(weeklyDmg),
        totalDmg: Math.round(totalDmg),
        avgWeeklyDmg,
        donations7d: Math.round(donations7d),
        donationsTotal: Math.round(donationsTotal),
        score,
      };
    });

    rows.sort((a, b) => b.weeklyDmg - a.weeklyDmg || b.memberCount - a.memberCount);

    const payload = {
      fetchedAt: new Date().toISOString(),
      countryId: target.id,
      countryNameAr: target.nameAr,
      summary: {
        totalParties: rows.length,
        totalMembers: rows.reduce((s, r) => s + r.memberCount, 0),
        totalActive7d: rows.reduce((s, r) => s + r.active7d, 0),
        totalWeeklyDmg: rows.reduce((s, r) => s + r.weeklyDmg, 0),
        leaderParty: rows[0]?.name || "—",
        leaderScore: rows[0]?.score || 0,
      },
      parties: rows,
    };

    cacheSet(cacheKey, payload, CACHE_TTL_MS);
    return Response.json({ ...payload, cacheStatus: "MISS" });
  } catch (e) {
    return Response.json(
      { error: "تعذّر تحليل الأحزاب", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
