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

type Evidence = CorpusItem & {
  saved?: boolean;
  rejected?: boolean;
  strategyZh?: string;
  intentionZh?: string;
};
type QueryStatus = "idle" | "running" | "complete";

type ExploreQuery = {
  id: string;
  text: string;
  retrievalTextEn?: string;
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
  relation?: "refinement" | "new_direction";
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

type ProjectState = { title: string; brief: string; summary: string };
type Decision = { id: string; type: string; detail: string; createdAt: number };

const STORAGE_KEY = "precedent-studio-state-v4";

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
  const [project, setProject] = useState<ProjectState | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [archivedTopics, setArchivedTopics] = useState<Topic[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [message, setMessage] = useState("");
  const [modal, setModal] = useState<"brief" | "summary" | null>(null);
  const [openTopicMenu, setOpenTopicMenu] = useState<string | null>(null);
  const [corpusStatus, setCorpusStatus] = useState("正在载入案例库…");
  const [stateReady, setStateReady] = useState(false);
  const [initialising, setInitialising] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBrief, setDraftBrief] = useState("");
  const [draftInstruction, setDraftInstruction] = useState("");
  const proposalRef = useRef<HTMLDivElement>(null);
  const evidencePlannerVersions = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    fetch("/data/corpus.json")
      .then((response) => response.json())
      .then((payload) => {
        setCorpus(payload.corpus ?? []);
        setCorpusStatus(`${payload.count ?? 0} 条来源可追溯命题`);
      })
      .catch(() => setCorpusStatus("案例库暂不可用"));
  }, []);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const state = JSON.parse(stored);
        if (state.project?.brief) setProject(state.project);
        if (Array.isArray(state.topics)) setTopics(state.topics);
        if (Array.isArray(state.archivedTopics)) setArchivedTopics(state.archivedTopics);
        if (Array.isArray(state.proposals)) setProposals(state.proposals);
        if (Array.isArray(state.dismissedSuggestions)) setDismissedSuggestions(state.dismissedSuggestions);
        if (Array.isArray(state.decisions)) setDecisions(state.decisions);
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
      project,
      archivedTopics,
      proposals,
      dismissedSuggestions,
      decisions,
      messages,
    }));
  }, [archivedTopics, decisions, dismissedSuggestions, messages, project, proposals, stateReady, topics]);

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

  const rejectedEvidence = useMemo(
    () => topics.flatMap((topic) => topic.queries.flatMap((query) =>
      query.evidence.filter((item) => item.rejected).map((item) => ({ ...item, topic: topic.name })),
    )),
    [topics],
  );

  const recordDecision = (type: string, detail: string) => {
    setDecisions((items) => [...items, { id: makeId("decision"), type, detail, createdAt: Date.now() }].slice(-40));
  };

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

  const translateEvidence = async (evidence: Evidence[]) => {
    try {
      const response = await fetch("/api/language", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "evidence_to_zh",
          evidence: evidence.map((item) => ({ id: item.id, strategy: item.strategy, intention: item.intention })),
        }),
      });
      const payload = await response.json();
      const translations = new Map<string, { strategyZh?: string; intentionZh?: string }>(
        (payload.translations ?? []).map((item: { id: string; strategyZh?: string; intentionZh?: string }) => [item.id, item]),
      );
      return evidence.map((item) => ({ ...item, ...translations.get(item.id) }));
    } catch {
      return evidence;
    }
  };

  const runQuery = async (topicId: string, queryId: string) => {
    const topic = topics.find((item) => item.id === topicId);
    const query = topic?.queries.find((item) => item.id === queryId);
    if (!topic || !query || query.status === "running") return;

    setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
    evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
    patchQuery(queryId, (item) => ({ ...item, status: "running" }));
    let retrievalTextEn = query.retrievalTextEn ?? query.text;
    try {
      const response = await fetch("/api/language", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "query_to_en", text: query.text }),
      });
      const payload = await response.json();
      if (typeof payload.retrievalQueryEn === "string" && payload.retrievalQueryEn.trim()) {
        retrievalTextEn = payload.retrievalQueryEn.trim();
      }
    } catch {
      // English queries and local lexical matching remain usable without the language bridge.
    }

    const rawResults = corpus.length ? searchCorpus(corpus, retrievalTextEn) : [];
    const results = await translateEvidence(rawResults);
    patchQuery(queryId, (item) => ({
      ...item,
      retrievalTextEn,
      status: "complete",
      evidence: results,
    }));
    recordDecision("query_run", `${topic.name}: ${query.text}`);
    if (results.length) requestEvidenceAssessment(topic, { ...query, retrievalTextEn, evidence: results }, results);
  };

  const toggleTopic = (topicId: string) => {
    setTopics((items) => items.map((topic) =>
      topic.id === topicId ? { ...topic, expanded: !topic.expanded } : topic,
    ));
  };

  const requestEvidenceAssessment = async (
    topic: Topic,
    query: ExploreQuery,
    evidence: Evidence[],
  ) => {
    const version = (evidencePlannerVersions.current.get(query.id) ?? 0) + 1;
    evidencePlannerVersions.current.set(query.id, version);
    try {
      const response = await fetch("/api/planner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "evidence",
          projectBrief: project?.brief ?? "",
          topics: topics.map((item) => ({
            id: item.id,
            name: item.name,
            queries: item.queries.map((entry) => ({ id: entry.id, text: entry.text, status: entry.status })),
          })),
          currentTopic: { id: topic.id, name: topic.name },
          currentQuery: { id: query.id, text: query.text },
          evidence: evidence.map((item) => ({
            id: item.id,
            project: item.project,
            strategy: item.strategy,
            intention: item.intention,
            quote: item.quote,
          })),
          savedEvidence: savedEvidence.slice(-12),
          rejectedEvidence: rejectedEvidence.slice(-12),
          existingProposals: proposals.map((item) => item.title),
          dismissedSuggestions,
          decisions: decisions.slice(-16),
        }),
      });
      const plan = await response.json();
      if (evidencePlannerVersions.current.get(query.id) !== version) return;
      if (!["refine_existing", "suggest_new_direction"].includes(plan.action) || !plan.proposal?.title) return;
      const suggestion: Proposal = {
        id: makeId("proposal"),
        kind: "query",
        title: plan.proposal.title,
        topicId: topic.id,
        queryId: plan.proposal.targetQueryId ?? query.id,
        reason: plan.proposal.reason,
        source: "evidence",
        relation: plan.action === "refine_existing" ? "refinement" : "new_direction",
      };
      setProposals((items) => [suggestion, ...items.filter((item) => item.queryId !== query.id)].slice(0, 5));
    } catch {
      // Retrieval remains complete when optional evidence planning is unavailable.
    }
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
    const selected = evidence.find((item) => item.id === evidenceId);
    recordDecision(
      action === "saved" ? "evidence_saved" : "evidence_rejected",
      `${selected?.project ?? evidenceId}: ${selected?.strategy ?? ""}`,
    );
  };

  const addTopic = (name?: string) => {
    const topicName = name ?? window.prompt("概念名称");
    if (!topicName?.trim()) return;
    const newTopic: Topic = {
      id: makeId("topic"),
      name: topicName.trim(),
      expanded: true,
      fresh: true,
      queries: [],
    };
    setTopics((items) => [...items, newTopic]);
    recordDecision("topic_added", newTopic.name);
    window.setTimeout(() => {
      setTopics((items) => items.map((item) => item.id === newTopic.id ? { ...item, fresh: false } : item));
    }, 900);
  };

  const addQuery = (topicId: string, text?: string) => {
    const queryText = text ?? window.prompt("查询问题");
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
    recordDecision("query_added", `${topicId}: ${queryText.trim()}`);
  };

  const editQuery = (queryId: string) => {
    const existing = topics.flatMap((topic) => topic.queries).find((query) => query.id === queryId);
    if (!existing) return;
    const nextText = window.prompt("编辑查询", existing.text);
    if (!nextText?.trim()) return;
    patchQuery(queryId, (query) => ({ ...query, text: nextText.trim(), status: "idle", evidence: [] }));
    recordDecision("query_edited", `${existing.text} -> ${nextText.trim()}`);
  };

  const archiveQuery = (queryId: string) => {
    evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
    setTopics((items) => items.map((topic) => ({
      ...topic,
      queries: topic.queries.filter((query) => query.id !== queryId),
    })));
    setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
    recordDecision("query_archived", queryId);
  };

  const renameTopic = (topicId: string) => {
    const topic = topics.find((item) => item.id === topicId);
    if (!topic) return;
    const name = window.prompt("重命名概念", topic.name);
    if (!name?.trim()) return;
    setTopics((items) => items.map((item) => item.id === topicId ? { ...item, name: name.trim() } : item));
    recordDecision("topic_renamed", `${topic.name} -> ${name.trim()}`);
    setOpenTopicMenu(null);
  };

  const archiveTopic = (topicId: string, skipConfirm = false) => {
    const topic = topics.find((item) => item.id === topicId);
    if (!topic) return;
    if (!skipConfirm && topic.queries.length && !window.confirm(`归档“${topic.name}”及其探索记录？`)) return;
    topic.queries.forEach((query) => {
      evidencePlannerVersions.current.set(query.id, (evidencePlannerVersions.current.get(query.id) ?? 0) + 1);
    });
    setArchivedTopics((items) => [...items, topic]);
    setTopics((items) => items.filter((item) => item.id !== topicId));
    setProposals((items) => items.filter((proposal) => proposal.topicId !== topicId));
    setOpenTopicMenu(null);
    recordDecision("topic_archived", topic.name);
  };

  const dismissProposal = (proposal: Proposal) => {
    setDismissedSuggestions((items) => [...new Set([...items, proposal.title])].slice(-24));
    setProposals((items) => items.filter((item) => item.id !== proposal.id));
    recordDecision("proposal_rejected", proposal.title);
  };

  const acceptProposal = (proposal: Proposal) => {
    if (proposal.kind === "topic") addTopic(proposal.title);
    else if (proposal.relation === "refinement" && proposal.queryId) {
      patchQuery(proposal.queryId, (query) => ({ ...query, text: proposal.title, retrievalTextEn: undefined, status: "idle", evidence: [] }));
      recordDecision("query_refinement_accepted", proposal.title);
    } else if (proposal.topicId) addQuery(proposal.topicId, proposal.title);
    setProposals((items) => items.filter((item) => item.id !== proposal.id));
    recordDecision("proposal_accepted", proposal.title);
  };

  const editProposal = (proposal: Proposal) => {
    const nextTitle = window.prompt("编辑建议", proposal.title);
    if (!nextTitle?.trim()) return;
    setProposals((items) => items.map((item) =>
      item.id === proposal.id ? { ...item, title: nextTitle.trim() } : item,
    ));
  };

  const initialiseProject = async (event: FormEvent) => {
    event.preventDefault();
    if (!draftBrief.trim() || initialising) return;
    setInitialising(true);
    const nextProject: ProjectState = {
      title: draftTitle.trim() || "未命名建筑项目",
      brief: draftBrief.trim(),
      summary: draftBrief.trim().slice(0, 140),
    };
    setProject(nextProject);
    setTopics([]);
    setArchivedTopics([]);
    setProposals([]);
    setMessages([]);
    setDecisions([]);
    try {
      const response = await fetch("/api/planner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "initialize", projectBrief: nextProject.brief, message: draftInstruction.trim() }),
      });
      const plan = await response.json();
      if (typeof plan.summary === "string" && plan.summary.trim()) {
        setProject({ ...nextProject, summary: plan.summary.trim() });
      }
      if (Array.isArray(plan.topics)) {
        setTopics(plan.topics.slice(0, 6).map((topic: { name?: string; queries?: string[] }, index: number) => ({
          id: makeId(`topic-${index + 1}`),
          name: String(topic.name ?? `探索方向 ${index + 1}`).slice(0, 80),
          expanded: index === 0,
          fresh: true,
          queries: (topic.queries ?? []).slice(0, 4).map((text) => ({ id: makeId("query"), text, status: "idle" as const, evidence: [] })),
        })));
      }
      setMessages([{ id: makeId("message"), role: "assistant", text: plan.assistant || "任务书已建立。你可以继续讨论设计倾向，或直接编辑左侧探索计划。" }]);
    } catch {
      setMessages([{ id: makeId("message"), role: "assistant", text: "任务书已保存。智能解析暂不可用，你仍可手动添加概念和查询。" }]);
    } finally {
      setInitialising(false);
    }
  };

  const resetProject = () => {
    if (project && !window.confirm("开始新项目将清空当前设备上的探索状态，是否继续？")) return;
    setProject(null);
    setTopics([]);
    setArchivedTopics([]);
    setProposals([]);
    setDismissedSuggestions([]);
    setDecisions([]);
    setMessages([]);
    setDraftTitle("");
    setDraftBrief("");
    setDraftInstruction("");
    window.localStorage.removeItem(STORAGE_KEY);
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
          projectBrief: project?.brief ?? "",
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
          rejectedEvidence: rejectedEvidence.slice(-8).map((item) => ({
            id: item.id,
            project: item.project,
            strategy: item.strategy,
            intention: item.intention,
            quote: item.quote,
          })),
          archivedTopics: archivedTopics.map((topic) => ({ id: topic.id, name: topic.name })),
          dismissedSuggestions,
          decisions: decisions.slice(-16),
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
        text: typeof plan.assistant === "string" ? plan.assistant : "我暂时无法安全地理解这项请求，因此没有修改工作区。",
      }]);
      if (plan.action === "propose_topic" || plan.action === "propose_query") {
        window.setTimeout(() => proposalRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
      }
    } catch {
      setMessages((items) => [...items, {
        id: makeId("message"),
        role: "assistant",
        text: "设计伙伴暂时不可用，工作区没有发生变化。",
      }]);
    }
  };

  const loadBriefFile = async (file?: File) => {
    if (!file) return;
    if (!/\.(txt|md|json)$/i.test(file.name)) {
      window.alert("当前MVP支持 TXT、Markdown 和 JSON 文本任务书；PDF请先复制正文。 ");
      return;
    }
    setDraftBrief(await file.text());
    if (!draftTitle) setDraftTitle(file.name.replace(/\.[^.]+$/, ""));
  };

  if (!project) {
    return (
      <main className="app-shell onboarding-shell">
        <section className="workspace onboarding-workspace" aria-label="新建先例探索">
          <header className="workspace-header">
            <div>
              <span className="eyebrow">Precedent Studio</span>
              <h1>开始新的先例探索</h1>
            </div>
            <span className="corpus-status">{corpusStatus}</span>
          </header>
          <form className="brief-setup" onSubmit={initialiseProject}>
            <div className="setup-intro">
              <span className="section-label">项目任务书</span>
              <h2>从真实项目开始，而不是从预设情景开始。</h2>
              <p>粘贴任务书正文，并可补充一句当前设计倾向。系统会建立一份可编辑的先例探索计划。</p>
            </div>
            <label>
              <span>项目名称</span>
              <input value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} placeholder="例如：滨水社区文化中心" />
            </label>
            <label>
              <span>任务书正文</span>
              <textarea value={draftBrief} onChange={(event) => setDraftBrief(event.target.value)} placeholder="粘贴任务书、场地条件与功能要求……" />
            </label>
            <label>
              <span>补充指令（可选）</span>
              <textarea className="short-input" value={draftInstruction} onChange={(event) => setDraftInstruction(event.target.value)} placeholder="例如：先解析任务书；或：我希望首层尽量开放。" />
            </label>
            <div className="setup-actions">
              <label className="quiet-button file-button">
                上传文本
                <input type="file" accept=".txt,.md,.json,text/plain,text/markdown,application/json" onChange={(event) => loadBriefFile(event.target.files?.[0])} />
              </label>
              <button className="start-button" type="submit" disabled={!draftBrief.trim() || initialising}>
                {initialising ? "正在解析…" : "开始解析"}
              </button>
            </div>
          </form>
        </section>
        <aside className="chat-panel onboarding-chat" aria-label="设计伙伴说明">
          <header className="chat-header">
            <div className="ai-orb">A</div>
            <div><h2>设计伙伴</h2><span>等待你的任务书</span></div>
          </header>
          <div className="onboarding-note">
            <span className="section-label">工作方式</span>
            <p>任务书与对话形成左侧探索计划；查询连接英文案例库；证据只在确实带来新方向时提出建议。</p>
          </div>
        </aside>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <section className="workspace" aria-label="先例探索工作区">
        <header className="workspace-header">
          <div>
            <span className="eyebrow">Precedent Studio</span>
            <h1>先例探索工作区</h1>
          </div>
          <div className="header-actions">
            <span className="corpus-status">{corpusStatus}</span>
            <button className="quiet-button" onClick={() => setModal("summary")}>生成总结</button>
            <button className="quiet-button" onClick={resetProject}>新建项目</button>
          </div>
        </header>

        <div className="brief-block">
          <div className="section-label">项目任务书</div>
          <div className="brief-row">
            <div>
              <h2>{project.title}</h2>
              <p>{project.summary}</p>
            </div>
            <button className="text-button" onClick={() => setModal("brief")}>查看任务书</button>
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
                    <span className="topic-count">{topic.queries.length} 个查询</span>
                  </button>
                  <button
                    className="topic-menu"
                    onClick={() => setOpenTopicMenu((current) => current === topic.id ? null : topic.id)}
                    aria-label={`Actions for ${topic.name}`}
                    aria-expanded={openTopicMenu === topic.id}
                  >•••</button>
                  {openTopicMenu === topic.id && (
                    <div className="topic-action-menu">
                      <button onClick={() => renameTopic(topic.id)}>重命名</button>
                      <button onClick={() => { addQuery(topic.id); setOpenTopicMenu(null); }}>添加查询</button>
                      <button className="archive-action" onClick={() => archiveTopic(topic.id)}>归档</button>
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
                            {query.status === "running" && <><span className="loading-dot" /> 正在检索来源可追溯命题…</>}
                            {query.status === "complete" && <><span className="status-dot" /> 已完成 · {query.evidence.filter((item) => !item.rejected).length} 个先例</>}
                            {query.status === "idle" && "等待探索"}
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
                                        <span>{item.year || "先例"}</span>
                                      </div>
                                      <div className="evidence-copy">
                                        <span className="evidence-project">{item.project}</span>
                                        <strong>{item.strategyZh || item.strategy}</strong>
                                        <p>{item.intentionZh || item.intention}</p>
                                      </div>
                                      <div className="evidence-actions">
                                        <button className={item.saved ? "saved" : ""} onClick={() => toggleEvidence(topic.id, query.id, item.id, "saved")}>
                                          {item.saved ? "♥ 已收藏" : "♡ 收藏"}
                                        </button>
                                        <button onClick={() => toggleEvidence(topic.id, query.id, item.id, "rejected")}>{item.rejected ? "已标记不相关" : "不相关"}</button>
                                        <a href={item.sourceUrl} target="_blank" rel="noreferrer">来源 ↗</a>
                                      </div>
                                    </article>
                                  ))}
                              </div>
                              {query.evidence.length > 2 && (
                                <button className="text-button view-all" onClick={() => patchQuery(query.id, (item) => ({ ...item, showAll: !item.showAll }))}>
                                  {query.showAll ? "收起" : `查看全部 ${query.evidence.length} 个先例`}
                                </button>
                              )}
                            </>
                          )}

                          {query.status === "complete" && query.evidence.length === 0 && (
                            <div className="empty-results">
                              没有找到直接的来源可追溯命题。可以用更具体的建筑操作、设计意图或空间条件改写查询。
                            </div>
                          )}
                        </div>
                        <div className="row-actions">
                          <button className="primary-action" onClick={() => runQuery(topic.id, query.id)}>运行</button>
                          <button onClick={() => editQuery(query.id)}>编辑</button>
                          <button onClick={() => archiveQuery(query.id)}>归档</button>
                        </div>
                      </div>
                    ))}

                    {topicProposals.map((proposal, index) => (
                      <div className="proposal-card" key={proposal.id} ref={index === 0 ? proposalRef : undefined}>
                        <span className="proposal-mark">✦</span>
                        <div>
                          <span className="proposal-label">{proposal.source === "evidence" ? (proposal.relation === "refinement" ? "证据提示：细化当前查询" : "证据提示：新的探索方向") : "来自对话的建议"}</span>
                          <p>{proposal.title}</p>
                          {proposal.reason && <span className="proposal-reason">{proposal.reason}</span>}
                          <div className="proposal-actions">
                            <button className="accept" onClick={() => acceptProposal(proposal)}>{proposal.relation === "refinement" ? "替换原查询" : "添加"}</button>
                            <button onClick={() => editProposal(proposal)}>编辑</button>
                            <button onClick={() => dismissProposal(proposal)}>忽略</button>
                          </div>
                        </div>
                      </div>
                    ))}
                    <button className="add-query" onClick={() => addQuery(topic.id)}>+ 添加查询</button>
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
                <span className="suggested-badge">建议</span>
                <div className="inline-proposal-actions">
                  <button onClick={() => acceptProposal(proposal)}>添加</button>
                  <button onClick={() => editProposal(proposal)}>编辑</button>
                  <button onClick={() => dismissProposal(proposal)}>忽略</button>
                </div>
              </div>
            </article>
          ))}
        </div>

        <button className="add-topic" onClick={() => addTopic()}>+ 添加概念</button>
        {archivedTopics.length > 0 && <div className="archive-note">已归档 {archivedTopics.length} 个概念</div>}
      </section>

      <aside className="chat-panel" aria-label="AI chat">
        <header className="chat-header">
          <div className="ai-orb">A</div>
          <div>
            <h2>设计伙伴</h2>
            <span>基于当前工作区</span>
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
              <span>{proposals.length}</span> 条待确认建议在工作区 ↗
            </button>
          )}
        </div>

        <form className="composer" onSubmit={submitChat}>
          <textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="讨论设计意图，或明确修改探索计划……" aria-label="给设计伙伴发送消息" />
          <div className="composer-footer">
            <button type="button" className="attach-button" aria-label="Attach brief">＋</button>
            <button type="submit" className="send-button" disabled={!message.trim()}>发送 ↗</button>
          </div>
        </form>
      </aside>

      {modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setModal(null);
        }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-label={modal === "brief" ? "项目任务书" : "探索总结"}>
            <button className="modal-close" onClick={() => setModal(null)} aria-label="Close">×</button>
            {modal === "brief" ? (
              <>
                <span className="section-label">项目任务书</span>
                <h2>{project.title}</h2>
                <p>{project.brief}</p>
              </>
            ) : (
              <>
                <span className="section-label">设计探索总结</span>
                <h2>当前方向</h2>
                {savedEvidence.length ? savedEvidence.map((item) => (
                  <div className="summary-item" key={`${item.id}-${item.topic}`}>
                    <span>{item.topic}</span>
                    <strong>{item.strategyZh || item.strategy}</strong>
                    <p>{item.intentionZh || item.intention}</p>
                    <a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.project} ↗</a>
                  </div>
                )) : <p className="empty-summary">在工作区收藏先例后，系统会据此生成来源可追溯的探索总结。</p>}
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
