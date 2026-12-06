-- Add comparison caching and provenance columns without losing existing records
ALTER TABLE "JudgmentComparison"
    ADD COLUMN IF NOT EXISTS "cacheKey" TEXT,
    ADD COLUMN IF NOT EXISTS "sourceSignature" TEXT,
    ADD COLUMN IF NOT EXISTS "provider" TEXT,
    ADD COLUMN IF NOT EXISTS "model" TEXT,
    ADD COLUMN IF NOT EXISTS "promptTokens" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "completionTokens" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "totalTokens" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS "JudgmentComparison_ownerId_cacheKey_createdAt_idx"
    ON "JudgmentComparison"("ownerId", "cacheKey", "createdAt");

-- Persistent version history for judgment summaries
CREATE TABLE IF NOT EXISTS "JudgmentSummary" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "summary" JSONB NOT NULL,
    "citations" JSONB NOT NULL DEFAULT '[]',
    "insufficientEvidence" BOOLEAN NOT NULL DEFAULT false,
    "provider" TEXT,
    "model" TEXT,
    "promptTokens" INTEGER NOT NULL DEFAULT 0,
    "completionTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "sourceProcessedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JudgmentSummary_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "JudgmentSummary_documentId_version_key"
    ON "JudgmentSummary"("documentId", "version");

CREATE INDEX IF NOT EXISTS "JudgmentSummary_ownerId_createdAt_idx"
    ON "JudgmentSummary"("ownerId", "createdAt");

CREATE INDEX IF NOT EXISTS "JudgmentSummary_documentId_isActive_idx"
    ON "JudgmentSummary"("documentId", "isActive");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'JudgmentSummary_ownerId_fkey'
    ) THEN
        ALTER TABLE "JudgmentSummary"
            ADD CONSTRAINT "JudgmentSummary_ownerId_fkey"
            FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'JudgmentSummary_documentId_fkey'
    ) THEN
        ALTER TABLE "JudgmentSummary"
            ADD CONSTRAINT "JudgmentSummary_documentId_fkey"
            FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Backfill canonical cacheKey onto any previously saved comparisons
UPDATE "JudgmentComparison" c
SET "cacheKey" = encode(
    sha256(
        convert_to(
            COALESCE(
                (
                    SELECT string_agg(doc_id, ',')
                    FROM (
                        SELECT DISTINCT lower(u::text) AS doc_id
                        FROM unnest(c."documentIds") AS t(u)
                        ORDER BY 1
                    ) sorted
                ),
                ''
            ) || '|' || regexp_replace(lower(btrim(COALESCE(c."focus", ''))), '\s+', ' ', 'g'),
            'UTF8'
        )
    ),
    'hex'
)
WHERE c."cacheKey" IS NULL;

-- Backfill existing Document.summary values as active version 1 in JudgmentSummary
INSERT INTO "JudgmentSummary" (
    "id",
    "ownerId",
    "documentId",
    "version",
    "isActive",
    "summary",
    "citations",
    "insufficientEvidence",
    "sourceProcessedAt",
    "createdAt"
)
SELECT
    gen_random_uuid(),
    d."ownerId",
    d."id",
    1,
    true,
    d."summary",
    COALESCE(d."summary"->'citations', '[]'::jsonb),
    COALESCE((d."summary"->>'insufficientEvidence')::boolean, false),
    d."processedAt",
    CASE
        WHEN (d."summary"->>'generatedAt') ~ '^\d{4}-\d{2}-\d{2}'
            THEN (d."summary"->>'generatedAt')::timestamp(3)
        ELSE COALESCE(d."updatedAt", d."createdAt", CURRENT_TIMESTAMP)
    END
FROM "Document" d
WHERE d."summary" IS NOT NULL
  AND d."deletedAt" IS NULL
  AND jsonb_typeof(d."summary") = 'object'
  AND NOT EXISTS (
      SELECT 1 FROM "JudgmentSummary" s WHERE s."documentId" = d."id"
  );
