import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

function resolveDatabaseUrl(): string {
  const direct = (process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
  if (/^postgres(ql)?:\/\//i.test(direct)) return direct;

  // Fallback when runtime injects empty DATABASE_URL="" before Next.js loads .env.local
  for (const filename of [".env.local", ".env"]) {
    try {
      const filePath = path.join(process.cwd(), filename);
      if (!fs.existsSync(filePath)) continue;
      const parsed = dotenv.parse(fs.readFileSync(filePath, "utf8"));
      const candidate = (parsed.DATABASE_URL || parsed.POSTGRES_URL || "").trim();
      if (/^postgres(ql)?:\/\//i.test(candidate)) return candidate;
    } catch {
      // Ignore unreadable local env files
    }
  }
  return "";
}

const databaseUrl = resolveDatabaseUrl();

export const hasDatabase = Boolean(databaseUrl);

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
