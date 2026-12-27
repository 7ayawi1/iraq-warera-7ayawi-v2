import { getCountryState, validCountryId } from "@/lib/countryState";

export const dynamic = "force-dynamic";

/** GET → { donationSnapshots, treasuryStock } */
export async function GET(_req: Request, ctx: { params: Promise<{ countryId: string }> }) {
  const { countryId } = await ctx.params;
  if (!validCountryId(countryId)) return Response.json({ error: "Invalid country" }, { status: 400 });
  try {
    const row = await getCountryState(countryId);
    return Response.json(
      { donationSnapshots: row?.snapshots ?? [], treasuryStock: row?.treasury ?? {} },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ donationSnapshots: [], treasuryStock: {} });
  }
}
