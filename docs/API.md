# API reference

Base URL: `http://127.0.0.1:4000/api` in development, `/api` behind nginx in Compose.

Interactive OpenAPI UI: `/api/docs` · JSON: `/api/openapi.json`.

## Conventions

- JSON request and response bodies unless noted (uploads use `multipart/form-data`).
- Authentication uses `Authorization: Bearer <access token>`. The refresh token is an HttpOnly cookie scoped to `/api/auth`.
- Errors use a stable envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable message",
    "details": {},
    "requestId": "8f0c…"
  }
}
```

- Every response carries `x-request-id`; logs use the same ID.
- Lists are paginated with `page`, `limit`, and return `{ items, pagination }` where applicable.
- Resource access is owner-scoped. Another user's document, chat or project returns `404`.
- Rate limits apply to authentication and AI endpoints; `429` includes retry guidance.

## Health

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | none | Liveness, database, queue and AI provider status |
| GET | `/api/openapi.json` | none | OpenAPI document |
| GET | `/api/docs` | none | Swagger UI |

## Authentication — `/api/auth`

| Method | Path | Description |
| --- | --- | --- |
| POST | `/register` | Create account, issue access token and refresh cookie |
| POST | `/login` | Sign in; rotates a new session |
| POST | `/refresh` | Rotate refresh token; reuse of an old token revokes the family |
| POST | `/logout` | Revoke current session and clear cookie |
| POST | `/logout-all` | Revoke all sessions for the user |
| POST | `/verify-email` | Consume email verification token |
| POST | `/resend-verification` | Send a new verification link |
| POST | `/forgot-password` | Send password reset link (neutral response) |
| POST | `/reset-password` | Consume reset token and revoke sessions |
| POST | `/change-password` | Change password for the signed-in user |
| GET | `/me` | Current profile and role |
| PATCH | `/me` | Update name/profile |
| GET | `/sessions` | List active sessions |
| DELETE | `/sessions/:sessionId` | Revoke one session |
| POST | `/2fa/verify` | Complete a two-factor sign-in with the ticket and a TOTP/recovery code |
| GET | `/2fa/status` | Two-factor status and remaining recovery codes |
| POST | `/2fa/setup` | Start TOTP enrolment; returns the secret, `otpauth://` URL and QR SVG |
| POST | `/2fa/enable` | Confirm an authenticator code; returns recovery codes once |
| POST | `/2fa/disable` | Turn two-factor off (code plus password when the account has one) |
| POST | `/2fa/recovery-codes` | Regenerate single-use recovery codes |
| GET | `/oauth/providers` | Which identity providers are configured on this server |
| GET | `/oauth/:provider/start` | Begin Google/Microsoft authorization (browser navigation) |
| GET | `/oauth/:provider/callback` | Provider callback; sets the refresh cookie or a two-factor ticket |

Refresh tokens are never returned in JSON. Rotation is enforced server-side, and reuse of a rotated token is treated as theft.

When two-factor authentication is enabled, `POST /login` returns
`{ "twoFactorRequired": true, "challengeToken": "…", "expiresAt": "…" }` and **no** session is created.
The client posts the ticket and a code to `/2fa/verify`, which issues the session. Tickets last five minutes
and are invalidated after five incorrect codes.

OAuth sign-in uses the authorization-code flow with PKCE, a signed state cookie and a verified OpenID Connect
ID token. `/oauth/:provider/start` and `/oauth/:provider/callback` are browser navigations; the callback sets
the refresh cookie and redirects to the app, or to `/auth/two-factor` when a second factor is required.
No tokens are placed in the redirect URL.

## Documents — `/api/documents`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/` | List with `query`, `court`, `status`, `tagIds`, `includeArchived`, sorting and pagination |
| GET | `/stats` | Library counts and storage usage |
| POST | `/` | Upload one PDF (max 50 MB by default) |
| POST | `/bulk` | Upload up to 10 PDFs |
| GET | `/:id` | Detail, metadata, versions and processing state |
| PATCH | `/:id` | Edit metadata |
| DELETE | `/:id?permanent=true` | Archive or permanently delete |
| POST | `/:id/archive` · `/:id/unarchive` | Archive state |
| POST | `/:id/retry` | Requeue failed processing |
| POST | `/:id/cancel` | Cancel a queued job |
| GET | `/:id/file` · `/:id/download` | Signed/preview PDF access |
| GET | `/:id/pages` | Extracted page text and character counts |
| GET | `/:id/chunks` | Indexed chunks with page numbers and scores |

Uploads are validated by extension, MIME type and size. SHA-256 duplicate detection is scoped to the owner.

## Collections and tags — `/api/collections`, `/api/tags`

