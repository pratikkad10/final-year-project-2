-- CreateTable
CREATE TABLE "JudgmentComparison" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "focus" TEXT,
    "documentIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "documentTitles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "comparison" JSONB NOT NULL,
    "citations" JSONB NOT NULL DEFAULT '[]',
    "insufficientEvidence" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JudgmentComparison_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JudgmentComparison_ownerId_updatedAt_idx" ON "JudgmentComparison"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "JudgmentComparison_ownerId_createdAt_idx" ON "JudgmentComparison"("ownerId", "createdAt");

-- AddForeignKey
ALTER TABLE "JudgmentComparison" ADD CONSTRAINT "JudgmentComparison_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
