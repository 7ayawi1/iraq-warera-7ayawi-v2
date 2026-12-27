import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import {
  WARERA_TRPC,
  cacheGet,
  cacheSet,
  extractLeaderToken,
  fetchWithTimeout,
  pickKey,
  safeEqual,
  trpcBatch,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";

export const dynamic = "force-dynamic";

const IRAQ_ID = (process.env.IRAQ_COUNTRY_ID || "683ddd2c24b5a2e114af15c3").trim();
const GOV_PROC = (process.env.WARERA_GOV_PROC || "government.getByCountryId").trim();

type AnyObj = Record<string, any>;

const MINISTER_LABELS: Record<string, string> = {
  minOfDefense: "وزير الدفاع",
  minOfEconomy: "وزير الاقتصاد",
  minOfForeignAffairs: "وزير الخارجية",
  minOfEducation: "وزير التعليم",
  minOfInterior: "وزير الداخلية",
  minOfMedia: "وزير الإعلام",
  minOfFinance: "وزير المالية",
};

async function fetchCurrentGov(headers: Record<string, string>) {
  const ck = "p4:pres:current_gov";
  const hit = cacheGet<AnyObj>(ck);
  if (hit) return hit;

  const gRes = await fetchWithTimeout(
    `${WARERA_TRPC}/${GOV_PROC}?input=${encodeURIComponent(JSON.stringify({ countryId: IRAQ_ID }))}`,
    { headers },
    15000,
  ).catch(() => null);
  if (!gRes?.ok) return null;
  const gov = (await gRes.json().catch(() => null))?.result?.data;
  if (!gov) return null;

  const uids: string[] = [];
  if (typeof gov.president === "string") uids.push(gov.president);
  if (typeof gov.vicePresident === "string") uids.push(gov.vicePresident);
  for (const m of gov.ministers || []) if (typeof m?.user === "string") uids.push(m.user);
  const uniq = [...new Set(uids.filter((x) => /^[a-f0-9]{24}$/i.test(x)))];

  const usersMap = new Map<string, AnyObj>();
  const missing: string[] = [];
  for (const id of uniq) {
    const u = cacheGet<AnyObj>(`iq:lite:${id}`);
    if (u) usersMap.set(id, u);
    else missing.push(id);
  }
  if (missing.length) {
    const fetched = await trpcBatch("user.getUserLite", missing.map((userId) => ({ userId })), headers, { chunkSize: 30, concurrency: 2 });
    missing.forEach((id, i) => {
      const u = fetched[i] as AnyObj | null;
      if (u?._id) {
        const compact = { _id: u._id, username: u.username, avatarUrl: u.avatarUrl || null, level: u.leveling?.level ?? 1, country: u.country || null };
        usersMap.set(id, compact);
        cacheSet(`iq:lite:${id}`, compact, 10 * 60 * 1000);
      }
    });
  }

  const out = {
    president: gov.president ? usersMap.get(gov.president) || { _id: gov.president, username: `لاعب_${String(gov.president).slice(-4)}` } : null,
    vicePresident: gov.vicePresident ? usersMap.get(gov.vicePresident) || { _id: gov.vicePresident, username: `لاعب_${String(gov.vicePresident).slice(-4)}` } : null,
    ministers: (gov.ministers || []).map((m: AnyObj) => ({
      title: m.title,
      labelAr: MINISTER_LABELS[m.title] || m.title,
      user: m.user ? usersMap.get(m.user) || { _id: m.user, username: `لاعب_${String(m.user).slice(-4)}` } : null,
    })),
    congressCount: Array.isArray(gov.congressMembers) ? gov.congressMembers.length : 0,
    fetchedAt: Date.now(),
  };
  cacheSet(ck, out, 2 * 60 * 1000);
  return out;
}

function canRecord(req: NextRequest): boolean {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const auth = (req.headers.get("authorization") || "").trim();
  if (cronSecret && auth.startsWith("Bearer ") && safeEqual(auth.slice(7).trim(), cronSecret)) return true;
  return Boolean(verifyLeaderToken(extractLeaderToken(req)));
}

export async function GET(req: NextRequest) {
  const headers = upstreamHeaders(pickKey(req));
  const current = await fetchCurrentGov(headers);

  if (!hasDatabase) {
    return Response.json({
      terms: [],
      current,
      dbOffline: true,
    });
  }

  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS president_terms (
        id BIGSERIAL PRIMARY KEY,
        country_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        username TEXT,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ended_at TIMESTAMPTZ,
        snapshot JSONB,
        UNIQUE (country_id, user_id, started_at)
      )
    `);

    const wantsRefresh = req.nextUrl.searchParams.get("refresh") === "1";
    if (current?.president?._id && (wantsRefresh ? canRecord(req) : true)) {
      const pid = String(current.president._id);
      const uname = current.president.username || null;
      const openRes = await db.execute(sql`
        SELECT user_id FROM president_terms
        WHERE country_id = ${IRAQ_ID} AND ended_at IS NULL
        ORDER BY started_at DESC
        LIMIT 1
      `);
      const currentOpen = (openRes.rows?.[0] as AnyObj | undefined)?.user_id;
      if (currentOpen !== pid) {
        if (currentOpen) {
          await db.execute(sql`
            UPDATE president_terms SET ended_at = NOW()
            WHERE country_id = ${IRAQ_ID} AND user_id = ${currentOpen} AND ended_at IS NULL
          `);
        }
        await db.execute(sql`
          INSERT INTO president_terms (country_id, user_id, username, snapshot)
          VALUES (${IRAQ_ID}, ${pid}, ${uname}, ${JSON.stringify(current)}::jsonb)
        `);
      }
    }

    const res = await db.execute(sql`
      SELECT user_id, username, started_at, ended_at, snapshot
      FROM president_terms
      WHERE country_id = ${IRAQ_ID}
      ORDER BY started_at DESC
      LIMIT 100
    `);
    const rows = (res.rows || []) as AnyObj[];
    return Response.json({
      terms: rows.map((r) => ({
        userId: r.user_id,
        username: r.username,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        snapshot: r.snapshot,
      })),
      current,
      dbOffline: false,
    });
  } catch {
    return Response.json({
      terms: [],
      current,
      dbOffline: true,
    });
  }
}
