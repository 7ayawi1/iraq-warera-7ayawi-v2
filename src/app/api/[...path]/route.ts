import { NextRequest } from "next/server";
import { UPSTREAM_ORIGIN, fetchWithTimeout } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Heavy aggregation endpoints (country bundle, history archive, economy / education
 * audits, party votes, donation transactions, AI explain) are forwarded to the
 * SkoSpy aggregation server (UPSTREAM_ORIGIN, default https://warera.ai.studio).
 * Everything else under /api is implemented locally in its own route file.
 */
const ALLOWED = new Set([
  "country-bundle",
  "economy-companies",
  "education-audit",
  "history",
  "party-votes",
  "donations-tx",
  "ai",
]);

async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (!path?.length || !ALLOWED.has(path[0])) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const target = `${UPSTREAM_ORIGIN}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  const headers: Record<string, string> = { Accept: req.headers.get("accept") || "application/json" };
  for (const h of ["x-api-key", "x-warera-key", "content-type"]) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";

  try {
    const res = await fetchWithTimeout(
      target,
      { method: req.method, headers, body: hasBody ? await req.text() : undefined },
      path[0] === "country-bundle" ? 55000 : 40000,
    );
    const out = new Headers();
    out.set("Content-Type", res.headers.get("content-type") || "application/json; charset=utf-8");
    out.set("Cache-Control", "no-store");
    return new Response(res.body, { status: res.status, headers: out });
  } catch (e) {
    return Response.json(
      { error: "تعذّر الاتصال بخادم التجميع", details: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}

export const GET = forward;
export const POST = forward;
