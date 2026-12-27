import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import { resolveManagedCountry } from "@/lib/countries";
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
export const maxDuration = 30;

const RAW_IRAQ_ID = (process.env.IRAQ_COUNTRY_ID || "").trim();
const IRAQ_ID = /^[a-f0-9]{24}$/i.test(RAW_IRAQ_ID) ? RAW_IRAQ_ID : "683ddd2c24b5a2e114af15c3";
const RAW_GOV_PROC = (process.env.WARERA_GOV_PROC || "").trim();
const GOV_PROC = /^[a-zA-Z]+\.[a-zA-Z0-9_]+$/.test(RAW_GOV_PROC) ? RAW_GOV_PROC : "government.getByCountryId";

async function trpcPublicGet(url: string, headers: Record<string, string>, timeoutMs = 15000) {
  let res = await fetchWithTimeout(url, { headers }, timeoutMs).catch(() => null);
  if ((!res || res.status === 401 || res.status === 403) && headers["X-API-Key"]) {
    const cleanHeaders: Record<string, string> = { Accept: "application/json" };
    res = await fetchWithTimeout(url, { headers: cleanHeaders }, timeoutMs).catch(() => null);
  }
  return res;
}

type AnyObj = Record<string, any>;

const MINISTER_LABELS: Record<string, string> = {
  minOfDefense: "وزير الدفاع",
  minOfEconomy: "وزير الاقتصاد",
  minOfForeignAffairs: "وزير الخارجية",
  minOfEducation: "وزير التعليم",
  minOfInterior: "وزير الداخلية",
  minOfMedia: "وزير الإعلام",
  minOfFinance: "وزير المالية",
  advisor: "مستشار / وزير",
};

const VALID_ERA_BADGES = new Set(["golden", "expansion", "building", "founding", "stability", "crisis", "custom"]);

function canRecord(req: NextRequest): boolean {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const auth = (req.headers.get("authorization") || "").trim();
  if (cronSecret && auth.startsWith("Bearer ") && safeEqual(auth.slice(7).trim(), cronSecret)) return true;
  return Boolean(verifyLeaderToken(extractLeaderToken(req)));
}

function getLeaderName(req: NextRequest): string | null {
  const s = verifyLeaderToken(extractLeaderToken(req));
  if (s?.username) return s.username;
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const auth = (req.headers.get("authorization") || "").trim();
  if (cronSecret && auth.startsWith("Bearer ") && safeEqual(auth.slice(7).trim(), cronSecret)) return "cron";
  return null;
}

async function ensurePresidentTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS president_terms (
      id BIGSERIAL PRIMARY KEY,
      country_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ,
      snapshot JSONB,
      election_id TEXT,
      era_badge TEXT,
      era_label TEXT,
      is_golden_era BOOLEAN NOT NULL DEFAULT FALSE,
      highlights TEXT,
      regions_count INTEGER,
      dev_score NUMERIC,
      source TEXT NOT NULL DEFAULT 'live_api',
      edited_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (country_id, user_id, started_at)
    )
  `);
  // Idempotent upgrades for older Neon deployments
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS election_id TEXT`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS era_badge TEXT`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS era_label TEXT`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS is_golden_era BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS highlights TEXT`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS regions_count INTEGER`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS dev_score NUMERIC`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'live_api'`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS edited_by TEXT`);
  await db.execute(sql`ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
}

async function batchFetchUsers(ids: string[], headers: Record<string, string>) {
  const uniq = [...new Set(ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)))];
  const usersMap = new Map<string, AnyObj>();
  const missing: string[] = [];
  for (const id of uniq) {
    const u = cacheGet<AnyObj>(`iq:lite:${id}`);
    if (u) usersMap.set(id, u);
    else missing.push(id);
  }
  if (missing.length) {
    const fetched = await trpcBatch(
      "user.getUserLite",
      missing.map((userId) => ({ userId })),
      headers,
      { chunkSize: 35, concurrency: 2, timeoutMs: 12000 },
    );
    missing.forEach((id, i) => {
      const u = fetched[i] as AnyObj | null;
      if (u?._id) {
        const compact = {
          _id: u._id,
          username: u.username,
          avatarUrl: u.avatarUrl || null,
          level: u.leveling?.level ?? 1,
          country: u.country || null,
        };
        usersMap.set(id, compact);
        cacheSet(`iq:lite:${id}`, compact, 15 * 60 * 1000);
      }
    });
  }
  return usersMap;
}

