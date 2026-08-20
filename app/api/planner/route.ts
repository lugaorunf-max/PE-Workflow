import { NextRequest, NextResponse } from "next/server";

type PlannerBody = {
  message?: string;
  topics?: Array<{ id: string; name: string; queries: string[] }>;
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
