# DEVELOPMENT LOG

## 2026-11-30

### Setup
- Inspected the working directory: empty except `.freebuff`; no existing project code to preserve.
- Environment: Node 24.13.0, npm 11.6.2, Python 3.11.15 available (system default is 3.9), Docker 29.5.3.
- The host already runs several unrelated stacks on ports 5432–5436, 6379, 9000/9002 and 8080. To avoid interfering with them, this project's datastores were created on dedicated ports: PostgreSQL+pgvector 5441 (`legalra-postgres`), Redis 6391 (`legalra-redis`), MinIO 9400/9401 (`legalra-minio`). All three report healthy.

### Decisions
- **Prisma + pgvector**: vector column is `vector(1536)` managed with raw SQL because Prisma has no native vector type. `EMBEDDING_DIMENSIONS` is validated at boot against 1536; a mismatch fails fast instead of mixing incompatible vectors.
- **AI service boundary**: the Python service is stateless for legal data. It performs extraction, chunking, embedding, retrieval-independent answer generation and analysis, and never persists customer documents. The backend owns persistence, authorization filtering and citation verification.
- **Provider honesty**: no silent provider fallback. `LLM_PROVIDER=mock` and `EMBEDDING_PROVIDER=mock` are explicit development-only modes, refused in production unless `ALLOW_DEV_PROVIDERS=true`. Every AI response records the provider/model used.
- **Citations**: the LLM may only cite chunk IDs it was given; the backend re-verifies each ID exists, belongs to an authorized document and was part of the current retrieval candidate set before constructing citation records from database values.

### Verification so far
- `npm install` completed for both workspaces (433 packages).
- Datastore health checks: Postgres `pg_isready` healthy, Redis healthy, MinIO `/minio/health/live` returned HTTP 200.

### Implementation completed
- Built the Prisma schema (38 models), two migrations with pgvector/HNSW and full-text indexes, and the role-based seed.
- Implemented every backend module: auth and session rotation, documents and ingestion, collections/tags, hybrid retrieval, verified citations, SSE chat, analysis, research workspace, reports, dashboard, notifications, admin and OpenAPI.
- Implemented the FastAPI AI service: extraction, page-bounded chunking, metadata/entities/timeline, explicit providers, grounded answer/summary/comparison, marker guard and internal-key auth.
- Implemented all React routes and components, including the PDF viewer, streamed chat, workspace and admin screens.
- Added Dockerfiles, nginx configuration and a seven-service Compose stack with a MinIO bucket initializer.
- Wrote README and architecture, API, database, security, deployment, testing and AI pipeline documentation with Mermaid diagrams.

### Fixes during verification
- Keyword retrieval originally used `websearch_to_tsquery`, which ANDs terms and returned nothing for natural-language questions. Replaced with OR-ranked lexemes plus phrase boosting.
- Dev hash embeddings could displace real keyword matches in hybrid results. They are now excluded when lexical/phrase evidence exists, with an explicit retrieval note.
- Chunk overlap could begin mid-sentence. Overlap is retained only when it starts on a sentence boundary.
- The AI marker guard removed valid markers on a second regex pass. Reworked to one pass that preserves allowed IDs and removes unknown/malformed IDs.
- Backend citation cleanup left malformed marker fragments. Broadened cleanup; backend tests now pass.
- Browser login failed with a 500 although curl worked: `CORS_ORIGINS` allowed `localhost:5173` but the preview origin is `127.0.0.1:5173`. Added both loopback origins and restarted the API.

### Test and E2E results
- Backend Vitest: 7/7 passed.
- Frontend Vitest: 3/3 passed.
- AI Pytest: 9/9 passed.
- Backend `tsc --noEmit`: passed. Frontend production build: passed (2176 modules).
- Playwright (installed Chrome): 3/3 passed — sign-in/library, hybrid search to cited PDF page, scoped chat with verified sources.
- `docker compose config`: valid with all seven services.
- Docker image builds were attempted but the host registry returned HTTP for an HTTPS request (`server gave HTTP response to HTTPS client`); image builds remain unverified here.
- Manual integration checks: three sample PDFs processed (6/3/5 chunks), metadata patched, search and streamed chat with verified citations, analysis endpoints, project/citation/note creation, PDF/DOCX/CSV exports, cross-user 404s and refresh-token reuse rejection.

