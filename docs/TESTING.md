# Testing

## Strategy

```mermaid
flowchart LR
    UNIT[Unit tests<br/>Vitest / Pytest] --> INT[Integration checks<br/>real API + DB + AI]
    INT --> E2E[Playwright<br/>Chrome against running stack]
    E2E --> MANUAL[Manual verification<br/>citations, exports, isolation]
```

The suite focuses on the highest-risk logic: citation verification, AI marker handling, chunk boundaries and answer rendering. Integration and E2E checks run against the real API, PostgreSQL, worker and AI service — not mocked network layers.

## Commands

```bash
# Backend unit tests (Vitest)
npm test --workspace @lra/backend

# Backend typecheck
npm run typecheck --workspace @lra/backend

# Frontend unit/component tests (Vitest + RTL)
npm test --workspace @lra/frontend

# Frontend typecheck + production build
npm run build --workspace @lra/frontend

# AI service tests (Pytest)
cd services/ai-service
.venv/Scripts/python.exe -m pytest -q

# End-to-end (stack must be running)
cd apps/frontend
npx playwright test
```

Playwright uses the installed Chrome (`channel: "chrome"`) and reuses the Vite server at `127.0.0.1:5173` when present.

## Current results (2026-11-30)

| Suite | Result | Coverage |
| --- | --- | --- |
| Backend Vitest | **13 passed** | Citation ID validation, ownership scoping, malformed marker cleanup, TOTP (RFC 6238 vectors, base32, drift window, otpauth URL) |
| Frontend Vitest | **13 passed** | Answer Markdown rendering, citation display, user-facing error copy (technical messages are never surfaced), and notification delivery/count formatting (success toasts fire once, counts pluralise, no-op actions report info) |
| AI Pytest | **9 passed** | Marker stripping, chunk page bounds, overlap, unknown IDs |
| Playwright | **3 passed** | Sign-in, library navigation, hybrid search → cited PDF page, scoped chat with verified sources |
| `docker compose config` | **valid** | Seven services, env substitution, anchors |
| Typecheck/build | **passing** | Backend `tsc --noEmit`, frontend `tsc -b && vite build` |

Docker image builds were attempted on the development host but blocked by its Docker registry configuration (`server gave HTTP response to HTTPS client`). This is an environment/registry issue rather than a Dockerfile error; image builds were **not** verified here. Compose configuration itself was validated.

## E2E scenarios

`apps/frontend/e2e/smoke.spec.ts`

1. Demo user signs in and lands on the dashboard.
2. Opens the judgment library, finds a processed fixture and opens its detail page.
3. Runs a hybrid search, sees matching passages, opens the cited PDF page and verifies the PDF tab.

`apps/frontend/e2e/chat.spec.ts`

4. Creates a chat scoped to one judgment, asks a question and waits for “Verified sources (n)” with an evidence-grounded answer.

The tests depend on seeded data and at least one processed document. If fixtures are missing, upload `samples/*.pdf` first and wait for `PROCESSED`.

## Integration checks performed manually

- Three sample PDFs uploaded and processed (6, 3 and 5 chunks).
- Metadata patched through the API and reflected in the UI.
- Hybrid and keyword search return page-accurate passages.
- Streamed chat answers persisted with 2–5 verified citations.
- Summary, comparison, entities and timeline endpoints returned 200.
- Project, saved citation and note created.
- PDF, DOCX and CSV exports returned correct MIME types and non-zero files.
- Cross-user document/chat access returned 404; researcher search returned 0; unauthenticated requests returned 401.
- Refresh rotation: new cookie differs; reuse of the previous refresh token returned 401.
- Two-factor enrolment and sign-in (live script, 30 checks): setup returns a secret/otpauth URL/QR SVG; a wrong code is rejected; enabling returns 10 recovery codes; `/login` then returns `twoFactorRequired` with **no** cookie or access token; a wrong code, a replayed ticket and a reused recovery code all return 401; a recovery code completes sign-in and decrements the remaining count; disabling requires the correct password; login without 2FA works afterwards.
- Passwordless accounts: unknown email and a provider-only account (null password hash) both return 401 rather than 500.
- OAuth guards: `/oauth/providers` reports unconfigured providers, an unconfigured provider redirects with `oauth_error=…_not_configured`, an unknown provider returns 404, and a callback without a state cookie fails safely with a redirect.
- Browser checks on the sign-in page: provider buttons render, clicking an unconfigured provider shows the configuration message instead of navigating, email sign-in still lands in the app, and Settings shows the two-factor QR enrolment and connected-accounts cards.

## What is not covered

- Automated tests for every admin route, email delivery, SMTP flows or OCR.
- Load, performance, accessibility and penetration testing.
- Real LLM/embedding provider tests (no production credentials in this environment).
- Real Google/Microsoft OAuth round-trips: no client credentials exist here, so only the guard paths and ID-token verification code are exercised.
- Authenticator-app interop beyond RFC 6238 vectors (Google Authenticator, Microsoft Authenticator, 1Password) was not tested on a physical device.
- Docker image runtime verification, due to the host registry issue noted above.
- Multi-node queue/worker failover.

## Test data

`samples/*.pdf` are fictional judgments created solely for local development. They are not real case law and must not be presented as legal authority. `scripts/generate_sample_judgments.py` regenerates them.

## Adding tests

- Backend: place `*.test.ts` beside the service or under `__tests__`; use the real Prisma test database only with explicit setup.
- Frontend: place `*.test.tsx` beside the component; use Testing Library, not snapshots of implementation details.
- AI: add focused Pytest cases for extraction, chunking, marker guards and provider error handling.
- E2E: keep tests user-visible and deterministic; use seeded fixtures and accessible selectors (`getByRole`, `getByLabel`).
