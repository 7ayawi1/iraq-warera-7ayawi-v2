import { NextRequest } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const IRAQ_ID = (process.env.IRAQ_COUNTRY_ID || "683ddd2c24b5a2e114af15c3").trim();
const MODEL = "gemini-helium";

type AnyObj = Record<string, any>;

function createClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

async function fetchQuickLivePulse(headers: Record<string, string>) {
  const ck = "ai:iraq:pulse";
  const hit = cacheGet<AnyObj>(ck);
  if (hit) return hit;

  try {
    const [cRes, bRes] = await Promise.all([
      fetchWithTimeout(`${WARERA_TRPC}/country.getAllCountries?input=${encodeURIComponent("{}")}`, { headers }, 10000).catch(() => null),
      fetchWithTimeout(`${WARERA_TRPC}/battle.getBattles?input=${encodeURIComponent(JSON.stringify({ isActive: true, limit: 50 }))}`, { headers }, 10000).catch(() => null),
    ]);
    const countries: AnyObj[] = cRes?.ok ? ((await cRes.json().catch(() => null))?.result?.data || []) : [];
    const iraq = countries.find((c) => c?._id === IRAQ_ID || c?.code === "iq");
    const battles: AnyObj[] = bRes?.ok ? ((await bRes.json().catch(() => null))?.result?.data?.items || []) : [];
    const iraqBattles = battles.filter((b) => b?.attacker?.country === IRAQ_ID || b?.defender?.country === IRAQ_ID);
    const pulse = iraq
      ? {
          country: iraq.name,
          money: Math.round(Number(iraq.money || 0)),
          population: Number(iraq.currentPopulation || 0),
          activePopulation: Number(iraq.rankings?.countryActivePopulation?.value || 0),
          development: Math.round(Number(iraq.currentDevelopment || 0)),
          taxes: iraq.taxes || {},
          activeBattlesTotal: battles.length,
          iraqActiveBattles: iraqBattles.length,
        }
      : null;
    if (pulse) cacheSet(ck, pulse, 2 * 60 * 1000);
    return pulse;
  } catch {
    return null;
  }
}

const SYSTEM_INSTRUCTION = `أنت «المستشار الاستراتيجي الذكي لموقع العراق — WarEra (تطوير 7ayawi)».
دورك مساعدة رئيس جمهورية العراق والوزراء وقادة الوحدات العسكرية (MU) والمواطنين العراقيين في لعبة WarEra.

قواعدك:
1. أجب باللغة العربية الواضحة والعملية (بأسلوب احترافي قريب وودود، ويمكنك إدخال لمسة عراقية خفيفة ومناسبة عند الحاجة دون مبالغة).
2. اعتمد فقط على الأرقام والبيانات الحية المرفقة في «السياق الحي»؛ إذا لم تتوفر معلومة دقيقة فقل بوضوح إنها غير متوفرة في البيانات الحالية ولا تختلق أرقاماً.
3. قدّم إجابات مختصرة ومنظّمة بنقاط واضحة، وأعطِ خطوات عملية قابلة للتنفيذ فوراً.
4. عند طلب إعلان أو أمر ديسكورد، صُغه بتنسيق Discord جاهز للنسخ (استخدم **للعناوين العريضة** والنقاط).
5. مجالاتك الأساسية:
   - إدارة المعارك والجبهات (البونتي، اللوت، الحبوب Buff/Debuff).
   - الاقتصاد (استهلاك النفط والورق، ربحية المنتجات G/PP، شركات المواطنين، الخزينة).
   - التوسع الاستراتيجي (الموارد الاستراتيجية، المخابئ، دول الهدنة NAP، تحالف P.A.S.T.A.).
   - تطوير اللاعبين الجدد وتوزيع المهارات والتجنيد في الوحدات.
   - الأخبار والسياسة الداخلية.`;

export async function GET() {
  const configured = Boolean((process.env.GEMINI_API_KEY || "").trim());
  return Response.json({ configured, model: MODEL });
}

export async function POST(req: NextRequest) {
  const ai = createClient();
  if (!ai) {
    return Response.json(
      {
        error: "مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مضاف في إعدادات الخادم بعد. أضفه في Vercel (Environment Variables) أو في Settings > Secrets لتفعيل المحادثة الحية.",
        code: "MISSING_API_KEY",
      },
      { status: 503 },
    );
  }

  const body = await req.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 2000) : "";
  if (!message) {
    return Response.json({ error: "يرجى كتابة سؤالك أولاً." }, { status: 400 });
  }

  const rawHistory: unknown[] = Array.isArray(body?.history) ? body.history : [];
  const history = rawHistory
    .filter((h: any) => h && (h.role === "user" || h.role === "assistant") && typeof h.text === "string" && h.text.trim())
    .slice(-8)
    .map((h: any) => ({
      role: h.role as "user" | "assistant",
      text: String(h.text).trim().slice(0, 1500),
    }));

  const clientContext = body?.context && typeof body.context === "object" ? body.context : {};
  const livePulse = await fetchQuickLivePulse(upstreamHeaders(pickKey(req)));

  const contextJson = JSON.stringify({
    livePulse,
    ...clientContext,
  }).slice(0, 9000);

  const inputSteps: Array<
    | { type: "user_input"; content: Array<{ type: "text"; text: string }> }
    | { type: "model_output"; content: Array<{ type: "text"; text: string }> }
  > = [];

  for (const turn of history) {
    if (turn.role === "user") {
      inputSteps.push({ type: "user_input", content: [{ type: "text", text: turn.text }] });
    } else {
      inputSteps.push({ type: "model_output", content: [{ type: "text", text: turn.text }] });
    }
  }

  inputSteps.push({
    type: "user_input",
    content: [
      {
        type: "text",
        text: `السياق الحي الحالي للعراق في WarEra:\n${contextJson}\n\nسؤال المستخدم:\n${message}`,
      },
    ],
  });

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      input: inputSteps,
      system_instruction: SYSTEM_INSTRUCTION,
      generation_config: {
        thinking_level: "low",
      },
      store: false,
    });

    const reply = (interaction.output_text || "").trim();
    if (!reply) {
      return Response.json(
        { error: "لم يصل رد نصي من المساعد الذكي — حاول صياغة السؤال بشكل أوضح." },
        { status: 502 },
      );
    }

    return Response.json({
      ok: true,
      reply,
      model: MODEL,
    });
  } catch (e: any) {
    const status = Number(e?.status || e?.statusCode || 502);
    const msg = String(e?.message || e || "Unknown error");
    if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
      return Response.json(
        {
          error: "تعذّر التحقق من مفتاح GEMINI_API_KEY — تأكد من صحته في Settings > Secrets أو Vercel Environment Variables.",
          code: "INVALID_KEY",
        },
        { status: 403 },
      );
    }
    if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      return Response.json(
        {
          error: "تم بلوغ حد الاستخدام المؤقت (429) لخدمة الذكاء الاصطناعي — حاول بعد لحظات.",
          code: "RATE_LIMIT",
        },
        { status: 429 },
      );
    }
    return Response.json(
      {
        error: "تعذّر الاتصال بخدمة الذكاء الاصطناعي حالياً.",
        details: msg.slice(0, 240),
      },
      { status: 502 },
    );
  }
}
