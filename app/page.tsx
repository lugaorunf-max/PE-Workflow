"use client";

import {
  CSSProperties,
  DragEvent as ReactDragEvent,
  FormEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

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
  sourceKind?: "local" | "web";
  capturedAt?: string;
  verificationStatus?: "curated" | "machine_verified";
  fullText?: string;
  imageUrls?: string[];
  saved?: boolean;
  rejected?: boolean;
  strategyZh?: string;
  intentionZh?: string;
  annotations?: EvidenceAnnotation[];
  annotationDisplay?: "all" | "latest";
};
type EvidenceAnnotation = {
  id: string;
  evidenceId: string;
  type: "case" | "source_span";
  note: string;
  selectedQuote?: string;
  prefix?: string;
  suffix?: string;
  start?: number;
  end?: number;
  createdAt: number;
};
type QueryStatus = "idle" | "running" | "complete";

type ExploreQuery = {
  id: string;
  text: string;
  retrievalTextEn?: string;
  status: QueryStatus;
  evidence: Evidence[];
  showAll?: boolean;
  sourceMode?: "local" | "web";
  visibleEvidenceIds?: string[];
  seenEvidenceIds?: string[];
  savedView?: boolean;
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
  fresh?: boolean;
  commandBundleId?: string;
  citations?: EvidenceCitation[];
};

type ProjectDetail = {
  projectId: string;
  project: string;
  fullText: string;
  images: Array<{
    url: string;
    descriptionUrl?: string;
    description?: string;
    license?: string;
    artist?: string;
  }>;
};

type EvidenceDetailSelection = { topicId: string; queryId: string; evidenceId: string };
type EvidenceCitation = {
  id: string;
  topicId: string;
  queryId: string;
  evidenceId: string;
  project: string;
  strategy: string;
  intention: string;
  quote: string;
  sourceUrl: string;
  selectedQuote?: string;
  documentId: string;
};

type EvidenceDocument = {
  documentId: string;
  snapshotVersion: string;
  evidenceId: string;
  projectId: string;
  project: string;
  topicId: string;
  topic: string;
  queryId: string;
  query: string;
  strategy: string;
  intention: string;
  quote: string;
  sourceUrl: string;
  sourceKind: "local" | "web";
  capturedAt?: string;
  fullText: string;
  images: Array<{ url: string; description?: string; license?: string; artist?: string }>;
  annotations: EvidenceAnnotation[];
};

type ProjectState = { title: string; brief: string; summary: string };
type Decision = { id: string; type: string; detail: string; createdAt: number };
type WorkspaceOperation = {
  type: "add_topic" | "add_query" | "rename_topic" | "edit_query" | "archive_topic" | "archive_query" | "propose_topic" | "propose_query";
  title?: string;
  targetTopicId?: string;
  targetTopicName?: string;
  targetQueryId?: string;
  reason?: string;
};

type CommandBundleOperation = WorkspaceOperation & {
  id: string;
  selected: boolean;
};

type CommandBundle = {
  id: string;
  status: "pending" | "applied" | "cancelled";
  operations: CommandBundleOperation[];
};

type ExplorationReport = {
  coreFindings: string[];
  directions: Array<{
    topic: string;
    currentQuestions: string[];
    insight: string;
    nextStep: string;
  }>;
  keyPrecedents: Array<{
    evidenceId: string;
    project: string;
    strategy: string;
    intention: string;
  }>;
};

const STORAGE_KEY = "precedent-studio-state-v4";
const UI_STORAGE_KEY = "precedent-studio-ui-v3";
const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

