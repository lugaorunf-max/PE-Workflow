"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

type CorpusItem = {
  id: string;
  projectId: string;
  project: string;
  family: string;
  region: string;
  year: string;
  strategy: string;
  target: string;
  intention: string;
  condition: string;
  quote: string;
  sourceUrl: string;
  imageUrl: string;
  imageDescriptionUrl: string;
  imageLicense: string;
  imageArtist: string;
};

type Evidence = CorpusItem & { saved?: boolean; rejected?: boolean };
type QueryStatus = "idle" | "running" | "complete";

type ExploreQuery = {
  id: string;
  text: string;
  status: QueryStatus;
  evidence: Evidence[];
  showAll?: boolean;
};

type Topic = {
  id: string;
  name: string;
  expanded: boolean;
  queries: ExploreQuery[];
  fresh?: boolean;
};

type Proposal = {
  id: string;
  kind: "query" | "topic";
  title: string;
  topicId?: string;
  queryId?: string;
  reason?: string;
  source: "chat" | "evidence";
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

const initialTopics: Topic[] = [
  {
    id: "topic-public-ground",
    name: "Public Ground Floor",
    expanded: true,
    queries: [
      {
        id: "query-elevated-public",
        text: "How can elevated programmes preserve public activity below?",
        status: "idle",
        evidence: [],
      },
      {
        id: "query-circulation",
        text: "How can public and service circulation coexist at ground level?",
        status: "idle",
        evidence: [],
      },
    ],
  },
  {
    id: "topic-climate",
    name: "Climate Response",
    expanded: false,
    queries: [
      {
        id: "query-climate-edge",
        text: "How can shaded building edges remain naturally ventilated?",
        status: "idle",
        evidence: [],
      },
    ],
  },
];

const initialMessages: ChatMessage[] = [
  {
    id: "message-user-1",
    role: "user",
    text: "I want the ground floor to remain open to the community, but the site also has seasonal flooding.",
  },
  {
    id: "message-ai-1",
    role: "assistant",
    text: "I would keep Public Ground Floor as the main topic and treat flooding as a condition. You can edit the inquiries in the workspace before running them.",
  },
];

const PROJECT_BRIEF = "Develop an inclusive community cultural centre on a flood-prone urban site. The proposal should maintain a publicly accessible ground plane, organise service access without fragmenting civic activity, and use passive climatic strategies to support shaded, naturally ventilated transitional spaces.";
const STORAGE_KEY = "precedent-studio-state-v3";

const stopWords = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "for", "from",
  "how", "in", "into", "is", "of", "on", "or", "the", "their", "through",
  "to", "what", "which", "while", "with", "建筑", "如何", "可以", "一个", "什么",
]);

const synonyms: Record<string, string[]> = {
  open: ["public", "access", "permeable", "porous", "continuity"],
  public: ["civic", "community", "shared", "access", "gather"],
  ground: ["ground-floor", "plaza", "street", "pedestrian", "podium", "pilotis"],
  elevated: ["raised", "lift", "pilotis", "suspend", "stilt"],
  raised: ["elevated", "lift", "pilotis", "stilt"],
  flood: ["water", "resilien", "raised", "elevated", "drain"],
  climate: ["shade", "ventilat", "thermal", "rain", "sun"],
  ventilat: ["air", "airflow", "breeze", "porous", "open"],
  light: ["daylight", "illuminat", "window", "skylight"],
  community: ["public", "civic", "social", "gather"],
  circulat: ["route", "movement", "passage", "corridor", "access"],
  material: ["timber", "wood", "brick", "stone", "concrete", "steel", "glass"],
  waterfront: ["water", "river", "harbour", "shore", "coast"],
  indoor: ["interior", "inside"],
  outdoor: ["exterior", "outside", "landscape", "terrace", "courtyard"],
};

