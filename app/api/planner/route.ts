import { NextRequest, NextResponse } from "next/server";

type EvidenceRecord = { id: string; project: string; strategy: string; intention: string; quote: string };
type PlannerBody = {
  mode?: "initialize" | "chat" | "evidence";
  message?: string;
  projectBrief?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  topics?: Array<{ id: string; name: string; queries: Array<{ id: string; text: string; status?: string }> }>;
  archivedTopics?: Array<{ id: string; name: string }>;
  currentTopic?: { id: string; name: string };
  currentQuery?: { id: string; text: string };
  evidence?: EvidenceRecord[];
  savedEvidence?: EvidenceRecord[];
  rejectedEvidence?: EvidenceRecord[];
  existingProposals?: string[];
  dismissedSuggestions?: string[];
  decisions?: Array<{ type?: string; detail?: string }>;
};

const endpoint = "https://api.deepseek.com/chat/completions";

async function callDeepSeek(system: string, user: unknown, maxTokens = 700) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error("DeepSeek is not configured");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
      temperature: 0.15,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: typeof user === "string" ? user : JSON.stringify(user) },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`DeepSeek returned ${response.status}`);
  const payload = await response.json();
  return JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
}

const unavailable = () => NextResponse.json({ mode: "local", action: "reply_only", assistant: "设计伙伴暂时不可用，工作区没有发生变化。", command: null });

export async function POST(request: NextRequest) {
  const body = (await request.json()) as PlannerBody;
  if (body.mode === "initialize") return initialiseWorkspace(body);
  if (body.mode === "evidence") return planFromEvidence(body);
  return planFromConversation(body);
}

async function initialiseWorkspace(body: PlannerBody) {
  if (!body.projectBrief?.trim()) return NextResponse.json({ error: "Project brief is required" }, { status: 400 });
  try {
    const parsed = await callDeepSeek([
      "You initialise an editable architectural precedent exploration workspace.",
      "Read the project brief and optional user instruction. Summarise the project in Simplified Chinese.",
      "Generate 3-5 understandable design topics and 1-3 open precedent queries under each topic.",
      "Topics and queries must be in Simplified Chinese and grounded in the supplied brief or explicit user intention.",
      "Do not invent project facts, architects, precedents, performance claims, or a hidden unique design goal.",
      "Return JSON only: {summary:string,assistant:string,topics:[{name:string,queries:string[]}]}.",
    ].join(" "), { projectBrief: body.projectBrief, userInstruction: body.message || "仅解析任务书" }, 1100);
    const topics = Array.isArray(parsed.topics) ? parsed.topics.slice(0, 6).map((topic: unknown) => {
      const value = topic as { name?: unknown; queries?: unknown };
      return {
        name: String(value.name ?? "").trim().slice(0, 80),
        queries: Array.isArray(value.queries) ? value.queries.map((item) => String(item).trim().slice(0, 220)).filter(Boolean).slice(0, 4) : [],
      };
    }).filter((topic: { name: string }) => topic.name) : [];
    return NextResponse.json({
      mode: "deepseek",
      summary: String(parsed.summary ?? "").trim().slice(0, 600),
      assistant: String(parsed.assistant ?? "任务书已解析，你可以继续讨论或编辑探索计划。").trim().slice(0, 1200),
      topics,
    });
  } catch {
    return NextResponse.json({ mode: "local", summary: body.projectBrief.slice(0, 140), assistant: "任务书已保存。你可以手动添加概念和查询。", topics: [] });
  }
}

const chatActions = new Set(["reply_only", "clarify", "commit_add_topic", "commit_add_query", "commit_archive_topic", "commit_archive_query", "propose_topic", "propose_query"]);

async function planFromConversation(body: PlannerBody) {
  const message = body.message?.trim() ?? "";
  if (!message) return NextResponse.json({ error: "Message is required" }, { status: 400 });
  try {
    const parsed = await callDeepSeek([
      "You are the conversational workspace agent for architectural precedent exploration.",
      "You receive a project brief, the canonical Topic-Query state, user decisions, evidence feedback, and recent conversation.",
      "Do not infer intent from UI focus because no visual focus is supplied. Use only explicit IDs and semantic references in the conversation.",
      "Default to reply_only for architectural discussion, questions, corrections, requests for examples, and ordinary conversation.",
      "Use commit_* only for an explicit user instruction to change the workspace. Use propose_* only for an implicit but genuinely useful direction. Never create a proposal merely because the user sent a message.",
      "If a target topic or query is ambiguous, use clarify. Never default to the first topic and never turn filler such as 'a new one' into a title.",
      "Do not repeat rejected directions or dismissed proposals. Do not invent source-grounded precedents.",
      "Answer in Simplified Chinese unless the user explicitly asks for another language.",
      "Return JSON only: {action:'reply_only'|'clarify'|'commit_add_topic'|'commit_add_query'|'commit_archive_topic'|'commit_archive_query'|'propose_topic'|'propose_query',assistant:string,command:null|{title?:string,targetTopicId?:string,targetQueryId?:string,reason?:string}}.",
    ].join(" "), {
      projectBrief: body.projectBrief || "",
      canonicalWorkspace: body.topics ?? [],
      archivedTopics: body.archivedTopics ?? [],
      acceptedOrDirectDecisions: (body.decisions ?? []).slice(-16),
      savedEvidence: (body.savedEvidence ?? []).slice(-8),
      rejectedEvidence: (body.rejectedEvidence ?? []).slice(-8),
      dismissedSuggestions: (body.dismissedSuggestions ?? []).slice(-24),
      recentConversation: (body.history ?? []).slice(-12),
      currentUserMessage: message,
    });
    const action = chatActions.has(parsed.action) ? parsed.action : "reply_only";
    const assistant = typeof parsed.assistant === "string" && parsed.assistant.trim() ? parsed.assistant.trim().slice(0, 1800) : "我理解了你的信息，但没有形成需要修改工作区的明确操作。";
    const command = parsed.command && typeof parsed.command === "object" ? {
      title: typeof parsed.command.title === "string" ? parsed.command.title.trim().slice(0, 220) : undefined,
      targetTopicId: typeof parsed.command.targetTopicId === "string" ? parsed.command.targetTopicId : undefined,
      targetQueryId: typeof parsed.command.targetQueryId === "string" ? parsed.command.targetQueryId : undefined,
      reason: typeof parsed.command.reason === "string" ? parsed.command.reason.trim().slice(0, 360) : undefined,
    } : null;
    const topicIds = new Set((body.topics ?? []).map((topic) => topic.id));
    const queryIds = new Set((body.topics ?? []).flatMap((topic) => topic.queries.map((query) => query.id)));
    const needsTopic = ["commit_add_query", "propose_query", "commit_archive_topic"].includes(action);
    const needsQuery = action === "commit_archive_query";
    const needsTitle = ["commit_add_topic", "commit_add_query", "propose_topic", "propose_query"].includes(action);
    const invalid = (needsTopic && (!command?.targetTopicId || !topicIds.has(command.targetTopicId)))
      || (needsQuery && (!command?.targetQueryId || !queryIds.has(command.targetQueryId)))
      || (needsTitle && !command?.title);
    if (invalid) return NextResponse.json({ mode: "deepseek", action: "clarify", assistant: "请明确要操作的概念或查询，我不会根据页面位置猜测。", command: null });
    return NextResponse.json({ mode: "deepseek", action, assistant, command });
  } catch {
    return unavailable();
  }
}

