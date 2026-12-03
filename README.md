# Legal Research Assistant

An evidence-grounded research workspace for Indian court judgments. Upload judgments, search them with hybrid retrieval, and ask questions whose answers cite the exact judgment and PDF page they came from.

This is a legal research aid, not legal advice. Every citation links back to stored source text for verification.

## What is implemented

- **Judgment library** — PDF upload and bulk upload, duplicate detection by SHA-256, metadata editing, court/status/tag filters, collections, archive and delete, page and chunk inspection.
- **Async ingestion** — BullMQ worker extracts text page by page, detects scanned/encrypted PDFs, chunks on paragraph and sentence boundaries, generates embeddings, extracts metadata and indexes full-text search. Progress is visible per document.
- **Hybrid retrieval** — PostgreSQL full-text keyword ranking plus pgvector cosine similarity, reciprocal-rank fusion, phrase hits, document scoping and page-accurate passages.
- **Grounded chat** — streaming answers over selected judgments, with server-side citation verification. Citations that do not correspond to a retrieved chunk of an authorized document are removed and cannot be saved.
- **Analysis** — structured summaries, judgment comparison, legal entities, timelines and precedent-style relationships.
- **Research workspace** — projects, saved citations and notes.
- **Reports** — project exports as PDF, DOCX or CSV.
- **Accounts and administration** — registration, email verification, password reset, refresh-token rotation with reuse detection, session management, RBAC (`USER`, `RESEARCHER`, `ADMIN`, `SUPER_ADMIN`), admin user/job/usage/audit/settings views.
- **Single sign-on and 2FA** — Google and Microsoft OAuth sign-in/sign-up (authorization code + PKCE, verified OIDC ID tokens, encrypted state cookie, account linking by verified email) and TOTP two-factor authentication with QR enrolment, single-use recovery codes and attempt-limited login challenges.
- **Operations** — health endpoints, request IDs, structured logs, rate limits, audit log, notifications, OpenAPI documentation and Docker Compose deployment.

## Architecture

```mermaid
flowchart LR
    U[Browser] -->|HTTPS| N[Nginx / Vite]
    N -->|static| F[React SPA]
    N -->|/api| B[Express API]
    B -->|SQL + pgvector| P[(PostgreSQL)]
    B -->|jobs| R[(Redis / BullMQ)]
    B -->|objects| M[(MinIO / S3)]
    B -->|internal HTTP| A[FastAPI AI service]
    W[BullMQ worker] -->|extract, chunk, embed| A
    W -->|persist pages + chunks| P
    W -->|read PDFs| M
    A -->|LLM / embeddings| X[Configured provider]
```

The backend owns persistence, authorization and citation verification. The Python service is stateless with respect to customer legal data.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for request flows and component boundaries.

## Quick start (local development)

### Prerequisites

- Node.js 20 or newer (verified on Node 24)
- Python 3.11
- Docker (for PostgreSQL + pgvector, Redis and MinIO), or equivalent local services

### 1. Install dependencies

```bash
npm install
cd services/ai-service
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements.txt   # Windows
# source .venv/bin/activate && pip install -r requirements.txt  # macOS/Linux
cd ../..
```

### 2. Configure the environment

```bash
cp .env.example .env
```

Development defaults use explicitly selected local providers:

```dotenv
LLM_PROVIDER=mock
EMBEDDING_PROVIDER=mock
ALLOW_DEV_PROVIDERS=true
```

These produce extractive, low-quality results and are not a substitute for a real model. The app never silently falls back to a paid provider; when a provider is unconfigured, it reports that instead.

To use a real model, set `LLM_PROVIDER=openrouter` with `OPENROUTER_API_KEY` and `LLM_MODEL`, and set `EMBEDDING_PROVIDER=openai-compatible` with a 1536-dimension embedding model. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

### 3. Start the datastores

Using the Compose file for infrastructure only:

```bash
docker compose up -d postgres redis minio minio-init
```

The development ports match `.env.example`: PostgreSQL `5441`, Redis `6391`, MinIO `9400` (console `9401`). These isolated ports avoid clashing with other local stacks.

### 4. Migrate, seed and run

```bash
npm run db:migrate
npm run db:seed

# terminal 1 — API
npm run dev --workspace @lra/backend

# terminal 2 — worker
npm run dev:worker --workspace @lra/backend

# terminal 3 — AI service
cd services/ai-service
.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001

# terminal 4 — frontend
npm run dev --workspace @lra/frontend
```

Open `http://127.0.0.1:5173`.

Seeded development accounts:

| Role | Email | Password |
| --- | --- | --- |
| User | `demo@legalresearch.local` | `Demo@12345` |
| Researcher | `researcher@legalresearch.local` | `Researcher@12345` |
| Admin | `admin@legalresearch.local` | `Admin@12345` |
| Super admin | `superadmin@legalresearch.local` | `SuperAdmin@12345` |

Seed accounts are for local development only. Change or remove them before exposing an environment.

### 5. Add sample judgments

The repository includes three clearly labelled fictional PDF fixtures for local verification:

```bash
.venv/Scripts/python.exe scripts/generate_sample_judgments.py   # if regenerating
```

Upload them from **Upload Judgment** in the UI. Ingestion requires the worker and AI service to be running.

## Full stack with Docker Compose

```bash
cp .env.example .env    # set real JWT secrets and, for production, real AI providers
docker compose up --build
```

Open `http://localhost:8080`. The frontend container's nginx serves the SPA and proxies `/api` to the backend, with buffering disabled for SSE.

Compose starts PostgreSQL (pgvector), Redis, MinIO plus a one-shot bucket initializer, the AI service, API, worker and frontend. Uploads and exports are limited to 50 MB by default. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) before exposing it publicly.

## Verification

```bash
npm test --workspace @lra/backend       # Vitest: citation verification
npm test --workspace @lra/frontend      # Vitest + RTL: answer rendering, error copy
cd services/ai-service && .venv/Scripts/python.exe -m pytest -q
cd apps/frontend && npx playwright test # requires all services running
```

Playwright uses the installed Chrome and reuses the running Vite server.

## Repository layout

```
apps/
  backend/       Express API, Prisma schema, BullMQ worker, tests
  frontend/      React + Vite SPA, Vitest tests, Playwright E2E
services/
  ai-service/    FastAPI extraction, chunking, RAG, citation guard, tests
infra/nginx/     SPA + API reverse proxy configuration
scripts/         Sample judgment fixture generator
samples/         Fictional test-only judgment PDFs
docs/            Architecture, API, database, security, deployment, testing, RAG
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [API reference](docs/API.md)
- [Database and data model](docs/DATABASE.md)
- [Security model](docs/SECURITY.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Testing](docs/TESTING.md)
- [AI pipeline and RAG](docs/AI_PIPELINE.md)
- [Project progress](PROJECT_PROGRESS.md) · [Development log](DEVELOPMENT_LOG.md)

## Known limitations

- **No production AI credentials are included.** With the mock providers, answers are extractive and retrieval ranking is lexical/structural rather than semantic. This is labelled in the UI and API metadata.
- **OCR is disabled by default.** Scanned PDFs are reported as `OCR_REQUIRED` instead of being silently marked as processed.
- **The stream is verified before it is sent.** The AI service generates and verifies the complete answer, then streams the verified text. It does not stream unverified model tokens.
- **No external case-law integration.** The library only contains judgments you upload.
- **Single-node development storage.** MinIO is used directly; production should configure a durable S3-compatible store and backups.