async function fetchCurrentGov(headers: Record<string, string>, countryId: string) {
  const ck = `p4:pres:current_gov:${countryId}`;
  const hit = cacheGet<AnyObj>(ck);
  if (hit) return hit;

  const gRes = await trpcPublicGet(
    `${WARERA_TRPC}/${GOV_PROC}?input=${encodeURIComponent(JSON.stringify({ countryId }))}`,
    headers,
    15000,
  );
  if (!gRes?.ok) return null;
  const gov = (await gRes.json().catch(() => null))?.result?.data;
  if (!gov) return null;

  const uids: string[] = [];
  if (typeof gov.president === "string") uids.push(gov.president);
  if (typeof gov.vicePresident === "string") uids.push(gov.vicePresident);
  for (const m of gov.ministers || []) if (typeof m?.user === "string") uids.push(m.user);
  const usersMap = await batchFetchUsers(uids, headers);

  const out = {
    president: gov.president ? usersMap.get(gov.president) || { _id: gov.president, username: `لاعب_${String(gov.president).slice(-4)}` } : null,
    vicePresident: gov.vicePresident ? usersMap.get(gov.vicePresident) || { _id: gov.vicePresident, username: `لاعب_${String(gov.vicePresident).slice(-4)}` } : null,
    ministers: (gov.ministers || []).map((m: AnyObj) => ({
      title: m.title,
      labelAr: MINISTER_LABELS[m.title] || m.customTitle || m.title,
      user: m.user ? usersMap.get(m.user) || { _id: m.user, username: `لاعب_${String(m.user).slice(-4)}` } : null,
    })),
    congressCount: Array.isArray(gov.congressMembers) ? gov.congressMembers.length : 0,
    fetchedAt: Date.now(),
  };
  cacheSet(ck, out, 2 * 60 * 1000);
  return out;
}

