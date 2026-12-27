import { NextRequest } from "next/server";
import {
  WARERA_TRPC,
  cacheGet,
  cacheSet,
  fetchWithTimeout,
  hasVisitorKey,
  isPublicReadProc,
  pickKey,
  upstreamHeaders,
} from "@/lib/warera";

export const dynamic = "force-dynamic";

const PROXY_TTL_MS = 30 * 1000;

/** GET /api/trpc/<procedure>?input=<json>  →  WarEra tRPC (api2.warera.io) */
export async function GET(req: NextRequest, ctx: { params: Promise<{ proc: string }> }) {
  const { proc } = await ctx.params;
  if (!/^[A-Za-z0-9_.]+$/.test(proc)) {
    return Response.json({ error: "Invalid procedure" }, { status: 400 });
  }

  const usingVisitorKey = hasVisitorKey(req);
  if (!usingVisitorKey && !isPublicReadProc(proc)) {
    return Response.json({ error: "Forbidden procedure on shared server key" }, { status: 403 });
  }

  const input = req.nextUrl.searchParams.get("input") || "";
  const url = `${WARERA_TRPC}/${proc}${input ? `?input=${encodeURIComponent(input)}` : ""}`;
  const cacheKey = `trpc:${proc}:${input}`;

  if (!usingVisitorKey) {
    const hit = cacheGet<{ status: number; contentType: string; body: string }>(cacheKey);
    if (hit) {
      return new Response(hit.body, {
        status: hit.status,
        headers: {
          "Content-Type": hit.contentType,
          "Cache-Control": "public, s-maxage=20, stale-while-revalidate=30",
          "X-Proxy-Cache": "HIT",
        },
      });
    }
  }

  try {
    const res = await fetchWithTimeout(url, { headers: upstreamHeaders(pickKey(req)) }, 30000);
    const contentType = res.headers.get("content-type") || "application/json; charset=utf-8";
    const text = await res.text();

    if (!usingVisitorKey && res.ok && text.length <= 512_000) {
      cacheSet(cacheKey, { status: res.status, contentType, body: text }, PROXY_TTL_MS);
    }

    return new Response(text, {
      status: res.status,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": usingVisitorKey ? "no-store" : "public, s-maxage=20, stale-while-revalidate=30",
        "X-Proxy-Cache": usingVisitorKey ? "BYPASS" : "MISS",
      },
    });
  } catch (e) {
    return Response.json(
      { error: "تعذّر الاتصال بخادم WarEra", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
