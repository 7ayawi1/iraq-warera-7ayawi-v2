import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import {
  cacheGet,
  cacheSet,
  extractLeaderToken,
  pickKey,
  safeEqual,
  upstreamHeaders,
  verifyLeaderToken,
} from "@/lib/warera";
import { resolveManagedCountry } from "@/lib/countries";
import {
  DEFAULT_THRESHOLDS,
  DiscordAlertThresholds,
  ensureAlertAndMetricsTables,
  evaluateAndDispatchAlerts,
  gatherLiveIraqAlertSnapshot,
  getDiscordConfigState,
  maskWebhookUrl,
  sendDiscordWebhookPayload,
  validateDiscordWebhookUrl,
} from "@/lib/alerts-and-metrics";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AnyObj = Record<string, any>;

function sanitizeThresholds(raw: AnyObj | undefined, base: DiscordAlertThresholds): DiscordAlertThresholds {
  if (!raw || typeof raw !== "object") return base;
  const clamp = (v: unknown, min: number, max: number, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fb;
  };
  return {
    minPillCoveragePct: Math.round(clamp(raw.minPillCoveragePct, 1, 100, base.minPillCoveragePct)),
    minOilDays: Math.round(clamp(raw.minOilDays, 0.5, 30, base.minOilDays) * 10) / 10,
    notifyLowPills: raw.notifyLowPills === undefined ? base.notifyLowPills : Boolean(raw.notifyLowPills),
    notifyNewBattles: raw.notifyNewBattles === undefined ? base.notifyNewBattles : Boolean(raw.notifyNewBattles),
    notifyLowOil: raw.notifyLowOil === undefined ? base.notifyLowOil : Boolean(raw.notifyLowOil),
    notifyImmigration: raw.notifyImmigration === undefined ? base.notifyImmigration : Boolean(raw.notifyImmigration),
    dailyBriefing: raw.dailyBriefing === undefined ? base.dailyBriefing : Boolean(raw.dailyBriefing),
  };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(sp.get("country") || sp.get("countryId"));
  const headers = upstreamHeaders(pickKey(req));
  try {
    const [cfg, snap] = await Promise.all([
      getDiscordConfigState(target.id),
      gatherLiveIraqAlertSnapshot(headers, false, target.id).catch(() => null),
    ]);

    const mp = snap?.metricPoint;
    const t = cfg.settings;
    const pillsPct = Number(mp?.pillsCoveragePct ?? 0);
    const oilDays = snap?.oilDaysRemaining ?? null;
    const battles = snap?.activeIraqBattles || [];

    return Response.json(
      {
        ok: true,
        countryId: target.id,
        countryCode: target.code,
        countryNameAr: target.nameAr,
        webhookConfigured: cfg.webhookConfigured,
        webhookSource: cfg.webhookSource,
        webhookMasked: cfg.webhookMasked,
        settings: cfg.settings,
        sentLog: cfg.sentLog,
        dbOffline: !hasDatabase,
        liveStatus: {
          pillsCoveragePct: pillsPct,
          minPillCoveragePct: t.minPillCoveragePct,
          lowPillsTriggered: Boolean(mp && mp.totalPlayers > 0 && pillsPct < t.minPillCoveragePct),
          oilStock: snap?.oilStock ?? 0,
          oilPerDay: snap?.oilMetrics?.oilPerDay ?? 0,
          oilDaysRemaining: oilDays,
          minOilDays: t.minOilDays,
          lowOilTriggered: oilDays !== null && oilDays < t.minOilDays,
          activeBattlesCount: battles.length,
          activeBattles: battles,
          fetchedAt: snap?.fetchedAt || new Date().toISOString(),
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return Response.json(
      {
        error: "تعذّر تحميل إعدادات تنبيهات ديسكورد",
        details: e instanceof Error ? e.message : String(e),
      },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  const leader = verifyLeaderToken(extractLeaderToken(req));
  if (!leader) {
    return Response.json(
      { error: "تعديل إعدادات Discord Webhook مخصّص للقيادة ووزارة الإعلام فقط." },
      { status: 401 },
    );
  }

  let body: AnyObj;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "صيغة JSON غير صالحة" }, { status: 400 });
  }

  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(body?.country || body?.countryId || sp.get("country") || sp.get("countryId"));

  const cur = await getDiscordConfigState(target.id);
  const nextSettings = sanitizeThresholds(body?.settings, cur.settings || DEFAULT_THRESHOLDS);

  let nextDbWebhook: string | undefined = undefined;
  if (body?.clearWebhook === true) {
    nextDbWebhook = "";
  } else if (typeof body?.webhookUrl === "string") {
    const trimmed = body.webhookUrl.trim();
    if (trimmed) {
      const validated = validateDiscordWebhookUrl(trimmed);
      if (!validated) {
        return Response.json(
          {
            error:
              "رابط Discord Webhook غير صالح. استخدم رابطاً يبدأ بـ https://discord.com/api/webhooks/... ولا تدخل أي توكن شخصي أو إيميل.",
          },
          { status: 400 },
        );
      }
      nextDbWebhook = validated;
    }
  }

  if (hasDatabase) {
    try {
      await ensureAlertAndMetricsTables();
      if (nextDbWebhook !== undefined) {
        await db.execute(sql`
          INSERT INTO discord_alert_state (country_id, webhook_url, settings, updated_at)
          VALUES (${target.id}, ${nextDbWebhook || null}, ${JSON.stringify(nextSettings)}::jsonb, NOW())
          ON CONFLICT (country_id) DO UPDATE SET
            webhook_url = EXCLUDED.webhook_url,
            settings = EXCLUDED.settings,
            updated_at = NOW()
        `);
      } else {
        await db.execute(sql`
          INSERT INTO discord_alert_state (country_id, settings, updated_at)
          VALUES (${target.id}, ${JSON.stringify(nextSettings)}::jsonb, NOW())
          ON CONFLICT (country_id) DO UPDATE SET
            settings = EXCLUDED.settings,
            updated_at = NOW()
        `);
      }
    } catch (e) {
      return Response.json(
        { error: "تعذّر حفظ الإعدادات في قاعدة البيانات", details: e instanceof Error ? e.message : String(e) },
        { status: 500 },
      );
    }
  } else {
    const memCfg = cacheGet<AnyObj>(`discord:cfg:${target.id}`) || {};
    cacheSet(
      `discord:cfg:${target.id}`,
      {
        ...memCfg,
        webhookUrl: nextDbWebhook !== undefined ? nextDbWebhook : (memCfg.webhookUrl || ""),
        settings: nextSettings,
      },
      24 * 60 * 60 * 1000,
    );
  }

  const fresh = await getDiscordConfigState(target.id);
  return Response.json({
    ok: true,
    countryId: target.id,
    webhookConfigured: fresh.webhookConfigured,
    webhookSource: fresh.webhookSource,
    webhookMasked: fresh.webhookMasked,
    settings: fresh.settings,
    message: `تم حفظ إعدادات تنبيهات ديسكورد لـ ${target.nameAr} بنجاح ✓`,
  });
}

export async function POST(req: NextRequest) {
  let body: AnyObj = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const sp = req.nextUrl.searchParams;
  const target = resolveManagedCountry(body?.country || body?.countryId || sp.get("country") || sp.get("countryId"));

  const action = String(body?.action || "run");
  const leader = verifyLeaderToken(extractLeaderToken(req));
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const authHeader = (req.headers.get("authorization") || "").trim();
  const cronOk = Boolean(
    cronSecret && authHeader.startsWith("Bearer ") && safeEqual(authHeader.slice(7).trim(), cronSecret),
  );

  if (!leader && !(action === "run" && cronOk)) {
    return Response.json(
      { error: "تشغيل تنبيهات ديسكورد يتطلب تسجيل دخول القيادة أو رمز الكرون." },
      { status: 401 },
    );
  }

  const headers = upstreamHeaders(pickKey(req));

  if (action === "test") {
    const cfg = await getDiscordConfigState(target.id);
    let targetUrl = cfg.effectiveWebhook;
    if (typeof body?.webhookUrl === "string" && body.webhookUrl.trim()) {
      const validated = validateDiscordWebhookUrl(body.webhookUrl.trim());
      if (!validated) {
        return Response.json(
          { error: "رابط Discord Webhook المدخل غير صالح. تأكد من نسخه من إعدادات القناة -> Webhooks." },
          { status: 400 },
        );
      }
      targetUrl = validated;
    }
    if (!targetUrl) {
      return Response.json(
        { error: "لا يوجد رابط Webhook محفوظ أو مدخل للاختبار." },
        { status: 400 },
      );
    }

    const res = await sendDiscordWebhookPayload(targetUrl, {
      username: `غرفة عمليات ${target.nameAr} — WarEra`,
      embeds: [
        {
          title: `✅ تم ربط تنبيهات ${target.nameAr} مع ديسكورد بنجاح!`,
          color: 0x10b981,
          description: `رسالة اختبارية آمنة من لوحة القيادة (${leader?.username || "7ayawi"}).\nسيتم إرسال التنبيهات التلقائية لـ **${target.nameAr}** (${target.shortRole}) عند:\n• 💊 نزول تغطية الحبوب عن **${cfg.settings.minPillCoveragePct}%**\n• ⚔️ فتح معركة جديدة\n• 🛢️ هبوط مخزون النفط عن **${cfg.settings.minOilDays} أيام**\n• ✈️ رصد تحركات أو مغادرات مواطنين`,
          footer: { text: `الرابط المقنّع: ${maskWebhookUrl(targetUrl)} · موقع العراق (7ayawi)` },
          timestamp: new Date().toISOString(),
        },
      ],
    });

    if (!res.ok) {
      return Response.json({ error: res.error || "فشل إرسال رسالة الاختبار" }, { status: 502 });
    }
    return Response.json({ ok: true, message: `تم إرسال رسالة التجربة لـ ${target.nameAr} إلى ديسكورد بنجاح ✓` });
  }

  const forceSummary = Boolean(body?.forceSummary);
  const result = await evaluateAndDispatchAlerts({
    countryId: target.id,
    reqHeaders: headers,
    forceSummary,
    sendNewOnly: !forceSummary,
    includeImmigration: forceSummary,
    triggerSource: leader ? "leader_manual" : "cron_api",
  });
  return Response.json({ ok: true, ...result });
}
