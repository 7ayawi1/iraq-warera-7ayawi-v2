import { db } from "@/db";
import { countryState } from "@/db/schema";
import { ensureCountryStateTable, validCountryId } from "@/lib/countryState";
import { extractLeaderToken, verifyLeaderToken } from "@/lib/warera";

export const dynamic = "force-dynamic";

/** PUT treasury stock settings (protected: Iraq leaders or Ministry of Media token) */
export async function PUT(req: Request, ctx: { params: Promise<{ countryId: string }> }) {
  const { countryId } = await ctx.params;
  if (!validCountryId(countryId)) return Response.json({ error: "Invalid country" }, { status: 400 });

  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json(
      { error: "غير مصرّح — حفظ مخزون الخزينة متاح فقط لرئيس العراق أو نائبه أو الوزراء أو برمز وزارة الإعلام." },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const raw = JSON.stringify(body);
  if (raw.length > 20000) return Response.json({ error: "Payload too large" }, { status: 413 });

  const now = Date.now();
  const treasury = {
    ...(body as Record<string, unknown>),
    updatedAt: now,
    updatedBy: session.username,
    updatedByRole: session.roleLabel,
  };

  try {
    await ensureCountryStateTable();
    await db
      .insert(countryState)
      .values({ countryId, treasury, snapshots: [], updatedAt: now })
      .onConflictDoUpdate({ target: countryState.countryId, set: { treasury, updatedAt: now } });
    return Response.json({ treasuryStock: treasury });
  } catch {
    return Response.json({ error: "Database error" }, { status: 500 });
  }
}