/** Pulls ALL historical presidential elections for a managed country from WarEra API */
async function fetchElectionHistory(headers: Record<string, string>, countryId: string) {
  const ck = `p4:pres:elections:${countryId}:v2`;
  const hit = cacheGet<AnyObj[]>(ck);
  if (hit) return hit;

  const all: AnyObj[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const inp: AnyObj = { countryId, limit: 100 };
    if (cursor) inp.cursor = cursor;
    const res = await trpcPublicGet(
      `${WARERA_TRPC}/election.getElections?input=${encodeURIComponent(JSON.stringify(inp))}`,
      headers,
      15000,
    );
    if (!res?.ok) break;
    const data = (await res.json().catch(() => null))?.result?.data;
    const items: AnyObj[] = Array.isArray(data?.items) ? data.items : [];
    all.push(...items);
    cursor = data?.nextCursor;
    if (!cursor || items.length < 100) break;
  }

  // Strictly filter presidential elections (WarEra ignores type filter on this endpoint)
  const presElections = all
    .filter((el) => el && el.type === "president")
    .sort((a, b) => new Date(b.votesEndAt || b.votesStartAt || b.createdAt).getTime() - new Date(a.votesEndAt || a.votesStartAt || a.createdAt).getTime());

  // Collect winner + runner-up user IDs to resolve names & avatars
  const uids: string[] = [];
  const parsed = presElections.map((el) => {
    const votesMap: Record<string, number> = el.votes && typeof el.votes === "object" ? el.votes : {};
    const cands: AnyObj[] = Array.isArray(el.candidates) ? el.candidates : [];
    const ranked = cands
      .map((c) => ({
        user: typeof c?.user === "string" ? c.user : null,
        party: typeof c?.party === "string" ? c.party : null,
        isElected: Boolean(c?.isElected),
        article: typeof c?.article === "string" ? c.article : null,
        votes: c?.user ? Number(votesMap[c.user] ?? c?.voteCount ?? 0) : 0,
      }))
      .filter((c) => c.user)
      .sort((a, b) => {
        if (a.isElected !== b.isElected) return a.isElected ? -1 : 1;
        return b.votes - a.votes;
      });

    const winner = ranked[0] || null;
    const runnerUp = ranked[1] || null;
    if (winner?.user) uids.push(winner.user);
    if (runnerUp?.user) uids.push(runnerUp.user);

    const totalVotes = Number(el.votesCount || 0) || ranked.reduce((s, c) => s + c.votes, 0);
    return {
      electionId: String(el._id || ""),
      startedAt: el.votesEndAt || el.votesStartAt || el.createdAt || null,
      votesStartAt: el.votesStartAt || el.createdAt || null,
      votesEndAt: el.votesEndAt || null,
      status: el.status || "finished",
      isActive: Boolean(el.isActive),
      totalVotes,
      candidatesCount: ranked.length,
      winner,
      runnerUp,
    };
  });

  const usersMap = await batchFetchUsers(uids, headers);

  // Assign each term's endedAt based on the next newer election that produced a president
  const withWinners = parsed.filter((p) => p.winner?.user);
  const terms = parsed.map((p) => {
    const wUser = p.winner?.user ? usersMap.get(p.winner.user) : null;
    const rUser = p.runnerUp?.user ? usersMap.get(p.runnerUp.user) : null;
    const startTs = p.startedAt ? new Date(p.startedAt).getTime() : 0;
    // Find the earliest winner election strictly AFTER this one
    let endedAt: string | null = null;
    if (p.winner?.user) {
      const newerWinner = [...withWinners]
        .filter((nw) => nw.electionId !== p.electionId && nw.startedAt && new Date(nw.startedAt).getTime() > startTs)
        .sort((a, b) => new Date(a.startedAt!).getTime() - new Date(b.startedAt!).getTime())[0];
      endedAt = newerWinner?.startedAt || null;
    }

    const votePct = p.totalVotes > 0 && p.winner ? Math.round((p.winner.votes / p.totalVotes) * 1000) / 10 : null;
    return {
      electionId: p.electionId,
      userId: p.winner?.user || null,
      username: wUser?.username || (p.winner?.user ? `لاعب_${p.winner.user.slice(-4)}` : null),
      avatarUrl: wUser?.avatarUrl || null,
      level: wUser?.level ?? null,
      winnerVotes: p.winner?.votes ?? 0,
      totalVotes: p.totalVotes,
      votePct,
      candidatesCount: p.candidatesCount,
      partyId: p.winner?.party || null,
      campaignArticleId: p.winner?.article || null,
      runnerUp: rUser
        ? {
            userId: rUser._id,
            username: rUser.username,
            votes: p.runnerUp?.votes ?? 0,
          }
        : p.runnerUp?.user
          ? { userId: p.runnerUp.user, username: `لاعب_${p.runnerUp.user.slice(-4)}`, votes: p.runnerUp?.votes ?? 0 }
          : null,
      startedAt: p.startedAt,
      votesStartAt: p.votesStartAt,
      votesEndAt: p.votesEndAt,
      endedAt,
      status: p.status,
      isActive: p.isActive,
      source: "election_api",
    };
  });

  if (terms.length) cacheSet(ck, terms, 15 * 60 * 1000);
  return terms;
}

