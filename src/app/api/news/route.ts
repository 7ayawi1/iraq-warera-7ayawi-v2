import { NextRequest } from "next/server";
import {
  WARERA_TRPC,
  cacheGet,
  cacheSet,
  fetchWithTimeout,
  pickKey,
  trpcBatch,
  upstreamHeaders,
} from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const RAW_IRAQ_ID = (process.env.IRAQ_COUNTRY_ID || "").trim();
const IRAQ_ID = /^[a-f0-9]{24}$/i.test(RAW_IRAQ_ID) ? RAW_IRAQ_ID : "683ddd2c24b5a2e114af15c3";
const RAW_NEWS_PROC = (process.env.WARERA_NEWS_PROC || "").trim();
const NEWS_PROC = /^article\.[a-zA-Z0-9_]+$/.test(RAW_NEWS_PROC) ? RAW_NEWS_PROC : "article.getArticlesPaginated";
const VALID_TYPES = new Set(["last", "daily", "weekly", "top"]);
const VALID_SCOPES = new Set(["ar", "iraq", "en", "guides", "all"]);
const VALID_CATS = new Set(["news", "military", "economy", "election", "stats", "entertainment", "begging", "other", "guide", "politics", "official", "giveaway"]);
const TTL_MS = 2 * 60 * 1000;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 60;

type AnyObj = Record<string, any>;

