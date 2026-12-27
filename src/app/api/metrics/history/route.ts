import { NextRequest } from "next/server";
import { pickKey, upstreamHeaders } from "@/lib/warera";
import { IRAQ_ID } from "@/lib/mu-allocator";
import { getDailyMetricsHistory } from "@/lib/alerts-and-metrics";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

export async function GET(req: NextRequest) {
  const daysParam = Number(req.nextUrl.searchParams.get("days") || "7");
  const days = daysParam >= 20 ? 30 : 7;
  const headers = upstreamHeaders(pickKey(req));

  try {
    const history = await getDailyMetricsHistory(IRAQ_ID, days, headers);
    return Response.json(
      { ok: true, countryId: IRAQ_ID, ...history },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return Response.json(
      {
        error: "تعذّر جلب منحنيات التطور اليومية",
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 502 },
    );
  }
}
