import { NextRequest } from "next/server";
import {
  extractLeaderToken,
  pickKey,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";
import { resolveManagedCountry } from "@/lib/countries";
import {
  getDiscordConfigState,
  sendDiscordWebhookPayload,
  syncAndLoadImmigration,
} from "@/lib/alerts-and-metrics";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AnyObj = Record<string, any>;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const force = sp.get("refresh") === "1";
  const headers = upstreamHeaders(pickKey(req));

  try {
    const data = await syncAndLoadImmigration(headers, force, target.id);
    return Response.json(
      { ...data, ok: true, countryCode: target.code, countryNameAr: target.nameAr },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return Response.json(
      {
        error: `تعذّر جلب حركة المواطنين والتجنيد لـ ${target.nameAr}`,
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 502 },
    );
  }
}

export async function POST(req: NextRequest) {
  const leader = verifyLeaderToken(extractLeaderToken(req));
  if (!leader) {
    return Response.json(
      { error: "إرسال تنبيهات ديسكورد يتطلب تسجيل دخول القيادة أو وزارة الإعلام." },
      { status: 401 },
    );
  }

  let body: AnyObj = {};
  try {
    body = await req.json();
  } catch {}
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(body?.country || body?.countryId || sp.get("country") || sp.get("countryId"));

  const headers = upstreamHeaders(pickKey(req));
  try {
    const [cfg, imm] = await Promise.all([
      getDiscordConfigState(target.id),
      syncAndLoadImmigration(headers, false, target.id),
    ]);

    if (!cfg.effectiveWebhook) {
      return Response.json(
        {
          error: "لم يتم ربط Discord Webhook بعد. افتح إعدادات إشعارات ديسكورد وأضف رابط الـ Webhook أولاً.",
        },
        { status: 400 },
      );
    }

    const joinedLines =
      (imm.joined || [])
        .slice(0, 8)
        .map(
          (j: AnyObj) =>
            `• **${j.username}** (Lv.${j.level}) — ${j.movementKind}${j.muName ? ` · [${j.muName}]` : " · *(بدون MU)*"}`,
        )
        .join("\n") || "لا يوجد منضمون جدد مرصودون حالياً.";

    const departedLines =
      (imm.departed || [])
        .slice(0, 8)
        .map(
          (d: AnyObj) =>
            `• **${d.username}** (Lv.${d.level}) ⬅️ **${d.newCountryName}**`,
        )
        .join("\n") || "لا توجد حالات مغادرة مرصودة.";

    const sendRes = await sendDiscordWebhookPayload(cfg.effectiveWebhook, {
      username: `رصد التحركات والتجنيد — ${target.nameAr}`,
      embeds: [
        {
          title: `✈️ نشرة التحركات والتجنيد — ${target.nameAr} (WarEra)`,
          color: 0x38bdf8,
          description: `بواسطة القيادة (**${leader.username || leader.roleLabel || "Leader"}**) · ${target.shortRole}`,
          fields: [
            {
              name: "📊 الملخص السريع",
              value: `مواطنو ${target.nameAr}: **${imm.summary.totalIraqCitizens}** | منضمون 24س: **+${imm.summary.joined24h}** | منضمون 7ي: **+${imm.summary.joined7d}** | مغادرون: **-${imm.summary.departedTotal}** | بدون MU: **${imm.summary.unrecruitedArrivals}**`,
              inline: false,
            },
            {
              name: `🟢 المنضمون الجدد والمهاجرون إلى ${target.nameAr}`,
              value: joinedLines,
              inline: false,
            },
            {
              name: "🔴 المغادرون ودولهم الجديدة",
              value: departedLines,
              inline: false,
            },
          ],
          footer: { text: `موقع العراق (7ayawi) · ${target.shortRole}` },
          timestamp: new Date().toISOString(),
        },
      ],
    });

    if (!sendRes.ok) {
      return Response.json(
        { error: sendRes.error || "تعذّر إرسال نشرة التحركات إلى ديسكورد." },
        { status: 502 },
      );
    }

    return Response.json({
      ok: true,
      message: `تم إرسال تقرير التحركات لـ ${target.nameAr} إلى قناة ديسكورد بنجاح ✓`,
    });
  } catch (e) {
    return Response.json(
      {
        error: "حدث خطأ أثناء إرسال تقرير التحركات",
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 500 },
    );
  }
}