### Remaining
- Build/run the Compose stack on a host with working registry access.
- Configure real AI providers and re-index; OCR remains disabled.
- No deployment or git commit was made.

## Single sign-on and two-factor authentication

### Backend
- Schema: `passwordHash` is now nullable (provider-created accounts), plus `LinkedAccount`, `TwoFactorRecoveryCode`
  and `TwoFactorChallenge` models with a migration (`20261130161815_oauth_and_two_factor`). Two-factor fields were
  added to `User` (`twoFactorEnabled`, encrypted secret, confirmation time).
- `services/oauth.service.ts`: Google and Microsoft authorization-code flow with PKCE, an AES-GCM-encrypted state
  cookie holding state/verifier/nonce, code exchange, and OIDC ID-token verification against cached provider JWKS
  (RS256, `iss`, `aud`, `exp`, `nonce`, Microsoft tenant). Accounts are matched by provider subject id; existing
  password accounts link only when the provider reports a verified email.
- `utils/totp.ts`: dependency-free RFC 6238 TOTP with base32 helpers, ±1 step verification and `otpauth://` URLs.
- `modules/auth/twoFactor.service.ts`: enrolment with QR (`qrcode`), confirmation before activation, hashed
  single-use recovery codes, regeneration, disable requiring code plus password, and five-minute attempt-limited
  login tickets.
- Routes: `/2fa/status|setup|enable|disable|recovery-codes|verify` and `/oauth/providers|:provider/start|:provider/
  callback`. A password or provider sign-in for a 2FA account issues no session until `/2fa/verify` succeeds.
- Cookie handling moved to `modules/auth/cookies.ts` so refresh and OAuth state cookies share one policy.

### Frontend
- Provider buttons on the sign-in and sign-up pages (`components/OAuthButtons.tsx`) that query which providers the
  server actually has configured and explain the configuration gap instead of failing silently.
- `TwoFactorPage` (`/auth/two-factor`) with a recovery-code fallback and the ticket removed from the address bar;
  `OAuthCallbackPage` (`/auth/callback`) exchanges the refresh cookie for a session.
- Auth context now models `two_factor_required` as a login outcome and exposes `verifyTwoFactor`.
- Settings: `TwoFactorCard` (QR enrolment, one-time recovery codes, regeneration, disable) and
  `LinkedAccountsCard` (connected providers), plus "Set password" mode for provider-only accounts.

### Decisions
- No OAuth library: the flows are standard OAuth 2.0/OIDC and are implemented directly with Node `fetch`, `crypto`
  and provider JWKS so every verification step is explicit and auditable.
- The TOTP secret reuses `APP_SECRET_ENCRYPTION_KEY` (AES-256-GCM), the same key already used for provider secrets.
- Provider-created accounts get no password rather than an unusable hash: password login then fails with the same
  generic message as a wrong password, and Settings offers a password fallback.

### Verification
- Backend `tsc --noEmit`: passed. Frontend `tsc -b && vite build`: passed (2178 modules).
- Backend Vitest: 13/13 (the new TOTP suite checks the RFC 6238 vectors). Frontend Vitest: 3/3.
- Live script against the running API: 30/30 checks passed, including "2FA login issues no cookie/token", ticket
  replay rejection, single-use recovery codes, password requirement on disable, and OAuth guard paths.
- Real Google/Microsoft round-trips remain untested: no client credentials exist in this environment.

