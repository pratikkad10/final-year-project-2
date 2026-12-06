-- Separate standalone Judgment Comparison PDFs from the main Judgment Library
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DocumentScope') THEN
        CREATE TYPE "DocumentScope" AS ENUM ('LIBRARY', 'COMPARISON');
    END IF;
END $$;

ALTER TABLE "Document"
    ADD COLUMN IF NOT EXISTS "scope" "DocumentScope" NOT NULL DEFAULT 'LIBRARY';

CREATE INDEX IF NOT EXISTS "Document_ownerId_scope_deletedAt_idx"
    ON "Document"("ownerId", "scope", "deletedAt");

-- Move the existing comparison sample judgments into the independent COMPARISON scope
UPDATE "Document"
SET "scope" = 'COMPARISON'
WHERE "deletedAt" IS NULL
  AND (
    "title" ILIKE '%Rohan Deshmukh%State of Karnataka%'
    OR "title" ILIKE '%Priya Nair%Union Trading Company%'
    OR "title" ILIKE '%Aarav Mehta%State of Maharashtra%'
  );

-- Ensure moved comparison documents are detached from Library collections
DELETE FROM "CollectionDocument" cd
USING "Document" d
WHERE cd."documentId" = d."id"
  AND d."scope" = 'COMPARISON';
