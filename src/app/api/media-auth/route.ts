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
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";
import { IRAQ_ID, fetchLiteUsersBatched } from "@/lib/mu-allocator";

export const dynamic = "force-dynamic";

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

async function trpcGet(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  try {
    const res = await fetchWithTimeout(url, { headers }, 10000);
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const json = await res.json().catch(() => ({}));
    return { ok: true, status: res.status, data: json?.result?.data ?? null };
  } catch {
    return { ok: false, status: 502, data: null };
  }
}

async function getLiveAuthorizedLeaders(headers: Record<string, string>) {
  const ck = "media:authorized:leaders:v2";
  const cached = cacheGet<Array<{ id: string | null; username: string; roleLabel: string }>>(ck);
  if (cached) return cached;

  let gov = cacheGet<Record<string, any>>("meta:iraq:gov");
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
    const ids = [
      gov.president,
      gov.vicePresident,
      ...(Array.isArray(gov.ministers) ? gov.ministers.map((m: any) => m?.user) : []),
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

    pushLeader(gov.president, "رئيس الجمهورية");
    pushLeader(gov.vicePresident, "نائب الرئيس");
    if (Array.isArray(gov.ministers)) {
      for (const m of gov.ministers) {
        const label = m?.customTitle || MINISTER_LABELS[String(m?.title || "")] || "وزير";
        pushLeader(m?.user, String(label));
      }
    }
  }

  if (list.length > 1) cacheSet(ck, list, 3 * 60 * 1000);
  return list;
}

export async function GET(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  const authorizedLeaders = await getLiveAuthorizedLeaders(upstreamHeaders(pickKey(req))).catch(() => [
    { id: null, username: "7ayawi", roleLabel: "المطور / الإدارة العليا" },
  ]);
  const codeConfigured = Boolean((process.env.MEDIA_ACCESS_CODE || "").trim() || (process.env.ADMIN_PASSCODE || "").trim());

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
    const expectedMedia = (process.env.MEDIA_ACCESS_CODE || "").trim();
    const expectedAdmin = (process.env.ADMIN_PASSCODE || "").trim();
    const okMedia = expectedMedia && safeEqual(accessCode, expectedMedia);
    const okAdmin = expectedAdmin && safeEqual(accessCode, expectedAdmin);
    if (!expectedMedia && !expectedAdmin) {
      return Response.json(
        { error: "لم يتم إعداد رمز الوصول (MEDIA_ACCESS_CODE أو ADMIN_PASSCODE) في متغيرات Vercel بعد." },
        { status: 403 },
      );
    }
    if (!okMedia && !okAdmin) {
      return Response.json({ error: "رمز الوصول غير صحيح." }, { status: 401 });
    }
    const cleanName = publisherNameInput || (okAdmin ? "7ayawi" : "وزارة الإعلام");
    claims = {
      uid: `code:${cleanName.toLowerCase()}`,
      username: cleanName,
      role: okAdmin ? "admin" : "media",
      roleLabel: okAdmin ? "7ayawi" : "مصرّح له",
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
                ? "WarEra تمنع كشف هوية صاحب مفتاح API مباشرة (403) — استخدم رمز الوصول السري مع اختيار/كتابة اسمك (7ayawi، الرئيس، النائب، أو وزير)."
                : "تعذّر التحقق من مفتاح WarEra حالياً.",
        },
        { status: 401 },
      );
    }

    const meName = String(me.username || "").trim();
    if (meName.toLowerCase() === "7ayawi") {
      claims = {
        uid: String(me._id),
        username: meName,
        role: "admin",
        roleLabel: "7ayawi",
      };
    } else {
      let gov = cacheGet<Record<string, any>>("meta:iraq:gov");
      if (!gov) {
        const govResp = await trpcGet("government.getByCountryId", { countryId: IRAQ_ID }, upstreamHeaders(apiKey));
        if (govResp.ok && govResp.data) {
          gov = govResp.data;
          cacheSet("meta:iraq:gov", gov, 2 * 60 * 1000);
        }
      }
      if (!gov) {
        return Response.json({ error: "تعذّر التحقق من تشكيل حكومة العراق حالياً." }, { status: 502 });
      }

      let role = "";
      let roleLabel = "";
      if (gov.president && gov.president === me._id) {
        role = "president";
        roleLabel = "رئيس الجمهورية";
      } else if (gov.vicePresident && gov.vicePresident === me._id) {
        role = "vicePresident";
        roleLabel = "نائب الرئيس";
      } else if (Array.isArray(gov.ministers)) {
        const hit = gov.ministers.find((m: any) => m?.user === me._id);
        if (hit) {
          role = String(hit.title || "minister");
          roleLabel = String(hit.customTitle || MINISTER_LABELS[role] || "وزير");
        }
      }

      if (!role) {
        return Response.json(
          { error: `تم التحقق من حساب (${meName || "لاعب"}) لكنه ليس 7ayawi أو الرئيس أو النائب أو وزيراً في الحكومة الحالية.` },
          { status: 403 },
        );
      }

      claims = {
        uid: String(me._id),
        username: meName || "مسؤول عراقي",
        role,
        roleLabel,
      };
    }
  } else {
    return Response.json({ error: "أدخل رمز الوصول أو مفتاح WARERA_API_KEY." }, { status: 400 });
  }

  const token = signLeaderToken(claims);
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const secureFlag = proto === "https" ? "; Secure" : "";
  return new Response(JSON.stringify({ authenticated: true, token, session: claims }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `${LEADER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secureFlag}`,
    },
  });
}

export async function DELETE(req: NextRequest) {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const secureFlag = proto === "https" ? "; Secure" : "";
  return new Response(JSON.stringify({ authenticated: false }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `${LEADER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
    },
  });
}
