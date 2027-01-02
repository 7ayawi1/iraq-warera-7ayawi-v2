import { NextRequest } from "next/server";
import { extractLeaderToken, fetchWithTimeout, verifyLeaderToken } from "@/lib/warera";

export const dynamic = "force-dynamic";

const MAX_BASE64_LEN = 3_600_000; // ~2.6MB binary max

function isSameOriginIfCookie(req: NextRequest): boolean {
  if (req.headers.get("authorization")?.toLowerCase().startsWith("bearer ")) return true;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const session = verifyLeaderToken(extractLeaderToken(req));
  if (!session) {
    return Response.json({ error: "غير مصرّح لك برفع الصور. سجّل دخولك بصلاحية الإعلام أو الرئاسة أولاً." }, { status: 401 });
  }
  if (!isSameOriginIfCookie(req)) {
    return Response.json({ error: "طلب غير مطابق للمصدر." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const key = (process.env.IMGBB_KEY || process.env.IMGBB_API_KEY || String(body?.apiKey || "")).trim();
  if (!key) {
    return Response.json(
      { error: "مفتاح IMGBB_KEY غير مضبوط. يمكنك إدخال مفتاح imgbb المجاني الخاص بك في الاستوديو أو في متغيرات الخادم." },
      { status: 503 },
    );
  }
  const rawImage = typeof body?.imageBase64 === "string" ? body.imageBase64.trim() : "";
  const rawName = typeof body?.name === "string" ? body.name.trim() : "mojaz-iraq";
  const safeName = rawName.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "mojaz-iraq";

  if (!rawImage) {
    return Response.json({ error: "بيانات الصورة مفقودة." }, { status: 400 });
  }

  // Strip optional data URL prefix after validating allowed raster image types
  const dataPrefixMatch = rawImage.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,/i);
  const pureBase64 = dataPrefixMatch ? rawImage.slice(dataPrefixMatch[0].length) : rawImage;

  if (!pureBase64 || pureBase64.length > MAX_BASE64_LEN || !/^[A-Za-z0-9+/=]+$/.test(pureBase64)) {
    return Response.json({ error: "صيغة أو حجم الصورة غير مدعوم (الحد الأقصى 2.5MB)." }, { status: 400 });
  }

  try {
    const form = new URLSearchParams();
    form.set("key", key);
    form.set("image", pureBase64);
    form.set("name", safeName);

    const up = await fetchWithTimeout(
      "https://api.imgbb.com/1/upload",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      },
      25000,
    );

    const json = await up.json().catch(() => null);
    if (!up.ok || !json?.success || !json?.data?.url) {
      return Response.json(
        { error: "تعذر رفع الصورة إلى imgbb. تحقق من صلاحية IMGBB_KEY أو حاول مجدداً." },
        { status: 502 },
      );
    }

    const url = String(json.data.url);
    if (!url.startsWith("https://")) {
      return Response.json({ error: "رابط الصورة المرتجع غير صالح." }, { status: 502 });
    }

    return Response.json({
      ok: true,
      url,
      displayUrl: String(json.data.display_url || url),
      size: Number(json.data.size || 0),
    });
  } catch {
    return Response.json({ error: "انقطع الاتصال بخدمة imgbb أثناء الرفع." }, { status: 502 });
  }
}
