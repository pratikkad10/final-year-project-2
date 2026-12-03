# Deployment

## Topology

```mermaid
flowchart TB
    USER[Users] -->|HTTPS| PROXY[TLS terminator / load balancer]
    PROXY --> WEB[frontend container<br/>nginx + SPA]
    WEB -->|/api + SSE| API[backend container]
    API --> PG[(PostgreSQL + pgvector)]
    API --> REDIS[(Redis)]
    API --> S3[(S3 / MinIO)]
    API --> AI[ai container]
    WORKER[worker container] --> PG
    WORKER --> REDIS
    WORKER --> S3
    WORKER --> AI
    AI --> PROVIDER[LLM / embedding provider]
```

Only the frontend (or an external reverse proxy) should be publicly reachable. PostgreSQL, Redis, MinIO and the AI service belong on a private network.

## Local infrastructure

For development, start only the datastores:

```bash
docker compose up -d postgres redis minio minio-init
```

| Service | Host port | Credentials (development) |
| --- | --- | --- |
| PostgreSQL | 5441 | `legal` / `legal_dev_password`, database `legal_research` |
| Redis | 6391 | no auth, local only |
| MinIO API | 9400 | `legaladmin` / `legaladmin123` |
| MinIO console | 9401 | same |

The `minio-init` one-shot container waits for MinIO and creates the `legal-judgments` bucket.

Then run migrations, seed and the three applications as described in the [README](../README.md).

## Full Compose stack

```bash
cp .env.example .env
# edit secrets and providers
docker compose up --build -d
docker compose ps
docker compose logs -f backend worker
```

Open `http://localhost:8080`.

| Service | Role | Published port |
| --- | --- | --- |
| `frontend` | nginx serves the SPA, proxies `/api`, disables buffering for SSE | 8080 |
| `backend` | API; applies `prisma migrate deploy` on start, then serves | 4000 |
| `worker` | BullMQ ingestion worker | none |
| `ai` | internal FastAPI service | none (internal 8001) |
| `postgres` | PostgreSQL 16 + pgvector | 5441 |
| `redis` | Redis 7 with AOF | 6391 |
| `minio` | object storage | 9400/9401 |
| `minio-init` | creates the bucket, then exits | none |

Compose overrides hostnames for containers (`postgres`, `redis`, `minio`, `ai`) and sets `HOST=0.0.0.0`. It reads secrets from `.env`; `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and `APP_SECRET_ENCRYPTION_KEY` are required.

For a public deployment, remove host port mappings for datastores, terminate TLS in front of `frontend`, set `COOKIE_SECURE=true`, and restrict `CORS_ORIGINS`.

## Environment reference

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string; Compose overrides host |
| `REDIS_URL` | yes | BullMQ connection |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | yes | At least 32 random characters; rotation invalidates sessions |
| `APP_SECRET_ENCRYPTION_KEY` | yes | 64 hex characters |
| `INTERNAL_API_KEY` | yes | Shared by backend, worker and AI service |
| `S3_ENDPOINT`, `S3_PORT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` | yes | Private object storage |
| `AI_SERVICE_URL` | yes | `http://ai:8001` in Compose, `http://127.0.0.1:8001` locally |
| `LLM_PROVIDER`, `EMBEDDING_PROVIDER` | yes | `none` disables AI with clear errors; `mock` only for development |
| `OPENROUTER_API_KEY`, `LLM_MODEL` | for OpenRouter | Never commit |
| `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL` | for real embeddings | Must produce 1536 dimensions |
| `ALLOW_DEV_PROVIDERS` | yes | Must be `false` in production with mock providers disabled |
| `CORS_ORIGINS`, `FRONTEND_URL`, `APP_ORIGIN` | yes | Exact public origins |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Google SSO | Web application OAuth client; register `<OAUTH_REDIRECT_BASE>/api/auth/oauth/google/callback` |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT` | for Microsoft SSO | Entra app registration; tenant `common`, `organizations`, `consumers` or a tenant id |
| `OAUTH_REDIRECT_BASE` | for SSO | Public origin serving the callback; defaults to `API_BASE_URL`. Must match the registered redirect URI exactly |
| `TWO_FACTOR_ISSUER` | no | Label shown in authenticator apps, defaults to the app name |
| `COOKIE_SECURE` | yes | `true` behind HTTPS |
| `MAX_UPLOAD_MB` | no | Keep nginx `client_max_body_size` at least as large |
| `OCR_ENABLED` | no | Requires an OCR runtime; disabled by default |
| `SMTP_*`, `MAIL_FROM` | for email | Without SMTP, verification/reset links are logged for development |

## Migrations and seed

```bash
# inside the backend container / release job
npx prisma migrate deploy

