import { NextRequest } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { WARERA_TRPC, cacheGet, cacheSet, fetchWithTimeout, pickKey, upstreamHeaders } from "@/lib/warera";
import { AI_KNOWLEDGE_BASE, buildQuickAnswer, matchKnowledge } from "@/lib/ai-knowledge";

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
    10000,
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

async function fetchLiveMarketPrices(headers: Record<string, string>, maxWaitMs = 3200) {
  const ck = "ai:market:prices";
  const staleCk = "ai:market:prices:stale";
  const hit = cacheGet<Record<string, number>>(ck);
  if (hit) return hit;
  const stale = cacheGet<Record<string, number>>(staleCk);

  const task = (async () => {
    try {
      const r = await fetchWithTimeout(`${WARERA_TRPC}/itemTrading.getPrices?input=${encodeURIComponent("{}")}`, { headers }, 8000);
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
      if (Object.keys(out).length) {
        cacheSet(ck, out, 5 * 60 * 1000);
        cacheSet(staleCk, out, 60 * 60 * 1000);
      }
      return Object.keys(out).length ? out : null;
    } catch {
      return null;
    }
  })();

  if (stale) {
    // Stale-while-revalidate: instant return, refresh in background!
    void task;
    return stale;
  }
  return Promise.race([task, new Promise<null>((res) => setTimeout(() => res(null), maxWaitMs))]);
}

async function fetchQuickLivePulse(headers: Record<string, string>, maxWaitMs = 3200) {
  const ck = "ai:iraq:pulse";
  const staleCk = "ai:iraq:pulse:stale";
  const hit = cacheGet<AnyObj>(ck);
  if (hit) return hit;
  const stale = cacheGet<AnyObj>(staleCk);

  const task = (async () => {
    try {
      const [cRes, bRes] = await Promise.all([
        fetchWithTimeout(`${WARERA_TRPC}/country.getAllCountries?input=${encodeURIComponent("{}")}`, { headers }, 8000).catch(() => null),
        fetchWithTimeout(`${WARERA_TRPC}/battle.getBattles?input=${encodeURIComponent(JSON.stringify({ isActive: true, limit: 50 }))}`, { headers }, 8000).catch(() => null),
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
      if (pulse) {
        cacheSet(ck, pulse, 2 * 60 * 1000);
        cacheSet(staleCk, pulse, 30 * 60 * 1000);
      }
      return pulse;
    } catch {
      return null;
    }
  })();

  if (stale) {
    void task;
    return stale;
  }
  return Promise.race([task, new Promise<null>((res) => setTimeout(() => res(null), maxWaitMs))]);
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

/** Dynamically pulls top English & latest Arabic WarEra guides (stale-while-revalidate so chat never stalls!) */
async function fetchArticleKnowledge(
  headers: Record<string, string>,
  opts: { allowWait?: boolean; maxWaitMs?: number } = {},
): Promise<{ guides: GuideMeta[]; lastLearnedAt: number }> {
  const ck = "ai:knowledge:guides:v1";
  const staleCk = "ai:knowledge:guides:v1:stale";
  const hit = cacheGet<{ guides: GuideMeta[]; lastLearnedAt: number }>(ck);
  if (hit) return hit;
  const stale = cacheGet<{ guides: GuideMeta[]; lastLearnedAt: number }>(staleCk);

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
          excerpt: plain.slice(0, 850),
          createdAt: a.publishedAt || a.createdAt || null,
        };
      });
  };

  const task = (async () => {
    try {
      const [enRes, arRes] = await Promise.all([
        fetchWithTimeout(
          `${WARERA_TRPC}/article.getArticlesPaginated?input=${encodeURIComponent(JSON.stringify({ limit: 10, type: "top", categories: ["guide"], languages: ["en"] }))}`,
          { headers },
          9000,
        ).catch(() => null),
        fetchWithTimeout(
          `${WARERA_TRPC}/article.getArticlesPaginated?input=${encodeURIComponent(JSON.stringify({ limit: 8, type: "last", categories: ["guide"], languages: ["ar"] }))}`,
          { headers },
          9000,
        ).catch(() => null),
      ]);

      const enGuides = enRes?.ok ? parseItems(await enRes.json().catch(() => null)) : [];
      const arGuides = arRes?.ok ? parseItems(await arRes.json().catch(() => null)) : [];

      const seen = new Set<string>();
      const combined: GuideMeta[] = [];
      for (const g of [...enGuides, ...arGuides]) {
        if (seen.has(g.id)) continue;
        seen.add(g.id);
        combined.push(g);
      }

      const result = { guides: combined, lastLearnedAt: Date.now() };
      if (combined.length) {
        cacheSet(ck, result, 20 * 60 * 1000);
        cacheSet(staleCk, result, 6 * 60 * 60 * 1000);
      }
      return result;
    } catch {
      return { guides: [], lastLearnedAt: Date.now() };
    }
  })();

  if (stale) {
    void task;
    return stale;
  }
  if (opts.allowWait === false) {
    void task;
    return { guides: [], lastLearnedAt: Date.now() };
  }
  return Promise.race([
    task,
    new Promise<{ guides: GuideMeta[]; lastLearnedAt: number }>((res) =>
      setTimeout(() => res({ guides: [], lastLearnedAt: Date.now() }), opts.maxWaitMs ?? 3000),
    ),
  ]);
}

