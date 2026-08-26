import type { Decision, Proposal, Topic, WorkspaceOperation } from "./types";

export type WorkspaceOperationState = {
  topics: Topic[];
  archivedTopics: Topic[];
  proposals: Proposal[];
};

export type WorkspaceOperationResult = WorkspaceOperationState & {
  decisions: Decision[];
  archivedQueryIds: string[];
};

type OperationOptions = {
  makeId: (prefix: string) => string;
  now?: () => number;
};

const normalise = (value?: string) => value?.trim().toLocaleLowerCase();

export const workspaceOperationLabel = (operation: WorkspaceOperation) => {
  const target = operation.targetTopicName ? ` · ${operation.targetTopicName}` : "";
  if (operation.type === "add_topic" || operation.type === "propose_topic") return `新增概念：${operation.title ?? ""}`;
  if (operation.type === "add_query" || operation.type === "propose_query") return `新增查询${target}：${operation.title ?? ""}`;
  if (operation.type === "rename_topic") return `重命名概念${target}：${operation.title ?? ""}`;
  if (operation.type === "edit_query") return `修改查询：${operation.title ?? ""}`;
  if (operation.type === "archive_topic") return `归档概念${target}`;
  if (operation.type === "archive_query") return "归档查询";
  return operation.title ?? operation.type;
};

export const applyWorkspaceOperationBatch = (
  state: WorkspaceOperationState,
  operations: WorkspaceOperation[],
  { makeId, now = Date.now }: OperationOptions,
): WorkspaceOperationResult => {
  const topics = state.topics.map((topic) => ({ ...topic, queries: [...topic.queries] }));
  const archivedTopics = [...state.archivedTopics];
  const proposals: Proposal[] = [];
  const decisions: Decision[] = [];
  const archivedQueryIds: string[] = [];
  const decide = (type: string, detail: string) => decisions.push({ id: makeId("decision"), type, detail, createdAt: now() });
  const findTopicIndex = (operation: WorkspaceOperation) => topics.findIndex((topic) =>
    (operation.targetTopicId && topic.id === operation.targetTopicId)
    || (operation.targetTopicName && normalise(topic.name) === normalise(operation.targetTopicName)),
  );

  operations.forEach((operation) => {
    if (operation.type === "add_topic" && operation.title?.trim()) {
      if (topics.some((topic) => normalise(topic.name) === normalise(operation.title))) return;
      const topic: Topic = { id: makeId("topic"), name: operation.title.trim(), expanded: true, fresh: true, queries: [] };
      topics.push(topic);
      decide("topic_added", topic.name);
      return;
    }
    if (operation.type === "propose_topic" && operation.title?.trim()) {
      proposals.push({ id: makeId("proposal"), kind: "topic", title: operation.title.trim(), reason: operation.reason, source: "chat" });
      return;
    }

    const topicIndex = findTopicIndex(operation);
    if (operation.type === "add_query" && topicIndex >= 0 && operation.title?.trim()) {
      const topic = topics[topicIndex];
      if (topic.queries.some((query) => normalise(query.text) === normalise(operation.title))) return;
      topics[topicIndex] = {
        ...topic,
        expanded: true,
        queries: [...topic.queries, { id: makeId("query"), text: operation.title.trim(), status: "idle", evidence: [] }],
      };
      decide("query_added", `${topic.name}: ${operation.title.trim()}`);
      return;
    }
    if (operation.type === "propose_query" && topicIndex >= 0 && operation.title?.trim()) {
      proposals.push({
        id: makeId("proposal"),
        kind: "query",
        title: operation.title.trim(),
        topicId: topics[topicIndex].id,
        reason: operation.reason,
        source: "chat",
      });
      return;
    }
    if (operation.type === "rename_topic" && topicIndex >= 0 && operation.title?.trim()) {
      const previous = topics[topicIndex].name;
      topics[topicIndex] = { ...topics[topicIndex], name: operation.title.trim(), fresh: true };
      decide("topic_renamed", `${previous} -> ${operation.title.trim()}`);
      return;
    }
    if (operation.type === "archive_topic" && topicIndex >= 0) {
      const [removed] = topics.splice(topicIndex, 1);
      archivedTopics.push(removed);
      decide("topic_archived", removed.name);
      return;
    }

    const queryOwnerIndex = topics.findIndex((topic) => topic.queries.some((query) => query.id === operation.targetQueryId));
    if (queryOwnerIndex < 0) return;
    const owner = topics[queryOwnerIndex];
    const queryIndex = owner.queries.findIndex((query) => query.id === operation.targetQueryId);
    if (operation.type === "edit_query" && operation.title?.trim()) {
      const previous = owner.queries[queryIndex].text;
      const queries = [...owner.queries];
      queries[queryIndex] = { ...queries[queryIndex], text: operation.title.trim(), retrievalTextEn: undefined, status: "idle", evidence: [] };
      topics[queryOwnerIndex] = { ...owner, queries };
      decide("query_edited", `${previous} -> ${operation.title.trim()}`);
    } else if (operation.type === "archive_query") {
      const removed = owner.queries[queryIndex];
      topics[queryOwnerIndex] = { ...owner, queries: owner.queries.filter((query) => query.id !== removed.id) };
      archivedQueryIds.push(removed.id);
      decide("query_archived", removed.id);
    }
  });

  const activeTopicIds = new Set(topics.map((topic) => topic.id));
  const activeQueryIds = new Set(topics.flatMap((topic) => topic.queries.map((query) => query.id)));
  const mergedProposals = [...proposals, ...state.proposals]
    .filter((proposal, index, all) => all.findIndex((candidate) => normalise(candidate.title) === normalise(proposal.title)) === index)
    .filter((proposal) => (!proposal.topicId || activeTopicIds.has(proposal.topicId)) && (!proposal.queryId || activeQueryIds.has(proposal.queryId)))
    .slice(0, 8);

  return { topics, archivedTopics, proposals: mergedProposals, decisions, archivedQueryIds };
};
