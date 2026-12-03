# Security model

## Threat model

```mermaid
flowchart TB
    ATT[Untrusted browser / API client] -->|credentials, IDs, prompts| EDGE
    DOC[Untrusted document text] -->|prompt injection| RAG
    MODEL[External AI provider] -->|untrusted output| VERIFY
    EDGE[Nginx + rate limits] --> API[Express API]
    API --> AUTHZ{Owner + role checks}
    AUTHZ --> DB[(Scoped queries)]
    API --> RAG[AI service]
    VERIFY[Citation verification] --> DB
```

Primary risks addressed:

- account takeover through stolen refresh tokens;
- horizontal privilege escalation (reading another user's judgments or chats);
- vertical privilege escalation (self-assigned admin roles);
- malicious PDFs (oversized, wrong type, encrypted, zip-bomb-like content);
- prompt injection from document text attempting to exfiltrate other documents or fabricate citations;
- citation hallucination presented as verifiable law;
- credential leakage in logs, client storage or the repository.

## Authentication

- Passwords are hashed with **bcrypt** (cost 12). Plaintext passwords are never logged or stored.
- Access tokens are short-lived JWTs (default 15 minutes), held **in JavaScript memory**, not `localStorage`.
- Refresh tokens are random opaque values delivered in an **HttpOnly, SameSite=Lax cookie** scoped to `/api/auth`; only a hash is stored in the database.
- Refresh rotation is mandatory. Reuse of a rotated token revokes the entire session family and requires re-authentication.
- Email verification, password reset and refresh tokens are single-use and expiring.
- Password reset and password change revoke existing sessions; accounts created through an identity provider
  have no password until they set one in Settings.
- Login uses a constant-time bcrypt comparison even for unknown accounts, reducing user-enumeration timing leaks.
- Forgot-password always returns a neutral response.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant D as Database
    B->>A: POST /auth/login
    A->>D: verify bcrypt hash, create session family
    A-->>B: access token (JSON) + refresh cookie
    B->>A: API call with Bearer token
    B->>A: POST /auth/refresh (cookie)
    A->>D: mark old refresh used, issue new
    A-->>B: new access token + rotated cookie
    Note over A,D: Reuse of the old token revokes the family
```

### Single sign-on (Google, Microsoft)

- Authorization-code flow with **PKCE (S256)**, a single-use `state` value and an OIDC `nonce`.
- State, PKCE verifier and nonce travel only in an AES-GCM-encrypted, HttpOnly, `SameSite=Lax` cookie scoped to
  `/api/auth/oauth`; the cookie expires after ten minutes and is cleared on every callback.
- ID tokens are verified against the provider's JWKS (RS256 signature, `iss`, `aud`, `exp`, `nonce`). Microsoft
  tokens must also match the configured tenant. Unverified signatures are rejected before any account lookup.
- An existing password account is linked to a provider only when the provider reports the email as verified;
  otherwise the user must sign in with their password first and link from Settings.
- A provider account is matched by its immutable provider subject id, never by email alone.
- Provider error details are never echoed to the browser; the callback redirects with a short reason code.
- Sessions issued through a provider use the same refresh-token rotation, session listing and revocation as
  password sign-in.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant P as Provider
    B->>A: GET /auth/oauth/google/start
    A-->>B: 302 to provider + encrypted state cookie
    B->>P: authorize (state, nonce, PKCE challenge)
    P-->>B: 302 callback?code&state
    B->>A: GET /auth/oauth/google/callback
    A->>P: exchange code (PKCE verifier)
    A->>P: fetch JWKS, verify ID token (iss/aud/exp/nonce)
    A-->>B: refresh cookie + 302 /auth/callback (or 2FA ticket)
```

### Two-factor authentication (TOTP)

- RFC 6238 TOTP, SHA-1, 6 digits, 30-second step, ±1 step tolerance; 160-bit secrets.
- Secrets are encrypted at rest with the application AES-256-GCM key; recovery codes are stored only as SHA-256
  hashes and are single-use.
- Enrolment requires proving possession of the secret (a valid code) before the factor becomes active.
- Turning 2FA off requires a valid TOTP/recovery code **and** the account password when one is set.
- The password or provider step never creates a session when 2FA is enabled: it returns a five-minute,
  single-use ticket. Five incorrect codes consume the ticket, so brute force is bounded.
- Recovery codes are shown once at generation and can be regenerated with a valid code (and password).
- Sign-in with a second factor is recorded in the audit log.

## Authorization

- Roles: `USER`, `RESEARCHER`, `ADMIN`, `SUPER_ADMIN`.
- Permission middleware gates privileged routes; admin user role changes require `SUPER_ADMIN`.
- **Object-level authorization is mandatory on every query.** Documents, chunks, chats, projects, notes, citations and notifications are filtered by the authenticated user ID.
- Client-supplied user IDs, document IDs and chunk IDs are never trusted as ownership proof.
- Unauthorized resource access returns `404` rather than `403`, avoiding existence disclosure.
- Chat retrieval is constrained to the session's selected documents, which are themselves owned by the user.

Verified isolation checks include cross-user document access, cross-user chat access, researcher access to another user's search, and unauthenticated requests (401).

## Citation integrity

This is a security control, not only a quality feature:

1. Only chunks authorized for this user and this chat are sent to the model.
2. The model's proposed IDs are checked against the candidate set and the database.
3. Citation fields (document, page, quote) are taken from database rows, not model output.
4. Unknown or malformed markers are removed before the answer is shown or persisted.
5. If nothing survives, the answer is labelled unverified and no citation records are created.

A prompt injection inside a judgment can influence answer text, but it cannot make the API attach a citation to a document the user cannot access.

## Input and upload controls

- PDF-only validation by extension and MIME type, enforced in the route and storage layer.
- Per-file size limit (`MAX_UPLOAD_MB`, default 50 MB) and a 10-file bulk cap.
- PDF parsing rejects empty and encrypted documents; upload and request size limits bound resource use.
- Scanned PDFs require OCR and are not marked processed; there is no fabricated fallback text.
- Request bodies are size-limited by Express and nginx (`client_max_body_size`).
- Prisma parameterized queries and bound SQL parameters prevent injection.
- React escapes rendered text; answer Markdown is rendered through a restricted renderer, not raw HTML.
- File downloads require authentication and ownership; object storage is private, with short-lived signed URLs.

## Transport and platform hardening

- Helmet security headers, strict CORS allowlist (`CORS_ORIGINS`), request IDs and structured logging.
- Rate limits: 300 requests/minute globally, 20 attempts/15 minutes on authentication, 20 AI requests/minute.
- Internal AI calls require a shared `INTERNAL_API_KEY`; the AI service is not published publicly in Compose.
- Error responses do not include stack traces or secrets; request IDs allow correlation with server logs.
- Audit events cover authentication, uploads, admin changes, exports and destructive actions.

## Secrets

- Secrets live only in `.env` (ignored by git) or the deployment secret store.
- `.env.example` contains placeholders, never real credentials.
- The frontend receives no provider keys, JWT secrets or storage credentials.
- Rotate JWT secrets to invalidate all access tokens; rotate `INTERNAL_API_KEY` together for API and AI service.
- Never put real keys in Compose files, Docker images, client bundles or documentation.

## Production checklist

- [ ] Set strong, unique `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `APP_SECRET_ENCRYPTION_KEY` and `INTERNAL_API_KEY`.
- [ ] Set `NODE_ENV=production`, `COOKIE_SECURE=true`, and serve only over HTTPS.
- [ ] Configure a real `LLM_PROVIDER` and `EMBEDDING_PROVIDER`; set `ALLOW_DEV_PROVIDERS=false`.
- [ ] Replace seeded development accounts and disable/remove demo credentials.
- [ ] Restrict `CORS_ORIGINS` and `FRONTEND_URL` to the real origin.
- [ ] Use a private S3 bucket with least-privilege credentials; enable versioning and backups.
- [ ] Put PostgreSQL, Redis, MinIO and the AI service on private networks only.
- [ ] Configure SMTP for verification and reset emails; verify delivery.
- [ ] Enable OCR only if its runtime is installed and tested.
- [ ] Set log retention, monitoring and alerting for 5xx, queue depth and AI provider failures.
- [ ] Run the test suites and an authorization review after configuration changes.

## Not included

- MFA, SSO/SAML, SCIM, IP allowlisting and device management.
- Application-level field encryption for document text.
- A WAF or DDoS protection layer (use the hosting provider's).
- External case-law source verification or citator integration.
- Legal compliance certification (data residency, bar rules, retention policy). Operators must assess these for their jurisdiction.
