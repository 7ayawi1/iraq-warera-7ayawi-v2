import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, trpcBatch } from "@/lib/warera";
import { IRAQ_ID } from "@/lib/countries";

export { IRAQ_ID };
export const MU_CAPACITY = 25;
export const DORM_CAPACITY: Record<number, number> = { 1: 5, 2: 10, 3: 15, 4: 20, 5: 25 };

export function getMuDormLevel(mu: AnyObj): number {
  const lvl = Number(mu?.activeUpgradeLevels?.dormitories ?? 0);
  if (lvl >= 1 && lvl <= 5) return Math.round(lvl);
  const cnt = Array.isArray(mu?.members) ? mu.members.length : Number(mu?.memberCount ?? 0);
  if (cnt > 20) return 5;
  if (cnt > 15) return 4;
  if (cnt > 10) return 3;
  if (cnt > 5) return 2;
  return 5;
}

export function getMuCapacity(mu: AnyObj): number {
  const lvl = Number(mu?.activeUpgradeLevels?.dormitories ?? 0);
  if (lvl >= 1 && lvl <= 5) return DORM_CAPACITY[Math.round(lvl)] ?? MU_CAPACITY;
  return MU_CAPACITY;
}

type AnyObj = Record<string, any>;

export async function trpcGetFast(proc: string, inp: unknown, headers: Record<string, string>, timeoutMs = 10000) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetchWithTimeout(url, { headers }, timeoutMs);
      if (res.status === 429) {
        const ra = Number(res.headers.get("retry-after") || 0);
        await new Promise((r) => setTimeout(r, Math.min(3500, Math.max(700, ra * 1000 || 700 * (i + 1)))));
        continue;
      }
      if (!res.ok) return null;
      const json = await res.json();
      return json?.result?.data ?? null;
    } catch {
      if (i === 2) return null;
    }
  }
  return null;
}

/** Fetches ALL citizen stubs for any managed country by walking user.getUsersByCountry (no cap). */
export async function fetchAllCountryUserIds(
  countryId: string,
  headers: Record<string, string>,
  force = false,
): Promise<AnyObj[]> {
  const ck = `roster:all:${countryId}:v2`;
  if (!force) {
    const cached = cacheGet<AnyObj[]>(ck);
    if (cached) return cached;
  }
  const all: AnyObj[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const inp: AnyObj = { countryId, limit: 100 };
    if (cursor) inp.cursor = cursor;
    const data = await trpcGetFast("user.getUsersByCountry", inp, headers, 12000);
    const items: AnyObj[] = Array.isArray(data?.items) ? data.items : [];
    for (const u of items) {
      if (u?._id && !seen.has(u._id)) {
        seen.add(u._id);
        all.push(u);
      }
    }
    cursor = data?.nextCursor;
    if (!cursor || items.length < 100) break;
  }
  if (all.length) cacheSet(ck, all, 10 * 60 * 1000);
  return all;
}

export async function fetchAllIraqUserIds(headers: Record<string, string>, force = false): Promise<AnyObj[]> {
  return fetchAllCountryUserIds(IRAQ_ID, headers, force);
}

/** Fetches and caches ALL WarEra Military Units once so switching countries is instant. */
export async function fetchAllGlobalMus(headers: Record<string, string>, force = false): Promise<AnyObj[]> {
  const ck = "mus:global:all:v2";
  if (!force) {
    const cached = cacheGet<AnyObj[]>(ck);
    if (cached) return cached;
  }
  const allMus: AnyObj[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 60; page++) {
    const inp: AnyObj = { limit: 100 };
    if (cursor) inp.cursor = cursor;
    const data = await trpcGetFast("mu.getManyPaginated", inp, headers, 12000);
    const items: AnyObj[] = Array.isArray(data?.items) ? data.items : [];
    if (!items.length) break;
    for (const m of items) {
      if (m?._id && !seen.has(m._id)) {
        seen.add(m._id);
        allMus.push(m);
      }
    }
    cursor = data?.nextCursor;
    if (!cursor || items.length < 100) break;
  }
  if (allMus.length) cacheSet(ck, allMus, 8 * 60 * 1000);
  return allMus;
}

/** Fetches ALL Military Units belonging to a specific country. */
export async function fetchAllCountryMus(
  countryId: string,
  headers: Record<string, string>,
  force = false,
): Promise<AnyObj[]> {
  const globalMus = await fetchAllGlobalMus(headers, force);
  return globalMus.filter((m) => m && m.country === countryId);
}

export async function fetchAllIraqMus(headers: Record<string, string>, force = false): Promise<AnyObj[]> {
  return fetchAllCountryMus(IRAQ_ID, headers, force);
}