Both resources support `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `DELETE /:id`. Collections additionally support `POST /:id/documents` and `DELETE /:id/documents/:documentId`.

| Method | Path | Description |
| --- | --- | --- |
| GET/POST | `/api/collections` | List/create collections |
| POST | `/api/collections/:id/documents` | Add a judgment |
| DELETE | `/api/collections/:id/documents/:documentId` | Remove a judgment |
| GET/POST | `/api/tags` | List/create tags |
| PATCH/DELETE | `/api/tags/:id` | Rename/delete a tag |

## Search — `/api/search`

| Method | Path | Description |
| --- | --- | --- |
| POST | `/` | Hybrid, semantic or keyword search |
| GET | `/facets` | Courts, years, tags and statuses for filters |
| GET | `/history` | Recent searches |
| DELETE | `/history/:id` · `/history` | Delete one/all history entries |

Request body:

```json
{
  "query": "anticipatory bail documentary evidence",
  "mode": "hybrid",
  "documentIds": ["…"],
  "court": "Supreme Court of India",
  "yearFrom": 2015,
  "yearTo": 2026,
  "limit": 20
}
```

Results include document metadata, a page-accurate passage, keyword/vector/fused scores, query terms and retrieval notes. With mock embeddings, semantic-only search has no meaningful quality; hybrid/keyword is the honest default.

## Chat — `/api/chat`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/sessions` | List conversations |
| POST | `/sessions` | Create with `documentIds` and optional title |
| GET | `/sessions/:id` | Messages, citations and selected documents |
| PATCH | `/sessions/:id` | Rename |
| DELETE | `/sessions/:id` | Delete conversation |
| POST | `/sessions/:id/messages` | Ask a question; SSE response |
| POST | `/sessions/:id/retry` | Retry the last failed answer |

### SSE format

`Content-Type: text/event-stream`. Events:

```
event: token
data: {"text":"The court held "}

event: done
data: {"messageId":"…","citations":[{"chunkId":"…","documentId":"…","pageNumber":6,"quote":"…"}]}

event: error
data: {"code":"AI_UNAVAILABLE","message":"…"}
```

The `done` payload is authoritative. Only citations verified by the API are persisted. A client that disconnects mid-stream does not leave a half-saved assistant message.

## Analysis — `/api/analysis`

| Method | Path | Description |
| --- | --- | --- |
| POST | `/summary` | Generate and store a structured summary |
| GET | `/summary/:documentId` | Latest stored summary |
| POST | `/compare` | Compare 2–5 judgments on a focus question |
| POST | `/entities` · GET `/entities/:documentId` | Legal entities |
| POST | `/timeline` · GET `/timeline/:documentId` | Procedural timeline |
| POST | `/precedents` · GET `/precedents/:documentId` | Cited/referenced cases |
| GET | `/overview/:documentId` | Combined analysis overview |

Analysis requests are document-scoped and require access to every referenced judgment.

## Research workspace — `/api/research`

| Method | Path | Description |
| --- | --- | --- |
| GET/POST | `/projects` | List/create projects |
| GET/PATCH/DELETE | `/projects/:id` | Project detail and lifecycle |
| POST | `/projects/:id/documents` | Attach judgments |
| DELETE | `/projects/:id/documents/:documentId` | Detach |
| GET/POST | `/notes` | List/create notes |
| PATCH/DELETE | `/notes/:id` | Edit/delete notes |
| GET/POST | `/citations` | Saved citations |
| DELETE | `/citations/:id` | Delete saved citation |

## Reports — `/api/reports`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/projects/:id?format=pdf` | Project report as PDF |
| GET | `/projects/:id?format=docx` | Project report as DOCX |
| GET | `/projects/:id?format=csv` | Citation table as CSV |

Responses use the correct MIME type and `Content-Disposition: attachment`.

## Dashboard and notifications

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/dashboard` | Counts, recent documents, processing activity, AI status |
| GET | `/api/notifications` | Notifications |
| GET | `/api/notifications/unread-count` | Unread badge count |
| PATCH | `/api/notifications/:id/read` | Mark one read |
| POST | `/api/notifications/read-all` | Mark all read |
| DELETE | `/api/notifications/:id` | Delete |

## Administration — `/api/admin`

Requires `ADMIN` or `SUPER_ADMIN`; user role changes require `SUPER_ADMIN`.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/stats` | Platform statistics |
| GET | `/users` | User list with search |
| PATCH | `/users/:id` | Role/status changes |
| GET | `/jobs` | Queue and processing jobs |
| POST | `/jobs/:id/retry` | Retry a job |
| GET | `/usage` | AI usage and token accounting |
| GET | `/audit` | Audit log |
| GET | `/providers` | Provider configuration status |
| POST | `/providers/:kind/test` | LLM or embedding connectivity test |
| GET | `/health` | Dependency health |
| GET | `/settings` · PUT `/settings/:key` | System settings |

## AI service (internal only)

Base URL: `http://ai:8001`. Every route under `/internal` requires `x-internal-api-key`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Provider configuration state |
| GET | `/internal/providers` | Provider status |
| POST | `/internal/providers/test` | Connectivity check |
| POST | `/internal/extract` | PDF text and page detection |
| POST | `/internal/extract/metadata` | Metadata heuristics |
| POST | `/internal/extract/entities` | Entity extraction |
| POST | `/internal/extract/timeline` | Timeline extraction |
| POST | `/internal/chunk` | Page-bounded chunking |
| POST | `/internal/embed` | 1536-dimension embeddings |
| POST | `/internal/rag/answer` | Non-streaming grounded answer |
| POST | `/internal/rag/stream` | SSE grounded answer |
| POST | `/internal/rag/summary` | Structured summary |
| POST | `/internal/rag/compare` | Comparison |

The AI service is not published to the host in Compose and must not be exposed publicly.
