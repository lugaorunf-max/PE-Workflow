import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import net from "node:net";
import test from "node:test";

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForServer(url, processHandle, getOutput) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (processHandle.exitCode !== null) {
      throw new Error(`Next.js exited before becoming ready.\n${getOutput()}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {
      // The production server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for ${url}.\n${getOutput()}`);
}

test("standard Next.js production server renders the precedent exploration workspace", async (t) => {
  const port = await freePort();
  const nextBin = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
  let output = "";
  const processHandle = spawn(
    process.execPath,
    [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, NODE_ENV: "production" } },
  );
  processHandle.stdout.on("data", (chunk) => { output += chunk; });
  processHandle.stderr.on("data", (chunk) => { output += chunk; });
  t.after(() => processHandle.kill());

  const response = await waitForServer(`http://127.0.0.1:${port}/`, processHandle, () => output);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Precedent Studio<\/title>/i);
  assert.match(html, /开始新的先例探索/);
  assert.match(html, /从真实项目开始/);
  assert.match(html, /设计伙伴/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview/i);
});

test("ships the complete source-grounded browser corpus", async () => {
  const payload = JSON.parse(await readFile(new URL("../public/data/corpus.json", import.meta.url), "utf8"));
  assert.equal(payload.count, 2311);
  assert.equal(payload.corpus.length, 2311);
  assert.equal(new Set(payload.corpus.map((item) => item.projectId)).size, 200);
  assert.ok(payload.corpus.every((item) => item.strategy && item.intention && item.sourceUrl));
});
