import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = (process.env.DATABASE_URL || "").trim();

export const hasDatabase = Boolean(
  databaseUrl && /^postgres(ql)?:\/\//i.test(databaseUrl),
);

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

const createPool = (): Pool => {
  if (!hasDatabase) {
    // Graceful stub when DATABASE_URL is absent (e.g. local preview without Postgres)
    return {
      query: async () => {
        throw new Error("DATABASE_URL is not configured");
      },
      connect: async () => {
        throw new Error("DATABASE_URL is not configured");
      },
    } as unknown as Pool;
  }
  return (
    globalForDb.__arenaNextJsPostgresqlPool ??
    new Pool({
      connectionString: databaseUrl,
    })
  );
};

export const pool = createPool();

if (hasDatabase && process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

export const db = drizzle(pool);
