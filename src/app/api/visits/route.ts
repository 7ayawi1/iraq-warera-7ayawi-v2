import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";

export const dynamic = "force-dynamic";

type DailyVisitRow = {
  day: string;
  visits: number;
  uniqueVisitors: number;
};

type VisitSnapshot = {
  totalVisits: number;
  uniqueVisitors: number;
  todayVisits: number;
  todayUnique: number;
  activeNow: number;
  daily: DailyVisitRow[];
  dbConnected: boolean;
};

const memStore = (() => {
  const g = globalThis as typeof globalThis & {
    __iqVisitMem?: {
      totalVisits: number;
      uniqueAll: Set<string>;
      seenAt: Map<string, number>;
      daily: Map<string, { visits: number; unique: Set<string> }>;
    };
  };
  if (!g.__iqVisitMem) {
    g.__iqVisitMem = {
      totalVisits: 0,
      uniqueAll: new Set(),
      seenAt: new Map(),
      daily: new Map(),
    };
  }
  return g.__iqVisitMem;
})();

let tablesReady: Promise<void> | null = null;
function ensureVisitTables(): Promise<void> {
  if (!hasDatabase) return Promise.resolve();
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS site_visit_stats (
          id TEXT PRIMARY KEY,
          total_visits BIGINT NOT NULL DEFAULT 0,
          unique_visitors BIGINT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS site_visit_daily (
          day DATE PRIMARY KEY,
          visits INTEGER NOT NULL DEFAULT 0,
          unique_visitors INTEGER NOT NULL DEFAULT 0
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS site_visitors (
          visitor_hash TEXT PRIMARY KEY,
          first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          visits_count INTEGER NOT NULL DEFAULT 1
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS site_visit_daily_unique (
          day DATE NOT NULL,
          visitor_hash TEXT NOT NULL,
          PRIMARY KEY (day, visitor_hash)
        )
      `);
    })().catch((err) => {
      tablesReady = null;
      throw err;
    });
  }
  return tablesReady;
}

function buildVisitorHash(req: NextRequest, clientVisitorId?: unknown): string {
  const salt = (process.env.ADMIN_TOKEN_SECRET || "iq-warera-visit-salt").trim();
  const rawVid = typeof clientVisitorId === "string" ? clientVisitorId.trim() : "";
  const safeVid = /^[a-zA-Z0-9_-]{8,64}$/.test(rawVid) ? rawVid : "";

  const fwd = (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() || "";
  const realIp = (req.headers.get("x-real-ip") || "").trim();
  const ua = (req.headers.get("user-agent") || "").slice(0, 180);
  const identity = safeVid ? `vid:${safeVid}` : `net:${fwd || realIp || "anon"}|${ua}`;

  return createHash("sha256").update(`${salt}:${identity}`).digest("hex").slice(0, 32);
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function readMemSnapshot(): VisitSnapshot {
  const now = Date.now();
  const cutoff = now - 5 * 60 * 1000;
  let activeNow = 0;
  for (const [k, ts] of memStore.seenAt.entries()) {
    if (ts >= cutoff) activeNow += 1;
    else if (ts < now - 24 * 3600 * 1000) memStore.seenAt.delete(k);
  }
  const tKey = todayKey();
  const todayBucket = memStore.daily.get(tKey);
  const daily: DailyVisitRow[] = [...memStore.daily.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, 7)
    .map(([day, row]) => ({
      day,
      visits: row.visits,
      uniqueVisitors: row.unique.size,
    }));

  return {
    totalVisits: memStore.totalVisits,
    uniqueVisitors: memStore.uniqueAll.size,
    todayVisits: todayBucket?.visits || 0,
    todayUnique: todayBucket?.unique.size || 0,
    activeNow,
    daily,
    dbConnected: false,
  };
}

async function readDbSnapshot(): Promise<VisitSnapshot> {
  await ensureVisitTables();
  const [statsRes, dailyRes, activeRes] = await Promise.all([
    db.execute(sql`
      SELECT total_visits, unique_visitors
      FROM site_visit_stats
      WHERE id = 'global'
      LIMIT 1
    `),
    db.execute(sql`
      SELECT TO_CHAR(day, 'YYYY-MM-DD') AS day, visits, unique_visitors
      FROM site_visit_daily
      ORDER BY day DESC
      LIMIT 7
    `),
    db.execute(sql`
      SELECT COUNT(*)::int AS cnt
      FROM site_visitors
      WHERE last_seen_at >= NOW() - INTERVAL '5 minutes'
    `),
  ]);

  const statsRow = (statsRes.rows?.[0] || {}) as Record<string, unknown>;
  const dailyRows = ((dailyRes.rows || []) as Array<Record<string, unknown>>).map((r) => ({
    day: String(r.day || ""),
    visits: Number(r.visits || 0),
    uniqueVisitors: Number(r.unique_visitors || 0),
  }));
  const tKey = todayKey();
  const todayRow = dailyRows.find((d) => d.day === tKey);
  const activeRow = (activeRes.rows?.[0] || {}) as Record<string, unknown>;

  return {
    totalVisits: Number(statsRow.total_visits || 0),
    uniqueVisitors: Number(statsRow.unique_visitors || 0),
    todayVisits: todayRow?.visits || 0,
    todayUnique: todayRow?.uniqueVisitors || 0,
    activeNow: Number(activeRow.cnt || 0),
    daily: dailyRows,
    dbConnected: true,
  };
}

export async function GET() {
  if (!hasDatabase) {
    return Response.json(readMemSnapshot());
  }
  try {
    return Response.json(await readDbSnapshot());
  } catch {
    return Response.json(readMemSnapshot());
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const mode = body?.mode === "ping" ? "ping" : "visit";
  const visitorHash = buildVisitorHash(req, body?.visitorId);

  if (!hasDatabase) {
    const now = Date.now();
    memStore.seenAt.set(visitorHash, now);
    if (mode === "visit") {
      memStore.totalVisits += 1;
      memStore.uniqueAll.add(visitorHash);
      const tKey = todayKey();
      const bucket = memStore.daily.get(tKey) || { visits: 0, unique: new Set<string>() };
      bucket.visits += 1;
      bucket.unique.add(visitorHash);
      memStore.daily.set(tKey, bucket);
    }
    return Response.json(readMemSnapshot());
  }

  try {
    await ensureVisitTables();

    if (mode === "ping") {
      await db.execute(sql`
        INSERT INTO site_visitors (visitor_hash, first_seen_at, last_seen_at, visits_count)
        VALUES (${visitorHash}, NOW(), NOW(), 1)
        ON CONFLICT (visitor_hash) DO UPDATE
          SET last_seen_at = NOW()
      `);
      return Response.json(await readDbSnapshot());
    }

    const visRes = await db.execute(sql`
      INSERT INTO site_visitors (visitor_hash, first_seen_at, last_seen_at, visits_count)
      VALUES (${visitorHash}, NOW(), NOW(), 1)
      ON CONFLICT (visitor_hash) DO UPDATE
        SET last_seen_at = NOW(),
            visits_count = site_visitors.visits_count + 1
      RETURNING (xmax = 0) AS is_new
    `);
    const isNewVisitor = Boolean((visRes.rows?.[0] as Record<string, unknown> | undefined)?.is_new);

    const dailyUniqRes = await db.execute(sql`
      INSERT INTO site_visit_daily_unique (day, visitor_hash)
      VALUES (CURRENT_DATE, ${visitorHash})
      ON CONFLICT (day, visitor_hash) DO NOTHING
      RETURNING 1 AS inserted
    `);
    const isNewToday = (dailyUniqRes.rows?.length || 0) > 0;

    await Promise.all([
      db.execute(sql`
        INSERT INTO site_visit_stats (id, total_visits, unique_visitors, updated_at)
        VALUES ('global', 1, ${isNewVisitor ? 1 : 0}, NOW())
        ON CONFLICT (id) DO UPDATE
          SET total_visits = site_visit_stats.total_visits + 1,
              unique_visitors = site_visit_stats.unique_visitors + ${isNewVisitor ? 1 : 0},
              updated_at = NOW()
      `),
      db.execute(sql`
        INSERT INTO site_visit_daily (day, visits, unique_visitors)
        VALUES (CURRENT_DATE, 1, ${isNewToday ? 1 : 0})
        ON CONFLICT (day) DO UPDATE
          SET visits = site_visit_daily.visits + 1,
              unique_visitors = site_visit_daily.unique_visitors + ${isNewToday ? 1 : 0}
      `),
      // Opportunistically prune old daily unique tracking rows (>14 days)
      db.execute(sql`
        DELETE FROM site_visit_daily_unique
        WHERE day < CURRENT_DATE - INTERVAL '14 days'
      `).catch(() => undefined),
    ]);

    return Response.json(await readDbSnapshot());
  } catch {
    return Response.json(readMemSnapshot());
  }
}