### Toast notifications and user-facing error copy
- Replaced the bare `<Toaster>` with `AppToaster` (`components/ui/toaster.tsx`): a theme-aware sonner surface styled in
  `index.css` (12px radius, card background, tinted per-type icon, subtle close affordance, dark variants, no default
  rich colours), three visible toasts, paused while the tab is hidden.
- Added `lib/notify.ts` as the only notification API and converted every screen and component that imported sonner
  directly. Failures are passed in untouched; a short context label can name the action that failed.
- Added `lib/errors.ts`: status/code to friendly headline plus a next step. Server text is shown only when it survives a
  technical-marker filter (no SQL, stack frames, hosts, ports, provider names, snake-case codes or JSON), a length bound
  and a capitalisation check, so raw backend and runtime errors never appear.
- Inline error panels, empty states, chat failures, processing job logs, upload results and PDF render failures now use
  the same `errorText`/`safeDetail` helpers; the render `ErrorBoundary` no longer prints the exception message.
- Safety nets: unhandled promise rejections, uncaught runtime errors, offline/online transitions and mutations without
  their own `onError` raise one friendly toast; identical messages collapse for three seconds.
- Removed developer-facing detail from the UI: OAuth buttons now say a provider "isn't available right now" instead of
  naming `GOOGLE_CLIENT_ID`/`MICROSOFT_CLIENT_SECRET`, and admin health/statistics panels show friendly copy.
- Verification: `npm run build` passed (2181 modules); frontend Vitest 8/8, including a new suite that asserts
  Prisma/SQL text is replaced while short business messages survive. Toast styling was confirmed in the compiled CSS
  bundle (37 sonner-scoped rules); the Desktop browser panel would not attach, so no screenshot or live visual check.

### Success toast state accuracy
- Fixed a real defect: `success`, `info` and `warning` in `lib/notify.ts` called `notify.*`, i.e. themselves, so every
  success notification recursed until the stack overflowed and the success state was replaced by an error toast. They
  now call `toast.success/info/warning` once.
- Added `quantity(count, singular, plural?)` for natural counts and used it everywhere a count appears: notifications
  marked read, judgments queued for upload, judgments added to a collection or project, entities extracted, sessions
  signed out.
- Removed success messages that overstated the result: mark-all-read with nothing unread now reports info, an upload
  with no accepted files reports an error instead of "0 judgments queued", entity extraction with no matches reports
  info, and adding zero judgments closes the dialog without a toast.
- Messages now name the action's real effect: archive vs restore (the action is returned from the mutation instead of
  reading stale document state), permanent delete vs soft delete ("moved to trash", matching the backend's `deletedAt`
  path), and the provider test reports latency only instead of echoing the raw provider message. The verification
  email toast uses fixed copy instead of the server's `message`.
- Added `src/lib/__tests__/notify.test.ts` (5 tests): success is emitted exactly once, info/warning do not recurse,
  descriptions pass through, technical failure text never reaches the toast, and `quantity` pluralises.
- Verification: `npm run build` passed; frontend Vitest 13/13; dev server restarted on `127.0.0.1:5173`.

### Auth screens: layout spacing and provider order
- The sign-in/sign-up split was `1fr 460px`, so on a wide window the dark brand panel stretched to ~70% of the screen
  and its copy sat at the far left, leaving a large empty band down the middle of the page. The layout is now capped at
  1180px and centred (`grid-cols-[minmax(0,1fr)_440px]`), which puts the divider near the middle of the window and
  removes the empty trough.
- Tightened the vertical rhythm (panel padding 40px → 36px, child block margin 24px → 20px, footer and divider margins
  reduced) so the form no longer floats with loose gaps between its blocks.
- Email/password is now the primary path: the form comes first, and the OAuth buttons sit below it after an
  "or continue with" divider on both sign in and sign up. The registration note about provider-created accounts moved
  below the provider buttons, where it now applies.
- Verification: `npm run build` passed (2181 modules); `/auth/login` served HTTP 200 from the running dev server
  (pid 21564). The layout was not viewed in a browser, so the rendered result is unconfirmed.
