import { NextRequest } from "next/server";
import { safeEqual, signAdminToken } from "@/lib/warera";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const expected = process.env.ADMIN_PASSCODE || "";
  if (!expected) {
    return Response.json({ error: "لم يتم إعداد كلمة مرور المسؤول على الخادم" }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const passcode = typeof body?.passcode === "string" ? body.passcode : "";
  if (!passcode || !safeEqual(passcode, expected)) {
    return Response.json({ error: "كلمة المرور غير صحيحة" }, { status: 401 });
  }
  return Response.json({ adminToken: signAdminToken() });
}
