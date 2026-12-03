# AI pipeline and retrieval-augmented generation

## Principles

1. **Grounded or refused.** Answers are built only from retrieved judgment passages. When no evidence is retrieved, the assistant says so instead of answering from general knowledge.
2. **Page-accurate citations.** Chunks never cross page boundaries, so a citation can always open the exact PDF page.
3. **Verified IDs only.** The model proposes chunk IDs; the API verifies them against the authorized retrieval set and database before a citation exists.
4. **Explicit providers.** No silent fallback. The provider and model used are recorded with each AI response.
5. **No hidden spend.** Mock providers are development-only and refused in production unless `ALLOW_DEV_PROVIDERS=true`.

## Ingestion pipeline

```mermaid
flowchart LR
    PDF[PDF] --> CHECK{encrypted?}
    CHECK -->|yes| FAIL[FAILED: encrypted]
    CHECK -->|no| TEXT[extract page text]
    TEXT --> SCAN{enough text?}
    SCAN -->|no| OCR[OCR_REQUIRED]
    SCAN -->|yes| CLEAN[clean + normalize]
    CLEAN --> CHUNK[paragraph / sentence chunking]
    CHUNK --> META[metadata heuristics]
    CHUNK --> EMB[embedding batches]
    EMB --> STORE[(pages, chunks, vectors, tsvector)]
    META --> STORE
```

- **Extraction** uses a PDF text layer. Pages with fewer than `OCR_MIN_CHARS_PER_PAGE` characters are marked `needsOcr`.
- **Chunking** targets roughly 900–1,400 characters with page and paragraph boundaries. Overlap is retained only if it starts at a sentence boundary.
- **Embeddings** are generated in batches (`EMBEDDING_BATCH_SIZE`). The schema requires 1536 dimensions; a mismatch fails the document rather than storing incompatible vectors.
- **Metadata** (court, case number, decision date, parties, judges) is heuristic extraction that the user can correct; it is not presented as authoritative.
- **Full-text index** is a PostgreSQL generated `tsvector` with a GIN index.

## Hybrid retrieval

```mermaid
flowchart TD
    Q[Question] --> LEX[lexeme extraction]
    Q --> VEC[query embedding]
    LEX --> KW[OR-ranked keyword search]
    VEC --> VS[pgvector cosine top-k]
    KW --> RRF[reciprocal-rank fusion]
    VS --> RRF
    RRF --> PHRASE[exact phrase boost]
    PHRASE --> FILTER[authorized document scope + filters]
    FILTER --> DEDUP[dedupe by chunk, order by document/page]
    DEDUP --> CTX[top N context chunks]
```

### Keyword ranking

`websearch_to_tsquery` ANDs terms, which makes natural-language questions too restrictive. The implementation builds an OR query over lexemes and ranks by number of matched terms, full-text rank, phrase hits and recency. This returns useful results for questions such as “anticipatory bail documentary evidence” without requiring every word to appear.

### Development embeddings

`EMBEDDING_PROVIDER=mock` uses `deterministic-dev-1536`: a stable hash-derived vector. Those vectors have no semantic meaning. Hybrid retrieval therefore excludes chunks that match only by dev vector when keyword or phrase matches exist, and reports this in retrieval notes. This keeps local search honest instead of pretending hash neighbours are semantically relevant.

Production must configure a real 1536-dimension embedding model and re-index the library.

### Reciprocal-rank fusion

Keyword and vector lists are fused by rank, not raw score, because cosine distance and `ts_rank` are not comparable. Duplicate chunks are collapsed, phrase matches are boosted, and results are ordered for reading (document, then page).

## Answer generation

```mermaid
sequenceDiagram
    participant API
    participant RAG as AI service
    participant LLM as Provider
    participant GUARD as Citation guard

    API->>RAG: question + authorized chunks + history
    RAG->>RAG: context builder with [chunk-id] labels
    RAG->>LLM: system rules + context + question
    LLM-->>RAG: answer with markers
    RAG->>GUARD: strip unknown / malformed markers
    GUARD-->>RAG: clean answer + cited IDs
    RAG-->>API: answer, citations, usage, provider metadata
    API->>API: re-verify IDs against retrieval set
    API->>API: build citations from DB values
```

### Prompt rules

The system prompt instructs the model to:

- use only the provided passages;
- cite claims inline using the exact `[chunk-id]` labels;
- avoid citations when a claim is not supported;
- state when the evidence is insufficient;
- avoid presenting itself as legal advice;
- preserve Indian legal terminology and party names.

### Citation guard

The Python service removes marker-like strings that do not correspond to supplied chunk IDs, including malformed IDs. The API then independently checks every remaining ID:

1. the chunk existed in this request's authorized candidate set;
2. the chunk still exists and belongs to an accessible document;
3. the document is one of the chat's selected documents.

Only then is a `MessageCitation` row created, using the database's document title, page number and text. A model cannot invent a page number or quote because those fields are not taken from the model.

If no citation survives, the answer is stored without sources and the UI flags it as unverified rather than showing invented references.

## SSE transport

The AI service generates and verifies the complete answer, then emits it as `token` events followed by one authoritative `done` event. This deliberately trades token-level latency for the guarantee that unverified text is never streamed as a grounded answer. The API forwards events to the browser and persists the message only after verification.

## Summaries, comparisons and analysis

- **Summary** returns structured sections (facts, issues, holding, reasoning, outcome) grounded in document chunks.
- **Comparison** takes 2–5 documents, retrieves per-document evidence and produces a focused comparison with document-specific citations.
- **Entities and timelines** combine heuristic extraction with optional model extraction; stored results are reviewable, not authoritative.
- **Precedents** identifies case references and relationships in the text. It does not query an external case-law database.

## Providers

| Provider | Use | Requirements |
| --- | --- | --- |
| `mock` | Local development only | `ALLOW_DEV_PROVIDERS=true`; labelled extractive output |
| `openrouter` | Hosted LLMs | `OPENROUTER_API_KEY`, `LLM_MODEL` |
| `openai-compatible` | Self-hosted or other compatible APIs | base URL, API key, model |
| `openai-compatible` embeddings | Real semantic retrieval | 1536-dimension model, base URL, key |

Provider failures surface as errors with request IDs. There is no automatic switch to a different provider, and mock is never silently selected.

## Known limitations

- Mock answers are extractive; they quote and stitch evidence rather than reason.
- Hash embeddings provide no semantic recall. Hybrid search in development is primarily lexical.
- OCR is optional and disabled; scanned documents remain `OCR_REQUIRED`.
- Metadata and entity extraction are heuristic and editable, not court-verified.
- No external legal database or citator integration is included.