const phraseAliases: Array<[RegExp, string]> = [
  [/底层架空|首层架空/g, " raised ground floor pilotis "],
  [/首层开放|底层开放/g, " open public ground floor "],
  [/公共空间/g, " public civic space "],
  [/社区活动|公共活动/g, " community public activity "],
  [/自然通风/g, " natural ventilation airflow "],
  [/遮阳|遮阴/g, " solar shading shade "],
  [/防洪|洪水/g, " flood resilience raised "],
  [/室内外/g, " indoor outdoor transition "],
  [/滨水/g, " waterfront river landscape "],
  [/流线|交通组织/g, " circulation movement route "],
  [/采光|日照/g, " daylight illumination sun "],
  [/庭院/g, " courtyard open space "],
  [/半室外/g, " semi outdoor sheltered transition "],
];

const stemToken = (token: string) => {
  if (token.length <= 4 || /[^a-z-]/.test(token)) return token;
  return token
    .replace(/(ization|isation)$/, "ize")
    .replace(/(ation|ition|tion|ment|ness)$/, "")
    .replace(/(ingly|edly|ing|ed)$/, "")
    .replace(/(ies)$/, "y")
    .replace(/(es|s)$/, "");
};

const tokenize = (value: string) =>
  phraseAliases
    .reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value.toLowerCase())
    .replace(/[^\p{L}\p{N}-]+/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !stopWords.has(token))
    .map(stemToken);

const aliasesFor = (token: string) =>
  Object.entries(synonyms).find(([key]) => stemToken(key) === token)?.[1] ?? [];

const fieldTokens = (item: CorpusItem) => ({
  intention: tokenize(item.intention),
  strategy: tokenize(item.strategy),
  target: tokenize(item.target),
  condition: tokenize(item.condition),
  quote: tokenize(item.quote),
  project: tokenize(item.project),
});

const scoreItem = (item: CorpusItem, query: string, rarity: Map<string, number>) => {
  const baseTokens = tokenize(query);
  const queryTokens = new Set(
    baseTokens.flatMap((token) => [token, ...aliasesFor(token).map(stemToken)]),
  );
  const itemTokens = fieldTokens(item);
  const fields = [
    [itemTokens.intention, 4.4],
    [itemTokens.strategy, 3.2],
    [itemTokens.target, 2.1],
    [itemTokens.condition, 1.8],
    [itemTokens.quote, 0.55],
    [itemTokens.project, 0.45],
  ] as const;

  let score = 0;
  let matchedBaseTokens = 0;
  fields.forEach(([field, weight]) => {
    const tokens = new Set(field);
    queryTokens.forEach((token) => {
      if (tokens.has(token)) score += weight * (rarity.get(token) ?? 1);
    });
  });

  const allTokens = new Set(Object.values(itemTokens).flat());
  baseTokens.forEach((token) => {
    if (allTokens.has(token) || aliasesFor(token).some((alias) => allTokens.has(stemToken(alias)))) {
      matchedBaseTokens += 1;
    }
  });
  score += matchedBaseTokens * 1.6;
  if (baseTokens.length > 1 && matchedBaseTokens === baseTokens.length) score += 6;

  const normalizedQuery = baseTokens.join(" ");
  if (normalizedQuery && tokenize(item.intention).join(" ").includes(normalizedQuery)) score += 8;
  return score;
};

const jaccard = (left: string[], right: string[]) => {
  const a = new Set(left);
  const b = new Set(right);
  const intersection = [...a].filter((token) => b.has(token)).length;
  const union = new Set([...a, ...b]).size;
  return union ? intersection / union : 0;
};

