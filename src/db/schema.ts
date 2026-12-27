import { bigint, jsonb, pgTable, text } from "drizzle-orm/pg-core";

/**
 * Per-country server state used by the ministries views:
 *  - treasury: manual treasury stock / alert settings
 *  - snapshots: periodic donation snapshots ({ t, d: { userId: totalDonated } })
 */
export const countryState = pgTable("country_state", {
  countryId: text("country_id").primaryKey(),
  treasury: jsonb("treasury").$type<Record<string, unknown>>().notNull().default({}),
  snapshots: jsonb("snapshots")
    .$type<Array<{ t: number; d: Record<string, number> }>>()
    .notNull()
    .default([]),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull().default(0),
});
