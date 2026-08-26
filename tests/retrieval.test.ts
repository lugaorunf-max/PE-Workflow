import assert from "node:assert/strict";
import test from "node:test";
import { searchCorpus, tokenize, visibleEvidenceForQuery } from "../lib/retrieval.ts";
import type { CorpusItem, ExploreQuery } from "../lib/types.ts";

const item = (overrides: Partial<CorpusItem>): CorpusItem => ({
  id: "P-1",
  projectId: "PROJECT-1",
  project: "Open Ground Hall",
  family: "civic",
  region: "Asia",
  year: "2020",
  strategy: "Raise the occupied volume on pilotis",
  target: "ground floor",
  intention: "Maintain continuous public pedestrian access",
  condition: "dense urban site",
  quote: "The raised volume keeps the ground plane open to pedestrians.",
  sourceUrl: "https://example.com/project-1",
  imageUrl: "https://example.com/project-1.jpg",
  imageDescriptionUrl: "",
  imageLicense: "",
  imageArtist: "",
  ...overrides,
});

test("Chinese architectural phrases expand into the retrieval vocabulary", () => {
  const tokens = tokenize("首层架空并保持公共空间连续");
  assert(tokens.includes("raise"));
  assert(tokens.includes("pilotis"));
  assert(tokens.includes("public"));
});

test("retrieval prioritises intention matches and deduplicates projects", () => {
  const corpus = [
    item({ id: "P-1A" }),
    item({ id: "P-1B", strategy: "Use a porous podium", intention: "Maintain continuous public pedestrian access" }),
    item({ id: "P-2", projectId: "PROJECT-2", project: "Flood House", strategy: "Raise the dwelling", intention: "Protect rooms from flooding" }),
  ];

  const results = searchCorpus(corpus, "How can buildings maintain publicly accessible ground space?", 8);
  assert.equal(results[0]?.projectId, "PROJECT-1");
  assert.equal(results.filter((entry) => entry.projectId === "PROJECT-1").length, 1);
});

test("saved view contains saved and annotated evidence only", () => {
  const evidence = [
    item({ id: "saved" }),
    item({ id: "annotated", projectId: "PROJECT-2" }),
    item({ id: "plain", projectId: "PROJECT-3" }),
  ];
  const query: ExploreQuery = {
    id: "Q1",
    text: "test",
    status: "complete",
    savedView: true,
    evidence: [
      { ...evidence[0], saved: true },
      { ...evidence[1], annotations: [{ id: "A1", evidenceId: "annotated", type: "case", note: "useful", createdAt: 1 }] },
      evidence[2],
    ],
  };

  assert.deepEqual(visibleEvidenceForQuery(query).map((entry) => entry.id), ["saved", "annotated"]);
});