const noEvidenceChange = (relation = "supports_current") => NextResponse.json({ mode: "local", action: "no_change", relation, proposal: null });

async function planFromEvidence(body: PlannerBody) {
  const evidence = (body.evidence ?? []).filter((item) => item.id && item.project && item.strategy && item.intention && item.quote);
  if (!body.currentTopic?.id || !body.currentQuery?.id || !evidence.length) return noEvidenceChange();
  try {
    const parsed = await callDeepSeek([
      "You are the evidence planner for an architectural precedent exploration workspace.",
      "Classify the retrieved evidence in relation to the current query as: supports_current, refines_current, or opens_new_direction.",
      "supports_current means the evidence answers or exemplifies the current query; return no_change.",
      "refines_current means it makes the same inquiry more precise without adding a genuinely new design dimension; return refine_existing only when materially useful.",
      "opens_new_direction means it introduces a distinct spatial goal, performance condition, design conflict, or transferable intention absent from the existing Topic-Query state; only then return suggest_new_direction.",
      "Compare against every existing query and name the closest query ID. A rewording or a specific tactic for the same question is not a new direction.",
      "Use only supplied evidence. Default to no_change. Do not invent a precedent or unsupported intention.",
      "Return JSON only: {relation:'supports_current'|'refines_current'|'opens_new_direction',action:'no_change'|'refine_existing'|'suggest_new_direction',closestQueryId:string|null,novelDimension:string|null,proposal:null|{title:string,targetQueryId:string,basedOnEvidenceIds:string[],reason:string}}.",
      "Write proposal titles and reasons in Simplified Chinese.",
    ].join(" "), {
      projectBrief: body.projectBrief || "",
      canonicalWorkspace: body.topics ?? [],
      currentTopic: body.currentTopic,
      currentQuery: body.currentQuery,
      retrievedEvidence: evidence,
      savedEvidence: (body.savedEvidence ?? []).slice(-12),
      rejectedEvidence: (body.rejectedEvidence ?? []).slice(-12),
      existingProposals: body.existingProposals ?? [],
      dismissedSuggestions: body.dismissedSuggestions ?? [],
      userDecisions: (body.decisions ?? []).slice(-16),
    }, 760);
    const validQueryIds = new Set((body.topics ?? []).flatMap((topic) => topic.queries.map((query) => query.id)));
    const validEvidenceIds = new Set(evidence.map((item) => item.id));
    if (!["refine_existing", "suggest_new_direction"].includes(parsed.action) || !parsed.proposal?.title) {
      return NextResponse.json({ mode: "deepseek", action: "no_change", relation: parsed.relation || "supports_current", proposal: null });
    }
    const basedOnEvidenceIds = Array.isArray(parsed.proposal.basedOnEvidenceIds)
      ? parsed.proposal.basedOnEvidenceIds.filter((id: unknown): id is string => typeof id === "string" && validEvidenceIds.has(id))
      : [];
    const targetQueryId = String(parsed.proposal.targetQueryId ?? parsed.closestQueryId ?? "");
    const title = String(parsed.proposal.title).trim().slice(0, 220);
    if (!title || !basedOnEvidenceIds.length || !validQueryIds.has(targetQueryId)) return noEvidenceChange();
    if (parsed.action === "suggest_new_direction" && !String(parsed.novelDimension ?? "").trim()) return noEvidenceChange();
    return NextResponse.json({
      mode: "deepseek",
      action: parsed.action,
      relation: parsed.relation,
      closestQueryId: parsed.closestQueryId ?? null,
      novelDimension: parsed.novelDimension ?? null,
      proposal: {
        title,
        targetQueryId,
        basedOnEvidenceIds,
        reason: String(parsed.proposal.reason ?? "").trim().slice(0, 360),
      },
    });
  } catch {
    return noEvidenceChange();
  }
}
