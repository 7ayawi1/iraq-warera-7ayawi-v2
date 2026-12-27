import { db } from "@/db";
import { countryState } from "@/db/schema";
import { eq, sql } from "drizzle-orm";

let ready: Promise<void> | null = null;

/** Makes sure the table exists (safe on fresh databases / first deploys). */
export function ensureCountryStateTable() {
  if (!ready) {
    ready = db
      .execute(
        sql`create table if not exists country_state (
          country_id text primary key,
          treasury jsonb not null default '{}'::jsonb,
          snapshots jsonb not null default '[]'::jsonb,
          updated_at bigint not null default 0
        )`,
      )
      .then(() => undefined)
      .catch((e) => {
        ready = null;
        throw e;
      });
  }
  return ready;
}

export async function getCountryState(countryId: string) {
  await ensureCountryStateTable();
  const rows = await db.select().from(countryState).where(eq(countryState.countryId, countryId)).limit(1);
  return rows[0] ?? null;
}

export function validCountryId(id: string) {
  return /^[a-f0-9]{24}$/i.test(id);
}
