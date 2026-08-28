"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

type EvidenceWaterfallProps = {
  children: ReactNode;
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
};

export function EvidenceWaterfall({ children, hasMore, loading, onLoadMore }: EvidenceWaterfallProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const callbackRef = useRef(onLoadMore);

  useEffect(() => {
    callbackRef.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const viewport = viewportRef.current;
    if (!sentinel || !viewport || !hasMore || loading || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) callbackRef.current();
    }, { root: viewport, rootMargin: "900px 0px", threshold: 0.01 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loading]);

  return (
    <div ref={viewportRef} className="query-canvas-viewport">
      <div className="query-canvas-grid">{children}</div>
      <div ref={sentinelRef} className={`waterfall-sentinel ${loading ? "loading" : ""}`} aria-live="polite">
        {loading ? "正在准备更多案例…" : hasMore ? "继续向下浏览" : "当前检索结果已展示完"}
      </div>
    </div>
  );
}
