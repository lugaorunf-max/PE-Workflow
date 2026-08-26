"use client";

import { ReactNode, useEffect, useMemo, useState } from "react";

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

export function MarkdownMessage({ text }: { text: string }) {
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
      list.push({ text: unordered?.[1] ?? ordered?.[1] ?? line, ordered: Boolean(ordered) });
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

export function ProgressiveMarkdownMessage({ text, animate }: { text: string; animate?: boolean }) {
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
