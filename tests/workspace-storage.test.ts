import assert from "node:assert/strict";
import test from "node:test";
import { readJsonState, readWorkspaceState, writeWorkspaceState } from "../lib/workspace-storage.ts";
import type { PersistedWorkspaceState } from "../lib/types.ts";

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
};

test("workspace state round-trips through storage", () => {
  const storage = memoryStorage();
  const state: PersistedWorkspaceState = {
    project: { title: "Museum", brief: "A public museum", summary: "" },
    topics: [],
    archivedTopics: [],
    proposals: [],
    dismissedSuggestions: [],
    decisions: [],
    messages: [],
    commandBundles: [],
  };

  writeWorkspaceState(storage, state);
  assert.deepEqual(readWorkspaceState(storage), state);
});

test("malformed storage is ignored instead of crashing hydration", () => {
  const storage = memoryStorage();
  storage.setItem("bad", "{not-json");
  assert.equal(readJsonState(storage, "bad"), null);
});
