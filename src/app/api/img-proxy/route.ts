import { NextRequest } from "next/server";
import { fetchWithTimeout } from "@/lib/warera";

export const dynamic = "force-dynamic";

const ALLOWED = [
  /(^|\.)flagcdn\.com$/i,
  /(^|\.)warera\.io$/i,
  /(^|\.)discordapp\.com$/i,
  /(^|\.)discordapp\.net$/i,
  /(^|\.)googleusercontent\.com$/i,
  /(^|\.)amazonaws\.com$/i,
  /(^|\.)cloudfront\.net$/i,
];

/** GET /api/img-proxy?url=<https image url> — allow-listed image proxy (CORS-safe for exports). */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("url") || "";
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return new Response("Bad url", { status: 400 });
  }
  if (target.protocol !== "https:" || !ALLOWED.some((re) => re.test(target.hostname))) {
    return new Response("Host not allowed", { status: 403 });
  }
  try {
    const res = await fetchWithTimeout(target.toString(), { headers: { Accept: "image/*,*/*;q=0.5" } }, 15000);
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !/^image\//i.test(type)) {
      return new Response("Upstream error", { status: res.ok ? 415 : res.status });
    }
    return new Response(await res.arrayBuffer(), {
      headers: {
        "Content-Type": type,
        "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return new Response("Fetch failed", { status: 502 });
  }
}