const stableHash = (value: string) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const searchCorpus = (corpus: CorpusItem[], query: string, limit = 8) => {
  const queryTokens = new Set(
    tokenize(query).flatMap((token) => [token, ...aliasesFor(token).map(stemToken)]),
  );
  const documentFrequency = new Map<string, number>();
  corpus.forEach((item) => {
    const tokens = new Set(Object.values(fieldTokens(item)).flat());
    queryTokens.forEach((token) => {
      if (tokens.has(token)) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    });
  });
  const rarity = new Map<string, number>();
  queryTokens.forEach((token) => {
    const frequency = documentFrequency.get(token) ?? 0;
    rarity.set(token, 1 + Math.log((corpus.length + 1) / (frequency + 1)) * 0.35);
  });

  const scored = corpus
    .map((item) => ({ item, score: scoreItem(item, query, rarity) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || stableHash(`${query}:${a.item.id}`) - stableHash(`${query}:${b.item.id}`));

  const seenProjects = new Set<string>();
  const selectedStrategies: string[][] = [];
  const selectedFamilies = new Map<string, number>();
  const results: Evidence[] = [];
  const candidates = scored.slice(0, Math.max(120, limit * 12));
  while (results.length < limit) {
    const available = candidates.filter((entry) => !seenProjects.has(entry.item.projectId));
    if (!available.length) break;
    const maxScore = Math.max(...available.map((entry) => entry.score), 1);
    const next = available
      .map((entry) => {
        const strategy = tokenize(entry.item.strategy);
        const similarity = selectedStrategies.length
          ? Math.max(...selectedStrategies.map((tokens) => jaccard(tokens, strategy)))
          : 0;
        const familyRepeats = selectedFamilies.get(entry.item.family) ?? 0;
        const rerankScore = entry.score / maxScore - similarity * 0.28 - familyRepeats * 0.05;
        return { ...entry, strategy, rerankScore };
      })
      .sort((a, b) => b.rerankScore - a.rerankScore || b.score - a.score)[0];
    if (!next) break;
    seenProjects.add(next.item.projectId);
    selectedStrategies.push(next.strategy);
    selectedFamilies.set(next.item.family, (selectedFamilies.get(next.item.family) ?? 0) + 1);
    results.push(next.item);
  }
  return results;
};

const makeId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export default function Home() {
  const [corpus, setCorpus] = useState<CorpusItem[]>([]);
  const [topics, setTopics] = useState<Topic[]>(initialTopics);
  const [archivedTopics, setArchivedTopics] = useState<Topic[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<string[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [message, setMessage] = useState("");
  const [modal, setModal] = useState<"brief" | "summary" | null>(null);
  const [openTopicMenu, setOpenTopicMenu] = useState<string | null>(null);
  const [corpusStatus, setCorpusStatus] = useState("Loading corpus…");
  const [stateReady, setStateReady] = useState(false);
  const proposalRef = useRef<HTMLDivElement>(null);
  const evidencePlannerTimers = useRef<Map<string, number>>(new Map());
  const evidencePlannerVersions = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    fetch("/data/corpus.json")
      .then((response) => response.json())
      .then((payload) => {
        setCorpus(payload.corpus ?? []);
        setCorpusStatus(`${payload.count ?? 0} source-grounded propositions`);
      })
      .catch(() => setCorpusStatus("Demo corpus unavailable"));
  }, []);

  useEffect(() => {
    try {
      const currentStored = window.localStorage.getItem(STORAGE_KEY);
      const legacyStored = window.localStorage.getItem("precedent-studio-state-v2");
      const stored = currentStored ?? legacyStored;
      if (stored) {
        const state = JSON.parse(stored);
        if (Array.isArray(state.topics)) setTopics(state.topics);
        if (Array.isArray(state.archivedTopics)) setArchivedTopics(state.archivedTopics);
        // Version 2 generated a proposal for almost every chat turn. Preserve
        // legitimate workspace history while dropping those stale suggestions.
        if (currentStored && Array.isArray(state.proposals)) setProposals(state.proposals);
        if (Array.isArray(state.dismissedSuggestions)) setDismissedSuggestions(state.dismissedSuggestions);
        if (Array.isArray(state.messages)) setMessages(state.messages);
      }
    } finally {
      setStateReady(true);
    }
  }, []);

  useEffect(() => {
    if (!stateReady) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      topics,
      archivedTopics,
      proposals,
      dismissedSuggestions,
      messages,
    }));
  }, [archivedTopics, dismissedSuggestions, messages, proposals, stateReady, topics]);

  useEffect(() => {
    const activeTopicIds = new Set(topics.map((topic) => topic.id));
    const activeQueryIds = new Set(topics.flatMap((topic) => topic.queries.map((query) => query.id)));
    setProposals((items) => items.filter((proposal) =>
      (!proposal.topicId || activeTopicIds.has(proposal.topicId))
      && (!proposal.queryId || activeQueryIds.has(proposal.queryId)),
    ));
  }, [topics]);

  const savedEvidence = useMemo(
    () =>
      topics.flatMap((topic) =>
        topic.queries.flatMap((query) =>
          query.evidence.filter((item) => item.saved).map((item) => ({ ...item, topic: topic.name })),
        ),
      ),
    [topics],
  );

  const patchQuery = (
    queryId: string,
    patcher: (query: ExploreQuery) => ExploreQuery,
  ) => {
    setTopics((current) =>
      current.map((topic) => ({
        ...topic,
        queries: topic.queries.map((query) =>
          query.id === queryId ? patcher(query) : query,
        ),
      })),
    );
  };

  const runQuery = (topicId: string, queryId: string) => {
    const topic = topics.find((item) => item.id === topicId);
    const query = topic?.queries.find((item) => item.id === queryId);
    if (!query || query.status === "running") return;

    setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
    evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
    patchQuery(queryId, (item) => ({ ...item, status: "running" }));
    window.setTimeout(() => {
      const results = corpus.length ? searchCorpus(corpus, query.text) : [];
      patchQuery(queryId, (item) => ({
        ...item,
        status: "complete",
        evidence: results,
      }));
    }, 720);
  };

  const toggleTopic = (topicId: string) => {
    setTopics((items) => items.map((topic) =>
      topic.id === topicId ? { ...topic, expanded: !topic.expanded } : topic,
    ));
  };

  const requestEvidenceSuggestion = (
    topic: Topic,
    query: ExploreQuery,
    evidence: Evidence[],
    version: number,
  ) => {
    const existingTimer = evidencePlannerTimers.current.get(query.id);
    if (existingTimer) window.clearTimeout(existingTimer);
    const timer = window.setTimeout(async () => {
      evidencePlannerTimers.current.delete(query.id);
      try {
        const response = await fetch("/api/planner", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "evidence",
            currentTopic: { id: topic.id, name: topic.name },
            currentQuery: { id: query.id, text: query.text },
            savedEvidence: evidence.map((item) => ({
              id: item.id,
              project: item.project,
              strategy: item.strategy,
              intention: item.intention,
              quote: item.quote,
            })),
            existingQueries: topics.flatMap((item) => item.queries.map((entry) => entry.text)),
            existingProposals: proposals.map((item) => item.title),
            dismissedSuggestions,
          }),
        });
        const plan = await response.json();
        if (evidencePlannerVersions.current.get(query.id) !== version) return;
        if (plan.action !== "suggest_query" || !plan.proposal?.title) return;
        const suggestion: Proposal = {
          id: makeId("proposal"),
          kind: "query",
          title: plan.proposal.title,
          topicId: topic.id,
          queryId: query.id,
          reason: plan.proposal.reason,
          source: "evidence",
        };
        setProposals((items) => {
          const duplicate = items.some((item) => item.title.trim().toLowerCase() === suggestion.title.trim().toLowerCase());
          if (duplicate) return items;
          return [suggestion, ...items.filter((item) => item.queryId !== query.id)].slice(0, 5);
        });
      } catch {
        // Saving remains successful even when the optional planner is unavailable.
      }
    }, 1100);
    evidencePlannerTimers.current.set(query.id, timer);
  };

  const toggleEvidence = (topicId: string, queryId: string, evidenceId: string, action: "saved" | "rejected") => {
    const topic = topics.find((item) => item.id === topicId);
    const query = topic?.queries.find((item) => item.id === queryId);
    if (!topic || !query) return;
    const evidence = query.evidence.map((item) =>
      item.id === evidenceId
        ? { ...item, [action]: !item[action], ...(action === "saved" ? { rejected: false } : { saved: false }) }
        : item,
    );
    patchQuery(queryId, (item) => ({ ...item, evidence }));
    const version = (evidencePlannerVersions.current.get(queryId) ?? 0) + 1;
    evidencePlannerVersions.current.set(queryId, version);

    const selected = evidence.filter((item) => item.saved && !item.rejected);
    if (selected.length > 0 && action === "saved" && evidence.find((item) => item.id === evidenceId)?.saved) {
      requestEvidenceSuggestion(topic, { ...query, evidence }, selected, version);
    } else if (selected.length === 0) {
      const timer = evidencePlannerTimers.current.get(queryId);
      if (timer) window.clearTimeout(timer);
      evidencePlannerTimers.current.delete(queryId);
      setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
    }
  };

  const addTopic = (name?: string) => {
    const topicName = name ?? window.prompt("Topic name");
    if (!topicName?.trim()) return;
    const newTopic: Topic = {
      id: makeId("topic"),
      name: topicName.trim(),
      expanded: true,
      fresh: true,
      queries: [],
    };
    setTopics((items) => [...items, newTopic]);
    window.setTimeout(() => {
      setTopics((items) => items.map((item) => item.id === newTopic.id ? { ...item, fresh: false } : item));
    }, 900);
  };

  const addQuery = (topicId: string, text?: string) => {
    const queryText = text ?? window.prompt("Inquiry");
    if (!queryText?.trim()) return;
    setTopics((items) => items.map((topic) => topic.id === topicId ? {
      ...topic,
      expanded: true,
      queries: [...topic.queries, {
        id: makeId("query"),
        text: queryText.trim(),
        status: "idle",
        evidence: [],
      }],
    } : topic));
  };

  const editQuery = (queryId: string) => {
    const existing = topics.flatMap((topic) => topic.queries).find((query) => query.id === queryId);
    if (!existing) return;
    const nextText = window.prompt("Edit inquiry", existing.text);
    if (!nextText?.trim()) return;
    patchQuery(queryId, (query) => ({ ...query, text: nextText.trim(), status: "idle", evidence: [] }));
  };

  const archiveQuery = (queryId: string) => {
    evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
    setTopics((items) => items.map((topic) => ({
      ...topic,
      queries: topic.queries.filter((query) => query.id !== queryId),
    })));
    setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
  };

  const renameTopic = (topicId: string) => {
    const topic = topics.find((item) => item.id === topicId);
    if (!topic) return;
    const name = window.prompt("Rename topic", topic.name);
    if (!name?.trim()) return;
    setTopics((items) => items.map((item) => item.id === topicId ? { ...item, name: name.trim() } : item));
    setOpenTopicMenu(null);
  };

  const archiveTopic = (topicId: string, skipConfirm = false) => {
    const topic = topics.find((item) => item.id === topicId);
    if (!topic) return;
    if (!skipConfirm && topic.queries.length && !window.confirm(`Archive “${topic.name}” and its exploration history?`)) return;
    topic.queries.forEach((query) => {
      evidencePlannerVersions.current.set(query.id, (evidencePlannerVersions.current.get(query.id) ?? 0) + 1);
    });
    setArchivedTopics((items) => [...items, topic]);
    setTopics((items) => items.filter((item) => item.id !== topicId));
    setProposals((items) => items.filter((proposal) => proposal.topicId !== topicId));
    setOpenTopicMenu(null);
  };

  const dismissProposal = (proposal: Proposal) => {
    setDismissedSuggestions((items) => [...new Set([...items, proposal.title])].slice(-24));
    setProposals((items) => items.filter((item) => item.id !== proposal.id));
  };

  const acceptProposal = (proposal: Proposal) => {
    if (proposal.kind === "topic") addTopic(proposal.title);
    else if (proposal.topicId) addQuery(proposal.topicId, proposal.title);
    setProposals((items) => items.filter((item) => item.id !== proposal.id));
  };

  const editProposal = (proposal: Proposal) => {
    const nextTitle = window.prompt("Edit suggestion", proposal.title);
    if (!nextTitle?.trim()) return;
    setProposals((items) => items.map((item) =>
      item.id === proposal.id ? { ...item, title: nextTitle.trim() } : item,
    ));
  };

  const submitChat = async (event: FormEvent) => {
    event.preventDefault();
    const text = message.trim();
    if (!text) return;
    setMessages((items) => [...items, { id: makeId("message"), role: "user", text }]);
    setMessage("");

    try {
      const response = await fetch("/api/planner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          projectBrief: PROJECT_BRIEF,
          history: messages.slice(-12).map((entry) => ({ role: entry.role, text: entry.text })),
          topics: topics.map((topic) => ({
            id: topic.id,
            name: topic.name,
            queries: topic.queries.map((query) => ({ id: query.id, text: query.text })),
          })),
          savedEvidence: savedEvidence.slice(-8).map((item) => ({
            id: item.id,
            project: item.project,
            strategy: item.strategy,
            intention: item.intention,
            quote: item.quote,
          })),
        }),
      });
      const plan = await response.json();
      const command = plan.command;
      const topicExists = (topicId?: string) => Boolean(topicId && topics.some((topic) => topic.id === topicId));
      const queryExists = (queryId?: string) => Boolean(queryId && topics.some((topic) => topic.queries.some((query) => query.id === queryId)));

      if (plan.action === "commit_add_topic" && command?.title) {
        addTopic(command.title);
      } else if (plan.action === "commit_add_query" && command?.title && topicExists(command.targetTopicId)) {
        addQuery(command.targetTopicId, command.title);
      } else if (plan.action === "commit_archive_topic" && topicExists(command?.targetTopicId)) {
        archiveTopic(command.targetTopicId, true);
      } else if (plan.action === "commit_archive_query" && queryExists(command?.targetQueryId)) {
        archiveQuery(command.targetQueryId);
      } else if (plan.action === "propose_topic" && command?.title) {
        const suggestion: Proposal = {
          id: makeId("proposal"),
          kind: "topic",
          title: command.title,
          reason: command.reason,
          source: "chat",
        };
        setProposals((items) => items.some((item) => item.title.trim().toLowerCase() === suggestion.title.trim().toLowerCase())
          ? items
          : [suggestion, ...items].slice(0, 5));
      } else if (plan.action === "propose_query" && command?.title && topicExists(command.targetTopicId)) {
        const suggestion: Proposal = {
          id: makeId("proposal"),
          kind: "query",
          title: command.title,
          topicId: command.targetTopicId,
          reason: command.reason,
          source: "chat",
        };
        setProposals((items) => items.some((item) => item.title.trim().toLowerCase() === suggestion.title.trim().toLowerCase())
          ? items
          : [suggestion, ...items].slice(0, 5));
      }
      setMessages((items) => [...items, {
        id: makeId("message"),
        role: "assistant",
        text: typeof plan.assistant === "string" ? plan.assistant : "I could not safely interpret that request, so the workspace was not changed.",
      }]);
      if (plan.action === "propose_topic" || plan.action === "propose_query") {
        window.setTimeout(() => proposalRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
      }
    } catch {
      setMessages((items) => [...items, {
        id: makeId("message"),
        role: "assistant",
        text: "The design partner is temporarily unavailable. Your workspace has not been changed.",
      }]);
    }
  };

  return (
    <main className="app-shell">
      <section className="workspace" aria-label="Exploration workspace">
        <header className="workspace-header">
          <div>
            <span className="eyebrow">Precedent Studio</span>
            <h1>Exploration workspace</h1>
          </div>
          <div className="header-actions">
            <span className="corpus-status">{corpusStatus}</span>
            <button className="quiet-button" onClick={() => setModal("summary")}>Generate summary</button>
          </div>
        </header>

        <div className="brief-block">
          <div className="section-label">Project brief</div>
          <div className="brief-row">
            <div>
              <h2>Community Cultural Centre</h2>
              <p>A flood-aware civic building with an open, continuously public ground floor.</p>
            </div>
            <button className="text-button" onClick={() => setModal("brief")}>View brief</button>
          </div>
        </div>

        <div className="topics-list">
          {topics.map((topic) => {
            const topicProposals = proposals.filter((proposal) => proposal.topicId === topic.id);
            return (
              <article className={`topic ${topic.fresh ? "topic-enter" : ""}`} key={topic.id}>
                <div className="topic-line">
                  <button className="topic-heading" onClick={() => toggleTopic(topic.id)} aria-expanded={topic.expanded}>
                    <span className={`chevron ${topic.expanded ? "open" : ""}`}>›</span>
                    <span>{topic.name}</span>
                    <span className="topic-count">{topic.queries.length} {topic.queries.length === 1 ? "query" : "queries"}</span>
                  </button>
                  <button
                    className="topic-menu"
                    onClick={() => setOpenTopicMenu((current) => current === topic.id ? null : topic.id)}
                    aria-label={`Actions for ${topic.name}`}
                    aria-expanded={openTopicMenu === topic.id}
                  >•••</button>
                  {openTopicMenu === topic.id && (
                    <div className="topic-action-menu">
                      <button onClick={() => renameTopic(topic.id)}>Rename</button>
                      <button onClick={() => { addQuery(topic.id); setOpenTopicMenu(null); }}>Add query</button>
                      <button className="archive-action" onClick={() => archiveTopic(topic.id)}>Archive</button>
                    </div>
                  )}
                </div>

                {topic.expanded && (
                  <div className="topic-content">
                    {topic.queries.map((query, queryIndex) => (
                      <div className={`query-row ${query.status}`} key={query.id}>
                        <div className="query-index">Q{queryIndex + 1}</div>
                        <div className="query-main">
                          <p>{query.text}</p>
                          <div className={`query-meta ${query.status === "idle" ? "muted" : ""}`}>
                            {query.status === "running" && <><span className="loading-dot" /> Searching source-grounded propositions…</>}
                            {query.status === "complete" && <><span className="status-dot" /> Completed · {query.evidence.filter((item) => !item.rejected).length} precedents</>}
                            {query.status === "idle" && "Ready to explore"}
                          </div>

                          {query.status === "complete" && query.evidence.length > 0 && (
                            <>
                              <div className="evidence-grid">
                                {query.evidence
                                  .filter((item) => !item.rejected)
                                  .slice(0, query.showAll ? 8 : 2)
                                  .map((item) => (
                                    <article className="evidence-card" key={item.id}>
                                      <div className="image-wrap">
                                        {item.imageUrl ? <img src={item.imageUrl} alt={item.project} /> : <div className="image-placeholder" />}
                                        <span>{item.year || "Precedent"}</span>
                                      </div>
                                      <div className="evidence-copy">
                                        <span className="evidence-project">{item.project}</span>
                                        <strong>{item.strategy}</strong>
                                        <p>{item.intention}</p>
                                      </div>
                                      <div className="evidence-actions">
                                        <button className={item.saved ? "saved" : ""} onClick={() => toggleEvidence(topic.id, query.id, item.id, "saved")}>
                                          {item.saved ? "♥ Saved" : "♡ Save"}
                                        </button>
                                        <button onClick={() => toggleEvidence(topic.id, query.id, item.id, "rejected")}>Not relevant</button>
                                        <a href={item.sourceUrl} target="_blank" rel="noreferrer">Source ↗</a>
                                      </div>
                                    </article>
                                  ))}
                              </div>
                              {query.evidence.length > 2 && (
                                <button className="text-button view-all" onClick={() => patchQuery(query.id, (item) => ({ ...item, showAll: !item.showAll }))}>
                                  {query.showAll ? "Show less" : `View all ${query.evidence.length} precedents`}
                                </button>
                              )}
                            </>
                          )}

                          {query.status === "complete" && query.evidence.length === 0 && (
                            <div className="empty-results">
                              No direct source-grounded match. Edit the query with a more specific
                              architectural move, intention, or spatial condition.
                            </div>
                          )}
                        </div>
                        <div className="row-actions">
                          <button className="primary-action" onClick={() => runQuery(topic.id, query.id)}>Run</button>
                          <button onClick={() => editQuery(query.id)}>Edit</button>
                          <button onClick={() => archiveQuery(query.id)}>Archive</button>
                        </div>
                      </div>
                    ))}

                    {topicProposals.map((proposal, index) => (
                      <div className="proposal-card" key={proposal.id} ref={index === 0 ? proposalRef : undefined}>
                        <span className="proposal-mark">✦</span>
                        <div>
                          <span className="proposal-label">Suggested {proposal.source === "evidence" ? "from saved evidence" : "from conversation"}</span>
                          <p>{proposal.title}</p>
                          {proposal.reason && <span className="proposal-reason">{proposal.reason}</span>}
                          <div className="proposal-actions">
                            <button className="accept" onClick={() => acceptProposal(proposal)}>Add</button>
                            <button onClick={() => editProposal(proposal)}>Edit</button>
                            <button onClick={() => dismissProposal(proposal)}>Ignore</button>
                          </div>
                        </div>
                      </div>
                    ))}
                    <button className="add-query" onClick={() => addQuery(topic.id)}>+ Add query</button>
                  </div>
                )}
              </article>
            );
          })}

          {proposals.filter((proposal) => proposal.kind === "topic").map((proposal) => (
            <article className="topic proposed-topic" key={proposal.id} ref={proposalRef}>
              <div className="topic-heading">
                <span className="proposal-mark">✦</span>
                <span>{proposal.title}</span>
                <span className="suggested-badge">Suggested</span>
                <div className="inline-proposal-actions">
                  <button onClick={() => acceptProposal(proposal)}>Add</button>
                  <button onClick={() => editProposal(proposal)}>Edit</button>
                  <button onClick={() => dismissProposal(proposal)}>Ignore</button>
                </div>
              </div>
            </article>
          ))}
        </div>

        <button className="add-topic" onClick={() => addTopic()}>+ Add topic</button>
        {archivedTopics.length > 0 && <div className="archive-note">{archivedTopics.length} archived topic{archivedTopics.length > 1 ? "s" : ""}</div>}
      </section>

      <aside className="chat-panel" aria-label="AI chat">
        <header className="chat-header">
          <div className="ai-orb">A</div>
          <div>
            <h2>Design partner</h2>
            <span>Grounded in your workspace</span>
          </div>
          <button className="icon-button" aria-label="Chat options">•••</button>
        </header>

        <div className="chat-thread">
          {messages.map((item) => (
            <div className={`message ${item.role === "user" ? "user-message" : "ai-message"}`} key={item.id}>
              {item.role === "assistant" && <span className="message-author">AI</span>}
              {item.text}
            </div>
          ))}
          {proposals.length > 0 && (
            <button className="chat-proposal-count" onClick={() => proposalRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}>
              <span>{proposals.length}</span> new suggestion{proposals.length > 1 ? "s" : ""} in workspace ↗
            </button>
          )}
        </div>

        <form className="composer" onSubmit={submitChat}>
          <textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Discuss an intention or change the plan…" aria-label="Message AI" />
          <div className="composer-footer">
            <button type="button" className="attach-button" aria-label="Attach brief">＋</button>
            <button type="submit" className="send-button" disabled={!message.trim()}>Send ↗</button>
          </div>
        </form>
      </aside>

      {modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setModal(null);
        }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-label={modal === "brief" ? "Project brief" : "Exploration summary"}>
            <button className="modal-close" onClick={() => setModal(null)} aria-label="Close">×</button>
            {modal === "brief" ? (
              <>
                <span className="section-label">Project brief</span>
                <h2>Community Cultural Centre</h2>
                <p>Develop an inclusive community cultural centre on a flood-prone urban site. The proposal should maintain a publicly accessible ground plane, organise service access without fragmenting civic activity, and use passive climatic strategies to support shaded, naturally ventilated transitional spaces.</p>
                <div className="brief-tags"><span>Public realm</span><span>Flood resilience</span><span>Passive climate</span></div>
              </>
            ) : (
              <>
                <span className="section-label">Design exploration summary</span>
                <h2>Current directions</h2>
                {savedEvidence.length ? savedEvidence.map((item) => (
                  <div className="summary-item" key={`${item.id}-${item.topic}`}>
                    <span>{item.topic}</span>
                    <strong>{item.strategy}</strong>
                    <p>{item.intention}</p>
                    <a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.project} ↗</a>
                  </div>
                )) : <p className="empty-summary">Save precedents in the workspace to assemble a source-grounded exploration summary.</p>}
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
