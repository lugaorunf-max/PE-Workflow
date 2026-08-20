import { NextRequest, NextResponse } from "next/server";

type PlannerBody = {
  mode?: "chat" | "evidence";
  message?: string;
  projectBrief?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  topics?: Array<{
    id: string;
    name: string;
    queries: Array<{ id: string; text: string }>;
  }>;
  currentTopic?: { id: string; name: string };
  currentQuery?: { id: string; text: string };
  savedEvidence?: Array<{
    id: string;
    project: string;
    strategy: string;
    intention: string;
    quote: string;
  }>;
  existingQueries?: string[];
  existingProposals?: string[];
  dismissedSuggestions?: string[];
};

const localPlan = () => ({
  mode: "local",
  action: "reply_only",
  assistant: "The design partner is temporarily unavailable. Your workspace has not been changed.",
  command: null,
});

const chatActions = new Set([
  "reply_only",
  "clarify",
  "commit_add_topic",
  "commit_add_query",
  "commit_archive_topic",
  "commit_archive_query",
  "propose_topic",
  "propose_query",
]);

export async function POST(request: NextRequest) {
  const body = (await request.json()) as PlannerBody;
  if (body.mode === "evidence") return planFromEvidence(body);

  const message = body.message?.trim() ?? "";
  if (!message) return NextResponse.json({ error: "Message is required" }, { status: 400 });

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return NextResponse.json(localPlan());

  const topicContext = (body.topics ?? [])
    .map((topic) => `${topic.id}: ${topic.name}\n${topic.queries.map((query) => `- ${query.id}: ${query.text}`).join("\n")}`)
    .join("\n\n");
  const recentHistory = (body.history ?? [])
    .slice(-12)
    .map((entry) => `${entry.role.toUpperCase()}: ${entry.text}`)
    .join("\n");
  const savedContext = (body.savedEvidence ?? [])
    .slice(-8)
    .map((item) => `${item.id}: ${item.project} | ${item.strategy} -> ${item.intention}\n${item.quote}`)
    .join("\n\n");

  try {
    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
        temperature: 0.2,
        max_tokens: 480,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: [
              "You are the conversational design partner and command planner for an architectural precedent workspace.",
              "Read the project brief, recent conversation, and exact workspace IDs before responding.",
              "Default to reply_only for questions, discussion, corrections, requests for examples, and ordinary architectural conversation.",
              "Use clarify when a requested workspace change lacks a usable name or has an ambiguous target. Never turn filler phrases such as 'a new one' into a topic title.",
              "Use commit_* only when the user explicitly asks to add or archive something. Use propose_* only when the user implies, but does not explicitly request, a genuinely useful workspace change.",
              "Do not manufacture a proposal merely because the user sent a message. Never invent an ID and never default to the first topic.",
              "For add_query and propose_query, targetTopicId must be one exact topic ID from CURRENT WORKSPACE. If the target cannot be resolved, use clarify.",
              "For archive actions, use one exact existing targetTopicId or targetQueryId. If the target cannot be resolved, use clarify.",
              "Answer in the user's language. Give a substantive answer when the user asks an architectural question. Do not invent a source-grounded precedent.",
              "Return JSON only with this shape:",
              "{action:'reply_only'|'clarify'|'commit_add_topic'|'commit_add_query'|'commit_archive_topic'|'commit_archive_query'|'propose_topic'|'propose_query',assistant:string,command:null|{title?:string,targetTopicId?:string,targetQueryId?:string,reason?:string}}.",
            ].join(" "),
          },
          {
            role: "user",
            content: [
              `PROJECT BRIEF\n${body.projectBrief || "No brief supplied."}`,
              `CURRENT WORKSPACE\n${topicContext || "No topics yet."}`,
              `USER-SAVED EVIDENCE\n${savedContext || "No saved evidence yet."}`,
              `RECENT CONVERSATION\n${recentHistory || "No prior messages."}`,
              `CURRENT USER MESSAGE\n${message}`,
            ].join("\n\n"),
          },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!response.ok) throw new Error(`DeepSeek returned ${response.status}`);
    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content;
    const parsed = JSON.parse(content);
    const action = chatActions.has(parsed.action) ? parsed.action : "reply_only";
    const assistant = typeof parsed.assistant === "string" && parsed.assistant.trim()
      ? parsed.assistant.trim().slice(0, 1800)
      : "I understood your message, but I could not form a safe workspace action.";
    const command = parsed.command && typeof parsed.command === "object" ? {
      title: typeof parsed.command.title === "string" ? parsed.command.title.trim().slice(0, 220) : undefined,
      targetTopicId: typeof parsed.command.targetTopicId === "string" ? parsed.command.targetTopicId : undefined,
      targetQueryId: typeof parsed.command.targetQueryId === "string" ? parsed.command.targetQueryId : undefined,
      reason: typeof parsed.command.reason === "string" ? parsed.command.reason.trim().slice(0, 360) : undefined,
    } : null;

    const topicIds = new Set((body.topics ?? []).map((topic) => topic.id));
    const queryIds = new Set((body.topics ?? []).flatMap((topic) => topic.queries.map((query) => query.id)));
    const needsTopic = action === "commit_add_query" || action === "propose_query" || action === "commit_archive_topic";
    const needsQuery = action === "commit_archive_query";
    const needsTitle = action === "commit_add_topic" || action === "commit_add_query" || action === "propose_topic" || action === "propose_query";
    const invalid = (needsTopic && (!command?.targetTopicId || !topicIds.has(command.targetTopicId)))
      || (needsQuery && (!command?.targetQueryId || !queryIds.has(command.targetQueryId)))
      || (needsTitle && !command?.title);

    if (invalid) {
      return NextResponse.json({
        mode: "deepseek",
        action: "clarify",
        assistant: "I need a specific name or an unambiguous workspace target before I can make that change.",
        command: null,
      });
    }
    return NextResponse.json({ mode: "deepseek", action, assistant, command });
  } catch {
    return NextResponse.json(localPlan());
  }
}

