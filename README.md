# Knowledge Scan

A local-first, AI-assisted **diagnostic knowledge assessment and mastery tracker** for any subject: software, databases, law, commerce, accounting, medicine, management and so on. You name a subject. Knowledge Scan maps it, generates a varied assessment that covers the map, grades your answers against rubrics written before you answered, and tracks mastery, gaps and spaced revision over time.

## Features

- **Works for any field.** The knowledge map, question types and rubrics don't assume a programming subject. Code questions appear only when the subject is technical.
- **Planned coverage.** A seeded blueprint spreads questions across topics, subtopics, 13 question types (MCQ, multi-select, misconception, explain, scenario, case investigation, trade-off, find-the-error, predict-the-outcome, build/draft, edge case, design, optimisation), difficulties and skills.
- **Assessment modes:** full, gap (targets known weaknesses and their prerequisites), mastery challenge (advanced/expert only), and informal revision practice.
- **Exam experience:** autosave, confidence rating per answer, "I don't know", mark for review, a timer, and resume after a refresh or a closed tab.
- **Fair grading.** Objective questions are graded deterministically from the answer key. Written answers are graded by AI against a per-question rubric with weighted dimensions. An answer that looks inconsistent or uncertain gets a second, independent pass, and you can ask for a re-evaluation with your own argument.
- **All numbers come from code.** Scores, coverage, calibration (confidence vs. correctness), heatmaps and skill breakdowns are computed by the app. The AI only writes the narrative and the study plan.
- **Mastery tracking:** recency-weighted estimates per subtopic. A subtopic needs enough evidence before it gets a classification: "Not assessed" is never shown as 0, and "Demonstrated mastery" requires two assessments plus hard practical evidence.
- **Gaps and revision:** gaps are categorised (critical, misconception, fundamentals, internals, practical, edge cases…) and come with a learning plan. Revision is scheduled with spaced repetition (1 → 3 → 7 → 14 → 30 days).
- **Reports** download as HTML, Markdown or JSON.

## Architecture

```
browser (React, Next.js app router)            server (Next.js route handlers)
┌───────────────────────────────────┐          ┌──────────────────────────────┐    Sarvam AI
│ lib/client/*  orchestration       │  POST    │ app/api/ai/[task]/route.ts    │──▶ Groq
│ lib/domain/*  pure logic          │ ───────▶ │ lib/ai/tasks.ts  (Zod I/O)    │    OpenRouter
│ lib/db.ts     IndexedDB (Dexie)   │ ◀─────── │ lib/ai/llm.ts    (retries…)   │   (/chat/completions)
└───────────────────────────────────┘   JSON   └──────────────────────────────┘
```

- **Local-first by design.** All data lives in the browser's IndexedDB via Dexie (`lib/db.ts`). The owner chose not to have a server database.
- **Multiple AI providers** (`lib/ai/providers.ts`): Sarvam AI, Groq and OpenRouter, all via their OpenAI-compatible chat-completions APIs. Choose a default provider and, optionally, a different provider/model per task in Settings.
- **Bring your own key.** Paste your own API key per provider in Settings → AI providers. It is stored only in this browser, sent to this app's server in a request header for each AI call, never logged or stored on the server, and never written into backup files. A server env key (e.g. `GROQ_API_KEY`) is used when you haven't saved one. "Test" lists the models your key can use.
- **Resilient AI client** (`lib/ai/llm.ts`):
  - exponential backoff on 429, 5xx, network errors and timeouts, honouring `Retry-After`;
  - a larger token budget when the output was truncated;
  - one repair round-trip when the JSON is invalid or fails the schema;
  - structured-output fallback `json_schema` → `json_object` → prompt-only JSON, for models that don't support a mode;
  - provider-specific reasoning controls (Sarvam `reasoning_effort`, Groq `reasoning_effort`/`reasoning_format`, OpenRouter `reasoning.effort`);
  - per-call token accounting; cost in ₹ for Sarvam (price list) and $ for OpenRouter (reported by the API). Groq doesn't report cost.
