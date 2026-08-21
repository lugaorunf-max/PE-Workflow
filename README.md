# Precedent Studio / 建筑先例探索工作台

An interactive, source-grounded workspace for architectural precedent exploration.

一个把建筑任务书与设计倾向转化为可编辑探索计划，并以来源可追溯案例持续推动探索的 AI 工作台。

## What it does / 核心流程

`Brief → Clarify → Confirm Topics → Confirm Queries → Retrieve → Save / Reject / Annotate → Replan → Report`

- **Workspace** is the canonical state: Topics, Queries, evidence, annotations, and proposals.
- **Chat** is the conversational interface. It reasons over the brief, workspace state, retrieved evidence, saved or annotated evidence, and recent dialogue.
- Brief upload is progressive: the AI first summarises and clarifies; it does not fill the workspace automatically.
- Workspace changes produced through Chat appear as selectable command bundles. Nothing is committed until the user confirms it.
- Evidence-triggered suggestions remain proposals under the relevant Query.
- Reports use saved or annotated evidence by default and preserve real source links.

用户在 Workspace 中直接编辑会立即生效；Chat 产生的修改先显示为可勾选的命令卡，确认后才执行。AI 推断出的方向不会静默写入工作区。

## Data / 数据

The browser corpus is generated into `public/data/corpus.json` from the local 200-project source-grounded dataset. Project image/text packages are stored under `public/data/projects/`.

```bash
pnpm run data:build
```

## DeepSeek

Copy `.env.example` to `.env.local` and set:

```text
DEEPSEEK_API_KEY=your_server_side_key
DEEPSEEK_MODEL=deepseek-chat
```

The key is read only by server routes. Never place it in client code or commit `.env.local`.

## Development / 本地运行

```bash
corepack enable
pnpm install
pnpm run dev
```

Open `http://localhost:3000`.

```bash
pnpm run lint
pnpm run test
```

## Docker and CloudBase Run / 腾讯云部署准备

The repository includes a production `Dockerfile`, so it can be built by Tencent CloudBase Run or another container platform. Configure `DEEPSEEK_API_KEY` as a server-side environment variable in the hosting console.

```text
GitHub (primary open-source repository)
  └─ Gitee mirror for mainland code access

Tencent CloudBase Run
  ├─ web application + agent API
  ├─ server-side DeepSeek proxy
  ├─ trial-token budget service (deployment integration)
  └─ consented event logging (deployment integration)
```

The public demo should not require visitor login. GitHub Pages is not suitable because this application needs server-side API routes and secrets.

## Trial logging and budgets / 试用日志与预算

The local MVP deliberately does **not** silently collect research logs. A production research deployment should add an opt-in consent screen and connect structured events to a private database. Recommended events include `brief_uploaded`, `topic_accepted`, `query_run`, `evidence_viewed`, `evidence_saved`, `evidence_annotated`, `summary_generated`, and aggregate LLM usage.

Use one opaque trial token per participant and enforce only a total link budget (for example, CNY 1). Keep a bounded internal agent-step limit as a technical safeguard. Persistent ledgers and event storage belong in the deployment backend, not the public repository.

## Security

- Do not commit API keys, access tokens, participant data, or deployment credentials.
- Revoke any token that has appeared in chat, screenshots, shell history, or Git URLs.
- Use anonymous participant IDs and obtain consent before storing briefs or conversations.

## Current MVP storage

Workspace state is stored in the browser with `localStorage`. Export/import JSON is available for portable sessions. Production multi-user storage is intentionally separated from the open-source client.
