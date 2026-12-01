# Security Policy

## Supported versions

Security fixes are applied to the latest code on the `main` branch.

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions or pull requests.**

Report them privately through GitHub's **[Report a vulnerability](https://github.com/byteom/knowledge_scan/security/advisories/new)** form (repository → *Security* tab → *Report a vulnerability*).

Please include:

- a description of the issue and its impact,
- steps to reproduce or a proof of concept,
- affected files, routes or versions, if known,
- any suggested fix.

You can expect an acknowledgement within a few days. We'll keep you informed while we investigate and fix the issue, and credit you in the advisory unless you prefer to stay anonymous.

## Scope and security model

Knowledge Scan is a local-first app. Things worth knowing when assessing impact:

- **User data** (assessments, answers, results) is stored only in the user's browser (IndexedDB). There is no server database.
- **API keys**: users may save their own provider keys in the browser. They are sent to the app's own API routes in request headers, used for that request only, and must never be logged, persisted server-side, or included in backup files. Any path that leaks a key is in scope.
- **AI proxy routes** (`/api/ai/*`, `/api/providers/models`) have no authentication by design. A deployment that sets server-side keys must be protected at the infrastructure level; unauthenticated use of a publicly deployed server key is a deployment concern, not a vulnerability in the code.
- **Prompt injection**: learner answers are treated as untrusted data by the evaluator. Bypasses that let an answer control its own grade are in scope.

Thank you for helping keep Knowledge Scan and its users safe.
