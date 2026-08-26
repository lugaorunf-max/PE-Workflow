import assert from "node:assert/strict";
import test from "node:test";
import { applyWorkspaceOperationBatch, workspaceOperationLabel } from "../lib/workspace-operations.ts";
import type { Topic } from "../lib/types.ts";

const idFactory = () => {
  let value = 0;
  return (prefix: string) => `${prefix}-${++value}`;
};

test("a command batch adds topics and targeted queries without duplicates", () => {
  const makeId = idFactory();
  const first = applyWorkspaceOperationBatch(
    { topics: [], archivedTopics: [], proposals: [] },
    [{ type: "add_topic", title: "Public Ground" }],
    { makeId, now: () => 10 },
  );
  const topicId = first.topics[0].id;
  const second = applyWorkspaceOperationBatch(
    first,
    [
      { type: "add_query", targetTopicId: topicId, title: "How can the ground remain public?" },
      { type: "add_query", targetTopicId: topicId, title: "How can the ground remain public?" },
    ],
    { makeId, now: () => 20 },
  );

  assert.equal(second.topics.length, 1);
  assert.equal(second.topics[0].queries.length, 1);
  assert.equal(second.decisions.filter((entry) => entry.type === "query_added").length, 1);
});

test("archiving a query reports the id and preserves the parent topic", () => {
  const topics: Topic[] = [{
    id: "T1",
    name: "Climate",
    expanded: true,
    queries: [{ id: "Q1", text: "How can shaded edges ventilate?", status: "idle", evidence: [] }],
  }];
  const result = applyWorkspaceOperationBatch(
    { topics, archivedTopics: [], proposals: [] },
    [{ type: "archive_query", targetQueryId: "Q1" }],
    { makeId: idFactory(), now: () => 30 },
  );

  assert.equal(result.topics[0].queries.length, 0);
  assert.deepEqual(result.archivedQueryIds, ["Q1"]);
});

test("workspace operation labels are shared by command cards and decision logs", () => {
  assert.equal(
    workspaceOperationLabel({ type: "add_topic", title: "公共首层" }),
    "新增概念：公共首层",
  );
  assert.equal(
    workspaceOperationLabel({ type: "add_query", targetTopicName: "公共首层", title: "如何保持地面开放？" }),
    "新增查询 · 公共首层：如何保持地面开放？",
  );
});
