import { NextRequest } from "next/server";
import { WARERA_TRPC, fetchWithTimeout, hasVisitorKey, isPublicReadProc, mapLimit, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** POST { proc, inputs: [...] } → array of raw tRPC responses (same order as inputs). */
export async function POST(req: NextRequest) {
  let body: { proc?: string; inputs?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const proc = String(body.proc || "");
  const inputs = Array.isArray(body.inputs) ? body.inputs.slice(0, 1000) : [];
  if (!/^[A-Za-z0-9_.]+$/.test(proc)) {
    return Response.json({ error: "Invalid procedure" }, { status: 400 });
  }
  if (!hasVisitorKey(req) && !isPublicReadProc(proc)) {
    return Response.json({ error: "Forbidden procedure on shared server key" }, { status: 403 });
  }
  if (!inputs.length) return Response.json([]);

  const headers = upstreamHeaders(pickKey(req));
  let rateLimited = 0;

  const results = await mapLimit(inputs, 12, async (input) => {
    const url = `${WARERA_TRPC}/${proc}?input=${encodeURIComponent(JSON.stringify(input ?? {}))}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchWithTimeout(url, { headers }, 20000);
        if (res.status === 429) {
          await sleep(700 * (attempt + 1));
          if (attempt === 2) {
            rateLimited++;
            return { error: { message: "rate limited", status: 429 } };
          }
          continue;
        }
        const json = await res.json().catch(() => null);
        return json ?? { error: { message: `HTTP ${res.status}`, status: res.status } };
      } catch (e) {
        if (attempt === 2) return { error: { message: e instanceof Error ? e.message : "fetch failed" } };
      }
    }
    return { error: { message: "unknown" } };
  });

  if (rateLimited === inputs.length) {
    return Response.json({ error: "تجاوز مؤقت لحد الطلبات (429)" }, { status: 429 });
  }
  return Response.json(results, { headers: { "Cache-Control": "no-store" } });
}