- **Pipeline:**
  1. knowledge map (topics → subtopics, importance, prerequisites)
  2. blueprint (`lib/domain/blueprint.ts`, deterministic for a seed)
  3. batched generation, then structural checks (`lib/domain/question-checks.ts`), AI review and near-duplicate removal
  4. exam with autosave
  5. evaluation: deterministic for objective questions, rubric-based AI for written answers, with a second pass when needed
  6. aggregates computed in code (`lib/domain/scoring.ts`)
  7. mastery, gaps and revision schedule (`lib/domain/mastery.ts`)
  8. AI analysis and learning plan
  9. downloadable HTML, Markdown or JSON report

  Each stage checkpoints to IndexedDB, so it can be resumed and is idempotent. Nothing is generated or billed twice.
- **Prompt-injection defence.** Learner answers are wrapped in `<user_answer>` and similar tags, with any delimiter tags inside them stripped. The evaluator is told that this content is untrusted data and should be flagged as `prompt_injection`.

## Setup

```bash
npm install
cp .env.example .env.local   # optional: server-side keys/models
npm run dev                  # http://localhost:3000
```

No server key? Open **Settings → AI providers**, paste a Sarvam, Groq or OpenRouter key, press **Test**, and pick the default provider.

### Environment variables (all optional)

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | first provider with a key, else `sarvam` | Default provider when the browser doesn't pick one |
| `SARVAM_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` | — | Server-side keys (a user's own key from Settings takes precedence) |
| `SARVAM_BASE_URL` / `GROQ_BASE_URL` / `OPENROUTER_BASE_URL` | official endpoints | API base URLs |
| `SARVAM_GENERATION_MODEL` / `SARVAM_EVALUATION_MODEL` | `glm5.3-flash` | Sarvam models (allow-listed) |
| `SARVAM_VALIDATION_MODEL`, `SARVAM_ANALYSIS_MODEL`, `SARVAM_PLAN_MODEL` | generation model | Optional Sarvam per-task overrides |
| `GROQ_MODEL` / `OPENROUTER_MODEL` | `openai/gpt-oss-120b` | Default model for that provider (any model id your account can use) |
| `AI_MAX_CONCURRENCY` | `8` | Concurrent upstream calls per provider per server instance |

In Settings you can also set provider, model, reasoning effort and max tokens per task. Smaller, faster models make question generation much quicker.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / serve |
| `npm test` | Unit and IndexedDB integration tests (Vitest, `fake-indexeddb`, mocked AI; no network) |
| `npm run test:watch` | Tests in watch mode |
| `npm run test:e2e` | Full pipeline (generate → answer → submit → evaluate → profile) through the real route handlers against a mock Sarvam server. Start a dev server first: `SARVAM_API_KEY=test-key SARVAM_BASE_URL=http://localhost:4010/v2 npx next dev -p 3100` |
| `npm run test:live` | Live evaluation-quality checks against the real Sarvam API (needs `SARVAM_API_KEY` in the environment; costs tokens) |

## Data persistence & backup

- Everything is stored **in this browser only**, in IndexedDB for this site's origin. Other browsers, devices and private windows don't see it.
- On first use the app asks the browser for **persistent storage**, so the data is not evicted when the disk is under pressure. The browser may still decline.
- Use **Export backup** and **Import backup** (JSON) to move data between browsers or keep a copy.
- **Clearing site data or browser storage permanently deletes your history** unless you have exported a backup.

## Limitations

- Code answers are **reviewed statically** by the AI. They are never executed.
- Scores, mastery levels and gap severities are **application heuristics**, not validated psychometric measurements. AI grading can be wrong. Use re-evaluation, and treat any result with thin evidence as indicative only.
- There is **no authentication**. Anyone who can reach the deployment can use your API key through the proxy routes, so run the app locally or deploy it privately (behind access protection).
