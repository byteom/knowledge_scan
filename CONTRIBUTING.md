# Contributing to Knowledge Scan

Thanks for your interest in improving Knowledge Scan! Bug reports, ideas, documentation fixes, new question types, better prompts and code contributions are all welcome.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Table of contents

- [Ways to contribute](#ways-to-contribute)
- [Development setup](#development-setup)
- [Project tour](#project-tour)
- [Coding guidelines](#coding-guidelines)
- [Testing](#testing)
- [Working with AI prompts](#working-with-ai-prompts)
- [Commit messages](#commit-messages)
- [Pull request process](#pull-request-process)
- [Reporting security issues](#reporting-security-issues)

## Ways to contribute

- **Report a bug** — open an issue using the *Bug report* template. Include steps to reproduce, the AI provider/model, and browser.
- **Suggest a feature** — open an issue using the *Feature request* template and describe the problem before the solution.
- **Improve docs** — typos, clearer explanations and examples are always appreciated.
- **Pick an issue** — look for issues labelled `good first issue` or `help wanted`. Comment on the issue before starting larger work so we can agree on the approach.

## Development setup

**Requirements:** Node.js 22.12+ (see `.nvmrc`), npm, and an API key for at least one provider (Sarvam AI, Groq or OpenRouter) if you want to exercise the AI features.

```bash
git clone https://github.com/<your-username>/knowledge_scan.git
cd knowledge_scan
npm install
npm run dev            # http://localhost:3000
```

Add your API key in the app under **Settings → AI providers**, or copy `.env.example` to `.env.local` and set a server-side key. **Never commit `.env*` files or real keys.**

You don't need an API key to run the test suite — all tests use mocked AI responses.

## Project tour

| Path | What lives there |
| --- | --- |
| `lib/domain/` | Pure, deterministic logic: blueprint planning, scoring, mastery, gap detection, revision, question checks. **Most logic changes belong here and must be unit-tested.** |
| `lib/ai/` | Provider registry (`providers.ts`), the provider-neutral client with retries (`llm.ts`), prompts (`prompts.ts`), Zod schemas for every AI input/output (`schemas.ts`), task runner (`tasks.ts`). |
| `lib/client/` | Browser-side pipelines: generation, evaluation, reports, hooks. |
| `lib/db.ts` | IndexedDB schema (Dexie) and settings. |
| `app/` | Next.js App Router pages and API route handlers. |
| `components/` | App shell, charts, report view, shared UI (`components/ui` is shadcn/ui). |
| `tests/`, `e2e/` | Vitest unit/integration tests and the end-to-end pipeline test. |

Key design principles:

1. **Local-first.** User data lives only in the browser (IndexedDB). Don't add a server database or send user data anywhere except the chosen AI provider.
2. **Numbers come from code.** Scores, coverage, mastery and calibration are computed in `lib/domain`, never by the AI.
3. **Validate everything at the boundary.** Every AI response is parsed with a Zod schema before it is stored.
4. **Field-neutral.** The app works for any subject (software, law, commerce…). Avoid wording or logic that assumes a programming topic.
5. **Keep it simple.** No new infrastructure (queues, caches, vector stores) without a strong reason discussed in an issue first.

## Coding guidelines

- TypeScript in `strict` mode; avoid `any` and non-null assertions where a real check is possible.
- Follow the existing style; run `npm run lint` before pushing.
- Next.js 16 with Cache Components is used — read the version-matched docs in `node_modules/next/dist/docs/` before changing routing, rendering or data-fetching code.
- UI: Tailwind tokens only (no hard-coded colours) so light and dark mode both work; keep layouts responsive down to mobile widths; follow the restrained visual style (no gradients, glassmorphism or decorative effects).
- Accessibility: interactive elements need labels, keyboard support and visible focus.
- Never log, persist server-side, or include in backups any user-provided API key.

## Testing

```bash
npm run lint           # ESLint
npx tsc --noEmit       # type check
npm test               # unit + IndexedDB integration tests (no network)
npm run build          # production build
```

End-to-end pipeline test (generation → exam → evaluation → profile) against a mock AI provider:

```bash
# terminal 1
SARVAM_API_KEY=test-key SARVAM_BASE_URL=http://localhost:4010/v2 npx next dev -p 3100
# terminal 2
npm run test:e2e
```

Guidelines:

- New logic in `lib/domain` or `lib/ai` needs unit tests; bug fixes should include a test that fails without the fix.
- Tests must not call real AI APIs. Use the mocked `fetchImpl` pattern in `tests/sarvam.test.ts` / `tests/providers.test.ts`.
- `npm run test:live` checks grading quality against the real Sarvam API and costs tokens — run it only when changing evaluation prompts or scoring, and mention the results in your PR.

## Working with AI prompts

Prompts live in `lib/ai/prompts.ts` and follow a fixed structure: role → task → inputs → procedure → output contract → rules → self-check.

When you change a prompt:

- Keep the output contract in sync with the Zod schema in `lib/ai/schemas.ts`.
- Bump `PROMPT_VERSION` (and `RUBRIC_VERSION` / `EVALUATION_VERSION` if grading behaviour changes) so stored results stay reproducible.
- Keep the untrusted-data rules for learner answers intact (prompt-injection defence).
- Describe in the PR which provider/model you tried it with and what changed in the output.

## Commit messages

Use short, imperative subjects (≤ 72 characters), optionally with a type prefix:

```
feat: add numeric-answer question type
fix: keep exam index in range after generation is stopped
docs: explain provider fallbacks
```

Explain *why* in the body when it isn't obvious.

## Pull request process

1. Fork the repo and create a branch from `main` (`feat/…`, `fix/…`, `docs/…`).
2. Make focused changes — one feature or fix per PR.
3. Run lint, type check, tests and build locally.
4. Update documentation (`README.md`, this file) when behaviour or configuration changes.
5. Open a PR using the template, link the issue it resolves, and add screenshots for UI changes (light and dark mode, plus mobile width).
6. CI must pass. A maintainer will review; please respond to feedback or let us know if you need help.

## Reporting security issues

Please **do not** open public issues for vulnerabilities. Follow [SECURITY.md](SECURITY.md) instead.

Thank you for helping people find out what they actually know!
