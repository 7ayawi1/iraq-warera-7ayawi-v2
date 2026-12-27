import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { extractLeaderToken, verifyLeaderToken } from "@/lib/warera";

export const dynamic = "force-dynamic";

let ready: Promise<void> | null = null;
function ensureTable() {
  if (!ready) {
    ready = db
      .execute(sql`create table if not exists emergency_announcements (
        id text primary key,
        title text not null,
        body text not null,
        severity text not null default 'critical',
        pinned boolean not null default false,
        author_name text not null,
        author_role text not null,
        created_at bigint not null,
        expires_at bigint
      )`)
      .then(() => undefined)
      .catch((e) => {
        ready = null;
        throw e;
      });
  }
  return ready;
}

const VALID_SEVERITIES = new Set(["critical", "battle", "warning", "info"]);

/** GET active emergency announcements (public for all visitors) */
export async function GET() {
  try {
    await ensureTable();
    const now = Date.now();
    const res = await db.execute(sql`
      select id, title, body, severity, pinned, author_name, author_role, created_at, expires_at
      from emergency_announcements
      where expires_at is null or expires_at > ${now}
      order by pinned desc, created_at desc
      limit 30
    `);
    const rows = (res.rows || []) as Array<Record<string, any>>;
    return Response.json({
      announcements: rows.map((r) => ({
        id: r.id,
        title: r.title,
        body: r.body,
        severity: r.severity,
        pinned: Boolean(r.pinned),
        authorName: r.author_name,
        authorRole: r.author_role,
        createdAt: Number(r.created_at),
        expiresAt: r.expires_at ? Number(r.expires_at) : null,
      })),
    });
  } catch {
    return Response.json({ announcements: [], dbOffline: true });
  }
}

/** POST new emergency announcement (protected: Iraq leaders / Ministry of Media only) */
export async function POST(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json(
      { error: "غير مصرّح — نشر الإعلانات الطارئة مقتصر على رئيس العراق أو نائبه أو الوزراء أو رمز وزارة الإعلام." },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 120) : "";
  const text = typeof body?.body === "string" ? body.body.trim().slice(0, 1800) : "";
  const severity = VALID_SEVERITIES.has(body?.severity) ? String(body.severity) : "critical";
  const pinned = Boolean(body?.pinned);
  const hrs = Number(body?.expiresInHours || 0);
  const now = Date.now();
  const expiresAt = Number.isFinite(hrs) && hrs > 0 ? now + Math.min(720, hrs) * 3600 * 1000 : null;

  if (!title || !text) {
    return Response.json({ error: "يرجى كتابة عنوان الإعلان ونص الرسالة." }, { status: 400 });
  }

  const id = randomUUID();
  try {
    await ensureTable();
    await db.execute(sql`
      insert into emergency_announcements (id, title, body, severity, pinned, author_name, author_role, created_at, expires_at)
      values (${id}, ${title}, ${text}, ${severity}, ${pinned}, ${session.username}, ${session.roleLabel}, ${now}, ${expiresAt})
    `);
    return Response.json({
      announcement: {
        id,
        title,
        body: text,
        severity,
        pinned,
        authorName: session.username,
        authorRole: session.roleLabel,
        createdAt: now,
        expiresAt,
      },
    }, { status: 201 });
  } catch {
    return Response.json({ error: "تعذّر حفظ الإعلان في قاعدة البيانات." }, { status: 500 });
  }
}

/** DELETE emergency announcement (protected) */
export async function DELETE(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json({ error: "غير مصرّح." }, { status: 401 });
  }
  const id = (req.nextUrl.searchParams.get("id") || "").trim();
  if (!id) return Response.json({ error: "Missing id" }, { status: 400 });
  try {
    await ensureTable();
    await db.execute(sql`delete from emergency_announcements where id = ${id}`);
    return Response.json({ deleted: id });
  } catch {
    return Response.json({ error: "Database error" }, { status: 500 });
  }
}
