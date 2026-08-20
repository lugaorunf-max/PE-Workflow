# Precedent Studio

An interactive workspace for source-grounded architectural precedent exploration.

The MVP turns an architectural brief and conversational design intent into editable topics and executable precedent inquiries. Results are retrieved from the project's 200-building corpus, remain linked to source pages, and can be saved or rejected. New inquiry suggestions are always pending until the user accepts them.

## Product flow

`Brief → Topics → Queries → Run → Evidence → Save / Reject → Replan → Summary`

The interface has two synchronized surfaces:

- **Exploration Workspace**: the canonical state of active topics, queries, evidence, and pending proposals.
- **AI Chat**: a natural-language entry point for discussing intent and proposing changes.

Explicit user edits commit immediately. AI-inferred changes remain proposals until accepted.

## Data

The browser loads `public/data/corpus.json`, generated from:

- `../data/processed/wikipedia_broad_proposition_200_v1/propositions.jsonl`
- `../data/processed/wikipedia_broad_proposition_200_v1/projects.jsonl`
- `../data/raw/wikipedia_precedent_images_200_v1/download_records.jsonl`

Rebuild the browser corpus after updating those assets:

```bash
npm run data:build
```

## AI planner

The planner route uses `DEEPSEEK_API_KEY` when available and falls back to a deterministic local planner when it is absent. The key is read only on the server and is never sent to the browser.

Optional environment variables:

```text
DEEPSEEK_API_KEY=...
DEEPSEEK_MODEL=deepseek-chat
```

## Development

```bash
npm install
npm run dev
npm run build
```

User exploration state is persisted locally in the browser for the MVP. A later version can move this state to durable per-user storage without changing the UI model.
