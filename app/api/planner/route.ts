import { NextRequest, NextResponse } from "next/server";

type PlannerBody = {
  mode?: "chat" | "evidence";
  message?: string;
  topics?: Array<{ id: string; name: string; queries: string[] }>;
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

const localPlan = (message: string, topics: PlannerBody["topics"]) => {
  const lower = message.toLowerCase();
  if (/flood|water|洪水|雨洪/.test(lower)) {
    return {
      assistant: "Flood resilience could be made explicit as a separate exploration topic. I have left it as a suggestion for you to accept, edit, or ignore.",
      proposal: { kind: "topic", title: "Flood Resilience" },
    };
  }
  if (/material|reuse|材料|再利用/.test(lower)) {
    return {
      assistant: "Material reuse sounds like a distinct direction rather than a change to an existing inquiry. I have proposed it without changing the active plan.",
      proposal: { kind: "topic", title: "Material Reuse" },
    };
  }

  return {
    assistant: "I translated that thought into an editable precedent inquiry. Review it in the workspace before it becomes part of the plan.",
    proposal: {
      kind: "query",
      title: /ventilat|通风/.test(lower)
        ? "How can sheltered public spaces remain naturally ventilated?"
        : `Which precedents could help explore “${message.slice(0, 82)}${message.length > 82 ? "…" : ""}”?`,
      topicId: topics?.[0]?.id,
    },
  };
};

export async function POST(request: NextRequest) {
  const body = (await request.json()) as PlannerBody;
  if (body.mode === "evidence") return planFromEvidence(body);

  const message = body.message?.trim() ?? "";
  if (!message) return NextResponse.json({ error: "Message is required" }, { status: 400 });

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return NextResponse.json({ mode: "local", ...localPlan(message, body.topics) });

  const topicContext = (body.topics ?? [])
    .map((topic) => `${topic.id}: ${topic.name}\n- ${topic.queries.join("\n- ")}`)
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
              "You are the planning layer of an architectural precedent exploration workspace.",
              "The user's explicit add/delete commands are already handled elsewhere. For this message, decide whether it suggests one useful new topic or one editable precedent inquiry.",
              "Do not claim to modify the workspace. Do not invent a precedent. Keep the assistant response to two sentences.",
              "Return JSON only: {assistant:string, proposal:null|{kind:'topic'|'query', title:string, topicId?:string}}.",
              "For a query proposal, reuse an existing topicId when possible. A proposal is only pending until the user accepts it.",
            ].join(" "),
          },
          {
            role: "user",
            content: `CURRENT WORKSPACE\n${topicContext || "No topics yet."}\n\nUSER MESSAGE\n${message}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!response.ok) throw new Error(`DeepSeek returned ${response.status}`);
    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content;
    const parsed = JSON.parse(content);
    return NextResponse.json({ mode: "deepseek", ...parsed });
  } catch {
    return NextResponse.json({ mode: "local", ...localPlan(message, body.topics) });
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