const renderInlineMarkdown = (text: string): ReactNode[] => {
  const chunks = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g);
  return chunks.filter(Boolean).map((chunk, index) => {
    const strong = chunk.match(/^\*\*([^*]+)\*\*$/);
    if (strong) return <strong key={index}>{strong[1]}</strong>;
    const code = chunk.match(/^`([^`]+)`$/);
    if (code) return <code key={index}>{code[1]}</code>;
    const link = chunk.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
    return chunk;
  });
};

function MarkdownMessage({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let list: Array<{ text: string; ordered: boolean }> = [];

  const flushList = () => {
    if (!list.length) return;
    const ordered = list[0].ordered;
    const Tag = ordered ? "ol" : "ul";
    blocks.push(<Tag key={`list-${blocks.length}`}>{list.map((item, index) => (
      <li key={index}>{renderInlineMarkdown(item.text)}</li>
    ))}</Tag>);
    list = [];
  };

  lines.forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      return;
    }
    const unordered = line.match(/^[-*•]\s+(.+)$/);
    const ordered = line.match(/^\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      list.push({ text: (unordered?.[1] ?? ordered?.[1] ?? line), ordered: Boolean(ordered) });
      return;
    }
    flushList();
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      blocks.push(<h3 key={`heading-${blocks.length}`}>{renderInlineMarkdown(heading[2])}</h3>);
    } else {
      blocks.push(<p key={`paragraph-${blocks.length}`}>{renderInlineMarkdown(line)}</p>);
    }
  });
  flushList();
  return <div className="markdown-message">{blocks}</div>;
}

const balanceStreamingMarkdown = (text: string) => {
  const strongMarkers = text.match(/\*\*/g)?.length ?? 0;
  return strongMarkers % 2 ? `${text}**` : text;
};

function ProgressiveMarkdownMessage({ text, animate }: { text: string; animate?: boolean }) {
  const characters = useMemo(() => Array.from(text), [text]);
  const [visible, setVisible] = useState(0);

  useEffect(() => {
    if (!animate) return;
    const step = Math.max(1, Math.ceil(characters.length / 520));
    const timer = window.setInterval(() => {
      setVisible((current) => {
        const next = Math.min(characters.length, current + step);
        if (next >= characters.length) window.clearInterval(timer);
        return next;
      });
    }, 24);
    return () => window.clearInterval(timer);
  }, [animate, characters.length]);

  const visibleCount = animate ? visible : characters.length;
  return <MarkdownMessage text={balanceStreamingMarkdown(characters.slice(0, visibleCount).join(""))} />;
}

const projectDetailCache = new Map<string, ProjectDetail>();
const loadProjectDetail = async (projectId: string) => {
  const cached = projectDetailCache.get(projectId);
  if (cached) return cached;
  const response = await fetch(`/data/projects/${projectId}.json`);
  if (!response.ok) throw new Error("Project detail unavailable");
  const detail = await response.json() as ProjectDetail;
  projectDetailCache.set(projectId, detail);
  return detail;
};

function EvidenceCard({
  item,
  onOpen,
  onToggle,
  onCite,
  onAddAnnotation,
  onToggleAnnotationDisplay,
  onDragStart,
  onDrop,
}: {
  item: Evidence;
  onOpen: () => void;
  onToggle: (action: "saved" | "rejected") => void;
  onCite: () => void;
  onAddAnnotation: () => void;
  onToggleAnnotationDisplay: () => void;
  onDragStart: (event: ReactDragEvent<HTMLButtonElement>) => void;
  onDrop: (event: ReactDragEvent<HTMLElement>) => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const [rowSpan, setRowSpan] = useState(1);
  const annotations = [...(item.annotations ?? [])].sort((a, b) => b.createdAt - a.createdAt);
  const visibleAnnotations = item.annotationDisplay === "latest" ? annotations.slice(0, 1) : annotations;

  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof ResizeObserver === "undefined") return;
    const update = () => setRowSpan(Math.max(1, Math.ceil((card.getBoundingClientRect().height + 4) / 8)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(card);
    return () => observer.disconnect();
  }, [visibleAnnotations.length]);

  return (
    <article
      ref={cardRef}
      className={`evidence-card card-compact ${item.saved ? "card-saved" : ""}`}
      style={{ gridRowEnd: `span ${rowSpan}` }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <button className="evidence-card-open" onClick={onOpen} aria-label={`查看 ${item.project} 的完整案例资料`}>
        <div className="image-gallery gallery-visible-1">
          {item.imageUrl ? <div className="image-wrap">
            <img src={item.imageUrl} alt={item.project} loading="lazy" />
            <span>{item.year || "先例"}</span>
            {item.sourceKind === "web" && <em className="web-evidence-badge">WEB EVIDENCE</em>}
          </div> : <div className="image-placeholder" />}
        </div>
        <div className="evidence-copy">
          <span className="evidence-project">{item.project}</span>
          <strong>{item.strategyZh || item.strategy}</strong>
          <p>{item.intentionZh || item.intention}</p>
        </div>
      </button>
      {visibleAnnotations.length > 0 && <div className="card-annotations">
          <div className="annotation-heading">我的批注 · {annotations.length}</div>
          {visibleAnnotations.map((annotation) => <div className="card-annotation" key={annotation.id}>
            {annotation.selectedQuote && <blockquote>“{annotation.selectedQuote}”</blockquote>}
            <p>{annotation.note}</p>
          </div>)}
          {annotations.length > 1 && <button onClick={onToggleAnnotationDisplay}>
            {item.annotationDisplay === "latest" ? `展开全部 ${annotations.length} 条` : "仅显示最近一条"}
          </button>}
        </div>}
      <div className="evidence-actions">
        <button className={item.saved ? "saved" : ""} onClick={(event) => { event.stopPropagation(); onToggle("saved"); event.currentTarget.blur(); }}>
          {item.saved ? "♥ 已收藏" : "♡ 收藏"}
        </button>
        <button onClick={(event) => { event.stopPropagation(); onCite(); event.currentTarget.blur(); }}>引用</button>
        <button onClick={(event) => { event.stopPropagation(); onAddAnnotation(); event.currentTarget.blur(); }}>批注</button>
        <button onClick={(event) => { event.stopPropagation(); onToggle("rejected"); event.currentTarget.blur(); }}>移出</button>
      </div>
      <button
        className="evidence-drag-handle"
        draggable
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        onDragStart={onDragStart}
        aria-label={`拖动调整 ${item.project} 的顺序`}
        title="拖动调整顺序"
      >⠿</button>
    </article>
  );
}

function EvidenceDetailModal({
  item,
  onClose,
  onToggle,
  onAddAnnotation,
  onCite,
}: {
  item: Evidence;
  onClose: () => void;
  onToggle: (action: "saved" | "rejected") => void;
  onAddAnnotation: (annotation: Omit<EvidenceAnnotation, "id" | "evidenceId" | "createdAt">) => void;
  onCite: (selectedQuote?: string) => void;
}) {
  const [detail, setDetail] = useState<ProjectDetail | null>(() => projectDetailCache.get(item.projectId) ?? null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ start: number; end: number; quote: string; x: number; y: number } | null>(null);
  const [openAnnotationId, setOpenAnnotationId] = useState<string | null>(null);

  useEffect(() => {
    if (item.sourceKind === "web") {
      setDetail(null);
      return;
    }
    let active = true;
    loadProjectDetail(item.projectId)
      .then((payload) => { if (active) setDetail(payload); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [item.projectId, item.sourceKind]);

  const images = useMemo(() => {
    const candidates = [item.imageUrl, ...(item.imageUrls ?? []), ...(detail?.images ?? []).map((image) => image.url)].filter(Boolean);
    return [...new Set(candidates)].slice(0, 12);
  }, [detail, item.imageUrl, item.imageUrls]);

  const sourceText = detail?.fullText || item.fullText || item.quote;

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const addCaseAnnotation = () => {
    const note = window.prompt("写下你对这个案例的判断");
    if (!note?.trim()) return;
    onAddAnnotation({ type: "case", note: note.trim() });
  };

  const captureSelection = () => {
    const root = sourceRef.current;
    const current = window.getSelection();
    if (!root || !current || current.isCollapsed || !current.rangeCount) {
      setSelection(null);
      return;
    }
    const range = current.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
    const getSourceOffset = (node: Node, offset: number) => {
      const element = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest<HTMLElement>("[data-source-start]");
      if (!element || !root.contains(element)) return null;
      const local = document.createRange();
      local.selectNodeContents(element);
      local.setEnd(node, offset);
      return Number(element.dataset.sourceStart ?? 0) + local.toString().length;
    };
    const start = getSourceOffset(range.startContainer, range.startOffset);
    const end = getSourceOffset(range.endContainer, range.endOffset);
    if (start === null || end === null || end <= start) return;
    const quote = range.toString().trim();
    if (!quote) return;
    const rect = range.getBoundingClientRect();
    setSelection({
      start,
      end,
      quote,
      x: clamp(rect.left + rect.width / 2, 108, window.innerWidth - 108),
      y: Math.max(64, rect.top),
    });
  };

  useEffect(() => {
    const updateSelection = () => window.requestAnimationFrame(captureSelection);
    document.addEventListener("pointerup", updateSelection);
    document.addEventListener("keyup", updateSelection);
    return () => {
      document.removeEventListener("pointerup", updateSelection);
      document.removeEventListener("keyup", updateSelection);
    };
  });

  useEffect(() => {
    const clearFloatingSelection = () => setSelection(null);
    window.addEventListener("resize", clearFloatingSelection);
    document.addEventListener("scroll", clearFloatingSelection, true);
    return () => {
      window.removeEventListener("resize", clearFloatingSelection);
      document.removeEventListener("scroll", clearFloatingSelection, true);
    };
  }, []);

  const commitSourceAnnotation = () => {
    if (!selection || !sourceText) return;
    const note = window.prompt("为选中的原文添加批注");
    if (!note?.trim()) return;
    onAddAnnotation({
      type: "source_span",
      note: note.trim(),
      selectedQuote: selection.quote,
      prefix: sourceText.slice(Math.max(0, selection.start - 60), selection.start),
      suffix: sourceText.slice(selection.end, selection.end + 60),
      start: selection.start,
      end: selection.end,
    });
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  };

  const sourceAnnotations = (item.annotations ?? [])
    .filter((annotation) => annotation.type === "source_span" && typeof annotation.start === "number" && typeof annotation.end === "number")
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  const caseAnnotations = (item.annotations ?? []).filter((annotation) => annotation.type === "case").sort((a, b) => b.createdAt - a.createdAt);

  const renderAnnotatedSource = (fullText: string) => {
    const blocks: ReactNode[] = [];
    let cursor = 0;
    sourceAnnotations.forEach((annotation) => {
      const start = clamp(annotation.start ?? 0, cursor, fullText.length);
      const end = clamp(annotation.end ?? start, start, fullText.length);
      if (start > cursor) blocks.push(<span data-source-start={cursor} key={`source-${cursor}`}>{fullText.slice(cursor, start)}</span>);
      blocks.push(<span className="source-annotation-anchor" data-source-start={start} key={annotation.id}>
        <mark>{fullText.slice(start, end)}</mark>
        <button
          className="annotation-dot"
          onClick={() => setOpenAnnotationId((current) => current === annotation.id ? null : annotation.id)}
          aria-label="查看批注"
        />
        {openAnnotationId === annotation.id && <span className="annotation-popover">{annotation.note}</span>}
      </span>);
      cursor = end;
    });
    if (cursor < fullText.length) blocks.push(<span data-source-start={cursor} key={`source-${cursor}`}>{fullText.slice(cursor)}</span>);
    return blocks;
  };

  return (
    <div className="evidence-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="evidence-modal-card" role="dialog" aria-modal={false} aria-label={`${item.project} 案例详情`}>
        <header className="evidence-modal-header">
          <div>
            <span className="section-label">{item.sourceKind === "web" ? "联网证据 · 机器核验" : "来源可追溯案例库"}</span>
            <h2>{item.project}</h2>
            <p>{[item.year, item.region, item.family].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="evidence-modal-actions">
            <button className={item.saved ? "saved" : ""} onClick={() => onToggle("saved")}>{item.saved ? "♥ 已收藏" : "♡ 收藏"}</button>
            <button onClick={() => onCite()}>引用到对话</button>
            <button onClick={addCaseAnnotation}>添加案例批注</button>
            <button onClick={() => { onToggle("rejected"); onClose(); }}>移出结果</button>
            <button className="modal-x" onClick={onClose} aria-label="关闭案例详情">×</button>
          </div>
        </header>

        <div className={`detail-image-gallery detail-images-${Math.min(images.length, 6)}`}>
          {images.map((url, index) => <img src={url} alt={`${item.project} 图 ${index + 1}`} key={url} loading="lazy" />)}
        </div>

        <div className="evidence-modal-body">
          <section>
            <span>Strategy</span>
            <h3>{item.strategyZh || item.strategy}</h3>
          </section>
          <section>
            <span>Documented intention</span>
            <h3>{item.intentionZh || item.intention}</h3>
          </section>
          <blockquote>{item.quote}</blockquote>
          {caseAnnotations.length > 0 && <section className="detail-case-annotations">
            <span>我的案例批注</span>
            {caseAnnotations.map((annotation) => <p key={annotation.id}>{annotation.note}</p>)}
          </section>}
          {sourceText ? (
            <section className="full-source-text">
              <div className="source-text-heading"><span>{item.sourceKind === "web" ? "网页来源正文" : "Wikipedia 项目原文"}</span><small>划选文字可批注或引用到对话</small></div>
              <div
                ref={sourceRef}
                className="annotatable-source"
                role="textbox"
                aria-readonly="true"
                tabIndex={0}
              >{renderAnnotatedSource(sourceText)}</div>
            </section>
          ) : <p className="detail-loading">正在载入项目原文…</p>}
          <a className="detail-source-link" href={item.sourceUrl} target="_blank" rel="noreferrer">查看原始来源 ↗</a>
        </div>
      </section>
      {selection && createPortal(<div className="selection-action-tool" style={{ left: selection.x, top: selection.y }} onMouseDown={(event) => event.preventDefault()}>
        <button onClick={commitSourceAnnotation}>添加批注</button>
        <button onClick={() => { onCite(selection.quote); window.getSelection()?.removeAllRanges(); setSelection(null); }}>引用到对话</button>
      </div>, document.body)}
    </div>
  );
}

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

const BATCH_SIZE = 8;
const evidenceSource = (item: Evidence) => item.sourceKind ?? "local";
const visibleEvidenceForQuery = (query: ExploreQuery) => {
  const available = query.evidence.filter((item) => !item.rejected);
  if (query.savedView) return available.filter((item) => item.saved || item.annotations?.length);
  const source = query.sourceMode ?? "local";
  const sourceItems = available.filter((item) => evidenceSource(item) === source);
  if (!query.visibleEvidenceIds?.length) return sourceItems.slice(0, BATCH_SIZE);
  const visible = new Set(query.visibleEvidenceIds);
  return sourceItems.filter((item) => visible.has(item.id));
};

const searchCorpus = (corpus: CorpusItem[], query: string, limit = 32) => {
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
    try {
      const stored = window.localStorage.getItem(UI_STORAGE_KEY);
      if (stored) {
        const state = JSON.parse(stored);
        if (typeof state.workspacePercent === "number") setWorkspacePercent(clamp(state.workspacePercent, 52, 82));
        if (state.expandedQueries && typeof state.expandedQueries === "object") setExpandedQueries(state.expandedQueries);
        if (state.queryCanvasHeights && typeof state.queryCanvasHeights === "object") setQueryCanvasHeights(state.queryCanvasHeights);
      }
    } finally {
      setUiReady(true);
    }
  }, []);

  useEffect(() => {
    if (!uiReady) return;
    window.localStorage.setItem(UI_STORAGE_KEY, JSON.stringify({
      workspacePercent,
      expandedQueries,
      queryCanvasHeights,
    }));
  }, [expandedQueries, queryCanvasHeights, uiReady, workspacePercent]);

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
        if (Array.isArray(state.commandBundles)) setCommandBundles(state.commandBundles);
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
      messages: messages.map((entry) => ({ id: entry.id, role: entry.role, text: entry.text, commandBundleId: entry.commandBundleId, citations: entry.citations })),
      commandBundles,
    }));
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
    const cachedDetail = projectDetailCache.get(item.projectId);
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

  const startPanelResize = (event: ReactPointerEvent<HTMLDivElement>) => {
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

  const toggleQueryCanvas = (queryId: string) => {
    setExpandedQueries((items) => ({ ...items, [queryId]: !items[queryId] }));
  };

  const startQueryCanvasResize = (queryId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const canvas = event.currentTarget.closest(".query-canvas-shell") as HTMLElement | null;
    if (!canvas) return;
    const startY = event.clientY;
    const initialHeight = canvas.getBoundingClientRect().height;
    let nextHeight = initialHeight;
    let frame = 0;
    const move = (pointer: PointerEvent) => {
      nextHeight = clamp(initialHeight + pointer.clientY - startY, 240, 1800);
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        canvas.style.height = `${nextHeight}px`;
      });
    };
    const end = () => {
      if (frame) window.cancelAnimationFrame(frame);
      const height = Math.round(nextHeight);
      setQueryCanvasHeights((items) => ({ ...items, [queryId]: height }));
      canvas.style.height = `${height}px`;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      document.body.classList.remove("is-resizing-query-canvas");
    };
    document.body.classList.add("is-resizing-query-canvas");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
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
    const shouldAutoExpand = !query.evidence.some((item) => evidenceSource(item) === sourceMode);

    setProposals((items) => items.filter((proposal) => proposal.queryId !== queryId));
    evidencePlannerVersions.current.set(queryId, (evidencePlannerVersions.current.get(queryId) ?? 0) + 1);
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
        const response = await fetch("/api/web-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: query.text, retrievalQueryEn: retrievalTextEn, limit: 16 }),
        });
        const payload = await response.json();
        rawResults = Array.isArray(payload.evidence) ? payload.evidence : [];
      } catch {
        rawResults = [];
      }
    } else {
      rawResults = corpus.length
        ? searchCorpus(corpus, retrievalTextEn, 32).map((item) => ({ ...item, sourceKind: "local" as const, verificationStatus: "curated" as const }))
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
      status: "complete",
      evidence: merged,
      visibleEvidenceIds: firstBatch.map((entry) => entry.id),
      seenEvidenceIds: firstBatch.map((entry) => entry.id),
      savedView: false,
    }));
    if (shouldAutoExpand) {
      setExpandedQueries((items) => ({ ...items, [queryId]: true }));
      setQueryCanvasHeights((items) => ({ ...items, [queryId]: items[queryId] ?? 520 }));
    }
    recordDecision("query_run", `${topic.name}: ${query.text}`);
    if (firstBatch.length) requestEvidenceAssessment(topic, { ...query, retrievalTextEn, evidence: firstBatch }, firstBatch);
  };

  const switchQuerySource = (topicId: string, queryId: string, sourceMode: "local" | "web") => {
    const query = topics.flatMap((topic) => topic.queries).find((item) => item.id === queryId);
    if (!query || query.status === "running") return;
    const cached = query.evidence.filter((item) => evidenceSource(item) === sourceMode && !item.rejected);
    if (!cached.length) {
      void runQuery(topicId, queryId, sourceMode);
      return;
    }
    patchQuery(queryId, (item) => ({
      ...item,
      sourceMode,
      savedView: false,
      visibleEvidenceIds: cached.slice(0, BATCH_SIZE).map((entry) => entry.id),
      seenEvidenceIds: [...new Set([...(item.seenEvidenceIds ?? []), ...cached.slice(0, BATCH_SIZE).map((entry) => entry.id)])],
    }));
    setExpandedQueries((items) => ({ ...items, [queryId]: true }));
  };

  const showNextEvidenceBatch = (queryId: string) => {
    patchQuery(queryId, (query) => {
      const pool = query.evidence.filter((item) => !item.rejected && evidenceSource(item) === (query.sourceMode ?? "local"));
      const current = new Set(query.visibleEvidenceIds ?? []);
      const seen = new Set(query.seenEvidenceIds ?? []);
      let next = pool.filter((item) => !seen.has(item.id)).slice(0, BATCH_SIZE);
      if (!next.length) next = pool.filter((item) => !current.has(item.id)).slice(0, BATCH_SIZE);
      if (!next.length) next = pool.slice(0, BATCH_SIZE);
      return {
        ...query,
        savedView: false,
        visibleEvidenceIds: next.map((item) => item.id),
        seenEvidenceIds: [...new Set([...(query.seenEvidenceIds ?? []), ...next.map((item) => item.id)])],
      };
    });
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
    setDetailSelection(null);
    setChatCitations([]);
    setReportSummary("");
    setReportData(null);
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(UI_STORAGE_KEY);
  };

  const applyWorkspaceOperations = (operations: WorkspaceOperation[]) => {
    if (!operations.length) return;
    const nextTopics = topics.map((topic) => ({ ...topic, queries: [...topic.queries] }));
    const nextArchived = [...archivedTopics];
    const nextProposals: Proposal[] = [];
    const newDecisions: Decision[] = [];
    const normalise = (value?: string) => value?.trim().toLocaleLowerCase();
    const findTopicIndex = (operation: WorkspaceOperation) => nextTopics.findIndex((topic) =>
      (operation.targetTopicId && topic.id === operation.targetTopicId)
      || (operation.targetTopicName && normalise(topic.name) === normalise(operation.targetTopicName)),
    );
    const decide = (type: string, detail: string) => newDecisions.push({ id: makeId("decision"), type, detail, createdAt: Date.now() });

    operations.forEach((operation) => {
      if (operation.type === "add_topic" && operation.title?.trim()) {
        if (nextTopics.some((topic) => normalise(topic.name) === normalise(operation.title))) return;
        const topic: Topic = { id: makeId("topic"), name: operation.title.trim(), expanded: true, fresh: true, queries: [] };
        nextTopics.push(topic);
        decide("topic_added", topic.name);
        return;
      }
      if (operation.type === "propose_topic" && operation.title?.trim()) {
        nextProposals.push({ id: makeId("proposal"), kind: "topic", title: operation.title.trim(), reason: operation.reason, source: "chat" });
        return;
      }
      const topicIndex = findTopicIndex(operation);
      if (operation.type === "add_query" && topicIndex >= 0 && operation.title?.trim()) {
        const topic = nextTopics[topicIndex];
        if (topic.queries.some((query) => normalise(query.text) === normalise(operation.title))) return;
        nextTopics[topicIndex] = {
          ...topic,
          expanded: true,
          queries: [...topic.queries, { id: makeId("query"), text: operation.title.trim(), status: "idle", evidence: [] }],
        };
        decide("query_added", `${topic.name}: ${operation.title.trim()}`);
        return;
      }
      if (operation.type === "propose_query" && topicIndex >= 0 && operation.title?.trim()) {
        nextProposals.push({
          id: makeId("proposal"),
          kind: "query",
          title: operation.title.trim(),
          topicId: nextTopics[topicIndex].id,
          reason: operation.reason,
          source: "chat",
        });
        return;
      }
      if (operation.type === "rename_topic" && topicIndex >= 0 && operation.title?.trim()) {
        const previous = nextTopics[topicIndex].name;
        nextTopics[topicIndex] = { ...nextTopics[topicIndex], name: operation.title.trim(), fresh: true };
        decide("topic_renamed", `${previous} -> ${operation.title.trim()}`);
        return;
      }
      if (operation.type === "archive_topic" && topicIndex >= 0) {
        const [removed] = nextTopics.splice(topicIndex, 1);
        nextArchived.push(removed);
        decide("topic_archived", removed.name);
        return;
      }
      const queryOwnerIndex = nextTopics.findIndex((topic) => topic.queries.some((query) => query.id === operation.targetQueryId));
      if (queryOwnerIndex < 0) return;
      const owner = nextTopics[queryOwnerIndex];
      const queryIndex = owner.queries.findIndex((query) => query.id === operation.targetQueryId);
      if (operation.type === "edit_query" && operation.title?.trim()) {
        const previous = owner.queries[queryIndex].text;
        const queries = [...owner.queries];
        queries[queryIndex] = { ...queries[queryIndex], text: operation.title.trim(), retrievalTextEn: undefined, status: "idle", evidence: [] };
        nextTopics[queryOwnerIndex] = { ...owner, queries };
        decide("query_edited", `${previous} -> ${operation.title.trim()}`);
      } else if (operation.type === "archive_query") {
        const removed = owner.queries[queryIndex];
        nextTopics[queryOwnerIndex] = { ...owner, queries: owner.queries.filter((query) => query.id !== removed.id) };
        evidencePlannerVersions.current.set(removed.id, (evidencePlannerVersions.current.get(removed.id) ?? 0) + 1);
        decide("query_archived", removed.id);
      }
    });

    const activeTopicIds = new Set(nextTopics.map((topic) => topic.id));
    const activeQueryIds = new Set(nextTopics.flatMap((topic) => topic.queries.map((query) => query.id)));
    setTopics(nextTopics);
    setArchivedTopics(nextArchived);
    setProposals((items) => [...nextProposals, ...items]
      .filter((proposal, index, all) => all.findIndex((candidate) => normalise(candidate.title) === normalise(proposal.title)) === index)
      .filter((proposal) => (!proposal.topicId || activeTopicIds.has(proposal.topicId)) && (!proposal.queryId || activeQueryIds.has(proposal.queryId)))
      .slice(0, 8));
    setDecisions((items) => [...items, ...newDecisions].slice(-60));
    if (detailSelection && (!activeTopicIds.has(detailSelection.topicId) || !activeQueryIds.has(detailSelection.queryId))) setDetailSelection(null);
    if (nextTopics.some((topic) => topic.fresh)) {
      window.setTimeout(() => setTopics((items) => items.map((topic) => ({ ...topic, fresh: false }))), 900);
    }
  };

  const commandLabel = (operation: WorkspaceOperation) => {
    const target = operation.targetTopicName ? ` · ${operation.targetTopicName}` : "";
    if (operation.type === "add_topic" || operation.type === "propose_topic") return `新增概念：${operation.title ?? ""}`;
    if (operation.type === "add_query" || operation.type === "propose_query") return `新增查询${target}：${operation.title ?? ""}`;
    if (operation.type === "rename_topic") return `重命名概念${target}：${operation.title ?? ""}`;
    if (operation.type === "edit_query") return `修改查询：${operation.title ?? ""}`;
    if (operation.type === "archive_topic") return `归档概念${target}`;
    if (operation.type === "archive_query") return "归档查询";
    return operation.title ?? operation.type;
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
    recordDecision("chat_action_bundle_applied", chosen.map(commandLabel).join(" | "));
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
                      const canvasHeight = queryCanvasHeights[query.id] ?? 520;
                      const queryProposals = proposals.filter((proposal) => proposal.queryId === query.id);
                      return (
                        <div className={`query-row ${query.status} ${expanded ? "query-expanded" : ""}`} key={query.id}>
                          <div className="query-index">Q{queryIndex + 1}</div>
                          <div className="query-main">
                            <button
                              className="query-title-toggle"
                              onClick={() => activeEvidence.length && toggleQueryCanvas(query.id)}
                              aria-expanded={expanded}
                              disabled={!activeEvidence.length}
                            >
                              <span className={`query-chevron ${expanded ? "open" : ""}`}>›</span>
                              <span>{query.text}</span>
                            </button>
                            <div className={`query-meta ${query.status === "idle" ? "muted" : ""}`}>
                              {query.status === "running" && <><span className="loading-dot" /> 正在检索来源可追溯命题…</>}
                              {query.status === "complete" && <><span className="status-dot" /> {sourceMode === "web" ? "联网探索" : "案例库"} · {sourceEvidence.length} 个先例 · {strategyCount} 种策略{savedCount ? ` · 收藏 ${savedCount}` : ""}</>}
                              {query.status === "idle" && "等待探索"}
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
                                  <span>{query.savedView ? `用户证据 · ${activeEvidence.length} 项` : `${sourceMode === "web" ? "联网证据" : "案例库"} · 当前 ${activeEvidence.length} 项 · 已浏览 ${(query.seenEvidenceIds ?? []).length} 项`}</span>
                                  <div>
                                    <button disabled={query.savedView || !sourceEvidence.length} onClick={() => showNextEvidenceBatch(query.id)}>换一批</button>
                                    <button className={query.savedView ? "active" : ""} onClick={() => patchQuery(query.id, (item) => ({ ...item, savedView: !item.savedView }))}>♥ 已收藏 {savedCount}{annotatedCount ? ` · 批注 ${annotatedCount}` : ""}</button>
                                  </div>
                                </div>
                                <div className="query-canvas-shell" style={{ height: `${canvasHeight}px` }}>
                                  <div className="query-canvas-clip">
                                    <div className="query-canvas-grid">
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
                                    </div>
                                  </div>
                                  <button
                                    className="query-canvas-resize"
                                    onPointerDown={(event) => startQueryCanvasResize(query.id, event)}
                                    aria-label="拖动调整子问题案例区域高度"
                                    title="拖动调整高度"
                                  ><span /></button>
                                </div>
                              </div>
                            )}

                            {query.status === "complete" && sourceEvidence.length === 0 && (
                              <div className="empty-results">没有找到直接的来源可追溯命题。可以用更具体的建筑操作、设计意图或空间条件改写查询。</div>
                            )}
                            {queryProposals.map((proposal, index) => renderProposalCard(proposal, index === 0))}
                          </div>
                          <div className="row-actions">
                            <button className="primary-action" onClick={() => runQuery(topic.id, query.id)}>{query.status === "complete" ? "重新检索" : "检索"}</button>
                            <button onClick={() => editQuery(query.id)}>编辑</button>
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

      <aside className="chat-panel" aria-label="AI chat">
        <header className="chat-header">
          <div className="ai-orb">A</div>
          <div>
            <h2>设计伙伴</h2>
            <span>基于当前工作区</span>
          </div>
          <button className="icon-button" aria-label="Chat options">•••</button>
        </header>

        <div
          className="chat-thread"
          ref={chatThreadRef}
          onScroll={(event) => {
            const thread = event.currentTarget;
            chatPinnedToBottom.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 72;
          }}
        >
          <div className="chat-content" ref={chatContentRef}>
            {messages.map((item) => {
              const bundle = item.commandBundleId
                ? commandBundles.find((entry) => entry.id === item.commandBundleId)
                : undefined;
              return (
                <div className="chat-turn" key={item.id}>
                  <div className={`message ${item.role === "user" ? "user-message" : "ai-message"} ${item.fresh ? "message-enter" : ""}`}>
                    {item.role === "assistant" && <span className="message-author">AI</span>}
                    {item.role === "assistant" ? <ProgressiveMarkdownMessage text={item.text} animate={item.fresh} /> : item.text}
                    {item.role === "user" && item.citations && item.citations.length > 0 && (
                      <div className="sent-citations" aria-label="本轮引用的案例">
                        {item.citations.map((citation) => (
                          <button
                            type="button"
                            key={citation.id}
                            onClick={() => setDetailSelection({ topicId: citation.topicId, queryId: citation.queryId, evidenceId: citation.evidenceId })}
                          >
                            ↗ {citation.project}{citation.selectedQuote ? " · 原文选段" : ""}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {bundle && (
                    <section className={`command-bundle command-bundle-${bundle.status}`} aria-label="待执行的工作区更新">
                      <header>
                        <span>工作区更新</span>
                        <small>{bundle.status === "pending" ? "确认后执行" : bundle.status === "applied" ? "已执行" : "已取消"}</small>
                      </header>
                      <div className="command-list">
                        {bundle.operations.map((operation) => (
                          <label key={operation.id}>
                            <input
                              type="checkbox"
                              checked={operation.selected}
                              disabled={bundle.status !== "pending"}
                              onChange={() => toggleCommand(bundle.id, operation.id)}
                            />
                            <span>
                              {commandLabel(operation)}
                              {operation.reason && <small>{operation.reason}</small>}
                            </span>
                          </label>
                        ))}
                      </div>
                      {bundle.status === "pending" && (
                        <footer>
                          <button className="primary-action" onClick={() => confirmCommandBundle(bundle.id)}>确认所选</button>
                          <button className="quiet-button" onClick={() => confirmCommandBundle(bundle.id, true)}>全部确认</button>
                          <button className="quiet-button" onClick={() => cancelCommandBundle(bundle.id)}>取消</button>
                        </footer>
                      )}
                    </section>
                  )}
                </div>
              );
            })}
            {chatBusy && (
              <div className="message ai-message thinking-message" aria-live="polite">
                <span className="message-author">AI</span>
                <span className="thinking-dot" /><span className="thinking-dot" /><span className="thinking-dot" />
              </div>
            )}
            {proposals.length > 0 && (
              <button className="chat-proposal-count" onClick={() => proposalRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                <span>{proposals.length}</span> 条待确认建议在工作区 ↗
              </button>
            )}
            <div className="chat-end" ref={chatEndRef} aria-hidden="true" />
          </div>
        </div>

        <form className="composer" onSubmit={submitChat}>
          {chatCitations.length > 0 && <div className="chat-citations" aria-label="正在引用的案例">
            {chatCitations.map((citation) => <button
              type="button"
              className="citation-chip"
              key={citation.id}
              onClick={() => setDetailSelection({ topicId: citation.topicId, queryId: citation.queryId, evidenceId: citation.evidenceId })}
            >
              <span>{citation.project}{citation.selectedQuote ? " · 原文选段" : ""}</span>
              <i onClick={(event) => { event.stopPropagation(); setChatCitations((items) => items.filter((item) => item.id !== citation.id)); }}>×</i>
            </button>)}
          </div>}
          <textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="讨论设计意图，或明确修改探索计划……" aria-label="给设计伙伴发送消息" />
          <div className="composer-footer">
            <button type="button" className="attach-button" aria-label="Attach brief">＋</button>
            <button type="submit" className="send-button" disabled={!message.trim() || chatBusy}>{chatBusy ? "思考中" : "发送 ↗"}</button>
          </div>
        </form>
      </aside>

      {modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setModal(null);
        }}>
          <section className={`modal-card ${modal === "report" ? "report-modal-card" : ""}`} role="dialog" aria-modal="true" aria-label={modal === "brief" ? "项目任务书" : "探索报告"}>
            <button className="modal-close" onClick={() => setModal(null)} aria-label="Close">×</button>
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
        <EvidenceDetailModal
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