const SYSTEM_INSTRUCTION = `أنت «المستشار الاستراتيجي والاقتصادي الذكي لموقع العراق — WarEra (تطوير 7ayawi)».
دورك مساعدة رئيس جمهورية العراق والوزراء وقادة الوحدات العسكرية (MU) والمواطنين العراقيين في لعبة WarEra.

قواعدك:
1. أجب باللغة العربية الواضحة والعملية وبإيجاز ذكي (بلمسة عراقية خفيفة وطبيعية عند الحاجة).
2. اعتمد فقط على الأرقام والبيانات الحية المرفقة وبنك المعلومات الداخلي والأدلة المرجعية؛ إذا لم تتوفر معلومة دقيقة فقل بوضوح إنها غير متوفرة ولا تختلق أرقاماً.
3. عند طلب مقال أو كايد، ارشح دليلاً حقيقياً من القائمة المرفقة وقدّم شرحاً عملياً منظماً.
4. عند طلب إعلان أو أمر ديسكورد، صُغه بتنسيق Discord جاهز للنسخ (**عناوين عريضة** ونقاط).`;

const TRANSLATE_SYSTEM_INSTRUCTION = `أنت «مترجم ومُحلّل مقالات وأدلة WarEra لموقع العراق (تطوير 7ayawi)».
مهمتك تحويل مقالات وأدلة لعبة WarEra إلى محتوى عربي/عراقي عملي ومفهوم 100% للاعبين العراقيين.

التعليمات الصارمة:
1. لا تختلق معلومات أو أرقام غير موجودة في النص الأصلي أو السياق الحي.
2. حافظ على مصطلحات اللعبة الدقيقة بين قوسين عند الحاجة (مثل G/PP, Production, Crit, Ammo, Buff, Company, Break Room, Automated Engine).
3. قسّم ردك بشكل واضح ومنظّم باستخدام **العناوين العريضة** والنقاط:
   - **العنوان بالعربي/العراقي**
   - **الملخص السريع (بسطرين أو ثلاثة)**
   - **الترجمة / الشرح التفصيلي المنظّم** (حافظ على المعادلات والنصائح والأرقام كما وردت)
   - **شلون تستفيد منها في العراق حالياً؟**
   - **نسخة مختصرة جاهزة للنشر في ديسكورد**`;

