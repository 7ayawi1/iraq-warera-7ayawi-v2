import { NextRequest } from "next/server";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, mapLimit, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** POST { userIds: string[] } → { users: { [id]: userLite | null } } */
export async function POST(req: NextRequest) {
  let ids: string[] = [];
  try {
    const body = await req.json();
    ids = Array.isArray(body?.userIds) ? body.userIds : [];
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  ids = [...new Set(ids.filter((x) => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x)))].slice(0, 500);

  const headers = upstreamHeaders(pickKey(req));
  const users: Record<string, unknown> = {};

  await mapLimit(ids, 16, async (id) => {
    const ck = `lite:${id}`;
    const hit = cacheGet<unknown>(ck);
    if (hit) {
      users[id] = hit;
      return;
    }
    const url = `${WARERA_TRPC}/user.getUserLite?input=${encodeURIComponent(JSON.stringify({ userId: id }))}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchWithTimeout(url, { headers }, 15000);
        if (res.status === 429) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        if (!res.ok) return;
        const json = await res.json();
        const data = json?.result?.data;
        if (data && typeof data === "object") {
          users[id] = data;
          cacheSet(ck, data, 5 * 60 * 1000);
        }
        return;
      } catch {
        /* retry */
      }
    }
  });

  return Response.json({ users }, { headers: { "Cache-Control": "no-store" } });
}
