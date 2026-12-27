import { db, hasDatabase } from "@/db";
import { sql } from "drizzle-orm";
import { serverKey } from "@/lib/warera";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!hasDatabase) {
    return Response.json({ ok: true, dbConnected: false, hasServerKey: !!serverKey() });
  }
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, dbConnected: true, hasServerKey: !!serverKey() });
  } catch {
    return Response.json({ ok: false, dbConnected: false, hasServerKey: !!serverKey() }, { status: 500 });
  }
}
