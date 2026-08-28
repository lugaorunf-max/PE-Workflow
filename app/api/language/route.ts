import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

type LanguageBody = {
  mode?: "query_to_en" | "evidence_to_zh";
  text?: string;
  evidence?: Array<{ id: string; strategy: string; intention: string }>;
};

async function callLanguageBridge(system: string, user: unknown, maxTokens: number) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error("DeepSeek is not configured");
  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
      temperature: 0,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: JSON.stringify(user) },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`DeepSeek returned ${response.status}`);
  const payload = await response.json();
  return JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
}

export async function POST(request: NextRequest) {
  const body = (await request.json()) as LanguageBody;
  if (body.mode === "evidence_to_zh") return translateEvidence(body);
  return translateQuery(body);
}

async function translateQuery(body: LanguageBody) {
  const text = body.text?.trim() ?? "";
  if (!text) return NextResponse.json({ error: "Query text is required" }, { status: 400 });
  try {
    const parsed = await callLanguageBridge([
      "You are a bounded Chinese-English language bridge for an English architectural precedent database.",
      "Preserve the user's meaning. Do not answer the query and do not add architects, projects, climates, materials, performance claims, constraints, or preferred solutions absent from the source.",
      "Provide a faithful English translation plus one concise retrieval expression and a small set of English strategy/intention terms already implied by the source.",
      "Return JSON only: {faithfulTranslationEn:string,retrievalQueryEn:string,strategyTermsEn:string[],intentionTermsEn:string[],addedDesignConditions:string[],semanticFidelity:'preserved'|'uncertain'}.",
    ].join(" "), { sourceTextZhOrEn: text }, 520);
    const retrievalQueryEn = String(parsed.retrievalQueryEn ?? parsed.faithfulTranslationEn ?? text).trim().slice(0, 420);
    const added = Array.isArray(parsed.addedDesignConditions) ? parsed.addedDesignConditions.filter(Boolean) : [];
    if (!retrievalQueryEn || added.length) {
      return NextResponse.json({ mode: "local", faithfulTranslationEn: text, retrievalQueryEn: text, strategyTermsEn: [], intentionTermsEn: [], semanticFidelity: "uncertain" });
    }
    return NextResponse.json({
      mode: "deepseek",
      faithfulTranslationEn: String(parsed.faithfulTranslationEn ?? retrievalQueryEn).trim().slice(0, 420),
      retrievalQueryEn,
      strategyTermsEn: Array.isArray(parsed.strategyTermsEn) ? parsed.strategyTermsEn.map(String).slice(0, 8) : [],
      intentionTermsEn: Array.isArray(parsed.intentionTermsEn) ? parsed.intentionTermsEn.map(String).slice(0, 8) : [],
      semanticFidelity: parsed.semanticFidelity === "uncertain" ? "uncertain" : "preserved",
    });
  } catch {
    return NextResponse.json({ mode: "local", faithfulTranslationEn: text, retrievalQueryEn: text, strategyTermsEn: [], intentionTermsEn: [], semanticFidelity: "uncertain" });
  }
}

async function translateEvidence(body: LanguageBody) {
  const evidence = (body.evidence ?? []).filter((item) => item.id && item.strategy && item.intention).slice(0, 12);
  if (!evidence.length) return NextResponse.json({ translations: [] });
  try {
    const parsed = await callLanguageBridge([
      "Translate the supplied architectural strategy and documented intention fields from English into concise Simplified Chinese.",
      "Preserve technical meaning, hedging, and causal scope. Do not add explanations, evaluation, facts, or design claims.",
      "Keep project names and IDs unchanged. Return JSON only: {translations:[{id:string,strategyZh:string,intentionZh:string}]}.",
    ].join(" "), { evidence }, 1200);
    const validIds = new Set(evidence.map((item) => item.id));
    const translations = Array.isArray(parsed.translations) ? parsed.translations
      .filter((item: { id?: unknown }) => typeof item.id === "string" && validIds.has(item.id))
      .map((item: { id: string; strategyZh?: unknown; intentionZh?: unknown }) => ({
        id: item.id,
        strategyZh: String(item.strategyZh ?? "").trim().slice(0, 360),
        intentionZh: String(item.intentionZh ?? "").trim().slice(0, 360),
      })) : [];
    return NextResponse.json({ mode: "deepseek", translations });
  } catch {
    return NextResponse.json({ mode: "local", translations: [] });
  }
}
