import { NextRequest } from "next/server";
import {
  LEADER_COOKIE,
  WARERA_TRPC,
  cacheGet,
  cacheSet,
  extractLeaderToken,
  fetchWithTimeout,
  safeEqual,
  signLeaderToken,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";

export const dynamic = "force-dynamic";

const IRAQ_ID = "683ddd2c24b5a2e114af15c3";

const MINISTER_LABELS: Record<string, string> = {
  minOfDefense: "وزير الدفاع",
  minOfEconomy: "وزير الاقتصاد",
  minOfForeignAffairs: "وزير الخارجية",
  minOfEducation: "وزير التعليم",
  minOfInterior: "وزير الداخلية",
  minOfMedia: "وزير الإعلام",
  minOfFinance: "وزير المالية",
};

async function trpcGet(proc: string, inp: unknown, headers: Record<string, string>) {
  const url = `${WARERA_TRPC}/${proc}${inp !== undefined ? `?input=${encodeURIComponent(JSON.stringify(inp))}` : ""}`;
  try {
    const res = await fetchWithTimeout(url, { headers }, 12000);
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const json = await res.json().catch(() => ({}));
    return { ok: true, status: res.status, data: json?.result?.data ?? null };
  } catch {
    return { ok: false, status: 502, data: null };
  }
}

export async function GET(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) return Response.json({ authenticated: false, session: null });
  return Response.json({
    authenticated: true,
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

  let claims: { uid: string; username: string; role: string; roleLabel: string } | null = null;

  if (accessCode) {
    const expectedMedia = (process.env.MEDIA_ACCESS_CODE || "").trim();
    const expectedAdmin = (process.env.ADMIN_PASSCODE || "").trim();
    const okMedia = expectedMedia && safeEqual(accessCode, expectedMedia);
    const okAdmin = expectedAdmin && safeEqual(accessCode, expectedAdmin);
    if (!expectedMedia && !expectedAdmin) {
      return Response.json(
        { error: "لم يتم إعداد رمز وزارة الإعلام (MEDIA_ACCESS_CODE) على الخادم بعد — استخدم مفتاح WARERA_API_KEY الخاص بالرئيس أو النائب أو أحد الوزراء." },
        { status: 403 },
      );
    }
    if (!okMedia && !okAdmin) {
      return Response.json({ error: "رمز وزارة الإعلام غير صحيح." }, { status: 401 });
    }
    claims = {
      uid: "media-admin",
      username: okAdmin ? "الإدارة العليا (7ayawi)" : "وزارة الإعلام",
      role: okAdmin ? "admin" : "media",
      roleLabel: okAdmin ? "الإدارة العليا" : "وزارة الإعلام",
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
                ? "WarEra لا تسمح لمفاتيح API بكشف هوية صاحبها — استخدم رمز وزارة الإعلام بدلاً من ذلك."
                : "تعذّر التحقق من مفتاح WarEra حالياً.",
        },
        { status: 401 },
      );
    }

    // Check Iraq's live government (president, vicePresident, ministers)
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
      roleLabel = "رئيس جمهورية العراق";
    } else if (gov.vicePresident && gov.vicePresident === me._id) {
      role = "vicePresident";
      roleLabel = "نائب رئيس الجمهورية";
    } else if (Array.isArray(gov.ministers)) {
      const hit = gov.ministers.find((m: any) => m?.user === me._id);
      if (hit) {
        role = String(hit.title || "minister");
        roleLabel = MINISTER_LABELS[role] || "وزير في حكومة العراق";
      }
    }

    if (!role) {
      return Response.json(
        { error: `تم التحقق من حساب (${me.username || "لاعب"}) لكنه ليس رئيس العراق أو نائبه أو وزيراً في الحكومة الحالية.` },
        { status: 403 },
      );
    }

    claims = {
      uid: String(me._id),
      username: String(me.username || "مسؤول عراقي"),
      role,
      roleLabel,
    };
  } else {
    return Response.json({ error: "أدخل مفتاح WARERA_API_KEY أو رمز وزارة الإعلام." }, { status: 400 });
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
