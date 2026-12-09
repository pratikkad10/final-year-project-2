-- Project Sharing (Email Collaborators & Public Verified Case Rooms) and Matter Hub Links

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProjectShareRole') THEN
        CREATE TYPE "ProjectShareRole" AS ENUM ('VIEWER', 'REVIEWER', 'EDITOR');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProjectPublicAccess') THEN
        CREATE TYPE "ProjectPublicAccess" AS ENUM ('DISABLED', 'LINK', 'LINK_WITH_PIN');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProjectCommentTarget') THEN
        CREATE TYPE "ProjectCommentTarget" AS ENUM ('PROJECT', 'NOTE', 'CITATION');
    END IF;
END $$;

ALTER TABLE "ResearchProject"
    ADD COLUMN IF NOT EXISTS "publicAccess" "ProjectPublicAccess" NOT NULL DEFAULT 'DISABLED',
    ADD COLUMN IF NOT EXISTS "publicSlug" TEXT,
    ADD COLUMN IF NOT EXISTS "publicPinHash" TEXT,
    ADD COLUMN IF NOT EXISTS "publicExpiresAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "publicShowNotes" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "publicShowCitations" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "publicShowJudgments" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "publicShowComparisons" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "publicShowTimeline" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "publicAllowExport" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "publicAllowSourceDownload" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "publicViewCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "publicLastViewedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "ResearchProject_publicSlug_key"
    ON "ResearchProject"("publicSlug");

CREATE TABLE IF NOT EXISTS "ResearchProjectMember" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "ProjectShareRole" NOT NULL DEFAULT 'VIEWER',
    "addedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchProjectMember_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ResearchProjectMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ResearchProjectMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ResearchProjectMember_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ResearchProjectMember_projectId_userId_key"
    ON "ResearchProjectMember"("projectId", "userId");

CREATE INDEX IF NOT EXISTS "ResearchProjectMember_userId_idx"
    ON "ResearchProjectMember"("userId");

CREATE TABLE IF NOT EXISTS "ResearchProjectInvite" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "ProjectShareRole" NOT NULL DEFAULT 'VIEWER',
    "tokenHash" TEXT NOT NULL,
    "invitedById" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchProjectInvite_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ResearchProjectInvite_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ResearchProjectInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ResearchProjectInvite_tokenHash_key"
    ON "ResearchProjectInvite"("tokenHash");

CREATE INDEX IF NOT EXISTS "ResearchProjectInvite_projectId_email_idx"
    ON "ResearchProjectInvite"("projectId", "email");

CREATE INDEX IF NOT EXISTS "ResearchProjectInvite_email_acceptedAt_idx"
    ON "ResearchProjectInvite"("email", "acceptedAt");

CREATE TABLE IF NOT EXISTS "ResearchProjectComment" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "targetType" "ProjectCommentTarget" NOT NULL DEFAULT 'PROJECT',
    "targetId" UUID,
    "body" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchProjectComment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ResearchProjectComment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ResearchProjectComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "ResearchProjectComment_projectId_createdAt_idx"
    ON "ResearchProjectComment"("projectId", "createdAt");

ALTER TABLE "ChatSession"
    ADD COLUMN IF NOT EXISTS "projectId" UUID;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatSession_projectId_fkey') THEN
        ALTER TABLE "ChatSession"
            ADD CONSTRAINT "ChatSession_projectId_fkey"
            FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ChatSession_projectId_updatedAt_idx"
    ON "ChatSession"("projectId", "updatedAt");

ALTER TABLE "JudgmentComparison"
    ADD COLUMN IF NOT EXISTS "projectId" UUID;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'JudgmentComparison_projectId_fkey') THEN
        ALTER TABLE "JudgmentComparison"
            ADD CONSTRAINT "JudgmentComparison_projectId_fkey"
            FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS "JudgmentComparison_projectId_createdAt_idx"
    ON "JudgmentComparison"("projectId", "createdAt");
