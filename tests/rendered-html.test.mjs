import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html", host: "localhost" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the precedent exploration workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Precedent Studio<\/title>/i);
  assert.match(html, /Exploration workspace/);
  assert.match(html, /Public Ground Floor/);
  assert.match(html, /Design partner/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview/i);
});

test("ships the complete source-grounded browser corpus", async () => {
  const payload = JSON.parse(await readFile(new URL("../public/data/corpus.json", import.meta.url), "utf8"));
  assert.equal(payload.count, 2311);
  assert.equal(payload.corpus.length, 2311);
  assert.equal(new Set(payload.corpus.map((item) => item.projectId)).size, 200);
  assert.ok(payload.corpus.every((item) => item.strategy && item.intention && item.sourceUrl));
});
