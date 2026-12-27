import { NextRequest } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, pickKey, upstreamHeaders } from "@/lib/warera";

export const dynamic = "force-dynamic";
export const maxDuration = 55;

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

function stripHtml(html: string): string {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h1|h2|h3|h4|li|div|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function detectIsArabic(text: string): boolean {
  const sample = String(text || "").slice(0, 1200);
  const arCount = (sample.match(/[\u0600-\u06FF]/g) || []).length;
  const latCount = (sample.match(/[A-Za-z]/g) || []).length;
  return arCount >= latCount * 0.6 && arCount > 15;
}

async function fetchFullArticleById(articleId: string, headers: Record<string, string>) {
  const ck = `p4:article:${articleId}`;
  const hit = cacheGet<AnyObj>(ck);
  if (hit) return hit;

  const r = await fetchWithTimeout(
    `${WARERA_TRPC}/article.getArticleById?input=${encodeURIComponent(JSON.stringify({ articleId }))}`,
    { headers },
    15000,
  ).catch(() => null);
  if (!r?.ok) return null;
  const a = (await r.json().catch(() => null))?.result?.data;
  if (!a?._id) return null;
  const out = {
    id: String(a._id),
    title: String(a.title || "(بدون عنوان)").trim(),
    content: stripHtml(a.content || a.body || ""),
    language: String(a.language || "—"),
    category: String(a.category || "news"),
    createdAt: a.publishedAt || a.createdAt || null,
    likes: Number(a.stats?.likes ?? a.likes ?? 0),
    url: `https://app.warera.io/article/${encodeURIComponent(a._id)}`,
  };
  cacheSet(ck, out, 15 * 60 * 1000);
  return out;
}

async function fetchLiveMarketPrices(headers: Record<string, string>) {
  const ck = "ai:market:prices";
  const hit = cacheGet<Record<string, number>>(ck);
  if (hit) return hit;
  try {
    const r = await fetchWithTimeout(`${WARERA_TRPC}/itemTrading.getPrices?input=${encodeURIComponent("{}")}`, { headers }, 10000);
    if (!r.ok) return null;
    const raw = (await r.json().catch(() => null))?.result?.data;
    if (!raw || typeof raw !== "object") return null;
    const keep = [
      "grain", "fish", "livestock", "bread", "steak", "cookedFish",
      "iron", "wood", "limestone", "concrete", "steel", "lead",
      "petroleum", "oil", "paper", "coca", "cocain",
      "lightAmmo", "ammo", "heavyAmmo", "case1", "case2",
    ];
    const out: Record<string, number> = {};
    for (const k of keep) {
      if (raw[k] != null && Number.isFinite(Number(raw[k]))) {
        out[k] = Math.round(Number(raw[k]) * 1000) / 1000;
      }
    }
    if (Object.keys(out).length) cacheSet(ck, out, 5 * 60 * 1000);
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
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

interface GuideMeta {
  id: string;
  title: string;
  language: string;
  category: string;
  likes: number;
  url: string;
  preview: string;
  excerpt: string;
  createdAt: string | null;
}

/** Dynamically pulls top English & latest Arabic WarEra guides so the AI continuously learns real strategies & economics */
async function fetchArticleKnowledge(headers: Record<string, string>): Promise<{ guides: GuideMeta[]; lastLearnedAt: number }> {
  const ck = "ai:knowledge:guides:v1";
  const hit = cacheGet<{ guides: GuideMeta[]; lastLearnedAt: number }>(ck);
  if (hit) return hit;

  const parseItems = (json: AnyObj | null): GuideMeta[] => {
    const raw = json?.result?.data;
    const list: AnyObj[] = Array.isArray(raw) ? raw : raw?.items || [];
    return list
      .filter((a) => a && !a.isDeleted && a._id && a.title)
      .map((a) => {
        const plain = stripHtml(a.content || a.body || "");
        return {
          id: String(a._id),
          title: String(a.title).trim(),
          language: String(a.language || "en"),
          category: String(a.category || "guide"),
          likes: Number(a.stats?.likes ?? a.likes ?? 0),
          url: `https://app.warera.io/article/${encodeURIComponent(a._id)}`,
          preview: plain.slice(0, 220),
          excerpt: plain.slice(0, 1100),
          createdAt: a.publishedAt || a.createdAt || null,
        };
      });
  };

  try {
    const [enRes, arRes] = await Promise.all([
      fetchWithTimeout(
        `${WARERA_TRPC}/article.getArticlesPaginated?input=${encodeURIComponent(JSON.stringify({ limit: 10, type: "top", categories: ["guide"], languages: ["en"] }))}`,
        { headers },
        12000,
      ).catch(() => null),
      fetchWithTimeout(
        `${WARERA_TRPC}/article.getArticlesPaginated?input=${encodeURIComponent(JSON.stringify({ limit: 8, type: "last", categories: ["guide"], languages: ["ar"] }))}`,
        { headers },
        12000,
      ).catch(() => null),
    ]);

    const enGuides = enRes?.ok ? parseItems(await enRes.json().catch(() => null)) : [];
    const arGuides = arRes?.ok ? parseItems(await arRes.json().catch(() => null)) : [];

    // Deduplicate while keeping top English economic/progression guides + latest Arabic guides
    const seen = new Set<string>();
    const combined: GuideMeta[] = [];
    for (const g of [...enGuides, ...arGuides]) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      combined.push(g);
    }

    const result = { guides: combined, lastLearnedAt: Date.now() };
    if (combined.length) cacheSet(ck, result, 15 * 60 * 1000);
    return result;
  } catch {
    return { guides: [], lastLearnedAt: Date.now() };
  }
}

const SYSTEM_INSTRUCTION = `أنت «المستشار الاستراتيجي والاقتصادي الذكي لموقع العراق — WarEra (تطوير 7ayawi)».
دورك مساعدة رئيس جمهورية العراق والوزراء وقادة الوحدات العسكرية (MU) والمواطنين العراقيين في لعبة WarEra.

قواعدك:
1. أجب باللغة العربية الواضحة والعملية (بأسلوب احترافي قريب وودود، بلمسة عراقية خفيفة وطبيعية عند الحاجة).
2. اعتمد فقط على الأرقام والبيانات الحية المرفقة في «السياق الحي» وأسعار السوق والأدلة المرجعية من مقالات WarEra؛ إذا لم تتوفر معلومة دقيقة فقل بوضوح إنها غير متوفرة ولا تختلق أرقاماً.
3. استفد من «معرفة الأدلة والمقالات الحية (guideKnowledge)» عند تقديم النصائح الاقتصادية وتطوير الشركات وتوزيع العمال والعتاد ورفع المستوى؛ اذكر اسم الدليل أو المقال المرجعي ورابطه عند الاقتباس منه ليتمكن اللاعب من قراءته أو ترجمته.
4. عند طلب مقال أو كايد، ارشح للمستخدم أفضل دليل حقيقي من القائمة المرفقة وقدّم شرحاً عملياً منظماً له.
5. عند طلب إعلان أو أمر ديسكورد، صُغه بتنسيق Discord جاهز للنسخ (استخدم **للعناوين العريضة** والنقاط).
6. مجالاتك الأساسية: المعارك والبونتي واللوت، الاقتصاد (G/PP، أسعار السوق الحية، شركات المواطنين، الخزينة، النفط والورق)، التوسع الاستراتيجي، تطوير اللاعبين الجدد وتوزيعهم على الوحدات العسكرية، والسياسة الداخلية.`;

const TRANSLATE_SYSTEM_INSTRUCTION = `أنت «مترجم ومُحلّل مقالات وأدلة WarEra لموقع العراق (تطوير 7ayawi)».
مهمتك تحويل مقالات وأدلة لعبة WarEra إلى محتوى عربي/عراقي عملي ومفهوم 100% للاعبين العراقيين.

التعليمات الصارمة:
1. لا تختلق معلومات أو أرقام غير موجودة في النص الأصلي أو السياق الحي.
2. حافظ على مصطلحات اللعبة الدقيقة بين قوسين عند الحاجة (مثل G/PP, Production, Crit, Ammo, Buff, Company, Break Room, Automated Engine).
3. قسّم ردك بشكل واضح ومنظّم باستخدام **العناوين العريضة** والنقاط:
   - **العنوان بالعربي/العراقي**
   - **الملخص السريع (بسطرين أو ثلاثة)**
   - **الترجمة / الشرح التفصيلي المنظّم** (حافظ على المعادلات والنصائح والأرقام كما وردت)
   - **شلون تستفيد منها في العراق حالياً؟** (اربط النصيحة بأسعار السوق الحية أو وضع العراق المرفق إذا كان المقال اقتصادياً/استراتيجياً)
   - **نسخة مختصرة جاهزة للنشر في ديسكورد**`;

export async function GET(req: NextRequest) {
  const configured = Boolean((process.env.GEMINI_API_KEY || "").trim());
  const wantsGuides = req.nextUrl.searchParams.get("guides") === "1";
  const headers = upstreamHeaders(pickKey(req));
  const knowledge = await fetchArticleKnowledge(headers);
  const prices = cacheGet<Record<string, number>>("ai:market:prices");

  return Response.json({
    configured,
    model: MODEL,
    guidesCount: knowledge.guides.length,
    pricesLoaded: Boolean(prices),
    lastLearnedAt: knowledge.lastLearnedAt,
    ...(wantsGuides
      ? {
          guides: knowledge.guides.map((g) => ({
            id: g.id,
            title: g.title,
            language: g.language,
            category: g.category,
            likes: g.likes,
            url: g.url,
            preview: g.preview,
            createdAt: g.createdAt,
          })),
        }
      : {}),
  });
}

export async function POST(req: NextRequest) {
  const ai = createClient();
  if (!ai) {
    return Response.json(
      {
        error: "مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مضاف في إعدادات الخادم بعد. أضفه في Vercel (Environment Variables) لتفعيل المحادثة الحية وترجمة المقالات.",
        code: "MISSING_API_KEY",
      },
      { status: 503 },
    );
  }

  const body = await req.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action.trim() : "chat";
  const headers = upstreamHeaders(pickKey(req));

  /* ============ ACTION 1: TRANSLATE & IRAQI-IZE ARTICLE / GUIDE ============ */
  if (action === "translate_guide") {
    const rawArticleId = typeof body?.articleId === "string" ? body.articleId.trim() : "";
    const style = ["auto", "iraqi", "fusha", "summary"].includes(body?.style) ? String(body.style) : "auto";
    let title = typeof body?.title === "string" ? body.title.trim().slice(0, 200) : "";
    let sourceText = typeof body?.text === "string" ? body.text.trim().slice(0, 9500) : "";
    let articleUrl: string | null = null;
    let language = "";

    if (rawArticleId && /^[a-f0-9]{24}$/i.test(rawArticleId)) {
      const full = await fetchFullArticleById(rawArticleId, headers);
      if (full && full.content) {
        title = full.title;
        sourceText = full.content.slice(0, 9500);
        articleUrl = full.url;
        language = full.language;
      }
    }

    if (!sourceText || sourceText.length < 15) {
      return Response.json({ error: "لم يُعثر على نص كافٍ في المقال — الصق نص المقال أو اختر دليلاً آخر." }, { status: 400 });
    }

    const tCacheKey = rawArticleId ? `ai:tr:${rawArticleId}:${style}` : null;
    if (tCacheKey) {
      const cached = cacheGet<AnyObj>(tCacheKey);
      if (cached) return Response.json({ ...cached, cached: true });
    }

    const isArabic = language === "ar" || (language !== "en" && detectIsArabic(title + "\n" + sourceText));
    const [livePulse, livePrices] = await Promise.all([
      fetchQuickLivePulse(headers),
      fetchLiveMarketPrices(headers),
    ]);

    const styleNote =
      style === "iraqi"
        ? "اكتب الشرح كامل بلهجة عراقية بيضاء واضحة ومحبّبة وسهلة الفهم (يعرقه بالكامل)."
        : style === "fusha"
          ? "اكتب الترجمة والشرح بلغة عربية فصحى سلسة ومنظّمة جداً."
          : style === "summary"
            ? "ركّز على تلخيص أهم القواعد العملية بنقاط مركّزة ومختصرة بلهجة عربية قريبة مع لمسة عراقية."
            : isArabic
              ? "المقال مكتوب أصلاً بالعربية — أعد صياغته وشرحه بلهجة عراقية مفهومة وذكية (عرّقه)، مع استخراج أهم النصائح العملية وتنقيحه بنقاط واضحة."
              : "المقال مكتوب بلغة أجنبية (إنجليزية/أخرى) — ترجمه بدقة إلى العربية السلسة مع لمسة عراقية عملية وواضحة في النصائح، واشرح أي مصطلح تقني.";

    const prompt = [
      `الوضع المطلوب: ${styleNote}`,
      `لغة النص المكتشفة: ${isArabic ? "عربية (تعريق وشرح)" : `أجنبية (${language || "en"}) (ترجمة وتعريق)`}`,
      livePulse ? `نبض العراق الحي: خزينة $${livePulse.money}، تطوير ${livePulse.development}، نشطون ${livePulse.activePopulation}/${livePulse.population}.` : "",
      livePrices ? `أسعار السوق الحية (مختصر): ${JSON.stringify(livePrices)}` : "",
      title ? `عنوان المقال الأصلي: ${title}` : "",
      articleUrl ? `الرابط الأصلي: ${articleUrl}` : "",
      `\nنص المقال الكامل:\n${sourceText}`,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const interaction = await ai.interactions.create({
        model: MODEL,
        input: [{ type: "user_input", content: [{ type: "text", text: prompt }] }],
        system_instruction: TRANSLATE_SYSTEM_INSTRUCTION,
        generation_config: { thinking_level: "low" },
        store: false,
      });

      const reply = (interaction.output_text || "").trim();
      if (!reply) {
        return Response.json({ error: "لم يصل رد نصي من المترجم الذكي — حاول مرة أخرى." }, { status: 502 });
      }
      const result = {
        ok: true,
        action: "translate_guide",
        title: title || "مقال خارجي",
        url: articleUrl,
        detectedLanguage: isArabic ? "ar" : language || "en",
        operation: isArabic ? "iraqify" : "translate",
        style,
        reply,
        model: MODEL,
      };
      if (tCacheKey) cacheSet(tCacheKey, result, 15 * 60 * 1000);
      return Response.json(result);
    } catch (e: any) {
      return handleAiError(e);
    }
  }

  /* ============ ACTION 2: STANDARD AI CHAT (GROUNDED IN LIVE DATA + ARTICLES + PRICES) ============ */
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
  const [livePulse, livePrices, knowledge] = await Promise.all([
    fetchQuickLivePulse(headers),
    fetchLiveMarketPrices(headers),
    fetchArticleKnowledge(headers),
  ]);

  // Feed economic/progression guide titles + excerpts of the top 4 guides so the AI learns from WarEra articles
  const guideKnowledge = {
    totalLoaded: knowledge.guides.length,
    catalog: knowledge.guides.slice(0, 12).map((g) => ({
      title: g.title,
      lang: g.language,
      likes: g.likes,
      url: g.url,
    })),
    keyExcerpts: knowledge.guides.slice(0, 4).map((g) => ({
      title: g.title,
      lang: g.language,
      url: g.url,
      excerpt: g.excerpt.slice(0, 950),
    })),
  };

  const contextJson = JSON.stringify({
    livePulse,
    liveMarketPrices: livePrices,
    guideKnowledge,
    ...clientContext,
  }).slice(0, 13500);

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
        text: `السياق الحي الحالي للعراق وأسعار السوق ومعرفة المقالات/الأدلة من WarEra:\n${contextJson}\n\nسؤال المستخدم:\n${message}`,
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
      guidesLearned: knowledge.guides.length,
    });
  } catch (e: any) {
    return handleAiError(e);
  }
}

function handleAiError(e: any) {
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