# development only
npm run db:seed --workspace @lra/backend
```

Seed accounts (`demo@…`, `researcher@…`, `admin@…`, `superadmin@…`) are development credentials. Do not seed production.

## AI provider setup

```dotenv
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=...
LLM_MODEL=your-model
EMBEDDING_PROVIDER=openai-compatible
EMBEDDING_BASE_URL=https://your-embeddings-endpoint/v1
EMBEDDING_API_KEY=...
EMBEDDING_MODEL=your-1536-dimension-model
EMBEDDING_DIMENSIONS=1536
ALLOW_DEV_PROVIDERS=false
```

Restart the API, worker and AI service together after changing providers. Re-index existing documents after switching embedding models; old vectors are not comparable.

`GET /api/admin/providers` and `POST /api/admin/providers/:kind/test` verify configuration and connectivity. Provider failures are explicit; there is no automatic fallback.

## Health and observability

| Check | Endpoint |
| --- | --- |
| API liveness + dependencies | `GET /api/health` |
| AI liveness | `GET /health` on the AI service |
| Admin dependency health | `GET /api/admin/health` |
| Queue/job state | `GET /api/admin/jobs` |
| Usage | `GET /api/admin/usage` |

Collect structured logs from all containers, retain request IDs, and alert on repeated 5xx, queue backlog, failed processing jobs and provider errors.

## Backups

- **PostgreSQL**: nightly `pg_dump` plus WAL/PITR if available. Test restores.
- **Object storage**: enable bucket versioning and replicate/back up the judgment bucket.
- **Redis**: AOF is enabled, but queue state is transient; jobs can be retried. Do not treat Redis as the system of record.
- **Secrets**: store in a secret manager, not in images or the repository.

Back up database and object storage consistently; a database row without its PDF is not a recoverable judgment.

## Scaling

- API and worker are stateless and can be replicated. Keep `PROCESSING_CONCURRENCY` aligned with CPU and AI rate limits.
- Run exactly one migration step before starting new API replicas.
- PostgreSQL: tune `shared_buffers`, `work_mem` and HNSW build parameters for library size.
- Put a CDN in front of static assets; keep `/api` streaming unbuffered.
- Respect provider rate limits; the worker retries with backoff.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Uploads stay `QUEUED` | Worker running, `REDIS_URL`, queue logs |
| Uploads fail at extraction | AI service health and `INTERNAL_API_KEY` |
| `OCR_REQUIRED` | Expected for scanned PDFs; enable and test OCR |
| 500 on browser login but curl works | `CORS_ORIGINS` must include the exact browser origin (including `127.0.0.1`) |
| SSE arrives all at once | Proxy buffering; nginx config sets `proxy_buffering off` |
| `EMBEDDING_DIMENSIONS` error | Provider must return 1536-dimension vectors |
| Container cannot reach API | Backend must bind `HOST=0.0.0.0` in containers |
| Prisma engine error in Alpine | Use the Debian slim image and install `openssl` (already in the Dockerfile) |

## Rollback

1. Stop new API/worker replicas.
2. Restore the previous application image.
3. Apply a forward-compatible migration or restore the database backup if the schema changed destructively.
4. Re-index documents if the embedding model changed.

Keep migrations backward-compatible for one release to allow rolling deploys.
