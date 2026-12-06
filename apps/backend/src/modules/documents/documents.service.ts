import crypto from 'node:crypto';
import type { Document, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors';
import { getObjectBuffer, presignedGetUrl, putObject, removeObject } from '../../services/storage.service';
import { cancelProcessing, enqueueProcessing } from '../../services/queue.service';
import { notify } from '../../services/notification.service';
import { normalizeStoredSummary } from '../../services/citation.service';
import type { ListDocumentsInput } from './documents.schema';

const DOCUMENT_INCLUDE = {
  metadata: true,
  caseRef: true,
  tags: { include: { tag: true } },
  processingJobs: { orderBy: { createdAt: 'desc' as const }, take: 1 },
  _count: { select: { chunks: true, pages: true } },
} satisfies Prisma.DocumentInclude;

type DocumentWithRelations = Prisma.DocumentGetPayload<{ include: typeof DOCUMENT_INCLUDE }>;

export function serializeDocument(doc: DocumentWithRelations) {
  return {
    id: doc.id,
    title: doc.title,
    originalFileName: doc.originalFileName,
    fileSize: doc.fileSize,
    mimeType: doc.mimeType,
    pageCount: doc.pageCount,
    status: doc.status,
    scope: doc.scope,
    processingError: doc.processingError,
    summary: normalizeStoredSummary(doc.summary),
    keyIssues: doc.keyIssues,
    decision: doc.decision,
    uploadedAt: doc.uploadedAt,
    processedAt: doc.processedAt,
    archivedAt: doc.archivedAt,
    duplicateOfId: doc.duplicateOfId,
    metadata: doc.metadata
      ? {
          court: doc.metadata.court,
          caseNumber: doc.metadata.caseNumber,
          decisionDate: doc.metadata.decisionDate,
          judges: doc.metadata.judges,
          petitioners: doc.metadata.petitioners,
          respondents: doc.metadata.respondents,
          advocates: doc.metadata.advocates,
          acts: doc.metadata.acts,
          sections: doc.metadata.sections,
          keywords: doc.metadata.keywords,
          extractedAt: doc.metadata.extractedAt,
        }
      : null,
    case: doc.caseRef
      ? {
          id: doc.caseRef.id,
          title: doc.caseRef.title,
          courtName: doc.caseRef.courtName,
          caseNumber: doc.caseRef.caseNumber,
          decisionDate: doc.caseRef.decisionDate,
          judges: doc.caseRef.judges,
          parties: doc.caseRef.parties,
        }
      : null,
    tags: doc.tags.map((t) => ({ id: t.tag.id, name: t.tag.name, color: t.tag.color })),
    latestJob: doc.processingJobs[0]
      ? {
          id: doc.processingJobs[0].id,
          status: doc.processingJobs[0].status,
          stage: doc.processingJobs[0].stage,
          progress: doc.processingJobs[0].progress,
          error: doc.processingJobs[0].error,
          attempts: doc.processingJobs[0].attempts,
          createdAt: doc.processingJobs[0].createdAt,
          startedAt: doc.processingJobs[0].startedAt,
          finishedAt: doc.processingJobs[0].finishedAt,
        }
      : null,
    chunkCount: doc._count.chunks,
    pageTextCount: doc._count.pages,
  };
}

export async function getOwnedDocument(
  ownerId: string,
  documentId: string,
  options: { includeDeleted?: boolean } = {},
): Promise<DocumentWithRelations> {
  const doc = await prisma.document.findFirst({
    where: {
      id: documentId,
      ownerId,
      ...(options.includeDeleted ? {} : { deletedAt: null }),
    },
    include: DOCUMENT_INCLUDE,
  });
  if (!doc) throw new NotFoundError('Document');
  return doc;
}

export async function listDocuments(ownerId: string, input: ListDocumentsInput) {
  const where: Prisma.DocumentWhereInput = {
    ownerId,
    scope: input.scope ?? 'LIBRARY',
    deletedAt: null,
  };
  if (!input.includeArchived && !input.status?.includes('ARCHIVED')) {
    where.status = where.status ?? { not: 'ARCHIVED' };
  }
  if (input.status?.length) where.status = { in: input.status };
  if (input.query) {
    where.OR = [
      { title: { contains: input.query, mode: 'insensitive' } },
      { originalFileName: { contains: input.query, mode: 'insensitive' } },
      { metadata: { caseNumber: { contains: input.query, mode: 'insensitive' } } },
      { metadata: { court: { contains: input.query, mode: 'insensitive' } } },
      { metadata: { keywords: { has: input.query } } },
    ];
  }
  if (input.court) where.metadata = { ...(where.metadata as object), court: { contains: input.court, mode: 'insensitive' } };
  if (input.caseNumber) {
    where.metadata = { ...(where.metadata as object), caseNumber: { contains: input.caseNumber, mode: 'insensitive' } };
  }
  if (input.judge) {
    where.metadata = { ...(where.metadata as object), judges: { has: input.judge } };
  }
  if (input.provision) {
    where.metadata = { ...(where.metadata as object), sections: { has: input.provision } };
  }
  if (input.decisionFrom || input.decisionTo) {
    const range: Record<string, Date> = {};
    if (input.decisionFrom) range.gte = new Date(input.decisionFrom);
    if (input.decisionTo) range.lte = new Date(input.decisionTo);
    where.metadata = { ...(where.metadata as object), decisionDate: range };
  }
  if (input.tagIds?.length) {
    where.tags = { some: { tagId: { in: input.tagIds } } };
  }
  if (input.collectionId) {
    where.collectionItems = { some: { collectionId: input.collectionId, collection: { ownerId } } };
  }

  const orderBy: Prisma.DocumentOrderByWithRelationInput =
    input.sortBy === 'title' ? { title: input.sortDir } : { [input.sortBy]: input.sortDir };

  const [items, total] = await Promise.all([
    prisma.document.findMany({
      where,
      include: DOCUMENT_INCLUDE,
      orderBy,
      skip: (input.page - 1) * input.limit,
      take: input.limit,
    }),
    prisma.document.count({ where }),
  ]);

  return {
    items: items.map(serializeDocument),
    pagination: {
      total,
      page: input.page,
      limit: input.limit,
      totalPages: Math.ceil(total / input.limit) || 0,
      hasNext: input.page * input.limit < total,
      hasPrev: input.page > 1,
    },
  };
}

function validatePdf(buffer: Buffer, filename: string) {
  if (!filename.toLowerCase().endsWith('.pdf')) {
    throw new ValidationError('Only PDF files are accepted');
  }
  const signature = buffer.subarray(0, 1024).toString('latin1');
  if (!signature.includes('%PDF-')) {
    throw new ValidationError('The file is not a valid PDF (missing PDF signature)');
  }
  if (buffer.length < 200) {
    throw new ValidationError('The PDF file appears to be empty or truncated');
  }
}

export interface UploadResult {
  document: ReturnType<typeof serializeDocument>;
  duplicate?: boolean;
}

export async function uploadDocument(
  ownerId: string,
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
  options: { scope?: Document['scope'] } = {},
): Promise<UploadResult> {
  validatePdf(file.buffer, file.originalname);

  const scope = options.scope ?? 'LIBRARY';
  const fileHash = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const existing = await prisma.document.findFirst({
    where: { ownerId, fileHash, scope, deletedAt: null },
    include: DOCUMENT_INCLUDE,
  });
  if (existing) {
    throw new ConflictError(
      scope === 'COMPARISON'
        ? 'This PDF is already in your comparison uploads'
        : 'This PDF already exists in your library',
      {
        documentId: existing.id,
        title: existing.title,
      },
    );
  }

  const documentId = crypto.randomUUID();
  const storageKey = `documents/${ownerId}/${documentId}/${fileHash.slice(0, 16)}.pdf`;
  await putObject(storageKey, file.buffer, 'application/pdf');

  const title = file.originalname.replace(/\.pdf$/i, '').slice(0, 300) || 'Untitled judgment';

  const document = await prisma.document.create({
    data: {
      id: documentId,
      ownerId,
      scope,
      title,
      originalFileName: file.originalname.slice(0, 255),
      storageKey,
      mimeType: 'application/pdf',
      fileSize: file.size,
      fileHash,
      status: 'QUEUED',
      versions: {
        create: { version: 1, storageKey, fileHash, fileSize: file.size },
      },
      processingJobs: {
        create: { status: 'QUEUED', stage: 'QUEUED', progress: 0 },
      },
    },
    include: DOCUMENT_INCLUDE,
  });

  const job = document.processingJobs[0];
  if (!job) throw new Error('Processing job was not created');

  try {
    const bullJobId = await enqueueProcessing(document.id, job.id);
    await prisma.documentProcessingJob.update({ where: { id: job.id }, data: { bullJobId } });
  } catch (err) {
    logger.error({ err, documentId: document.id }, 'Failed to enqueue processing job');
    await prisma.document.update({
      where: { id: document.id },
      data: {
        status: 'FAILED',
        processingError: 'Background queue unavailable. Start Redis and the worker, then retry processing.',
      },
    });
    await prisma.documentProcessingJob.update({
      where: { id: job.id },
      data: {
        status: 'FAILED',
        error: 'Queue unavailable',
        finishedAt: new Date(),
        logs: { create: { level: 'error', message: 'Could not enqueue processing job (Redis unavailable)' } },
      },
    });
    const refreshed = await getOwnedDocument(ownerId, document.id);
    return { document: serializeDocument(refreshed) };
  }

  const refreshed = await getOwnedDocument(ownerId, document.id);
  return { document: serializeDocument(refreshed) };
}

export async function updateDocument(
  ownerId: string,
  documentId: string,
  input: {
    title?: string;
    decision?: string | null;
    caseTitle?: string;
    court?: string | null;
    caseNumber?: string | null;
    decisionDate?: string | null;
    judges?: string[];
    parties?: string[];
    acts?: string[];
    sections?: string[];
    keywords?: string[];
    tagIds?: string[];
    archived?: boolean;
  },
) {
  const existing = await getOwnedDocument(ownerId, documentId);

  const metadataData = {
    ...(input.court !== undefined ? { court: input.court } : {}),
    ...(input.caseNumber !== undefined ? { caseNumber: input.caseNumber } : {}),
    ...(input.decisionDate !== undefined
      ? { decisionDate: input.decisionDate ? new Date(input.decisionDate) : null }
      : {}),
    ...(input.judges !== undefined ? { judges: input.judges } : {}),
    ...(input.acts !== undefined ? { acts: input.acts } : {}),
    ...(input.sections !== undefined ? { sections: input.sections } : {}),
    ...(input.keywords !== undefined ? { keywords: input.keywords } : {}),
  };

  if (input.tagIds) {
    const ownedTags = await prisma.tag.count({ where: { ownerId, id: { in: input.tagIds } } });
    if (ownedTags !== input.tagIds.length) throw new ValidationError('One or more tags do not exist');
  }

  await prisma.$transaction(async (tx) => {
    await tx.document.update({
      where: { id: documentId },
      data: {
        ...(input.title ? { title: input.title } : {}),
        ...(input.decision !== undefined ? { decision: input.decision } : {}),
        ...(input.archived === true
          ? { status: 'ARCHIVED', archivedAt: new Date() }
          : input.archived === false
            ? { status: existing.processedAt ? 'PROCESSED' : 'UPLOADED', archivedAt: null }
            : {}),
      },
    });

    if (Object.keys(metadataData).length > 0) {
      await tx.documentMetadata.upsert({
        where: { documentId },
        create: { documentId, ...metadataData },
        update: metadataData,
      });
    }
    if (input.parties) {
      await tx.documentMetadata.upsert({
        where: { documentId },
        create: { documentId, petitioners: input.parties },
        update: { petitioners: input.parties },
      });
    }

    const caseId = existing.caseId;
    if (caseId) {
      await tx.case.update({
        where: { id: caseId },
        data: {
          ...(input.caseTitle ? { title: input.caseTitle } : {}),
          ...(input.court !== undefined ? { courtName: input.court } : {}),
          ...(input.caseNumber !== undefined ? { caseNumber: input.caseNumber } : {}),
          ...(input.decisionDate !== undefined
            ? { decisionDate: input.decisionDate ? new Date(input.decisionDate) : null }
            : {}),
          ...(input.judges ? { judges: input.judges } : {}),
          ...(input.parties ? { parties: input.parties } : {}),
        },
      });
    }

    if (input.tagIds) {
      await tx.documentTag.deleteMany({ where: { documentId } });
      if (input.tagIds.length > 0) {
        await tx.documentTag.createMany({
          data: input.tagIds.map((tagId) => ({ documentId, tagId })),
          skipDuplicates: true,
        });
      }
    }
  });

  const updated = await getOwnedDocument(ownerId, documentId);
  return serializeDocument(updated);
}

export async function archiveDocument(ownerId: string, documentId: string, archive: boolean) {
  const doc = await getOwnedDocument(ownerId, documentId);
  if (doc.status === 'PROCESSING' && archive) {
    throw new ValidationError('Wait for processing to finish or cancel it before archiving');
  }
  return updateDocument(ownerId, documentId, { archived: archive });
}

export async function deleteDocument(ownerId: string, documentId: string, permanent = false) {
  const doc = await getOwnedDocument(ownerId, documentId);
  if (doc.status === 'PROCESSING' || doc.status === 'QUEUED') {
    const job = doc.processingJobs[0];
    if (job) await cancelProcessing(job.bullJobId, doc.id).catch(() => undefined);
  }
  if (!permanent) {
    await prisma.document.update({ where: { id: documentId }, data: { deletedAt: new Date() } });
    return { deleted: true, permanent: false };
  }
  await prisma.document.delete({ where: { id: documentId } });
  await removeObject(doc.storageKey);
  return { deleted: true, permanent: true };
}

export async function getDocumentDetail(ownerId: string, documentId: string) {
  const doc = await getOwnedDocument(ownerId, documentId);
  const jobs = await prisma.documentProcessingJob.findMany({
    where: { documentId },
    include: { logs: { orderBy: { createdAt: 'asc' } } },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });

  const related = await prisma.document.findMany({
    where: {
      ownerId,
      scope: doc.scope,
      deletedAt: null,
      id: { not: documentId },
      OR: [
        ...(doc.metadata?.court ? [{ metadata: { court: doc.metadata.court } }] : []),
        ...(doc.caseId ? [{ caseId: doc.caseId }] : []),
        ...(doc.metadata?.acts?.length ? [{ metadata: { acts: { hasSome: doc.metadata.acts } } }] : []),
      ],
    },
    include: DOCUMENT_INCLUDE,
    take: 5,
    orderBy: { uploadedAt: 'desc' },
  });

  return {
    ...serializeDocument(doc),
    jobs: jobs.map((j) => ({
      id: j.id,
      status: j.status,
      stage: j.stage,
      progress: j.progress,
      attempts: j.attempts,
      error: j.error,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      createdAt: j.createdAt,
      logs: j.logs.map((l) => ({ id: l.id, level: l.level, message: l.message, createdAt: l.createdAt })),
    })),
    related: related.map(serializeDocument),
  };
}

export async function getDocumentSignedUrl(ownerId: string, documentId: string) {
  const doc = await getOwnedDocument(ownerId, documentId);
  return {
    url: await presignedGetUrl(doc.storageKey),
    expiresIn: Math.min(env.S3_SIGNED_URL_TTL_SECONDS, 86400),
    fileName: doc.originalFileName,
  };
}

export async function downloadDocumentBuffer(ownerId: string, documentId: string) {
  const doc = await getOwnedDocument(ownerId, documentId);
  return { buffer: await getObjectBuffer(doc.storageKey), fileName: doc.originalFileName };
}

export async function getDocumentPages(
  ownerId: string,
  documentId: string,
  pageNumber?: number,
) {
  await getOwnedDocument(ownerId, documentId);
  if (pageNumber) {
    const page = await prisma.documentPage.findUnique({
      where: { documentId_pageNumber: { documentId, pageNumber } },
    });
    if (!page) throw new NotFoundError('Page');
    return {
      items: [{ pageNumber: page.pageNumber, text: page.text, charCount: page.charCount, needsOcr: page.needsOcr }],
    };
  }
  const pages = await prisma.documentPage.findMany({
    where: { documentId },
    orderBy: { pageNumber: 'asc' },
  });
  return {
    items: pages.map((p) => ({
      pageNumber: p.pageNumber,
      text: p.text,
      charCount: p.charCount,
      needsOcr: p.needsOcr,
    })),
  };
}

export async function getDocumentChunks(
  ownerId: string,
  documentId: string,
  page: number,
  limit: number,
  pageNumber?: number,
) {
  await getOwnedDocument(ownerId, documentId);
  const where = { documentId, ...(pageNumber ? { pageNumber } : {}) };
  const [items, total] = await Promise.all([
    prisma.documentChunk.findMany({
      where,
      orderBy: { chunkIndex: 'asc' },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        pageNumber: true,
        paragraphIndex: true,
        chunkIndex: true,
        text: true,
        tokenCount: true,
        embeddingModel: true,
        embeddingDimensions: true,
      },
    }),
    prisma.documentChunk.count({ where }),
  ]);
  return {
    items,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 0,
      hasNext: page * limit < total,
      hasPrev: page > 1,
    },
  };
}