export async function GET(req: NextRequest) {
  const target = resolveManagedCountry(
    req.nextUrl.searchParams.get("country") || req.nextUrl.searchParams.get("countryId"),
  );
  const targetId = target.id;
  const headers = upstreamHeaders(pickKey(req));
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

  const [current, electionTerms] = await Promise.all([
    fetchCurrentGov(headers, targetId),
    fetchElectionHistory(headers, targetId),
  ]);

  let dbRows: AnyObj[] = [];
  let mapSnaps: Array<{ takenAt: string; iraqCount: number; iraqDev: number }> = [];
  let dbOffline = !hasDatabase;

  if (hasDatabase) {
    try {
      await ensurePresidentTable();

      // Track current active government snapshot automatically if changed
      if (current?.president?._id && (forceRefresh ? canRecord(req) : true)) {
        const pid = String(current.president._id);
        const uname = current.president.username || null;
        const openRes = await db.execute(sql`
          SELECT user_id FROM president_terms
          WHERE country_id = ${targetId} AND ended_at IS NULL AND source = 'live_api'
          ORDER BY started_at DESC
          LIMIT 1
        `);
        const currentOpen = (openRes.rows?.[0] as AnyObj | undefined)?.user_id;
        if (currentOpen !== pid) {
          if (currentOpen) {
            await db.execute(sql`
              UPDATE president_terms SET ended_at = NOW(), updated_at = NOW()
              WHERE country_id = ${targetId} AND user_id = ${currentOpen} AND ended_at IS NULL AND source = 'live_api'
            `);
          }
          await db.execute(sql`
            INSERT INTO president_terms (country_id, user_id, username, snapshot, source)
            VALUES (${targetId}, ${pid}, ${uname}, ${JSON.stringify(current)}::jsonb, 'live_api')
          `);
        }
      }

      const [tRes, mRes] = await Promise.all([
        db.execute(sql`
          SELECT id, user_id, username, started_at, ended_at, snapshot,
                 election_id, era_badge, era_label, is_golden_era,
                 highlights, regions_count, dev_score, source, edited_by, updated_at
          FROM president_terms
          WHERE country_id = ${targetId}
          ORDER BY started_at DESC
          LIMIT 200
        `),
        db.execute(sql`
          SELECT taken_at,
                 COALESCE((data->>'iraqCount')::int, 0) AS iraq_count,
                 COALESCE((data->>'iraqDevelopment')::numeric, 0) AS iraq_dev
          FROM map_snapshots
          WHERE country_id = ${targetId}
          ORDER BY taken_at DESC
          LIMIT 180
        `).catch(() => ({ rows: [] as AnyObj[] })),
      ]);

      dbRows = (tRes.rows || []) as AnyObj[];
      mapSnaps = ((mRes.rows || []) as AnyObj[]).map((s) => ({
        takenAt: String(s.taken_at),
        iraqCount: Number(s.iraq_count || 0),
        iraqDev: Number(s.iraq_dev || 0),
      }));
      dbOffline = false;
    } catch {
      dbOffline = true;
    }
  }

  // Merge DB annotations/overrides onto real WarEra election terms
  const dbByElection = new Map<string, AnyObj>();
  const manualTerms: AnyObj[] = [];
  for (const r of dbRows) {
    if (r.election_id) {
      dbByElection.set(String(r.election_id), r);
    } else if (r.source === "manual_verified") {
      manualTerms.push(r);
    }
  }

  const currentPresId = current?.president?._id ? String(current.president._id) : null;

  const mergedElections = electionTerms.map((et) => {
    const ov = dbByElection.get(et.electionId);
    const startMs = et.startedAt ? new Date(et.startedAt).getTime() : 0;
    const endMs = et.endedAt ? new Date(et.endedAt).getTime() : Date.now();
    // Attach real Time Machine map snapshots captured during this term (if any)
    const termSnaps = mapSnaps.filter((s) => {
      const t = new Date(s.takenAt).getTime();
      return startMs && t >= startMs - 24 * 3600 * 1000 && t <= endMs + 24 * 3600 * 1000;
    });
    const peakSnapRegions = termSnaps.length ? Math.max(...termSnaps.map((s) => s.iraqCount)) : null;
    const peakSnapDev = termSnaps.length ? Math.max(...termSnaps.map((s) => s.iraqDev)) : null;

    const isCurrent = Boolean(et.userId && currentPresId && et.userId === currentPresId && !et.endedAt);

    return {
      ...et,
      dbId: ov?.id ?? null,
      isCurrent,
      eraBadge: ov?.era_badge || null,
      eraLabel: ov?.era_label || null,
      isGoldenEra: Boolean(ov?.is_golden_era),
      highlights: ov?.highlights || null,
      regionsCount: ov?.regions_count != null ? Number(ov.regions_count) : peakSnapRegions,
      devScore: ov?.dev_score != null ? Number(ov.dev_score) : peakSnapDev,
      snapshotDataCount: termSnaps.length,
      ministersSnapshot: ov?.snapshot?.ministers || (isCurrent ? current?.ministers || [] : []),
      vicePresidentSnapshot: ov?.snapshot?.vicePresident || (isCurrent ? current?.vicePresident || null : null),
      editedBy: ov?.edited_by || ov?.snapshot?.editedBy || null,
      overrideSource: ov ? String(ov.source || "election_override") : null,
      hasManualMeta: Boolean(ov),
    };
  });

  // Include any purely manual pre-API terms added by leaders
  const mappedManual = manualTerms.map((r) => ({
    dbId: r.id,
    electionId: null,
    userId: r.user_id,
    username: r.username,
    avatarUrl: null,
    level: null,
    winnerVotes: 0,
    totalVotes: 0,
    votePct: null,
    candidatesCount: 0,
    runnerUp: null,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    status: r.ended_at ? "finished" : "active",
    isActive: !r.ended_at,
    isCurrent: !r.ended_at && currentPresId === r.user_id,
    eraBadge: r.era_badge || null,
    eraLabel: r.era_label || null,
    isGoldenEra: Boolean(r.is_golden_era),
    highlights: r.highlights || null,
    regionsCount: r.regions_count != null ? Number(r.regions_count) : null,
    devScore: r.dev_score != null ? Number(r.dev_score) : null,
    snapshotDataCount: 0,
    ministersSnapshot: r.snapshot?.ministers || [],
    vicePresidentSnapshot: r.snapshot?.vicePresident || null,
    source: "manual_verified",
    overrideSource: "manual_verified",
    editedBy: r.edited_by || r.snapshot?.editedBy || null,
    hasManualMeta: true,
  }));

  const combined: AnyObj[] = [...mergedElections, ...mappedManual].sort(
    (a: AnyObj, b: AnyObj) => new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime(),
  );

  // Honest statistics summary
  const electedTerms = combined.filter((t) => t.userId);
  const uniquePresidents = new Map<string, { username: string; count: number; totalVotes: number; avatarUrl: string | null }>();
  for (const t of electedTerms) {
    const key = String(t.userId);
    const prev = uniquePresidents.get(key) || {
      username: t.username || key.slice(-4),
      count: 0,
      totalVotes: 0,
      avatarUrl: t.avatarUrl || null,
    };
    prev.count += 1;
    prev.totalVotes += Number(t.winnerVotes || 0);
    if (!prev.avatarUrl && t.avatarUrl) prev.avatarUrl = t.avatarUrl;
    uniquePresidents.set(key, prev);
  }

  const mostElected = [...uniquePresidents.values()].sort((a, b) => b.count - a.count || b.totalVotes - a.totalVotes)[0] || null;
  const peakTurnoutTerm = [...electedTerms].sort((a, b) => Number(b.totalVotes || 0) - Number(a.totalVotes || 0))[0] || null;
  const designatedGolden = combined.find((t) => t.isGoldenEra) || null;
  // Guard against typo dates (e.g. year 1111) on manual entries corrupting foundingElectionAt
  const validApiDates = mergedElections
    .map((t: AnyObj) => t.startedAt)
    .filter((d): d is string => Boolean(d) && new Date(d).getUTCFullYear() >= 2020)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  const oldestElection = validApiDates[0] || null;

  return Response.json({
    terms: combined,
    current,
    dbOffline,
    summary: {
      totalElections: mergedElections.length,
      electedTermsCount: electedTerms.length,
      uniquePresidentsCount: uniquePresidents.size,
      foundingElectionAt: oldestElection,
      mostElected,
      peakTurnoutTerm: peakTurnoutTerm
        ? {
            electionId: peakTurnoutTerm.electionId,
            username: peakTurnoutTerm.username,
            startedAt: peakTurnoutTerm.startedAt,
            totalVotes: peakTurnoutTerm.totalVotes,
            winnerVotes: peakTurnoutTerm.winnerVotes,
            votePct: peakTurnoutTerm.votePct,
          }
        : null,
      goldenEra: designatedGolden
        ? {
            electionId: designatedGolden.electionId,
            dbId: designatedGolden.dbId,
            source: designatedGolden.source,
            username: designatedGolden.username,
            startedAt: designatedGolden.startedAt,
            endedAt: designatedGolden.endedAt,
            eraLabel: designatedGolden.eraLabel || "العهد الذهبي",
            highlights: designatedGolden.highlights || null,
            regionsCount: designatedGolden.regionsCount,
            devScore: designatedGolden.devScore,
            editedBy: designatedGolden.editedBy || null,
          }
        : null,
      topPresidents: [...uniquePresidents.values()].sort((a, b) => b.count - a.count || b.totalVotes - a.totalVotes).slice(0, 8),
    },
    apiNotes: {
      source: "election.getElections + government.getByCountryId",
      supportsHistoricalElections: true,
      supportsHistoricalRegionsPerTerm: "من لقطات آلة الزمن (Neon) أو إدخال القادة الموثق",
    },
  });
}

