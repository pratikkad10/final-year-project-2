# Database and data model

PostgreSQL 16 with the `pgvector` extension. Prisma owns typed access; vector columns, indexes and full-text expressions are created with raw SQL migrations.

```mermaid
erDiagram
    User ||--o{ RefreshToken : owns
    User ||--o{ EmailVerificationToken : requests
    User ||--o{ PasswordResetToken : requests
    User ||--o{ Document : uploads
    User ||--o{ Collection : creates
    User ||--o{ Tag : creates
    User ||--o{ ChatSession : owns
    User ||--o{ ResearchProject : owns
    User ||--o{ ResearchNote : writes
    User ||--o{ SavedCitation : saves
    User ||--o{ Notification : receives
    User ||--o{ SearchQuery : searches
    Organization ||--o{ OrganizationMember : has
    User ||--o{ OrganizationMember : joins

    Case ||--o{ Document : groups
    Document ||--o{ DocumentVersion : versions
    Document ||--o{ DocumentPage : contains
    Document ||--o{ DocumentChunk : indexes
    Document ||--|| DocumentMetadata : describes
    Document ||--o{ DocumentProcessingJob : processes
    DocumentProcessingJob ||--o{ ProcessingLog : logs
    Document ||--o{ CollectionDocument : filed_in
    Collection ||--o{ CollectionDocument : contains
    Document ||--o{ DocumentTag : tagged
    Tag ||--o{ DocumentTag : labels

    ChatSession ||--o{ ChatSessionDocument : scopes
    Document ||--o{ ChatSessionDocument : selected
    ChatSession ||--o{ ChatMessage : contains
    ChatMessage ||--o{ MessageCitation : cites
    DocumentChunk ||--o{ MessageCitation : source

    ResearchProject ||--o{ ResearchProjectDocument : includes
    Document ||--o{ ResearchProjectDocument : attached
    ResearchProject ||--o{ ResearchNote : notes
    ResearchProject ||--o{ SavedCitation : citations

    Document ||--o{ LegalEntity : mentions
    Document ||--o{ LegalTimelineEvent : timeline
    Case ||--o{ CaseRelationship : relationships
```

## Core tables

| Area | Tables | Purpose |
| --- | --- | --- |
| Identity | `User`, `Organization`, `OrganizationMember`, `Permission`, `RolePermission` | Accounts, roles and organization membership |
| Sessions | `RefreshToken`, `EmailVerificationToken`, `PasswordResetToken` | Hashed, expiring one-time tokens |
| Library | `Document`, `DocumentVersion`, `DocumentMetadata`, `DocumentPage`, `DocumentChunk` | Judgment storage and indexed text |
| Pipeline | `DocumentProcessingJob`, `ProcessingLog` | Async job state, progress and diagnostics |
| Organization | `Collection`, `CollectionDocument`, `Tag`, `DocumentTag` | User-defined filing |
| Chat | `ChatSession`, `ChatSessionDocument`, `ChatMessage`, `MessageCitation` | Scoped conversations and verified sources |
| Research | `ResearchProject`, `ResearchProjectDocument`, `ResearchNote`, `SavedCitation` | Workspace and report data |
| Analysis | `LegalEntity`, `CaseRelationship`, `LegalTimelineEvent` | Extracted and reviewable analysis |
| AI | `AIProvider`, `AIModelConfiguration`, `AIUsageLog` | Provenance, provider config and token accounting |
| Operations | `Notification`, `AuditLog`, `SystemSetting`, `SearchQuery` | User notices, audit trail, settings, history |

## Document text model

```mermaid
flowchart LR
    D[Document<br/>sha256, status] --> V[DocumentVersion]
    D --> P[DocumentPage<br/>pageNumber, text, charCount]
    D --> M[DocumentMetadata<br/>court, caseNumber, decisionDate]
    D --> C[DocumentChunk<br/>pageNumber, text, embedding vector(1536), tsvector]
    D --> J[DocumentProcessingJob]
    J --> L[ProcessingLog]
```

Key constraints:

- `DocumentChunk.pageNumber` is required and chunks are page-bounded, so citations resolve to exactly one page.
- `Document.sha256` is unique per owner, preventing duplicate storage of the same PDF.
- Chunk embeddings are `vector(1536)`; the application refuses a different embedding dimension at boot and during ingestion.
- A generated `tsvector` on chunk text plus a GIN index powers keyword search.
- An HNSW index on `embedding` uses cosine distance.
- Deleting a document cascades to pages, chunks, jobs, tags, collection links and chat scope rows. Citation rows are removed or detached according to the schema so no source text is orphaned.

## Indexes

| Index | Purpose |
| --- | --- |
| `Document(ownerId, createdAt)` | Library listing and isolation |
| `Document(ownerId, sha256)` unique | Duplicate detection per user |
| `DocumentChunk(documentId, pageNumber)` | Page-accurate lookup and citation joins |
| GIN on chunk `searchVector` | Full-text retrieval |
| HNSW on `DocumentChunk.embedding` (cosine) | Vector retrieval |
| `ChatSession(userId, updatedAt)` | Conversation listing |
| `MessageCitation(messageId)` | Rendering sources |
| `AuditLog(actorId, createdAt)`, `AuditLog(entityType, entityId)` | Audit queries |
| Token unique hashes | Constant-time session/reset lookup |

## Migrations

Migrations live in `apps/backend/prisma/migrations`.

| Migration | Content |
| --- | --- |
| `20261130074441_init` | Full schema, `vector` extension, vector and full-text indexes |
| `20261130081500_jobstage_queued` | Queued processing-job stage |

Commands:

```bash
npm run db:migrate --workspace @lra/backend   # create/apply in development
npm run db:seed --workspace @lra/backend      # development seed accounts/data
npx prisma migrate deploy                     # production applies only
```

Never run `migrate reset` against a database you intend to keep.

## Transactions and consistency

- Uploads create the document row, job and audit entry in a transaction after the object is stored; failed enqueues mark the job failed rather than leaving it silently queued.
- Ingestion replaces pages/chunks for a document version atomically where possible; retries clear partial output before re-indexing.
- Chat persists the user message before generation; the assistant message and citations are written only after citation verification succeeds.
- Usage logs record provider, model, token counts and latency per AI call for admin reporting and daily limits.

## Data retention and deletion

- Archiving hides a document from default listings without deleting files or chunks.
- Permanent deletion removes object storage, database rows and derived analysis data, subject to foreign-key rules.
- Chat and project deletion are owner-scoped and cascading.
- Backups are the operator's responsibility; see [DEPLOYMENT.md](DEPLOYMENT.md).
