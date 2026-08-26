"use client";

import type { FormEvent, RefObject } from "react";
import type { ChatMessage, CommandBundle, EvidenceCitation, Proposal } from "../lib/types";
import { workspaceOperationLabel } from "../lib/workspace-operations";
import { ProgressiveMarkdownMessage } from "./chat-message";

type ChatPanelProps = {
  messages: ChatMessage[];
  commandBundles: CommandBundle[];
  proposals: Proposal[];
  citations: EvidenceCitation[];
  message: string;
  busy: boolean;
  threadRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  endRef: RefObject<HTMLDivElement | null>;
  onPinnedChange: (pinned: boolean) => void;
  onOpenCitation: (citation: EvidenceCitation) => void;
  onToggleCommand: (bundleId: string, operationId: string) => void;
  onConfirmBundle: (bundleId: string, selectAll?: boolean) => void;
  onCancelBundle: (bundleId: string) => void;
  onJumpToProposals: () => void;
  onRemoveCitation: (citationId: string) => void;
  onMessageChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

export function ChatPanel({
  messages,
  commandBundles,
  proposals,
  citations,
  message,
  busy,
  threadRef,
  contentRef,
  endRef,
  onPinnedChange,
  onOpenCitation,
  onToggleCommand,
  onConfirmBundle,
  onCancelBundle,
  onJumpToProposals,
  onRemoveCitation,
  onMessageChange,
  onSubmit,
}: ChatPanelProps) {
  return (
    <aside className="chat-panel" aria-label="AI chat">
      <header className="chat-header">
        <div className="ai-orb">A</div>
        <div><h2>设计伙伴</h2><span>基于当前工作区</span></div>
        <button className="icon-button" aria-label="Chat options">•••</button>
      </header>

      <div
        className="chat-thread"
        ref={threadRef}
        onScroll={(event) => {
          const thread = event.currentTarget;
          onPinnedChange(thread.scrollHeight - thread.scrollTop - thread.clientHeight < 72);
        }}
      >
        <div className="chat-content" ref={contentRef}>
          {messages.map((item) => {
            const bundle = item.commandBundleId
              ? commandBundles.find((entry) => entry.id === item.commandBundleId)
              : undefined;
            return (
              <div className="chat-turn" key={item.id}>
                <div className={`message ${item.role === "user" ? "user-message" : "ai-message"} ${item.fresh ? "message-enter" : ""}`}>
                  {item.role === "assistant" && <span className="message-author">AI</span>}
                  {item.role === "assistant" ? <ProgressiveMarkdownMessage text={item.text} animate={item.fresh} /> : item.text}
                  {item.role === "user" && item.citations?.length ? (
                    <div className="sent-citations" aria-label="本轮引用的案例">
                      {item.citations.map((citation) => (
                        <button type="button" key={citation.id} onClick={() => onOpenCitation(citation)}>
                          ↗ {citation.project}{citation.selectedQuote ? " · 原文选段" : ""}
                        </button>
                      ))}
                    </div>
                  ) : null}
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
                            onChange={() => onToggleCommand(bundle.id, operation.id)}
                          />
                          <span>{workspaceOperationLabel(operation)}{operation.reason && <small>{operation.reason}</small>}</span>
                        </label>
                      ))}
                    </div>
                    {bundle.status === "pending" && (
                      <footer>
                        <button className="primary-action" onClick={() => onConfirmBundle(bundle.id)}>确认所选</button>
                        <button className="quiet-button" onClick={() => onConfirmBundle(bundle.id, true)}>全部确认</button>
                        <button className="quiet-button" onClick={() => onCancelBundle(bundle.id)}>取消</button>
                      </footer>
                    )}
                  </section>
                )}
              </div>
            );
          })}
          {busy && (
            <div className="message ai-message thinking-message" aria-live="polite">
              <span className="message-author">AI</span>
              <span className="thinking-dot" /><span className="thinking-dot" /><span className="thinking-dot" />
            </div>
          )}
          {proposals.length > 0 && (
            <button className="chat-proposal-count" onClick={onJumpToProposals}>
              <span>{proposals.length}</span> 条待确认建议在工作区 ↗
            </button>
          )}
          <div className="chat-end" ref={endRef} aria-hidden="true" />
        </div>
      </div>

      <form className="composer" onSubmit={onSubmit}>
        {citations.length > 0 && (
          <div className="chat-citations" aria-label="正在引用的案例">
            {citations.map((citation) => (
              <div className="citation-chip" key={citation.id}>
                <button type="button" className="citation-chip-open" onClick={() => onOpenCitation(citation)}>
                  {citation.project}{citation.selectedQuote ? " · 原文选段" : ""}
                </button>
                <button type="button" className="citation-chip-remove" onClick={() => onRemoveCitation(citation.id)} aria-label={`移除 ${citation.project} 引用`}>×</button>
              </div>
            ))}
          </div>
        )}
        <textarea value={message} onChange={(event) => onMessageChange(event.target.value)} placeholder="讨论设计意图，或明确修改探索计划……" aria-label="给设计伙伴发送消息" />
        <div className="composer-footer">
          <button type="button" className="attach-button" aria-label="Attach brief">＋</button>
          <button type="submit" className="send-button" disabled={!message.trim() || busy}>{busy ? "思考中" : "发送 ↗"}</button>
        </div>
      </form>
    </aside>
  );
}