/** Authorized leader action: annotate an election term (e.g. mark Golden Era, highlights, regions, dev) or add a verified historical term */
export async function POST(req: NextRequest) {
  if (!canRecord(req)) {
    return Response.json(
      { error: "يتطلب تسجيل دخول القادة (7ayawi، الرئيس، النائب، أو وزير) عبر بوابة الإعلام." },
      { status: 401 },
    );
  }
  if (!hasDatabase) {
    return Response.json(
      { error: "قاعدة بيانات Neon (DATABASE_URL) غير متصلة حالياً — لا يمكن حفظ التعديلات هنا." },
      { status: 503 },
    );
  }

  const body = await req.json().catch(() => null);
  const dbIdRaw = body?.dbId != null && body.dbId !== "" ? Number(body.dbId) : null;
  const dbId = dbIdRaw && Number.isInteger(dbIdRaw) && dbIdRaw > 0 ? dbIdRaw : null;
  const electionId = typeof body?.electionId === "string" && body.electionId.trim() ? body.electionId.trim().slice(0, 64) : null;
  const username = typeof body?.username === "string" ? body.username.trim().slice(0, 64) : "";
  const userId = typeof body?.userId === "string" && body.userId.trim() ? body.userId.trim().slice(0, 64) : `manual:${username.toLowerCase() || Date.now()}`;
  const rawBadge = typeof body?.eraBadge === "string" ? body.eraBadge.trim() : "";
  const eraBadge = VALID_ERA_BADGES.has(rawBadge) ? rawBadge : null;
  const eraLabel = typeof body?.eraLabel === "string" ? body.eraLabel.trim().slice(0, 80) : null;
  const isGoldenEra = Boolean(body?.isGoldenEra);
  const highlights = typeof body?.highlights === "string" ? body.highlights.trim().slice(0, 1200) : null;
  const customEditedBy = typeof body?.editedBy === "string" ? body.editedBy.trim().slice(0, 64) : "";
  const regionsCount = body?.regionsCount !== "" && body?.regionsCount != null && Number.isFinite(Number(body.regionsCount))
    ? Math.max(0, Math.min(999, Math.round(Number(body.regionsCount))))
    : null;
  const devScore = body?.devScore !== "" && body?.devScore != null && Number.isFinite(Number(body.devScore))
    ? Math.max(0, Math.min(1000000, Number(body.devScore)))
    : null;
  const startedAtRaw = typeof body?.startedAt === "string" && body.startedAt.trim() ? new Date(body.startedAt) : null;
  const endedAtRaw = typeof body?.endedAt === "string" && body.endedAt.trim() ? new Date(body.endedAt) : null;

  if (!username && !electionId && !dbId) {
    return Response.json({ error: "أدخل اسم الرئيس أو معرّف الانتخابات." }, { status: 400 });
  }
  if (startedAtRaw && (Number.isNaN(startedAtRaw.getTime()) || startedAtRaw.getUTCFullYear() < 2020)) {
    return Response.json({ error: "تاريخ البداية غير صالح (يجب أن يكون سنة 2020 أو أحدث)." }, { status: 400 });
  }
  if (endedAtRaw && (Number.isNaN(endedAtRaw.getTime()) || endedAtRaw.getUTCFullYear() < 2020)) {
    return Response.json({ error: "تاريخ النهاية غير صالح (يجب أن يكون سنة 2020 أو أحدث)." }, { status: 400 });
  }

  try {
    await ensurePresidentTable();
    const editor = customEditedBy || getLeaderName(req) || "leader";

    // Only one Golden Era flag at a time if user sets it (keeps badge meaningful)
    if (isGoldenEra) {
      await db.execute(sql`
        UPDATE president_terms SET is_golden_era = FALSE, updated_at = NOW()
        WHERE country_id = ${IRAQ_ID} AND is_golden_era = TRUE
      `);
    }

    const effectiveBadge = isGoldenEra ? (eraBadge || "golden") : eraBadge;
    const effectiveLabel = eraLabel || (isGoldenEra ? "العهد الذهبي" : null);

    if (electionId) {
      const existing = await db.execute(sql`
        SELECT id FROM president_terms
        WHERE country_id = ${IRAQ_ID} AND election_id = ${electionId}
        LIMIT 1
      `);
      const existingId = (existing.rows?.[0] as AnyObj | undefined)?.id;

      if (existingId) {
        await db.execute(sql`
          UPDATE president_terms
          SET era_badge = ${effectiveBadge},
              era_label = ${effectiveLabel},
              is_golden_era = ${isGoldenEra},
              highlights = ${highlights},
              regions_count = ${regionsCount},
              dev_score = ${devScore},
              username = COALESCE(${username || null}, username),
              edited_by = ${editor},
              snapshot = COALESCE(snapshot, '{}'::jsonb) || ${JSON.stringify({ editedBy: editor })}::jsonb,
              updated_at = NOW()
          WHERE id = ${existingId}
        `);
      } else {
        const startIso = (startedAtRaw || new Date()).toISOString();
        const endIso = endedAtRaw ? endedAtRaw.toISOString() : null;
        await db.execute(sql`
          INSERT INTO president_terms (
            country_id, user_id, username, started_at, ended_at,
            election_id, era_badge, era_label, is_golden_era,
            highlights, regions_count, dev_score, source, edited_by, snapshot
          ) VALUES (
            ${IRAQ_ID}, ${userId}, ${username || null}, ${startIso}::timestamptz, ${endIso}::timestamptz,
            ${electionId}, ${effectiveBadge}, ${effectiveLabel}, ${isGoldenEra},
            ${highlights}, ${regionsCount}, ${devScore}, 'election_override', ${editor},
            ${JSON.stringify({ editedBy: editor })}::jsonb
          )
        `);
      }
      return Response.json({ ok: true, mode: "annotated", electionId, editedBy: editor });
    } else if (dbId) {
      // Edit an existing manual_verified entry (fix username, dates, tags, highlights, editedBy)
      const startIso = startedAtRaw ? startedAtRaw.toISOString() : null;
      const endIso = endedAtRaw ? endedAtRaw.toISOString() : null;
      await db.execute(sql`
        UPDATE president_terms
        SET username = COALESCE(${username || null}, username),
            started_at = COALESCE(${startIso}::timestamptz, started_at),
            ended_at = ${endIso}::timestamptz,
            era_badge = ${effectiveBadge},
            era_label = ${effectiveLabel},
            is_golden_era = ${isGoldenEra},
            highlights = ${highlights},
            regions_count = ${regionsCount},
            dev_score = ${devScore},
            edited_by = ${editor},
            snapshot = COALESCE(snapshot, '{}'::jsonb) || ${JSON.stringify({ editedBy: editor })}::jsonb,
            updated_at = NOW()
        WHERE id = ${dbId} AND country_id = ${IRAQ_ID} AND source = 'manual_verified'
      `);
      return Response.json({ ok: true, mode: "updated", dbId, editedBy: editor });
    } else {
      // Pure manual verified pre-API term
      const startIso = (startedAtRaw || new Date()).toISOString();
      const endIso = endedAtRaw ? endedAtRaw.toISOString() : null;
      await db.execute(sql`
        INSERT INTO president_terms (
          country_id, user_id, username, started_at, ended_at,
          era_badge, era_label, is_golden_era,
          highlights, regions_count, dev_score, source, edited_by, snapshot
        ) VALUES (
          ${IRAQ_ID}, ${userId}, ${username}, ${startIso}::timestamptz, ${endIso}::timestamptz,
          ${effectiveBadge}, ${effectiveLabel},
          ${isGoldenEra}, ${highlights}, ${regionsCount}, ${devScore}, 'manual_verified', ${editor},
          ${JSON.stringify({ editedBy: editor })}::jsonb
        )
      `);
      return Response.json({ ok: true, mode: "created", username, editedBy: editor });
    }
  } catch (e: any) {
    return Response.json(
      { error: "تعذّر حفظ بيانات العهدة الرئاسية.", details: String(e?.message || e).slice(0, 200) },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (!canRecord(req)) {
    return Response.json({ error: "يتطلب تسجيل دخول القادة." }, { status: 401 });
  }
  if (!hasDatabase) {
    return Response.json({ error: "قاعدة البيانات غير متصلة." }, { status: 503 });
  }
  const idParam = Number(req.nextUrl.searchParams.get("id") || 0);
  if (!Number.isInteger(idParam) || idParam <= 0) {
    return Response.json({ error: "معرّف غير صالح." }, { status: 400 });
  }
  try {
    await ensurePresidentTable();
    const res = await db.execute(sql`
      DELETE FROM president_terms
      WHERE id = ${idParam} AND country_id = ${IRAQ_ID} AND source IN ('manual_verified', 'election_override')
      RETURNING id, source
    `);
    const deleted = res.rows?.[0] as AnyObj | undefined;
    if (!deleted) {
      return Response.json({ error: "السجل غير موجود أو لا يمكن حذفه." }, { status: 404 });
    }
    return Response.json({ ok: true, deletedId: idParam, mode: String(deleted.source || "deleted") });
  } catch {
    return Response.json({ error: "تعذّر الحذف." }, { status: 500 });
  }
}