/** Fetches ALL donation records for any managed country (no 40 or 600 cap). */
export async function fetchAllCountryDonations(
  countryId: string,
  headers: Record<string, string>,
  force = false,
): Promise<{ items: AnyObj[]; pagesScanned: number; exhausted: boolean }> {
  const ck = `donations:all:${countryId}:v2`;
  if (!force) {
    const cached = cacheGet<{ items: AnyObj[]; pagesScanned: number; exhausted: boolean }>(ck);
    if (cached) return cached;
  }
  const items: AnyObj[] = [];
  let cursor: string | undefined;
  let pagesScanned = 0;
  for (let page = 0; page < 80; page++) {
    const inp: AnyObj = { countryId, limit: 100 };
    if (cursor) inp.cursor = cursor;
    const resp = await trpcGetFast("donation.getManyPaginated", inp, headers, 12000);
    const batch: AnyObj[] = Array.isArray(resp?.items) ? resp.items : [];
    if (!batch.length) {
      cursor = undefined;
      break;
    }
    items.push(...batch);
    pagesScanned++;
    cursor = resp?.nextCursor;
    if (!cursor || batch.length < 100) break;
  }
  const out = { items, pagesScanned, exhausted: !cursor };
  if (items.length) cacheSet(ck, out, 6 * 60 * 1000);
  return out;
}

export async function fetchAllIraqDonations(
  headers: Record<string, string>,
  force = false,
): Promise<{ items: AnyObj[]; pagesScanned: number; exhausted: boolean }> {
  return fetchAllCountryDonations(IRAQ_ID, headers, force);
}

/** Batch-fetches full user objects via user.getUserById (50 per HTTP request!) with cache reuse. */
export async function fetchFullUsersBatched(
  ids: string[],
  headers: Record<string, string>,
  force = false,
): Promise<Map<string, AnyObj>> {
  const map = new Map<string, AnyObj>();
  const unique = [...new Set(ids.filter((x) => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x)))];
  const missing: string[] = [];
  for (const id of unique) {
    if (!force) {
      const hit = cacheGet<AnyObj>(`fulluser:${id}`);
      if (hit?._id) {
        map.set(id, hit);
        continue;
      }
    }
    missing.push(id);
  }
  if (missing.length) {
    const fetched = await trpcBatch(
      "user.getUserById",
      missing.map((userId) => ({ userId })),
      headers,
      { chunkSize: 50, concurrency: 5, timeoutMs: 20000 },
    );
    missing.forEach((id, i) => {
      const u = fetched[i] as AnyObj | null;
      if (u?._id) {
        map.set(id, u);
        cacheSet(`fulluser:${id}`, u, 6 * 60 * 1000);
      }
    });
  }
  return map;
}

/** Batch-fetches lite user profiles with cache reuse. */
export async function fetchLiteUsersBatched(
  ids: string[],
  headers: Record<string, string>,
  force = false,
): Promise<Map<string, AnyObj>> {
  const map = new Map<string, AnyObj>();
  const unique = [...new Set(ids.filter((x) => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x)))];
  const missing: string[] = [];
  for (const id of unique) {
    if (!force) {
      const hit = cacheGet<AnyObj>(`iq:lite:${id}`);
      if (hit?._id) {
        map.set(id, hit);
        continue;
      }
    }
    missing.push(id);
  }
  if (missing.length) {
    const fetched = await trpcBatch(
      "user.getUserLite",
      missing.map((userId) => ({ userId })),
      headers,
      { chunkSize: 50, concurrency: 5, timeoutMs: 20000 },
    );
    missing.forEach((id, i) => {
      const d = fetched[i] as AnyObj | null;
      if (d?._id) {
        const compact: AnyObj = {
          _id: d._id,
          username: d.username,
          avatarUrl: d.avatarUrl,
          country: d.country,
          isActive: d.isActive,
          militaryRank: d.militaryRank,
          level: d.leveling?.level ?? 1,
          xp: d.leveling?.totalXp ?? 0,
          lastSeen: d.dates?.lastConnectionAt,
          createdAt: d.createdAt,
          mu: d.mu,
          party: d.party,
          stats: d.stats || {},
          rankings: {
            userDamages: d.rankings?.userDamages,
            weeklyUserDamages: d.rankings?.weeklyUserDamages,
            userWealth: d.rankings?.userWealth,
            userLevel: d.rankings?.userLevel,
            userBounty: d.rankings?.userBounty,
          },
        };
        map.set(id, compact);
        cacheSet(`iq:lite:${id}`, compact, 10 * 60 * 1000);
      }
    });
  }
  return map;
}

export interface MuRecommendation {
  _id: string;
  name: string;
  avatarUrl: string | null;
  memberCount: number;
  capacity: number;
  openSlots: number;
  weeklyDmg: number;
}

