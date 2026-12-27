import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const WARERA_TRPC = process.env.WARERA_TRPC_URL || "https://api2.warera.io/trpc";

/** Origin used for heavy aggregation endpoints that are not re-implemented locally. */
export const UPSTREAM_ORIGIN = (process.env.UPSTREAM_ORIGIN || "https://warera.ai.studio").replace(/\/$/, "");

let keyCursor = 0;

/** Returns all configured server keys (supports comma-separated WARERA_API_KEYS + WARERA_API_KEY). */
export function serverKeys(): string[] {
  const pool = new Set<string>();
  const single = (process.env.WARERA_API_KEY || "").trim();
  if (single) pool.add(single);
  const multi = (process.env.WARERA_API_KEYS || "").trim();
  if (multi) {
    for (const part of multi.split(/[,\s]+/)) {
      const k = part.trim();
      if (k) pool.add(k);
    }
  }
  return [...pool];
}

/** Round-robin server key selection to share rate limits across multiple keys when configured. */
export function serverKey(): string {
  const keys = serverKeys();
  if (!keys.length) return "";
  const idx = keyCursor % keys.length;
  keyCursor = (keyCursor + 1) % keys.length;
  return keys[idx];
}

export function hasVisitorKey(req: Request): boolean {
  const h = req.headers;
  return Boolean((h.get("x-api-key") || h.get("x-warera-key") || "").trim());
}

/** API key priority: key sent by the user's browser, then rotated server key. */
export function pickKey(req: Request): string {
  const h = req.headers;
  return (h.get("x-api-key") || h.get("x-warera-key") || serverKey() || "").trim();
}

const PRIVATE_PROC_RE =
  /(getMe|getUserMe|getMy\w*|getMine\w*|employee|notification|private|directMessage|conversation|message|inbox|auth\.|session|token|apiKey|secret|wallet|settings|password|email|phone|billing|stripe)/i;

const MUTATION_VERB_RE =
  /\.(create|update|delete|remove|set|add|edit|claim|transfer|send|buy|sell|accept|reject|decline|join|leave|kick|ban|fire|hire|start|stop|attack|hit|fight|equip|unequip|eat|drink|use|open|craft|work|produce|withdraw|deposit|vote|post|publish|reply|react|read|mark|dismiss|reset|change|upgrade|downgrade|cancel|close|subscribe|unsubscribe)/i;

const PUBLIC_READ_PREFIXES = [
  "search.",
  "country.",
  "region.",
  "battle.",
  "battleRanking.",
  "ranking.",
  "party.",
  "government.",
  "mu.",
  "alliance.",
  "event.",
  "gameConfig.",
  "itemTrading.",
  "donation.",
  "transaction.",
  "round.",
  "article.",
  "law.",
  "workOffer.",
  "company.",
];

const PUBLIC_READ_EXACT = new Set([
  "user.getUserLite",
  "user.getUserById",
  "user.getUsersByCountry",
  "user.searchUsers",
  "inventory.fetchCurrentEquipment",
]);

/** Ensures visitors sharing the server WARERA_API_KEY can only query safe public read-only endpoints. */
export function isPublicReadProc(proc: string): boolean {
  if (!/^[A-Za-z0-9_.]+$/.test(proc)) return false;
  if (PRIVATE_PROC_RE.test(proc) || MUTATION_VERB_RE.test(proc)) return false;
  if (PUBLIC_READ_EXACT.has(proc)) return true;
  return PUBLIC_READ_PREFIXES.some((prefix) => proc.startsWith(prefix));
}

export function upstreamHeaders(key: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (key) headers["X-API-Key"] = key;
  return headers;
}

export async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 25000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

/** Run async tasks with limited concurrency, keeping result order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Calls one tRPC procedure for many inputs using upstream HTTP batching
 * (chunks of `chunkSize`, a few chunks in parallel). Returns results in input order (null on failure).
 */
export async function trpcBatch(
  proc: string,
  inputs: unknown[],
  headers: Record<string, string>,
  { chunkSize = 50, concurrency = 4, timeoutMs = 20000 } = {},
): Promise<unknown[]> {
  const chunks: unknown[][] = [];
  for (let i = 0; i < inputs.length; i += chunkSize) chunks.push(inputs.slice(i, i + chunkSize));
  const results = await mapLimit(chunks, concurrency, async (chunk) => {
    const procs = Array(chunk.length).fill(proc).join(",");
    const input = Object.fromEntries(chunk.map((v, i) => [String(i), v]));
    const url = `${WARERA_TRPC}/${procs}?batch=1&input=${encodeURIComponent(JSON.stringify(input))}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchWithTimeout(url, { headers }, timeoutMs);
        if (res.status === 429) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          continue;
        }
        const json = await res.json().catch(() => null);
        if (!Array.isArray(json)) return chunk.map(() => null);
        return chunk.map((_, i) => json[i]?.result?.data ?? null);
      } catch {
        /* retry */
      }
    }
    return chunk.map(() => null);
  });
  return results.flat();
}

/** Tiny in-memory TTL cache (per server instance). */
const cache = new Map<string, { exp: number; value: unknown }>();
export function cacheGet<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.exp < Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}
export function cacheSet(key: string, value: unknown, ttlMs: number) {
  if (cache.size > 20000) cache.clear();
  cache.set(key, { exp: Date.now() + ttlMs, value });
}

/* ---------- admin token helpers ---------- */
// Never fall back to a hard-coded secret: that would let anyone forge admin tokens.
// Without a configured secret, a per-instance random one keeps tokens unforgeable.
const EPHEMERAL_SECRET = randomBytes(32).toString("base64url");
function secret() {
  return (process.env.ADMIN_TOKEN_SECRET || "").trim() || EPHEMERAL_SECRET;
}
export function signAdminToken(): string {
  const payload = Buffer.from(JSON.stringify({ r: "admin", exp: Date.now() + 12 * 3600 * 1000 })).toString("base64url");
  const sig = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface LeaderSession {
  uid: string;
  username: string;
  role: string;
  roleLabel: string;
  exp: number;
}

export const LEADER_COOKIE = "iraq_leader_token";

export function signLeaderToken(claims: Omit<LeaderSession, "exp">, ttlMs = 12 * 3600 * 1000): string {
  const payload = Buffer.from(JSON.stringify({ ...claims, exp: Date.now() + ttlMs })).toString("base64url");
  const sig = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyLeaderToken(token: string | null | undefined): LeaderSession | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = createHmac("sha256", secret()).update(payload).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    if (data.r === "admin") {
      return { uid: "admin", username: "الإدارة", role: "admin", roleLabel: "وزارة الإعلام / الإدارة", exp: data.exp };
    }
    if (!data.uid || !data.role) return null;
    return data as LeaderSession;
  } catch {
    return null;
  }
}

export function extractLeaderToken(req: Request): string {
  const auth = req.headers.get("authorization") || "";
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  const hdr = req.headers.get("x-leader-token");
  if (hdr) return hdr.trim();
  const cookie = req.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === LEADER_COOKIE) return decodeURIComponent(v.join("="));
  }
  return "";
}
