import { NextRequest } from "next/server";
import {
  LEADER_COOKIE,
  WARERA_TRPC,
  cacheGet,
  cacheSet,
  extractLeaderToken,
  fetchWithTimeout,
  pickKey,
  safeEqual,
  signLeaderToken,
  trpcBatch,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";
import { IRAQ_ID, fetchLiteUsersBatched } from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";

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

function isMediaMinister(m: AnyObj | null | undefined): boolean {
  if (!m) return false;
  const title = String(m.title || "").toLowerCase();
  const custom = String(m.customTitle || "").toLowerCase();
  return title === "minofmedia" || /إعلام|اعلام|media|press|info/.test(custom);
}

function buildCookieHeader(token: string, req: NextRequest, clear = false): string {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const isHttps = proto === "https";
  const maxAge = clear ? 0 : 43200;
  const val = clear ? "" : encodeURIComponent(token);
  if (isHttps) {
    return `${LEADER_COOKIE}=${val}; Path=/; HttpOnly; SameSite=None; Partitioned; Secure; Max-Age=${maxAge}`;
  }
  return `${LEADER_COOKIE}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

async function trpcGet(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  try {
    const res = await fetchWithTimeout(url, { headers }, 10000);
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const json = await res.json().catch(() => ({}));
    return { ok: true, status: res.status, data: json?.result?.data?.json ?? json?.result?.data ?? null };
  } catch {
    return { ok: false, status: 502, data: null };
  }
}

async function getLiveAuthorizedLeaders(headers: Record<string, string>) {
  const ck = "media:authorized:leaders:v3";
  const cached = cacheGet<Array<{ id: string | null; username: string; roleLabel: string }>>(ck);
  if (cached) return cached;

  let gov = cacheGet<AnyObj>("meta:iraq:gov");
  if (!gov) {
    const govResp = await trpcGet("government.getByCountryId", { countryId: IRAQ_ID }, headers);
    if (govResp.ok && govResp.data) {
      gov = govResp.data;
      cacheSet("meta:iraq:gov", gov, 2 * 60 * 1000);
    }
  }

  const list: Array<{ id: string | null; username: string; roleLabel: string }> = [
    { id: null, username: "7ayawi", roleLabel: "المطور / الإدارة العليا" },
  ];

  if (gov) {
    const mediaMinisters = Array.isArray(gov.ministers) ? gov.ministers.filter(isMediaMinister) : [];
    const ids = [
      gov.president,
      gov.vicePresident,
      ...mediaMinisters.map((m: AnyObj) => m?.user),
    ].filter((x): x is string => typeof x === "string" && x.length > 0);
    const profiles = await fetchLiteUsersBatched(ids, headers, false);
    const seen = new Set<string>(["7ayawi"]);

    const pushLeader = (uid: string | undefined, roleLabel: string) => {
      if (!uid) return;
      const u = profiles.get(uid);
      const username = String(u?.username || "").trim();
      if (!username) return;
      const key = username.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ id: uid, username, roleLabel });
    };

    pushLeader(gov.president, "رئيس الجمهورية العراقية");
    pushLeader(gov.vicePresident, "نائب الرئيس العراقي");
    for (const m of mediaMinisters) {
      const label = m?.customTitle || MINISTER_LABELS[String(m?.title || "")] || "وزير الإعلام";
      pushLeader(m?.user, String(label));
    }
  }

  if (list.length > 1) cacheSet(ck, list, 3 * 60 * 1000);
  return list;
}

/** Check whether userId is sitting President of ANY country in WarEra (cached 5 min). */
async function findPresidencyCountry(
  userId: string,
  preferredCountryId: string | undefined,
  headers: Record<string, string>,
): Promise<{ id: string; name: string; code: string } | null> {
  if (!userId) return null;
  let countries = cacheGet<AnyObj[]>("meta:countries");
  if (!countries) {
    const resp = await trpcGet("country.getAllCountries", undefined, headers);
    if (resp.ok && Array.isArray(resp.data)) {
      countries = resp.data;
      cacheSet("meta:countries", countries, 15 * 60 * 1000);
    }
  }
  const byId = new Map<string, AnyObj>();
  for (const c of countries || []) {
    if (c?._id) byId.set(String(c._id), c);
  }

  // Fast path: check user's own country first
  if (preferredCountryId) {
    const g = await trpcGet("government.getByCountryId", { countryId: preferredCountryId }, headers);
    if (g.ok && g.data?.president === userId) {
      const c = byId.get(preferredCountryId);
      return {
        id: preferredCountryId,
        name: String(c?.name || "دولة في WarEra"),
        code: String(c?.code || "").toLowerCase(),
      };
    }
  }

  // Check cached map of all sitting presidents: presidentUserId -> countryId
  const pCacheKey = "meta:all:presidents:v1";
  let presMap = cacheGet<Record<string, string>>(pCacheKey);
  if (!presMap && countries?.length) {
    const cIds = countries.map((c) => String(c._id)).filter(Boolean);
    const govResults = await trpcBatch(
      "government.getByCountryId",
      cIds.map((countryId) => ({ countryId })),
      headers,
      { chunkSize: 40, concurrency: 4, timeoutMs: 12000 },
    ).catch(() => []);
    const map: Record<string, string> = {};
    for (let i = 0; i < cIds.length; i++) {
      const g = govResults[i] as AnyObj | null;
      const pid = g?.president ? String(g.president) : "";
      if (pid) map[pid] = cIds[i];
    }
    if (Object.keys(map).length > 0) {
      presMap = map;
      cacheSet(pCacheKey, map, 5 * 60 * 1000);
    }
  }

  const matchedCid = presMap?.[userId];
  if (matchedCid) {
    const c = byId.get(matchedCid);
    return {
      id: matchedCid,
      name: String(c?.name || "دولة في WarEra"),
      code: String(c?.code || "").toLowerCase(),
    };
  }
  return null;
}

export async function GET(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  const authorizedLeaders = await getLiveAuthorizedLeaders(upstreamHeaders(pickKey(req))).catch(() => [
    { id: null, username: "7ayawi", roleLabel: "المطور / الإدارة العليا" },
  ]);
  const codeConfigured = Boolean(
    (process.env.EDITOR_PASSCODE || "").trim() ||
      (process.env.MEDIA_ACCESS_CODE || "").trim() ||
      (process.env.ADMIN_PASSCODE || "").trim(),
  );

  if (!session) {
    return Response.json({ authenticated: false, session: null, authorizedLeaders, codeConfigured });
  }
  return Response.json({
    authenticated: true,
    codeConfigured,
    authorizedLeaders,
    session: {
      uid: session.uid,
      username: session.username,
      role: session.role,
      roleLabel: session.roleLabel,
      exp: session.exp,
    },
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  const accessCode = typeof body?.accessCode === "string" ? body.accessCode.trim() : "";
  const publisherNameInput = typeof body?.publisherName === "string" ? body.publisherName.trim().slice(0, 48) : "";

  let claims: { uid: string; username: string; role: string; roleLabel: string } | null = null;

  if (accessCode) {
    const expectedEditor = (process.env.EDITOR_PASSCODE || "").trim();
    const expectedMedia = (process.env.MEDIA_ACCESS_CODE || "").trim();
    const expectedAdmin = (process.env.ADMIN_PASSCODE || "").trim();
    const okEditor = expectedEditor && safeEqual(accessCode, expectedEditor);
    const okMedia = expectedMedia && safeEqual(accessCode, expectedMedia);
    const okAdmin = expectedAdmin && safeEqual(accessCode, expectedAdmin);
    if (!expectedEditor && !expectedMedia && !expectedAdmin) {
      return Response.json(
        { error: "لم يتم إعداد رمز الوصول (EDITOR_PASSCODE أو ADMIN_PASSCODE) في متغيرات الخادم بعد." },
        { status: 403 },
      );
    }
    if (!okEditor && !okMedia && !okAdmin) {
      return Response.json({ error: "رمز الوصول غير صحيح." }, { status: 401 });
    }
    const cleanName = publisherNameInput || (okAdmin ? "7ayawi" : "وزارة الإعلام");
    claims = {
      uid: `code:${cleanName.toLowerCase()}`,
      username: cleanName,
      role: okAdmin ? "admin" : "media",
      roleLabel: okAdmin ? "المطور / الإدارة العليا" : okEditor ? "محرر الموجز / الإعلام" : "وزارة الإعلام",
    };
  } else if (apiKey) {
    // Verify identity live via WarEra user.getMe — NEVER store or log apiKey!
    const meResp = await trpcGet("user.getMe", undefined, upstreamHeaders(apiKey));
    const me = meResp.data;
    if (!meResp.ok || !me?._id) {
      return Response.json(
        {
          error:
            meResp.status === 401
              ? "مفتاح WARERA_API_KEY غير صالح أو منتهي الصلاحية."
              : meResp.status === 403
                ? "WarEra تمنع كشف هوية صاحب مفتاح API مباشرة (403) — استخدم رمز الإعلام (EDITOR_PASSCODE) أو رمز المطور مع كتابة اسمك."
                : "تعذّر التحقق من مفتاح WarEra حالياً.",
        },
        { status: 401 },
      );
    }

    const meId = String(me._id);
    const meName = String(me.username || "").trim();
    if (meName.toLowerCase() === "7ayawi") {
      claims = {
        uid: meId,
        username: meName,
        role: "admin",
        roleLabel: "المطور / الإدارة العليا",
      };
    } else {
      const readHeaders = upstreamHeaders(pickKey(req) || apiKey);
      let gov = cacheGet<AnyObj>("meta:iraq:gov");
      if (!gov) {
        const govResp = await trpcGet("government.getByCountryId", { countryId: IRAQ_ID }, readHeaders);
        if (govResp.ok && govResp.data) {
          gov = govResp.data;
          cacheSet("meta:iraq:gov", gov, 2 * 60 * 1000);
        }
      }

      let role = "";
      let roleLabel = "";
      if (gov?.president && String(gov.president) === meId) {
        role = "president";
        roleLabel = "رئيس الجمهورية العراقية";
      } else if (gov?.vicePresident && String(gov.vicePresident) === meId) {
        role = "vicePresident";
        roleLabel = "نائب الرئيس العراقي";
      } else if (Array.isArray(gov?.ministers)) {
        const hit = gov.ministers.find((m: AnyObj) => String(m?.user || "") === meId && isMediaMinister(m));
        if (hit) {
          role = "minOfMedia";
          roleLabel = String(hit.customTitle || MINISTER_LABELS.minOfMedia);
        }
      }

      // Check if user is sitting President of ANY country in WarEra
      if (!role) {
        const pres = await findPresidencyCountry(
          meId,
          me?.country ? String(me.country) : undefined,
          readHeaders,
        ).catch(() => null);
        if (pres) {
          role = "president";
          roleLabel = `رئيس ${pres.name}`;
        }
      }

      if (!role) {
        return Response.json(
          {
            error: `تم التحقق من حساب (${meName || "لاعب"}) لكن الصلاحية محصورة بـ 7ayawi، رئيس العراق، نائب الرئيس، وزير الإعلام، أو رئيس أي دولة في WarEra.`,
          },
          { status: 403 },
        );
      }

      claims = {
        uid: meId,
        username: meName || roleLabel,
        role,
        roleLabel,
      };
    }
  } else {
    return Response.json({ error: "أدخل رمز الوصول أو مفتاح WARERA_API_KEY." }, { status: 400 });
  }

  const token = signLeaderToken(claims);
  return new Response(JSON.stringify({ authenticated: true, token, session: claims }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": buildCookieHeader(token, req, false),
    },
  });
}

export async function DELETE(req: NextRequest) {
  return new Response(JSON.stringify({ authenticated: false }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": buildCookieHeader("", req, true),
    },
  });
}