export async function GET(req: NextRequest) {
  const configured = Boolean((process.env.GEMINI_API_KEY || "").trim());
  const wantsGuides = req.nextUrl.searchParams.get("guides") === "1";
  const wantsKb = req.nextUrl.searchParams.get("kb") === "1";

  // Instant <5ms path for built-in Knowledge Bank
  if (wantsKb) {
    const pulse = cacheGet<AnyObj>("ai:iraq:pulse") || cacheGet<AnyObj>("ai:iraq:pulse:stale");
    const prices = cacheGet<Record<string, number>>("ai:market:prices") || cacheGet<Record<string, number>>("ai:market:prices:stale");
    const guidesHit = cacheGet<{ guides: GuideMeta[]; lastLearnedAt: number }>("ai:knowledge:guides:v1")
      || cacheGet<{ guides: GuideMeta[]; lastLearnedAt: number }>("ai:knowledge:guides:v1:stale");
    return Response.json({
      configured,
      model: MODEL,
      kbCount: AI_KNOWLEDGE_BASE.length,
      guidesCount: guidesHit?.guides.length || 0,
      pricesLoaded: Boolean(prices),
      livePulse: pulse || null,
      livePrices: prices || null,
      knowledgeBase: AI_KNOWLEDGE_BASE,
    });
  }

  const headers = upstreamHeaders(pickKey(req));
  const knowledge = await fetchArticleKnowledge(headers, { allowWait: wantsGuides, maxWaitMs: 6500 });
  const prices = cacheGet<Record<string, number>>("ai:market:prices") || cacheGet<Record<string, number>>("ai:market:prices:stale");

  return Response.json({
    configured,
    model: MODEL,
    kbCount: AI_KNOWLEDGE_BASE.length,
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
  const body = await req.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action.trim() : "chat";

  /* ============ ACTION 0: INSTANT LOCAL KNOWLEDGE BANK (<50ms, ZERO GEMINI CALL) ============ */
  if (action === "quick_answer") {
    const query = typeof body?.message === "string" ? body.message.trim().slice(0, 600) : "";
    const pulse = cacheGet<AnyObj>("ai:iraq:pulse") || cacheGet<AnyObj>("ai:iraq:pulse:stale");
    const prices = cacheGet<Record<string, number>>("ai:market:prices") || cacheGet<Record<string, number>>("ai:market:prices:stale");
    const qa = buildQuickAnswer(query, pulse, prices);
    return Response.json({
      ok: true,
      instant: true,
      matched: qa.matched,
      reply: qa.reply,
      cards: qa.cards,
    });
  }

  const ai = createClient();
  if (!ai) {
    return Response.json(
      {
        error: "مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مضاف في إعدادات الخادم بعد. يمكنك استخدام تبويب «🧠 بنك المعلومات» فوراً!",
        code: "MISSING_API_KEY",
      },
      { status: 503 },
    );
  }

  const headers = upstreamHeaders(pickKey(req));

  /* ============ ACTION 1: TRANSLATE & IRAQI-IZE ARTICLE / GUIDE ============ */
  if (action === "translate_guide") {
    const rawArticleId = typeof body?.articleId === "string" ? body.articleId.trim() : "";
    const style = ["auto", "iraqi", "fusha", "summary"].includes(body?.style) ? String(body.style) : "auto";
    let title = typeof body?.title === "string" ? body.title.trim().slice(0, 200) : "";
    let sourceText = typeof body?.text === "string" ? body.text.trim().slice(0, 8500) : "";
    let articleUrl: string | null = null;
    let language = "";

    if (rawArticleId && /^[a-f0-9]{24}$/i.test(rawArticleId)) {
      const full = await fetchFullArticleById(rawArticleId, headers);
      if (full && full.content) {
        title = full.title;
        sourceText = full.content.slice(0, 8500);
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
      fetchQuickLivePulse(headers, 2500),
      fetchLiveMarketPrices(headers, 2500),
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
      livePrices ? `أسعار السوق الحية: ${JSON.stringify(livePrices)}` : "",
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

  /* ============ ACTION 2: FAST HYBRID GEMINI CHAT (LEAN ~3.2KB CONTEXT + CACHE-FIRST) ============ */
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 2000) : "";
  if (!message) {
    return Response.json({ error: "يرجى كتابة سؤالك أولاً." }, { status: 400 });
  }

  const rawHistory: unknown[] = Array.isArray(body?.history) ? body.history : [];
  const history = rawHistory
    .filter((h: any) => h && (h.role === "user" || h.role === "assistant") && typeof h.text === "string" && h.text.trim())
    .slice(-6)
    .map((h: any) => ({
      role: h.role as "user" | "assistant",
      text: String(h.text).trim().slice(0, 1000),
    }));

  const clientContext = body?.context && typeof body.context === "object" ? body.context : {};
  const [livePulse, livePrices, knowledge] = await Promise.all([
    fetchQuickLivePulse(headers, 2500),
    fetchLiveMarketPrices(headers, 2500),
    fetchArticleKnowledge(headers, { allowWait: false }),
  ]);

  const kbMatches = matchKnowledge(message, 2).map((m) => ({
    title: m.card.title,
    facts: m.card.bullets.slice(0, 3),
  }));

  // Lean ~3.2KB context so Gemini responds significantly faster
  const contextJson = JSON.stringify({
    livePulse,
    prices: livePrices,
    kb: kbMatches.length ? kbMatches : undefined,
    guides: knowledge.guides.slice(0, 6).map((g) => ({ title: g.title, lang: g.language, url: g.url })),
    ...clientContext,
  }).slice(0, 3400);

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
        text: `سياق مختصر:\n${contextJson}\n\nالسؤال:\n${message}`,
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
      kbUsed: kbMatches.length,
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
