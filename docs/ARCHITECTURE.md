# Architecture

## System context

```mermaid
flowchart TB
    subgraph Client
        SPA[React 19 SPA]
    end

    subgraph Edge
        NGX[Nginx or Vite dev proxy]
    end

    subgraph Application
        API[Express API :4000]
        WORKER[BullMQ worker]
        AI[FastAPI AI service :8001]
    end

    subgraph Data
        PG[(PostgreSQL 16 + pgvector)]
        REDIS[(Redis 7)]
        MINIO[(MinIO / S3)]
    end

    PROVIDER[Configured LLM + embedding provider]

    SPA --> NGX
    NGX -->|static files| SPA
    NGX -->|/api| API
    API --> PG
    API --> REDIS
    API --> MINIO
    API -->|internal key| AI
    WORKER --> REDIS
    WORKER --> PG
    WORKER --> MINIO
    WORKER -->|internal key| AI
    AI --> PROVIDER
```

The system is split into three deployable applications:

| Component | Responsibility | State |
| --- | --- | --- |
| React SPA | UI, optimistic navigation, streamed answer rendering, PDF viewer | Browser only |
| Express API | Auth, authorization, persistence, retrieval, citation verification, exports, admin | PostgreSQL, Redis, S3 |
| FastAPI AI service | PDF extraction, chunking, embeddings, answer/analysis generation, citation guard | Stateless |
| BullMQ worker | Asynchronous ingestion and indexing | PostgreSQL, Redis, S3 |

## Trust boundaries

```mermaid
flowchart LR
    B[Browser<br/>untrusted input] -->|JWT + refresh cookie| API[API<br/>trusted core]
    API -->|authorized document scope| RET[Retrieval]
    API -->|retrieved chunks only| AI[AI service<br/>no legal data store]
    AI -->|answer + proposed citation IDs| GUARD[Citation verification]
    GUARD -->|verified citations| API
    API -->|persisted answer + citations| DB[(Database)]
```

- The browser is never trusted for identity, ownership or citation validity.
- The AI service never receives credentials or a database connection and does not persist documents.
- The model may only cite chunk IDs supplied in its retrieval context. The backend re-checks every proposed ID against the authorized candidate set and database values before storing citations.
- Internal service calls require `x-internal-api-key`; the AI service is not publicly exposed by Compose.

## Upload and ingestion flow

```mermaid
sequenceDiagram
    actor User
    participant API as Express API
    participant S3 as MinIO
    participant DB as PostgreSQL
    participant Q as Redis/BullMQ
    participant W as Worker
    participant AI as AI service

    User->>API: POST /api/documents (multipart PDF)
    API->>API: validate type, size, SHA-256
    alt duplicate owned document
        API-->>User: 409 with existing document
    else new document
        API->>S3: store original PDF
        API->>DB: Document + processing job (QUEUED)
        API->>Q: enqueue extract job
        API-->>User: 201 document
    end
    Q-->>W: job
    W->>S3: read PDF
    W->>AI: POST /internal/extract
    alt scanned or encrypted
        AI-->>W: needs OCR / encrypted
        W->>DB: FAILED or OCR_REQUIRED + log
    else text available
        AI-->>W: pages
        W->>AI: POST /internal/chunk
        W->>AI: POST /internal/embed
        W->>DB: pages, chunks, vectors, metadata, status PROCESSED
        W->>DB: job progress + logs
    end
```

Chunking is page-bounded: a chunk never spans two PDF pages, so every citation can resolve to one exact page. Paragraph boundaries are preferred, sentence boundaries are the fallback, and overlap is only retained when it begins on a sentence boundary.

## Question-answering flow

```mermaid
sequenceDiagram
    actor User
    participant SPA as React SPA
    participant API as Express API
    participant DB as PostgreSQL
    participant AI as AI service

    User->>SPA: ask question in a scoped chat
    SPA->>API: POST /api/chat/sessions/:id/messages
    API->>DB: authorize session + selected documents
    API->>DB: hybrid retrieval (keyword OR + vector)
    API->>AI: POST /internal/rag/stream (question + candidates)
    AI->>AI: build context, generate answer, guard markers
    AI-->>API: SSE token events
    API-->>SPA: SSE token events
    AI-->>API: done (answer + proposed citations)
    API->>API: verify every citation ID against candidate set
    API->>DB: save message + verified citations
    API-->>SPA: done event
```

Important properties:

1. Retrieval is authorized against the current user before any chunk is sent to the model.
2. The request is scoped to the chat's selected documents, so answers cannot draw on other users' documents.
3. The AI service finishes generation and its own marker guard before the first token is emitted. Streaming is progressive delivery of verified text, not unverified token streaming.
4. The API independently verifies citations; an AI response cannot create a citation to an unseen chunk.

## Hybrid retrieval

```mermaid
flowchart TD
    Q[Question] --> N[normalize + tokenize]
    N --> K[PostgreSQL full-text keyword ranking]
    N --> E[embedding query vector]
    E --> V[pgvector cosine search]
    K --> F[reciprocal-rank fusion]
    V --> F
    F --> P[phrase-hit boost]
    P --> D[deduplicate + page ordering]
    D --> C[top context chunks]
```

- Keyword lexemes are OR-ranked, then ranked by overlap, so a multi-word question does not require every term.
- Hash-based development embeddings (`deterministic-dev-1536`) are excluded from hybrid results when keyword or phrase evidence exists. This prevents meaningless vector neighbours from displacing real lexical matches. The response records this as a retrieval note.
- Production embeddings replace the dev vectors; the schema remains `vector(1536)`.

See [AI_PIPELINE.md](AI_PIPELINE.md) for prompts and verification.

## Failure handling

| Failure | Behaviour |
| --- | --- |
| AI provider unconfigured | Explicit error; no fallback to another provider or mock in production |
| AI timeout | Bounded retries in the backend client, then a 502/503 with request ID |
| Worker crash | Job retries with BullMQ backoff; document status and logs retain progress |
| Scanned PDF | `OCR_REQUIRED`; no fabricated text or chunks |
| Invalid citation ID | Removed before persistence; the answer records only verified sources |
| Duplicate upload | SHA-256 match returns the existing document instead of duplicating storage |
| Unauthorized document/session | `404` (not `403`) to avoid confirming resource existence |

## Design decisions

- **Backend-owned persistence** keeps authorization and citation verification in one trusted service.
- **Page-bounded chunks** make page-accurate citations structurally possible rather than a post-hoc guess.
- **Explicit providers** avoid accidental spend and make provider provenance auditable.
- **SSE over WebSockets** is sufficient for one-way token delivery, survives common proxies with buffering disabled, and needs no extra stateful infrastructure.
- **Prisma + raw pgvector SQL** combines typed models with vector operations Prisma does not natively support.
