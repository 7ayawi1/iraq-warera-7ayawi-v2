import { db } from "@/db";
import { countryState } from "@/db/schema";
import { getCountryState, ensureCountryStateTable, validCountryId } from "@/lib/countryState";

export const dynamic = "force-dynamic";

const MIN_INTERVAL_MS = 6 * 3600 * 1000; // one snapshot every 6h unless forced
const MAX_SNAPSHOTS = 120; // ~30 days

/** POST { d: { userId: totalDonated }, force? } → { donationSnapshots } */
export async function POST(req: Request, ctx: { params: Promise<{ countryId: string }> }) {
  const { countryId } = await ctx.params;
  if (!validCountryId(countryId)) return Response.json({ error: "Invalid country" }, { status: 400 });

  const body = await req.json().catch(() => null);
  const d = body?.d;
  if (!d || typeof d !== "object" || Array.isArray(d)) {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }

  const clean: Record<string, number> = {};
  for (const [id, v] of Object.entries(d as Record<string, unknown>)) {
    const n = Number(v);
    if (/^[a-f0-9]{24}$/i.test(id) && Number.isFinite(n) && n > 0) clean[id] = Math.round(n * 1000) / 1000;
  }

  try {
    await ensureCountryStateTable();
    const row = await getCountryState(countryId);
    const snapshots = [...(row?.snapshots ?? [])];
    const now = Date.now();
    const last = snapshots[snapshots.length - 1];

    if (Object.keys(clean).length && (body?.force === true || !last || now - last.t >= MIN_INTERVAL_MS)) {
      snapshots.push({ t: now, d: clean });
      while (snapshots.length > MAX_SNAPSHOTS) snapshots.shift();
      await db
        .insert(countryState)
        .values({ countryId, treasury: row?.treasury ?? {}, snapshots, updatedAt: now })
        .onConflictDoUpdate({ target: countryState.countryId, set: { snapshots, updatedAt: now } });
    }
    return Response.json({ donationSnapshots: snapshots });
  } catch {
    return Response.json({ donationSnapshots: [] });
  }
}