function stripHtml(html: string): string {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h1|h2|h3|h4|li|div|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractFirstImage(html: string): string | null {
  const m = String(html || "").match(/<img[^>]+src=["'](https:\/\/[^"']+)["']/i);
  return m ? m[1] : null;
}

async function getIraqUserIds(headers: Record<string, string>): Promise<string[]> {
  const cached = cacheGet<string[]>("iq:news:uids");
  if (cached) return cached;
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let p = 0; p < 5; p++) {
    const inp: AnyObj = { countryId: IRAQ_ID, limit: 100 };
    if (cursor) inp.cursor = cursor;
    const url = `${WARERA_TRPC}/user.getUsersByCountry?input=${encodeURIComponent(JSON.stringify(inp))}`;
    try {
      const res = await fetchWithTimeout(url, { headers }, 12000);
      if (!res.ok) break;
      const data = (await res.json())?.result?.data;
      const items: AnyObj[] = data?.items || [];
      for (const u of items) {
        const id = typeof u === "string" ? u : u?._id || u?.id;
        if (typeof id === "string" && /^[a-f0-9]{24}$/i.test(id)) ids.push(id);
      }
      cursor = data?.nextCursor;
      if (!cursor || items.length < 100) break;
    } catch {
      break;
    }
  }
  if (ids.length) cacheSet("iq:news:uids", ids, 15 * 60 * 1000);
  return ids;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const headers = upstreamHeaders(pickKey(req));

  // Optional single full article lookup via article.getArticleById
  const articleId = (sp.get("articleId") || "").trim();
  if (articleId && /^[a-f0-9]{24}$/i.test(articleId)) {
    const ck = `p4:article:${articleId}`;
    const hit = cacheGet<AnyObj>(ck);
    if (hit) return Response.json(hit);
    try {
      const r = await fetchWithTimeout(
        `${WARERA_TRPC}/article.getArticleById?input=${encodeURIComponent(JSON.stringify({ articleId }))}`,
        { headers },
        15000,
      );
      if (!r.ok) return Response.json({ error: "تعذّر جلب المقال الكامل." }, { status: 502 });
      const a = (await r.json())?.result?.data;
      if (!a?._id) return Response.json({ error: "المقال غير موجود." }, { status: 404 });
      const out = {
        id: a._id,
        title: String(a.title || "(بدون عنوان)").trim(),
        content: stripHtml(a.content || a.body || ""),
        language: a.language || "—",
        category: a.category || "news",
        createdAt: a.publishedAt || a.createdAt || null,
        likes: Number(a.stats?.likes ?? a.likes ?? 0),
        url: `https://app.warera.io/article/${encodeURIComponent(a._id)}`,
      };
      cacheSet(ck, out, 15 * 60 * 1000);
      return Response.json(out);
    } catch (e) {
      return Response.json({ error: "تعذّر الاتصال بخادم WarEra", details: String(e) }, { status: 502 });
    }
  }

  const rawScope = sp.get("scope") || "ar";
  const scope = VALID_SCOPES.has(rawScope) ? rawScope : "ar";
  const rawType = sp.get("type") || "last";
  const type = VALID_TYPES.has(rawType) ? rawType : "last";
  const rawCat = (sp.get("category") || "").trim();
  const category = VALID_CATS.has(rawCat) ? rawCat : "";
  const limit = Math.max(1, Math.min(Number(sp.get("limit") || DEFAULT_LIMIT) || DEFAULT_LIMIT, MAX_LIMIT));
  const forceRefresh = sp.get("refresh") === "1";

  const cacheKey = `p4:news:${NEWS_PROC}:${scope}:${type}:${category || "any"}:${limit}`;
  if (!forceRefresh) {
    const cached = cacheGet<AnyObj>(cacheKey);
    if (cached) {
      return Response.json(cached, {
        headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" },
      });
    }
  }

  const input: AnyObj = { limit, type };
  if (scope === "ar") {
    input.languages = ["ar"];
  } else if (scope === "en") {
    input.languages = ["en"];
  } else if (scope === "guides") {
    input.categories = ["guide"];
  } else if (scope === "iraq") {
    const uids = await getIraqUserIds(headers);
    if (uids.length) {
      input.userIds = uids.slice(0, 200);
    } else {
      input.languages = ["ar"];
    }
  }
  if (category && scope !== "guides") {
    input.categories = [category];
  }

  const url = `${WARERA_TRPC}/${NEWS_PROC}?input=${encodeURIComponent(JSON.stringify(input))}`;
  try {
    const [artRes, countriesRes] = await Promise.all([
      fetchWithTimeout(url, { headers }, 20000),
      (async () => {
        const ck = "p4:countries:map";
        const hit = cacheGet<Record<string, AnyObj>>(ck);
        if (hit) return hit;
        try {
          const r = await fetchWithTimeout(`${WARERA_TRPC}/country.getAllCountries?input=${encodeURIComponent("{}")}`, { headers }, 12000);
          if (!r.ok) return {};
          const list: AnyObj[] = (await r.json())?.result?.data || [];
          const map: Record<string, AnyObj> = {};
          for (const c of list) if (c?._id) map[c._id] = { _id: c._id, name: c.name, code: String(c.code || "").toLowerCase() };
          cacheSet(ck, map, 30 * 60 * 1000);
          return map;
        } catch {
          return {};
        }
      })(),
    ]);

    if (!artRes.ok) {
      return Response.json(
        { error: "تعذّر جلب الأخبار من خادم WarEra", status: artRes.status, proc: NEWS_PROC },
        { status: 502 },
      );
    }

    const json = await artRes.json();
    const raw = json?.result?.data;
    const list: AnyObj[] = Array.isArray(raw) ? raw : raw?.items || [];

    const authorIds = [...new Set(list.map((n) => n?.author).filter((x): x is string => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x)))];
    const authorsMap = new Map<string, AnyObj>();
    const missingAuthors: string[] = [];
    for (const aid of authorIds) {
      const hit = cacheGet<AnyObj>(`iq:lite:${aid}`);
      if (hit) authorsMap.set(aid, hit);
      else missingAuthors.push(aid);
    }
    if (missingAuthors.length) {
      const fetched = await trpcBatch(
        "user.getUserLite",
        missingAuthors.map((userId) => ({ userId })),
        headers,
        { chunkSize: 40, concurrency: 3, timeoutMs: 15000 },
      );
      missingAuthors.forEach((aid, i) => {
        const u = fetched[i] as AnyObj | null;
        if (u && typeof u === "object") {
          const compact = {
            _id: u._id,
            username: u.username,
            avatarUrl: u.avatarUrl || null,
            country: u.country || null,
            level: u.leveling?.level ?? 1,
          };
          authorsMap.set(aid, compact);
          cacheSet(`iq:lite:${aid}`, compact, 10 * 60 * 1000);
        }
      });
    }

    const items = list
      .filter((n) => n && !n.isDeleted)
      .slice(0, limit)
      .map((n) => {
        const author = authorsMap.get(n.author) || null;
        const country = author?.country ? countriesRes[author.country] : null;
        const plainBody = stripHtml(n.content || n.body || "");
        return {
          id: n._id || n.id || null,
          slug: n.slug || null,
          title: String(n.title || "(بدون عنوان)").trim(),
          body: plainBody.slice(0, 600),
          fullBodyLength: plainBody.length,
          createdAt: n.publishedAt || n.createdAt || null,
          updatedAt: n.updatedAt || null,
          language: n.language || "—",
          category: n.category || "news",
          authorId: n.author || null,
          authorName: author?.username || (n.author ? `لاعب_${String(n.author).slice(-4)}` : "غير معروف"),
          authorAvatar: author?.avatarUrl || null,
          authorLevel: author?.level || null,
          countryCode: country?.code || null,
          countryName: country?.name || null,
          isIraq: author?.country === IRAQ_ID,
          likes: Number(n.stats?.likes ?? n.stats?.upvotes ?? n.likes ?? 0),
          views: Number(n.stats?.views ?? 0),
          comments: Number(n.stats?.comments ?? 0),
          imageUrl: extractFirstImage(n.content || ""),
          url: n._id ? `https://app.warera.io/article/${encodeURIComponent(n._id)}` : null,
        };
      });

    const payload = {
      items,
      count: items.length,
      scope,
      type,
      category: category || null,
      proc: NEWS_PROC,
      fetchedAt: Date.now(),
    };
    cacheSet(cacheKey, payload, TTL_MS);
    return Response.json(payload, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" },
    });
  } catch (e) {
    return Response.json(
      {
        error: "تعذّر الاتصال بخادم WarEra",
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 502 },
    );
  }
}
