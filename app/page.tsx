"use client";

/* eslint-disable @next/next/no-img-element -- report images are dynamic corpus and web evidence URLs */

import {
  CSSProperties,
  FormEvent,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EvidenceCard, EvidenceDetail } from "../components/evidence";
import { MarkdownMessage } from "../components/chat-message";
import { ChatPanel } from "../components/chat-panel";
import { EvidenceWaterfall } from "../components/evidence-waterfall";
import {
  BATCH_SIZE,
  evidenceSource,
  searchCorpus,
  visibleEvidenceForQuery,
} from "../lib/retrieval";
import {
  UI_STORAGE_KEY,
  WORKSPACE_STORAGE_KEY,
  readUiState,
  readWorkspaceState,
  writeUiState,
  writeWorkspaceState,
} from "../lib/workspace-storage";
import { applyWorkspaceOperationBatch, workspaceOperationLabel } from "../lib/workspace-operations";
import { loadProjectDetail, peekProjectDetail } from "../lib/project-details";
import type {
  ChatMessage,
  CommandBundle,
  CorpusItem,
  Decision,
  Evidence,
  EvidenceAnnotation,
  EvidenceCitation,
  EvidenceDetailSelection,
  EvidenceDocument,
  ExploreQuery,
  ExplorationReport,
  ProjectState,
  Proposal,
  Topic,
  WorkspaceOperation,
} from "../lib/types";

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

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
  const [commandBundles, setCommandBundles] = useState<CommandBundle[]>([]);
  const [message, setMessage] = useState("");
  const [modal, setModal] = useState<"brief" | "report" | null>(null);
  const [openTopicMenu, setOpenTopicMenu] = useState<string | null>(null);
  const [corpusStatus, setCorpusStatus] = useState("正在载入案例库…");
  const [stateReady, setStateReady] = useState(false);
  const [initialising, setInitialising] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBrief, setDraftBrief] = useState("");
  const [draftInstruction, setDraftInstruction] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatCitations, setChatCitations] = useState<EvidenceCitation[]>([]);
  const [workspacePercent, setWorkspacePercent] = useState(70);
  const [expandedQueries, setExpandedQueries] = useState<Record<string, boolean>>({});
  const [queryCanvasHeights, setQueryCanvasHeights] = useState<Record<string, number>>({});
  const [loadingMoreQueries, setLoadingMoreQueries] = useState<Record<string, boolean>>({});
  const [exhaustedSourceKeys, setExhaustedSourceKeys] = useState<Record<string, boolean>>({});
  const [detailSelection, setDetailSelection] = useState<EvidenceDetailSelection | null>(null);
  const [reportSummary, setReportSummary] = useState("");
  const [reportData, setReportData] = useState<ExplorationReport | null>(null);
  const [reportIncludeAll, setReportIncludeAll] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const draggedEvidence = useRef<{ queryId: string; evidenceId: string } | null>(null);
  const [uiReady, setUiReady] = useState(false);
  const shellRef = useRef<HTMLElement>(null);
  const chatThreadRef = useRef<HTMLDivElement>(null);
  const chatContentRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatPinnedToBottom = useRef(true);
  const proposalRef = useRef<HTMLDivElement>(null);
  const evidencePlannerVersions = useRef<Map<string, number>>(new Map());
  const loadingMoreRef = useRef<Set<string>>(new Set());
  const exhaustedSources = useRef<Set<string>>(new Set());
  const webSearchRounds = useRef<Map<string, number>>(new Map());
  const topicsRef = useRef<Topic[]>([]);
  const importProjectRef = useRef<HTMLInputElement>(null);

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
    const frame = window.requestAnimationFrame(() => {
      const state = readUiState(window.localStorage);
      if (typeof state?.workspacePercent === "number") setWorkspacePercent(clamp(state.workspacePercent, 52, 82));
      if (state?.expandedQueries && typeof state.expandedQueries === "object") setExpandedQueries(state.expandedQueries);
      if (state?.queryCanvasHeights && typeof state.queryCanvasHeights === "object") setQueryCanvasHeights(state.queryCanvasHeights);
      setUiReady(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!uiReady) return;
    writeUiState(window.localStorage, {
      workspacePercent,
      expandedQueries,
      queryCanvasHeights,
    });
  }, [expandedQueries, queryCanvasHeights, uiReady, workspacePercent]);

  useEffect(() => {
    topicsRef.current = topics;
  }, [topics]);

  useEffect(() => {
    const thread = chatThreadRef.current;
    const content = chatContentRef.current;
    if (!thread || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (chatPinnedToBottom.current) {
        thread.scrollTop = thread.scrollHeight;
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [project]);

  useEffect(() => {
    if (!chatPinnedToBottom.current) return;
    window.requestAnimationFrame(() => {
      const thread = chatThreadRef.current;
      if (thread) thread.scrollTop = thread.scrollHeight;
    });
  }, [chatBusy, messages]);

  useEffect(() => {
    if (!openTopicMenu) return;
    const closeMenu = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".topic-line")) setOpenTopicMenu(null);
    };
    window.addEventListener("pointerdown", closeMenu);
    return () => window.removeEventListener("pointerdown", closeMenu);
  }, [openTopicMenu]);

  useEffect(() => {
    if (!modal) return;
    const closeModalOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModal(null);
    };
    window.addEventListener("keydown", closeModalOnEscape);
    return () => window.removeEventListener("keydown", closeModalOnEscape);
  }, [modal]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const state = readWorkspaceState(window.localStorage);
      if (state?.project?.brief) setProject(state.project);
      if (Array.isArray(state?.topics)) setTopics(state.topics);
      if (Array.isArray(state?.archivedTopics)) setArchivedTopics(state.archivedTopics);
      if (Array.isArray(state?.proposals)) setProposals(state.proposals);
      if (Array.isArray(state?.dismissedSuggestions)) setDismissedSuggestions(state.dismissedSuggestions);
      if (Array.isArray(state?.decisions)) setDecisions(state.decisions);
      if (Array.isArray(state?.messages)) setMessages(state.messages);
      if (Array.isArray(state?.commandBundles)) setCommandBundles(state.commandBundles);
      setStateReady(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!stateReady) return;
    writeWorkspaceState(window.localStorage, {
      topics,
      project,
      archivedTopics,
      proposals,
      dismissedSuggestions,
      decisions,
      messages: messages.map((entry) => ({ id: entry.id, role: entry.role, text: entry.text, commandBundleId: entry.commandBundleId, citations: entry.citations })),
      commandBundles,
    });
  }, [archivedTopics, commandBundles, decisions, dismissedSuggestions, messages, project, proposals, stateReady, topics]);

  useEffect(() => {
    const activeTopicIds = new Set(topics.map((topic) => topic.id));
    const activeQueryIds = new Set(topics.flatMap((topic) => topic.queries.map((query) => query.id)));
    const timeout = window.setTimeout(() => {
      setProposals((items) => items.filter((proposal) =>
        (!proposal.topicId || activeTopicIds.has(proposal.topicId))
        && (!proposal.queryId || activeQueryIds.has(proposal.queryId)),
      ));
    }, 0);
    return () => window.clearTimeout(timeout);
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

  const annotatedEvidence = useMemo(
    () => topics.flatMap((topic) => topic.queries.flatMap((query) => query.evidence
      .filter((item) => item.annotations?.length)
      .map((item) => ({
        id: item.id,
        project: item.project,
        strategy: item.strategy,
        intention: item.intention,
        quote: item.quote,
        annotations: item.annotations,
        topic: topic.name,
        query: query.text,
      })))),
    [topics],
  );

  const retrievedEvidenceIndex = useMemo(
    () => topics.flatMap((topic) => topic.queries
      .filter((query) => query.evidence.some((item) => !item.rejected))
      .map((query) => ({
        topicId: topic.id,
        topic: topic.name,
        queryId: query.id,
        query: query.text,
        evidence: query.evidence.filter((item) => !item.rejected).map((item) => ({
          id: item.id,
          project: item.project,
          strategy: item.strategy,
          intention: item.intention,
          quote: item.quote,
          saved: Boolean(item.saved),
          annotated: Boolean(item.annotations?.length),
        })),
      }))),
    [topics],
  );

  const reportEvidence = useMemo(
    () => topics.flatMap((topic) => topic.queries.flatMap((query) => query.evidence
      .filter((item) => !item.rejected && (reportIncludeAll || item.saved || item.annotations?.length))
      .map((item) => ({ ...item, topic: topic.name, query: query.text })))),
    [reportIncludeAll, topics],
  );

  const detailEvidence = useMemo(() => {
    if (!detailSelection) return null;
    const topic = topics.find((item) => item.id === detailSelection.topicId);
    const query = topic?.queries.find((item) => item.id === detailSelection.queryId);
    const evidence = query?.evidence.find((item) => item.id === detailSelection.evidenceId);
    return topic && query && evidence ? { topic, query, evidence } : null;
  }, [detailSelection, topics]);

  const evidenceDocument = (topicId: string, queryId: string, item: Evidence): EvidenceDocument => {
    const topic = topics.find((entry) => entry.id === topicId);
    const query = topic?.queries.find((entry) => entry.id === queryId);
    const cachedDetail = peekProjectDetail(item.projectId);
    const snapshotVersion = item.capturedAt || (item.sourceKind === "web" ? "web-current" : "curated-v1");
    return {
      documentId: `${item.sourceKind ?? "local"}:${item.projectId}:${snapshotVersion}`,
      snapshotVersion,
      evidenceId: item.id,
      projectId: item.projectId,
      project: item.project,
      topicId,
      topic: topic?.name ?? "",
      queryId,
      query: query?.text ?? "",
      strategy: item.strategyZh || item.strategy,
      intention: item.intentionZh || item.intention,
      quote: item.quote,
      sourceUrl: item.sourceUrl,
      sourceKind: item.sourceKind ?? "local",
      capturedAt: item.capturedAt,
      fullText: cachedDetail?.fullText || item.fullText || item.quote,
      images: [
        ...(cachedDetail?.images ?? []),
        ...[item.imageUrl, ...(item.imageUrls ?? [])].filter(Boolean).map((url) => ({
          url,
          description: "",
          license: item.imageLicense,
          artist: item.imageArtist,
        })),
      ].filter((image, index, images) => images.findIndex((candidate) => candidate.url === image.url) === index),
      annotations: item.annotations ?? [],
    };
  };

  const recordDecision = (type: string, detail: string) => {
    setDecisions((items) => [...items, { id: makeId("decision"), type, detail, createdAt: Date.now() }].slice(-40));
  };

  const citeEvidence = (topicId: string, queryId: string, item: Evidence, selectedQuote?: string) => {
    const document = evidenceDocument(topicId, queryId, item);
    const citation: EvidenceCitation = {
      id: makeId("citation"),
      topicId,
      queryId,
      evidenceId: item.id,
      project: item.project,
      strategy: item.strategyZh || item.strategy,
      intention: item.intentionZh || item.intention,
      quote: item.quote,
      sourceUrl: item.sourceUrl,
      selectedQuote,
      documentId: document.documentId,
    };
    setChatCitations((items) => {
      const withoutDuplicate = items.filter((entry) => !(
        entry.evidenceId === citation.evidenceId && entry.selectedQuote === citation.selectedQuote
      ));
      return [...withoutDuplicate, citation].slice(-5);
    });
    recordDecision("evidence_cited", `${item.project}${selectedQuote ? `: ${selectedQuote.slice(0, 80)}` : ""}`);
    chatPinnedToBottom.current = true;
    window.requestAnimationFrame(() => chatThreadRef.current?.scrollTo({ top: chatThreadRef.current.scrollHeight, behavior: "smooth" }));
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

  const startPanelResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!shellRef.current) return;
    event.preventDefault();
    const rect = shellRef.current.getBoundingClientRect();
    const move = (pointer: PointerEvent) => {
      setWorkspacePercent(clamp(((pointer.clientX - rect.left) / rect.width) * 100, 52, 82));
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      document.body.classList.remove("is-resizing-panels");
    };
    document.body.classList.add("is-resizing-panels");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
  };

  const startQueryCanvasResize = (event: ReactPointerEvent<HTMLButtonElement>, queryId: string) => {
    event.preventDefault();
    const shell = event.currentTarget.parentElement;
    if (!shell) return;
    const startY = event.clientY;
    const startHeight = shell.getBoundingClientRect().height;
    const maxHeight = Math.min(window.innerHeight * 0.82, 920);
    let nextHeight = startHeight;
    const move = (pointer: PointerEvent) => {
      nextHeight = clamp(startHeight + pointer.clientY - startY, 300, maxHeight);
      shell.style.setProperty("--query-canvas-height", `${nextHeight}px`);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      setQueryCanvasHeights((items) => ({ ...items, [queryId]: Math.round(nextHeight) }));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
  };

  const toggleQueryCanvas = (queryId: string) => {
    setExpandedQueries((items) => ({ ...items, [queryId]: !items[queryId] }));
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

  const runQuery = async (topicId: string, queryId: string, forcedMode?: "local" | "web") => {
    const topic = topics.find((item) => item.id === topicId);
    const query = topic?.queries.find((item) => item.id === queryId);
    if (!topic || !query || query.status === "running") return;

    const sourceMode = forcedMode ?? query.sourceMode ?? "local";

    setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
    evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
    const sourceKey = `${queryId}:${sourceMode}`;
    exhaustedSources.current.delete(sourceKey);
    if (sourceMode === "web") {
      webSearchRounds.current.set(sourceKey, 0);
    }
    setExhaustedSourceKeys((items) => ({ ...items, [sourceKey]: false }));
    patchQuery(queryId, (item) => ({ ...item, sourceMode, savedView: false, status: "running" }));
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

    let rawResults: Evidence[] = [];
    if (sourceMode === "web") {
      try {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const searchRound = webSearchRounds.current.get(sourceKey) ?? attempt;
          const response = await fetch("/api/web-search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query: query.text, retrievalQueryEn: retrievalTextEn, limit: BATCH_SIZE, searchRound }),
          });
          if (!response.ok) throw new Error(`Web search returned ${response.status}`);
          const payload = await response.json();
          rawResults = Array.isArray(payload.evidence) ? payload.evidence : [];
          webSearchRounds.current.set(sourceKey, Number.isFinite(payload.nextRound) ? Number(payload.nextRound) : searchRound + 1);
          if (payload.hasMore === false) {
            exhaustedSources.current.add(sourceKey);
            setExhaustedSourceKeys((items) => ({ ...items, [sourceKey]: true }));
          }
          if (rawResults.length || payload.hasMore === false) break;
        }
      } catch {
        rawResults = [];
      }
    } else {
      rawResults = corpus.length
        ? searchCorpus(corpus, retrievalTextEn, 64).map((item) => ({ ...item, sourceKind: "local" as const, verificationStatus: "curated" as const }))
        : [];
    }
    const translated = await translateEvidence(rawResults);
    const existing = new Map(query.evidence.map((item) => [item.id, item]));
    const results = translated.map((item) => ({
      ...item,
      saved: existing.get(item.id)?.saved,
      rejected: existing.get(item.id)?.rejected,
      annotations: existing.get(item.id)?.annotations,
      annotationDisplay: existing.get(item.id)?.annotationDisplay,
    }));
    const merged = [
      ...query.evidence.filter((item) => evidenceSource(item) !== sourceMode),
      ...results,
    ];
    const firstBatch = results.filter((item) => !item.rejected).slice(0, BATCH_SIZE);
    await Promise.all(firstBatch.filter((item) => item.sourceKind !== "web").map((item) => loadProjectDetail(item.projectId).catch(() => null)));
    patchQuery(queryId, (item) => ({
      ...item,
      sourceMode,
      retrievalTextEn,
      lastRunText: query.text.trim(),
      status: "complete",
      evidence: merged,
      visibleEvidenceIds: firstBatch.map((entry) => entry.id),
      seenEvidenceIds: firstBatch.map((entry) => entry.id),
      savedView: false,
    }));
    if (firstBatch.length) {
      setExpandedQueries((items) => ({ ...items, [queryId]: true }));
    }
    recordDecision("query_run", `${topic.name}: ${query.text}`);
    if (firstBatch.length) requestEvidenceAssessment(topic, { ...query, retrievalTextEn, evidence: firstBatch }, firstBatch);
  };

  const switchQuerySource = (_topicId: string, queryId: string, sourceMode: "local" | "web") => {
    const query = topics.flatMap((topic) => topic.queries).find((item) => item.id === queryId);
    if (!query || query.status === "running") return;
    const cached = query.evidence.filter((item) => evidenceSource(item) === sourceMode && !item.rejected);
    if (!cached.length) {
      patchQuery(queryId, (item) => ({
        ...item,
        sourceMode,
        status: "idle",
        savedView: false,
        visibleEvidenceIds: [],
      }));
      return;
    }
    patchQuery(queryId, (item) => ({
      ...item,
      sourceMode,
      status: "complete",
      savedView: false,
      visibleEvidenceIds: cached.slice(0, BATCH_SIZE).map((entry) => entry.id),
      seenEvidenceIds: [...new Set([...(item.seenEvidenceIds ?? []), ...cached.slice(0, BATCH_SIZE).map((entry) => entry.id)])],
    }));
    setExpandedQueries((items) => ({ ...items, [queryId]: true }));
  };

  const fetchMoreWebEvidence = async (topicId: string, queryId: string, revealResults: boolean) => {
    const sourceKey = `${queryId}:web`;
    if (loadingMoreRef.current.has(sourceKey) || exhaustedSources.current.has(sourceKey)) return;
    const topic = topicsRef.current.find((item) => item.id === topicId);
    const query = topic?.queries.find((item) => item.id === queryId);
    if (!topic || !query || query.status === "running") return;

    loadingMoreRef.current.add(sourceKey);
    setLoadingMoreQueries((items) => ({ ...items, [queryId]: true }));
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const latestQuery = topicsRef.current
          .find((item) => item.id === topicId)?.queries.find((item) => item.id === queryId);
        if (!latestQuery) return;
        const existingUrls = latestQuery.evidence
          .filter((item) => evidenceSource(item) === "web")
          .map((item) => item.sourceUrl)
          .filter(Boolean);
        const searchRound = webSearchRounds.current.get(sourceKey) ?? 1;
        const response = await fetch("/api/web-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: latestQuery.text,
            retrievalQueryEn: latestQuery.retrievalTextEn ?? latestQuery.text,
            limit: BATCH_SIZE,
            excludeUrls: existingUrls,
            searchRound,
          }),
        });
        if (!response.ok) throw new Error(`Web search returned ${response.status}`);
        const payload = await response.json();
        webSearchRounds.current.set(sourceKey, Number.isFinite(payload.nextRound) ? Number(payload.nextRound) : searchRound + 1);
        const rawResults: Evidence[] = Array.isArray(payload.evidence) ? payload.evidence : [];
        const translated = await translateEvidence(rawResults);
        const currentQuery = topicsRef.current
          .find((item) => item.id === topicId)?.queries.find((item) => item.id === queryId);
        if (!currentQuery) return;
        const existingById = new Map(currentQuery.evidence.map((item) => [item.id, item]));
        const existingUrlSet = new Set(existingUrls);
        const incoming = translated
          .filter((item) => !existingById.has(item.id) && !existingUrlSet.has(item.sourceUrl))
          .map((item) => ({
            ...item,
            saved: existingById.get(item.id)?.saved,
            rejected: existingById.get(item.id)?.rejected,
            annotations: existingById.get(item.id)?.annotations,
            annotationDisplay: existingById.get(item.id)?.annotationDisplay,
          }));
        if (incoming.length) {
          patchQuery(queryId, (item) => {
            const visible = new Set(item.visibleEvidenceIds ?? []);
            const reveal = revealResults ? incoming.filter((entry) => !entry.rejected).slice(0, BATCH_SIZE) : [];
            reveal.forEach((entry) => visible.add(entry.id));
            return {
              ...item,
              evidence: [...item.evidence, ...incoming],
              visibleEvidenceIds: [...visible],
              seenEvidenceIds: [...new Set([...(item.seenEvidenceIds ?? []), ...reveal.map((entry) => entry.id)])],
            };
          });
          if (payload.hasMore === false) {
            exhaustedSources.current.add(sourceKey);
            setExhaustedSourceKeys((items) => ({ ...items, [sourceKey]: true }));
          }
          return;
        }
        if (payload.hasMore === false) {
          exhaustedSources.current.add(sourceKey);
          setExhaustedSourceKeys((items) => ({ ...items, [sourceKey]: true }));
          return;
        }
      }
    } catch {
      // A transient network failure is not evidence that the source has been exhausted.
    } finally {
      loadingMoreRef.current.delete(sourceKey);
      setLoadingMoreQueries((items) => ({ ...items, [queryId]: false }));
    }
  };

  const appendNextEvidencePage = async (topicId: string, queryId: string) => {
    const query = topicsRef.current
      .find((item) => item.id === topicId)?.queries.find((item) => item.id === queryId);
    if (!query || query.savedView || query.status === "running") return;
    const sourceMode = query.sourceMode ?? "local";
    const visible = new Set(query.visibleEvidenceIds ?? []);
    const pool = query.evidence.filter((item) => !item.rejected && evidenceSource(item) === sourceMode);
    const next = pool.filter((item) => !visible.has(item.id)).slice(0, BATCH_SIZE);

    if (next.length) {
      patchQuery(queryId, (item) => ({
        ...item,
        visibleEvidenceIds: [...new Set([...(item.visibleEvidenceIds ?? []), ...next.map((entry) => entry.id)])],
        seenEvidenceIds: [...new Set([...(item.seenEvidenceIds ?? []), ...next.map((entry) => entry.id)])],
      }));
      if (sourceMode === "local") {
        void Promise.all(next.map((item) => loadProjectDetail(item.projectId).catch(() => null)));
      }
      const sourceVisibleCount = pool.filter((item) => visible.has(item.id)).length;
      const remaining = pool.length - sourceVisibleCount - next.length;
      if (sourceMode === "web" && remaining <= BATCH_SIZE * 2) {
        void fetchMoreWebEvidence(topicId, queryId, false);
      }
      return;
    }

    if (sourceMode === "web") {
      await fetchMoreWebEvidence(topicId, queryId, true);
    }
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
          annotatedEvidence: annotatedEvidence.slice(-12),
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

  const addEvidenceAnnotation = (
    queryId: string,
    evidenceId: string,
    annotation: Omit<EvidenceAnnotation, "id" | "evidenceId" | "createdAt">,
  ) => {
    const annotationId = makeId("annotation");
    const next: EvidenceAnnotation = {
      ...annotation,
      id: annotationId,
      evidenceId,
      createdAt: Number(annotationId.split("-")[1]) || 0,
    };
    patchQuery(queryId, (query) => ({
      ...query,
      evidence: query.evidence.map((item) => item.id === evidenceId ? {
        ...item,
        annotations: [...(item.annotations ?? []), next],
        annotationDisplay: item.annotationDisplay ?? "all",
      } : item),
    }));
    recordDecision("evidence_annotated", `${evidenceId}: ${next.note}`);
  };

  const promptCaseAnnotation = (queryId: string, evidenceId: string) => {
    const note = window.prompt("写下你对这个案例的判断");
    if (!note?.trim()) return;
    addEvidenceAnnotation(queryId, evidenceId, { type: "case", note: note.trim() });
  };

  const toggleAnnotationDisplay = (queryId: string, evidenceId: string) => {
    patchQuery(queryId, (query) => ({
      ...query,
      evidence: query.evidence.map((item) => item.id === evidenceId ? {
        ...item,
        annotationDisplay: item.annotationDisplay === "latest" ? "all" : "latest",
      } : item),
    }));
  };

  const reorderEvidence = (queryId: string, sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    patchQuery(queryId, (query) => {
      const sourceIndex = query.evidence.findIndex((item) => item.id === sourceId);
      const targetIndex = query.evidence.findIndex((item) => item.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) return query;
      const evidence = [...query.evidence];
      const [moved] = evidence.splice(sourceIndex, 1);
      evidence.splice(targetIndex, 0, moved);
      return { ...query, evidence };
    });
    recordDecision("evidence_reordered", `${queryId}: ${sourceId} -> ${targetId}`);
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

  const archiveQuery = (queryId: string) => {
    evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
    setTopics((items) => items.map((topic) => ({
      ...topic,
      queries: topic.queries.filter((query) => query.id !== queryId),
    })));
    setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
    setExpandedQueries((items) => ({ ...items, [queryId]: false }));
    if (detailSelection?.queryId === queryId) setDetailSelection(null);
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
    if (detailSelection?.topicId === topicId) setDetailSelection(null);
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
    setCommandBundles([]);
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
      const candidates = Array.isArray(plan.candidateTopics) ? plan.candidateTopics.filter((item: unknown) => typeof item === "string" && item.trim()) : [];
      const commandBundleId = candidates.length ? makeId("command-bundle") : undefined;
      if (commandBundleId) setCommandBundles([{
        id: commandBundleId,
        status: "pending",
        operations: candidates.map((title: string) => ({ id: makeId("command"), selected: true, type: "propose_topic", title: title.trim() })),
      }]);
      setMessages([{
        id: makeId("message"),
        role: "assistant",
        text: plan.assistant || (candidates.length ? "我从任务书中识别出一些候选探索方向。你可以在下方直接选择并确认。" : "任务书已建立。请告诉我当前最关心和暂不考虑的方向。"),
        fresh: true,
        commandBundleId,
      }]);
    } catch {
      setMessages([{ id: makeId("message"), role: "assistant", text: "任务书已保存。智能解析暂不可用，你仍可手动添加概念和查询。", fresh: true }]);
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
    setCommandBundles([]);
    setDraftTitle("");
    setDraftBrief("");
    setDraftInstruction("");
    setExpandedQueries({});
    setQueryCanvasHeights({});
    setLoadingMoreQueries({});
    setExhaustedSourceKeys({});
    exhaustedSources.current.clear();
    webSearchRounds.current.clear();
    setDetailSelection(null);
    setChatCitations([]);
    setReportSummary("");
    setReportData(null);
    window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    window.localStorage.removeItem(UI_STORAGE_KEY);
  };

  const applyWorkspaceOperations = (operations: WorkspaceOperation[]) => {
    if (!operations.length) return;
    const result = applyWorkspaceOperationBatch(
      { topics, archivedTopics, proposals },
      operations,
      { makeId },
    );
    result.archivedQueryIds.forEach((queryId) => {
      evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
    });
    const activeTopicIds = new Set(result.topics.map((topic) => topic.id));
    const activeQueryIds = new Set(result.topics.flatMap((topic) => topic.queries.map((query) => query.id)));
    setTopics(result.topics);
    setArchivedTopics(result.archivedTopics);
    setProposals(result.proposals);
    setDecisions((items) => [...items, ...result.decisions].slice(-60));
    if (detailSelection && (!activeTopicIds.has(detailSelection.topicId) || !activeQueryIds.has(detailSelection.queryId))) {
      setDetailSelection(null);
    }
    if (result.topics.some((topic) => topic.fresh)) {
      window.setTimeout(() => setTopics((items) => items.map((topic) => ({ ...topic, fresh: false }))), 900);
    }
  };
  const toggleCommand = (bundleId: string, operationId: string) => {
    setCommandBundles((items) => items.map((bundle) => bundle.id === bundleId ? {
      ...bundle,
      operations: bundle.operations.map((operation) => operation.id === operationId
        ? { ...operation, selected: !operation.selected }
        : operation),
    } : bundle));
  };

  const cancelCommandBundle = (bundleId: string) => {
    setCommandBundles((items) => items.map((bundle) => bundle.id === bundleId
      ? { ...bundle, status: "cancelled" }
      : bundle));
    recordDecision("chat_action_bundle_cancelled", bundleId);
  };

  const confirmCommandBundle = (bundleId: string, selectAll = false) => {
    const bundle = commandBundles.find((item) => item.id === bundleId);
    if (!bundle || bundle.status !== "pending") return;
    const chosen = bundle.operations
      .filter((operation) => selectAll || operation.selected)
      .map((operation) => ({
        type: operation.type === "propose_topic"
          ? "add_topic"
          : operation.type === "propose_query"
            ? "add_query"
            : operation.type,
        title: operation.title,
        targetTopicId: operation.targetTopicId,
        targetTopicName: operation.targetTopicName,
        targetQueryId: operation.targetQueryId,
        reason: operation.reason,
      })) as WorkspaceOperation[];
    if (!chosen.length) return;
    applyWorkspaceOperations(chosen);
    setCommandBundles((items) => items.map((item) => item.id === bundleId
      ? { ...item, status: "applied", operations: item.operations.map((operation) => selectAll ? { ...operation, selected: true } : operation) }
      : item));
    recordDecision("chat_action_bundle_applied", chosen.map(workspaceOperationLabel).join(" | "));
  };

  const submitChat = async (event: FormEvent) => {
    event.preventDefault();
    const text = message.trim();
    if (!text || chatBusy) return;
    const cited = [...chatCitations];
    setMessages((items) => [...items, { id: makeId("message"), role: "user", text, citations: cited }]);
    setMessage("");
    setChatCitations([]);
    setChatBusy(true);
    chatPinnedToBottom.current = true;

    try {
      const referencedIds = new Set([
        ...cited.map((citation) => citation.evidenceId),
        ...messages.slice(-12).flatMap((entry) => (entry.citations ?? []).map((citation) => citation.evidenceId)),
        ...(detailEvidence ? [detailEvidence.evidence.id] : []),
      ]);
      const evidenceDocuments = topics.flatMap((topic) => topic.queries.flatMap((query) => query.evidence
        .filter((item) => referencedIds.has(item.id))
        .map((item) => evidenceDocument(topic.id, query.id, item))));
      const activeEvidenceDocumentId = detailEvidence
        ? evidenceDocument(detailEvidence.topic.id, detailEvidence.query.id, detailEvidence.evidence).documentId
        : undefined;
      const response = await fetch("/api/planner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          projectBrief: project?.brief ?? "",
          history: messages.slice(-12).map((entry) => ({ role: entry.role, text: entry.text, referencedEvidence: entry.citations ?? [] })),
          topics: topics.map((topic) => ({
            id: topic.id,
            name: topic.name,
            queries: topic.queries.map((query) => ({ id: query.id, text: query.text, status: query.status })),
          })),
          retrievedEvidenceIndex,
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
          annotatedEvidence: annotatedEvidence.slice(-12),
          archivedTopics: archivedTopics.map((topic) => ({ id: topic.id, name: topic.name })),
          dismissedSuggestions,
          decisions: decisions.slice(-16),
          referencedEvidence: cited,
          evidenceDocuments,
          activeEvidenceDocumentId,
        }),
      });
      const plan = await response.json();
      const operations = Array.isArray(plan.operations) ? plan.operations as WorkspaceOperation[] : [];
      const responseId = makeId("message");
      const commandBundleId = operations.length ? makeId("command-bundle") : undefined;
      if (commandBundleId) {
        setCommandBundles((items) => [...items, {
          id: commandBundleId,
          status: "pending",
          operations: operations.map((operation) => ({ ...operation, id: makeId("command"), selected: true })),
        }]);
      }
      setMessages((items) => [...items, {
        id: responseId,
        role: "assistant",
        text: typeof plan.assistant === "string" ? plan.assistant : "我暂时无法安全地理解这项请求，因此没有修改工作区。",
        fresh: true,
        commandBundleId,
      }]);
    } catch {
      const responseId = makeId("message");
      setMessages((items) => [...items, {
        id: responseId,
        role: "assistant",
        text: "设计伙伴暂时不可用，工作区没有发生变化。",
        fresh: true,
      }]);
    } finally {
      setChatBusy(false);
    }
  };

  const generateReportSummary = async () => {
    setReportBusy(true);
    try {
      const includedEvidence = reportIncludeAll ? reportEvidence : savedEvidence;
      const response = await fetch("/api/planner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "synthesis",
          projectBrief: project?.brief ?? "",
          topics: topics.map((topic) => ({
            id: topic.id,
            name: topic.name,
            queries: topic.queries.map((query) => ({ id: query.id, text: query.text, status: query.status })),
          })),
          savedEvidence: includedEvidence.map((item) => ({
            id: item.id,
            project: item.project,
            strategy: item.strategyZh || item.strategy,
            intention: item.intentionZh || item.intention,
            quote: item.quote,
          })),
          annotatedEvidence,
        }),
      });
      const payload = await response.json();
      setReportSummary(typeof payload.summary === "string" ? payload.summary : "");
      setReportData(payload.report && typeof payload.report === "object" ? payload.report as ExplorationReport : null);
    } catch {
      setReportSummary("总结生成暂时不可用。下方仍保留当前探索计划、案例证据、来源与用户批注，可直接编辑后导出。");
    } finally {
      setReportBusy(false);
    }
  };

  const openReport = () => {
    setModal("report");
    if (!reportSummary) void generateReportSummary();
  };

  const exportWorkspaceJson = () => {
    const payload = {
      format: "precedent-studio-workspace",
      version: 1,
      exportedAt: new Date().toISOString(),
      project,
      topics,
      archivedTopics,
      proposals,
      dismissedSuggestions,
      decisions,
      messages: messages.map(({ id, role, text, commandBundleId, citations }) => ({ id, role, text, commandBundleId, citations })),
      commandBundles,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(project?.title || "precedent-exploration").replace(/[\\/:*?"<>|]/g, "-")}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importWorkspaceJson = async (file?: File) => {
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      if (payload?.format !== "precedent-studio-workspace" || !payload.project?.brief || !Array.isArray(payload.topics)) {
        throw new Error("Invalid workspace file");
      }
      setProject(payload.project);
      setTopics(payload.topics);
      setArchivedTopics(Array.isArray(payload.archivedTopics) ? payload.archivedTopics : []);
      setProposals(Array.isArray(payload.proposals) ? payload.proposals : []);
      setDismissedSuggestions(Array.isArray(payload.dismissedSuggestions) ? payload.dismissedSuggestions : []);
      setDecisions(Array.isArray(payload.decisions) ? payload.decisions : []);
      setMessages(Array.isArray(payload.messages) ? payload.messages : []);
      setCommandBundles(Array.isArray(payload.commandBundles) ? payload.commandBundles : []);
      setExpandedQueries({});
      setQueryCanvasHeights({});
      setLoadingMoreQueries({});
      setExhaustedSourceKeys({});
      exhaustedSources.current.clear();
      webSearchRounds.current.clear();
      setDetailSelection(null);
      setReportSummary("");
      setReportData(null);
    } catch {
      window.alert("无法读取该工作区文件。请选择由 Precedent Studio 导出的 JSON 文件。");
    } finally {
      if (importProjectRef.current) importProjectRef.current.value = "";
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

  const renderProposalCard = (proposal: Proposal, attachRef = false) => (
    <div className="proposal-card" key={proposal.id} ref={attachRef ? proposalRef : undefined}>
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
  );

  return (
    <main
      className="app-shell"
      ref={shellRef}
      style={{ "--workspace-percent": `${workspacePercent}%` } as CSSProperties}
    >
      <section className="workspace" aria-label="先例探索工作区">
        <header className="workspace-header">
          <div>
            <span className="eyebrow">Precedent Studio</span>
            <h1>先例探索工作区</h1>
          </div>
          <div className="header-actions">
            <span className="corpus-status">{corpusStatus}</span>
            <button className="quiet-button" onClick={openReport}>导出报告</button>
            <button className="quiet-button" onClick={() => importProjectRef.current?.click()}>导入项目</button>
            <input
              ref={importProjectRef}
              className="visually-hidden"
              type="file"
              accept="application/json,.json"
              onChange={(event) => void importWorkspaceJson(event.target.files?.[0])}
            />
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

        <div className="topics-list plan-view">
          {topics.map((topic) => {
            const topicProposals = proposals.filter((proposal) => proposal.topicId === topic.id && !proposal.queryId);
            return (
              <article className={`topic ${topic.fresh ? "topic-enter" : ""} ${openTopicMenu === topic.id ? "topic-menu-open" : ""}`} key={topic.id}>
                <div className="topic-line">
                  <button className="topic-heading" onClick={() => toggleTopic(topic.id)} aria-expanded={topic.expanded}>
                    <span className={`chevron ${topic.expanded ? "open" : ""}`}>›</span>
                    <span>{topic.name}</span>
                    <span className="topic-count">{topic.queries.length} 个查询</span>
                  </button>
                  <button
                    className="topic-menu"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => setOpenTopicMenu((current) => current === topic.id ? null : topic.id)}
                    aria-label={`${topic.name} 的操作菜单`}
                    aria-expanded={openTopicMenu === topic.id}
                  >•••</button>
                  {openTopicMenu === topic.id && (
                    <div className="topic-action-menu" role="menu" onPointerDown={(event) => event.stopPropagation()}>
                      <button onClick={() => renameTopic(topic.id)}>重命名</button>
                      <button onClick={() => { addQuery(topic.id); setOpenTopicMenu(null); }}>添加查询</button>
                      <button className="archive-action" onClick={() => archiveTopic(topic.id)}>归档</button>
                    </div>
                  )}
                </div>

                {topic.expanded && (
                  <div className="topic-content">
                    {topic.queries.map((query, queryIndex) => {
                      const poolEvidence = query.evidence.filter((item) => !item.rejected);
                      const activeEvidence = visibleEvidenceForQuery(query);
                      const sourceMode = query.sourceMode ?? "local";
                      const sourceEvidence = poolEvidence.filter((item) => evidenceSource(item) === sourceMode);
                      const strategyCount = new Set(sourceEvidence.map((item) => (item.strategyZh || item.strategy).trim().toLowerCase())).size;
                      const savedCount = poolEvidence.filter((item) => item.saved).length;
                      const annotatedCount = poolEvidence.filter((item) => item.annotations?.length).length;
                      const expanded = Boolean(expandedQueries[query.id]);
                      const hiddenEvidenceCount = sourceEvidence.filter((item) => !(query.visibleEvidenceIds ?? []).includes(item.id)).length;
                      const sourceExhausted = Boolean(exhaustedSourceKeys[`${query.id}:${sourceMode}`]);
                      const hasMoreEvidence = !query.savedView && (hiddenEvidenceCount > 0 || (sourceMode === "web" && !sourceExhausted));
                      const loadingMore = Boolean(loadingMoreQueries[query.id]);
                      const queryDirty = Boolean(query.lastRunText && query.lastRunText !== query.text.trim());
                      const queryProposals = proposals.filter((proposal) => proposal.queryId === query.id);
                      return (
                        <div className={`query-row ${query.status} ${expanded ? "query-expanded" : ""}`} key={query.id}>
                          <div className="query-index">Q{queryIndex + 1}</div>
                          <div className="query-main">
                            <form className="query-search-form" onSubmit={(event) => {
                              event.preventDefault();
                              if (query.text.trim()) void runQuery(topic.id, query.id);
                            }}>
                              <button
                                type="button"
                                className="query-expand-button"
                                onClick={() => activeEvidence.length && toggleQueryCanvas(query.id)}
                                aria-label={expanded ? "收起案例" : "展开案例"}
                                aria-expanded={expanded}
                                disabled={!activeEvidence.length}
                              ><span className={`query-chevron ${expanded ? "open" : ""}`}>›</span></button>
                              <input
                                className="query-search-input"
                                value={query.text}
                                onChange={(event) => patchQuery(query.id, (item) => ({ ...item, text: event.target.value }))}
                                aria-label={`Q${queryIndex + 1} 探索问题`}
                                placeholder="输入想探索的设计问题"
                              />
                              <button className="query-search-submit" type="submit" disabled={!query.text.trim() || query.status === "running"}>
                                {query.status === "running" ? "检索中…" : query.status === "complete" && !queryDirty ? "重新检索" : "检索"}
                              </button>
                            </form>
                            <div className={`query-meta ${query.status === "idle" ? "muted" : ""}`}>
                              {query.status === "running" && <><span className="loading-dot" /> 正在检索来源可追溯命题…</>}
                              {query.status === "complete" && queryDirty && <>问题已修改 · 按 Enter 或点击检索更新结果</>}
                              {query.status === "complete" && !queryDirty && <><span className="status-dot" /> {sourceMode === "web" ? "联网探索" : "案例库"} · {sourceEvidence.length} 个先例 · {strategyCount} 种策略{savedCount ? ` · 收藏 ${savedCount}` : ""}</>}
                              {query.status === "idle" && "输入问题后按 Enter 或点击检索"}
                            </div>

                            <div className="query-source-toolbar">
                              <span>检索来源</span>
                              <div className="source-switch" role="group" aria-label="检索来源">
                                <button className={sourceMode === "local" ? "active" : ""} onClick={() => switchQuerySource(topic.id, query.id, "local")}>案例库</button>
                                <button className={sourceMode === "web" ? "active" : ""} onClick={() => switchQuerySource(topic.id, query.id, "web")}>联网探索</button>
                              </div>
                            </div>

                            {expanded && activeEvidence.length > 0 && (
                              <div className="query-results-expanded">
                                <div className="query-results-toolbar">
                                  <span>{query.savedView ? `用户证据 · ${activeEvidence.length} 项` : `${sourceMode === "web" ? "联网证据" : "案例库"} · 已展示 ${activeEvidence.length} 项`}</span>
                                  <div>
                                    <button className={query.savedView ? "active" : ""} onClick={() => patchQuery(query.id, (item) => ({ ...item, savedView: !item.savedView }))}>♥ 已收藏 {savedCount}{annotatedCount ? ` · 批注 ${annotatedCount}` : ""}</button>
                                  </div>
                                </div>
                                <div
                                  className="query-canvas-shell"
                                  style={{ "--query-canvas-height": `${queryCanvasHeights[query.id] ?? 560}px` } as CSSProperties}
                                >
                                  <div className="query-canvas-clip">
                                    <EvidenceWaterfall
                                      hasMore={hasMoreEvidence}
                                      loading={loadingMore}
                                      onLoadMore={() => void appendNextEvidencePage(topic.id, query.id)}
                                    >
                                      {activeEvidence.map((item) => (
                                        <EvidenceCard
                                          key={item.id}
                                          item={item}
                                          onOpen={() => setDetailSelection({ topicId: topic.id, queryId: query.id, evidenceId: item.id })}
                                          onToggle={(action) => toggleEvidence(topic.id, query.id, item.id, action)}
                                          onCite={() => citeEvidence(topic.id, query.id, item)}
                                          onAddAnnotation={() => promptCaseAnnotation(query.id, item.id)}
                                          onToggleAnnotationDisplay={() => toggleAnnotationDisplay(query.id, item.id)}
                                          onDragStart={(event) => {
                                            draggedEvidence.current = { queryId: query.id, evidenceId: item.id };
                                            event.dataTransfer.effectAllowed = "move";
                                            event.dataTransfer.setData("text/plain", item.id);
                                          }}
                                          onDrop={(event) => {
                                            event.preventDefault();
                                            const source = draggedEvidence.current;
                                            if (source?.queryId === query.id) reorderEvidence(query.id, source.evidenceId, item.id);
                                            draggedEvidence.current = null;
                                          }}
                                        />
                                      ))}
                                    </EvidenceWaterfall>
                                  </div>
                                  <button
                                    type="button"
                                    className="query-canvas-resizer"
                                    aria-label="调整案例浏览区域高度"
                                    onPointerDown={(event) => startQueryCanvasResize(event, query.id)}
                                  />
                                </div>
                              </div>
                            )}

                            {query.status === "complete" && sourceEvidence.length === 0 && (
                              <div className="empty-results">没有找到直接的来源可追溯命题。可以用更具体的建筑操作、设计意图或空间条件改写查询。</div>
                            )}
                            {queryProposals.map((proposal, index) => renderProposalCard(proposal, index === 0))}
                          </div>
                          <div className="row-actions">
                            <button onClick={() => archiveQuery(query.id)}>归档</button>
                          </div>
                        </div>
                      );
                    })}

                    {topicProposals.map((proposal, index) => renderProposalCard(proposal, index === 0))}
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

      <button
        type="button"
        className="panel-resizer"
        role="slider"
        aria-label="调整工作区与对话区宽度"
        aria-orientation="vertical"
        aria-valuemin={52}
        aria-valuemax={82}
        aria-valuenow={Math.round(workspacePercent)}
        tabIndex={0}
        onPointerDown={startPanelResize}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") setWorkspacePercent((value) => clamp(value - 2, 52, 82));
          if (event.key === "ArrowRight") setWorkspacePercent((value) => clamp(value + 2, 52, 82));
        }}
      ><span /></button>

      <ChatPanel
        messages={messages}
        commandBundles={commandBundles}
        proposals={proposals}
        citations={chatCitations}
        message={message}
        busy={chatBusy}
        threadRef={chatThreadRef}
        contentRef={chatContentRef}
        endRef={chatEndRef}
        onPinnedChange={(pinned) => { chatPinnedToBottom.current = pinned; }}
        onOpenCitation={(citation) => setDetailSelection({ topicId: citation.topicId, queryId: citation.queryId, evidenceId: citation.evidenceId })}
        onToggleCommand={toggleCommand}
        onConfirmBundle={confirmCommandBundle}
        onCancelBundle={cancelCommandBundle}
        onJumpToProposals={() => proposalRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
        onRemoveCitation={(citationId) => setChatCitations((items) => items.filter((item) => item.id !== citationId))}
        onMessageChange={setMessage}
        onSubmit={submitChat}
      />

      {modal && (
        <div
          className="modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setModal(null);
          }}
        >
          <section
            className={`modal-card ${modal === "report" ? "report-modal-card" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={modal === "brief" ? "项目任务书" : "探索报告"}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button type="button" className="modal-close" onClick={() => setModal(null)} aria-label="关闭">×</button>
            {modal === "brief" ? (
              <>
                <span className="section-label">项目任务书</span>
                <h2>{project.title}</h2>
                <p>{project.brief}</p>
              </>
            ) : (
              <div className="report-shell">
                <div className="report-controls">
                  <span className="section-label">设计探索报告</span>
                  <div className="report-control-row">
                    <label className="report-checkbox">
                      <input
                        type="checkbox"
                        checked={reportIncludeAll}
                        onChange={(event) => setReportIncludeAll(event.target.checked)}
                      />
                      包含全部未拒绝的检索结果
                    </label>
                    <button className="quiet-button" onClick={() => void generateReportSummary()} disabled={reportBusy}>{reportBusy ? "正在整理…" : "重新生成摘要"}</button>
                    <button className="quiet-button" onClick={exportWorkspaceJson}>导出工作区 JSON</button>
                    <button className="primary-action" onClick={() => window.print()}>打印 / 保存 PDF</button>
                  </div>
                </div>
                <article className="report-document">
                  <header className="report-heading">
                    <span>Precedent Studio</span>
                    <h2>{project.title}</h2>
                    <p>{project.summary}</p>
                  </header>
                  <section className="report-summary-editor">
                    <h3>探索摘要</h3>
                    {reportBusy ? <p className="report-placeholder">正在根据当前工作区整理结构化摘要……</p> : (
                      <>
                        {reportSummary && <div className="report-lead"><MarkdownMessage text={reportSummary} /></div>}
                        {reportData?.coreFindings?.length ? (
                          <div className="report-structured-section">
                            <h4>核心发现</h4>
                            <ol>{reportData.coreFindings.map((finding, index) => <li key={index}>{finding}</li>)}</ol>
                          </div>
                        ) : null}
                        {reportData?.directions?.length ? (
                          <div className="report-directions">
                            <h4>探索方向</h4>
                            {reportData.directions.map((direction, index) => (
                              <article key={`${direction.topic}-${index}`}>
                                <span>{String(index + 1).padStart(2, "0")}</span>
                                <div>
                                  <h5>{direction.topic}</h5>
                                  {direction.currentQuestions.length > 0 && <p><b>当前问题：</b>{direction.currentQuestions.join("；")}</p>}
                                  {direction.insight && <p><b>形成的认识：</b>{direction.insight}</p>}
                                  {direction.nextStep && <p><b>可继续探索：</b>{direction.nextStep}</p>}
                                </div>
                              </article>
                            ))}
                          </div>
                        ) : null}
                        {reportData?.keyPrecedents?.length ? (
                          <div className="report-structured-section">
                            <h4>关键先例</h4>
                            <ul>{reportData.keyPrecedents.map((item) => (
                              <li key={`${item.evidenceId}-${item.project}`}><b>{item.project}</b> — {item.strategy} → {item.intention}</li>
                            ))}</ul>
                          </div>
                        ) : null}
                      </>
                    )}
                  </section>
                  <section className="report-plan">
                    <h3>探索路径与证据</h3>
                    {topics.map((topic) => {
                      const topicEvidence = reportEvidence.filter((item) => item.topic === topic.name);
                      if (!topicEvidence.length && !topic.queries.length) return null;
                      return (
                        <div className="report-topic" key={topic.id}>
                          <h4>{topic.name}</h4>
                          {topic.queries.map((query) => {
                            const queryEvidence = topicEvidence.filter((item) => item.query === query.text);
                            return (
                              <div className="report-query" key={query.id}>
                                <h5>{query.text}</h5>
                                {queryEvidence.length ? queryEvidence.map((item) => (
                                  <div className="report-evidence" key={`${query.id}-${item.id}`}>
                                    <div>
                                      <strong>{item.project}</strong>
                                      <p><b>策略：</b>{item.strategyZh || item.strategy}</p>
                                      <p><b>意图：</b>{item.intentionZh || item.intention}</p>
                                      <blockquote>{item.quote}</blockquote>
                                      {item.annotations?.map((annotation) => (
                                        <p className="report-annotation" key={annotation.id}>批注：{annotation.note}</p>
                                      ))}
                                      {item.sourceUrl
                                        ? <a href={item.sourceUrl} target="_blank" rel="noreferrer">查看来源 ↗</a>
                                        : <span className="source-unavailable">来源暂不可用</span>}
                                    </div>
                                    {item.imageUrl && <img src={item.imageUrl} alt={item.project} />}
                                  </div>
                                )) : <p className="report-empty-query">该查询尚无被纳入报告的证据。</p>}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </section>
                </article>
              </div>
            )}
          </section>
        </div>
      )}

      {detailEvidence && (
        <EvidenceDetail
          item={detailEvidence.evidence}
          onClose={() => setDetailSelection(null)}
          onToggle={(action) => toggleEvidence(
            detailEvidence.topic.id,
            detailEvidence.query.id,
            detailEvidence.evidence.id,
            action,
          )}
          onAddAnnotation={(annotation) => addEvidenceAnnotation(
            detailEvidence.query.id,
            detailEvidence.evidence.id,
            annotation,
          )}
          onCite={(selectedQuote) => citeEvidence(
            detailEvidence.topic.id,
            detailEvidence.query.id,
            detailEvidence.evidence,
            selectedQuote,
          )}
        />
      )}
    </main>
  );
}