export async function retryProcessing(ownerId: string, documentId: string) {
  const doc = await getOwnedDocument(ownerId, documentId);
  if (doc.status === 'PROCESSING' || doc.status === 'QUEUED') {
    throw new ConflictError('Document is already queued or processing');
  }
  const job = await prisma.documentProcessingJob.create({
    data: { documentId, status: 'QUEUED', stage: 'QUEUED', progress: 0 },
  });
  await prisma.document.update({
    where: { id: documentId },
    data: { status: 'QUEUED', processingError: null },
  });
  let bullJobId: string | null = null;
  try {
    bullJobId = await enqueueProcessing(documentId, job.id);
    await prisma.documentProcessingJob.update({ where: { id: job.id }, data: { bullJobId } });
  } catch (err) {
    logger.error({ err }, 'Could not enqueue retry');
    await prisma.document.update({
      where: { id: documentId },
      data: { status: 'FAILED', processingError: 'Background queue unavailable' },
    });
    throw new ValidationError('Background queue is unavailable. Start Redis and the worker, then retry.');
  }
  return { jobId: job.id, status: 'QUEUED' };
}

export async function cancelDocumentProcessing(ownerId: string, documentId: string) {
  const doc = await getOwnedDocument(ownerId, documentId);
  const job = doc.processingJobs[0];
  if (!job || !['QUEUED', 'ACTIVE'].includes(job.status)) {
    throw new ConflictError('There is no active processing job to cancel');
  }
  const cancelled = await cancelProcessing(job.bullJobId, documentId);
  await prisma.documentProcessingJob.update({
    where: { id: job.id },
    data: {
      status: 'CANCELLED',
      finishedAt: new Date(),
      logs: { create: { level: 'warn', message: 'Cancellation requested by user' } },
    },
  });
  await prisma.document.update({
    where: { id: documentId },
    data: { status: 'UPLOADED', processingError: 'Processing cancelled by user' },
  });
  return { cancelled };
}

