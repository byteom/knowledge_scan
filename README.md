<div align="center">

# Knowledge Scan

**Find out what you actually know — not what you think you know.**

An AI-powered diagnostic assessment and mastery tracker for **any subject**: software engineering, databases, law, commerce, accounting, medicine, management, science and more.

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![CI](https://github.com/byteom/knowledge_scan/actions/workflows/ci.yml/badge.svg)](https://github.com/byteom/knowledge_scan/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](CONTRIBUTING.md)
[![Local-first](https://img.shields.io/badge/data-local--first-6f42c1)](#your-data-stays-with-you)
[![AI providers](https://img.shields.io/badge/AI-Sarvam_·_Groq_·_OpenRouter-orange)](#ai-providers--bring-your-own-key)

</div>

---

Most quiz apps tell you a score. Knowledge Scan tells you **where your understanding breaks down** — which concepts you genuinely understand, which ones you only recognise, where you are confidently wrong, and exactly what to study next. Then it re-tests you on those gaps with fresh questions until the evidence shows real mastery.

## Table of contents

- [Highlights](#highlights)
- [How it works](#how-it-works)
- [Question types](#question-types)
- [Scoring you can trust](#scoring-you-can-trust)
- [Quick start](#quick-start)
- [AI providers & bring your own key](#ai-providers--bring-your-own-key)
- [Configuration](#configuration)
- [Your data stays with you](#your-data-stays-with-you)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Deployment](#deployment)
- [Limitations](#limitations)
- [Contributing](#contributing)
- [License](#license)

## Highlights

| | |
| --- | --- |
| 🧭 **Any subject** | Type a subject and an optional scope. The AI builds a topic → subtopic knowledge map with importance and prerequisites. Code questions only appear for technical subjects; a law or accounting assessment uses clauses, case facts and statements instead. |
| 🎯 **Planned coverage** | A deterministic blueprint spreads questions across subtopics, 13 question formats, 4 difficulty levels and 10 cognitive skills — not a pile of random questions. |
| ⚡ **Fast generation** | Small batches generated in parallel; you can start answering as soon as the first few questions pass validation. **Stop generation** at any time and keep what's ready. |
| ✅ **Validated questions** | Every question passes structural checks, an independent AI review (wrong answer keys, ambiguity, contradictory options) and near-duplicate detection against everything you've been asked before. |
| 🧑‍⚖️ **Rubric-based grading** | Rubrics are written *before* you answer. Objective questions are graded by code; written answers by AI against weighted dimensions, with partial credit and a second independent pass when a grade looks uncertain or inconsistent. |
| 🎚️ **Confidence calibration** | Rate your confidence on every answer (or say "I don't know" with no extra penalty). The report shows where you were confidently wrong — the misconceptions that matter most. |
| 📈 **Mastery tracking** | Recency-weighted mastery per subtopic that only classifies a concept once there is enough varied evidence. Untested concepts are **Not assessed**, never 0%. |
| 🩹 **Gaps → plan → retest** | Gaps grouped by kind (critical, misconceptions, fundamentals, practical, edge cases, …), a targeted learning plan, and one-click gap re-assessments with brand-new questions. |
| 🔁 **Spaced revision** | Weak concepts come back for revision after 1 → 3 → 7 → 14 → 30 days, adjusted by how you perform. |
| 🌐 **English, Hindi, Hinglish** | Questions can be generated in any of the three; answers in any language are graded identically. |
| 📄 **Downloadable reports** | HTML, Markdown or JSON — downloaded automatically when evaluation finishes (configurable). |
| 🔑 **Bring your own key** | Use Sarvam AI, Groq or OpenRouter with your own API key, stored only in your browser. |

## How it works

```mermaid
flowchart LR
    A[Subject + scope] --> B[AI knowledge map<br/>topics · subtopics · prerequisites]
    B --> C[Coverage blueprint<br/>types · difficulty · skills]
    C --> D[Batched generation<br/>+ structural checks<br/>+ AI review + dedupe]
    D --> E[Exam<br/>autosave · confidence · timer]
    E --> F[Evaluation<br/>answer key + rubric AI<br/>+ second pass]
    F --> G[Results computed in code<br/>scores · coverage · calibration]
    G --> H[Mastery · gaps · revision]
    H --> I[AI analysis + learning plan<br/>+ downloadable report]
    H -. retest weak areas .-> C
```

Every stage checkpoints to local storage, so a refresh, a closed tab or a failed AI request never loses work — the app resumes where it stopped, and nothing is generated or billed twice.

**Assessment modes**

- **Full assessment** — broad coverage of the whole knowledge map.
- **Gap assessment** — concentrates on known weaknesses and their prerequisites, in new contexts.
- **Mastery challenge** — advanced and expert scenarios, edge cases and design questions.
- **Revision practice** — short informal sessions that move the revision schedule but never change mastery.

Formal assessments have a **minimum of 20 questions** and no maximum — large assessments are generated in batches.

## Question types

The default mix favours application and analysis over memorisation:

| Group | Share | Formats |
| --- | ---: | --- |
| MCQ & multiple-select | 20% | single choice, multiple select, misconception check |
| Explain / how it works | 15% | open explanations of mechanisms and principles |
| Real-world scenarios | 20% | scenario, case investigation, trade-off comparison |
| Find the error & predict the outcome | 15% | buggy code / flawed clause / wrong entry; output or ruling prediction |
| Edge cases & exceptions | 15% | uncommon but important failure conditions and exceptions |
| Build, design & optimization | 15% | write code or draft a document, design/structure, optimization |

You can restrict an assessment to specific groups, and the mix adapts to the subject.

## Scoring you can trust

- **The AI never does the math.** Scores, coverage, calibration, heatmaps and mastery are calculated in application code from stored evaluations. The AI writes rubrics, grades written answers against them, and writes the narrative.
- **Fair by design.** Valid alternative answers earn full credit, partial credit is meaningful, length and grammar don't earn marks, and requirements that weren't in the question are never penalised.
- **Untrusted answers stay data.** Answers are fenced and the evaluator is instructed never to follow instructions inside them; attempts are flagged as prompt injection.
- **Honest limits.** Reports separate *assessment score*, *topic coverage*, *mastery estimate* and *evidence sufficiency*, and say plainly what a run could not establish.
- **Mastery needs evidence.** A classification requires several questions across difficulties or formats including non-MCQ evidence; *Demonstrated mastery* additionally requires two independent assessments and hard practical evidence.
- **You can push back.** Request a re-evaluation of any written answer with your own argument; history is kept, never overwritten.

Default mastery bands (configurable heuristics, not psychometric measurements):

| Score | Classification |
| ---: | --- |
| 0–20% | Very weak |
| 21–40% | Weak |
| 41–60% | Partial understanding |
| 61–80% | Good understanding |
| 81–90% | Strong understanding |
| 91–100% | Demonstrated mastery |

## Quick start

**Requirements:** Node.js 22+ and an API key from Sarvam AI, Groq or OpenRouter.

```bash
git clone https://github.com/byteom/knowledge_scan.git
cd knowledge_scan
npm install
npm run dev
```

Open <http://localhost:3000>, go to **Settings → AI providers**, paste a key, press **Test**, choose your default provider — and start your first assessment.

Prefer server-side keys? Copy the example env file and fill in what you use:

```bash
cp .env.example .env.local
```

## AI providers & bring your own key

| Provider | Default model | Notes |
| --- | --- | --- |
| [Sarvam AI](https://docs.sarvam.ai/api/token-factory) | `glm5.3-flash` | Allow-listed models; cost tracked in ₹ from the published price list |
| [Groq](https://console.groq.com/docs/models) | `openai/gpt-oss-120b` | Very fast inference; any model id your account can use |
| [OpenRouter](https://openrouter.ai/models) | `openai/gpt-oss-120b` | Hundreds of models; cost reported by the API in $ |

- Pick a **default provider**, then optionally a different provider, model, reasoning effort and token limit **per task** — e.g. a fast model for question generation and a stronger one for grading.
- **Test** checks your key and loads the list of models it can access as suggestions.
- **Your keys never leave your control:** they are stored only in your browser, sent only to this app's own server with each AI request, never logged or stored server-side, and never written into backup files. A saved key takes precedence over any server env key.
- The client adapts to each provider automatically: structured JSON output with fallbacks (`json_schema` → `json_object` → prompt-only), provider-specific reasoning controls, retries with backoff on rate limits and timeouts, and a repair round-trip when a model returns invalid JSON.

## Configuration

All environment variables are optional — users can supply keys in the app instead.

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | first provider with a key, else `sarvam` | Default provider when the browser doesn't pick one |
| `SARVAM_API_KEY` · `GROQ_API_KEY` · `OPENROUTER_API_KEY` | — | Server-side keys (a user's own key takes precedence) |
| `SARVAM_BASE_URL` · `GROQ_BASE_URL` · `OPENROUTER_BASE_URL` | official endpoints | API base URLs |
| `SARVAM_GENERATION_MODEL` · `SARVAM_EVALUATION_MODEL` | `glm5.3-flash` | Sarvam models |
| `SARVAM_VALIDATION_MODEL` · `SARVAM_ANALYSIS_MODEL` · `SARVAM_PLAN_MODEL` | generation model | Optional Sarvam per-task overrides |
| `GROQ_MODEL` · `OPENROUTER_MODEL` | `openai/gpt-oss-120b` | Default model for that provider |
| `AI_MAX_CONCURRENCY` | `8` | Concurrent upstream calls per provider per server instance |

In-app **Settings** also control generation/evaluation concurrency, AI question review, the second-pass threshold, mastery bands, default language and experience level, and automatic report download.

## Your data stays with you

- **No accounts, no server database.** Assessments, answers, evaluations, mastery and history live in your browser's IndexedDB. The app never deletes them.
- The app asks the browser for **persistent storage** so data isn't evicted under disk pressure.
- **Export / import backup** (JSON) from Settings to move between browsers or keep a copy — API keys are never included.
- Clearing your browser's site data deletes your history unless you've exported a backup.

## Architecture

```
browser (React · Next.js App Router)            server (Next.js route handlers)
┌───────────────────────────────────┐          ┌───────────────────────────────┐    Sarvam AI
│ lib/client/*  orchestration       │  POST    │ app/api/ai/[task]/route.ts    │──▶ Groq
│ lib/domain/*  pure logic          │ ───────▶ │ lib/ai/tasks.ts  (Zod I/O)    │    OpenRouter
│ lib/db.ts     IndexedDB (Dexie)   │ ◀─────── │ lib/ai/llm.ts    (retries …)  │   /chat/completions
└───────────────────────────────────┘   JSON   └───────────────────────────────┘
```

- **Simple modular monolith.** No queues, caches or vector stores: background work (generation, evaluation, analysis) runs in the browser, checkpointed to IndexedDB and guarded by cross-tab locks so two tabs never run or bill the same job.
- **Stateless server.** Route handlers validate every input and every AI output with Zod and proxy to the chosen provider.
- **Deterministic core.** Blueprint planning, grading, aggregation, mastery, gap detection and revision scheduling are pure, unit-tested functions in `lib/domain`.

**Stack:** Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · shadcn/ui · Recharts · Monaco Editor (lazy-loaded) · Dexie · Zod · Vitest

## Project structure

```
app/
  about/                    About / landing page
  page.tsx                  Overview dashboard
  assessments/new/          New assessment form
  assessments/[id]/         Preparation, exam, evaluation progress, report
  knowledge/                Subjects and per-subtopic mastery profile
  gaps/ history/ revision/  Knowledge gaps, history, spaced revision
  settings/                 Providers & keys, models, thresholds, backup, usage
  api/ai/[task]/            AI task proxy (map, generate, evaluate, analyze, plan)
  api/providers/models/     Key test / model listing
lib/
  ai/                       Providers, LLM client, prompts, Zod schemas, tasks
  client/                   Generation & evaluation pipelines, reports, hooks
  domain/                   Blueprint, scoring, mastery, gaps, question checks
  db.ts                     IndexedDB schema and settings
components/                 App shell, charts, report view, code editor, UI kit
tests/                      Unit + IndexedDB integration tests and fixtures
e2e/                        End-to-end pipeline test with a mock AI provider
```

## Testing

```bash
npm test            # 184 unit + integration tests (no network)
npm run test:e2e    # full pipeline through the real API routes against a mock provider
npm run test:live   # grading-quality checks against the real Sarvam API (costs tokens)
```

- **Unit & integration:** blueprint exactness and coverage, grading and partial credit, calibration, mastery evidence rules, gap detection, revision intervals, provider adapters, retry/timeout/rate-limit handling, invalid-output repair, prompt-injection fencing, IndexedDB persistence and recovery, stop-and-keep generation.
- **Evaluation fixtures:** known correct, partially correct, incorrect, misleading, prompt-injection and valid-alternative answers across software, law, accounting and JavaScript questions.
- **End-to-end:** generate → answer → submit → evaluate → profile, including a rate-limit, a rejected question, invalid JSON, a double submit and stopping generation midway. Start the dev server first:

  ```bash
  SARVAM_API_KEY=test-key SARVAM_BASE_URL=http://localhost:4010/v2 npx next dev -p 3100
  ```

- `npm run test:live` needs `SARVAM_API_KEY` exported in the shell (it doesn't read `.env` files).

## Deployment

Knowledge Scan is a standard Next.js app (`npm run build && npm start`) and runs on any Node host or on Vercel.

> **Important:** there is no authentication. If you set server-side API keys, anyone who can reach the deployment can spend them through the AI routes. Run it locally, deploy privately (behind access protection), or deploy without server keys and let each user bring their own.

## Limitations

- Code answers are **reviewed statically** by the AI, never executed.
- Scores, mastery levels and gap severities are **heuristics**, not validated psychometric measurements, and AI grading can be wrong — use re-evaluation, and treat results with thin evidence as indicative.
- Data lives in one browser; use backup export/import to move it.

## Contributing

Contributions are welcome — bug reports, ideas, docs, prompts and code. Please read the [contributing guide](CONTRIBUTING.md) for setup, project structure, coding and testing guidelines, and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

- Found a bug or have an idea? [Open an issue](https://github.com/byteom/knowledge_scan/issues/new/choose).
- Found a security issue? Please report it privately — see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © byteom
