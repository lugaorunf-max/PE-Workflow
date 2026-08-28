"use client";

/* eslint-disable @next/next/no-img-element -- corpus and web evidence use dynamic, source-owned image URLs */

import { createPortal } from "react-dom";
import {
  DragEvent as ReactDragEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { loadProjectDetail, peekProjectDetail } from "../lib/project-details";
import type { Evidence, EvidenceAnnotation, ProjectDetail } from "../lib/types";

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

export function EvidenceCard({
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

export function EvidenceDetail({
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
  const [detail, setDetail] = useState<ProjectDetail | null>(() => peekProjectDetail(item.projectId) ?? null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ start: number; end: number; quote: string; x: number; y: number } | null>(null);
  const [openAnnotationId, setOpenAnnotationId] = useState<string | null>(null);

  useEffect(() => {
    if (item.sourceKind === "web") return;
    let active = true;
    loadProjectDetail(item.projectId)
      .then((payload) => { if (active) setDetail(payload); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [item.projectId, item.sourceKind]);

  const resolvedDetail = item.sourceKind !== "web" && detail?.projectId === item.projectId ? detail : null;
  const images = useMemo(() => {
    const candidates = [item.imageUrl, ...(item.imageUrls ?? []), ...(resolvedDetail?.images ?? []).map((image) => image.url)].filter(Boolean);
    return [...new Set(candidates)].slice(0, 12);
  }, [resolvedDetail, item.imageUrl, item.imageUrls]);
  const sourceText = resolvedDetail?.fullText || item.fullText || item.quote;

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const addCaseAnnotation = () => {
    const note = window.prompt("写下你对这个案例的判断");
    if (note?.trim()) onAddAnnotation({ type: "case", note: note.trim() });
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
      const origin = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
      const element = origin?.closest<HTMLElement>("[data-source-start]");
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
        <button className="annotation-dot" onClick={() => setOpenAnnotationId((current) => current === annotation.id ? null : annotation.id)} aria-label="查看批注" />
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
          <section><span>Strategy</span><h3>{item.strategyZh || item.strategy}</h3></section>
          <section><span>Documented intention</span><h3>{item.intentionZh || item.intention}</h3></section>
          <blockquote>{item.quote}</blockquote>
          {caseAnnotations.length > 0 && <section className="detail-case-annotations">
            <span>我的案例批注</span>
            {caseAnnotations.map((annotation) => <p key={annotation.id}>{annotation.note}</p>)}
          </section>}
          {sourceText ? (
            <section className="full-source-text">
              <div className="source-text-heading"><span>{item.sourceKind === "web" ? "网页来源正文" : "Wikipedia 项目原文"}</span><small>划选文字可批注或引用到对话</small></div>
              <div ref={sourceRef} className="annotatable-source" role="textbox" aria-readonly="true" tabIndex={0}>{renderAnnotatedSource(sourceText)}</div>
            </section>
          ) : <p className="detail-loading">正在载入项目原文…</p>}
          <a className="detail-source-link" href={item.sourceUrl} target="_blank" rel="noreferrer">查看原始来源 ↗</a>
        </div>
      </section>
      {selection && createPortal(<div className="selection-action-tool" role="toolbar" aria-label="选中文本操作" style={{ left: selection.x, top: selection.y }} onMouseDown={(event) => event.preventDefault()}>
        <button onClick={commitSourceAnnotation}>添加批注</button>
        <button onClick={() => { onCite(selection.quote); window.getSelection()?.removeAllRanges(); setSelection(null); }}>引用到对话</button>
      </div>, document.body)}
    </div>
  );
}
