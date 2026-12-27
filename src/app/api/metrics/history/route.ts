import { NextRequest } from "next/server";
import { pickKey, upstreamHeaders } from "@/lib/warera";
import { resolveManagedCountry } from "@/lib/countries";
import { getDailyMetricsHistory } from "@/lib/alerts-and-metrics";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const daysParam = Number(sp.get("days") || "7");
  const days = daysParam >= 20 ? 30 : 7;
  const headers = upstreamHeaders(pickKey(req));

  try {
    const history = await getDailyMetricsHistory(target.id, days, headers);
    return Response.json(
      { ok: true, countryId: target.id, countryCode: target.code, countryNameAr: target.nameAr, ...history },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return Response.json(
      {
        error: `تعذّر جلب منحنيات التطور اليومية لـ ${target.nameAr}`,
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 502 },
    );
  }
}