export async function getLibraryStats(ownerId: string) {
  const grouped = await prisma.document.groupBy({
    by: ['status'],
    where: { ownerId, scope: 'LIBRARY', deletedAt: null },
    _count: { _all: true },
  });
  const counts: Record<string, number> = {};
  for (const row of grouped) counts[row.status] = row._count._all;
  const [bytes, chunks, pages] = await Promise.all([
    prisma.document.aggregate({ where: { ownerId, scope: 'LIBRARY', deletedAt: null }, _sum: { fileSize: true } }),
    prisma.documentChunk.count({ where: { document: { ownerId, scope: 'LIBRARY', deletedAt: null } } }),
    prisma.documentPage.count({ where: { document: { ownerId, scope: 'LIBRARY', deletedAt: null } } }),
  ]);
  return {
    byStatus: counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    totalBytes: bytes._sum.fileSize ?? 0,
    totalChunks: chunks,
    totalPages: pages,
  };
}

export async function markDocumentFailed(documentId: string, message: string) {
  await prisma.document.updateMany({
    where: { id: documentId },
    data: { status: 'FAILED', processingError: message.slice(0, 2000) },
  });
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    select: { ownerId: true, title: true, scope: true },
  });
  if (doc) {
    const isComparison = doc.scope === 'COMPARISON';
    await notify(
      doc.ownerId,
      'ERROR',
      isComparison ? 'Comparison judgment preparation failed' : 'Document processing failed',
      `${doc.title}: ${message.slice(0, 300)}`,
      isComparison ? '/analysis/compare' : `/judgments/${documentId}`,
    );
  }
}

export async function markDocumentProcessed(documentId: string) {
  const doc = await prisma.document.update({
    where: { id: documentId },
    data: { status: 'PROCESSED', processedAt: new Date(), processingError: null },
    select: { ownerId: true, title: true, scope: true },
  });
  const isComparison = doc.scope === 'COMPARISON';
  await notify(
    doc.ownerId,
    'SUCCESS',
    isComparison ? 'Comparison judgment ready' : 'Document processed',
    isComparison ? `${doc.title} is ready to compare.` : `${doc.title} is ready for research.`,
    isComparison ? `/analysis/compare?documentIds=${documentId}` : `/judgments/${documentId}`,
  );
}

export function documentStatusLabel(status: Document['status']): string {
  switch (status) {
    case 'PENDING':
      return 'Pending';
    case 'UPLOADED':
      return 'Uploaded';
    case 'QUEUED':
      return 'Queued';
    case 'PROCESSING':
      return 'Processing';
    case 'OCR_REQUIRED':
      return 'OCR required';
    case 'PROCESSED':
      return 'Processed';
    case 'FAILED':
      return 'Failed';
    case 'ARCHIVED':
      return 'Archived';
    default:
      return status;
  }
}
