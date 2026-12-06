CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Restore vector, trigram, and metadata GIN indexes dropped in 20261130161815_oauth_and_two_factor.
CREATE INDEX IF NOT EXISTS "DocumentChunk_embedding_hnsw_idx" ON "DocumentChunk" USING hnsw ("embedding" vector_cosine_ops) WITH (m = 16, ef_construction = 64);
CREATE INDEX IF NOT EXISTS "DocumentChunk_text_fts_idx" ON "DocumentChunk" USING GIN (to_tsvector('english', "text"));
CREATE INDEX IF NOT EXISTS "DocumentMetadata_judges_idx" ON "DocumentMetadata" USING GIN ("judges");
CREATE INDEX IF NOT EXISTS "DocumentMetadata_sections_idx" ON "DocumentMetadata" USING GIN ("sections");
CREATE INDEX IF NOT EXISTS "DocumentMetadata_acts_idx" ON "DocumentMetadata" USING GIN ("acts");
CREATE INDEX IF NOT EXISTS "Document_title_trgm_idx" ON "Document" USING GIN ("title" gin_trgm_ops);
