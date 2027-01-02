import { NextRequest } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { extractLeaderToken, verifyLeaderToken } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 40;

const MODEL = "gemini-helium";

const TONE_PROMPTS: Record<string, string> = {
  natural: "نشرة لاعب طبيعية مباشرة وبسيطة، كأن لاعباً عراقياً يكتب ملخص اليوم لباقي اللاعبين دون مبالغة.",
  field: "تقرير ميداني مختصر، جمل قصيرة وحادة تركز على التوقيت والنتيجة فقط.",
  flash: "أخبار سريعة وعاجلة، إيجاز مباشر على شكل نقاط قصيرة دون حشو.",
  calm: "قراءة هادئة ومتزنة، مقارنة بالأرقام دون انفعال أو تهويل.",
  economy: "متابعة اقتصادية ومالية، تركيز واضح على الخزينة والدخل اليومي والتحويلات.",
  newspaper: "مقال جريدة خفيف ومرتب بأسلوب صحفي عراقي أنيق بدون عبارات آلية أو دراما مبالغ فيها.",
};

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
    return Response.json({ error: "يتطلب تسجيل دخول مخوّل من وزارة الإعلام أو الرئاسة." }, { status: 401 });
  }
  if (!isSameOriginIfCookie(req)) {
    return Response.json({ error: "طلب غير مطابق للمصدر." }, { status: 403 });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return Response.json(
      { error: "مفتاح GEMINI_API_KEY غير مضاف — يمكنك استخدام المسودة الجاهزة والتعديل اليدوي مباشرة." },
      { status: 503 },
    );
  }

  const body = await req.json().catch(() => null);
  const action = String(body?.action || "tone");
  const tone = String(body?.tone || "natural");
  const text = String(body?.text || "").trim().slice(0, 12000);
  const contextSummary = String(body?.contextSummary || "").trim().slice(0, 2500);

  if (!text) {
    return Response.json({ error: "النص فارغ." }, { status: 400 });
  }

  const toneDesc = TONE_PROMPTS[tone] || TONE_PROMPTS.natural;
  let instruction = "";
  if (action === "humanize") {
    instruction =
      "نقّح النص العربي التالي وأزل أي عبارات آلية أو حشو إنشائي. حافظ على جميع الأرقام والتواريخ والأسماء حرفياً كما هي دون اختراع أي رقم. اكتب فقرات عربية واضحة وطبيعية بدون رموز Markdown (# أو ** أو >).";
  } else if (action === "outro") {
    instruction =
      "اكتب خاتمة قصيرة (فقرة واحدة من 2 إلى 3 جمل) تناسب ختام عدد يومي من «موجز العراق» للعراق وتحالفه في لعبة WarEra، بروح هادئة ومتماسكة بدون مبالغة أو رموز Markdown. لا تضف أرقاماً جديدة.";
  } else {
    instruction = `أعد صياغة المقال العربي التالي بالنبرة المطلوبة: ${toneDesc}\nقواعد صارمة:\n- حافظ على جميع الأرقام والتواريخ وأسماء الدول والأقاليم حرفياً دون تغيير أو اختراع.\n- لا تستخدم أي رموز Markdown مثل # أو ** أو > أو ---.\n- اجعل كل فقرة مفصولة بسطر فارغ.`;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    const interaction = await ai.interactions.create({
      model: MODEL,
      input: [{ type: "user_input", content: [{ type: "text", text: `${contextSummary ? `ملخص الأرقام المرجعية (للدقة فقط):\n${contextSummary}\n\n` : ""}النص:\n${text}` }] }],
      system_instruction: instruction,
      generation_config: { thinking_level: "low" },
      store: false,
    });
    const out = String(interaction.output_text || "").trim();
    if (!out) {
      return Response.json({ error: "لم يصل نص من محرك الصياغة." }, { status: 502 });
    }
    return Response.json({ ok: true, text: out });
  } catch {
    return Response.json({ error: "تعذر الاتصال بمحرك الصياغة حالياً. استمر بالمسودة الجاهزة." }, { status: 502 });
  }
}