const noEvidenceChange = () => NextResponse.json({ mode: "local", action: "no_change", proposal: null });

async function planFromEvidence(body: PlannerBody) {
  const evidence = (body.savedEvidence ?? []).filter((item) =>
    item.id && item.project && item.strategy && item.intention && item.quote,
  );
  if (!body.currentTopic?.id || !body.currentQuery?.id || evidence.length === 0) return noEvidenceChange();

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return noEvidenceChange();

  try {
    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
        temperature: 0.15,
        max_tokens: 520,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: [
              "You are the evidence planner for an architectural precedent exploration workspace.",
              "The architect has explicitly saved one or more source-grounded precedents.",
              "Decide whether those saved records reveal exactly one useful and novel next inquiry.",
              "Suggest nothing when the evidence only restates the current inquiry, is weak or contradictory, duplicates an existing or dismissed inquiry, or does not establish a clear transferable design intention.",
              "Use only the supplied strategy, intention, and source quote. Never invent a precedent or unsupported goal.",
              "Return JSON only: {action:'no_change'|'suggest_query', proposal:null|{title:string,basedOnEvidenceIds:string[],reason:string}}.",
              "The title must be a concise, open architectural precedent question. Cite only supplied evidence IDs.",
            ].join(" "),
          },
          {
            role: "user",
            content: JSON.stringify({
              topic: body.currentTopic,
              currentQuery: body.currentQuery,
              savedEvidence: evidence,
              existingQueries: body.existingQueries ?? [],
              existingProposals: body.existingProposals ?? [],
              dismissedSuggestions: body.dismissedSuggestions ?? [],
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!response.ok) throw new Error(`DeepSeek returned ${response.status}`);
    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content;
    const parsed = JSON.parse(content);
    if (parsed.action !== "suggest_query" || !parsed.proposal?.title) {
      return NextResponse.json({ mode: "deepseek", action: "no_change", proposal: null });
    }

    const validIds = new Set(evidence.map((item) => item.id));
    const basedOnEvidenceIds = Array.isArray(parsed.proposal.basedOnEvidenceIds)
      ? parsed.proposal.basedOnEvidenceIds.filter((id: unknown): id is string => typeof id === "string" && validIds.has(id))
      : [];
    const title = String(parsed.proposal.title).trim().slice(0, 220);
    const normalizedExisting = [
      ...(body.existingQueries ?? []),
      ...(body.existingProposals ?? []),
      ...(body.dismissedSuggestions ?? []),
    ].map((item) => item.trim().toLowerCase());
    if (!title || basedOnEvidenceIds.length === 0 || normalizedExisting.includes(title.toLowerCase())) {
      return NextResponse.json({ mode: "deepseek", action: "no_change", proposal: null });
    }

    return NextResponse.json({
      mode: "deepseek",
      action: "suggest_query",
      proposal: {
        kind: "query",
        title,
        topicId: body.currentTopic.id,
        queryId: body.currentQuery.id,
        basedOnEvidenceIds,
        reason: String(parsed.proposal.reason ?? "").trim().slice(0, 360),
      },
    });
  } catch {
    return noEvidenceChange();
  }
}
