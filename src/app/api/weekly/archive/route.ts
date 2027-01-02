import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { extractLeaderToken, verifyLeaderToken } from "@/lib/warera";

export const dynamic = "force-dynamic";

let ready: Promise<void> | null = null;
function ensureTable() {
  if (!ready) {
    ready = db
      .execute(sql`create table if not exists weekly_report_archive (
        id text primary key,
        week_start text not null,
        week_end text not null,
        issue_number integer not null default 1,
        top_country text not null default '',
        top_player text not null default '',
        events_count integer not null default 0,
        html_ar text not null default '',
        html_en text not null default '',
        poster_honor_url text not null default '',
        poster_harvest_url text not null default '',
        author_name text not null default '',
        created_at bigint not null
      )`)
      .then(() => undefined)
      .catch((e) => {
        ready = null;
        throw e;
      });
  }
  return ready;
}

export async function GET(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json({ error: "غير مصرّح." }, { status: 401 });
  }
  try {
    await ensureTable();
    const res = await db.execute(sql`
      select id, week_start, week_end, issue_number, top_country, top_player,
             events_count, html_ar, html_en, poster_honor_url, poster_harvest_url,
             author_name, created_at
      from weekly_report_archive
      order by created_at desc
      limit 24
    `);
    const items = ((res.rows || []) as Array<Record<string, any>>).map((r) => ({
      id: String(r.id),
      weekStart: String(r.week_start),
      weekEnd: String(r.week_end),
      issueNumber: Number(r.issue_number || 1),
      topCountry: String(r.top_country || ""),
      topPlayer: String(r.top_player || ""),
      eventsCount: Number(r.events_count || 0),
      htmlAr: String(r.html_ar || ""),
      htmlEn: String(r.html_en || ""),
      posterHonorUrl: String(r.poster_honor_url || ""),
      posterHarvestUrl: String(r.poster_harvest_url || ""),
      authorName: String(r.author_name || ""),
      createdAt: Number(r.created_at || 0),
    }));
    return Response.json({ items });
  } catch {
    return Response.json({ items: [], dbOffline: true });
  }
}

export async function POST(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json({ error: "غير مصرّح." }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const id = String(body?.id || `wk-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  const weekStart = String(body?.weekStart || "").slice(0, 20);
  const weekEnd = String(body?.weekEnd || "").slice(0, 20);
  const issueNumber = Math.max(1, Math.min(9999, Number(body?.issueNumber || 1)));
  const topCountry = String(body?.topCountry || "").slice(0, 80);
  const topPlayer = String(body?.topPlayer || "").slice(0, 80);
  const eventsCount = Math.max(0, Number(body?.eventsCount || 0));
  const htmlAr = String(body?.htmlAr || "").slice(0, 200_000);
  const htmlEn = String(body?.htmlEn || "").slice(0, 200_000);
  const posterHonorUrl = String(body?.posterHonorUrl || "").slice(0, 500);
  const posterHarvestUrl = String(body?.posterHarvestUrl || "").slice(0, 500);
  const createdAt = Date.now();

  try {
    await ensureTable();
    await db.execute(sql`
      insert into weekly_report_archive (
        id, week_start, week_end, issue_number, top_country, top_player,
        events_count, html_ar, html_en, poster_honor_url, poster_harvest_url,
        author_name, created_at
      ) values (
        ${id}, ${weekStart}, ${weekEnd}, ${issueNumber}, ${topCountry}, ${topPlayer},
        ${eventsCount}, ${htmlAr}, ${htmlEn}, ${posterHonorUrl}, ${posterHarvestUrl},
        ${session.username}, ${createdAt}
      )
      on conflict (id) do update set
        week_start = excluded.week_start,
        week_end = excluded.week_end,
        issue_number = excluded.issue_number,
        top_country = excluded.top_country,
        top_player = excluded.top_player,
        events_count = excluded.events_count,
        html_ar = excluded.html_ar,
        html_en = excluded.html_en,
        poster_honor_url = excluded.poster_honor_url,
        poster_harvest_url = excluded.poster_harvest_url,
        author_name = excluded.author_name,
        created_at = excluded.created_at
    `);
    return Response.json({ ok: true, id });
  } catch {
    return Response.json({ ok: false, dbOffline: true }, { status: 200 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json({ error: "غير مصرّح." }, { status: 401 });
  }
  const id = String(req.nextUrl.searchParams.get("id") || "").trim();
  if (!id) return Response.json({ error: "المعرّف مفقود." }, { status: 400 });
  try {
    await ensureTable();
    await db.execute(sql`delete from weekly_report_archive where id = ${id}`);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false, dbOffline: true }, { status: 200 });
  }
}