export interface MuAllocationResult {
  assignments: Map<string, { status: "assigned" | "full"; recommendedMu: MuRecommendation | null }>;
  summary: {
    capacityPerMu: number;
    totalIraqMus: number;
    openMusCount: number;
    fullMusCount: number;
    totalOpenSlots: number;
    unrecruitedTotal: number;
    assignedCount: number;
    leftUnassignedDueToFull: number;
    openMus: Array<{ _id: string; name: string; avatarUrl: string | null; memberCount: number; openSlots: number; assignedNow: number }>;
  };
}

/**
 * Round-robin MU recommendation algorithm:
 * - Each country MU fills at MU_CAPACITY (25 members).
 * - Unrecruited players are sorted by LEVEL descending (highest level first), tie-break weeklyDmg desc.
 * - Each player is assigned to a DIFFERENT open MU (round-robin across open MUs) until all MUs reach 25/25.
 * - Once all open slots are exhausted, remaining lower-level players receive NO MU recommendation.
 */
export function computeMuRecommendations(
  countryMus: AnyObj[],
  unrecruitedPlayers: Array<{ _id: string; level: number; weeklyDmg?: number; totalDmg?: number }>,
  countryId: string = IRAQ_ID,
): MuAllocationResult {
  const onlyCountry = countryMus.filter((m) => m && (m.country === countryId || m.isIraqMu));

  const slots = onlyCountry
    .map((m) => {
      const memberCount = Array.isArray(m.members) ? m.members.length : Number(m.memberCount ?? 0);
      const capacity = typeof m.capacity === "number" && m.capacity > 0 ? m.capacity : getMuCapacity(m);
      const openSlots = Math.max(0, capacity - memberCount);
      const weeklyDmg = Number(m?.rankings?.muWeeklyDamages?.value ?? m?.weeklyDamages ?? 0);
      return {
        _id: String(m._id),
        name: String(m.name || "وحدة عسكرية"),
        avatarUrl: m.avatarUrl || null,
        memberCount,
        capacity,
        initialOpenSlots: openSlots,
        remaining: openSlots,
        assignedNow: 0,
        weeklyDmg,
      };
    })
    .sort((a, b) => b.weeklyDmg - a.weeklyDmg || b.memberCount - a.memberCount);

  const openUnits = slots.filter((s) => s.remaining > 0);
  const totalOpenSlots = openUnits.reduce((s, u) => s + u.remaining, 0);

  // Highest level first (tie-break by weekly damage then total damage)
  const sortedPlayers = [...unrecruitedPlayers].sort(
    (a, b) =>
      (b.level || 0) - (a.level || 0) ||
      (b.weeklyDmg || 0) - (a.weeklyDmg || 0) ||
      (b.totalDmg || 0) - (a.totalDmg || 0),
  );

  const assignments = new Map<string, { status: "assigned" | "full"; recommendedMu: MuRecommendation | null }>();
  let rrIdx = 0;
  let assignedCount = 0;
  let leftUnassignedDueToFull = 0;

  for (const p of sortedPlayers) {
    let picked: (typeof openUnits)[number] | null = null;
    if (openUnits.length > 0) {
      for (let step = 0; step < openUnits.length; step++) {
        const idx = (rrIdx + step) % openUnits.length;
        if (openUnits[idx].remaining > 0) {
          picked = openUnits[idx];
          rrIdx = (idx + 1) % openUnits.length;
          break;
        }
      }
    }
    if (picked) {
      picked.remaining--;
      picked.assignedNow++;
      assignedCount++;
      assignments.set(p._id, {
        status: "assigned",
        recommendedMu: {
          _id: picked._id,
          name: picked.name,
          avatarUrl: picked.avatarUrl,
          memberCount: picked.memberCount,
          capacity: picked.capacity,
          openSlots: picked.initialOpenSlots,
          weeklyDmg: picked.weeklyDmg,
        },
      });
    } else {
      leftUnassignedDueToFull++;
      assignments.set(p._id, { status: "full", recommendedMu: null });
    }
  }

  return {
    assignments,
    summary: {
      capacityPerMu: MU_CAPACITY,
      totalIraqMus: onlyCountry.length,
      openMusCount: openUnits.length,
      fullMusCount: onlyCountry.length - openUnits.length,
      totalOpenSlots,
      unrecruitedTotal: sortedPlayers.length,
      assignedCount,
      leftUnassignedDueToFull,
      openMus: openUnits.map((u) => ({
        _id: u._id,
        name: u.name,
        avatarUrl: u.avatarUrl,
        memberCount: u.memberCount,
        openSlots: u.initialOpenSlots,
        assignedNow: u.assignedNow,
      })),
    },
  };
}
